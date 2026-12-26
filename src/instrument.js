import * as Sentry from '@sentry/react';

const REDACTED = '[REDACTED]';
const SENSITIVE_KEY_RE = /(transcript|token|password|api_key|url)/i;
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key']);

function redactDeep(value, seen = new WeakSet()) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactDeep(item, seen));
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = REDACTED;
    } else {
      out[key] = redactDeep(val, seen);
    }
  }
  return out;
}

export function scrubSentryEvent(event) {
  if (!event || typeof event !== 'object') {
    return event;
  }

  if (event.user && typeof event.user === 'object') {
    delete event.user.email;
    delete event.user.ip_address;
    delete event.user.username;
  }

  if (event.request && typeof event.request === 'object') {
    if (event.request.headers && typeof event.request.headers === 'object') {
      const cleanedHeaders = {};
      for (const [key, val] of Object.entries(event.request.headers)) {
        if (SENSITIVE_HEADERS.has(key.toLowerCase())) {
          cleanedHeaders[key] = REDACTED;
        } else {
          cleanedHeaders[key] = val;
        }
      }
      event.request.headers = cleanedHeaders;
    }
    if ('data' in event.request && event.request.data !== undefined) {
      event.request.data = redactDeep(event.request.data);
    }
  }

  if (event.extra && typeof event.extra === 'object') {
    event.extra = redactDeep(event.extra);
  }

  if (event.contexts && typeof event.contexts === 'object') {
    event.contexts = redactDeep(event.contexts);
  }

  return event;
}

const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
    sendDefaultPii: false,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: import.meta.env.PROD ? 0.2 : 1.0,
    tracePropagationTargets: ['localhost', '127.0.0.1', /^\/api/],
    beforeSend: scrubSentryEvent,
  });
}
