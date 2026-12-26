import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Globe,
  Layers,
} from 'lucide-react';
import SpotlightSurface from './SpotlightSurface';

const RESOURCE_TYPE_LABELS = {
  github_repo: 'GitHub Repo',
  cloud_feature: 'Cloud Feature',
  web_tool: 'Web Tool',
  ai_model: 'AI Model',
  free_guide: 'Official Guide',
  official_guide: 'Official Guide',
  youtube_video: 'YouTube Video',
  book: 'Book',
  course: 'Course',
  article: 'Article',
  podcast: 'Podcast',
};

const NON_TOOL_RESOURCE_TYPES = new Set([
  'YouTube Video',
  'Book',
  'Course',
  'Article',
  'Podcast',
]);

function getSafeHttpsUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^https:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return '';
    return trimmed;
  } catch {
    return '';
  }
}

function formatUrlPreview(safeUrl, fallbackDomain = '') {
  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    return `${host}${path}`;
  } catch {
    return String(fallbackDomain || '').trim().replace(/^www\./i, '');
  }
}

function formatResourceType(rawType) {
  const clean = String(rawType || '').trim();
  if (!clean) return '';
  const key = clean.toLowerCase().replace(/\s+/g, '_');
  return RESOURCE_TYPE_LABELS[key] || clean;
}

