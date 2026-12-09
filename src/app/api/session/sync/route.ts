import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { sha256Hex } from '@/lib/security/ids';
import { checkRateLimit } from '@/lib/security/rateLimit';
import { attachSessionCookie, getExistingSessionId, resolveSession } from '@/lib/security/session';
import { apiErrorResponse } from '@/lib/security/apiErrors';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createReadableSyncCode(): string {
  const bytes = crypto.randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) {
    chars += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `EPIS-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function normalizeSyncCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.startsWith('EPIS') && clean.length === 12) {
    return `EPIS-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
  }
  return raw.trim().toUpperCase();
}

export async function GET(req: NextRequest) {
  try {
    const sid = getExistingSessionId(req);
    if (!sid) {
      return NextResponse.json({ has_session: false, runs_count: 0 });
    }
    const db = await getDb();
    const row = await db.get<{ count: number }>(
      'SELECT COUNT(*) as count FROM runs WHERE owner_id = ?',
      sid
    );
    return NextResponse.json({
      has_session: true,
      runs_count: Number(row?.count ?? 0),
    });
  } catch (err) {
    return apiErrorResponse(err, 'Failed to read workspace session', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const limited = await checkRateLimit(req, {
      bucket: 'session-sync',
      limit: 15,
      windowMs: 60_000,
    });
    if (limited) return limited;

    let body: { action?: string; sync_code?: string } = {};
    try {
      body = (await req.json()) as { action?: string; sync_code?: string };
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const db = await getDb();
    const nowIso = new Date().toISOString();

    if (body.action === 'generate') {
      const session = resolveSession(req);
      const syncCode = createReadableSyncCode();
      const codeHash = sha256Hex(syncCode, 64);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      await db.run('DELETE FROM workspace_sync_codes WHERE expires_at <= ?', nowIso);
      await db.run(
        'INSERT INTO workspace_sync_codes (code_hash, owner_id, expires_at) VALUES (?, ?, ?)',
        codeHash,
        session.sessionId,
        expiresAt
      );

      const res = NextResponse.json({
        sync_code: syncCode,
        expires_at: expiresAt,
      });
      return session.isNew ? attachSessionCookie(res, session.sessionId) : res;
    }

    if (body.action === 'claim') {
      if (typeof body.sync_code !== 'string' || !body.sync_code.trim()) {
        return NextResponse.json({ error: 'sync_code is required' }, { status: 400 });
      }
      const normalized = normalizeSyncCode(body.sync_code);
      if (!/^EPIS-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalized)) {
        return NextResponse.json(
          { error: 'Invalid sync code format (expected EPIS-XXXX-XXXX)' },
          { status: 400 }
        );
      }

      const codeHash = sha256Hex(normalized, 64);
      const record = await db.get<{ code_hash: string; owner_id: string; expires_at: string }>(
        'SELECT code_hash, owner_id, expires_at FROM workspace_sync_codes WHERE code_hash = ? AND expires_at > ?',
        codeHash,
        nowIso
      );

      if (!record) {
        return NextResponse.json(
          { error: 'Sync code is invalid or expired' },
          { status: 404 }
        );
      }

      // Single-use consumption
      await db.run('DELETE FROM workspace_sync_codes WHERE code_hash = ?', codeHash);

      const runsRow = await db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM runs WHERE owner_id = ?',
        record.owner_id
      );

      const res = NextResponse.json({
        success: true,
        runs_count: Number(runsRow?.count ?? 0),
        message: 'Workspace synced to this device.',
      });
      return attachSessionCookie(res, record.owner_id);
    }

    return NextResponse.json(
      { error: 'action must be "generate" or "claim"' },
      { status: 400 }
    );
  } catch (err) {
    return apiErrorResponse(err, 'Workspace sync failed', 500);
  }
}
