import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { logEvent } from '@/lib/observability/logger';

export const SESSION_COOKIE_NAME = 'episteme_sid';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

let cachedSecret: string | null = null;
let warnedMissingSecret = false;

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET || process.env.EPISTEME_SIGNING_SECRET;
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }

  if (cachedSecret) return cachedSecret;

  if (process.env.NODE_ENV === 'production' && !warnedMissingSecret) {
    warnedMissingSecret = true;
    logEvent(
      'warn',
      'SESSION_SECRET is not configured; using instance-local fallback key'
    );
  }

  const isServerless = process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
  const secretPath = isServerless
    ? '/tmp/.episteme_session_secret'
    : path.join(process.cwd(), 'data', '.session_secret');

  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf-8').trim();
      if (existing.length >= 32) {
        cachedSecret = existing;
        return existing;
      }
    }
    const dir = path.dirname(secretPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    cachedSecret = generated;
    return generated;
  } catch {
    cachedSecret = crypto.randomBytes(32).toString('hex');
    return cachedSecret;
  }
}

function signSessionId(sid: string): string {
  const mac = crypto
    .createHmac('sha256', getSessionSecret())
    .update(sid)
    .digest('base64url');
  return `${sid}.${mac}`;
}

function verifySignedToken(token: string | undefined): string | null {
  if (!token) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const sid = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!sid || !sig) return null;

  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(sid)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;

  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return sid;
}

export interface SessionResolution {
  sessionId: string;
  isNew: boolean;
}

/**
 * Extract a verified session ID from the signed cookie or header,
 * or mint a new session ID if none is present.
 */
export function resolveSession(req: NextRequest): SessionResolution {
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verifiedCookie = verifySignedToken(cookieVal);
  if (verifiedCookie) {
    return { sessionId: verifiedCookie, isNew: false };
  }

  const headerVal = req.headers.get('x-episteme-session') ?? undefined;
  const verifiedHeader = verifySignedToken(headerVal);
  if (verifiedHeader) {
    return { sessionId: verifiedHeader, isNew: false };
  }

  return { sessionId: crypto.randomUUID(), isNew: true };
}

/**
 * Read an existing verified session without creating a new one.
 */
export function getExistingSessionId(req: NextRequest): string | null {
  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verifiedCookie = verifySignedToken(cookieVal);
  if (verifiedCookie) return verifiedCookie;

  const headerVal = req.headers.get('x-episteme-session') ?? undefined;
  return verifySignedToken(headerVal);
}

/**
 * Attach signed HttpOnly session cookie to a NextResponse when newly created.
 */
export function attachSessionCookie(res: NextResponse, sessionId: string): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, signSessionId(sessionId), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
  return res;
}
