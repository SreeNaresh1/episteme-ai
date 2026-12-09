import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logEvent } from '@/lib/observability/logger';

interface Bucket {
  count: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, Bucket>();
let lastPrune = Date.now();
let checkCounter = 0;

function pruneMemoryExpired(now: number) {
  if (now - lastPrune < 60_000) return;
  lastPrune = now;
  for (const [key, b] of memoryBuckets.entries()) {
    if (b.resetAt <= now) {
      memoryBuckets.delete(key);
    }
  }
}

function checkMemoryFallback(key: string, limit: number, windowMs: number, now: number): NextResponse | null {
  pruneMemoryExpired(now);
  const existing = memoryBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }

  existing.count += 1;
  if (existing.count > limit) {
    return buildRateLimitResponse(limit, existing.resetAt, now);
  }
  return null;
}

function buildRateLimitResponse(limit: number, resetAt: number, now: number): NextResponse {
  const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));
  return NextResponse.json(
    {
      error: 'Too many requests. Please wait before trying again.',
      retry_after_seconds: retryAfterSec,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(limit),
        'X-RateLimit-Remaining': '0',
      },
    }
  );
}

export function getClientIp(req: NextRequest): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'local';
}

export interface RateLimitOptions {
  bucket: string;
  limit: number;
  windowMs: number;
}

/**
 * Distributed rate limiter backed by Turso/libSQL so limits hold across
 * serverless instances, with an automatic in-memory fallback on DB errors.
 */
export async function checkRateLimit(
  req: NextRequest,
  { bucket, limit, windowMs }: RateLimitOptions
): Promise<NextResponse | null> {
  const now = Date.now();
  const ip = getClientIp(req);
  const key = `${bucket}:${ip}`;
  const nextResetAt = now + windowMs;

  try {
    const db = await getDb();
    const row = await db.get<{ count: number; reset_at: number }>(
      `INSERT INTO rate_limits (key, count, reset_at)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
         reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END
       RETURNING count, reset_at`,
      key,
      nextResetAt,
      now,
      now,
      nextResetAt
    );

    checkCounter += 1;
    if (checkCounter % 100 === 0) {
      void db.run('DELETE FROM rate_limits WHERE reset_at <= ?', now).catch(() => undefined);
    }

    if (row && Number(row.count) > limit) {
      return buildRateLimitResponse(limit, Number(row.reset_at), now);
    }
    return null;
  } catch (err) {
    logEvent('warn', 'Distributed rate limiter fallback to memory', {
      bucket,
      error: err instanceof Error ? err.message : String(err),
    });
    return checkMemoryFallback(key, limit, windowMs, now);
  }
}
