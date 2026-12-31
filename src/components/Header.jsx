import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bookmark, Compass, FolderKanban, History, LogOut, Trash2, User } from 'lucide-react';
import { smoothScrollTo } from '../utils/smoothScroll';

export function AccountControls({
  userSession = null,
  onSignOut = null,
  authUser = null,
  onOpenSignUp = null,
  onLogout = null,
  onOpenUpgrade = null,
  onOpenCampaigns = null,
  onOpenWatchlist = null,
  onOpenSavedHistory = null,
  darkMode = false,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const profileMenuRef = useRef(null);

  const isPro = Boolean(userSession?.isPro);
  const isSignedIn = isPro || Boolean(authUser);
  const displayName = isPro
    ? String(userSession?.name || '').trim()
    : String(authUser?.name || '').trim();
  const displayEmail = isPro
    ? String(userSession?.email || '').trim()
    : String(authUser?.email || '').trim();

  useEffect(() => {
    if (!isSignedIn) {
      setMenuOpen(false);
    }
  }, [isSignedIn]);

  useEffect(() => {
    if (!menuOpen) return undefined;

    const handleMouseDown = (event) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <div className="flex items-center gap-1.5 sm:gap-2.5">
      {isSignedIn && (
        <div ref={profileMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={isPro ? 'Pro account menu' : 'Free account menu'}
            className={`flex h-9 items-center gap-2.5 rounded-full px-3.5 transition-all duration-150 active:scale-[0.985] ${
              darkMode
                ? 'border border-white/[0.07] bg-[#1B1C20]/90 backdrop-blur-md hover:bg-[#22242A]'
                : 'border-0 bg-white/95 shadow-[0_2px_12px_rgba(17,19,24,0.08),0_0_0_1px_rgba(17,19,24,0.05)] backdrop-blur-md hover:shadow-[0_4px_16px_rgba(17,19,24,0.12),0_0_0_1px_rgba(17,19,24,0.08)]'
            }`}
          >
            <span
              className={`font-mono text-[11px] font-medium uppercase tracking-[0.06em] ${
                isPro
                  ? darkMode
                    ? 'text-[#E5B85B]'
                    : 'text-[#B47B14]'
                  : darkMode
                    ? 'text-zinc-400'
                    : 'text-zinc-500'
              }`}
            >
              {isPro ? 'PRO' : 'FREE'}
            </span>
            <span
              className={`h-3.5 w-[1px] ${darkMode ? 'bg-white/[0.12]' : 'bg-black/[0.10]'}`}
              aria-hidden="true"
            />
            <User
              className={`h-[14px] w-[14px] ${
                darkMode
                  ? 'text-zinc-300'
                  : isPro
                    ? 'text-[#111318]'
                    : 'text-zinc-600'
              }`}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className={`absolute right-0 z-50 mt-2 w-64 rounded-[12px] border p-1.5 backdrop-blur-md ${
                darkMode
                  ? 'border-white/[0.10] bg-[#0D0F13]/95 text-zinc-100 shadow-[0_18px_42px_-12px_rgba(0,0,0,0.8)]'
                  : 'border-black/[0.09] bg-white/95 shadow-[0_14px_34px_-10px_rgba(17,19,24,0.14)]'
              }`}
            >
              <div className="px-3 py-2.5">
                <p
                  className={`font-mono text-[10px] font-medium uppercase tracking-[0.14em] ${
                    isPro
                      ? darkMode
                        ? 'text-amber-400'
                        : 'text-amber-600'
                      : darkMode
                        ? 'text-zinc-400'
                        : 'text-zinc-500'
                  }`}
                >
                  {isPro ? 'VERITY PRO · ACTIVE' : 'VERITY FREE · ACTIVE'}
                </p>
                {displayName && (
                  <p
                    className={`mt-1 truncate text-[13px] font-medium ${
                      darkMode ? 'text-white' : 'text-[#111318]'
                    }`}
                  >
                    {displayName}
                  </p>
                )}
                <p
                  className={`${
                    displayName
                      ? darkMode
                        ? 'mt-0.5 text-[12px] text-zinc-400'
                        : 'mt-0.5 text-[12px] text-zinc-500'
                      : darkMode
                        ? 'mt-1 text-[13px] font-medium text-white'
                        : 'mt-1 text-[13px] font-medium text-[#111318]'
                  } truncate`}
                >
                  {displayEmail || (isPro ? 'Pro Member' : 'Free Member')}
                </p>
              </div>

              {onOpenCampaigns && (
                <>
                  <div className={`my-1 border-t ${darkMode ? 'border-white/[0.08]' : 'border-zinc-200/75'}`} />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenCampaigns();
                    }}
                    className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors ${
                      darkMode
                        ? 'text-zinc-100 hover:bg-white/[0.08]'
                        : 'text-[#111318] hover:bg-zinc-100/90'
                    }`}
                  >
                    <FolderKanban
                      className={`h-3.5 w-3.5 shrink-0 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}
                      aria-hidden="true"
                    />
                    <span>Campaigns</span>
                  </button>
                </>
              )}

              {onOpenWatchlist && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenWatchlist();
                  }}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors ${
                    darkMode
                      ? 'text-zinc-100 hover:bg-white/[0.08]'
                      : 'text-[#111318] hover:bg-zinc-100/90'
                  }`}
                >
                  <Bookmark
                    className={`h-3.5 w-3.5 shrink-0 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}
                    aria-hidden="true"
                  />
                  <span>Watchlist</span>
                </button>
              )}

              {onOpenSavedHistory && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSavedHistory();
                  }}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors ${
                    darkMode
                      ? 'text-zinc-100 hover:bg-white/[0.08]'
                      : 'text-[#111318] hover:bg-zinc-100/90'
                  }`}
                >
                  <History
                    className={`h-3.5 w-3.5 shrink-0 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}
                    aria-hidden="true"
                  />
                  <span>Saved History</span>
                </button>
              )}

              {!isPro && (
                <>
                  <div className={`my-1 border-t ${darkMode ? 'border-white/[0.08]' : 'border-zinc-200/75'}`} />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenUpgrade?.('signup');
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-colors ${
                      darkMode
                        ? 'text-zinc-100 hover:bg-white/[0.08]'
                        : 'text-[#111318] hover:bg-zinc-100/90'
                    }`}
                  >
                    <span>Upgrade to Verity Pro</span>
                    <ArrowRight
                      className={`h-3.5 w-3.5 shrink-0 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}
                      aria-hidden="true"
                    />
                  </button>
                </>
              )}

              <div className={`my-1 border-t ${darkMode ? 'border-white/[0.08]' : 'border-zinc-200/75'}`} />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  if (isPro) {
                    onSignOut?.();
                  } else {
                    onLogout?.();
                  }
                }}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors ${
                  darkMode
                    ? 'text-rose-400 hover:bg-rose-500/15'
                    : 'text-rose-600 hover:bg-rose-50/80'
                }`}
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Sign Out</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  const confirmed = window.confirm(
                    'Permanently delete your Verity account and all saved history, campaigns, watchlists, and disputes? This cannot be undone.'
                  );
                  if (!confirmed) return;
                  setMenuOpen(false);
                  try {
                    const token =
                      localStorage.getItem('verity_access_token') ||
                      localStorage.getItem('verity_auth_token') ||
                      sessionStorage.getItem('verity_auth_token') ||
                      '';
                    const apiBase =
                      (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
                    const res = await fetch(`${apiBase}/api/account`, {
                      method: 'DELETE',
                      headers: token ? { Authorization: `Bearer ${token}` } : {},
                    });
                    if (res.ok) {
                      if (isPro) {
                        onSignOut?.();
                      } else {
                        onLogout?.();
                      }
                    } else {
                      window.alert('Unable to delete account right now. Please sign in again and retry.');
                    }
                  } catch {
                    window.alert('Network error while deleting account. Please try again.');
                  }
                }}
                className={`mt-0.5 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[12px] font-medium transition-colors ${
                  darkMode
                    ? 'text-zinc-400 hover:bg-rose-500/10 hover:text-rose-300'
                    : 'text-zinc-500 hover:bg-rose-50/70 hover:text-rose-700'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Delete Account</span>
              </button>
            </div>
          )}
        </div>
      )}

      {!isSignedIn && (
        <button
          type="button"
          onClick={onOpenSignUp}
          className={`inline-flex h-9 items-center whitespace-nowrap rounded-full px-4 text-[13px] font-medium tracking-[-0.01em] transition-all duration-150 active:scale-[0.985] ${
            darkMode
              ? 'bg-white text-[#0B0C0F] hover:bg-zinc-200'
              : 'bg-[#111318] text-white hover:bg-[#23262F]'
          }`}
        >
          Sign Up
        </button>
      )}
    </div>
  );
}

