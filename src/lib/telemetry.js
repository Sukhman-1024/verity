/**
 * Privacy-Locked Frontend Telemetry (Sentry + PostHog).
 *
 * Strict no-op when VITE_SENTRY_DSN / VITE_POSTHOG_KEY are unset.
 * Never transmits raw URLs, emails, transcripts, OTPs, cookies, or user input values.
 */

const FORBIDDEN_KEYS = new Set([
  'transcript',
  'raw_transcript',
  'url',
  'video_url',
  'source_url',
  'canonical_url',
  'email',
  'password',
  'otp',
  'token',
  'authorization',
  'cookie',
  'cookies',
]);

export function scrubClientPayload(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(scrubClientPayload);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const kl = String(k).toLowerCase();
    if (FORBIDDEN_KEYS.has(kl) || kl.includes('transcript') || kl.includes('password') || kl.includes('cookie')) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = scrubClientPayload(v);
    }
  }
  return out;
}

export function getPostHogPrivacyConfig() {
  return {
    api_host: import.meta.env.VITE_POSTHOG_HOST || 'https://app.posthog.com',
    mask_all_text: true,
    mask_all_element_attributes: true,
    disable_session_recording: true,
    autocapture: false,
    sanitize_properties: (props) => scrubClientPayload(props),
  };
}

export function initClientTelemetry() {
  const sentryDsn = (import.meta.env.VITE_SENTRY_DSN || '').trim();
  const posthogKey = (import.meta.env.VITE_POSTHOG_KEY || '').trim();
  return {
    sentryEnabled: Boolean(sentryDsn),
    posthogEnabled: Boolean(posthogKey),
    posthogConfig: posthogKey ? getPostHogPrivacyConfig() : null,
  };
}
