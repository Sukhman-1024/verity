import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Loader2,
  MessageSquare,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import PlatformGlyph from './PlatformGlyph';

const PLATFORM_TABS = [
  { id: 'all', label: 'All' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'x', label: 'X' },
];

function normalizePlatformKey(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('youtube') || s === 'yt') return 'youtube';
  if (s.includes('instagram') || s.includes('reel') || s === 'ig') return 'instagram';
  if (s.includes('reddit')) return 'reddit';
  if (s === 'x' || s.includes('twitter')) return 'x';
  return 'upload';
}

function getScoreBadgeClasses(score) {
  if (score >= 75) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  }
  if (score >= 45) {
    return 'border-amber-200 bg-amber-50 text-amber-700';
  }
  return 'border-rose-200 bg-rose-50 text-rose-700';
}

function formatHistoryTimestamp(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isToday) return `Today · ${timeStr}`;
  if (isYesterday) return `Yesterday · ${timeStr}`;
  const dayStr = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${dayStr} · ${timeStr}`;
}

function truncateSourceUrl(url) {
  const clean = String(url || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const combined = `${host}${path}`;
    return combined.length > 44 ? `${combined.slice(0, 44)}…` : combined;
  } catch {
    return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean;
  }
}

export default function AuditHistoryModal({
  isOpen,
  onClose,
  userEmail = null,
  needsReauth = false,
  historyItems = [],
  isLoading = false,
  error = null,
  onRequestSignIn = null,
  onSelectItem = null,
  onDeleteItem = null,
}) {
  const [platform, setPlatform] = useState('all');
  const [search, setSearch] = useState('');
  const [openingId, setOpeningId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [actionError, setActionError] = useState(null);

  const hasAccount = Boolean(String(userEmail || '').trim());

  useEffect(() => {
    if (!isOpen) return undefined;
    setActionError(null);
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return historyItems.filter((item) => {
      const pKey = normalizePlatformKey(item.platform);
      if (platform !== 'all' && pKey !== platform) return false;
      if (!q) return true;
      return (
        String(item.creator || '').toLowerCase().includes(q) ||
        String(item.title || '').toLowerCase().includes(q) ||
        String(item.source_url || '').toLowerCase().includes(q) ||
        String(item.platform || '').toLowerCase().includes(q)
      );
    });
  }, [historyItems, platform, search]);

  if (!isOpen) return null;

  const handleRowClick = async (item) => {
    if (!onSelectItem || openingId) return;
    setActionError(null);
    setOpeningId(item.id);
    try {
      await onSelectItem(item.id);
    } catch (err) {
      setActionError(err?.message || 'Unable to restore this audit.');
    } finally {
      setOpeningId(null);
    }
  };

  const handleDeleteClick = async (event, item) => {
    event.stopPropagation();
    if (!onDeleteItem || deletingId) return;
    setActionError(null);
    setDeletingId(item.id);
    try {
      await onDeleteItem(item.id);
    } catch (err) {
      setActionError(err?.message || 'Unable to delete this history entry.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Audit history"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        data-lenis-prevent
        className={`relative flex w-full flex-col overflow-hidden rounded-[26px] border border-black/[0.09] bg-[#F6F4EF] shadow-[0_28px_80px_-24px_rgba(17,19,24,0.35)] ${
          hasAccount ? 'max-h-[84vh] max-w-3xl' : 'max-w-lg'
        }`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/40 to-transparent"
        />

        {!hasAccount ? (
          /* State A: Signed-Out Editorial Sign-In Prompt */
          <div className="relative p-7 sm:p-10">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close audit history"
              className="absolute right-5 top-5 inline-flex h-9 w-9 items-center justify-center rounded-full border border-black/[0.08] bg-white/80 text-zinc-500 transition-colors hover:border-black/20 hover:text-[#111318]"
            >
              <X className="h-4 w-4" />
            </button>

            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-zinc-500">
              AUDIT ARCHIVE
            </p>

            <h2 className="mt-3 font-serif text-[30px] font-normal leading-[1.12] tracking-[-0.02em] text-[#111318] sm:text-[34px]">
              Sign in to access your <em className="italic">audit history.</em>
            </h2>

            <p className="mt-3.5 max-w-md font-inter text-[14px] leading-[1.6] text-zinc-600">
              Keep a permanent record of every link you audit, its full forensic breakdown, and your follow-up cross-question chats across sessions.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onRequestSignIn?.()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#111318] px-5 py-2.5 text-xs font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985]"
              >
                <span>Sign in to continue</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="inline-flex min-h-[42px] items-center rounded-full border border-black/[0.09] bg-white/75 px-4 py-2 text-xs font-medium text-zinc-600 transition-colors hover:text-[#111318]"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          /* State B: Signed-In Audit History Archive */
          <>
            <div className="flex items-start justify-between gap-4 border-b border-black/[0.07] px-6 pb-4 pt-6">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="font-serif text-[26px] font-normal leading-none tracking-[-0.02em] text-[#111318] sm:text-[28px]">
                    Your Audit History
                  </h2>
                  {!needsReauth && (
                    <span className="rounded-full border border-black/[0.08] bg-white/80 px-2.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-zinc-600">
                      {historyItems.length} saved
                    </span>
                  )}
                </div>
                <p className="mt-1.5 font-mono text-[11px] text-zinc-500">
                  {userEmail}
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close audit history"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/[0.08] bg-white/80 text-zinc-500 transition-colors hover:border-black/20 hover:text-[#111318]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {needsReauth ? (
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
                <p className="text-[13px] text-zinc-700">
                  Your session needs a quick refresh to unlock encrypted history.
                </p>
                <button
                  type="button"
                  onClick={() => onRequestSignIn?.()}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full bg-[#111318] px-4 py-2 text-xs font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985]"
                >
                  <span>Sign in again</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
            <>
            {/* Compact Search & Platform Filter Toolbar */}
            <div className="flex flex-col gap-3 border-b border-black/[0.07] px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  name="history_search"
                  autoComplete="off"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by creator, title, or link..."
                  aria-label="Search audit history"
                  className="w-full rounded-full border border-black/[0.09] bg-white/85 py-1.5 pl-8 pr-7 text-xs text-[#111318] placeholder-zinc-400 transition-colors focus:border-zinc-400 focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 hover:text-[#111318]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {PLATFORM_TABS.map((tab) => {
                  const active = platform === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPlatform(tab.id)}
                      className={`rounded-full px-3 py-1 text-[11.5px] font-medium transition-colors ${
                        active
                          ? 'bg-[#111318] text-white'
                          : 'text-zinc-600 hover:bg-black/[0.05] hover:text-[#111318]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {(error || actionError) && (
              <div
                role="alert"
                className="mx-6 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700"
              >
                {actionError || error}
              </div>
            )}

            {/* Ledger Rows */}
            <div
              data-lenis-prevent
              className="custom-scrollbar flex-1 overflow-y-auto px-6 py-4"
            >
              {isLoading ? (
                <div className="flex items-center justify-center gap-2.5 py-16 text-xs text-zinc-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Loading your audit archive...</span>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
                  <Clock className="h-5 w-5 text-zinc-400" />
                  <p className="mt-3 font-serif text-[20px] font-normal text-[#111318]">
                    {historyItems.length === 0
                      ? 'No audits saved yet.'
                      : 'No matching audits found.'}
                  </p>
                  <p className="mt-1 max-w-sm text-xs leading-relaxed text-zinc-500">
                    {historyItems.length === 0
                      ? 'Paste any YouTube, Instagram, Reddit, or X link below — every audit and follow-up conversation saves here automatically.'
                      : 'Try clearing your search query or switching platform filters.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.08] bg-white/80">
                  {filteredItems.map((item) => {
                    const pKey = normalizePlatformKey(item.platform);
                    const score = Number(item.reliability_score ?? 0);
                    const promoPct = Math.round(Number(item.promotional_percentage ?? 0));
                    const chatCount = Number(item.chat_count ?? 0);
                    const isOpening = openingId === item.id;
                    const isDeleting = deletingId === item.id;

                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleRowClick(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleRowClick(item);
                          }
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-black/[0.025] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#111318]/25 sm:px-5"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-black/[0.08] bg-[#F6F4EF] text-zinc-700">
                            {pKey === 'upload' ? (
                              <Clock className="h-3.5 w-3.5" />
                            ) : (
                              <PlatformGlyph
                                id={pKey === 'x' ? 'twitter' : pKey}
                                className="h-3.5 w-3.5"
                              />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="truncate text-[13px] font-medium text-[#111318]">
                                {item.creator || 'Creator'}
                              </span>
                              <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                                {item.platform}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-[12.5px] text-zinc-600">
                              {item.title || 'Untitled Post'}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10.5px] text-zinc-400">
                              <span>{formatHistoryTimestamp(item.updated_at || item.created_at)}</span>
                              {item.source_url && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="max-w-[240px] truncate">
                                    {truncateSourceUrl(item.source_url)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
                          <div className="hidden flex-col items-end gap-1 sm:flex">
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${getScoreBadgeClasses(
                                score
                              )}`}
                            >
                              {score}/100
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                                {promoPct}% promo
                              </span>
                              {chatCount > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-[#F6F4EF] px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-zinc-600">
                                  <MessageSquare className="h-2.5 w-2.5" aria-hidden="true" />
                                  <span>
                                    {chatCount} {chatCount === 1 ? 'chat' : 'chats'}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Compact score badge on mobile */}
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums sm:hidden ${getScoreBadgeClasses(
                              score
                            )}`}
                          >
                            {score}/100
                          </span>

                          {isOpening ? (
                            <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                          ) : (
                            <button
                              type="button"
                              aria-label={`Delete audit for ${item.creator || 'entry'}`}
                              disabled={isDeleting}
                              onClick={(e) => handleDeleteClick(e, item)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 opacity-70 transition-[background-color,color,opacity] duration-150 hover:bg-rose-500/10 hover:text-rose-600 group-hover:opacity-100 disabled:opacity-40 sm:opacity-0"
                            >
                              {isDeleting ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
