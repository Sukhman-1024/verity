/**
 * Strict URL sanitizer allowing only http: and https: absolute URLs.
 * Blocks javascript:, data:, vbscript:, file:, and malformed values.
 */
export function getSafeHttpUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}
