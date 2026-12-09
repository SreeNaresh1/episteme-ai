import * as Sentry from '@sentry/nextjs';
import { after } from 'next/server';

export function isErrorReportingConfigured(): boolean {
  return Boolean(
    process.env.SENTRY_DSN?.trim() ||
      process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() ||
      process.env.ALERT_WEBHOOK_URL?.trim()
  );
}

function scheduleFlush(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    // Outside a Next.js request context (e.g. unit test / CLI): run best-effort
    void task().catch(() => undefined);
  }
}

/**
 * Report server errors to Sentry (via @sentry/nextjs) and optional Discord/Slack webhook.
 * Uses Next.js `after()` so Vercel serverless waits until delivery completes.
 */
export function reportExternalError(message: string, context: Record<string, unknown> = {}): void {
  const hasSentry = Boolean(process.env.SENTRY_DSN?.trim() || process.env.NEXT_PUBLIC_SENTRY_DSN?.trim());
  const webhookUrl = process.env.ALERT_WEBHOOK_URL?.trim();
  if (!hasSentry && !webhookUrl) return;

  if (hasSentry) {
    Sentry.withScope((scope) => {
      scope.setLevel('error');
      for (const [k, v] of Object.entries(context)) {
        if (k !== 'cause_error') {
          scope.setExtra(k, v);
        }
      }
      if (context.cause_error instanceof Error) {
        Sentry.captureException(context.cause_error);
      } else if (context.error instanceof Error) {
        Sentry.captureException(context.error);
      } else {
        Sentry.captureMessage(message, 'error');
      }
    });
  }

  scheduleFlush(async () => {
    const tasks: Promise<unknown>[] = [];

    if (hasSentry) {
      tasks.push(Sentry.flush(2000).catch(() => undefined));
    }

    if (webhookUrl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const summary = `[Episteme AI][${process.env.NODE_ENV || 'dev'}] ${message} (${JSON.stringify(context).slice(0, 400)})`;
      tasks.push(
        fetch(webhookUrl, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: summary, content: summary, level: 'error', message, context }),
        })
          .catch(() => undefined)
          .finally(() => clearTimeout(timer))
      );
    }

    await Promise.allSettled(tasks);
  });
}
