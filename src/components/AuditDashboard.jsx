import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileDown,
  FileText,
  Flag,
  FolderPlus,
  HelpCircle,
  Loader2,
  MessageSquare,
  RotateCcw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import FollowUpAssistant from './FollowUpAssistant';
import CreatorCredibilityModal from './CreatorCredibilityModal';
import AuditReceiptModal from './AuditReceiptModal';
import NoBsBriefView from './NoBsBriefView';
import PlatformGlyph from './PlatformGlyph';
import SpotlightSurface from './SpotlightSurface';
import ToolFinderCard from './ToolFinderCard';
import { downloadSingleAuditReport } from '../services/exportService';
import { getSafeHttpUrl } from '../utils/safeUrl';
import { smoothScrollTo } from '../utils/smoothScroll';
import {
  getSemanticBarClass,
  getSemanticHex,
  getSemanticPillClasses,
  getSponsorTypeMeta,
  normalizeSponsorWindows,
  parseTimestampToSeconds,
  resolveAuthenticityTone,
  resolveDisclosureTone,
  resolveSemanticTone,
  splitVerdictPhrase,
} from '../utils/verdictSemantics';

const VERDICT_META = {
  Verified: {
    pill: getSemanticPillClasses('success'),
    bar: 'bg-emerald-500/75 group-hover:bg-emerald-500',
    icon: CheckCircle2,
    iconColor: 'text-emerald-600',
  },
  Exaggerated: {
    pill: getSemanticPillClasses('warning'),
    bar: 'bg-[#F59E0B]/80 group-hover:bg-[#F59E0B]',
    icon: AlertTriangle,
    iconColor: 'text-[#B45309]',
  },
  Misleading: {
    pill: getSemanticPillClasses('danger'),
    bar: 'bg-[#F43F5E]/80 group-hover:bg-[#F43F5E]',
    icon: XCircle,
    iconColor: 'text-rose-600',
  },
  Unverified: {
    pill: 'border-zinc-300/90 bg-zinc-100 text-zinc-700',
    bar: 'bg-zinc-400/75 group-hover:bg-zinc-500',
    icon: HelpCircle,
    iconColor: 'text-zinc-500',
  },
};

const STANCE_LABELS = {
  ENDORSES: 'Endorses',
  DEBUNKS: 'Debunks',
  QUESTIONS: 'Questions',
  REPORTS_NEUTRALLY: 'Neutral',
  SARCASTIC_MOCKERY: 'Sarcasm',
  UNCLEAR: 'Unclear',
};

const TIMELINE_CLASS_STYLES = {
  'Disclosed promotion': 'border-sky-500/25 bg-sky-500/10 text-sky-800',
  'Evidence-backed undisclosed promo': 'border-rose-500/30 bg-rose-500/[0.11] text-rose-700',
  'Own Product / Service': 'border-amber-500/30 bg-[#F59E0B]/[0.10] text-[#9A3412]',
  'Potential promotional signal': 'border-amber-500/30 bg-[#F59E0B]/[0.12] text-[#9A3412]',
  'Insufficient evidence': 'border-zinc-300/90 bg-zinc-100 text-zinc-700',
};

const NON_COMMERCIAL_SIGNAL_TYPES = new Set([
  'product_appearance_only',
  'unverified_brand_mention',
]);

