import { NextRequest, NextResponse } from 'next/server';
import { getDb, type AppDb, type DbCheckpoint } from '@/lib/db';
import {
  generateMilestonesForWeeks,
  calculateOutcomesReport,
  LearningCheckpoint,
  CareerReadinessReport,
} from '@/lib/learningOutcomes';
import { getExistingSessionId } from '@/lib/security/session';
import { canAccessRun, isDemoToolsAllowed } from '@/lib/security/adminAuth';
import { apiErrorResponse } from '@/lib/security/apiErrors';

function mapCheckpoints(rows: DbCheckpoint[]): LearningCheckpoint[] {
  return rows.map((c) => ({
    id: c.id,
    week_id: c.week_id,
    run_id: c.run_id,
    week_number: c.week_number,
    phase: c.phase as LearningCheckpoint['phase'],
    milestone_title: c.milestone_title,
    deliverable: c.deliverable,
    verification_rubric: c.verification_rubric ? JSON.parse(c.verification_rubric) : [],
    is_completed: Boolean(c.is_completed),
    completed_at: c.completed_at,
    learner_notes: c.learner_notes,
    verification_score: c.verification_score,
  }));
}

async function persistCertificateIfEarned(
  db: AppDb,
  runId: string,
  goal: string,
  report: CareerReadinessReport
) {
  if (!report.certificate) return;
  await db.run(
    `INSERT OR IGNORE INTO certificates (certificate_id, run_id, goal, learner_title, verification_hash)
     VALUES (?, ?, ?, ?, ?)`,
    report.certificate.certificate_id,
    runId,
    goal,
    report.certificate.learner_title,
    report.certificate.verification_hash
  );
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const db = await getDb();

    const run = await db.get<{
      id: string;
      owner_id: string | null;
      goal: string;
      weekly_hours: number;
      horizon_weeks: number;
    }>('SELECT id, owner_id, goal, weekly_hours, horizon_weeks FROM runs WHERE id = ?', id);

    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    }

    if (!canAccessRun(req, run.owner_id, getExistingSessionId(req))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    let dbCheckpoints = await db.all<DbCheckpoint>(
      'SELECT * FROM learning_checkpoints WHERE run_id = ? ORDER BY week_number ASC',
      id
    );

    if (dbCheckpoints.length === 0) {
      const weeks = await db.all<{
        id: string;
        week_number: number;
        title: string;
        hours_allocated: number;
      }>(
        'SELECT id, week_number, title, hours_allocated FROM weeks WHERE run_id = ? ORDER BY week_number ASC',
        id
      );

      if (weeks.length > 0) {
        const generated = generateMilestonesForWeeks(id, weeks);
        await db.transaction(async (tx) => {
          for (const c of generated) {
            await tx.run(
              `INSERT INTO learning_checkpoints (
                id, week_id, run_id, week_number, phase, milestone_title, deliverable,
                verification_rubric, is_completed, completed_at, learner_notes, verification_score
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              c.id,
              c.week_id,
              c.run_id,
              c.week_number,
              c.phase,
              c.milestone_title,
              c.deliverable,
              JSON.stringify(c.verification_rubric),
              c.is_completed ? 1 : 0,
              c.completed_at,
              c.learner_notes,
              c.verification_score
            );
          }
        });

        dbCheckpoints = await db.all<DbCheckpoint>(
          'SELECT * FROM learning_checkpoints WHERE run_id = ? ORDER BY week_number ASC',
          id
        );
      }
    }

    const checkpoints = mapCheckpoints(dbCheckpoints);
    const report = calculateOutcomesReport(id, run.goal, checkpoints, run.weekly_hours);
    await persistCertificateIfEarned(db, id, run.goal, report);

    return NextResponse.json({ report, checkpoints });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to load learning progress', 500);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    let body: {
      checkpoint_id?: string;
      is_completed?: boolean;
      learner_notes?: string;
      verification_score?: number;
      complete_all?: boolean;
    } = {};

    try {
      body = (await req.json()) as typeof body;
    } catch {
      body = {};
    }

    const db = await getDb();
    const run = await db.get<{
      id: string;
      owner_id: string | null;
      goal: string;
      weekly_hours: number;
    }>('SELECT id, owner_id, goal, weekly_hours FROM runs WHERE id = ?', id);

    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    }

    if (!canAccessRun(req, run.owner_id, getExistingSessionId(req))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (body.complete_all) {
      if (!isDemoToolsAllowed(req)) {
        return NextResponse.json(
          { error: 'Bulk completion shortcut is disabled in production.' },
          { status: 403 }
        );
      }
      await db.run(
        `UPDATE learning_checkpoints
         SET is_completed = 1, completed_at = datetime('now'), verification_score = 5
         WHERE run_id = ?`,
        id
      );
    } else if (body.checkpoint_id && typeof body.checkpoint_id === 'string') {
      const isCompleted = body.is_completed !== false ? 1 : 0;
      const completedAt = isCompleted ? new Date().toISOString() : null;
      const notes =
        typeof body.learner_notes === 'string' ? body.learner_notes.slice(0, 2000) : null;
      const score =
        typeof body.verification_score === 'number' &&
        Number.isInteger(body.verification_score) &&
        body.verification_score >= 1 &&
        body.verification_score <= 5
          ? body.verification_score
          : null;

      await db.run(
        `UPDATE learning_checkpoints
         SET is_completed = ?,
             completed_at = ?,
             learner_notes = COALESCE(?, learner_notes),
             verification_score = COALESCE(?, verification_score)
         WHERE id = ? AND run_id = ?`,
        isCompleted,
        completedAt,
        notes,
        score,
        body.checkpoint_id,
        id
      );
    } else {
      return NextResponse.json({ error: 'checkpoint_id or complete_all required' }, { status: 400 });
    }

    const dbCheckpoints = await db.all<DbCheckpoint>(
      'SELECT * FROM learning_checkpoints WHERE run_id = ? ORDER BY week_number ASC',
      id
    );

    const checkpoints = mapCheckpoints(dbCheckpoints);
    const report = calculateOutcomesReport(id, run.goal, checkpoints, run.weekly_hours);
    await persistCertificateIfEarned(db, id, run.goal, report);

    return NextResponse.json({ success: true, report, checkpoints });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to update progress', 500);
  }
}
