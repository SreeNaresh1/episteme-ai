import { NextRequest, NextResponse } from 'next/server';
import { runOrganizerAudit } from '@/lib/organizerAudit';
import { getDb } from '@/lib/db';
import { generateId } from '@/lib/security/ids';
import { checkRateLimit } from '@/lib/security/rateLimit';
import { isDemoToolsAllowed } from '@/lib/security/adminAuth';
import { apiErrorResponse } from '@/lib/security/apiErrors';
import fs from 'node:fs';
import path from 'node:path';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    if (!isDemoToolsAllowed(req)) {
      return NextResponse.json(
        { error: 'Audit mutation endpoint is restricted in production.' },
        { status: 403 }
      );
    }

    const limited = await checkRateLimit(req, {
      bucket: 'organizer-audit',
      limit: 10,
      windowMs: 60_000,
    });
    if (limited) return limited;

    const report = await runOrganizerAudit();
    const db = await getDb();

    const logId = generateId();
    await db.run(
      `INSERT INTO organizer_audit_logs (
        id, suite_name, policy, total_checks, passed_checks,
        pass_rate_percentage, duration_ms, audit_hash, report_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      logId,
      report.suite_name,
      report.policy,
      report.total_checks,
      report.passed_checks,
      report.pass_rate_percentage,
      report.total_execution_ms,
      report.organizer_signoff.audit_hash,
      JSON.stringify(report)
    );

    // Best-effort local JSON artifact for CLI inspection (skipped safely in read-only serverless)
    if (process.env.VERCEL !== '1') {
      try {
        const logDir = path.join(process.cwd(), 'data');
        if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
        fs.writeFileSync(
          path.join(logDir, 'organizer_audit_log.json'),
          JSON.stringify(report, null, 2),
          'utf-8'
        );
      } catch {
        // Non-fatal on read-only filesystems
      }
    }

    return NextResponse.json({
      success: true,
      log_id: logId,
      report,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to execute organizer audit', 500);
  }
}

export async function GET() {
  try {
    const db = await getDb();
    const logs = await db.all(
      `SELECT * FROM organizer_audit_logs ORDER BY created_at DESC LIMIT 10`
    );

    return NextResponse.json({ logs });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to load organizer audit logs', 500);
  }
}
