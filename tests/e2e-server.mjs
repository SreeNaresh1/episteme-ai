import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return res;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function extractCookie(res, name) {
  const setCookie = res.headers.getSetCookie?.() || [];
  for (const raw of setCookie) {
    const part = raw.split(';')[0];
    if (part.startsWith(`${name}=`)) {
      return part;
    }
  }
  const fallback = res.headers.get('set-cookie') || '';
  const match = fallback.match(new RegExp(`${name}=[^;]+`));
  return match ? match[0] : '';
}

async function runE2E() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'episteme-e2e-'));
  const dbPath = path.join(tmpDir, 'e2e.db');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminKey = 'test-admin-key-123456';

  const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
  const server = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      EPISTEME_DB_PATH: dbPath,
      SESSION_SECRET: 'test-session-secret-32-chars-minimum-ok',
      EPISTEME_SIGNING_SECRET: 'test-signing-secret-32-chars-minimum-ok',
      EPISTEME_ADMIN_KEY: adminKey,
      ENABLE_DEMO_TOOLS: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  server.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString();
  });

  try {
    // 1. Health & Security Headers
    const healthRes = await waitForHealth(baseUrl);
    const health = await healthRes.json();
    assert.equal(health.status, 'healthy');
    assert.equal(health.database.journal_mode, 'WAL');
    assert.equal(health.features.demo_tools_enabled, false);
    assert.equal(health.features.cross_device_sync_enabled, true);

    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(homeRes.headers.get('x-frame-options'), 'DENY');

    // 2. Create a 26-week plan & verify session cookie + isolation
    const createRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        goal: 'Become a Data Analyst',
        level: 'beginner',
        weekly_hours: 5,
        horizon_weeks: 26,
        label: 'E2E Data Analyst Plan',
      }),
    });
    assert.equal(createRes.status, 200);
    const created = await createRes.json();
    assert.equal(created.weeks_count, 26);
    assert.equal(created.total_hours, 130);
    const cookieA = extractCookie(createRes, 'episteme_sid');
    assert.ok(cookieA.startsWith('episteme_sid='), 'Expected signed session cookie');

    // User A can list and fetch their run
    const listARes = await fetch(`${baseUrl}/api/runs`, { headers: { Cookie: cookieA } });
    assert.equal(listARes.status, 200);
    const listA = await listARes.json();
    assert.equal(listA.runs.length, 1);
    assert.equal(listA.runs[0].id, created.run_id);

    const detailARes = await fetch(`${baseUrl}/api/runs/${created.run_id}`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(detailARes.status, 200);

    // User B (no cookie) cannot list or access User A's run
    const listBRes = await fetch(`${baseUrl}/api/runs`);
    assert.equal(listBRes.status, 200);
    const listB = await listBRes.json();
    assert.equal(listB.runs.length, 0);

    const detailBRes = await fetch(`${baseUrl}/api/runs/${created.run_id}`);
    assert.equal(detailBRes.status, 403);

    // 3. SSRF protection on /api/verify-url
    const ssrfMetadata = await fetch(
      `${baseUrl}/api/verify-url?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`
    );
    assert.equal(ssrfMetadata.status, 400);

    const ssrfLocalhost = await fetch(
      `${baseUrl}/api/verify-url?url=${encodeURIComponent('http://localhost:3000/api/health')}`
    );
    assert.equal(ssrfLocalhost.status, 400);

    // 4. HITL Approval + Idempotency
    const approve1 = await fetch(`${baseUrl}/api/runs/${created.run_id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approve1.status, 200);
    const approveBody = await approve1.json();
    assert.equal(approveBody.success, true);
    assert.ok(approveBody.enrollment_summary.records.length > 0);
    assert.ok(approveBody.calendar_integration.google_calendar_url.includes('calendar.google.com'));

    const approve2 = await fetch(`${baseUrl}/api/runs/${created.run_id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approve2.status, 409);

    // 5. Production demo guards & Certificate issuance/verification
    const blockedInject = await fetch(`${baseUrl}/api/runs/${created.run_id}/inject-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ type: 'udemy' }),
    });
    assert.equal(blockedInject.status, 403);

    const blockedTests = await fetch(`${baseUrl}/api/testcases`, { method: 'POST' });
    assert.equal(blockedTests.status, 403);

    const blockedAudit = await fetch(`${baseUrl}/api/organizer-audit`, { method: 'POST' });
    assert.equal(blockedAudit.status, 403);

    const blockedBulkComplete = await fetch(`${baseUrl}/api/runs/${created.run_id}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ complete_all: true }),
    });
    assert.equal(blockedBulkComplete.status, 403);

    const adminComplete = await fetch(`${baseUrl}/api/runs/${created.run_id}/progress`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieA,
        'x-admin-key': adminKey,
      },
      body: JSON.stringify({ complete_all: true }),
    });
    assert.equal(adminComplete.status, 200);
    const progressData = await adminComplete.json();
    assert.equal(progressData.report.completion_percentage, 100);
    assert.ok(progressData.report.certificate?.certificate_id);

    const certRes = await fetch(
      `${baseUrl}/api/certificates/${progressData.report.certificate.certificate_id}`
    );
    assert.equal(certRes.status, 200);
    const certData = await certRes.json();
    assert.equal(certData.verified, true);
    assert.equal(
      certData.certificate.verification_hash,
      progressData.report.certificate.verification_hash
    );

    // 6. Cross-Device Workspace Sync (generate -> claim -> single-use replay rejection)
    const genSyncRes = await fetch(`${baseUrl}/api/session/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ action: 'generate' }),
    });
    assert.equal(genSyncRes.status, 200);
    const genSync = await genSyncRes.json();
    assert.match(genSync.sync_code, /^EPIS-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const claimSyncRes = await fetch(`${baseUrl}/api/session/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'claim', sync_code: genSync.sync_code }),
    });
    assert.equal(claimSyncRes.status, 200);
    const claimSync = await claimSyncRes.json();
    assert.equal(claimSync.success, true);
    assert.equal(claimSync.runs_count, 1);

    const cookieDeviceB = extractCookie(claimSyncRes, 'episteme_sid');
    assert.ok(cookieDeviceB.startsWith('episteme_sid='));

    const syncedRunsRes = await fetch(`${baseUrl}/api/runs`, {
      headers: { Cookie: cookieDeviceB },
    });
    assert.equal(syncedRunsRes.status, 200);
    const syncedRuns = await syncedRunsRes.json();
    assert.equal(syncedRuns.runs.length, 1);
    assert.equal(syncedRuns.runs[0].id, created.run_id);

    // Replaying the same single-use code must fail with 404
    const replaySyncRes = await fetch(`${baseUrl}/api/session/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'claim', sync_code: genSync.sync_code }),
    });
    assert.equal(replaySyncRes.status, 404);

    console.log('E2E production server verification passed (all 11 checks green)');
  } catch (err) {
    if (stderrBuf) console.error('Server stderr:\n', stderrBuf);
    throw err;
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runE2E().catch((err) => {
  console.error(err);
  process.exit(1);
});
