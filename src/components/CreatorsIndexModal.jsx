import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import PlatformGlyph from './PlatformGlyph';
import { getSafeHttpUrl } from '../utils/safeUrl';
import { rateLiveCreator, searchLiveCreator } from '../services/auditService';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

const PLATFORM_TABS = [
  { id: 'all', label: 'All' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'twitter', label: 'Twitter' },
];

const PLATFORM_DISPLAY = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  reddit: 'Reddit',
  twitter: 'X / Twitter',
};

const AVATAR_SURFACES = [
  'bg-slate-200/80 text-slate-700 border-slate-300/80',
  'bg-indigo-100/75 text-indigo-800 border-indigo-200/80',
  'bg-stone-200/80 text-stone-700 border-stone-300/80',
  'bg-zinc-200/80 text-zinc-700 border-zinc-300/80',
  'bg-sky-100/70 text-sky-800 border-sky-200/75',
  'bg-amber-100/65 text-amber-900 border-amber-200/75',
];

function normalizePlatformId(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('youtube') || s === 'yt') return 'youtube';
  if (s.includes('instagram') || s === 'ig') return 'instagram';
  if (s.includes('reddit')) return 'reddit';
  if (s.includes('twitter') || s === 'x') return 'twitter';
  return 'youtube';
}

function isDesktopViewport() {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;
}

function openSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      window.open(parsed.href, '_blank', 'noopener,noreferrer');
    }
  } catch {
    // Reject invalid URLs
  }
}