export default function Header({
  visible = true,
  onFocusInput,
  onOpenCreatorsIndex = null,
  toolFinderMode = false,
  onOpenToolFinder = null,
  onExitToolFinder = null,
  userSession = null,
  onSignOut = null,
  authUser = null,
  onOpenSignUp = null,
  onLogout = null,
  onOpenUpgrade = null,
  onOpenCampaigns = null,
  onOpenWatchlist = null,
  onOpenSavedHistory = null,
}) {
  return (
    <header
      aria-hidden={!visible}
      inert={!visible ? '' : undefined}
      className={`fixed inset-x-0 top-0 z-40 border-b backdrop-blur-md transition-[transform,opacity,background-color,border-color] duration-300 ${
        toolFinderMode
          ? 'border-white/[0.06] bg-[#050608]/80'
          : 'border-black/[0.06] bg-[#F6F4EF]/85'
      } ${
        visible
          ? 'translate-y-0 opacity-100 pointer-events-auto'
          : '-translate-y-full opacity-0 pointer-events-none'
      }`}
    >
      <div className="relative mx-auto flex w-full max-w-[1380px] items-center justify-between gap-2 px-4 py-2.5 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr] md:gap-4">
        {/* Left: Editorial Verity Wordmark */}
        <button
          type="button"
          aria-label="Reload Verity"
          onClick={() => {
            if (toolFinderMode && onExitToolFinder) {
              onExitToolFinder();
              smoothScrollTo(0, { offset: 0 });
              return;
            }
            window.scrollTo(0, 0);
            if (
              window.location.pathname === '/' &&
              !window.location.search &&
              !window.location.hash
            ) {
              window.location.reload();
            } else {
              window.location.assign('/');
            }
          }}
          className="flex shrink-0 cursor-pointer select-none items-center gap-2 transition-[opacity,transform] duration-150 hover:opacity-80 active:scale-[0.98] sm:gap-2.5 md:justify-self-start"
        >
          <img
            src="/verity-logo.png"
            alt="Verity"
            className="h-7 w-7 shrink-0 select-none rounded-full object-cover sm:h-8 sm:w-8"
          />
          <span
            className={`font-serif text-[21px] font-normal tracking-[-0.02em] ${
              toolFinderMode ? 'text-white' : 'text-[#111318]'
            }`}
          >
            Verity<span className={toolFinderMode ? 'text-zinc-400' : 'text-amber-600'}>.</span>
          </span>
        </button>

        {/* Center: Quiet Low-Profile Glass Nav Capsule (Symmetric Grid Centered) */}
        <nav
          aria-label="Primary navigation"
          className={`hidden items-center gap-0.5 rounded-full p-1 backdrop-blur-md transition-all duration-200 md:flex md:justify-self-center ${
            toolFinderMode
              ? 'border border-white/[0.06] bg-[#18191D]/85'
              : 'bg-white/85 shadow-[0_2px_12px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.05)]'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              if (toolFinderMode) onExitToolFinder?.();
            }}
            aria-pressed={!toolFinderMode}
            className={`flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium tracking-[-0.01em] transition-all duration-150 active:scale-[0.985] ${
              !toolFinderMode
                ? 'bg-[#111318]/[0.08] text-[#111318]'
                : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
            }`}
          >
            {!toolFinderMode ? (
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.55)]" />
            ) : null}
            <span>Promotion Analyser</span>
          </button>
          {onOpenToolFinder && (
            <button
              type="button"
              onClick={() => {
                if (!toolFinderMode) onOpenToolFinder();
              }}
              aria-pressed={toolFinderMode}
              className={`flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium tracking-[-0.01em] transition-all duration-150 active:scale-[0.985] ${
                toolFinderMode
                  ? 'bg-white/[0.12] text-white'
                  : 'text-zinc-600 hover:bg-black/[0.05] hover:text-[#111318]'
              }`}
            >
              {toolFinderMode ? (
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]" />
              ) : null}
              <span>Tool Finder</span>
            </button>
          )}
          {onOpenCreatorsIndex && (
            <button
              type="button"
              onClick={onOpenCreatorsIndex}
              className={`flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium tracking-[-0.01em] transition-colors duration-150 ${
                toolFinderMode
                  ? 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                  : 'text-zinc-600 hover:bg-black/[0.04] hover:text-[#111318]'
              }`}
            >
              <span>Verity Index</span>
            </button>
          )}
        </nav>

        {/* Right: Mobile Tool Finder + Account Controls */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2 md:justify-self-end">
          {onOpenToolFinder && (
            <button
              type="button"
              onClick={onOpenToolFinder}
              aria-label={toolFinderMode ? 'Exit Tool Finder' : 'Tool Finder'}
              aria-pressed={toolFinderMode}
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-medium tracking-[-0.01em] transition-all duration-150 active:scale-[0.985] sm:h-9 sm:px-3 sm:text-[12px] md:hidden ${
                toolFinderMode
                  ? 'border border-white/[0.07] bg-white/[0.12] text-white'
                  : 'bg-white/95 text-[#111318] shadow-[0_2px_10px_rgba(17,19,24,0.06),0_0_0_1px_rgba(17,19,24,0.05)]'
              }`}
            >
              {toolFinderMode && (
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
              )}
              <span>Tool Finder</span>
            </button>
          )}
          <AccountControls
            userSession={userSession}
            onSignOut={onSignOut}
            authUser={authUser}
            onOpenSignUp={onOpenSignUp}
            onLogout={onLogout}
            onOpenUpgrade={onOpenUpgrade}
            onOpenCampaigns={onOpenCampaigns}
            onOpenWatchlist={onOpenWatchlist}
            onOpenSavedHistory={onOpenSavedHistory}
            darkMode={toolFinderMode}
          />
        </div>
      </div>
    </header>
  );
}
