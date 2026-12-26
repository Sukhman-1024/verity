/**
 * Strict semantic color, verdict badge, and multi-window sponsor timeline helpers
 * shared across AuditDashboard, NoBsBriefView, and AuditReceiptModal.
 */

export function parseTimestampToSeconds(label) {
  const parts = String(label || '')
    .trim()
    .split(':')
    .map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

export function formatSecondsToTimestamp(totalSec) {
  const sec = Math.max(0, Math.round(Number(totalSec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function resolveSemanticTone(label, fallbackVariant = 'warning') {
  const text = String(label || '').trim().toLowerCase();

  // Strictly lock high-risk / coral rose verdicts first
  if (
    /\b(do not trust|don't trust|low trust|high risk|undisclosed promo|undisclosed 3rd[- ]party|undisclosed third[- ]party|undisclosed sponsor|misleading|low credibility|deceptive|scam|fake)\b/.test(
      text
    )
  ) {
    return 'danger';
  }

  // Strictly lock caution / mixed / self-promo / exaggerated verdicts to warm amber
  if (
    /\b(proceed with caution|caution|mixed|self[- ]promo|paid funnel|own funnel|exaggerated|partially valid|questionable|moderate risk|heavy promo|affiliate)\b/.test(
      text
    )
  ) {
    return 'warning';
  }

  // Strictly lock emerald green to genuinely clean/organic verdicts
  if (
    /\b(worth trusting|transparent\s*&\s*accurate|transparent and accurate|high credibility|100%\s*organic|purely organic|verified|mostly valid|reliable|trustworthy|clean breakdown)\b/.test(
      text
    )
  ) {
    return 'success';
  }

  if (fallbackVariant === 'danger') return 'danger';
  if (fallbackVariant === 'success') return 'success';
  return 'warning';
}

export function resolveAuthenticityTone(label, fallbackVariant = 'warning', counts = null) {
  if (counts && typeof counts === 'object') {
    const verified = Number(counts.verified || 0);
    const exaggerated = Number(counts.exaggerated || 0);
    const misleading = Number(counts.misleading || 0);
    if (misleading > 0 && verified === 0) return 'danger';
    if (exaggerated > 0 || misleading > 0) return 'warning';
  }
  return resolveSemanticTone(label, fallbackVariant);
}

export function resolveDisclosureTone(label, fallbackVariant = 'warning') {
  const text = String(label || '').trim().toLowerCase();
  if (text.includes('explicitly disclosed') || text.includes('#ad')) {
    return 'info';
  }
  return resolveSemanticTone(label, fallbackVariant);
}

export function getSemanticPillClasses(tone) {
  if (tone === 'danger') {
    return 'border-rose-500/30 bg-rose-500/[0.11] text-rose-700';
  }
  if (tone === 'warning') {
    return 'border-amber-500/35 bg-[#F59E0B]/[0.13] text-[#9A3412]';
  }
  if (tone === 'info') {
    return 'border-sky-500/25 bg-sky-500/10 text-sky-700';
  }
  return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700';
}

export function getSemanticBarClass(tone) {
  if (tone === 'danger') return 'bg-[#F43F5E]';
  if (tone === 'warning') return 'bg-[#F59E0B]';
  return 'bg-emerald-500';
}

export function getSemanticHex(tone) {
  if (tone === 'danger') return '#F43F5E';
  if (tone === 'warning') return '#F59E0B';
  return '#10B981';
}

/**
 * Splits overly verbose LLM verdict strings (e.g. "Proceed with Caution – Content is factually accurate...")
 * into a concise badge label + optional qualifier so pills stay crisp and never clip.
 */
export function splitVerdictPhrase(rawLabel) {
  const full = String(rawLabel || 'Proceed with Caution').trim();
  const match = full.match(/^(.{3,36}?)\s+[–—-]\s+(.+)$/);
  if (match && full.length > 38) {
    return { badge: match[1].trim(), note: match[2].trim() };
  }
  return { badge: full, note: '' };
}

export function inferSponsorType(rawType, rawLabel = '', fallbackSummary = '') {
  const t = String(rawType || '').trim().toLowerCase();
  if (t === 'self_promo' || t === 'third_party_sponsor' || t === 'affiliate') {
    return t;
  }
  const combined = `${t} ${rawLabel} ${fallbackSummary}`.toLowerCase();
  if (/(affiliate|coupon|promo code|discount|referral)/.test(combined)) {
    return 'affiliate';
  }
  if (
    /(self|own|course|community|boardroom|newsletter|merch|membership|channel|patreon|coaching|funnel|plush|app|book)/.test(
      combined
    )
  ) {
    return 'self_promo';
  }
  return 'third_party_sponsor';
}

export function getSponsorTypeMeta(type, isUndisclosed = false) {
  if (type === 'self_promo') {
    return {
      shortLabel: 'Self-Promo',
      fullLabel: 'Self-Promo / Own Funnel',
      markerClass:
        'bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.55)]',
      dotClass: 'bg-[#F59E0B]',
      badgeClass:
        'border-amber-500/35 bg-[#F59E0B]/[0.12] text-[#9A3412]',
      textClass: 'text-[#9A3412]',
    };
  }
  if (type === 'affiliate') {
    return isUndisclosed
      ? {
          shortLabel: 'Affiliate',
          fullLabel: 'Undisclosed Affiliate Link',
          markerClass:
            'bg-[#F43F5E] shadow-[0_0_8px_rgba(244,63,94,0.55)]',
          dotClass: 'bg-[#F43F5E]',
          badgeClass:
            'border-rose-500/30 bg-rose-500/[0.11] text-rose-700',
          textClass: 'text-rose-700',
        }
      : {
          shortLabel: 'Affiliate',
          fullLabel: 'Affiliate / Coupon Pitch',
          markerClass:
            'bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.55)]',
          dotClass: 'bg-[#F59E0B]',
          badgeClass:
            'border-amber-500/35 bg-[#F59E0B]/[0.12] text-[#9A3412]',
          textClass: 'text-[#9A3412]',
        };
  }
  return {
    shortLabel: '3rd-Party Sponsor',
    fullLabel: isUndisclosed ? 'Undisclosed 3rd-Party Sponsor' : '3rd-Party Sponsor',
    markerClass:
      'bg-[#F43F5E] shadow-[0_0_8px_rgba(244,63,94,0.55)]',
    dotClass: 'bg-[#F43F5E]',
    badgeClass:
      'border-rose-500/30 bg-rose-500/[0.11] text-rose-700',
    textClass: 'text-rose-700',
  };
}

/**
 * Normalizes multi-window sponsor timelines from:
 *  1) `audit.sponsorWindows` (new backend schema)
 *  2) `audit.promoShare.segments` (existing/cached audits)
 *  3) `audit.sponsorWindow` / `audit.promoShare.promoRange` (legacy string fallback)
 */
export function normalizeSponsorWindows(audit) {
  if (!audit) return [];
  const promoPct = Math.max(0, Math.min(100, Math.round(audit?.promoShare?.percentage || 0)));
  if (promoPct <= 0) return [];

  const totalSecRaw = Number(audit?.durationSeconds || 0);
  const parsedTotal = parseTimestampToSeconds(audit?.promoShare?.totalDuration || audit?.durationLabel);
  const totalSec = totalSecRaw > 0 ? totalSecRaw : parsedTotal || 0;
  const summary = String(audit?.promoShare?.summary || '');

  const buildEntry = (item) => {
    const startLabel = String(item.start || item.startLabel || '').trim();
    const endLabel = String(item.end || item.endLabel || '').trim();
    const parsedStart = Number.isFinite(Number(item.start_sec))
      ? Number(item.start_sec)
      : parseTimestampToSeconds(startLabel);
    const parsedEnd = Number.isFinite(Number(item.end_sec))
      ? Number(item.end_sec)
      : parseTimestampToSeconds(endLabel);

    let startPct = Number.isFinite(Number(item.startPct)) ? Number(item.startPct) : null;
    let widthPct = Number.isFinite(Number(item.widthPct)) ? Number(item.widthPct) : null;

    if (totalSec > 0 && parsedStart !== null && parsedEnd !== null && parsedEnd >= parsedStart) {
      startPct = (Math.max(0, Math.min(totalSec, parsedStart)) / totalSec) * 100;
      widthPct = ((Math.min(totalSec, parsedEnd) - Math.max(0, parsedStart)) / totalSec) * 100;
    }

    if (startPct === null) startPct = 0;
    if (widthPct === null) widthPct = promoPct;
    startPct = Math.max(0, Math.min(100, startPct));
    widthPct = Math.max(0, Math.min(100 - startPct, widthPct));

    const resolvedStartSec =
      parsedStart !== null ? parsedStart : totalSec > 0 ? Math.round((startPct / 100) * totalSec) : null;
    const resolvedEndSec =
      parsedEnd !== null
        ? parsedEnd
        : totalSec > 0
          ? Math.round(((startPct + widthPct) / 100) * totalSec)
          : null;

    const finalStart =
      startLabel || (resolvedStartSec !== null ? formatSecondsToTimestamp(resolvedStartSec) : 'Start');
    const finalEnd =
      endLabel ||
      (resolvedEndSec !== null
        ? formatSecondsToTimestamp(resolvedEndSec)
        : audit?.promoShare?.totalDuration || 'End');

    const type = inferSponsorType(item.type, item.label || '', summary);
    const defaultLabel =
      type === 'self_promo'
        ? 'Self-Promo / Own Funnel'
        : type === 'affiliate'
          ? 'Affiliate Pitch'
          : 'Sponsored Segment';
    const label = String(item.label || '').trim() || defaultLabel;

    return {
      start: finalStart,
      end: finalEnd,
      startSec: resolvedStartSec,
      endSec: resolvedEndSec,
      startPct,
      widthPct,
      type,
      label,
      isWholePost: widthPct >= 99,
    };
  };

  if (Array.isArray(audit?.sponsorWindows) && audit.sponsorWindows.length > 0) {
    return audit.sponsorWindows
      .filter((w) => w && typeof w === 'object')
      .map(buildEntry)
      .sort((a, b) => (a.startSec ?? a.startPct) - (b.startSec ?? b.startPct));
  }

  if (Array.isArray(audit?.promoShare?.segments) && audit.promoShare.segments.length > 0) {
    return audit.promoShare.segments
      .filter((s) => s && typeof s === 'object')
      .map(buildEntry)
      .sort((a, b) => (a.startSec ?? a.startPct) - (b.startSec ?? b.startPct));
  }

  // Graceful fallback for legacy string-only sponsorWindow / promoRange values
  const legacyRange = String(audit?.sponsorWindow || audit?.promoShare?.promoRange || '').trim();
  if (legacyRange && !legacyRange.toLowerCase().includes('no promo')) {
    const regex = /(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:–|—|-|\bto\b)\s*(\d{1,2}:\d{2}(?::\d{2})?)/gi;
    const matches = [];
    let m;
    while ((m = regex.exec(legacyRange)) !== null) {
      matches.push(buildEntry({ start: m[1], end: m[2] }));
    }
    if (matches.length > 0) {
      return matches.sort((a, b) => (a.startSec ?? a.startPct) - (b.startSec ?? b.startPct));
    }
  }

  return [];
}
