import { NextRequest, NextResponse } from 'next/server';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
let lastPrune = Date.now();

function pruneExpired(now: number) {
  if (now - lastPrune < 60_000) return;
  lastPrune = now;
  for (const [key, b] of buckets.entries()) {
    if (b.resetAt <= now) {
      buckets.delete(key);
    }
  }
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
 * Lightweight sliding-window-like fixed-bucket rate limiter per client IP.
 * Returns null if allowed, or a 429 NextResponse if exceeded.
 */
export function checkRateLimit(
  req: NextRequest,
  { bucket, limit, windowMs }: RateLimitOptions
): NextResponse | null {
  const now = Date.now();
  pruneExpired(now);

  const ip = getClientIp(req);
  const key = `${bucket}:${ip}`;
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }

  existing.count += 1;
  if (existing.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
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

  return null;
}
