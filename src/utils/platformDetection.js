/**
 * Live domain detection for Verity URL input.
 * Supports Instagram, YouTube, Reddit, and X (Twitter).
 */

function extractHostname(rawInput) {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function matchesDomain(hostname, targetDomain) {
  return hostname === targetDomain || hostname.endsWith(`.${targetDomain}`);
}

export function isYouTubePostUrl(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return false;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    const hostname = parsed.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '');
    if (hostname !== 'youtube.com') return false;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[0].toLowerCase() === 'post') return true;
    if (parts.length >= 1 && parts[parts.length - 1].toLowerCase() === 'community') {
      return Boolean(parsed.searchParams.get('lb')?.trim());
    }
    return false;
  } catch {
    return false;
  }
}

export function detectPlatformFromUrl(rawInput) {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      status: 'idle',
      platform: null,
      platformName: null,
      label: null,
    };
  }

  const hostname = extractHostname(trimmed);
  if (!hostname || !hostname.includes('.')) {
    return {
      status: 'unsupported',
      platform: 'unknown',
      platformName: 'Unsupported',
      label: 'Unsupported',
    };
  }

  if (matchesDomain(hostname, 'instagram.com')) {
    return {
      status: 'active',
      platform: 'instagram',
      platformName: 'Instagram',
      label: 'Instagram',
    };
  }

  if (matchesDomain(hostname, 'youtube.com') || matchesDomain(hostname, 'youtu.be')) {
    const isPost = isYouTubePostUrl(trimmed);
    return {
      status: 'active',
      platform: 'youtube',
      platformName: 'YouTube',
      label: isPost ? 'YouTube Post' : 'YouTube',
    };
  }

  if (
    matchesDomain(hostname, 'reddit.com') ||
    matchesDomain(hostname, 'redd.it') ||
    matchesDomain(hostname, 'v.redd.it')
  ) {
    return {
      status: 'active',
      platform: 'reddit',
      platformName: 'Reddit',
      label: 'Reddit',
    };
  }

  if (matchesDomain(hostname, 'x.com') || matchesDomain(hostname, 'twitter.com')) {
    return {
      status: 'active',
      platform: 'x',
      platformName: 'X',
      label: 'X',
    };
  }

  return {
    status: 'unsupported',
    platform: 'unknown',
    platformName: 'Unsupported',
    label: 'Unsupported',
  };
}

export const ACCEPTED_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.mp3'];
export const ACCEPTED_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
export const ACCEPTED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const ACCEPTED_MEDIA_EXTENSIONS = [
  ...ACCEPTED_VIDEO_EXTENSIONS,
  ...ACCEPTED_IMAGE_EXTENSIONS,
];

export function isImageMediaFile(file) {
  if (!file) return false;
  const mime = (file.type || '').toLowerCase();
  if (ACCEPTED_IMAGE_MIME_TYPES.includes(mime)) return true;
  const lower = (file.name || '').toLowerCase();
  return ACCEPTED_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isSupportedMediaFile(file) {
  if (!file) return false;
  const mime = (file.type || '').toLowerCase();
  if (ACCEPTED_IMAGE_MIME_TYPES.includes(mime)) return true;
  const lower = (file.name || '').toLowerCase();
  return ACCEPTED_MEDIA_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** idx;
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}