function stripOuterQuotes(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[“"'‘]+|[”"'’]+$/g, '')
    .trim();
}

function renderEditorialHeadline(rawHeadline, hasExactMatch, darkMode = false) {
  const fallback = hasExactMatch
    ? "Skip the comment. Here's the direct link."
    : "Exact tool wasn't named. Here's the closest free match.";
  const headline = String(rawHeadline || '').trim() || fallback;
  const emClass = darkMode ? 'italic text-zinc-400' : 'italic text-zinc-600';

  const emphasisTargets = ['direct link.', 'closest free match.', 'direct link', 'closest free match'];
  const lower = headline.toLowerCase();
  for (const target of emphasisTargets) {
    const idx = lower.lastIndexOf(target);
    if (idx !== -1 && idx + target.length === headline.length) {
      return (
        <>
          {headline.slice(0, idx)}
          <em className={emClass}>{headline.slice(idx)}</em>
        </>
      );
    }
  }

  const parts = headline.split(/(?<=\.)\s+/);
  if (parts.length === 2 && parts[1].length <= 42) {
    return (
      <>
        {parts[0]}{' '}
        <em className={emClass}>{parts[1]}</em>
      </>
    );
  }

  return headline;
}

async function copyTextSafely(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  if (!ok) {
    throw new Error('Copy command failed');
  }
}

export default function ToolFinderCard({
  toolFinder,
  prioritized = false,
  darkMode = false,
  onScanAnother = null,
}) {
  const [copiedKey, setCopiedKey] = useState(null);
  const [showAllTools, setShowAllTools] = useState(false);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    setShowAllTools(false);
  }, [toolFinder]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    []
  );

  const safeTools = useMemo(() => {
    if (!toolFinder?.detected || !Array.isArray(toolFinder.tools)) return [];
    const seenUrls = new Set();
    return toolFinder.tools
      .map((tool, index) => {
        if (!tool || typeof tool !== 'object') return null;
        const safeUrl = getSafeHttpsUrl(tool.url);
        if (!safeUrl || seenUrls.has(safeUrl)) return null;
        seenUrls.add(safeUrl);
        const matchType =
          tool.match_type === 'exact_match' ? 'exact_match' : 'similar_alternative';
        return {
          key: `${safeUrl}-${index}`,
          name: String(tool.name || '').trim() || formatUrlPreview(safeUrl, tool.domain),
          url: safeUrl,
          preview: formatUrlPreview(safeUrl, tool.domain),
          resourceType: formatResourceType(tool.resource_type),
          matchType,
          summary: String(tool.summary || '').trim(),
          pricingNote: String(tool.pricing_note || '').trim(),
          whyItMatches: String(tool.why_it_matches || '').trim(),
        };
      })
      .filter(Boolean);
  }, [toolFinder]);

  const INITIAL_VISIBLE_COUNT = 6;
  const hasOverflowTools = safeTools.length > INITIAL_VISIBLE_COUNT;
  const visibleTools =
    hasOverflowTools && !showAllTools ? safeTools.slice(0, INITIAL_VISIBLE_COUNT) : safeTools;
  const hiddenToolsCount = Math.max(0, safeTools.length - INITIAL_VISIBLE_COUNT);
  const hasNonToolResources = safeTools.some((t) => NON_TOOL_RESOURCE_TYPES.has(t.resourceType));
  const countNoun = hasNonToolResources
    ? safeTools.length === 1
      ? 'RESOURCE'
      : 'RESOURCES'
    : safeTools.length === 1
      ? 'TOOL'
      : 'TOOLS';
  const countBadgeText = `${safeTools.length} ${countNoun} FOUND`;

  const hasDetectedTools = Boolean(toolFinder?.detected && safeTools.length > 0);

  if (!hasDetectedTools && !prioritized) {
    return null;
  }

  if (!hasDetectedTools && prioritized) {
    return (
      <section
        aria-label="AI Tool Finder status"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3.5 ${
          darkMode
            ? 'border-white/[0.12] bg-white/[0.04] text-zinc-300 backdrop-blur-md'
            : 'border-black/[0.08] bg-white/85 shadow-[0_1px_2px_rgba(17,19,24,0.03)]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-400">
            <Compass className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
            <span>AI Tool Finder</span>
          </span>
          <span
            aria-hidden="true"
            className={`hidden h-3 w-px sm:inline-block ${darkMode ? 'bg-white/15' : 'bg-zinc-200'}`}
          />
          <p className={`font-inter text-[13px] leading-relaxed ${darkMode ? 'text-zinc-300' : 'text-zinc-600'}`}>
            No gatekept tech tool or link was detected in this post — expand the forensic audit below for the full verdict.
          </p>
        </div>
        {onScanAnother && darkMode && (
          <button
            type="button"
            onClick={onScanAnother}
            className="inline-flex shrink-0 items-center rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 font-inter text-xs font-medium text-white transition-colors hover:bg-white/[0.12]"
          >
            Scan Another Reel
          </button>
        )}
      </section>
    );
  }

  const isCommentGated = toolFinder?.is_comment_gated === true;
  const cleanBaitQuote = isCommentGated ? stripOuterQuotes(toolFinder?.bait_cta_quote) : '';
  const hasExactMatch = safeTools.some((t) => t.matchType === 'exact_match');
  const eyebrowText = isCommentGated
    ? 'AI TOOL FINDER · SKIP THE COMMENT'
    : 'AI TOOL FINDER · DIRECT SOURCE';

  const handleCopyLink = async (key, url) => {
    try {
      await copyTextSafely(url);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const body = (
    <>
      {/* Card Header */}
      <div
        className={`flex flex-col gap-3.5 border-b px-5 py-5 sm:px-7 sm:py-6 lg:flex-row lg:items-start lg:justify-between ${
          darkMode ? 'border-white/[0.08]' : 'border-zinc-200/75'
        }`}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.15em] text-zinc-400">
              <Compass className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
              <span>{eyebrowText}</span>
            </p>
            <span
              data-testid="tool-finder-count-badge"
              className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] tabular-nums ${
                darkMode
                  ? 'border-white/[0.14] bg-white/[0.06] text-zinc-200'
                  : 'border-zinc-200/90 bg-[#F6F4EF] text-[#111318]'
              }`}
            >
              {countBadgeText}
            </span>
          </div>
          <h3
            className={`mt-2 font-serif text-[26px] font-normal leading-[1.15] tracking-[-0.02em] sm:text-[30px] ${
              darkMode ? 'text-white' : 'text-[#111318]'
            }`}
          >
            {renderEditorialHeadline(toolFinder?.headline, hasExactMatch, darkMode)}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:mt-1 lg:justify-end">
          {cleanBaitQuote && (
            <div
              title={`Bypassed: "${cleanBaitQuote}"`}
              className={`inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 font-inter text-[11.5px] leading-snug lg:max-w-[340px] ${
                darkMode
                  ? 'border-amber-400/25 bg-amber-400/[0.08] text-amber-200/90'
                  : 'border-amber-200/90 bg-amber-50/90 text-amber-900/90'
              }`}
            >
              <span className={`shrink-0 font-medium ${darkMode ? 'text-amber-300/80' : 'text-amber-800/80'}`}>
                Bypassed:
              </span>
              <span className="min-w-0 truncate">&ldquo;{cleanBaitQuote}&rdquo;</span>
            </div>
          )}

          {onScanAnother && darkMode && (
            <button
              type="button"
              onClick={onScanAnother}
              className="inline-flex shrink-0 items-center rounded-full border border-white/[0.14] bg-white/[0.05] px-3.5 py-1.5 font-inter text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:bg-white/[0.1] hover:text-white"
            >
              Scan Another Reel
            </button>
          )}
        </div>
      </div>

      {/* Unlocked Tool Ledger */}
      <div className={`divide-y ${darkMode ? 'divide-white/[0.08]' : 'divide-zinc-200/75'}`}>
        {visibleTools.map((tool, idx) => {
          const isExact = tool.matchType === 'exact_match';
          const isCopied = copiedKey === tool.key;

          return (
            <article
              key={tool.key}
              style={{ animationDelay: `${idx * 45}ms` }}
              className={`animate-stagger-in px-5 py-5 transition-colors duration-150 sm:px-7 ${
                darkMode ? 'hover:bg-white/[0.025]' : 'hover:bg-black/[0.012]'
              }`}
            >
              {/* Top line: Tool/Repo name + resource_type + match pill + pricing_note */}
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <h4
                  className={`font-inter text-[16px] font-medium leading-snug tracking-[-0.012em] ${
                    darkMode ? 'text-white' : 'text-[#111318]'
                  }`}
                >
                  {tool.name}
                </h4>

                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-none ${
                    darkMode
                      ? isExact
                        ? 'border-emerald-400/25 bg-emerald-400/[0.1] text-emerald-300'
                        : 'border-white/[0.14] bg-white/[0.06] text-zinc-300'
                      : isExact
                        ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
                        : 'border-indigo-500/20 bg-indigo-500/[0.08] text-indigo-700'
                  }`}
                >
                  {isExact ? (
                    <CheckCircle2
                      className={`h-3 w-3 shrink-0 ${darkMode ? 'text-emerald-400' : 'text-emerald-600'}`}
                      aria-hidden="true"
                    />
                  ) : (
                    <Layers
                      className={`h-3 w-3 shrink-0 ${darkMode ? 'text-zinc-300' : 'text-indigo-600'}`}
                      aria-hidden="true"
                    />
                  )}
                  <span>{isExact ? 'Exact Match' : 'Closest Alternative'}</span>
                </span>

                {tool.resourceType && (
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] ${
                      darkMode
                        ? 'border-white/[0.1] bg-white/[0.04] text-zinc-300'
                        : 'border-zinc-200/85 bg-zinc-50 text-zinc-600'
                    }`}
                  >
                    {tool.resourceType}
                  </span>
                )}

                {tool.pricingNote && (
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
                      darkMode
                        ? 'border-white/[0.1] bg-white/[0.04] text-zinc-400'
                        : 'border-black/[0.07] bg-[#F6F4EF] text-zinc-600'
                    }`}
                  >
                    {tool.pricingNote}
                  </span>
                )}
              </div>

              {/* Middle: Summary & match rationale */}
              {tool.summary && (
                <p
                  className={`mt-2 max-w-3xl font-inter text-[13.5px] leading-[1.6] ${
                    darkMode ? 'text-zinc-300' : 'text-zinc-700'
                  }`}
                >
                  {tool.summary}
                </p>
              )}

              {tool.whyItMatches && (
                <p
                  className={`mt-1.5 max-w-3xl font-inter text-[12.5px] leading-[1.55] ${
                    darkMode ? 'text-zinc-400' : 'text-zinc-500'
                  }`}
                >
                  <span
                    className={`mr-1.5 font-mono text-[10px] uppercase tracking-[0.08em] ${
                      darkMode ? 'text-zinc-500' : 'text-zinc-400'
                    }`}
                  >
                    Why it matches
                  </span>
                  {tool.whyItMatches}
                </p>
              )}

              {/* Action bar */}
              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-2 text-zinc-500">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden="true" />
                  <span
                    title={tool.url}
                    className={`min-w-0 truncate font-mono text-[11.5px] ${
                      darkMode ? 'text-zinc-400' : 'text-zinc-500'
                    }`}
                  >
                    {tool.preview}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyLink(tool.key, tool.url)}
                    className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-[background-color,border-color,transform] duration-150 active:scale-[0.985] sm:min-h-0 sm:py-1.5 ${
                      darkMode
                        ? 'border-white/[0.14] bg-white/[0.06] text-zinc-200 hover:border-white/25 hover:bg-white/[0.1] hover:text-white'
                        : 'border-zinc-200/90 bg-zinc-50/90 text-[#111318] hover:border-zinc-300 hover:bg-zinc-100'
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <Check
                          className={`h-3.5 w-3.5 ${darkMode ? 'text-emerald-400' : 'text-emerald-600'}`}
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy
                          className={`h-3.5 w-3.5 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}
                          aria-hidden="true"
                        />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>

                  <a
                    href={tool.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`group/open inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-xs font-medium shadow-xs transition-[background-color,transform] duration-150 active:scale-[0.985] sm:min-h-0 sm:flex-none sm:py-1.5 ${
                      darkMode
                        ? 'bg-white text-[#07080B] hover:bg-zinc-200'
                        : 'bg-[#111318] text-white hover:bg-zinc-800'
                    }`}
                  >
                    <span>Open Direct Link</span>
                    <ArrowUpRight
                      className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-out group-hover/open:-translate-y-px group-hover/open:translate-x-px motion-reduce:transform-none motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                  </a>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {hasOverflowTools && (
        <div
          className={`flex justify-center border-t px-5 py-4 sm:px-7 ${
            darkMode ? 'border-white/[0.08]' : 'border-zinc-200/75'
          }`}
        >
          <button
            type="button"
            onClick={() => setShowAllTools((prev) => !prev)}
            className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full border px-5 py-2 font-inter text-xs font-medium transition-[background-color,border-color,transform] duration-150 active:scale-[0.985] sm:min-h-0 sm:py-1.5 ${
              darkMode
                ? 'border-white/[0.16] bg-white/[0.06] text-zinc-100 hover:border-white/30 hover:bg-white/[0.12]'
                : 'border-zinc-200/90 bg-[#F6F4EF] text-[#111318] hover:border-zinc-300 hover:bg-zinc-200/60'
            }`}
          >
            <span>
              {showAllTools
                ? 'Show fewer tools'
                : `Show all ${safeTools.length} tools (+${hiddenToolsCount} more)`}
            </span>
          </button>
        </div>
      )}
    </>
  );

  if (darkMode) {
    return (
      <section
        aria-label="AI Tool Finder unlocked links"
        className="overflow-hidden rounded-3xl border border-white/[0.12] bg-white/[0.05] text-zinc-100 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.8)] backdrop-blur-md"
      >
        {body}
      </section>
    );
  }

  return (
    <SpotlightSurface
      as="section"
      aria-label="AI Tool Finder unlocked links"
      className="rounded-3xl"
    >
      {body}
    </SpotlightSurface>
  );
}