function PromotionalTimelineSection({ timeline, disclosureStatus = '' }) {
  const rows = Array.isArray(timeline) ? timeline : [];
  const isAuditSelfPromo = String(disclosureStatus || '').toLowerCase().includes('self-promo');
  return (
    <SpotlightSurface className="rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/75 pb-3.5">
        <div>
          <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500">
            PROMOTIONAL EVIDENCE TIMELINE
          </span>
          <h3 className="mt-0.5 font-serif text-[21px] font-normal tracking-[-0.015em] text-[#111318]">
            Commercial &amp; Sponsorship Signals
          </h3>
        </div>
        <span className="rounded-full bg-[#F2F0EB] px-2.5 py-0.5 font-mono text-[10.5px] tabular-nums text-zinc-600">
          {rows.length} {rows.length === 1 ? 'segment' : 'segments'}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="pt-4 text-[13px] text-zinc-500">
          No promotional segments or commercial signals detected.
        </p>
      ) : (
        <div className="mt-3 divide-y divide-zinc-200/70">
          {rows.map((seg, idx) => {
            const range =
              seg.start_ts && seg.end_ts && seg.start_ts !== seg.end_ts
                ? `${seg.start_ts} – ${seg.end_ts}`
                : seg.start_ts || seg.end_ts || 'Caption';
            const sigType = String(seg.signal_type || 'cue').toLowerCase();
            const isPassiveThirdParty = NON_COMMERCIAL_SIGNAL_TYPES.has(sigType);
            const isSelfPromoRow =
              !isPassiveThirdParty &&
              !seg.disclosure_detected &&
              (seg.is_self_promo === true ||
                seg.classification === 'Own Product / Service' ||
                (isAuditSelfPromo &&
                  seg.classification !== 'Evidence-backed undisclosed promo' &&
                  seg.classification !== 'Disclosed promotion'));
            const displayClassification = isSelfPromoRow
              ? 'Own Product / Service'
              : seg.classification;
            const clsStyle =
              TIMELINE_CLASS_STYLES[displayClassification] ||
              TIMELINE_CLASS_STYLES['Insufficient evidence'];
            const disclosureBadgeText = seg.disclosure_detected
              ? 'Disclosed'
              : isSelfPromoRow
                ? 'Self-Promo'
                : 'No disclosure detected';
            const disclosureBadgeClass = seg.disclosure_detected
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
              : isSelfPromoRow
                ? 'border-amber-500/25 bg-[#F59E0B]/[0.10] text-[#9A3412]'
                : 'border-zinc-300/90 bg-zinc-100 text-zinc-600';
            return (
              <div key={`${range}-${idx}`} className="py-3.5 first:pt-2 last:pb-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#F2F0EB] px-2.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-[#111318]">
                      {range}
                    </span>
                    <span className="text-[13.5px] font-medium text-[#111318]">
                      {seg.brand_or_product || 'Mentioned brand'}
                    </span>
                    <span className="rounded-full border border-zinc-200/90 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] text-zinc-500">
                      {sigType.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${disclosureBadgeClass}`}
                    >
                      {disclosureBadgeText}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium ${clsStyle}`}
                    >
                      {displayClassification}
                    </span>
                  </div>
                </div>
                {seg.reasoning && (
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-600">
                    <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-zinc-400">
                      Why Verity flagged this:{' '}
                    </span>
                    {seg.reasoning}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SpotlightSurface>
  );
}

function CoverageLimitationsStrip({ coverage }) {
  if (!coverage || typeof coverage !== 'object') return null;
  const audio = coverage.audio_transcription || {};
  const audioLabel =
    audio.status === 'completed'
      ? `Completed (${audio.method === 'youtube_captions' ? 'Captions' : 'Whisper'})`
      : audio.status === 'not_applicable'
        ? 'Text-Only'
        : 'Unavailable';
  const frames = Number(coverage.visual_frames_inspected ?? 0);
  const sourcesCount = Number(coverage.sources_checked_count ?? 0);
  const unverifiedParts = Array.isArray(coverage.unverified_parts)
    ? coverage.unverified_parts
    : [];

  return (
    <section
      aria-label="Coverage and Limitations"
      className="rounded-2xl border border-black/[0.06] bg-[#FAF8F4] px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
          COVERAGE &amp; LIMITATIONS
        </span>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-zinc-700">
          <span>
            <span className="text-zinc-400">Audio:</span> {audioLabel}
          </span>
          <span>
            <span className="text-zinc-400">Frames:</span> {frames} {frames === 1 ? 'frame' : 'frames'}
          </span>
          <span>
            <span className="text-zinc-400">OCR:</span> {coverage.ocr_available ? 'Available' : 'Unavailable'}
          </span>
          <span>
            <span className="text-zinc-400">Sources:</span> {sourcesCount}{' '}
            {sourcesCount === 1 ? 'source' : 'sources'}
          </span>
        </div>
      </div>

      {unverifiedParts.length > 0 && (
        <ul className="mt-2.5 space-y-1 border-t border-black/[0.06] pt-2.5 text-[12px] leading-relaxed text-zinc-600">
          {unverifiedParts.map((part, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-zinc-400" />
              <span>{part}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const PRECISION_TICKS = [0, 25, 50, 75, 100];

function getDisclosurePillClass(variant, statusLabel = '') {
  return getSemanticPillClasses(resolveDisclosureTone(statusLabel, variant));
}

function getVerdictPillClass(variant, label = '') {
  return getSemanticPillClasses(resolveSemanticTone(label, variant));
}

function getSeverityBadgeClass(severity) {
  if (severity === 'high') {
    return 'border-rose-500/20 bg-rose-500/10 text-rose-700';
  }
  if (severity === 'medium') {
    return 'border-amber-500/20 bg-amber-500/10 text-amber-700';
  }
  return 'border-zinc-300/80 bg-zinc-500/10 text-zinc-600';
}

function getPlatformTag(audit) {
  if (audit.sourcePlatformLabel) return audit.sourcePlatformLabel;
  if (audit.sourceType === 'instagram') return 'Instagram Reel';
  if (audit.sourceType === 'youtube') return 'YouTube';
  if (audit.sourceType === 'reddit') return 'Reddit Post';
  if (audit.sourceType === 'x') return 'X (Twitter)';
  return 'Uploaded Media';
}

function isLineInSponsorWindow(line, windows) {
  if (line.isPromo) return true;
  if (!Array.isArray(windows) || windows.length === 0) return false;
  const lineSec = parseTimestampToSeconds(line.timestamp);
  if (lineSec === null) return false;

  return windows.some((win) => {
    if (!win || win.isWholePost || (win.widthPct ?? 0) >= 99) return false;
    const startSec = win.startSec ?? parseTimestampToSeconds(win.start || win.startLabel);
    const endSec = win.endSec ?? parseTimestampToSeconds(win.end || win.endLabel);
    if (startSec === null || endSec === null) return false;
    return lineSec >= startSec && lineSec <= endSec;
  });
}

function useMountReveal(resetKey) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const reduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setReady(true);
      return undefined;
    }

    setReady(false);
    let raf2 = null;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => setReady(true));
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2 !== null) window.cancelAnimationFrame(raf2);
    };
  }, [resetKey]);

  return ready;
}

function SourcePlatformBadge({ sourceType }) {
  if (
    sourceType === 'instagram' ||
    sourceType === 'youtube' ||
    sourceType === 'reddit' ||
    sourceType === 'x'
  ) {
    return <PlatformGlyph id={sourceType} className="h-4 w-4 text-[#111318]" />;
  }
  return <UploadCloud className="h-4 w-4 text-[#111318]" />;
}

function HighlightedText({ text, query }) {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = String(text || '').split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === trimmed.toLowerCase() ? (
      <mark
        key={idx}
        className="rounded bg-amber-400/25 px-0.5 text-amber-900"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function SpokenTranscriptText({ text, query }) {
  const raw = String(text || '');
  const hasSpeakerPrefix = /^\s*>>+\s*/.test(raw);
  const cleanedText = hasSpeakerPrefix ? raw.replace(/^\s*>>+\s*/, '') : raw;

  return (
    <>
      {hasSpeakerPrefix && (
        <span
          aria-hidden="true"
          className="mr-1.5 inline-block font-mono text-zinc-400"
        >
          ›
        </span>
      )}
      <HighlightedText text={cleanedText} query={query} />
    </>
  );
}

function PromoGauge({ percentage, mounted, hasThirdPartyUndisclosed = false }) {
  const targetPct = Math.max(0, Math.min(100, Math.round(percentage || 0)));
  const activePct = mounted ? targetPct : 0;
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference - (activePct / 100) * circumference;
  const tone =
    targetPct === 0
      ? 'success'
      : targetPct >= 35 || hasThirdPartyUndisclosed
        ? 'danger'
        : 'warning';
  const strokeColor = getSemanticHex(tone);

  return (
    <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 60 60" aria-hidden="true">
        <circle
          cx="30"
          cy="30"
          r={radius}
          fill="none"
          strokeWidth="3.5"
          className="stroke-zinc-200/85"
        />
        <circle
          cx="30"
          cy="30"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeOffset}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span className="absolute font-mono text-xs font-medium tabular-nums text-[#111318]">
        {targetPct}%
      </span>
    </div>
  );
}

function SponsorTimelineScrubber({
  windows,
  promoShare,
  durationSeconds,
  isUndisclosedPromo,
}) {
  const hasPromo =
    promoShare.percentage > 0 && Array.isArray(windows) && windows.length > 0;
  const windowCountLabel =
    windows.length > 1 ? `${windows.length} promo windows` : 'Sponsor window';

  return (
    <div className="mt-5 space-y-2.5">
      <div
        role="group"
        aria-label={
          hasPromo
            ? `Promotional timeline showing ${windows.length} detected segment${windows.length === 1 ? '' : 's'}`
            : 'Promotional timeline: no promotional segments detected'
        }
        className="relative h-2 w-full rounded-full bg-zinc-200/85"
      >
        {hasPromo &&
          windows.map((win, i) => {
            const typeMeta = getSponsorTypeMeta(win.type, isUndisclosedPromo);
            const rangeText =
              win.start && win.start !== 'Start'
                ? `${win.start} – ${win.end}`
                : `${win.start} – ${win.end}`;
            const centerPct = win.startPct + win.widthPct / 2;
            const tooltipPositionClass =
              centerPct < 20
                ? 'left-0 translate-x-0'
                : centerPct > 80
                  ? 'right-0 translate-x-0'
                  : 'left-1/2 -translate-x-1/2';

            return (
              <div
                key={`${win.start}-${win.end}-${i}`}
                tabIndex={0}
                style={{
                  left: `${win.startPct}%`,
                  width: `${win.widthPct}%`,
                  minWidth: '4px',
                }}
                aria-label={`${rangeText} · ${win.label} (${typeMeta.fullLabel})`}
                className="group/seg absolute inset-y-0 cursor-pointer rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF7A45]"
              >
                {/* Invisible vertical hit buffer so short pitches stay effortless to hover */}
                <div className="absolute -inset-y-2.5 -inset-x-1" />
                <div
                  className={`h-full w-full origin-center rounded-full transition-transform duration-200 group-hover/seg:scale-y-[1.45] group-focus-visible/seg:scale-y-[1.45] ${typeMeta.markerClass}`}
                />
                <div
                  role="tooltip"
                  className={`pointer-events-none absolute top-4 z-30 flex -translate-y-1 flex-col gap-0.5 whitespace-nowrap rounded-xl border border-zinc-200/90 bg-white/95 px-2.5 py-1.5 text-left opacity-0 shadow-lg backdrop-blur-md transition-[transform,opacity] duration-150 group-hover/seg:translate-y-0 group-hover/seg:opacity-100 group-focus-visible/seg:translate-y-0 group-focus-visible/seg:opacity-100 ${tooltipPositionClass}`}
                >
                  <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold tabular-nums text-[#111318]">
                    <span className={`h-1.5 w-1.5 rounded-full ${typeMeta.dotClass}`} />
                    <span>{rangeText}</span>
                    <span className="text-zinc-400">·</span>
                    <span className="font-sans font-medium text-zinc-700">
                      {win.label}
                    </span>
                  </span>
                  <span className={`font-mono text-[9.5px] uppercase tracking-wider ${typeMeta.textClass}`}>
                    {typeMeta.fullLabel}
                  </span>
                </div>
              </div>
            );
          })}
      </div>

      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-zinc-400">
        <span>{durationSeconds === 0 ? 'Start' : '00:00'}</span>
        <span>{promoShare.percentage > 0 ? windowCountLabel : 'Organic'}</span>
        <span>{promoShare.totalDuration}</span>
      </div>
    </div>
  );
}

function shouldShowCreatorCredibility(audit) {
  if (!audit) return false;
  const st = String(audit.sourceType || '').toLowerCase();
  if (['youtube', 'instagram', 'reddit', 'x', 'twitter'].includes(st)) {
    return true;
  }
  const handle = String(audit.creatorHandle || '').trim().toLowerCase();
  return (
    Boolean(handle) &&
    !['unknown', 'localupload', 'uploaded video', 'uploaded image'].includes(handle)
  );
}

const DOWNLOAD_ALLOWED_HOSTS = [
  'youtube.com',
  'youtu.be',
  'instagram.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'v.redd.it',
];

function getAuditSourceUrl(audit) {
  const raw = String(audit?.source_url || audit?.sourceUrl || audit?.url || '').trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, '');
    const allowed = DOWNLOAD_ALLOWED_HOSTS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`)
    );
    return allowed ? raw : '';
  } catch {
    return '';
  }
}

function getAuditDurationSeconds(audit) {
  const direct = Number(
    audit?.duration_seconds ?? audit?.durationSeconds ?? audit?.duration ?? NaN
  );
  if (Number.isFinite(direct) && direct > 0) return direct;
  const totalLabel = audit?.promoShare?.totalDuration;
  const parsed = parseTimestampToSeconds(totalLabel);
  return parsed !== null && parsed > 0 ? parsed : 0;
}

function isDownloadableVideoAudit(audit) {
  if (!audit) return false;
  if (audit.is_video === false || audit.isVideo === false) return false;
  const url = getAuditSourceUrl(audit);
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '');
    if (host === 'youtube.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && parts[0].toLowerCase() === 'post') return false;
      if (parts.length >= 1 && parts[parts.length - 1].toLowerCase() === 'community' && parsed.searchParams.get('lb')) {
        return false;
      }
    }
  } catch {
    return false;
  }
  const sourceType = String(audit.sourceType || audit.source_type || '').toLowerCase();
  if (['upload', 'file', 'image', 'local'].includes(sourceType)) return false;
  const contentType = String(
    audit.content_type || audit.contentType || audit.media_type || audit.mediaType || ''
  ).toLowerCase();
  if (['image', 'photo', 'carousel', 'text', 'text_only', 'post', 'image_post'].includes(contentType)) return false;
  return true;
}

function CreatorHeaderBar({
  audit,
  onNewAudit,
  onCheckCredibility,
  onOpenReceiptModal,
  onSaveToCampaign = null,
  isCreatorWatched = false,
  onToggleWatchCreator = null,
  onRerunFresh = null,
  onReportIssue = null,
  overallDisputed = false,
  viewMode,
  onChangeViewMode,
  isSlopMode = false,
}) {
  const showCreatorBtn = shouldShowCreatorCredibility(audit);
  const downloadable = isDownloadableVideoAudit(audit);
  const sourceUrl = getAuditSourceUrl(audit);
  const durationSeconds = getAuditDurationSeconds(audit);
  const exceedsLimit = durationSeconds > 1200;
  const [downloadingMp4, setDownloadingMp4] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [exportingFormat, setExportingFormat] = useState(null);

  const handleExport = async (fmt) => {
    if (exportingFormat) return;
    setExportingFormat(fmt);
    setDownloadError('');
    try {
      await downloadSingleAuditReport(audit, fmt);
    } catch (err) {
      setDownloadError(err?.message || `Unable to export ${fmt.toUpperCase()}.`);
    } finally {
      setExportingFormat(null);
    }
  };

  useEffect(() => {
    setDownloadingMp4(false);
    setDownloadError('');
  }, [sourceUrl]);

  const handleDownloadMp4 = null;

  return (
    <SpotlightSurface
      as="header"
      aria-label="Analyzed post metadata"
      className="rounded-2xl px-5 py-4 sm:px-6"
    >
      <div className="flex flex-col gap-3.5">
        <div className="flex min-w-0 items-start gap-3.5 sm:items-center">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200/80 bg-zinc-50/90">
            <SourcePlatformBadge sourceType={audit.sourceType} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="text-sm font-semibold text-[#111318]">
                {audit.creatorHandle}
              </span>
              <span className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-zinc-400">
                {audit.durationLabel} · {getPlatformTag(audit)}
              </span>
            </div>
            <h2 className="mt-1 font-serif text-[20px] font-normal leading-snug tracking-[-0.015em] text-[#111318] sm:text-[22px]">
              {audit.videoTitle}
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-black/[0.06] pt-3 sm:flex sm:flex-wrap sm:items-center">
          {!isSlopMode && (
            <div
              role="tablist"
              aria-label="Audit display mode"
              className="col-span-2 inline-flex w-full items-center rounded-full border border-zinc-200/90 bg-zinc-100/80 p-0.5 sm:w-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'forensic'}
                onClick={() => onChangeViewMode('forensic')}
                className={`flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors sm:flex-none ${
                  viewMode === 'forensic'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-zinc-500 hover:text-[#111318]'
                }`}
              >
                Forensic Audit
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'brief'}
                onClick={() => onChangeViewMode('brief')}
                className={`flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors sm:flex-none ${
                  viewMode === 'brief'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-zinc-500 hover:text-[#111318]'
                }`}
              >
                No-BS Brief
              </button>
            </div>
          )}

          {/* Download MP4 button removed in Sprint S2 (no server-proxied MP4 streams). */}

          <button
            type="button"
            onClick={onOpenReceiptModal}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-[#FF7A45]/30 bg-[#FF7A45]/[0.08] px-3 py-1.5 text-xs font-medium text-[#9A3412] transition-[background-color,border-color,transform] duration-150 hover:border-[#FF7A45]/50 hover:bg-[#FF7A45]/[0.15] active:scale-[0.985] sm:min-h-0 sm:px-3.5 sm:py-2"
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Share Card</span>
          </button>

          <button
            type="button"
            disabled={Boolean(exportingFormat)}
            onClick={() => handleExport('pdf')}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-black/[0.10] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] transition-[background-color,border-color,transform,opacity] duration-150 hover:bg-zinc-100 active:scale-[0.985] disabled:opacity-50 sm:min-h-0 sm:px-3.5 sm:py-2"
          >
            {exportingFormat === 'pdf' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-600" aria-hidden="true" />
            ) : (
              <FileDown className="h-3.5 w-3.5 text-zinc-700" aria-hidden="true" />
            )}
            <span>Export PDF</span>
          </button>

          <button
            type="button"
            disabled={Boolean(exportingFormat)}
            onClick={() => handleExport('csv')}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1 rounded-full border border-black/[0.10] bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-[background-color,border-color,transform,opacity] duration-150 hover:bg-zinc-100 hover:text-[#111318] active:scale-[0.985] disabled:opacity-50 sm:min-h-0 sm:py-2"
          >
            {exportingFormat === 'csv' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-600" aria-hidden="true" />
            ) : null}
            <span>CSV</span>
          </button>

          {onToggleWatchCreator && (audit.creatorHandle || audit.creator) && (
            <button
              type="button"
              onClick={() =>
                onToggleWatchCreator({
                  handle: audit.creatorHandle || audit.creator || '',
                  platform: audit.sourceType || audit.source_type || '',
                })
              }
              aria-pressed={isCreatorWatched}
              className={`inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.985] sm:min-h-0 sm:px-3.5 sm:py-2 ${
                isCreatorWatched
                  ? 'border-[#111318] bg-[#111318] text-white hover:bg-zinc-800'
                  : 'border-black/[0.10] bg-white text-[#111318] hover:bg-zinc-100'
              }`}
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${isCreatorWatched ? 'fill-current text-white' : 'text-zinc-600'}`}
                aria-hidden="true"
              />
              <span>{isCreatorWatched ? 'Watching' : 'Watch Creator'}</span>
            </button>
          )}

          {onSaveToCampaign && (
            <button
              type="button"
              onClick={() => onSaveToCampaign(audit)}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-black/[0.10] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] transition-[background-color,border-color,transform] duration-150 hover:bg-zinc-100 active:scale-[0.985] sm:min-h-0 sm:px-3.5 sm:py-2"
            >
              <FolderPlus className="h-3.5 w-3.5 text-zinc-700" aria-hidden="true" />
              <span>Save to Campaign</span>
            </button>
          )}

          {onReportIssue && (
            <button
              type="button"
              onClick={() =>
                onReportIssue({
                  audit_id: audit.id || audit.history_id || null,
                  source_url: audit.source_url || audit.sourceUrl || audit.canonical_url || '',
                  creator: audit.creatorHandle || audit.creator || '',
                  target_type: 'overall_verdict',
                  target_index: null,
                  target_excerpt: audit.videoTitle || audit.finalVerdict?.takeaway || '',
                })
              }
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-black/[0.10] bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-[background-color,border-color,transform] duration-150 hover:bg-zinc-100 hover:text-[#111318] active:scale-[0.985] sm:min-h-0 sm:px-3.5 sm:py-2"
            >
              <Flag className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
              <span>{overallDisputed ? 'Dispute logged' : 'Report / Dispute'}</span>
            </button>
          )}

          {showCreatorBtn && (
            <button
              type="button"
              onClick={onCheckCredibility}
              className="group/cred relative inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-full border border-indigo-500/25 bg-indigo-500/[0.08] px-3 py-1.5 text-xs font-medium text-[#111318] transition-[background-color,border-color,transform] duration-150 hover:border-indigo-500/45 hover:bg-indigo-500/[0.14] active:scale-[0.985] sm:min-h-0 sm:px-4 sm:py-2"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
              <span>Creator Credibility →</span>
            </button>
          )}

          <button
            type="button"
            onClick={onNewAudit}
            className="group/reset inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-zinc-200/90 bg-zinc-50/90 px-3 py-1.5 text-xs font-medium text-[#111318] transition-[background-color,border-color,transform] duration-150 hover:border-zinc-300 hover:bg-zinc-100 active:scale-[0.985] sm:min-h-0 sm:px-4 sm:py-2"
          >
            <RotateCcw className="h-3.5 w-3.5 transition-transform duration-500 ease-out group-hover/reset:-rotate-180" />
            <span>New Audit</span>
          </button>
        </div>
      </div>

      {(audit?.from_cache || audit?.reopened_from_history) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2.5">
          <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
            SAVED EVIDENCE
            {audit?.cached_at
              ? (() => {
                  const dt = new Date(audit.cached_at);
                  if (Number.isNaN(dt.getTime())) return '';
                  const diffMs = Math.max(0, Date.now() - dt.getTime());
                  const mins = Math.floor(diffMs / 60000);
                  if (mins < 1) return ' · JUST NOW';
                  if (mins < 60) return ` · ${mins}M AGO`;
                  const hrs = Math.floor(mins / 60);
                  if (hrs < 24) return ` · ${hrs}H AGO`;
                  const days = Math.floor(hrs / 24);
                  return ` · ${days}D AGO`;
                })()
              : ''}
          </span>
          {onRerunFresh && (audit.source_url || audit.sourceUrl || audit.canonical_url) && (
            <button
              type="button"
              onClick={() =>
                onRerunFresh(audit.source_url || audit.sourceUrl || audit.canonical_url)
              }
              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[#F2F0EB] px-3 text-[11px] font-medium text-[#111318] transition-colors hover:bg-[#E7E3DB]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Re-run Fresh</span>
            </button>
          )}
        </div>
      )}

      {downloadError && (
        <p
          role="alert"
          className="mt-2.5 flex items-center justify-end gap-1.5 text-right text-[11.5px] text-rose-700"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{downloadError}</span>
        </p>
      )}
    </SpotlightSurface>
  );
}

function PromoAuthenticityCard({ audit, mounted }) {
  const { verified, exaggerated, misleading } = audit.authenticity.counts;
  const totalClaims = audit.claims.length || 1;
  const promoRangeClean = String(audit.promoShare.promoRange || '').replace(/\s+to\s+/gi, ' – ');
  const pct = Math.max(0, Math.min(100, Math.round(audit.promoShare.percentage || 0)));
  const sponsorWindows = useMemo(() => normalizeSponsorWindows(audit), [audit]);
  const disclosureTone = resolveDisclosureTone(audit.disclosure.status, audit.disclosure.variant);
  const isUndisclosedPromo = disclosureTone === 'danger';
  const hasThirdPartyUndisclosed =
    isUndisclosedPromo && sponsorWindows.some((w) => w.type === 'third_party_sponsor');
  const authenticityTone = resolveAuthenticityTone(
    audit.authenticity.verdictLabel,
    audit.authenticity.variant,
    audit.authenticity.counts
  );

  return (
    <SpotlightSurface
      className="rounded-3xl p-6 sm:p-7 md:col-span-6"
      contentClassName="flex h-full flex-col justify-between"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-400">
            PROMO &amp; AUTHENTICITY
          </span>
          <span className="font-mono text-[11px] tabular-nums tracking-wider text-zinc-400">
            {audit.promoShare.totalDuration}
          </span>
        </div>

        <div className="mt-5 flex items-center gap-4">
          <PromoGauge
            percentage={pct}
            mounted={mounted}
            hasThirdPartyUndisclosed={hasThirdPartyUndisclosed}
          />
          <div className="min-w-0 flex-1">
            <div className="font-serif text-[32px] font-normal leading-none tracking-[-0.02em] text-[#111318] sm:text-[36px]">
              {pct}%{' '}
              <em className="italic text-zinc-500">promotional</em>
            </div>
            <p className="mt-2 font-mono text-[11.5px] tabular-nums text-zinc-500">
              {pct === 0 || promoRangeClean.toLowerCase().includes('no promo') ? (
                'No promotional content detected'
              ) : sponsorWindows.length > 1 ? (
                <>
                  {sponsorWindows.length} promotional windows{' '}
                  <span className="text-zinc-400">
                    of {audit.promoShare.totalDuration}
                  </span>
                </>
              ) : (
                <>
                  {promoRangeClean}{' '}
                  <span className="text-zinc-400">
                    of {audit.promoShare.totalDuration}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        {pct > 0 && sponsorWindows.length > 0 && (
          <ul
            aria-label="Detected promotional windows"
            className="mt-3.5 flex flex-wrap gap-1.5"
          >
            {sponsorWindows.map((win, idx) => {
              const typeMeta = getSponsorTypeMeta(win.type, isUndisclosedPromo);
              return (
                <li
                  key={`${win.start}-${win.end}-${idx}`}
                  className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] ${typeMeta.badgeClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${typeMeta.dotClass}`}
                  />
                  <span className="shrink-0 whitespace-nowrap font-mono font-semibold tabular-nums">
                    {win.start}–{win.end}
                  </span>
                  <span className="truncate font-sans font-medium opacity-90">
                    {win.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <SponsorTimelineScrubber
          windows={sponsorWindows}
          promoShare={audit.promoShare}
          durationSeconds={audit.durationSeconds}
          isUndisclosedPromo={isUndisclosedPromo}
        />
      </div>

      {/* Hairline Ledger Rows: Disclosure Status & Claim Score */}
      <div className="mt-6 divide-y divide-zinc-200/75 border-t border-zinc-200/75">
        <div className="py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="whitespace-nowrap font-sans text-xs font-medium text-zinc-500">
              Disclosure Status
            </span>
            <span
              className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${getDisclosurePillClass(
                audit.disclosure.variant,
                audit.disclosure.status
              )}`}
            >
              {audit.disclosure.status}
            </span>
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-zinc-600">
            {audit.disclosure.details}
          </p>
        </div>

        <div className="pt-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2.5">
              <span className="whitespace-nowrap font-sans text-xs font-medium text-zinc-500">
                Claim Score
              </span>
              <span
                data-testid="claim-score-value"
                className="whitespace-nowrap font-mono text-xs font-semibold tabular-nums text-[#111318]"
              >
                {(() => {
                  const factualComp = Array.isArray(audit?.reliability_breakdown?.components)
                    ? audit.reliability_breakdown.components.find(
                        (c) => c && c.key === 'factual_accuracy'
                      )
                    : null;
                  const val =
                    factualComp && Number.isFinite(Number(factualComp.score))
                      ? Math.round(Number(factualComp.score))
                      : audit.finalVerdict.score;
                  return `${val}/100`;
                })()}
              </span>
            </div>
            <span
              className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${getSemanticPillClasses(
                authenticityTone
              )}`}
            >
              {audit.authenticity.verdictLabel}
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <p className="text-xs text-zinc-500">
              {audit.authenticity.summaryText}
            </p>
            <div className="flex h-[3px] w-28 shrink-0 overflow-hidden rounded-full bg-zinc-200/80">
              {verified > 0 && (
                <div
                  className="bg-emerald-500/90 transition-[width] duration-700 ease-out"
                  style={{ width: mounted ? `${(verified / totalClaims) * 100}%` : '0%' }}
                />
              )}
              {exaggerated > 0 && (
                <div
                  className="bg-[#F59E0B] transition-[width] duration-700 ease-out"
                  style={{ width: mounted ? `${(exaggerated / totalClaims) * 100}%` : '0%' }}
                />
              )}
              {misleading > 0 && (
                <div
                  className="bg-[#F43F5E] transition-[width] duration-700 ease-out"
                  style={{ width: mounted ? `${(misleading / totalClaims) * 100}%` : '0%' }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </SpotlightSurface>
  );
}

function FinalVerdictCard({ audit, mounted }) {
  const score = Math.max(0, Math.min(100, Math.round(audit.finalVerdict.score || 0)));
  const promoPct = Number(audit?.promoShare?.percentage ?? 0);
  const discStatus = String(audit?.disclosure?.status || '').toLowerCase();
  const isUndisclosedPromo = discStatus.includes('undisclosed');
  const isSelfPromo = discStatus.includes('self-promo') || discStatus.includes('self promo');
  const isDisclosedPromo =
    !isUndisclosedPromo &&
    (discStatus.includes('explicitly disclosed') ||
      discStatus.includes('#ad') ||
      discStatus.includes('disclosed'));

  const rawVerdictLabel = audit.finalVerdict.worthTrusting;
  const verdictTone = resolveSemanticTone(rawVerdictLabel, audit.finalVerdict.trustVariant);
  const { badge: defaultBadge, note: verdictNote } = splitVerdictPhrase(rawVerdictLabel);

  let verdictBadge = defaultBadge;
  let verdictPillClass = getSemanticPillClasses(verdictTone);
  if (score >= 75 && promoPct >= 60 && !isUndisclosedPromo) {
    if (isSelfPromo) {
      verdictBadge = 'Factually Sound · Self-Promo';
      verdictPillClass = 'border-amber-500/30 bg-[#F59E0B]/[0.10] text-[#9A3412]';
    } else if (isDisclosedPromo) {
      verdictBadge = 'Accurate · Disclosed Ad';
      verdictPillClass = 'border-slate-400/35 bg-slate-100 text-slate-700';
    }
  }
  const fillColor = getSemanticBarClass(verdictTone);

  return (
    <SpotlightSurface
      className="rounded-3xl p-6 sm:p-7 md:col-span-6"
      contentClassName="flex h-full flex-col justify-between"
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-400">
            FINAL VERDICT — WORTH TRUSTING?
          </span>
          <span
            data-testid="final-verdict-pill"
            className={`max-w-full rounded-full border px-3 py-0.5 text-xs font-medium leading-snug backdrop-blur-sm ${verdictPillClass}`}
          >
            {verdictBadge}
          </span>
        </div>

        {verdictNote && (
          <p className="mt-3 font-serif text-[15px] italic leading-snug text-zinc-600">
            {verdictNote}
          </p>
        )}

        <p className={`${verdictNote ? 'mt-3' : 'mt-5'} font-sans text-[15px] leading-[1.7] text-zinc-700`}>
          {audit.finalVerdict.takeaway}
        </p>
      </div>

      {/* Precision-Ticked Hairline Reliability Meter */}
      <div className="mt-7 border-t border-zinc-200/75 pt-4">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-400">
            OVERALL RELIABILITY
          </span>
          <span className="tabular-nums">
            <span className="font-serif text-[22px] leading-none text-[#111318]">
              {score}
            </span>{' '}
            <span className="font-mono text-[11px] text-zinc-400">/ 100</span>
          </span>
        </div>

        <div className="relative mt-3">
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-zinc-200/80">
            <div
              className={`h-full rounded-full transition-[width] duration-700 ease-out ${fillColor}`}
              style={{ width: mounted ? `${score}%` : '0%' }}
            />
          </div>
          <div
            aria-hidden="true"
            className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-zinc-400"
          >
            {PRECISION_TICKS.map((tick) => (
              <span key={tick} className="flex flex-col items-center gap-0.5">
                <span className="h-1.5 w-px bg-zinc-300" />
                <span>{tick}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Pillar 3: Explainable 4-Factor Reliability Breakdown */}
        {audit?.reliability_breakdown?.components?.length === 4 ? (
          <div className="mt-4 space-y-2.5 border-t border-zinc-200/75 pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-zinc-500">
                Reliability Breakdown
              </span>
              <span className="font-mono text-[10px] text-zinc-400">
                {audit.reliability_breakdown.methodology_version || 'verity-score-v1'}
              </span>
            </div>
            {audit.reliability_breakdown.components.map((comp) => {
              const barTone =
                comp.impact === 'positive'
                  ? 'bg-emerald-500'
                  : comp.impact === 'negative'
                    ? 'bg-rose-500'
                    : 'bg-amber-500';
              return (
                <div key={comp.key} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                    <span className="font-medium text-[#111318]">
                      {comp.label}{' '}
                      <span className="font-mono text-[10px] font-normal text-zinc-400">
                        {comp.weight_pct}%
                      </span>
                    </span>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[#111318]">
                      {comp.score}/100
                    </span>
                  </div>
                  <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-zinc-200/80">
                    <div
                      className={`h-full rounded-full transition-[width] duration-700 ease-out ${barTone}`}
                      style={{ width: mounted ? `${Math.max(0, Math.min(100, comp.score))}%` : '0%' }}
                    />
                  </div>
                  {comp.explanation && (
                    <p className="text-[11px] leading-snug text-zinc-500">
                      {comp.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-3.5 border-t border-zinc-200/75 pt-3 font-mono text-[10.5px] text-zinc-400">
            Legacy audit snapshot — re-run fresh for full 4-factor breakdown
          </p>
        )}
      </div>
    </SpotlightSurface>
  );
}

function ActionDock({
  showDetails,
  onToggleDetails,
  showFollowUp,
  onToggleFollowUp,
  savedChatCount = 0,
}) {
  return (
    <div className="flex justify-center pt-1">
      <div className="inline-flex flex-wrap items-center justify-center gap-2.5 rounded-full border border-zinc-200/85 bg-white/85 p-1.5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] backdrop-blur-md">
        <button
          type="button"
          aria-expanded={showDetails}
          onClick={onToggleDetails}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 active:scale-[0.985] sm:min-h-0 ${
            showDetails
              ? 'border-zinc-300 bg-zinc-100/90 text-[#111318] shadow-xs'
              : 'border-transparent bg-transparent text-zinc-600 hover:bg-zinc-100/70 hover:text-[#111318]'
          }`}
        >
          {showDetails && (
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-[#111318]"
            />
          )}
          <span>{showDetails ? 'Hide Details' : 'Click for More Details'}</span>
          {showDetails ? (
            <ChevronUp className="h-3.5 w-3.5 text-zinc-500" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
          )}
        </button>

        <button
          type="button"
          aria-expanded={showFollowUp}
          onClick={onToggleFollowUp}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.985] sm:min-h-0 ${
            showFollowUp
              ? 'border-[#111318] bg-[#111318] text-white'
              : 'border-zinc-200/80 bg-zinc-50/90 text-[#111318] hover:border-zinc-300 hover:bg-zinc-100'
          }`}
        >
          {showFollowUp && (
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-emerald-400"
            />
          )}
          <MessageSquare className="h-3.5 w-3.5" />
          <span>{showFollowUp ? 'Hide Follow-Up' : 'Ask Follow-Up'}</span>
          {!showFollowUp && savedChatCount > 0 && (
            <span className="ml-0.5 rounded-full bg-black/[0.07] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold leading-none tabular-nums text-zinc-700">
              {savedChatCount} saved
            </span>
          )}
        </button>
      </div>
    </div>
  );
}

function ClaimFactCheckSection({
  claims,
  claimFilter,
  onFilterChange,
  filteredClaims,
  onAskClaim,
  onDisputeClaim = null,
  disputedClaimIndices = null,
}) {
  return (
    <SpotlightSurface className="rounded-3xl">
      <div className="flex flex-col gap-4 border-b border-zinc-200/75 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-serif text-[24px] font-normal leading-snug tracking-[-0.015em] text-[#111318] sm:text-[26px]">
            Claim-by-Claim Fact Check
          </h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            Extracted statements verified against evidence
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {['All', 'Verified', 'Exaggerated', 'Misleading', 'Unverified'].map((tab) => {
            const count =
              tab === 'All' ? claims.length : claims.filter((c) => c.verdict === tab).length;
            const active = claimFilter === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => onFilterChange(tab)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-[background-color,border-color,color] duration-200 ${
                  active
                    ? 'border-[#111318] bg-[#111318] text-white'
                    : 'border-zinc-200/85 bg-zinc-50/80 text-zinc-500 hover:border-zinc-300 hover:text-[#111318]'
                }`}
              >
                <span>{tab}</span>
                <span className="font-mono text-[11px] tabular-nums opacity-80">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-3 p-5 sm:p-6">
        {filteredClaims.length > 0 ? (
          filteredClaims.map((claim, idx) => {
            const meta = VERDICT_META[claim.verdict] || VERDICT_META.Unverified;
            const VerdictIcon = meta.icon;
            const stanceLabel = claim.creator_stance
              ? STANCE_LABELS[String(claim.creator_stance).toUpperCase()] || claim.creator_stance
              : null;
            const supportingList = Array.isArray(claim.supporting_evidence)
              ? claim.supporting_evidence
              : [];
            const contradictingList = Array.isArray(claim.contradicting_evidence)
              ? claim.contradicting_evidence
              : [];
            const sourcesList = Array.isArray(claim.sources) ? claim.sources : [];
            return (
              <article
                key={`${claimFilter}-${claim.id}`}
                style={{ animationDelay: `${idx * 40}ms` }}
                className="animate-stagger-in group relative overflow-hidden rounded-2xl border border-zinc-200/85 bg-white/75 p-5 pl-6 transition-[border-color] duration-300 hover:border-zinc-300"
              >
                {/* Refined 2px inner vertical status accent */}
                <span
                  aria-hidden="true"
                  className={`absolute inset-y-4 left-0 w-[2px] rounded-full transition-colors duration-300 ${meta.bar}`}
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-zinc-200/90 bg-zinc-50/90 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-zinc-500">
                      {claim.timestamp}
                    </span>
                    {stanceLabel && (
                      <span className="rounded-full border border-zinc-200/90 bg-white px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-600">
                        {stanceLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {claim.confidence && (
                      <span className="rounded-full border border-black/[0.08] bg-[#FAF8F4] px-2 py-0.5 font-mono text-[10px] text-zinc-600">
                        {claim.confidence} conf.
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.pill}`}
                    >
                      <VerdictIcon className={`h-3 w-3 ${meta.iconColor}`} />
                      {claim.verdict}
                    </span>
                  </div>
                </div>

                <p className="mt-3 text-[15px] font-medium leading-snug text-[#111318]">
                  &ldquo;{claim.statement || claim.quote}&rdquo;
                </p>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-600">
                  {claim.explanation}
                </p>

                {(supportingList.length > 0 || contradictingList.length > 0) && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {supportingList.length > 0 && (
                      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] px-3 py-2">
                        <p className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-emerald-700">
                          Supporting Evidence
                        </p>
                        <ul className="mt-1 space-y-1 text-[12px] text-zinc-700">
                          {supportingList.map((b, bIdx) => (
                            <li key={bIdx}>• {b}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {contradictingList.length > 0 && (
                      <div className="rounded-xl border border-rose-500/20 bg-rose-500/[0.05] px-3 py-2">
                        <p className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-rose-700">
                          Contradicting Evidence
                        </p>
                        <ul className="mt-1 space-y-1 text-[12px] text-zinc-700">
                          {contradictingList.map((b, bIdx) => (
                            <li key={bIdx}>• {b}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {sourcesList.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-zinc-400">
                      Sources:
                    </span>
                    {sourcesList.map((src, sIdx) => {
                      const safeSrcUrl = getSafeHttpUrl(src.url);
                      if (!safeSrcUrl) return null;
                      return (
                        <a
                          key={`${safeSrcUrl}-${sIdx}`}
                          href={safeSrcUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-full border border-zinc-200/90 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-[#111318] transition-colors hover:bg-zinc-100"
                        >
                          <span className="max-w-[180px] truncate">{src.title || safeSrcUrl}</span>
                          <span className="font-mono text-[9.5px] font-normal text-zinc-400">
                            {src.published_date || 'Date N/A'}
                          </span>
                          <ArrowUpRight className="h-3 w-3 shrink-0 text-zinc-400" aria-hidden="true" />
                        </a>
                      );
                    })}
                  </div>
                )}

                {claim.uncertainty_reason && (
                  <p className="mt-2.5 rounded-xl border border-amber-500/20 bg-[#F59E0B]/[0.06] px-3 py-2 text-[12px] leading-relaxed text-[#9A3412]">
                    <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.08em]">
                      Uncertainty:{' '}
                    </span>
                    {claim.uncertainty_reason}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-[11px] text-zinc-400">
                    Basis: {claim.sourceNote}
                  </p>
                  <div className="flex items-center gap-3">
                    {onDisputeClaim && (
                      <button
                        type="button"
                        onClick={() => onDisputeClaim(claim, idx)}
                        className={`font-mono text-[11px] transition-opacity duration-200 focus-visible:opacity-100 ${
                          disputedClaimIndices?.has(idx)
                            ? 'text-emerald-700 opacity-100'
                            : 'text-zinc-500 hover:text-rose-700 sm:opacity-0 sm:group-hover:opacity-100'
                        }`}
                      >
                        {disputedClaimIndices?.has(idx) ? 'Dispute logged' : 'Dispute'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onAskClaim(claim)}
                      className="font-mono text-[11px] text-zinc-500 transition-opacity duration-200 hover:text-[#111318] focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                    >
                      Ask about this claim ↗
                    </button>
                  </div>
                </div>
              </article>
            );
          })
        ) : (
          <div className="py-8 text-center text-xs text-zinc-500">
            No claims match &ldquo;{claimFilter}&rdquo;.
          </div>
        )}
      </div>
    </SpotlightSurface>
  );
}

function RedFlagsSection({ redFlags }) {
  return (
    <SpotlightSurface className="rounded-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/75 px-6 py-5">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="h-4 w-4 text-zinc-500" />
          <h3 className="font-serif text-[22px] font-normal leading-snug tracking-[-0.015em] text-[#111318] sm:text-[24px]">
            Red-Flag &amp; Manipulation Signals
          </h3>
        </div>
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] tabular-nums text-zinc-400">
          {redFlags.length} DETECTED
        </span>
      </div>

      {redFlags.length > 0 ? (
        <div className="divide-y divide-zinc-200/75">
          {redFlags.map((flag) => (
            <div
              key={flag.id}
              className="px-6 py-4 transition-colors hover:bg-zinc-900/[0.02]"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Flag className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <h4 className="text-sm font-medium text-[#111318]">
                    {flag.title}
                  </h4>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-widest ${getSeverityBadgeClass(
                    flag.severity
                  )}`}
                >
                  {flag.severity}
                </span>
              </div>
              <p className="mt-1.5 pl-6 text-[13.5px] leading-relaxed text-zinc-600">
                {flag.detail}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-2.5 px-6 py-5 text-xs text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            No artificial scarcity, hidden affiliate funnels, or manipulation tactics detected.
          </span>
        </div>
      )}
    </SpotlightSurface>
  );
}

function TimestampedTranscriptStudio({
  audit,
  transcriptQuery,
  onQueryChange,
  promoOnlyLines,
  onTogglePromoOnly,
  onAskTranscriptLine,
}) {
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const copyTimeoutRef = useRef(null);

  useEffect(
    () => () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    },
    []
  );

  const normalizedWindows = useMemo(() => normalizeSponsorWindows(audit), [audit]);

  const enrichedTranscript = useMemo(
    () =>
      (audit.transcript || []).map((line) => ({
        ...line,
        inPromoWindow: isLineInSponsorWindow(line, normalizedWindows),
      })),
    [audit.transcript, normalizedWindows]
  );

  const hasAnyPromoLines = useMemo(
    () =>
      audit.promoShare.percentage > 0 ||
      enrichedTranscript.some((line) => line.inPromoWindow),
    [audit.promoShare.percentage, enrichedTranscript]
  );

  const filteredTranscript = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return enrichedTranscript.filter((line) => {
      if (promoOnlyLines && !line.inPromoWindow) return false;
      if (!q) return true;
      return (
        line.text.toLowerCase().includes(q) ||
        line.timestamp.toLowerCase().includes(q)
      );
    });
  }, [enrichedTranscript, transcriptQuery, promoOnlyLines]);

  const handleCopyTranscript = async () => {
    const fullText = enrichedTranscript
      .map(
        (line) =>
          `[${line.timestamp}]${line.inPromoWindow ? ' [PROMO]' : ''} ${line.text}`
      )
      .join('\n');

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(fullText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = fullText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedTranscript(true);
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = window.setTimeout(() => setCopiedTranscript(false), 2000);
    } catch {
      setCopiedTranscript(false);
    }
  };

  return (
    <SpotlightSurface className="rounded-3xl">
      <div className="flex flex-col gap-4 border-b border-zinc-200/75 px-6 py-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <FileText className="h-4 w-4 text-zinc-500" />
            <h3 className="font-serif text-[22px] font-normal leading-snug tracking-[-0.015em] text-[#111318] sm:text-[24px]">
              Timestamped Transcript
            </h3>
          </div>
          <p className="mt-1 pl-[26px] font-mono text-[11px] uppercase tracking-wider tabular-nums text-zinc-400">
            {filteredTranscript.length}{' '}
            {filteredTranscript.length === 1 ? 'LINE' : 'LINES'} · {audit.promoShare.totalDuration}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasAnyPromoLines && (
            <button
              type="button"
              onClick={onTogglePromoOnly}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-[background-color,border-color,color] duration-150 ${
                promoOnlyLines
                  ? 'border-amber-500/30 bg-amber-500/15 text-amber-600'
                  : 'border-zinc-200/90 bg-zinc-50/90 text-zinc-600 hover:border-zinc-300 hover:text-[#111318]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full transition-colors ${
                  promoOnlyLines ? 'bg-amber-500' : 'bg-zinc-300'
                }`}
              />
              <span>{promoOnlyLines ? 'Promo Only' : 'Filter: Promo'}</span>
            </button>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              name="transcript_search"
              type="text"
              autoComplete="off"
              value={transcriptQuery}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search transcript…"
              aria-label="Search transcript"
              className="w-48 rounded-full border border-zinc-200/90 bg-zinc-50/80 py-1.5 pl-8 pr-7 text-xs text-[#111318] placeholder-zinc-400 backdrop-blur-sm transition-[border-color,background-color] focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20 sm:w-52"
            />
            {transcriptQuery && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="Clear transcript search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 transition-colors hover:text-[#111318]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleCopyTranscript}
            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/90 bg-zinc-50/90 px-3 py-1.5 text-xs font-medium text-[#111318] transition-[background-color,border-color] duration-150 hover:border-zinc-300 hover:bg-zinc-100"
          >
            {copiedTranscript ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-zinc-500" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div
        data-lenis-prevent
        className="custom-scrollbar max-h-[380px] space-y-1 overflow-y-auto p-3 sm:p-4"
      >
        {filteredTranscript.length > 0 ? (
          filteredTranscript.map((line, index) => (
            <div
              key={`${line.timestamp}-${index}`}
              className="group relative flex items-start justify-between gap-4 rounded-xl px-4 py-3 transition-colors hover:bg-zinc-900/[0.03]"
            >
              {line.inPromoWindow && (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-2.5 left-1 w-[2px] rounded-full bg-amber-500/80"
                />
              )}

              <div className="flex shrink-0 flex-col items-start gap-1 pt-0.5">
                <span className="font-mono text-[11.5px] tabular-nums text-zinc-400">
                  [{line.timestamp}]
                </span>
                {line.inPromoWindow && (
                  <span className="font-mono text-[9px] uppercase tracking-widest text-amber-600">
                    PROMO
                  </span>
                )}
              </div>

              <p className="min-w-0 flex-1 font-sans text-[14.5px] leading-[1.6] text-zinc-700">
                <SpokenTranscriptText text={line.text} query={transcriptQuery} />
              </p>

              <button
                type="button"
                onClick={() => onAskTranscriptLine(line)}
                className="shrink-0 pt-0.5 font-mono text-[11px] text-zinc-400 transition-opacity hover:text-zinc-900 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              >
                Ask ↗
              </button>
            </div>
          ))
        ) : (
          <div className="py-10 text-center text-xs text-zinc-500">
            No transcript lines match your search.
          </div>
        )}
      </div>
    </SpotlightSurface>
  );
}

export default function AuditDashboard({
  audit,
  onReset,
  isPro = false,
  onOpenUpgradeModal = null,
  onOpenCreatorsIndex = null,
  onSaveToCampaign = null,
  isCreatorWatched = false,
  onToggleWatchCreator = null,
  onRerunFresh = null,
  onReportIssue = null,
  disputedKeys = null,
  onModalOpenChange = null,
  userEmail = null,
  historyId = null,
  initialChatHistory = [],
  onChatAppended = null,
  toolFinderMode = false,
  darkMode = false,
}) {
  const [showDetails, setShowDetails] = useState(false);
  const [forensicExpanded, setForensicExpanded] = useState(false);
  const [showFollowUp, setShowFollowUp] = useState(
    () => Array.isArray(initialChatHistory) && initialChatHistory.length > 0
  );
  const [showCredibilityModal, setShowCredibilityModal] = useState(false);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [viewMode, setViewMode] = useState('forensic'); // 'forensic' | 'brief'
  const [claimFilter, setClaimFilter] = useState('All');
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [promoOnlyLines, setPromoOnlyLines] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState(null);
  const assistantSectionRef = useRef(null);
  const mounted = useMountReveal(audit?.id);

  useEffect(() => {
    setShowDetails(false);
    setShowFollowUp(Array.isArray(initialChatHistory) && initialChatHistory.length > 0);
    setShowCredibilityModal(false);
    setShowReceiptModal(false);
    setViewMode('forensic');
    setClaimFilter('All');
    setTranscriptQuery('');
    setPromoOnlyLines(false);
    setPendingPrompt(null);
  }, [audit, initialChatHistory]);

  useEffect(() => {
    onModalOpenChange?.(showCredibilityModal || showReceiptModal);
    return () => onModalOpenChange?.(false);
  }, [showCredibilityModal, showReceiptModal, onModalOpenChange]);

  const handleNewAudit = () => {
    setShowDetails(false);
    setShowFollowUp(false);
    setPendingPrompt(null);
    onReset();
  };

  const triggerFollowUpPrompt = (promptText) => {
    const clean = String(promptText || '').trim();
    if (!clean) return;
    setShowFollowUp(true);
    setPendingPrompt({ id: Date.now(), text: clean });
    window.setTimeout(() => {
      if (assistantSectionRef.current) {
        smoothScrollTo(assistantSectionRef.current, { offset: -96 });
      }
    }, 60);
  };

  const handleAskClaim = (claim) => {
    const snippet = String(claim.quote || '').slice(0, 180);
    triggerFollowUpPrompt(
      `Cross-check the claim at [${claim.timestamp}] ("${snippet}") — what evidence supports or weakens it?`
    );
  };

  const handleAskTranscriptLine = (line) => {
    const cleanText = String(line.text || '').replace(/^\s*>>+\s*/, '').slice(0, 220);
    triggerFollowUpPrompt(
      `At [${line.timestamp}], the post says: "${cleanText}". Is this promotional or factually accurate?`
    );
  };

  const filteredClaims = useMemo(() => {
    if (claimFilter === 'All') return audit.claims;
    return audit.claims.filter((c) => c.verdict === claimFilter);
  }, [audit.claims, claimFilter]);

  const aiContentMode = audit?.ai_content_mode || 'standard';
  const aiDetectionReason = audit?.ai_detection_reason || '';
  const toolFinder = audit?.tool_finder || null;
  const isPrioritized = Boolean(toolFinderMode || toolFinder?.prioritized);
  const hasDetectedTool = toolFinder?.detected === true;

  if (aiContentMode === 'complete_ai_slop') {
    return (
      <div className="mx-auto w-full max-w-[1340px] space-y-5">
        <CreatorHeaderBar
          audit={audit}
          onNewAudit={handleNewAudit}
          onCheckCredibility={() => setShowCredibilityModal(true)}
          onOpenReceiptModal={() => setShowReceiptModal(true)}
          onSaveToCampaign={onSaveToCampaign}
          isCreatorWatched={isCreatorWatched}
          onToggleWatchCreator={onToggleWatchCreator}
          onRerunFresh={onRerunFresh}
          onReportIssue={onReportIssue}
          overallDisputed={Boolean(disputedKeys?.overall)}
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          isSlopMode
        />
        <CreatorCredibilityModal
          isOpen={showCredibilityModal}
          audit={audit}
          onClose={() => setShowCredibilityModal(false)}
          onExploreTop500={onOpenCreatorsIndex}
        />
        <AuditReceiptModal
          isOpen={showReceiptModal}
          audit={audit}
          onClose={() => setShowReceiptModal(false)}
        />

        {hasDetectedTool && (
          <ToolFinderCard toolFinder={toolFinder} prioritized={isPrioritized} />
        )}

        <div className="relative overflow-hidden rounded-2xl border border-rose-500/35 bg-white/95 p-7 shadow-[0_16px_44px_-16px_rgba(244,63,94,0.25)] backdrop-blur-md sm:p-10">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-rose-500 via-amber-500 to-rose-500 opacity-90"
          />

          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="max-w-2xl space-y-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-rose-600">
                <Bot className="h-3.5 w-3.5" />
                <span>PURE AI SLOP · ZERO SUBSTANCE</span>
              </span>

              <h2 className="font-serif text-[28px] font-medium leading-[1.15] tracking-[-0.02em] text-[#111318] sm:text-[34px]">
                Complete AI Slop — Pure synthetic filler.
              </h2>

              <p className="text-[14.5px] leading-relaxed text-zinc-600">
                No human speech, no real context, and zero verifiable facts. This post is pure AI-generated engagement bait—not worth your time.
              </p>

              {aiDetectionReason && (
                <div className="inline-flex items-start gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/90 px-3.5 py-2 font-mono text-[11.5px] text-zinc-600">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>{aiDetectionReason}</span>
                </div>
              )}
            </div>

            <div className="shrink-0 pt-1">
              <button
                type="button"
                onClick={handleNewAudit}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#111318] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985] sm:min-h-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Audit Another Post</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1340px] space-y-5">
      <CreatorHeaderBar
        audit={audit}
        onNewAudit={handleNewAudit}
        onCheckCredibility={() => setShowCredibilityModal(true)}
        onOpenReceiptModal={() => setShowReceiptModal(true)}
        onSaveToCampaign={onSaveToCampaign}
        onRerunFresh={onRerunFresh}
        onReportIssue={onReportIssue}
        overallDisputed={Boolean(disputedKeys?.overall)}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
      />
      <CreatorCredibilityModal
        isOpen={showCredibilityModal}
        audit={audit}
        onClose={() => setShowCredibilityModal(false)}
        onExploreTop500={onOpenCreatorsIndex}
      />
      <AuditReceiptModal
        isOpen={showReceiptModal}
        audit={audit}
        onClose={() => setShowReceiptModal(false)}
      />

      {isPrioritized && (
        <ToolFinderCard
          toolFinder={toolFinder}
          prioritized
          darkMode={darkMode}
          onScanAnother={darkMode ? onReset : null}
        />
      )}

      {darkMode && (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setForensicExpanded((prev) => !prev)}
            className="flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-5 py-2.5 font-inter text-[12.5px] font-medium text-zinc-300 transition-colors hover:border-white/25 hover:bg-white/[0.08] hover:text-white"
          >
            <span>
              {forensicExpanded
                ? 'Hide Full Forensic Audit ↑'
                : 'View Full Forensic Audit & Score ↓'}
            </span>
          </button>
        </div>
      )}

      {(!darkMode || forensicExpanded) && (
      <div className={darkMode ? 'mt-4 space-y-5 rounded-3xl bg-[#F6F4EF] p-5 text-[#111318] sm:p-7' : 'contents'}>

      {aiContentMode === 'ai_generated_verified' && (
        <div className="relative overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-r from-emerald-500/[0.07] via-indigo-500/[0.06] to-emerald-500/[0.04] px-5 py-4 backdrop-blur-md sm:px-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-emerald-500/80 via-indigo-500/80 to-emerald-500/80"
          />
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-700">
                <Sparkles className="h-3 w-3" />
                <span>AI-GENERATED VISUALS · FACTUALLY SOUND</span>
              </span>
              <span className="font-serif text-[18px] font-medium tracking-[-0.01em] text-[#111318]">
                Designed by AI, but the facts check out.
              </span>
            </div>
            <p className="text-[13.5px] leading-relaxed text-zinc-600">
              The visuals or presentation in this post were generated using AI, while the spoken information and core claims have been verified as factually accurate.
              {aiDetectionReason ? (
                <span className="ml-1.5 font-mono text-[11.5px] text-zinc-500">
                  ({aiDetectionReason})
                </span>
              ) : null}
            </p>
          </div>
        </div>
      )}

      {viewMode === 'brief' ? (
        <NoBsBriefView audit={audit} onAskFollowUp={triggerFollowUpPrompt} />
      ) : (
        <>
          <div className="grid gap-5 md:grid-cols-12">
            <PromoAuthenticityCard audit={audit} mounted={mounted} />
            <FinalVerdictCard audit={audit} mounted={mounted} />
          </div>

          <PromotionalTimelineSection
            timeline={audit?.promotional_timeline}
            disclosureStatus={audit?.disclosure?.status}
          />

          {!isPrioritized && hasDetectedTool && (
            <ToolFinderCard toolFinder={toolFinder} prioritized={false} />
          )}

          <ActionDock
            showDetails={showDetails}
            onToggleDetails={() => setShowDetails((prev) => !prev)}
            showFollowUp={showFollowUp}
            onToggleFollowUp={() => setShowFollowUp((prev) => !prev)}
            savedChatCount={Array.isArray(initialChatHistory) ? initialChatHistory.length : 0}
          />
        </>
      )}

      {showFollowUp && (
        <div ref={assistantSectionRef}>
          <FollowUpAssistant
            audit={audit}
            pendingPrompt={pendingPrompt}
            onConsumePendingPrompt={() => setPendingPrompt(null)}
            isPro={isPro}
            onOpenUpgradeModal={onOpenUpgradeModal}
            userEmail={userEmail}
            historyId={historyId || audit?.history_id || null}
            initialMessages={initialChatHistory}
            onChatAppended={onChatAppended}
          />
        </div>
      )}

      {viewMode === 'forensic' && showDetails && (
        <div className="animate-fade-slide-in space-y-5">
          <ClaimFactCheckSection
            claims={audit.claims}
            claimFilter={claimFilter}
            onFilterChange={setClaimFilter}
            filteredClaims={filteredClaims}
            onAskClaim={handleAskClaim}
            disputedClaimIndices={disputedKeys?.claims || null}
            onDisputeClaim={
              onReportIssue
                ? (claim, claimIdx) =>
                    onReportIssue({
                      audit_id: audit.id || audit.history_id || null,
                      source_url: audit.source_url || audit.sourceUrl || audit.canonical_url || '',
                      creator: audit.creatorHandle || audit.creator || '',
                      target_type: 'claim',
                      target_index: claimIdx,
                      target_excerpt: claim?.quote || '',
                    })
                : null
            }
          />

          <RedFlagsSection redFlags={audit.redFlags} />

          <TimestampedTranscriptStudio
            audit={audit}
            transcriptQuery={transcriptQuery}
            onQueryChange={setTranscriptQuery}
            promoOnlyLines={promoOnlyLines}
            onTogglePromoOnly={() => setPromoOnlyLines((v) => !v)}
            onAskTranscriptLine={handleAskTranscriptLine}
          />
        </div>
      )}

      <CoverageLimitationsStrip coverage={audit?.analysis_coverage} />
      </div>
      )}
    </div>
  );
}
