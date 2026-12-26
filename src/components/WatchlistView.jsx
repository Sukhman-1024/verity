import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  Layers,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  addToWatchlist,
  removeFromWatchlist,
  updateWatchlistEntry,
} from '../services/watchlistService';
import PlatformGlyph from './PlatformGlyph';

const PLATFORM_OPTIONS = [
  { value: '', label: 'Any platform' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'x', label: 'X / Twitter' },
  { value: 'reddit', label: 'Reddit' },
];

function formatShortDate(iso) {
  if (!iso) return 'Not audited yet';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Recently';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return 'Recently';
  }
}

export default function WatchlistView({
  entries = [],
  loading = false,
  error = null,
  onReload = null,
  onEntriesChange = null,
  onBack = null,
  onInspectEvidence = null,
  onAuditLatestUrl = null,
  onBatchAuditUrls = null,
}) {
  const [handleInput, setHandleInput] = useState('');
  const [platformInput, setPlatformInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const [editingId, setEditingId] = useState(null);
  const [editingNotes, setEditingNotes] = useState('');
  const [editingPlatform, setEditingPlatform] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [removingId, setRemovingId] = useState(null);

  const watchedUrls = useMemo(() => {
    const seen = new Set();
    const urls = [];
    for (const entry of entries) {
      const url = String(entry?.latest_source_url || '').trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const key = url.replace(/\/+$/, '').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      urls.push(url);
    }
    return urls;
  }, [entries]);

  const handleAdd = async (e) => {
    e.preventDefault();
    const trimmed = handleInput.trim();
    if (!trimmed) {
      setFormError('Enter a creator handle (e.g., @aevytv).');
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const saved = await addToWatchlist({
        handle: trimmed,
        platform: platformInput,
        notes: notesInput.trim(),
      });
      setHandleInput('');
      setPlatformInput('');
      setNotesInput('');
      onEntriesChange?.((prev) => {
        const filtered = prev.filter((item) => item.id !== saved.id && item.handle !== saved.handle);
        return [saved, ...filtered];
      });
    } catch (err) {
      setFormError(err?.message || 'Unable to add creator to watchlist.');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (entry) => {
    setEditingId(entry.id);
    setEditingNotes(entry.notes || '');
    setEditingPlatform(entry.platform || '');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingNotes('');
    setEditingPlatform('');
  };

  const handleSaveEdit = async (entryId) => {
    setSavingEdit(true);
    setFormError(null);
    try {
      const updated = await updateWatchlistEntry(entryId, {
        platform: editingPlatform,
        notes: editingNotes.trim(),
      });
      onEntriesChange?.((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      cancelEdit();
    } catch (err) {
      setFormError(err?.message || 'Unable to update watchlist note.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRemove = async (entryId) => {
    setRemovingId(entryId);
    setFormError(null);
    try {
      await removeFromWatchlist(entryId);
      onEntriesChange?.((prev) => prev.filter((item) => item.id !== entryId));
    } catch (err) {
      setFormError(err?.message || 'Unable to remove creator.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <section
      aria-label="Creator Watchlists"
      className="mx-auto w-full max-w-[1040px] px-4 pb-20 pt-24 sm:px-6 md:pt-28"
    >
      {/* Top Bar */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => onBack?.()}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-medium text-[#111318] shadow-[0_2px_10px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.06)] transition-all duration-150 hover:bg-zinc-50 active:scale-[0.985]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Verity</span>
        </button>

        {watchedUrls.length > 0 && onBatchAuditUrls && (
          <button
            type="button"
            onClick={() => onBatchAuditUrls(watchedUrls)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#111318] px-4 text-[12.5px] font-medium text-white shadow-[0_2px_12px_rgba(17,19,24,0.14)] transition-all duration-150 hover:bg-zinc-800 active:scale-[0.985]"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Batch Audit Watched URLs ({watchedUrls.length})</span>
          </button>
        )}
      </div>

      {/* Heading */}
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-zinc-500">
            Ongoing Monitoring
          </p>
          <h1 className="mt-1.5 font-serif text-[36px] font-normal leading-[1.08] tracking-[-0.025em] text-[#111318] sm:text-[42px]">
            Creator Watchlists
          </h1>
          <p className="mt-2 max-w-[540px] text-[14.5px] leading-relaxed text-zinc-600">
            Track selected creators over time using Verity&apos;s public audit evidence ledger. Launch a fresh batch audit on demand whenever you need an updated check.
          </p>
        </div>
        <div className="rounded-full bg-black/[0.04] px-3.5 py-1.5 font-mono text-[11px] font-medium tabular-nums text-zinc-700">
          {entries.length} {entries.length === 1 ? 'creator' : 'creators'} watched
        </div>
      </div>

      {/* Inline Add Creator Bar */}
      <form
        onSubmit={handleAdd}
        className="mb-8 rounded-[24px] bg-white p-3 shadow-[0_4px_24px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.06)] sm:p-4"
      >
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[1.1fr_0.75fr_1.4fr_auto]">
          <input
            type="text"
            value={handleInput}
            onChange={(e) => {
              setHandleInput(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="@handle (e.g., @aevytv)"
            aria-label="Creator handle"
            maxLength={81}
            className="h-11 w-full rounded-full bg-[#F6F4EF] px-4 text-[13.5px] text-[#111318] placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-black/10"
          />
          <select
            value={platformInput}
            onChange={(e) => setPlatformInput(e.target.value)}
            aria-label="Creator platform"
            className="h-11 w-full rounded-full bg-[#F6F4EF] px-4 text-[13px] text-[#111318] focus:outline-none focus:ring-2 focus:ring-black/10"
          >
            {PLATFORM_OPTIONS.map((opt) => (
              <option key={opt.value || 'any'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={notesInput}
            onChange={(e) => setNotesInput(e.target.value)}
            placeholder="Optional note (e.g., Q4 fintech review)"
            aria-label="Watchlist note"
            maxLength={300}
            className="h-11 w-full rounded-full bg-[#F6F4EF] px-4 text-[13.5px] text-[#111318] placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-black/10"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#111318] px-5 text-[13px] font-medium text-white transition-all duration-150 hover:bg-zinc-800 active:scale-[0.985] disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Add Creator</span>
          </button>
        </div>

        {(formError || error) && (
          <p role="alert" className="mt-2.5 px-2 text-[12.5px] font-medium text-rose-600">
            {formError || error}
          </p>
        )}
      </form>

      {/* States */}
      {loading && entries.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-[24px] bg-white px-6 py-16 text-[13.5px] text-zinc-600 shadow-[0_2px_12px_rgba(17,19,24,0.04),0_0_0_1px_rgba(17,19,24,0.05)]">
          <Loader2 className="h-4 w-4 animate-spin text-zinc-500" aria-hidden="true" />
          <span>Loading your watchlist…</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-[24px] bg-white px-6 py-16 text-center shadow-[0_2px_12px_rgba(17,19,24,0.04),0_0_0_1px_rgba(17,19,24,0.05)]">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F6F4EF] text-zinc-600">
            <Bookmark className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="font-serif text-[22px] font-normal text-[#111318]">
            No creators watched yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-[400px] text-[13.5px] text-zinc-600">
            Add a handle above or click <span className="font-medium text-[#111318]">Watch Creator</span> on any audit report or creator profile to start tracking public evidence over time.
          </p>
          {onReload && error && (
            <button
              type="button"
              onClick={onReload}
              className="mt-4 inline-flex h-9 items-center rounded-full bg-black/[0.05] px-4 text-[12.5px] font-medium text-[#111318] hover:bg-black/[0.09]"
            >
              Retry
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => {
            const isEditing = editingId === entry.id;
            const hasScore = entry.avg_reliability !== null && entry.avg_reliability !== undefined;
            const hasPromo = entry.avg_promo_share !== null && entry.avg_promo_share !== undefined;
            const relTone = !hasScore
              ? 'text-zinc-500'
              : entry.avg_reliability >= 75
                ? 'text-emerald-700'
                : entry.avg_reliability >= 45
                  ? 'text-[#B45309]'
                  : 'text-rose-600';

            return (
              <article
                key={entry.id}
                className="rounded-[22px] bg-white p-4 shadow-[0_2px_14px_rgba(17,19,24,0.05),0_0_0_1px_rgba(17,19,24,0.06)] transition-shadow duration-150 hover:shadow-[0_4px_20px_rgba(17,19,24,0.07),0_0_0_1px_rgba(17,19,24,0.07)] sm:p-5"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  {/* Left: Identity + Metrics + Notes */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {entry.platform && (
                        <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[#F6F4EF] px-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-700">
                          <PlatformGlyph id={entry.platform} className="h-3 w-3" />
                          <span>{entry.platform}</span>
                        </span>
                      )}
                      <h2 className="truncate font-serif text-[22px] font-normal tracking-[-0.015em] text-[#111318]">
                        {entry.display_handle}
                      </h2>
                      {entry.latest_verdict && (
                        <span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600">
                          {entry.latest_verdict}
                        </span>
                      )}
                      {entry.open_disputes_count > 0 && (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-amber-800">
                          {entry.open_disputes_count} open dispute{entry.open_disputes_count === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>

                    {/* Geist Mono Aggregated Metrics */}
                    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[11.5px] tabular-nums text-zinc-600">
                      <span>
                        <strong className="font-semibold text-[#111318]">{entry.audits_count || 0}</strong>{' '}
                        {entry.audits_count === 1 ? 'audit' : 'audits'}
                      </span>
                      <span className={relTone}>
                        Avg {hasScore ? `${Math.round(entry.avg_reliability)}/100` : '—'}
                      </span>
                      <span>
                        {hasPromo ? `${Math.round(entry.avg_promo_share)}% promo` : 'Promo —'}
                      </span>
                      <span className="text-zinc-500">
                        Last: {formatShortDate(entry.last_audited_at)}
                      </span>
                    </div>

                    {/* Note / Edit Form */}
                    {isEditing ? (
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          value={editingNotes}
                          onChange={(e) => setEditingNotes(e.target.value)}
                          placeholder="Add a monitoring note…"
                          aria-label="Edit watchlist note"
                          maxLength={300}
                          className="h-9 flex-1 rounded-full bg-[#F6F4EF] px-3.5 text-[12.5px] text-[#111318] focus:outline-none focus:ring-2 focus:ring-black/10"
                        />
                        <select
                          value={editingPlatform}
                          onChange={(e) => setEditingPlatform(e.target.value)}
                          aria-label="Edit platform"
                          className="h-9 rounded-full bg-[#F6F4EF] px-3 text-[12px] text-[#111318] focus:outline-none focus:ring-2 focus:ring-black/10"
                        >
                          {PLATFORM_OPTIONS.map((opt) => (
                            <option key={opt.value || 'any'} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => handleSaveEdit(entry.id)}
                            className="inline-flex h-9 items-center gap-1 rounded-full bg-[#111318] px-3.5 text-[12px] font-medium text-white hover:bg-zinc-800 disabled:opacity-60"
                          >
                            {savingEdit ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                            <span>Save</span>
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            aria-label="Cancel note edit"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/[0.04] text-zinc-600 hover:bg-black/[0.08]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2.5 flex items-center gap-2 text-[13px] text-zinc-600">
                        <p className="truncate">
                          {entry.notes ? entry.notes : <span className="italic text-zinc-400">No note added</span>}
                        </p>
                        <button
                          type="button"
                          onClick={() => startEdit(entry)}
                          aria-label={`Edit note for ${entry.display_handle}`}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-zinc-500 transition-colors hover:bg-black/[0.05] hover:text-[#111318]"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          <span>Edit note</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
                    {onInspectEvidence && (
                      <button
                        type="button"
                        onClick={() => onInspectEvidence(entry.display_handle)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#F6F4EF] px-3.5 text-[12px] font-medium text-[#111318] transition-colors hover:bg-black/[0.07]"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 text-zinc-600" aria-hidden="true" />
                        <span>Inspect Evidence</span>
                      </button>
                    )}
                    {entry.latest_source_url && onAuditLatestUrl && (
                      <button
                        type="button"
                        onClick={() => onAuditLatestUrl(entry.latest_source_url)}
                        className="inline-flex h-9 items-center gap-1 rounded-full bg-[#111318] px-3.5 text-[12px] font-medium text-white transition-colors hover:bg-zinc-800"
                      >
                        <span>Audit Latest URL</span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={removingId === entry.id}
                      onClick={() => handleRemove(entry.id)}
                      aria-label={`Remove ${entry.display_handle} from watchlist`}
                      className="inline-flex h-9 items-center gap-1 rounded-full bg-black/[0.04] px-3 text-[12px] font-medium text-zinc-600 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      {removingId === entry.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
