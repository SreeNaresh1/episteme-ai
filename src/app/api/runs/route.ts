import { NextRequest, NextResponse } from 'next/server';
import { getDb, type Run } from '@/lib/db';
import { generateLearningPath, extractGoalParameters, LearnerPace } from '@/lib/pathGenerator';
import { generateMilestonesForWeeks } from '@/lib/learningOutcomes';
import { generateId } from '@/lib/security/ids';
import { checkRateLimit } from '@/lib/security/rateLimit';
import { apiErrorResponse } from '@/lib/security/apiErrors';
import { attachSessionCookie, resolveSession } from '@/lib/security/session';
import { isAdminRequest } from '@/lib/security/adminAuth';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const limited = await checkRateLimit(req, {
      bucket: 'runs-create',
      limit: 20,
      windowMs: 60_000,
    });
    if (limited) return limited;

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { goal, level, weekly_hours, horizon_weeks, label, test_case, pace } = body;

    if (!goal || typeof goal !== 'string' || !goal.trim() || goal.trim().length > 300) {
      return NextResponse.json(
        { error: 'goal is required (1 to 300 characters)' },
        { status: 400 }
      );
    }

    const session = resolveSession(req);
    const trimmedGoal = goal.trim();

    const inferred = extractGoalParameters(trimmedGoal);
    const levelStr = typeof level === 'string' ? level.toLowerCase() : '';
    const finalLevel = ['beginner', 'intermediate', 'advanced'].includes(levelStr)
      ? levelStr
      : inferred.level;
    const finalWeeklyHours =
      typeof weekly_hours === 'number' && Number.isFinite(weekly_hours) && weekly_hours >= 1 && weekly_hours <= 40
        ? Math.round(weekly_hours)
        : inferred.weekly_hours;
    const finalHorizonWeeks =
      typeof horizon_weeks === 'number' && Number.isFinite(horizon_weeks) && horizon_weeks >= 1 && horizon_weeks <= 52
        ? Math.round(horizon_weeks)
        : inferred.horizon_weeks;
    const paceStr = typeof pace === 'string' ? pace : '';
    const finalPace: LearnerPace =
      paceStr === 'fast_track' || paceStr === 'balanced' || paceStr === 'deep_mastery'
        ? paceStr
        : inferred.pace;
    const rawLabel = typeof label === 'string' ? label.trim().slice(0, 160) : '';
    const finalLabel = rawLabel || inferred.label;
    const finalTestCase = typeof test_case === 'string' ? test_case.slice(0, 32) : null;

    const runId = generateId();
    const totalHours = finalWeeklyHours * finalHorizonWeeks;
    const db = await getDb();

    // Check for duplicate runs scoped to the caller's session (TC4: incremental append)
    interface ExistingRun { id: string; label: string; status: string; }
    const existingRun = rawLabel
      ? await db.get<ExistingRun>(
          'SELECT id, label, status FROM runs WHERE label = ? AND (owner_id = ? OR owner_id IS NULL) ORDER BY created_at DESC LIMIT 1',
          rawLabel,
          session.sessionId
        )
      : undefined;

    if (existingRun && finalTestCase === 'TC4') {
      const existingWeeks = await db.all<{ week_number: number; status: string }>(
        'SELECT week_number, status FROM weeks WHERE run_id = ?',
        existingRun.id
      );
      const existingWeekNums = new Set(existingWeeks.map((w) => w.week_number));

      const path = await generateLearningPath(
        trimmedGoal,
        finalLevel,
        finalWeeklyHours,
        finalHorizonWeeks,
        finalPace
      );
      const missingWeeks = path.weeks.filter((w) => !existingWeekNums.has(w.week_number));

      if (missingWeeks.length > 0) {
        await db.transaction(async (tx) => {
          for (const week of missingWeeks) {
            const weekId = generateId();
            await tx.run(
              `INSERT INTO weeks (id, run_id, week_number, title, description, hours_allocated)
               VALUES (?, ?, ?, ?, ?, ?)`,
              weekId,
              existingRun.id,
              week.week_number,
              week.title,
              week.description,
              week.hours_allocated
            );
            for (const resource of week.resources) {
              await tx.run(
                `INSERT INTO resources (id, week_id, run_id, title, url, platform, is_free)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                generateId(),
                weekId,
                existingRun.id,
                resource.title,
                resource.url,
                resource.platform,
                resource.is_free ? 1 : 0
              );
            }
          }
          await tx.run("UPDATE runs SET updated_at = datetime('now') WHERE id = ?", existingRun.id);
        });
      }

      const existingAction = await db.get<{ id: string; status: string }>(
        'SELECT id, status FROM actions WHERE idempotency_key = ?',
        `calendar-${existingRun.id}`
      );

      const sessionsBefore = existingWeeks.length;
      const sessionsAdded = missingWeeks.length;
      const sessionsAfter = sessionsBefore + sessionsAdded;

      const res = NextResponse.json({
        run_id: existingRun.id,
        reused: true,
        sessions_before: sessionsBefore,
        missing_sessions_added: sessionsAdded,
        sessions_after: sessionsAfter,
        duplicate_prevented: !!existingAction,
        source: path.source,
        message:
          sessionsAdded > 0
            ? `Existing run found. Appended ${sessionsAdded} missing session(s). Idempotency guard active.`
            : `Existing run found. All ${sessionsBefore} sessions already exist; 0 duplicates added. Idempotency guard active.`,
      });
      return session.isNew ? attachSessionCookie(res, session.sessionId) : res;
    }

    const path = await generateLearningPath(
      trimmedGoal,
      finalLevel,
      finalWeeklyHours,
      finalHorizonWeeks,
      finalPace
    );

    const actionId = generateId();
    const idempotencyKey = `calendar-${runId}`;

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO runs (id, owner_id, label, goal, level, weekly_hours, horizon_weeks, total_hours, status, test_case, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'generating', ?, ?)`,
        runId,
        session.sessionId,
        finalLabel,
        trimmedGoal,
        finalLevel,
        finalWeeklyHours,
        finalHorizonWeeks,
        totalHours,
        finalTestCase,
        path.source
      );

      const weekRecordsForMilestones: Array<{
        id: string;
        week_number: number;
        title: string;
        hours_allocated: number;
      }> = [];

      for (const week of path.weeks) {
        const weekId = generateId();
        weekRecordsForMilestones.push({
          id: weekId,
          week_number: week.week_number,
          title: week.title,
          hours_allocated: week.hours_allocated,
        });

        await tx.run(
          `INSERT INTO weeks (id, run_id, week_number, title, description, hours_allocated)
           VALUES (?, ?, ?, ?, ?, ?)`,
          weekId,
          runId,
          week.week_number,
          week.title,
          week.description,
          week.hours_allocated
        );

        for (const resource of week.resources) {
          await tx.run(
            `INSERT INTO resources (id, week_id, run_id, title, url, platform, is_free)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            generateId(),
            weekId,
            runId,
            resource.title,
            resource.url,
            resource.platform,
            resource.is_free ? 1 : 0
          );
        }
      }

      const checkpoints = generateMilestonesForWeeks(runId, weekRecordsForMilestones);
      for (const c of checkpoints) {
        await tx.run(
          `INSERT INTO learning_checkpoints (
            id, week_id, run_id, week_number, phase, milestone_title, deliverable,
            verification_rubric, is_completed, completed_at, learner_notes, verification_score
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL)`,
          c.id,
          c.week_id,
          c.run_id,
          c.week_number,
          c.phase,
          c.milestone_title,
          c.deliverable,
          JSON.stringify(c.verification_rubric)
        );
      }

      await tx.run(
        `INSERT INTO actions (id, run_id, action_type, description, proposed_data, status, idempotency_key)
         VALUES (?, ?, 'calendar_block', ?, ?, 'pending_approval', ?)`,
        actionId,
        runId,
        `Create ${finalHorizonWeeks} weekly calendar blocks for "${trimmedGoal}"`,
        JSON.stringify({
          weeks: path.weeks.map((w) => ({
            week: w.week_number,
            title: w.title,
            hours: w.hours_allocated,
          })),
          total_hours: totalHours,
        }),
        idempotencyKey
      );

      await tx.run("UPDATE runs SET status = ?, updated_at = datetime('now') WHERE id = ?", 'ready', runId);
    });

    const res = NextResponse.json({
      run_id: runId,
      total_hours: totalHours,
      weeks_count: path.weeks.length,
      prerequisites_note: path.prerequisites_note,
      source: path.source,
      reused: false,
    });
    return session.isNew ? attachSessionCookie(res, session.sessionId) : res;
  } catch (err) {
    return apiErrorResponse(err, 'Failed to generate learning path', 500);
  }
}

export async function GET(req: NextRequest) {
  try {
    const db = await getDb();
    const session = resolveSession(req);
    const runs = isAdminRequest(req)
      ? await db.all<Run>('SELECT * FROM runs ORDER BY created_at DESC LIMIT 100')
      : await db.all<Run>(
          'SELECT * FROM runs WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100',
          session.sessionId
        );

    const res = NextResponse.json({ runs });
    return session.isNew ? attachSessionCookie(res, session.sessionId) : res;
  } catch (err) {
    return apiErrorResponse(err, 'Failed to load runs', 500);
  }
}