function getCreatorProfileUrl(creator) {
  const explicitUrl = String(creator?.profile_url || creator?.url || '').trim();
  if (/^https:\/\//i.test(explicitUrl)) return explicitUrl;

  const platform = normalizePlatformId(creator?.platform_key || creator?.platform);
  const rawHandle = String(creator?.handle || '').trim();
  const cleanHandle = rawHandle.replace(/^@+/, '').replace(/^\/+|\/+$/g, '');

  switch (platform) {
    case 'youtube':
      return cleanHandle ? `https://www.youtube.com/@${cleanHandle}` : 'https://www.youtube.com';
    case 'instagram':
      return cleanHandle ? `https://www.instagram.com/${cleanHandle}/` : 'https://www.instagram.com';
    case 'reddit': {
      if (!rawHandle) return 'https://www.reddit.com';
      if (/^\/?r\//i.test(rawHandle)) {
        const sub = rawHandle.replace(/^\/?r\//i, '').replace(/^\/+|\/+$/g, '');
        return sub ? `https://www.reddit.com/r/${sub}` : 'https://www.reddit.com';
      }
      const user = rawHandle.replace(/^\/?u\//i, '').replace(/^@+/, '').replace(/^\/+|\/+$/g, '');
      return user ? `https://www.reddit.com/u/${user}` : 'https://www.reddit.com';
    }
    case 'twitter':
      return cleanHandle ? `https://x.com/${cleanHandle}` : 'https://x.com';
    default:
      return '#';
  }
}

function getScoreTone(score) {
  if (score >= 85) {
    return {
      label: 'High Credibility',
      text: 'text-emerald-700',
      tick: 'bg-emerald-600/80',
      stroke: 'stroke-emerald-600',
      accentBar: 'bg-emerald-600/75',
      pill: 'border-emerald-700/15 bg-emerald-600/[0.08] text-emerald-800',
    };
  }
  if (score >= 75) {
    return {
      label: 'Strong Signal',
      text: 'text-sky-700',
      tick: 'bg-sky-600/80',
      stroke: 'stroke-sky-600',
      accentBar: 'bg-sky-600/75',
      pill: 'border-sky-700/15 bg-sky-600/[0.08] text-sky-800',
    };
  }
  if (score >= 60) {
    return {
      label: 'Mixed Signals',
      text: 'text-amber-700',
      tick: 'bg-amber-600/85',
      stroke: 'stroke-amber-600',
      accentBar: 'bg-amber-600/80',
      pill: 'border-amber-700/20 bg-amber-500/[0.1] text-amber-800',
    };
  }
  return {
    label: 'Proceed with Caution',
    text: 'text-rose-700',
    tick: 'bg-rose-600/80',
    stroke: 'stroke-rose-600',
    accentBar: 'bg-rose-600/75',
    pill: 'border-rose-700/20 bg-rose-500/[0.08] text-rose-800',
  };
}

function getCreatorKey(creator) {
  return creator ? `${creator.platform}-${creator.handle}` : '';
}

function getCreatorMonogram(name) {
  const cleaned = String(name || '')
    .trim()
    .replace(/^r\//i, '')
    .replace(/^@+/, '')
    .replace(/\.(org|com|io|dev|ai|tv|net|co)$/i, '');
  if (!cleaned) return '??';
  const words = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  const single = words[0];
  // Split CamelCase or digit-letter transitions (e.g. 3Blue1Brown -> 3B, freeCodeCamp -> FC)
  const capMatch = single.slice(1).match(/[A-Z]/);
  if (capMatch && single.length >= 2) {
    return `${single[0]}${capMatch[0]}`.toUpperCase();
  }
  return single.slice(0, 2).toUpperCase();
}

function getAvatarSurface(seed) {
  let hash = 0;
  const s = String(seed || '');
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return AVATAR_SURFACES[hash % AVATAR_SURFACES.length];
}

function getSignalTickCount(score) {
  if (score >= 92) return 5;
  if (score >= 85) return 4;
  if (score >= 75) return 3;
  if (score >= 60) return 2;
  return 1;
}

function synthesizeSummary(creator, score) {
  if (creator?.rating_summary) return creator.rating_summary;
  const tone = getScoreTone(score);
  const platLabel = PLATFORM_DISPLAY[creator?.platform] || creator?.platform || 'social';
  const catLabel = creator?.category || 'tech';
  return `${tone.label} profile in ${catLabel} on ${platLabel}, scored across sponsorship disclosure, hype restraint, and factual accuracy.`;
}

function MicroSignalMeter({ score }) {
  const activeCount = getSignalTickCount(score);
  const tone = getScoreTone(score);
  return (
    <span className="inline-flex items-center gap-[2px]" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((idx) => (
        <span
          key={idx}
          className={`h-[10px] w-[2px] rounded-[1px] transition-colors duration-150 ${
            idx < activeCount
              ? tone.tick
              : 'bg-zinc-900/[0.11]'
          }`}
        />
      ))}
    </span>
  );
}

function RubricMetricRow({ label, score }) {
  const numeric = Math.max(0, Math.min(100, Number(score ?? 0)));
  const tone = getScoreTone(numeric);
  const ticks = 20;
  const filledTicks = Math.round((numeric / 100) * ticks);

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">
          {label}
        </span>
        <span className={`font-mono text-[11.5px] font-medium tabular-nums ${tone.text}`}>
          {numeric}
          <span className="text-[10px] text-zinc-400">/100</span>
        </span>
      </div>
      <div className="flex items-center gap-[2.5px]" aria-hidden="true">
        {Array.from({ length: ticks }).map((_, idx) => (
          <span
            key={idx}
            className={`h-[5px] flex-1 rounded-[1px] transition-colors duration-200 ${
              idx < filledTicks
                ? tone.tick
                : 'bg-zinc-900/[0.08]'
            }`}
          />
        ))}
      </div>
    </div>
  );
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx, cy, r, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`;
}

function OpticalScoreDial({
  score,
  rank,
  totalCount,
  tierLabelOverride = null,
  isLiveWeb = false,
}) {
  const numeric = Math.max(0, Math.min(100, Number(score ?? 0)));
  const tone = getScoreTone(numeric);
  const displayTier = tierLabelOverride || tone.label;
  const cx = 110;
  const cy = 74;
  const r = 64;
  const startAngle = -120;
  const endAngle = 120;
  const sweep = endAngle - startAngle; // 240 deg
  const activeEnd = startAngle + (numeric / 100) * sweep;

  const trackPath = describeArc(cx, cy, r, startAngle, endAngle);
  const activePath =
    numeric > 0 ? describeArc(cx, cy, r, startAngle, Math.max(startAngle + 0.5, activeEnd)) : '';

  const tickCount = 24;
  const ticks = [];
  for (let i = 0; i <= tickCount; i += 1) {
    const angle = startAngle + (i / tickCount) * sweep;
    const isMajor = i % 6 === 0;
    const outer = polarToCartesian(cx, cy, r - 7, angle);
    const inner = polarToCartesian(cx, cy, isMajor ? r - 13 : r - 10.5, angle);
    ticks.push({ i, isMajor, x1: outer.x, y1: outer.y, x2: inner.x, y2: inner.y });
  }

  return (
    <div className="relative flex flex-col items-center">
      <div className="relative h-[112px] w-[196px]">
        <svg viewBox="0 0 220 122" className="h-full w-full" aria-hidden="true">
          {/* Outer calibrated hairline ring ticks */}
          {ticks.map((t) => (
            <line
              key={t.i}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              className={
                t.isMajor
                  ? 'stroke-zinc-900/25'
                  : 'stroke-zinc-900/12'
              }
              strokeWidth={t.isMajor ? 1.25 : 0.85}
              strokeLinecap="round"
            />
          ))}

          {/* Base track */}
          <path
            d={trackPath}
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            className="stroke-zinc-900/[0.1]"
          />

          {/* Active optical arc */}
          {activePath && (
            <path
              d={activePath}
              fill="none"
              strokeWidth="2.5"
              strokeLinecap="round"
              className={`transition-all duration-300 ${tone.stroke}`}
            />
          )}

          {/* Delicate top-center registration mark */}
          <line
            x1={cx}
            y1={2}
            x2={cx}
            y2={7}
            className="stroke-zinc-900/30"
            strokeWidth="1"
            strokeLinecap="round"
          />
        </svg>

        {/* Centered Editorial Score Readout (uncluttered inside optical ring) */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pt-5">
          <div className="flex items-baseline gap-0.5">
            <span className="font-serif text-[44px] font-normal leading-none tracking-[-0.035em] tabular-nums text-[#111318]">
              {numeric}
            </span>
            <span className="font-mono text-[11px] text-zinc-400">/100</span>
          </div>
        </div>
      </div>

      <span className={`-mt-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.16em] ${tone.text}`}>
        {displayTier}
      </span>

      {isLiveWeb ? (
        <span
          title="Based on latest content & public reputation"
          className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-zinc-900/[0.1] bg-[#FAF8F4] px-2.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-zinc-600"
        >
          LIVE WEB ESTIMATE · UNLISTED
        </span>
      ) : (
        <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-zinc-900/[0.08] bg-zinc-900/[0.035] px-2.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] tabular-nums text-zinc-600">
          GLOBAL VERITY RANK #{rank} / {totalCount}
        </span>
      )}
    </div>
  );
}

function EvaluatingOpticalDial() {
  const cx = 110;
  const cy = 74;
  const r = 64;
  const startAngle = -120;
  const endAngle = 120;
  const trackPath = describeArc(cx, cy, r, startAngle, endAngle);
  const sweepPath = describeArc(cx, cy, r, -110, -25);

  return (
    <div className="relative flex flex-col items-center">
      <div className="relative h-[112px] w-[196px]">
        <svg viewBox="0 0 220 122" className="h-full w-full" aria-hidden="true">
          <path
            d={trackPath}
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            className="stroke-zinc-900/[0.08]"
          />
          <g
            style={{ transformOrigin: `${cx}px ${cy}px` }}
            className="animate-[spin_2.4s_linear_infinite] motion-reduce:animate-none"
          >
            <path
              d={sweepPath}
              fill="none"
              strokeWidth="2.5"
              strokeLinecap="round"
              className="stroke-zinc-900/55"
            />
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pt-5">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
            SCANNING
          </span>
        </div>
      </div>
    </div>
  );
}

function LiveCreatorDossierBody({
  creator,
  rating,
  isRating,
  ratingError,
  copiedHandle,
  onCopyHandle,
  onRetryRate,
  onDeepAudit,
  compact = false,
}) {
  const platId = normalizePlatformId(creator.platform_key || creator.platform);
  const glyphId = platId === 'twitter' ? 'x' : platId;
  const profileUrl = getCreatorProfileUrl({ ...creator, platform: platId });
  const isCopied = copiedHandle === creator.handle;
  const score = rating ? Number(rating.score ?? 0) : 0;

  if (isRating) {
    return (
      <div className={`flex flex-col items-center justify-center text-center ${compact ? 'py-5' : 'h-full py-6'}`}>
        <EvaluatingOpticalDial />
        <p className="mt-3 font-serif text-[20px] font-normal leading-tight text-[#111318]">
          {creator.name}
        </p>
        <p className="mt-1 font-mono text-[11px] text-zinc-500">{creator.handle}</p>
        <p className="mt-4 max-w-[260px] font-inter text-[12.5px] leading-relaxed text-zinc-600">
          Analyzing latest content &amp; public reputation...
        </p>
        <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-400">
          Calibrating rubric signals
        </p>
      </div>
    );
  }

  if (ratingError) {
    return (
      <div className={`flex flex-col items-center justify-center gap-3 text-center ${compact ? 'py-4' : 'h-full py-8'}`}>
        <p className="font-serif text-[20px] text-[#111318]">{creator.name}</p>
        <p className="max-w-xs rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          {ratingError}
        </p>
        <button
          type="button"
          onClick={onRetryRate}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#111318] px-4 text-xs font-medium text-white transition-colors hover:bg-zinc-800"
        >
          <span>Try again</span>
        </button>
      </div>
    );
  }

  if (!rating) {
    return (
      <div className={`flex flex-col items-center justify-center gap-3 text-center ${compact ? 'py-4' : 'h-full py-8'}`}>
        <a
          href={profileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="group inline-flex items-center gap-1 font-serif text-[22px] text-[#111318] transition-colors hover:underline hover:decoration-zinc-400 hover:underline-offset-4"
        >
          <span>{creator.name}</span>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 transition-colors group-hover:text-[#111318]" aria-hidden="true" />
        </a>
        <a
          href={profileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-mono text-[11.5px] text-zinc-500 transition-colors hover:text-[#111318] hover:underline hover:underline-offset-2"
        >
          <span>{creator.handle}</span>
          <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
        </a>
        {creator.short_bio && (
          <p className="max-w-xs font-inter text-[12.5px] leading-relaxed text-zinc-600">
            {creator.short_bio}
          </p>
        )}
        <button
          type="button"
          onClick={onRetryRate}
          className="mt-1 inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#111318] px-4 text-xs font-medium text-white transition-colors hover:bg-zinc-800"
        >
          <span>Rate now</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className={`flex flex-col ${compact ? 'gap-2.5' : 'h-full gap-2.5'}`}>
      {!compact && (
        <div className="-my-1.5 scale-[0.92] transform">
          <OpticalScoreDial
            score={score}
            isLiveWeb
            tierLabelOverride={rating.tier_label}
          />
        </div>
      )}

      {/* Creator Identity */}
      <div className={compact ? 'space-y-0.5' : 'space-y-0.5 text-center'}>
        <div className={`flex flex-wrap items-center gap-1.5 ${compact ? '' : 'justify-center'}`}>
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-900/[0.08] bg-zinc-900/[0.03] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-zinc-600">
            <PlatformGlyph id={glyphId} className="h-[10px] w-[10px] shrink-0" />
            <span>{PLATFORM_DISPLAY[platId] || creator.platform}</span>
          </span>
          {creator.category && (
            <span className="rounded-full border border-zinc-900/[0.08] bg-zinc-900/[0.03] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-zinc-600">
              {creator.category}
            </span>
          )}
        </div>

        <h3
          className={`font-serif font-normal leading-[1.1] tracking-[-0.02em] text-[#111318] ${
            compact ? 'text-[21px]' : 'text-[21px]'
          }`}
        >
          <a
            href={profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="group inline-flex items-center justify-center gap-1 transition-colors hover:underline hover:decoration-zinc-400 hover:underline-offset-4"
          >
            <span>{creator.name}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-colors group-hover:text-[#111318]" aria-hidden="true" />
          </a>
        </h3>
        <p className="font-mono text-[11px] text-zinc-500">
          <a
            href={profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 transition-colors hover:text-[#111318] hover:underline hover:underline-offset-2"
          >
            <span>{creator.handle}</span>
            <ArrowUpRight className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          </a>
        </p>
      </div>

      {/* 2-Cell Hairline Metric Grid */}
      <div className="grid grid-cols-2 divide-x divide-zinc-200/80 border-y border-zinc-200/80 py-1.5">
        <div className="pr-3">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-zinc-500">
            Audience Reach
          </p>
          <p className="mt-0.5 font-mono text-[12px] font-medium tabular-nums text-[#111318]">
            {creator.followers || 'Public'}
          </p>
        </div>
        <div className="pl-3">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-zinc-500">
            Evaluation Basis
          </p>
          <p className="mt-0.5 truncate font-inter text-[10.5px] font-medium text-zinc-700" title={rating.evaluation_basis}>
            {rating.evaluation_basis || 'Live web reputation check'}
          </p>
        </div>
      </div>

      {/* Forensic Rubric & Summary Card */}
      <div className="space-y-2 rounded-2xl border border-zinc-200/80 bg-[#FAF8F4]/75 p-2.5">
        <p className="line-clamp-3 font-inter text-[11px] leading-[1.45] text-zinc-700" title={rating.summary}>
          {rating.summary}
        </p>

        <div className="space-y-1.5 border-t border-zinc-200/70 pt-2">
          <RubricMetricRow label="Promo Discipline" score={rating.promo_discipline} />
          <RubricMetricRow label="Hype Restraint" score={rating.hype_restraint} />
          <RubricMetricRow label="Accuracy Score" score={rating.accuracy_score} />
        </div>

        {Array.isArray(rating.sources) && rating.sources.length > 0 && (
          <p className="truncate border-t border-zinc-200/60 pt-1.5 font-mono text-[9px] text-zinc-500">
            Sources: {rating.sources.map((s) => s.domain).filter(Boolean).join(' · ')}
          </p>
        )}
      </div>

      {/* Latest Analyzed Content Row */}
      {rating.latest_content?.title && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-[#FAF8F4] px-2.5 py-1.5">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[8.5px] font-medium uppercase tracking-[0.12em] text-zinc-400">
              LATEST ANALYZED
            </p>
            <a
              href={getSafeHttpUrl(rating.latest_content.url) || profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-0.5 flex items-center gap-1 truncate font-inter text-[11px] font-medium text-[#111318] hover:underline"
            >
              <span className="truncate">{rating.latest_content.title}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0 text-zinc-500" aria-hidden="true" />
            </a>
          </div>
          {rating.latest_content.url && onDeepAudit && (
            <button
              type="button"
              onClick={() => onDeepAudit(rating.latest_content.url)}
              className="shrink-0 whitespace-nowrap rounded-lg border border-zinc-900/[0.12] bg-white px-2 py-1 font-inter text-[10px] font-medium text-[#111318] transition-colors hover:bg-zinc-100"
            >
              Deep Audit →
            </button>
          )}
        </div>
      )}

      {/* Direct Actions */}
      <div className={`flex items-center gap-2 ${compact ? '' : 'mt-auto pt-0.5'}`}>
        <a
          href={profileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#111318] px-3 text-[11.5px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985]"
        >
          <span>Open Official Channel</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </a>
        <button
          type="button"
          onClick={() => onCopyHandle(creator.handle)}
          aria-label={`Copy handle ${creator.handle}`}
          className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-zinc-200/90 bg-white/80 px-2.5 text-[11.5px] font-medium text-zinc-700 transition-[background-color,border-color,color,transform] duration-150 hover:border-zinc-300 hover:bg-white hover:text-[#111318] active:scale-[0.985]"
        >
          {isCopied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Handle</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function CreatorDossierBody({
  creator,
  totalCount,
  copiedHandle,
  onCopyHandle,
  compact = false,
  isWatched = false,
  onToggleWatchCreator = null,
}) {
  const score = Number(creator.credibility_score ?? 0);
  const profileUrl = getCreatorProfileUrl(creator);
  const glyphId = creator.platform === 'twitter' ? 'x' : creator.platform;
  const reachUnit = creator.platform === 'reddit' ? 'Members' : 'Followers';
  const topPercent = Math.max(1, Math.ceil((creator.verityRank / Math.max(1, totalCount)) * 100));
  const summary = synthesizeSummary(creator, score);
  const isCopied = copiedHandle === creator.handle;

  return (
    <div className={`flex flex-col ${compact ? 'gap-3.5' : 'h-full gap-3.5'}`}>
      {!compact && <OpticalScoreDial score={score} rank={creator.verityRank} totalCount={totalCount} />}

      {/* Creator Identity */}
      <div className={compact ? 'space-y-1' : 'space-y-1.5 text-center'}>
        <div className={`flex flex-wrap items-center gap-1.5 ${compact ? '' : 'justify-center'}`}>
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-900/[0.08] bg-zinc-900/[0.03] px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.08em] text-zinc-600">
            <PlatformGlyph id={glyphId} className="h-[10px] w-[10px] shrink-0" />
            <span>{PLATFORM_DISPLAY[creator.platform] || creator.platform}</span>
          </span>
          {creator.category && (
            <span className="rounded-full border border-zinc-900/[0.08] bg-zinc-900/[0.03] px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.08em] text-zinc-600">
              {creator.category}
            </span>
          )}
        </div>

        <h3
          className={`font-serif font-normal leading-[1.12] tracking-[-0.02em] text-[#111318] ${
            compact ? 'text-[22px]' : 'text-[24px]'
          }`}
        >
          <a
            href={profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="group inline-flex items-center justify-center gap-1 transition-colors hover:underline hover:decoration-zinc-400 hover:underline-offset-4"
          >
            <span>{creator.name}</span>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 transition-colors group-hover:text-[#111318]" aria-hidden="true" />
          </a>
        </h3>
        <p className="font-mono text-[11.5px] text-zinc-500">
          <a
            href={profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 transition-colors hover:text-[#111318] hover:underline hover:underline-offset-2"
          >
            <span>{creator.handle}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </a>
        </p>
        {onToggleWatchCreator && creator.handle && (
          <div className={compact ? 'pt-1' : 'flex justify-center pt-1'}>
            <button
              type="button"
              onClick={() =>
                onToggleWatchCreator({
                  handle: creator.handle,
                  platform: creator.platform || '',
                })
              }
              aria-pressed={isWatched}
              className={`inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium transition-colors ${
                isWatched
                  ? 'bg-[#111318] text-white hover:bg-zinc-800'
                  : 'border border-zinc-900/[0.12] bg-white text-[#111318] hover:bg-zinc-50'
              }`}
            >
              <span>{isWatched ? 'Watching' : 'Watch Creator'}</span>
            </button>
          </div>
        )}
      </div>

      {/* 2-Cell Hairline Metric Grid */}
      <div className="grid grid-cols-2 divide-x divide-zinc-200/80 border-y border-zinc-200/80 py-2.5">
        <div className="pr-3">
          <p className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-zinc-500">
            Audience Reach
          </p>
          <p className="mt-0.5 font-mono text-[13.5px] font-medium tabular-nums text-[#111318]">
            {creator.followers_label}{' '}
            <span className="font-inter text-[11px] font-normal text-zinc-500">
              {reachUnit}
            </span>
          </p>
        </div>
        <div className="pl-3">
          <p className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-zinc-500">
            Index Standing
          </p>
          <p className="mt-0.5 font-mono text-[13.5px] font-medium tabular-nums text-[#111318]">
            {topPercent <= 50 ? (
              <>
                Top {topPercent}%{' '}
                <span className="text-[11.5px] font-normal text-zinc-500">
                  · #{creator.verityRank}
                </span>
              </>
            ) : (
              <>
                #{creator.verityRank}{' '}
                <span className="font-inter text-[11px] font-normal text-zinc-500">
                  of {totalCount}
                </span>
              </>
            )}
          </p>
        </div>
      </div>

      {/* Forensic Rubric & Summary Card */}
      <div className="space-y-3 rounded-2xl border border-zinc-200/80 bg-[#FAF8F4]/75 p-3.5">
        <p className="font-inter text-[12px] leading-[1.55] text-zinc-700">
          {summary}
        </p>

        <div className="space-y-2.5 border-t border-zinc-200/70 pt-3">
          <RubricMetricRow label="Promo Discipline" score={creator.promo_filter_score} />
          <RubricMetricRow label="Hype Restraint" score={creator.hype_filter_score} />
          <RubricMetricRow label="Accuracy Score" score={creator.accuracy_filter_score} />
        </div>
      </div>

      {/* Direct Actions */}
      <div className={`flex items-center gap-2 ${compact ? '' : 'mt-auto pt-1'}`}>
        <a
          href={profileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#111318] px-3.5 text-[12px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985]"
        >
          <span>Open Official Channel</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </a>
        <button
          type="button"
          onClick={() => onCopyHandle(creator.handle)}
          aria-label={`Copy handle ${creator.handle}`}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-zinc-200/90 bg-white/80 px-3 text-[12px] font-medium text-zinc-700 transition-[background-color,border-color,color,transform] duration-150 hover:border-zinc-300 hover:bg-white hover:text-[#111318] active:scale-[0.985]"
        >
          {isCopied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy Handle</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

const CREATORS_CACHE_KEY = 'verity_creators_index_v1';
const CREATORS_CACHE_TTL_MS = 10 * 60 * 1000;

function readCachedCreators() {
  try {
    const raw = window.localStorage.getItem(CREATORS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.creators) || parsed.creators.length === 0) return null;
    return {
      creators: parsed.creators,
      ts: Number(parsed.ts || 0),
    };
  } catch {
    return null;
  }
}

function writeCachedCreators(creators) {
  try {
    window.localStorage.setItem(
      CREATORS_CACHE_KEY,
      JSON.stringify({ ts: Date.now(), creators })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export default function CreatorsIndexModal({
  isOpen,
  onClose,
  initialPlatform = 'all',
  watchedHandles = null,
  onToggleWatchCreator = null,
  onDeepAudit = null,
}) {
  const [platform, setPlatform] = useState(initialPlatform || 'all');
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('credibility'); // 'credibility' | 'followers'
  const [masterCreators, setMasterCreators] = useState(() => readCachedCreators()?.creators || []);
  const [selectedKey, setSelectedKey] = useState(null);
  const [mobileExpandedKey, setMobileExpandedKey] = useState(null);
  const [copiedHandle, setCopiedHandle] = useState(null);
  const [loading, setLoading] = useState(false);
  const [slowLoad, setSlowLoad] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [error, setError] = useState(null);

  // Live Web Creator Search & On-Demand Rating state
  const [liveSearching, setLiveSearching] = useState(false);
  const [liveResult, setLiveResult] = useState(null);
  const [liveNotFoundQuery, setLiveNotFoundQuery] = useState('');
  const [liveSearchError, setLiveSearchError] = useState(null);
  const [liveRatings, setLiveRatings] = useState({});
  const [liveRatingLoadingId, setLiveRatingLoadingId] = useState(null);
  const [liveRatingErrorById, setLiveRatingErrorById] = useState({});

  const searchInputRef = useRef(null);
  const rowRefs = useRef({});
  const copyTimerRef = useRef(null);
  const liveSearchAbortRef = useRef(null);
  const liveRateAbortRef = useRef(null);

  useEffect(() => {
    if (isOpen && initialPlatform) {
      setPlatform(initialPlatform === 'x' ? 'twitter' : initialPlatform);
      setCategory('all');
    }
    if (!isOpen) {
      setMobileExpandedKey(null);
      setCopiedHandle(null);
      liveSearchAbortRef.current?.abort();
      liveRateAbortRef.current?.abort();
      setLiveSearching(false);
      setLiveRatingLoadingId(null);
    }
  }, [isOpen, initialPlatform]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      liveSearchAbortRef.current?.abort();
      liveRateAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    const cached = readCachedCreators();
    const isFresh =
      refreshTick === 0 &&
      cached &&
      Date.now() - cached.ts < CREATORS_CACHE_TTL_MS;
    if (cached && masterCreators.length === 0) {
      setMasterCreators(cached.creators);
    }
    if (isFresh) {
      setLoading(false);
      setSlowLoad(false);
      setError(null);
      return undefined;
    }

    const controller = new AbortController();
    const slowTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setSlowLoad(true);
      }
    }, 4000);

    const fetchMasterIndex = async () => {
      setLoading(true);
      setSlowLoad(false);
      setError(null);
      try {
        const params = new URLSearchParams({
          platform: 'all',
          search: '',
          limit: '500',
          sort: 'credibility',
        });
        const res = await fetch(`${API_BASE_URL}/api/creators?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error('Unable to load the Verity Tech Index right now.');
        }
        const data = await res.json();
        const rawList = Array.isArray(data?.creators) ? data.creators : [];
        // Compute permanent global Verity Rank (1..500) strictly by credibility DESC, followers DESC before filtering
        const globallyRanked = [...rawList]
          .sort(
            (a, b) =>
              (b.credibility_score || 0) - (a.credibility_score || 0) ||
              (b.followers_count || 0) - (a.followers_count || 0) ||
              (a.id || 0) - (b.id || 0)
          )
          .map((item, idx) => {
            const fixedRank =
              Number.isInteger(item?.verityRank) && item.verityRank > 0
                ? item.verityRank
                : Number.isInteger(item?.verity_rank) && item.verity_rank > 0
                  ? item.verity_rank
                  : idx + 1;
            return {
              ...item,
              verityRank: fixedRank,
            };
          });
        setMasterCreators(globallyRanked);
        writeCachedCreators(globallyRanked);
      } catch (err) {
        if (err?.name !== 'AbortError' && (!cached || cached.creators.length === 0)) {
          setError(err?.message || 'Failed to fetch creators directory.');
        }
      } finally {
        window.clearTimeout(slowTimer);
        if (!controller.signal.aborted) {
          setLoading(false);
          setSlowLoad(false);
        }
      }
    };

    fetchMasterIndex();
    return () => {
      window.clearTimeout(slowTimer);
      controller.abort();
    };
  }, [isOpen, refreshTick]);

  const availableCategories = useMemo(() => {
    const counts = new Map();
    masterCreators.forEach((c) => {
      const cat = String(c?.category || '').trim();
      if (cat) {
        counts.set(cat, (counts.get(cat) || 0) + 1);
      }
    });
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);
  }, [masterCreators]);

  const sortedCreators = useMemo(() => {
    const cleanSearch = search.trim().toLowerCase();
    const filtered = masterCreators.filter((creator) => {
      if (platform !== 'all' && creator.platform !== platform) return false;
      if (category !== 'all' && String(creator.category || '').trim() !== category) return false;
      if (!cleanSearch) return true;
      return (
        String(creator.name || '').toLowerCase().includes(cleanSearch) ||
        String(creator.handle || '').toLowerCase().includes(cleanSearch) ||
        String(creator.category || '').toLowerCase().includes(cleanSearch)
      );
    });

    if (sortBy === 'followers') {
      return [...filtered].sort(
        (a, b) =>
          (b.followers_count || 0) - (a.followers_count || 0) ||
          (b.credibility_score || 0) - (a.credibility_score || 0) ||
          a.verityRank - b.verityRank
      );
    }

    return [...filtered].sort((a, b) => a.verityRank - b.verityRank);
  }, [masterCreators, platform, category, search, sortBy]);

  const hasExactLocalMatch = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return false;
    return sortedCreators.some((c) => {
      const nm = String(c.name || '').trim().toLowerCase();
      const hd = String(c.handle || '').trim().toLowerCase();
      return nm === q || hd === q || hd === `@${q}`;
    });
  }, [search, sortedCreators]);

  const clearLiveSearchState = useCallback(() => {
    liveSearchAbortRef.current?.abort();
    setLiveSearching(false);
    setLiveResult(null);
    setLiveNotFoundQuery('');
    setLiveSearchError(null);
  }, []);

  const triggerLiveSearch = useCallback(async () => {
    const cleanQ = search.trim();
    if (cleanQ.length < 2) return;
    liveSearchAbortRef.current?.abort();
    const controller = new AbortController();
    liveSearchAbortRef.current = controller;
    setLiveSearching(true);
    setLiveResult(null);
    setLiveNotFoundQuery('');
    setLiveSearchError(null);
    try {
      const data = await searchLiveCreator(cleanQ, platform, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (data?.found && data?.creator) {
        const foundCreator = data.creator;
        setLiveResult(foundCreator);
        if (foundCreator.cached_rating) {
          setLiveRatings((prev) => ({
            ...prev,
            [foundCreator.id]: foundCreator.cached_rating,
          }));
        }
        setSelectedKey(foundCreator.id);
      } else {
        setLiveNotFoundQuery(cleanQ);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setLiveSearchError(err?.message || 'Unable to search the live web right now.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setLiveSearching(false);
      }
    }
  }, [search, platform]);

  const triggerLiveRate = useCallback(
    async (creator) => {
      if (!creator?.id) return;
      if (liveRatings[creator.id] || liveRatingLoadingId === creator.id) return;
      liveRateAbortRef.current?.abort();
      const controller = new AbortController();
      liveRateAbortRef.current = controller;
      setLiveRatingLoadingId(creator.id);
      setLiveRatingErrorById((prev) => ({ ...prev, [creator.id]: null }));
      try {
        const rated = await rateLiveCreator(creator, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setLiveRatings((prev) => ({ ...prev, [creator.id]: rated }));
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setLiveRatingErrorById((prev) => ({
            ...prev,
            [creator.id]: err?.message || 'Unable to generate rating right now.',
          }));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLiveRatingLoadingId(null);
        }
      }
    },
    [liveRatings, liveRatingLoadingId]
  );

  // Keep right dossier anchored cleanly to the selected row, live result, or top filtered result
  useEffect(() => {
    const isLiveSelected = liveResult && selectedKey === liveResult.id;
    if (isLiveSelected) return;
    if (sortedCreators.length === 0) {
      setSelectedKey(liveResult ? liveResult.id : null);
      return;
    }
    const stillVisible = selectedKey && sortedCreators.some((c) => getCreatorKey(c) === selectedKey);
    if (!stillVisible) {
      setSelectedKey(getCreatorKey(sortedCreators[0]));
    }
  }, [sortedCreators, selectedKey, liveResult]);

  const isLiveDossierSelected = Boolean(liveResult && selectedKey === liveResult.id);

  const selectedCreator = useMemo(() => {
    if (isLiveDossierSelected || sortedCreators.length === 0) return null;
    return sortedCreators.find((c) => getCreatorKey(c) === selectedKey) || sortedCreators[0];
  }, [sortedCreators, selectedKey, isLiveDossierSelected]);

  const handleCopyHandle = useCallback((handle) => {
    const text = String(handle || '').trim();
    if (!text) return;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedHandle(text);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedHandle(null);
    }, 1600);
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose?.();
        return;
      }

      const tag = document.activeElement?.tagName?.toLowerCase();
      const isTyping = tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable;

      if (event.key === '/' && !isTyping && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && sortedCreators.length > 0) {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        const currentIdx = Math.max(
          0,
          sortedCreators.findIndex((c) => getCreatorKey(c) === selectedKey)
        );
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = Math.max(0, Math.min(sortedCreators.length - 1, currentIdx + delta));
        const nextCreator = sortedCreators[nextIdx];
        const nextKey = getCreatorKey(nextCreator);
        setSelectedKey(nextKey);
        const el = rowRefs.current[nextKey];
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'nearest' });
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, sortedCreators, selectedKey]);

  if (!isOpen) return null;

  const totalMasterCount = masterCreators.length || 500;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="creators-index-title"
      data-lenis-prevent
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-black/55 p-2.5 backdrop-blur-md sm:p-5"
    >
      <div className="animate-fade-slide-in relative flex h-[88vh] w-[95vw] max-w-[1280px] flex-col overflow-hidden rounded-[24px] border border-zinc-900/[0.09] bg-[#FAF8F4]/[0.98] shadow-[0_28px_80px_rgba(17,19,24,0.14)] before:pointer-events-none before:absolute before:inset-x-10 before:top-0 before:z-20 before:h-px before:bg-gradient-to-r before:from-transparent before:via-zinc-900/15 before:to-transparent">
        {/* Compact Unified Header */}
        <div className="relative z-10 flex flex-col gap-2.5 border-b border-zinc-200/80 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-6 sm:py-3.5">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 items-baseline gap-3">
              <h2
                id="creators-index-title"
                className="font-serif text-[24px] font-normal leading-none tracking-[-0.02em] text-[#111318] sm:text-[26px]"
              >
                Verity <em className="italic">Index</em>
              </h2>
            </div>

            {/* Mobile Close Control */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Verity Tech Index"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-900/[0.08] bg-white/70 text-zinc-500 transition-[background-color,border-color,color] duration-150 hover:border-zinc-900/20 hover:bg-white hover:text-[#111318] sm:hidden"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex w-full items-center gap-2 sm:w-auto">
            {/* Command-Style Search */}
            <div className="relative flex-1 sm:w-64 sm:flex-none">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                name="creators_search"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={search}
                onChange={(e) => {
                  const next = e.target.value;
                  setSearch(next);
                  setMobileExpandedKey(null);
                  clearLiveSearchState();
                  if (!next.trim()) setSelectedKey(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && search.trim().length >= 2) {
                    e.preventDefault();
                    triggerLiveSearch();
                  }
                }}
                placeholder={typeof window !== 'undefined' && window.innerWidth < 640 ? 'Search @handle…' : 'Search creator or @handle'}
                aria-label="Search creators"
                className="h-9 w-full rounded-xl border border-zinc-200/80 bg-zinc-900/[0.04] pl-8 pr-8 text-[12.5px] text-[#111318] placeholder-zinc-400 transition-colors focus:border-zinc-400 focus:outline-none"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setSelectedKey(null);
                    setMobileExpandedKey(null);
                    clearLiveSearchState();
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 hover:text-[#111318]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-zinc-300/80 bg-white/70 px-1.5 py-0.5 font-mono text-[10px] leading-none text-zinc-500 sm:inline-flex"
                >
                  /
                </kbd>
              )}
            </div>

            {/* Compact Sort Selector */}
            <button
              type="button"
              onClick={() =>
                setSortBy((prev) => (prev === 'credibility' ? 'followers' : 'credibility'))
              }
              title={
                sortBy === 'credibility'
                  ? 'Sorted by Verity Rank (click to sort by Followers)'
                  : 'Sorted by Followers (click to sort by Verity Rank)'
              }
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-zinc-200/80 bg-zinc-900/[0.04] px-3 text-[12px] font-medium text-[#111318] transition-colors hover:border-zinc-300 hover:bg-zinc-900/[0.07]"
            >
              <ArrowDownWideNarrow
                className="h-3.5 w-3.5 text-zinc-500"
                aria-hidden="true"
              />
              <span>{sortBy === 'credibility' ? 'Verity Rank' : 'Followers'}</span>
            </button>

            {/* Desktop Close Control */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Verity Tech Index"
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-zinc-900/[0.08] bg-white/70 text-zinc-500 transition-[background-color,border-color,color] duration-150 hover:border-zinc-900/20 hover:bg-white hover:text-[#111318] sm:inline-flex"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Slim Filter Bar: Platform Tabs + Dynamic Topic Chips */}
        <div className="relative z-10 border-b border-zinc-200/70">
          <div className="flex items-center justify-between gap-3 overflow-x-auto px-4 py-2.5 pr-10 sm:px-6 sm:pr-6">
          <div
            role="tablist"
            aria-label="Filter creators by platform"
            className="flex shrink-0 items-center gap-1"
          >
            {PLATFORM_TABS.map((tab) => {
              const active = platform === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setPlatform(tab.id);
                    setMobileExpandedKey(null);
                  }}
                  className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[12px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.985] ${
                    active
                      ? 'border-[#111318] bg-[#111318] text-white'
                      : 'border-transparent text-zinc-600 hover:bg-zinc-900/[0.04] hover:text-[#111318]'
                  }`}
                >
                  {tab.id !== 'all' && (
                    <PlatformGlyph
                      id={tab.id === 'twitter' ? 'x' : tab.id}
                      className="h-[12px] w-[12px] shrink-0 opacity-85"
                    />
                  )}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {availableCategories.length > 0 && (
            <div className="hidden shrink-0 items-center gap-1 lg:flex">
              <button
                type="button"
                onClick={() => setCategory('all')}
                className={`h-7 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                  category === 'all'
                    ? 'border-zinc-900/[0.14] bg-zinc-900/[0.06] text-[#111318]'
                    : 'border-transparent text-zinc-500 hover:text-[#111318]'
                }`}
              >
                All Topics
              </button>
              {availableCategories.map((cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(active ? 'all' : cat)}
                    className={`h-7 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-zinc-900/[0.14] bg-zinc-900/[0.06] text-[#111318]'
                        : 'border-transparent text-zinc-500 hover:text-[#111318]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[#FAF8F4] to-transparent sm:hidden"
          />
        </div>

        {/* Master-Detail Split-Pane Workspace */}
        <div className="relative z-10 grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* Left Pane: Scannable Index List */}
          <div className="relative flex min-h-0 min-w-0 flex-col">
            <div
              data-lenis-prevent
              className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain py-2 pb-12 [mask-image:linear-gradient(to_bottom,black_0%,black_94%,transparent_100%)]"
            >
              {loading && masterCreators.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-24 text-center font-inter text-sm text-zinc-500">
                  <span>Loading Verity Tech Index…</span>
                  {slowLoad && (
                    <span className="text-xs text-zinc-400">
                      Waking up server — first load can take ~20–30s.
                    </span>
                  )}
                </div>
              ) : error ? (
                <div className="mx-4 my-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                  {error}
                </div>
              ) : sortedCreators.length === 0 && !liveResult && !liveSearching && !liveNotFoundQuery && !liveSearchError ? (
                search.trim().length >= 2 ? null : (
                  <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                    <p className="font-serif text-[22px] font-normal text-[#111318]">
                      No matching profiles found.
                    </p>
                    <p className="mt-1 font-inter text-xs text-zinc-500">
                      Try clearing your search or switching platform or topic filters.
                    </p>
                  </div>
                )
              ) : (
                sortedCreators.map((creator) => {
                  const rowKey = getCreatorKey(creator);
                  const glyphId = creator.platform === 'twitter' ? 'x' : creator.platform;
                  const isTopThree = creator.verityRank <= 3;
                  const score = Number(creator.credibility_score ?? 0);
                  const tone = getScoreTone(score);
                  const isSelected = selectedKey === rowKey;
                  const isMobileExpanded = mobileExpandedKey === rowKey;
                  const monogram = getCreatorMonogram(creator.name);
                  const avatarTone = getAvatarSurface(rowKey);
                  const rowProfileUrl = getCreatorProfileUrl(creator);

                  return (
                    <div key={rowKey}>
                      <div
                        ref={(el) => {
                          if (el) rowRefs.current[rowKey] = el;
                        }}
                        role="button"
                        tabIndex={0}
                        aria-selected={isSelected}
                        title={`Open ${creator.name}'s official profile`}
                        onMouseEnter={() => setSelectedKey(rowKey)}
                        onClick={() => {
                          setSelectedKey(rowKey);
                          if (isDesktopViewport() && rowProfileUrl !== '#') {
                            openSafeExternalUrl(rowProfileUrl);
                          } else {
                            setMobileExpandedKey((prev) => (prev === rowKey ? null : rowKey));
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedKey(rowKey);
                            if (isDesktopViewport() && rowProfileUrl !== '#') {
                              openSafeExternalUrl(rowProfileUrl);
                            } else {
                              setMobileExpandedKey((prev) => (prev === rowKey ? null : rowKey));
                            }
                          }
                        }}
                        className={`group relative mx-2 my-0.5 flex cursor-pointer items-center gap-3.5 rounded-xl px-4 py-3 transition-[background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#111318]/20 sm:px-5 ${
                          isSelected
                            ? 'bg-zinc-900/[0.05] ring-1 ring-inset ring-zinc-900/[0.08]'
                            : 'hover:bg-zinc-900/[0.03]'
                        }`}
                      >
                        {/* Left Selection Accent Bar */}
                        {isSelected && (
                          <span
                            aria-hidden="true"
                            className={`absolute bottom-2.5 left-0 top-2.5 w-[2px] rounded-full ${tone.accentBar}`}
                          />
                        )}

                        {/* 1. Permanent Global Verity Rank */}
                        <span
                          title={`Global Verity Rank #${creator.verityRank} of ${totalMasterCount}`}
                          className={`w-10 shrink-0 tabular-nums ${
                            isTopThree
                              ? 'font-serif text-[15px] font-medium italic leading-none text-amber-700'
                              : 'font-mono text-[12px] font-medium text-zinc-500'
                          }`}
                        >
                          #{creator.verityRank}
                        </span>

                        {/* 2. Tactile Monogram Avatar + Micro Platform Badge */}
                        <div className="relative h-9 w-9 shrink-0">
                          <div
                            className={`flex h-9 w-9 items-center justify-center rounded-full border font-mono text-[11px] font-semibold tracking-[0.02em] ${avatarTone}`}
                          >
                            {monogram}
                          </div>
                          <span
                            title={PLATFORM_DISPLAY[creator.platform] || creator.platform}
                            className="absolute -bottom-0.5 -right-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full bg-[#FAF8F4] text-zinc-700 ring-1 ring-black/[0.08]"
                          >
                            <PlatformGlyph id={glyphId} className="h-[9px] w-[9px]" />
                          </span>
                        </div>

                        {/* 3. Tight Identity Block (Zero Dead Middle Space) */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1 min-w-0">
                            <p className="truncate font-inter text-[14px] font-medium tracking-[-0.01em] text-[#111318]">
                              {creator.name}
                            </p>
                            <ArrowUpRight
                              className="h-3.5 w-3.5 shrink-0 text-zinc-400 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                              aria-hidden="true"
                            />
                          </div>
                          <p className="mt-0.5 truncate text-[12px] text-zinc-500">
                            <span className="font-mono text-[11px]">{creator.handle}</span>
                            {creator.category ? ` · ${creator.category}` : ''}
                            {creator.followers_label ? ` · ${creator.followers_label}` : ''}
                          </p>
                        </div>

                        {/* 4. Precision Micro Signal Meter & Score Readout */}
                        <div
                          title={`Verity Credibility Rating: ${score}/100`}
                          className="flex shrink-0 items-center gap-2.5 text-right"
                        >
                          <span className="hidden sm:inline-flex">
                            <MicroSignalMeter score={score} />
                          </span>
                          <div className="flex items-baseline gap-0.5 tabular-nums">
                            <span className={`font-mono text-[13.5px] font-semibold ${tone.text}`}>
                              {score}
                            </span>
                            <span className="font-mono text-[10.5px] text-zinc-400">
                              /100
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Mobile Inline Expandable Dossier (< 1024px) */}
                      {isMobileExpanded && (
                        <div className="animate-fade-slide-in mx-2 mb-2 rounded-2xl border border-zinc-200/80 bg-white/85 p-4 lg:hidden">
                          <CreatorDossierBody
                            creator={creator}
                            totalCount={totalMasterCount}
                            copiedHandle={copiedHandle}
                            onCopyHandle={handleCopyHandle}
                            compact
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {/* Live Web Search Trigger Card / Status / Result Row */}
              {!loading && !error && search.trim().length >= 2 && (
                <div className="mx-2 mt-3 space-y-2 pb-2">
                  {/* Live Search Trigger Card (when no exact Top 500 match and no active live result) */}
                  {!hasExactLocalMatch && !liveResult && !liveSearching && (
                    <div className="rounded-2xl border border-zinc-900/[0.09] bg-[#FAF8F4] p-5">
                      <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                        NOT IN TOP 500 INDEX
                      </p>
                      <p className="mt-1.5 font-serif text-[21px] font-normal leading-snug text-[#111318]">
                        No exact Top 500 profile for “{search.trim()}”.
                      </p>
                      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={triggerLiveSearch}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#111318] px-4 py-2.5 font-inter text-[13px] font-medium text-white transition-colors hover:bg-zinc-800 active:scale-[0.985]"
                        >
                          <span>Search live web for “{search.trim()}”</span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </button>
                        <span className="hidden font-mono text-[10px] uppercase tracking-[0.1em] text-zinc-400 sm:inline">
                          Press Enter
                        </span>
                      </div>
                      {liveNotFoundQuery && (
                        <p className="mt-2.5 font-inter text-xs text-zinc-500">
                          No public creator matched “{liveNotFoundQuery}”. Try an exact name or handle.
                        </p>
                      )}
                      {liveSearchError && (
                        <p role="alert" className="mt-2.5 font-inter text-xs text-rose-700">
                          {liveSearchError}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Calm Inline Live Search Loading Row */}
                  {liveSearching && (
                    <div className="flex items-center gap-3 rounded-2xl border border-zinc-900/[0.08] bg-white px-4 py-3.5">
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-zinc-300 border-t-[#111318] motion-reduce:animate-none" />
                      <p className="font-inter text-[12.5px] text-zinc-600">
                        Searching live web for <span className="font-medium text-[#111318]">“{search.trim()}”</span>...
                      </p>
                    </div>
                  )}

                  {/* Top Live Web Match Row */}
                  {liveResult && (() => {
                    const livePlatId = normalizePlatformId(liveResult.platform_key || liveResult.platform);
                    const liveGlyphId = livePlatId === 'twitter' ? 'x' : livePlatId;
                    const activeRating = liveRatings[liveResult.id] || liveResult.cached_rating || null;
                    const isLiveSel = selectedKey === liveResult.id;
                    const isLiveMobileOpen = mobileExpandedKey === liveResult.id;
                    const liveTone = activeRating ? getScoreTone(Number(activeRating.score ?? 0)) : null;
                    const liveProfileUrl = getCreatorProfileUrl({ ...liveResult, platform: livePlatId });

                    return (
                      <div>
                        <div className="mb-1.5 flex items-center gap-2 px-3 pt-1">
                          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-400">
                            LIVE WEB MATCH
                          </span>
                          <span className="h-px flex-1 bg-zinc-200/80" aria-hidden="true" />
                        </div>

                        <div
                          role="button"
                          tabIndex={0}
                          aria-selected={isLiveSel}
                          onMouseEnter={() => setSelectedKey(liveResult.id)}
                          onClick={() => {
                            setSelectedKey(liveResult.id);
                            if (!activeRating) {
                              if (!isDesktopViewport()) {
                                setMobileExpandedKey((prev) => (prev === liveResult.id ? null : liveResult.id));
                              }
                              triggerLiveRate(liveResult);
                            } else if (isDesktopViewport() && liveProfileUrl !== '#') {
                              openSafeExternalUrl(liveProfileUrl);
                            } else {
                              setMobileExpandedKey((prev) => (prev === liveResult.id ? null : liveResult.id));
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedKey(liveResult.id);
                              if (!activeRating) {
                                if (!isDesktopViewport()) {
                                  setMobileExpandedKey((prev) => (prev === liveResult.id ? null : liveResult.id));
                                }
                                triggerLiveRate(liveResult);
                              } else if (isDesktopViewport() && liveProfileUrl !== '#') {
                                openSafeExternalUrl(liveProfileUrl);
                              } else {
                                setMobileExpandedKey((prev) => (prev === liveResult.id ? null : liveResult.id));
                              }
                            }
                          }}
                          className={`group relative flex cursor-pointer items-center gap-3.5 rounded-xl px-4 py-3 transition-[background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#111318]/20 sm:px-5 ${
                            isLiveSel
                              ? 'bg-zinc-900/[0.05] ring-1 ring-inset ring-zinc-900/[0.08]'
                              : 'hover:bg-zinc-900/[0.03]'
                          }`}
                        >
                          {isLiveSel && (
                            <span
                              aria-hidden="true"
                              className={`absolute bottom-2.5 left-0 top-2.5 w-[2px] rounded-full ${
                                liveTone ? liveTone.accentBar : 'bg-zinc-900/55'
                              }`}
                            />
                          )}

                          {/* LIVE Badge (Never #1-#500) */}
                          <span className="w-10 shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
                            LIVE
                          </span>

                          {/* Monogram Avatar + Platform Badge */}
                          <div className="relative h-9 w-9 shrink-0">
                            <div
                              className={`flex h-9 w-9 items-center justify-center rounded-full border font-mono text-[11px] font-semibold tracking-[0.02em] ${getAvatarSurface(liveResult.id)}`}
                            >
                              {getCreatorMonogram(liveResult.name)}
                            </div>
                            <span
                              title={PLATFORM_DISPLAY[livePlatId] || liveResult.platform}
                              className="absolute -bottom-0.5 -right-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full bg-[#FAF8F4] text-zinc-700 ring-1 ring-black/[0.08]"
                            >
                              <PlatformGlyph id={liveGlyphId} className="h-[9px] w-[9px]" />
                            </span>
                          </div>

                          {/* Identity Block */}
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-1">
                              <p className="truncate font-inter text-[14px] font-medium tracking-[-0.01em] text-[#111318]">
                                {liveResult.name}
                              </p>
                              {activeRating && (
                                <ArrowUpRight
                                  className="h-3.5 w-3.5 shrink-0 text-zinc-400 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-[12px] text-zinc-500">
                              <span className="font-mono text-[11px]">{liveResult.handle}</span>
                              {` · ${PLATFORM_DISPLAY[livePlatId] || liveResult.platform}`}
                              {liveResult.followers ? ` · ${liveResult.followers}` : ''}
                            </p>
                          </div>

                          {/* Rate Now Chip OR Live Score Readout */}
                          {activeRating ? (
                            <div className="flex shrink-0 items-center gap-2.5 text-right">
                              <span className="hidden sm:inline-flex">
                                <MicroSignalMeter score={Number(activeRating.score ?? 0)} />
                              </span>
                              <div className="flex items-baseline gap-0.5 tabular-nums">
                                <span className={`font-mono text-[13.5px] font-semibold ${liveTone.text}`}>
                                  {activeRating.score}
                                </span>
                                <span className="font-mono text-[10.5px] text-zinc-400">/100</span>
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-900/[0.12] bg-white px-2.5 py-1 font-inter text-[11.5px] font-medium text-[#111318] transition-colors group-hover:bg-[#111318] group-hover:text-white">
                              <span>{liveRatingLoadingId === liveResult.id ? 'Rating…' : 'Rate now'}</span>
                              {liveRatingLoadingId !== liveResult.id && (
                                <ArrowRight className="h-3 w-3" aria-hidden="true" />
                              )}
                            </span>
                          )}
                        </div>

                        {/* Mobile Inline Expandable Live Dossier */}
                        {isLiveMobileOpen && (
                          <div className="animate-fade-slide-in mt-2 rounded-2xl border border-zinc-200/80 bg-white/85 p-4 lg:hidden">
                            <LiveCreatorDossierBody
                              creator={liveResult}
                              rating={activeRating}
                              isRating={liveRatingLoadingId === liveResult.id}
                              ratingError={liveRatingErrorById[liveResult.id]}
                              copiedHandle={copiedHandle}
                              onCopyHandle={handleCopyHandle}
                              onRetryRate={() => triggerLiveRate(liveResult)}
                              onDeepAudit={onDeepAudit}
                              compact
                            />
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>

          {/* Right Pane: Live Creator Forensic Dossier (Desktop) */}
          <aside
            data-lenis-prevent
            aria-label="Selected creator forensic dossier"
            className="custom-scrollbar hidden min-h-0 flex-col overflow-y-auto overscroll-contain border-l border-zinc-200/80 bg-white/80 p-5 lg:flex"
          >
            {isLiveDossierSelected && liveResult ? (
              <div key={liveResult.id} className="animate-stagger-in flex h-full flex-col">
                <LiveCreatorDossierBody
                  creator={liveResult}
                  rating={liveRatings[liveResult.id] || liveResult.cached_rating || null}
                  isRating={liveRatingLoadingId === liveResult.id}
                  ratingError={liveRatingErrorById[liveResult.id]}
                  copiedHandle={copiedHandle}
                  onCopyHandle={handleCopyHandle}
                  onRetryRate={() => triggerLiveRate(liveResult)}
                  onDeepAudit={onDeepAudit}
                />
              </div>
            ) : selectedCreator ? (
              <div key={getCreatorKey(selectedCreator)} className="animate-stagger-in flex h-full flex-col">
                <CreatorDossierBody
                  creator={selectedCreator}
                  totalCount={totalMasterCount}
                  copiedHandle={copiedHandle}
                  onCopyHandle={handleCopyHandle}
                  isWatched={Boolean(
                    watchedHandles?.has?.(
                      String(selectedCreator.handle || '').replace(/^@+/, '').trim().toLowerCase()
                    )
                  )}
                  onToggleWatchCreator={onToggleWatchCreator}
                />
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <p className="font-serif text-[20px] text-zinc-500">
                  Select a creator profile
                </p>
                <p className="mt-1 font-inter text-xs text-zinc-400">
                  Inspect forensic rubric scores and channel standing.
                </p>
              </div>
            )}
          </aside>
        </div>

        {/* Quiet Status Footer */}
        <div className="relative z-10 flex items-center justify-between gap-3 border-t border-zinc-200/80 px-5 py-2.5 font-mono text-[11px] text-zinc-500 sm:px-6">
          <span className="tabular-nums">
            Showing{' '}
            <strong className="font-semibold text-[#111318]">
              {sortedCreators.length}
            </strong>{' '}
            of{' '}
            <strong className="font-semibold text-[#111318]">
              {totalMasterCount}
            </strong>
          </span>

          <span className="hidden text-[10.5px] tracking-[0.04em] text-zinc-400 md:inline">
            ↑↓ Navigate · / Search · Esc Close
          </span>

          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline">Ranked by Verity Credibility Index</span>
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              disabled={loading}
              aria-label="Refresh Verity Tech Index"
              title="Refresh directory"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-900/[0.06] hover:text-[#111318] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
