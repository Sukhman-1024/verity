import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, FileDown, Loader2, Search, Trash2, X } from 'lucide-react';
import {
  clearUserHistory,
  deleteAuditHistoryItem,
  fetchAuditHistory,
} from '../services/auditService';
import { downloadHistoryCsv } from '../services/exportService';
import PlatformGlyph from './PlatformGlyph';

const PLATFORM_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'x', label: 'X' },
  { id: 'upload', label: 'Upload' },
];

function scoreToneClasses(score) {
  if (score >= 75) return 'text-emerald-700 bg-emerald-500/10 border-emerald-500/25';
  if (score >= 45) return 'text-[#9A3412] bg-[#F59E0B]/[0.13] border-amber-500/30';
  return 'text-rose-700 bg-rose-500/[0.11] border-rose-500/25';
}

function formatSavedDate(isoString) {
  if (!isoString) return '';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function platformKey(raw) {
  const text = String(raw || '').toLowerCase();
  if (text.includes('insta')) return 'instagram';
  if (text.includes('youtube')) return 'youtube';
  if (text.includes('reddit')) return 'reddit';
  if (text.includes('twitter') || text === 'x') return 'x';
  return 'upload';
}

export default function SavedHistoryView({
  onBack,
  onSelectHistoryId,
  onHistoryChanged = null,
}) {
  const [items, setItems] = useState([]);
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [exportingCsv, setExportingCsv] = useState(false);

  const handleExportCsv = async () => {
    if (exportingCsv || items.length === 0) return;
    setExportingCsv(true);
    setError(null);
    try {
      await downloadHistoryCsv();
    } catch (err) {
      setError(err?.message || 'Unable to export history CSV.');
    } finally {
      setExportingCsv(false);
    }
  };

  const loadHistory = useCallback(async (searchText, plat) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAuditHistory({
        limit: 200,
        q: searchText,
        platform: plat,
      });
      setItems(list);
    } catch (err) {
      setError(err?.message || 'Unable to load saved history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadHistory(query, platform);
    }, query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [query, platform, loadHistory]);

  const handleDeleteRow = async (id) => {
    setDeletingId(id);
    setError(null);
    try {
      await deleteAuditHistoryItem(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
      onHistoryChanged?.();
    } catch (err) {
      setError(err?.message || 'Unable to delete entry.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAll = async () => {
    setClearing(true);
    setError(null);
    try {
      await clearUserHistory();
      setItems([]);
      setConfirmClear(false);
      onHistoryChanged?.();
    } catch (err) {
      setError(err?.message || 'Unable to clear history.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <section
      aria-label="Saved Evidence and History"
      className="mx-auto w-full max-w-[1160px] px-6 py-8 pb-20"
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-medium text-[#111318] shadow-[0_2px_10px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.05)] transition-colors hover:bg-zinc-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Verity</span>
        </button>

        {items.length > 0 && !confirmClear && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingCsv}
              onClick={handleExportCsv}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-medium text-[#111318] shadow-[0_2px_10px_rgba(17,19,24,0.05),0_0_0_1px_rgba(17,19,24,0.08)] transition-colors hover:bg-zinc-50 disabled:opacity-50"
            >
              {exportingCsv ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-medium text-rose-700 shadow-[0_2px_10px_rgba(17,19,24,0.05),0_0_0_1px_rgba(225,29,72,0.18)] transition-colors hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear History</span>
            </button>
          </div>
        )}

        {confirmClear && (
          <div className="inline-flex items-center gap-2 rounded-full bg-rose-50 px-3 py-1.5 text-xs text-rose-800 ring-1 ring-rose-200">
            <span>Clear all saved history?</span>
            <button
              type="button"
              disabled={clearing}
              onClick={handleClearAll}
              className="rounded-full bg-rose-600 px-3 py-1 font-medium text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {clearing ? 'Clearing…' : 'Confirm'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="rounded-full px-2 py-1 text-rose-700 hover:bg-rose-100"
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      <div className="space-y-5">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-zinc-500">
            Personal Archive
          </p>
          <h1 className="mt-1 font-serif text-[32px] font-normal tracking-[-0.02em] text-[#111318] sm:text-[38px]">
            Saved Evidence &amp; History
          </h1>
        </div>

        {/* Search + Platform Filter Capsule */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex h-11 shrink-0 items-center gap-2.5 rounded-full bg-white px-4 shadow-[0_4px_20px_-8px_rgba(17,19,24,0.08),0_0_0_1px_rgba(17,19,24,0.06)] sm:flex-1">
            <Search className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by creator, title, or link..."
              aria-label="Search saved history"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#111318] placeholder-zinc-400 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-[#111318]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filter by platform"
            className="inline-flex flex-wrap items-center gap-1 rounded-2xl bg-[#EFECE5] p-1 sm:rounded-full"
          >
            {PLATFORM_FILTERS.map((pf) => (
              <button
                key={pf.id}
                type="button"
                role="tab"
                aria-selected={platform === pf.id}
                onClick={() => setPlatform(pf.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  platform === pf.id
                    ? 'bg-white text-[#111318] shadow-[0_1px_3px_rgba(17,19,24,0.08)]'
                    : 'text-zinc-600 hover:text-[#111318]'
                }`}
              >
                {pf.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 font-mono text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading saved history...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-[24px] border border-black/[0.06] bg-white px-6 py-14 text-center">
            <p className="font-serif text-xl text-[#111318]">
              {query || platform !== 'all' ? 'No matching audits found' : 'No saved audits yet'}
            </p>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#5F6368]">
              {query || platform !== 'all'
                ? 'Try clearing your search or choosing a different platform filter.'
                : 'Audits you run while signed in are automatically saved here so you can reopen evidence instantly without re-running AI.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => {
              const score = Math.round(Number(item.reliability_score ?? 0));
              const promo = Math.round(Number(item.promo_percentage ?? 0));
              const pKey = platformKey(item.platform);
              const savedLabel = formatSavedDate(item.updated_at || item.created_at);
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-[20px] border border-black/[0.06] bg-white p-5 shadow-[0_4px_18px_-10px_rgba(17,19,24,0.08)] sm:flex-row sm:items-center sm:justify-between"
                >
                  <button
                    type="button"
                    onClick={() => onSelectHistoryId?.(item.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6F4EF] px-2.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-zinc-700">
                        <PlatformGlyph id={pKey} className="h-3.5 w-3.5" />
                        <span>{item.platform || 'Audit'}</span>
                      </span>
                      <span className="font-mono text-xs font-medium text-zinc-700">
                        {item.creator || 'Creator'}
                      </span>
                      {savedLabel && (
                        <span className="font-mono text-[10.5px] text-zinc-400">
                          {savedLabel}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 truncate font-serif text-[19px] font-normal text-[#111318] hover:underline">
                      {item.title || 'Untitled Audit'}
                    </p>
                  </button>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums ${scoreToneClasses(score)}`}
                    >
                      {score}/100
                    </span>
                    <span className="inline-flex items-center rounded-full border border-black/[0.08] bg-[#F6F4EF] px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-zinc-700">
                      Promo {promo}%
                    </span>
                    {item.verdict_label && (
                      <span className="inline-flex items-center rounded-full border border-black/[0.08] bg-white px-2.5 py-0.5 text-[11px] font-medium text-zinc-700">
                        {item.verdict_label}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => handleDeleteRow(item.id)}
                      aria-label={`Delete ${item.title || 'audit'} from history`}
                      className="rounded-full p-2 text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
