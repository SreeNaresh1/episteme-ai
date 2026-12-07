import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import type { Run, Week, Resource, Action, TestResult, DbCheckpoint, DbEnrollmentRecord } from '@/lib/db';
import { getExistingSessionId } from '@/lib/security/session';
import { canAccessRun } from '@/lib/security/adminAuth';
import { apiErrorResponse } from '@/lib/security/apiErrors';

interface WeekWithResources extends Week {
  resources: Resource[];
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const db = await getDb();

    const run = await db.get<Run>('SELECT * FROM runs WHERE id = ?', id);
    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    }

    if (!canAccessRun(req, run.owner_id, getExistingSessionId(req))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const [weeks, resources, actions, testResults, enrollmentRecords, checkpoints] = await Promise.all([
      db.all<Week>('SELECT * FROM weeks WHERE run_id = ? ORDER BY week_number', id),
      db.all<Resource>('SELECT * FROM resources WHERE run_id = ? ORDER BY created_at', id),
      db.all<Action>('SELECT * FROM actions WHERE run_id = ? ORDER BY created_at', id),
      db.all<TestResult>('SELECT * FROM test_results WHERE run_id = ? ORDER BY created_at', id),
      db.all<DbEnrollmentRecord>('SELECT * FROM enrollment_records WHERE run_id = ? ORDER BY executed_at DESC', id),
      db.all<DbCheckpoint>('SELECT * FROM learning_checkpoints WHERE run_id = ? ORDER BY week_number ASC', id),
    ]);

    const weeksWithResources: WeekWithResources[] = weeks.map((w) => ({
      ...w,
      resources: resources.filter((r) => r.week_id === w.id),
    }));

    return NextResponse.json({
      run,
      weeks: weeksWithResources,
      actions,
      test_results: testResults,
      enrollment_records: enrollmentRecords,
      checkpoints,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to load run details', 500);
  }
}
