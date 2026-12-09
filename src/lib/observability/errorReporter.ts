interface SentryDsnParts {
  endpoint: string;
  publicKey: string;
}

function parseSentryDsn(dsn: string): SentryDsnParts | null {
  try {
    const parsed = new URL(dsn.trim());
    const publicKey = parsed.username;
    const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!publicKey || !projectId || !parsed.host) return null;
    return {
      endpoint: `${parsed.protocol}//${parsed.host}/api/${projectId}/store/`,
      publicKey,
    };
  } catch {
    return null;
  }
}

export function isErrorReportingConfigured(): boolean {
  return Boolean(process.env.SENTRY_DSN?.trim() || process.env.ALERT_WEBHOOK_URL?.trim());
}

/**
 * Best-effort asynchronous error reporting to Sentry DSN and/or Slack/Discord/BetterStack webhook.
 * Never throws or blocks the caller.
 */
export function reportExternalError(message: string, context: Record<string, unknown> = {}): void {
  const sentryDsn = process.env.SENTRY_DSN?.trim();
  const webhookUrl = process.env.ALERT_WEBHOOK_URL?.trim();
  if (!sentryDsn && !webhookUrl) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);

  const tasks: Promise<unknown>[] = [];

  if (sentryDsn) {
    const dsn = parseSentryDsn(sentryDsn);
    if (dsn) {
      const eventPayload = {
        message,
        level: 'error',
        platform: 'node',
        environment: process.env.NODE_ENV || 'development',
        timestamp: Math.floor(Date.now() / 1000),
        extra: context,
      };
      tasks.push(
        fetch(dsn.endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=episteme-logger/1.0, sentry_key=${dsn.publicKey}`,
          },
          body: JSON.stringify(eventPayload),
        }).catch(() => undefined)
      );
    }
  }

  if (webhookUrl) {
    const summary = `[Episteme AI][${process.env.NODE_ENV || 'dev'}] ${message} (${JSON.stringify(context).slice(0, 400)})`;
    tasks.push(
      fetch(webhookUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: summary, content: summary, level: 'error', message, context }),
      }).catch(() => undefined)
    );
  }

  Promise.allSettled(tasks).finally(() => clearTimeout(timer));
}
