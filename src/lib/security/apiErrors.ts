import { NextResponse } from 'next/server';
import { generateId } from './ids';
import { logEvent } from '@/lib/observability/logger';

/**
 * Return a safe error JSON response without leaking internal stack traces
 * or database internals in production.
 */
export function apiErrorResponse(
  err: unknown,
  publicMessage: string,
  status = 500
): NextResponse {
  const requestId = generateId().slice(0, 8);
  logEvent('error', publicMessage, {
    request_id: requestId,
    status,
    error: err instanceof Error ? err.message : String(err),
    cause_error: err,
  });

  const body: { error: string; request_id: string; detail?: string } = {
    error: publicMessage,
    request_id: requestId,
  };

  if (process.env.NODE_ENV !== 'production') {
    body.detail = err instanceof Error ? err.message : String(err);
  }

  return NextResponse.json(body, { status });
}
