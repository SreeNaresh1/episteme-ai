import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

function constantTimeEquals(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Check if the request carries a valid EPISTEME_ADMIN_KEY.
 */
export function isAdminRequest(req: NextRequest): boolean {
  const adminKey = process.env.EPISTEME_ADMIN_KEY;
  if (!adminKey || adminKey.length < 12) return false;

  const headerKey = req.headers.get('x-admin-key')?.trim();
  if (headerKey && constantTimeEquals(headerKey, adminKey)) {
    return true;
  }

  const auth = req.headers.get('authorization')?.trim();
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token && constantTimeEquals(token, adminKey)) {
      return true;
    }
  }

  return false;
}

/**
 * Check whether demo/test mutation routes should be permitted on this request.
 * Allowed in non-production environments, when ENABLE_DEMO_TOOLS=true, or with valid admin key.
 */
export function isDemoToolsAllowed(req: NextRequest): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  if (process.env.ENABLE_DEMO_TOOLS === 'true') return true;
  return isAdminRequest(req);
}

/**
 * Verify that the caller owns the run or is an authenticated admin.
 * Unowned legacy/seeded runs (owner_id === null) remain accessible for demo compatibility.
 */
export function canAccessRun(
  req: NextRequest,
  runOwnerId: string | null | undefined,
  sessionId: string | null
): boolean {
  if (isAdminRequest(req)) return true;
  if (!runOwnerId) return true;
  return Boolean(sessionId && sessionId === runOwnerId);
}
