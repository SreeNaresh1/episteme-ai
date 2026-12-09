import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { executePlatformEnrollments } from '@/lib/platformEnrollment';
import { checkRateLimit } from '@/lib/security/rateLimit';
import { getExistingSessionId } from '@/lib/security/session';
import { canAccessRun } from '@/lib/security/adminAuth';
import { apiErrorResponse } from '@/lib/security/apiErrors';

/**
 * Human Approval Endpoint (HITL) with Platform Deep-Link & Calendar Dispatch
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const limited = await checkRateLimit(req, {
      bucket: 'runs-approve',
      limit: 30,
      windowMs: 60_000,
    });
    if (limited) return limited;

    const { id } = await params;
    let body: { action_id?: string; decision?: string } = {};
    try {
      body = (await req.json()) as { action_id?: string; decision?: string };
    } catch {
      body = {};
    }

    let { action_id, decision } = body;
    if (!decision) decision = 'approve';

    if (decision !== 'approve' && decision !== 'reject') {
      return NextResponse.json({ error: 'decision must be "approve" or "reject"' }, { status: 400 });
    }

    const db = await getDb();
    const run = await db.get<{
      id: string;
      owner_id: string | null;
      goal: string;
      weekly_hours: number;
      horizon_weeks: number;
      total_hours: number;
    }>(
      'SELECT id, owner_id, goal, weekly_hours, horizon_weeks, total_hours FROM runs WHERE id = ?',
      id
    );

    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    }

    if (!canAccessRun(req, run.owner_id, getExistingSessionId(req))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (!action_id) {
      const pending = await db.get<{ id: string }>(
        "SELECT id FROM actions WHERE run_id = ? AND (status = 'pending_approval' OR status = 'pending') ORDER BY created_at DESC LIMIT 1",
        id
      );
      if (pending) {
        action_id = pending.id;
      } else {
        const alreadyDone = await db.get<{ id: string; idempotency_key: string }>(
          "SELECT id, idempotency_key FROM actions WHERE run_id = ? AND status = 'executed' LIMIT 1",
          id
        );
        if (alreadyDone) {
          return NextResponse.json(
            {
              error: 'Action already executed — idempotency guard active.',
              idempotency_key: alreadyDone.idempotency_key,
              status: 'already_executed',
            },
            { status: 409 }
          );
        }
        return NextResponse.json({ error: 'No actionable proposal found for this run' }, { status: 400 });
      }
    }

    const action = await db.get<{
      id: string;
      run_id: string;
      action_type: string;
      description: string;
      proposed_data: string;
      status: string;
      idempotency_key: string | null;
    }>('SELECT * FROM actions WHERE id = ? AND run_id = ?', action_id, id);

    if (!action) {
      return NextResponse.json({ error: 'Action not found for this run' }, { status: 404 });
    }

    if (action.status === 'executed') {
      return NextResponse.json(
        {
          error: 'Action already executed — idempotency guard active.',
          idempotency_key: action.idempotency_key,
          status: 'already_executed',
        },
        { status: 409 }
      );
    }

    if (action.status === 'rejected') {
      return NextResponse.json({ error: 'Action was already rejected.' }, { status: 409 });
    }

    if (decision === 'approve') {
      if (action.idempotency_key) {
        const alreadyExecuted = await db.get<{ id: string }>(
          'SELECT id FROM actions WHERE idempotency_key = ? AND status = ? AND id != ?',
          action.idempotency_key,
          'executed',
          action_id
        );

        if (alreadyExecuted) {
          return NextResponse.json(
            {
              error: 'Duplicate prevented: another action with the same idempotency key is already executed.',
              idempotency_key: action.idempotency_key,
            },
            { status: 409 }
          );
        }
      }

      const proposedData = JSON.parse(action.proposed_data) as {
        weeks?: Array<{ week: number; title: string; hours: number }>;
        total_hours?: number;
      };

      const resources = await db.all<{ title: string; url: string; platform: string }>(
        `SELECT DISTINCT r.title, r.url, r.platform
         FROM resources r
         WHERE r.run_id = ? AND (r.link_status = 'live_free' OR r.link_status = 'unchecked' OR r.is_free = 1)`,
        id
      );

      const enrollmentSummary = executePlatformEnrollments(
        id,
        run.goal,
        resources.length > 0
          ? resources
          : [
              { title: `${run.goal} Curriculum`, url: 'https://www.coursera.org/learn/data-analytics', platform: 'Coursera' },
              { title: 'Interactive SQL Tutorial', url: 'https://mode.com/sql-tutorial/', platform: 'Mode Analytics' },
            ],
        run.horizon_weeks
      );

      await db.transaction(async (tx) => {
        for (const rec of enrollmentSummary.enrollment_records) {
          await tx.run(
            `INSERT INTO enrollment_records (
              id, run_id, action_id, platform, course_title, course_url,
              enrollment_mode, enrollment_status, confirmation_token,
              direct_access_url, execution_notes, executed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            rec.id,
            rec.run_id,
            action_id,
            rec.platform,
            rec.course_title,
            rec.course_url,
            rec.enrollment_mode,
            rec.enrollment_status,
            rec.confirmation_token,
            rec.direct_access_url,
            rec.execution_notes,
            rec.executed_at
          );
        }

        await tx.run(
          `UPDATE actions
           SET status = 'executed',
               approved_at = datetime('now'),
               executed_at = datetime('now'),
               mock_execution = 0,
               execution_mode = 'live_automated_dispatch'
           WHERE id = ?`,
          action_id
        );

        await tx.run("UPDATE runs SET status = 'active', updated_at = datetime('now') WHERE id = ?", id);
      });

      return NextResponse.json({
        success: true,
        message: 'Action approved! Live platform enrollment dispatched & calendar blocks scheduled.',
        live_execution: true,
        execution_mode: 'live_automated_dispatch',
        action_type: action.action_type,
        executed_at: new Date().toISOString(),
        enrollment_summary: {
          platforms_enrolled: enrollmentSummary.total_platforms_targeted,
          successful_dispatches: enrollmentSummary.successful_enrollments,
          records: enrollmentSummary.enrollment_records,
        },
        calendar_integration: {
          google_calendar_url: enrollmentSummary.google_calendar_sync_url,
          batch_study_blocks_count: proposedData.weeks?.length ?? run.horizon_weeks,
          total_hours_blocked: proposedData.total_hours ?? run.total_hours,
          rfc_5545_ics_available: true,
        },
      });
    }

    await db.run(
      `UPDATE actions
       SET status = 'rejected', approved_at = datetime('now')
       WHERE id = ?`,
      action_id
    );

    return NextResponse.json({
      success: true,
      message: 'Action rejected by learner. No external calendar blocks or platform enrollments were dispatched.',
      action_id,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to process approval', 500);
  }
}
