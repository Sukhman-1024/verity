import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  FileDown,
  FolderPlus,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import AuditDashboard from './AuditDashboard';
import PlatformGlyph from './PlatformGlyph';
import { getSafeHttpUrl } from '../utils/safeUrl';
import { downloadBatchReport } from '../services/exportService';
import {
  getSemanticPillClasses,
  resolveDisclosureTone,
  resolveSemanticTone,
} from '../utils/verdictSemantics';

function formatPlatformChip(platform) {
  const key = String(platform || '').toLowerCase();
  if (key === 'youtube') return 'YouTube';
  if (key === 'instagram') return 'Instagram';
  if (key === 'reddit') return 'Reddit';
  if (key === 'x' || key === 'twitter') return 'X';
  return 'Link';
}

function scoreToneClasses(score) {
  if (score >= 75) return 'text-emerald-700 bg-emerald-500/10 border-emerald-500/25';
  if (score >= 45) return 'text-[#9A3412] bg-[#F59E0B]/[0.13] border-amber-500/30';
  return 'text-rose-700 bg-rose-500/[0.11] border-rose-500/25';
}

function safeDisplayUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname + (parsed.search ? parsed.search.slice(0, 20) : '');
    const full = `${host}${path}`;
    return full.length > 62 ? `${full.slice(0, 59)}…` : full;
  } catch {
    const text = String(rawUrl || '');
    return text.length > 62 ? `${text.slice(0, 59)}…` : text;
  }
}

