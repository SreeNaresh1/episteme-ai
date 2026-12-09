import { NextRequest, NextResponse } from 'next/server';
import { getDb, getJournalMode } from '@/lib/db';
import { apiErrorResponse } from '@/lib/security/apiErrors';
import { isDemoToolsAllowed } from '@/lib/security/adminAuth';
import { isErrorReportingConfigured } from '@/lib/observability/errorReporter';

export async function GET(req: NextRequest) {
  try {
    const db = await getDb();
    const runsCount = await db.get<{ count: number }>('SELECT COUNT(*) as count FROM runs');
    const testsCount = await db.get<{ count: number }>('SELECT COUNT(*) as count FROM test_results');
    const journalMode = await getJournalMode();

    return NextResponse.json({
      status: 'healthy',
      system: 'Episteme AI — Autonomous Self-Healing Learning Path Engine',
      policy: 'episteme-agentic-v2',
      timestamp: new Date().toISOString(),
      uptime_seconds: Math.round(process.uptime()),
      features: {
        demo_tools_enabled: isDemoToolsAllowed(req),
        error_reporting_configured: isErrorReportingConfigured(),
        cross_device_sync_enabled: true,
      },
      database: {
        status: 'connected',
        storage_backend: db.mode,
        journal_mode: journalMode,
        total_runs: Number(runsCount?.count ?? 0),
        total_tests_executed: Number(testsCount?.count ?? 0),
      },
      engines: {
        crawler: 'SSRF-Guarded Anti-Scraping Resilient Modern Sec-Ch-Ua Crawler',
        dom_inspector: 'Cheerio Headless Parser v1.2.0',
        platform_enrollment: 'Coursera Free Audit & Google Calendar Deep-Link Dispatcher',
        reasoning: 'Google Gemini 2.0 Flash + Prerequisite Topological DAG Solver',
      },
    });
  } catch (err) {
    return apiErrorResponse(err, 'Service health check failed', 503);
  }
}
