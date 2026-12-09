import { reportExternalError } from './errorReporter';

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogContext {
  request_id?: string;
  route?: string;
  [key: string]: unknown;
}

/**
 * Emit structured JSON logs in production and readable logs in development.
 * Automatically forwards production error events to external alerting if configured.
 */
export function logEvent(level: LogLevel, message: string, context: LogContext = {}): void {
  const { cause_error, ...safeContext } = context;
  const payload = {
    ts: new Date().toISOString(),
    level,
    message,
    ...safeContext,
  };

  if (level === 'error' && process.env.NODE_ENV === 'production') {
    reportExternalError(message, { ...safeContext, cause_error });
  }

  if (process.env.NODE_ENV === 'production') {
    const line = JSON.stringify(payload);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
    return;
  }

  const tag = `[${level.toUpperCase()}]`;
  if (level === 'error') {
    console.error(tag, message, safeContext);
  } else if (level === 'warn') {
    console.warn(tag, message, safeContext);
  } else {
    console.log(tag, message, safeContext);
  }
}