export default function BatchAuditPanel({
  batch,
  onReset,
  onRetryItem,
  onSaveBatchToCampaign = null,
  onSaveToCampaign = null,
  retryingIndices = {},
  isPro = false,
  onOpenUpgradeModal = null,
  onOpenCreatorsIndex = null,
  onModalOpenChange = null,
  userEmail = null,
  onChatAppended = null,
}) {
  const [expandedMap, setExpandedMap] = useState({});
  const [exportingFormat, setExportingFormat] = useState(null);
  const [exportError, setExportError] = useState(null);

  const items = Array.isArray(batch?.items) ? batch.items : [];
  const total = Number(batch?.total ?? items.length);
  const completedItems = useMemo(
    () => items.filter((item) => item?.status === 'completed' && item?.result),
    [items]
  );
  const failedItems = useMemo(
    () => items.filter((item) => item?.status === 'failed'),
    [items]
  );
  const isRunning = batch?.status === 'processing';
  const overallProgress = Math.max(
    0,
    Math.min(100, Number.isFinite(batch?.overall_progress) ? batch.overall_progress : 0)
  );

  const avgReliability = useMemo(() => {
    if (completedItems.length === 0) return null;
    const sum = completedItems.reduce((acc, item) => {
      const score = Number(item.result?.finalVerdict?.score ?? 0);
      return acc + (Number.isFinite(score) ? score : 0);
    }, 0);
    return Math.round(sum / completedItems.length);
  }, [completedItems]);

  const avgPromoShare = useMemo(() => {
    if (completedItems.length === 0) return null;
    const sum = completedItems.reduce((acc, item) => {
      const pct = Number(item.result?.promoShare?.percentage ?? 0);
      return acc + (Number.isFinite(pct) ? pct : 0);
    }, 0);
    return Math.round(sum / completedItems.length);
  }, [completedItems]);

  const allCompletedExpanded =
    completedItems.length > 0 &&
    completedItems.every((item) => Boolean(expandedMap[item.index]));

  const toggleItem = (idx) => {
    setExpandedMap((prev) => ({
      ...prev,
      [idx]: !prev[idx],
    }));
  };

  const handleBatchExport = async (fmt) => {
    if (exportingFormat || completedItems.length === 0) return;
    setExportingFormat(fmt);
    setExportError(null);
    try {
      await downloadBatchReport(completedItems, fmt, 'Batch Forensic Brief');
    } catch (err) {
      setExportError(err?.message || `Unable to export ${fmt.toUpperCase()}.`);
    } finally {
      setExportingFormat(null);
    }
  };

  const handleToggleAll = () => {
    if (completedItems.length === 0) return;
    if (allCompletedExpanded) {
      setExpandedMap({});
      return;
    }
    const next = {};
    completedItems.forEach((item) => {
      next[item.index] = true;
    });
    setExpandedMap(next);
  };

  return (
    <section
      aria-label="Batch forensic brief"
      className="mx-auto w-full max-w-[1160px] space-y-5"
    >
      {/* Top Batch Overview Strip */}
      <div className="overflow-hidden rounded-[26px] border border-black/[0.06] bg-white p-5 shadow-[0_8px_30px_-14px_rgba(17,19,24,0.10)] sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-zinc-500">
              {isRunning ? 'Live Batch Audit' : 'Batch Complete'}
            </p>
            <h2 className="mt-1 font-serif text-[28px] font-normal leading-tight tracking-[-0.02em] text-[#111318] sm:text-[34px]">
              Batch Forensic Brief
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {completedItems.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={Boolean(exportingFormat)}
                  onClick={() => handleBatchExport('pdf')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-medium text-[#111318] shadow-[0_1px_6px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.08)] transition-colors hover:bg-zinc-50 disabled:opacity-50"
                >
                  {exportingFormat === 'pdf' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Export PDF</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingFormat)}
                  onClick={() => handleBatchExport('csv')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-medium text-zinc-700 shadow-[0_1px_6px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.08)] transition-colors hover:bg-zinc-50 hover:text-[#111318] disabled:opacity-50"
                >
                  {exportingFormat === 'csv' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>Export CSV</span>
                </button>
              </>
            )}
            {completedItems.length > 0 && onSaveBatchToCampaign && (
              <button
                type="button"
                onClick={() => onSaveBatchToCampaign(completedItems)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#F2F0EB] px-4 text-xs font-medium text-[#111318] transition-colors hover:bg-[#E8E4DC]"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save Batch to Campaign</span>
              </button>
            )}
            {completedItems.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAll}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#F2F0EB] px-4 text-xs font-medium text-[#111318] transition-colors hover:bg-[#E8E4DC]"
              >
                {allCompletedExpanded ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Collapse All</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Expand All</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onReset}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#111318] px-4 text-xs font-medium text-white transition-colors hover:bg-[#23262F]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Audit</span>
            </button>
          </div>
        </div>

        {/* Aggregate Progress Bar while running */}
        {isRunning && (
          <div className="mt-5 space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-zinc-600">
              <span>Processing {completedItems.length + failedItems.length} of {total} links (max 2 concurrent)</span>
              <span>{overallProgress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F2F0EB]">
              <div
                className="h-full rounded-full bg-[#111318] transition-transform duration-300 ease-out origin-left"
                style={{ transform: `scaleX(${Math.max(0.03, overallProgress / 100)})` }}
              />
            </div>
          </div>
        )}

        {/* 4 Quiet Hairline Summary Readouts */}
        {exportError && (
          <p role="alert" className="mt-3 text-xs text-rose-700">
            {exportError}
          </p>
        )}
        <div className="mt-6 grid grid-cols-2 divide-y divide-black/[0.06] border-t border-black/[0.06] pt-4 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="pb-3 pr-3 sm:pb-0 sm:pr-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
              Audited
            </p>
            <p className="mt-1 font-mono text-xl font-medium tabular-nums text-[#111318]">
              {completedItems.length} <span className="text-zinc-400">/ {total}</span>
            </p>
          </div>

          <div className="pb-3 pl-3 sm:px-5 sm:pb-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
              Avg Reliability
            </p>
            <p className="mt-1 font-mono text-xl font-medium tabular-nums text-[#111318]">
              {avgReliability !== null ? `${avgReliability}/100` : '—'}
            </p>
          </div>

          <div className="pt-3 pr-3 sm:px-5 sm:pt-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
              Avg Promo Share
            </p>
            <p className="mt-1 font-mono text-xl font-medium tabular-nums text-[#111318]">
              {avgPromoShare !== null ? `${avgPromoShare}%` : '—'}
            </p>
          </div>

          <div className="pt-3 pl-3 sm:pl-5 sm:pt-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
              Flagged / Errors
            </p>
            <p
              className={`mt-1 font-mono text-xl font-medium tabular-nums ${
                failedItems.length > 0 ? 'text-rose-600' : 'text-[#111318]'
              }`}
            >
              {failedItems.length}
            </p>
          </div>
        </div>
      </div>

      {/* Ordered Per-Link Batch Cards */}
      <div className="space-y-4">
        {items.map((item, fallbackIdx) => {
          const idx = item.index ?? fallbackIdx;
          const isCompleted = item.status === 'completed' && item.result;
          const isFailed = item.status === 'failed';
          const isItemRetrying = Boolean(retryingIndices[idx]);
          const isExpanded = Boolean(expandedMap[idx]);

          const result = item.result || null;
          const score = Number(result?.finalVerdict?.score ?? 0);
          const promoPct = Number(result?.promoShare?.percentage ?? 0);
          const disclosureLabel = result?.disclosure?.status || 'Unknown';
          const disclosureTone = resolveDisclosureTone(
            disclosureLabel,
            result?.disclosure?.variant
          );
          const trustLabel = result?.finalVerdict?.worthTrusting || '';
          const trustTone = resolveSemanticTone(trustLabel, result?.finalVerdict?.trustVariant);
          const platformKey = String(
            result?.sourceType || result?.source_type || item.platform || ''
          ).toLowerCase();

          return (
            <article
              key={`${idx}-${item.url}`}
              data-testid={`batch-item-${idx}`}
              className="overflow-hidden rounded-[20px] border border-black/[0.06] bg-white shadow-[0_4px_20px_-10px_rgba(17,19,24,0.08)]"
            >
              {/* Card Header / Summary */}
              <div className="p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F2F0EB] font-mono text-[10.5px] font-medium tabular-nums text-zinc-700">
                      {idx + 1}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#F6F4EF] px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-zinc-700">
                      <PlatformGlyph id={platformKey} className="h-3.5 w-3.5" />
                      <span>{formatPlatformChip(platformKey)}</span>
                    </span>
                    {getSafeHttpUrl(item.url) ? (
                      <a
                        href={getSafeHttpUrl(item.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate font-mono text-[11px] text-zinc-500 transition-colors hover:text-[#111318] hover:underline"
                      >
                        {safeDisplayUrl(item.url)}
                      </a>
                    ) : (
                      <span className="truncate font-mono text-[11px] text-zinc-500">
                        {safeDisplayUrl(item.url)}
                      </span>
                    )}
                  </div>

                  {/* Right Status / Score Badges */}
                  {isCompleted ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums ${scoreToneClasses(score)}`}
                      >
                        {score}/100
                      </span>
                      <span className="inline-flex items-center rounded-full border border-black/[0.08] bg-[#F6F4EF] px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-zinc-700">
                        Promo {promoPct}%
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getSemanticPillClasses(disclosureTone)}`}
                      >
                        {disclosureLabel}
                      </span>
                    </div>
                  ) : isFailed ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/25 bg-rose-500/[0.09] px-2.5 py-0.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-rose-700">
                      <AlertCircle className="h-3 w-3" aria-hidden="true" />
                      <span>Failed</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F2F0EB] px-2.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-zinc-700">
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      <span>{Math.max(0, Math.min(100, Number(item.progress || 0)))}%</span>
                    </span>
                  )}
                </div>

                {/* Processing Body */}
                {!isCompleted && !isFailed && (
                  <div className="mt-4 space-y-2">
                    <p className="text-xs text-zinc-600">{item.step_label || 'Queued'}</p>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-[#F2F0EB]">
                      <div
                        className="h-full origin-left rounded-full bg-[#111318] transition-transform duration-300 ease-out"
                        style={{
                          transform: `scaleX(${Math.max(
                            0.04,
                            Math.min(100, Number(item.progress || 0)) / 100
                          )})`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Failed Body (Isolated) */}
                {isFailed && (
                  <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-rose-200/80 bg-rose-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs leading-relaxed text-rose-800">
                      {item.error || 'Unable to audit this link.'}
                    </p>
                    {onRetryItem && (
                      <button
                        type="button"
                        disabled={isItemRetrying}
                        onClick={() => onRetryItem(idx, item.url)}
                        className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-medium text-rose-700 shadow-sm ring-1 ring-rose-200 transition-colors hover:bg-rose-50 disabled:opacity-50"
                      >
                        {isItemRetrying ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{isItemRetrying ? 'Retrying…' : 'Retry'}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Completed Summary Body (Visible Immediately) */}
                {isCompleted && (
                  <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {result.creatorHandle && (
                          <span className="font-mono font-medium text-zinc-700">
                            {result.creatorHandle}
                          </span>
                        )}
                        {trustLabel && (
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${getSemanticPillClasses(trustTone)}`}
                          >
                            {trustLabel}
                          </span>
                        )}
                      </div>
                      <h3 className="font-serif text-[20px] font-normal leading-snug tracking-[-0.015em] text-[#111318]">
                        {result.videoTitle || 'Untitled Content'}
                      </h3>
                      {result.finalVerdict?.takeaway && (
                        <p className="max-w-3xl text-xs leading-relaxed text-[#5F6368] sm:text-[13px]">
                          {result.finalVerdict.takeaway}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleItem(idx)}
                      aria-expanded={isExpanded}
                      className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#F2F0EB] px-4 text-xs font-medium text-[#111318] transition-colors hover:bg-[#E7E3DB]"
                    >
                      <span>{isExpanded ? 'Hide Dossier' : 'Inspect Full Dossier'}</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Inline Expanded Full Existing AuditDashboard */}
              {isCompleted && isExpanded && (
                <div className="border-t border-black/[0.06] bg-[#FAF8F4] p-4 sm:p-6">
                  <AuditDashboard
                    audit={{
                      ...result,
                      source_url: result.source_url || result.sourceUrl || item.url,
                    }}
                    onReset={() => toggleItem(idx)}
                    isPro={isPro}
                    onOpenUpgradeModal={onOpenUpgradeModal}
                    onOpenCreatorsIndex={onOpenCreatorsIndex}
                    onModalOpenChange={onModalOpenChange}
                    onSaveToCampaign={onSaveToCampaign}
                    userEmail={userEmail}
                    historyId={result.history_id || null}
                    initialChatHistory={[]}
                    onChatAppended={onChatAppended}
                  />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
