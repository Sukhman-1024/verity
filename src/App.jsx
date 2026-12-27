import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import Header from './components/Header';
import HaloArchHero from './components/HaloArchHero';
import SmartInputCard from './components/SmartInputCard';
import LoadingPipeline from './components/LoadingPipeline';
import TubesBackground from './components/TubesBackground';
import ToolFinderScanner from './components/ToolFinderScanner';
import TierErrorCard, { isTierErrorObject } from './components/TierErrorCard';
import ErrorBoundary from './components/ErrorBoundary';

import LegalModal from './components/LegalModal';
import { SUPPORT_EMAIL } from './config';

const AuditDashboard = lazy(() => import('./components/AuditDashboard'));
const BatchAuditPanel = lazy(() => import('./components/BatchAuditPanel'));
const CampaignWorkspace = lazy(() => import('./components/CampaignWorkspace'));
const SaveToCampaignModal = lazy(() => import('./components/SaveToCampaignModal'));
const SavedHistoryView = lazy(() => import('./components/SavedHistoryView'));
const WatchlistView = lazy(() => import('./components/WatchlistView'));
const ReportIssueModal = lazy(() => import('./components/ReportIssueModal'));
const ProUpgradeModal = lazy(() => import('./components/ProUpgradeModal'));
const AuthModal = lazy(() => import('./components/AuthModal'));
const CreatorsIndexModal = lazy(() => import('./components/CreatorsIndexModal'));
const AuditHistoryModal = lazy(() => import('./components/AuditHistoryModal'));
const AdminMonitor = lazy(() => import('./components/AdminMonitor'));
import {
  clearStoredAccessToken,
  deleteAuditHistoryItem,
  exchangeOAuthCode,
  fetchAuditHistory,
  fetchAuditHistoryItem,
  getStoredAccessToken,
  pollBatchAudit,
  setStoredAccessToken,
  startBatchAudit,
  submitAudit,
} from './services/auditService';
import {
  addToWatchlist,
  listWatchlist,
  removeFromWatchlist,
} from './services/watchlistService';
import {
  DEFAULT_NAV_OFFSET,
  cancelSmoothScroll,
  smoothScrollTo as glideScrollTo,
} from './utils/smoothScroll';

const VERITY_SESSION_STORAGE_KEY = 'verity_user_session';
const VERITY_USER_STORAGE_KEY = 'verity_user';
const IN_FLIGHT_OAUTH_CODES = new Set();
const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';
const EMPTY_CHAT_HISTORY = [];
const INITIAL_AUTH_DRAFT = {
  mode: 'signin',
  step: 'form',
  name: '',
  email: '',
  password: '',
  newPassword: '',
  otp: '',
};

function readStoredAuthUser() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(VERITY_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function readStoredUserSession() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(VERITY_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export default function App() {
  const isAdminMonitorRoute =
    typeof window !== 'undefined' &&
    window.location.pathname.replace(/\/+$/, '') === '/admin/monitor';

  if (isAdminMonitorRoute) {
    return (
      <ErrorBoundary onReset={() => window.location.reload()}>
        <Suspense fallback={null}>
          <AdminMonitor />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return <VerityMainApp />;
}

function VerityMainApp() {
  const [dashboardModalOpen, setDashboardModalOpen] = useState(false);
  const [userSession, setUserSession] = useState(readStoredUserSession);
  const [authUser, setAuthUser] = useState(readStoredAuthUser);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authExternalError, setAuthExternalError] = useState(null);
  const [authModalMode, setAuthModalMode] = useState('signin');
  const [authModalPrefillEmail, setAuthModalPrefillEmail] = useState('');
  const [authDraft, setAuthDraft] = useState(INITIAL_AUTH_DRAFT);
  const [showCreatorsIndex, setShowCreatorsIndex] = useState(false);
  const [creatorsIndexPlatform, setCreatorsIndexPlatform] = useState('all');
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showCampaignWorkspace, setShowCampaignWorkspace] = useState(false);
  const [showSavedHistory, setShowSavedHistory] = useState(false);
  const [showWatchlist, setShowWatchlist] = useState(false);
  const [watchlistEntries, setWatchlistEntries] = useState([]);
  const [watchlistLoading, setWatchlistLoading] = useState(false);
  const [watchlistError, setWatchlistError] = useState(null);
  const [saveCampaignItems, setSaveCampaignItems] = useState(null);
  const [reportIssueTarget, setReportIssueTarget] = useState(null);
  const [disputedMap, setDisputedMap] = useState({});
  const [reopenHistoryAfterAuth, setReopenHistoryAfterAuth] = useState(false);
  const [userHistory, setUserHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [historyNeedsReauth, setHistoryNeedsReauth] = useState(false);
  const [accessToken, setAccessToken] = useState(getStoredAccessToken);
  const [activeHistoryId, setActiveHistoryId] = useState(null);
  const [activeChatHistory, setActiveChatHistory] = useState(EMPTY_CHAT_HISTORY);
  const [upgradeModalMode, setUpgradeModalMode] = useState(null);
  const [status, setStatus] = useState('idle'); // 'idle' | 'loading' | 'results' | 'batch'
  const [progress, setProgress] = useState(0);
  const [stepLabel, setStepLabel] = useState('Starting audit job...');
  const [auditResult, setAuditResult] = useState(null);
  const [batchData, setBatchData] = useState(null);
  const [batchRetryingMap, setBatchRetryingMap] = useState({});
  const [errorMessage, setErrorMessage] = useState(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const [platformHint, setPlatformHint] = useState(null);
  const [externalUrlSignal, setExternalUrlSignal] = useState(null);
  const [recentAudits, setRecentAudits] = useState([]);
  const [scrolledPastHero, setScrolledPastHero] = useState(false);
  const [toolFinderMode, setToolFinderMode] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState(null);
  const [activeAuditToolFinderMode, setActiveAuditToolFinderMode] = useState(false);
  const heroWrapRef = useRef(null);
  const analyzeSectionRef = useRef(null);
  const auditWorkspaceRef = useRef(null);
  const abortRef = useRef(null);

  // TODO: Connect Supabase/Clerk Auth & Razorpay/Stripe Checkout
  const handleAuthSuccess = (session) => {
    setUserSession(session);
    setUpgradeModalMode(null);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(VERITY_SESSION_STORAGE_KEY, JSON.stringify(session));
      } catch {
        // Ignore storage write failures in private browsing
      }
    }
  };

  const clearLegacySessions = () => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(VERITY_SESSION_STORAGE_KEY);
        window.localStorage.removeItem(VERITY_USER_STORAGE_KEY);
      } catch {
        // Ignore storage remove failures
      }
    }
  };

  // TODO: Connect Supabase/Clerk Auth & Razorpay/Stripe Checkout
  const handleSignOut = () => {
    setUserSession(null);
    setAuthUser(null);
    clearStoredAccessToken();
    setAccessToken(null);
    setUserHistory([]);
    setHistoryNeedsReauth(false);
    setHistoryError(null);
    setActiveHistoryId(null);
    setActiveChatHistory(EMPTY_CHAT_HISTORY);
    clearLegacySessions();
  };

  const openAuthModal = useCallback((mode = 'signin', prefillEmail = '') => {
    const nextMode = mode === 'signup' ? 'signup' : 'signin';
    const cleanPrefill = String(prefillEmail || '').trim();
    setAuthModalMode(nextMode);
    setAuthModalPrefillEmail(cleanPrefill);
    setAuthDraft((prev) => ({
      ...prev,
      mode: nextMode,
      step: 'form',
      otp: '',
      newPassword: '',
      ...(cleanPrefill ? { email: cleanPrefill } : {}),
    }));
    setShowAuthModal(true);
  }, []);

  const handleAuthUserSuccess = (user, nextToken = null) => {
    setAuthUser(user);
    // Keep userSession aligned with authenticated JWT account so navbar never drifts
    if (userSession && userSession.email?.toLowerCase() !== user?.email?.toLowerCase()) {
      setUserSession(null);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(VERITY_SESSION_STORAGE_KEY);
        } catch {
          // Ignore storage remove failures
        }
      }
    }
    const resolvedToken = nextToken || getStoredAccessToken();
    if (resolvedToken) {
      setAccessToken(resolvedToken);
    }
    setHistoryNeedsReauth(false);
    setHistoryError(null);
    if (reopenHistoryAfterAuth) {
      setReopenHistoryAfterAuth(false);
      setShowAuthModal(false);
      setShowHistoryModal(true);
      return false;
    }
    return true;
  };

  const handleAuthLogout = () => {
    handleSignOut();
  };

  useEffect(() => {
    if (!accessToken) return undefined;

    let cancelled = false;
    fetch(`${API_BASE_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((res) => {
        if (res.status === 401) {
          if (!cancelled) {
            clearStoredAccessToken();
            setAccessToken(null);
            setHistoryNeedsReauth(true);
          }
          return null;
        }
        return res.ok ? res.json() : null;
      })
      .then((data) => {
        if (cancelled || !data?.user) return;
        setHistoryNeedsReauth(false);
        const nextUser = {
          id: data.user.id,
          name: data.user.name || authUser?.name || data.user.email,
          email: data.user.email,
          plan: data.user.plan || 'free',
          is_verified: Boolean(data.user.is_verified),
        };
        setAuthUser((prev) => {
          if (
            prev &&
            prev.id === nextUser.id &&
            prev.email === nextUser.email &&
            prev.plan === nextUser.plan &&
            prev.name === nextUser.name &&
            Boolean(prev.is_verified) === nextUser.is_verified
          ) {
            return prev;
          }
          if (typeof window !== 'undefined') {
            try {
              window.localStorage.setItem(VERITY_USER_STORAGE_KEY, JSON.stringify(nextUser));
            } catch {
              // Ignore storage write failures
            }
          }
          return nextUser;
        });
      })
      .catch(() => {
        // Keep existing localStorage session if backend is unreachable
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  const storedAccountEmail = (authUser?.email || userSession?.email || '').trim().toLowerCase() || null;
  const hasAuthenticatedSession = Boolean(accessToken && !historyNeedsReauth);
  const displayedAuthUser = hasAuthenticatedSession ? authUser : null;

  const effectiveProSession = !hasAuthenticatedSession
    ? null
    : authUser?.plan === 'pro'
      ? {
          email: authUser.email,
          name: authUser.name || authUser.email,
          isPro: true,
        }
      : userSession?.isPro
        ? userSession
        : null;

  const isProUser = Boolean(effectiveProSession?.isPro);
  const currentUserEmail = storedAccountEmail;

  const refreshUserHistory = useCallback(async () => {
    if (!getStoredAccessToken()) {
      setUserHistory([]);
      setHistoryError(null);
      setHistoryNeedsReauth(Boolean(currentUserEmail));
      return [];
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const items = await fetchAuditHistory();
      setUserHistory(items);
      setHistoryNeedsReauth(false);
      return items;
    } catch (err) {
      if (err?.code === 'AUTH_REQUIRED') {
        clearStoredAccessToken();
        setAccessToken(null);
        setHistoryNeedsReauth(true);
        setUserHistory([]);
        return [];
      }
      setHistoryError(err?.message || 'Unable to load your audit history right now.');
      return [];
    } finally {
      setHistoryLoading(false);
    }
  }, [currentUserEmail]);

  useEffect(() => {
    if (!currentUserEmail) {
      setUserHistory([]);
      setHistoryError(null);
      setHistoryNeedsReauth(false);
      return undefined;
    }
    if (!accessToken) {
      setUserHistory([]);
      setHistoryNeedsReauth(true);
      return undefined;
    }
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    fetchAuditHistory()
      .then((items) => {
        if (!cancelled) {
          setUserHistory(items);
          setHistoryNeedsReauth(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          if (err?.code === 'AUTH_REQUIRED') {
            clearStoredAccessToken();
            setAccessToken(null);
            setHistoryNeedsReauth(true);
            setUserHistory([]);
          } else {
            setHistoryError(err?.message || 'Unable to load your audit history right now.');
          }
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUserEmail, accessToken]);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/audits/recent?limit=4`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.audits)) {
          setRecentAudits(data.audits);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [status]);

  const isAnyModalOpen =
    showAuthModal ||
    showCreatorsIndex ||
    showHistoryModal ||
    Boolean(saveCampaignItems) ||
    Boolean(reportIssueTarget) ||
    Boolean(upgradeModalMode) ||
    dashboardModalOpen;

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    if (!isAnyModalOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isAnyModalOpen]);

  useEffect(() => () => cancelSmoothScroll(), []);

  const smoothScrollTo = useCallback((target, options = {}) => {
    glideScrollTo(target, options);
  }, []);

  useEffect(() => {
    const heroEl = heroWrapRef.current;
    if (!heroEl || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setScrolledPastHero(!entry.isIntersecting);
        }
      },
      { threshold: 0.12 }
    );

    observer.observe(heroEl);
    return () => observer.disconnect();
  }, []);

  const handleOpenToolFinder = useCallback(() => {
    setToolFinderMode((prev) => {
      const next = !prev;
      if (next) {
        setShowCampaignWorkspace(false);
        setShowSavedHistory(false);
        setSaveCampaignItems(null);
        setReportIssueTarget(null);
        setErrorMessage(null);
        setAuditResult(null);
        setBatchData(null);
        setStatus('idle');
        setActiveAuditToolFinderMode(true);
      }
      return next;
    });
    if (!toolFinderMode && typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [toolFinderMode]);

  const handleExitToolFinder = useCallback(() => {
    setToolFinderMode(false);
  }, []);

  const handleAnalyze = async ({ url, file, forceRefresh = false, scrollTarget = 'audit' }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const initiatedInToolFinder = toolFinderMode;

    setShowCampaignWorkspace(false);
    setShowSavedHistory(false);
    setErrorMessage(null);
    setAuditResult(null);
    setBatchData(null);
    setBatchRetryingMap({});
    setActiveAuditToolFinderMode(initiatedInToolFinder);
    setActiveHistoryId(null);
    setActiveChatHistory(EMPTY_CHAT_HISTORY);
    setProgress(5);
    setStepLabel('Starting audit job...');
    setStatus('loading');

    window.setTimeout(() => {
      if (scrollTarget === 'analyze') {
        smoothScrollTo(analyzeSectionRef.current || '#analyze-workspace', { offset: -20 });
      } else {
        smoothScrollTo(auditWorkspaceRef.current || '#audit-workspace', { offset: DEFAULT_NAV_OFFSET });
      }
    }, 60);

    try {
      const result = await submitAudit({
        url,
        file,
        prioritizeToolFinder: initiatedInToolFinder,
        forceRefresh,
        signal: controller.signal,
        onProgress: ({ progress: pct, stepLabel: label }) => {
          setProgress(pct);
          setStepLabel(label);
        },
      });
      if (controller.signal.aborted) return;
      setAuditResult({
        ...result,
        source_url: result?.source_url || result?.sourceUrl || (!file && url ? url.trim() : null),
      });
      setActiveHistoryId(result?.history_id || null);
      setActiveChatHistory(EMPTY_CHAT_HISTORY);
      setStatus('results');
      if (accessToken) {
        refreshUserHistory();
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      setErrorMessage(
        err?.error_code === 'MODEL_HIGH_USAGE' || err?.error_code === 'PRO_SERVICE_INTERRUPTION'
          ? {
              error_code: err.error_code,
              user_tier: err.user_tier,
              incident_id: err.incident_id,
              timestamp_ist: err.timestamp_ist,
              support_email: err.support_email,
              detail: err.detail || err.message,
            }
          : err?.message || 'Unable to complete audit. Please try again.'
      );
      setStatus('idle');
      smoothScrollTo(analyzeSectionRef.current || '#analyze-workspace', { offset: -20 });
    }
  };

  const handleBatchAnalyze = async (urls) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setAuditResult(null);
    setBatchRetryingMap({});
    setActiveHistoryId(null);
    setActiveChatHistory(EMPTY_CHAT_HISTORY);
    setActiveAuditToolFinderMode(false);
    setStatus('batch');

    setBatchData({
      batch_id: null,
      status: 'processing',
      total: urls.length,
      completed_count: 0,
      failed_count: 0,
      overall_progress: 2,
      items: urls.map((u, idx) => ({
        index: idx,
        url: u,
        platform: 'unknown',
        status: 'queued',
        progress: 0,
        step_label: 'Starting batch audit...',
        result: null,
        error: null,
      })),
    });

    window.setTimeout(() => {
      smoothScrollTo(auditWorkspaceRef.current || '#audit-workspace', {
        offset: DEFAULT_NAV_OFFSET,
      });
    }, 60);

    try {
      const started = await startBatchAudit(urls, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setBatchData(started);

      if (started.status === 'processing') {
        const finalSnapshot = await pollBatchAudit(
          started.batch_id,
          (snapshot) => {
            if (!controller.signal.aborted) {
              setBatchData(snapshot);
            }
          },
          { signal: controller.signal }
        );
        if (!controller.signal.aborted) {
          setBatchData(finalSnapshot);
        }
      }
      if (accessToken) {
        refreshUserHistory();
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      setErrorMessage(err?.message || 'Unable to start batch audit. Please try again.');
      setBatchData(null);
      setStatus('idle');
      smoothScrollTo(analyzeSectionRef.current || '#analyze-workspace', { offset: -20 });
    }
  };

  const handleRetryBatchItem = async (itemIndex, url) => {
    setBatchRetryingMap((prev) => ({ ...prev, [itemIndex]: true }));
    setBatchData((prev) => {
      if (!prev) return prev;
      const items = (prev.items || []).map((item) =>
        item.index === itemIndex
          ? { ...item, status: 'processing', progress: 8, step_label: 'Retrying...', error: null }
          : item
      );
      return { ...prev, items };
    });

    try {
      const result = await submitAudit({
        url,
        onProgress: ({ progress: pct, stepLabel: label }) => {
          setBatchData((prev) => {
            if (!prev) return prev;
            const items = (prev.items || []).map((item) =>
              item.index === itemIndex
                ? { ...item, status: 'processing', progress: pct, step_label: label }
                : item
            );
            return { ...prev, items };
          });
        },
      });
      setBatchData((prev) => {
        if (!prev) return prev;
        const items = (prev.items || []).map((item) =>
          item.index === itemIndex
            ? {
                ...item,
                status: 'completed',
                progress: 100,
                step_label: 'Audit complete',
                result: { ...result, source_url: result?.source_url || url },
                error: null,
              }
            : item
        );
        const completedCount = items.filter((i) => i.status === 'completed').length;
        const failedCount = items.filter((i) => i.status === 'failed').length;
        const nextStatus =
          failedCount === 0
            ? 'completed'
            : completedCount === 0
              ? 'failed'
              : 'partial_failure';
        return {
          ...prev,
          status: nextStatus,
          completed_count: completedCount,
          failed_count: failedCount,
          overall_progress: 100,
          items,
        };
      });
      if (accessToken) {
        refreshUserHistory();
      }
    } catch (err) {
      setBatchData((prev) => {
        if (!prev) return prev;
        const items = (prev.items || []).map((item) =>
          item.index === itemIndex
            ? {
                ...item,
                status: 'failed',
                progress: 100,
                step_label: 'Audit failed',
                error: err?.message || 'Retry failed.',
              }
            : item
        );
        return { ...prev, items };
      });
    } finally {
      setBatchRetryingMap((prev) => {
        const next = { ...prev };
        delete next[itemIndex];
        return next;
      });
    }
  };

  const handleFocusInput = (platformId = null) => {
    if (typeof platformId === 'string') {
      setPlatformHint(platformId);
    } else {
      setPlatformHint(null);
    }
    smoothScrollTo(0, { offset: 0 });
    setFocusSignal((prev) => prev + 1);
  };

  const handleQuickAudit = (url) => {
    const trimmed = String(url || '').trim();
    if (!trimmed) {
      handleFocusInput(null);
      return;
    }
    setPlatformHint(null);
    setExternalUrlSignal({ id: Date.now(), url: trimmed });
    handleAnalyze({ url: trimmed, file: null, scrollTarget: 'analyze' });
  };

  const handleOpenCampaigns = useCallback(() => {
    if (!hasAuthenticatedSession) {
      openAuthModal('signin', currentUserEmail || '');
      return;
    }
    setToolFinderMode(false);
    setShowSavedHistory(false);
    setShowWatchlist(false);
    setShowCampaignWorkspace(true);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [hasAuthenticatedSession, openAuthModal, currentUserEmail]);

  const refreshWatchlist = useCallback(async () => {
    if (!getStoredAccessToken()) {
      setWatchlistEntries([]);
      return;
    }
    setWatchlistLoading(true);
    setWatchlistError(null);
    try {
      const items = await listWatchlist();
      setWatchlistEntries(items);
    } catch (err) {
      setWatchlistError(err?.message || 'Unable to load watchlist.');
    } finally {
      setWatchlistLoading(false);
    }
  }, []);

  const handleOpenWatchlist = useCallback(() => {
    if (!hasAuthenticatedSession) {
      openAuthModal('signin', currentUserEmail || '');
      return;
    }
    setToolFinderMode(false);
    setShowCampaignWorkspace(false);
    setShowSavedHistory(false);
    setShowWatchlist(true);
    refreshWatchlist();
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [hasAuthenticatedSession, openAuthModal, currentUserEmail, refreshWatchlist]);

  const watchedHandles = React.useMemo(() => {
    const s = new Set();
    for (const item of watchlistEntries) {
      const norm = String(item?.handle || '').replace(/^@+/, '').trim().toLowerCase();
      if (norm) s.add(norm);
    }
    return s;
  }, [watchlistEntries]);

  const handleToggleWatchCreator = useCallback(
    async ({ handle, platform = '' }) => {
      if (!hasAuthenticatedSession) {
        openAuthModal('signin', currentUserEmail || '');
        return;
      }
      const norm = String(handle || '').replace(/^@+/, '').trim().toLowerCase();
      if (!norm) return;
      const existing = watchlistEntries.find(
        (item) => String(item?.handle || '').replace(/^@+/, '').trim().toLowerCase() === norm
      );
      try {
        if (existing) {
          await removeFromWatchlist(existing.id);
          setWatchlistEntries((prev) => prev.filter((item) => item.id !== existing.id));
        } else {
          const saved = await addToWatchlist({ handle, platform });
          setWatchlistEntries((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
        }
      } catch (err) {
        setErrorMessage(err?.message || 'Unable to update watchlist.');
      }
    },
    [hasAuthenticatedSession, openAuthModal, currentUserEmail, watchlistEntries]
  );

  const handleOpenSavedHistory = useCallback(() => {
    if (!hasAuthenticatedSession) {
      openAuthModal('signin', currentUserEmail || '');
      return;
    }
    setToolFinderMode(false);
    setShowCampaignWorkspace(false);
    setShowWatchlist(false);
    setShowSavedHistory(true);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [hasAuthenticatedSession, openAuthModal, currentUserEmail]);

  const handleRerunFresh = useCallback(
    (url) => {
      const clean = String(url || '').trim();
      if (!clean) return;
      handleAnalyze({ url: clean, file: null, forceRefresh: true, scrollTarget: 'audit' });
    },
    [handleAnalyze]
  );

  const handleDisputeSubmitted = useCallback((target) => {
    const key = String(target?.audit_id || target?.source_url || 'current');
    setDisputedMap((prev) => {
      const existing = prev[key] || { overall: false, claims: new Set() };
      const nextClaims = new Set(existing.claims);
      let nextOverall = existing.overall;
      if (target?.target_type === 'claim' && typeof target.target_index === 'number') {
        nextClaims.add(target.target_index);
      } else {
        nextOverall = true;
      }
      return { ...prev, [key]: { overall: nextOverall, claims: nextClaims } };
    });
  }, []);

  const handleSaveToCampaign = useCallback(
    (auditOrItems) => {
      if (!hasAuthenticatedSession) {
        openAuthModal('signin', currentUserEmail || '');
        return;
      }
      const list = Array.isArray(auditOrItems) ? auditOrItems : [auditOrItems];
      const normalized = list
        .map((entry) => {
          const auditObj = entry?.result || entry?.audit || entry;
          if (!auditObj || typeof auditObj !== 'object') return null;
          return {
            source_url: entry?.url || auditObj.source_url || auditObj.sourceUrl || auditObj.canonical_url || '',
            audit: auditObj,
          };
        })
        .filter(Boolean);
      if (normalized.length > 0) {
        setSaveCampaignItems(normalized);
      }
    },
    [hasAuthenticatedSession, openAuthModal, currentUserEmail]
  );

  const handleOpenAuditFromCampaign = useCallback(
    (campaignItem) => {
      const auditObj = campaignItem?.audit;
      if (!auditObj || typeof auditObj !== 'object') return;
      abortRef.current?.abort();
      setShowCampaignWorkspace(false);
      setBatchData(null);
      setErrorMessage(null);
      setAuditResult({
        ...auditObj,
        source_url: auditObj.source_url || auditObj.sourceUrl || campaignItem.source_url || null,
      });
      setActiveAuditToolFinderMode(false);
      setActiveHistoryId(null);
      setActiveChatHistory(EMPTY_CHAT_HISTORY);
      setStatus('results');
      window.setTimeout(() => {
        smoothScrollTo(auditWorkspaceRef.current || '#audit-workspace', {
          offset: DEFAULT_NAV_OFFSET,
        });
      }, 60);
    },
    [smoothScrollTo]
  );

  const handleReset = () => {
    abortRef.current?.abort();
    setAuditResult(null);
    setBatchData(null);
    setBatchRetryingMap({});
    setActiveAuditToolFinderMode(false);
    setActiveHistoryId(null);
    setActiveChatHistory(EMPTY_CHAT_HISTORY);
    setErrorMessage(null);
    setStatus('idle');
    smoothScrollTo(analyzeSectionRef.current || '#analyze-workspace', { offset: -20 });
    setFocusSignal((prev) => prev + 1);
  };

  const handleOpenHistory = () => {
    setShowHistoryModal(true);
    if (getStoredAccessToken()) {
      refreshUserHistory();
    } else if (currentUserEmail) {
      setHistoryNeedsReauth(true);
    }
  };

  const handleSelectHistoryId = async (historyId) => {
    if (!historyId) return;
    let detail;
    try {
      detail = await fetchAuditHistoryItem(historyId);
    } catch (err) {
      if (err?.code === 'AUTH_REQUIRED') {
        clearStoredAccessToken();
        setAccessToken(null);
        setHistoryNeedsReauth(true);
        setShowHistoryModal(true);
      }
      throw err;
    }
    if (!detail?.audit) {
      throw new Error('Saved audit record is missing data.');
    }
    abortRef.current?.abort();
    setErrorMessage(null);
    setBatchData(null);
    setBatchRetryingMap({});
    setShowSavedHistory(false);
    setShowCampaignWorkspace(false);
    setShowHistoryModal(false);
    setAuditResult({
      ...detail.audit,
      history_id: detail.id,
      reopened_from_history: true,
      cached_at: detail.audit?.cached_at || detail.updated_at || detail.created_at || null,
      source_url: detail.audit?.source_url || detail.audit?.sourceUrl || detail.source_url || null,
    });
    setActiveAuditToolFinderMode(Boolean(detail.audit?.tool_finder?.prioritized));
    setActiveHistoryId(detail.id);
    setActiveChatHistory(
      Array.isArray(detail.chat_history) && detail.chat_history.length > 0
        ? detail.chat_history
        : EMPTY_CHAT_HISTORY
    );
    setStatus('results');
    window.setTimeout(() => {
      smoothScrollTo(auditWorkspaceRef.current || '#audit-workspace', {
        offset: DEFAULT_NAV_OFFSET,
      });
    }, 60);
  };

  const handleDeleteHistoryItem = async (historyId) => {
    if (!historyId) return;
    try {
      await deleteAuditHistoryItem(historyId);
    } catch (err) {
      if (err?.code === 'AUTH_REQUIRED') {
        clearStoredAccessToken();
        setAccessToken(null);
        setHistoryNeedsReauth(true);
      }
      throw err;
    }
    setUserHistory((prev) => prev.filter((item) => item.id !== historyId));
    if (activeHistoryId === historyId) {
      setActiveHistoryId(null);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const oauthCode = params.get('oauth_code');
    const oauthError = params.get('oauth_error');
    if (!oauthCode && !oauthError) return;

    // Immediately scrub query params so single-use codes never linger in browser URL bar
    window.history.replaceState({}, '', window.location.pathname);

    if (oauthError) {
      const msgMap = {
        cancelled: 'Sign-in was cancelled.',
        email_required: 'Your account needs a verified email address to sign in.',
        unsupported_provider: 'That sign-in provider is not supported.',
      };
      setAuthExternalError(msgMap[oauthError] || 'Unable to complete sign-in. Please try again.');
      setAuthModalMode('signin');
      setShowAuthModal(true);
      return;
    }

    if (oauthCode) {
      // Guard against React StrictMode double-mounting consuming the single-use code twice
      if (IN_FLIGHT_OAUTH_CODES.has(oauthCode)) return;
      IN_FLIGHT_OAUTH_CODES.add(oauthCode);

      exchangeOAuthCode(oauthCode)
        .then((payload) => {
          if (!payload?.user) return;
          const tok = payload.access_token || payload.token || null;
          if (tok) {
            setStoredAccessToken(tok);
          }
          try {
            window.localStorage.setItem(VERITY_USER_STORAGE_KEY, JSON.stringify(payload.user));
          } catch {
            // Ignore private-browsing storage failure
          }
          handleAuthUserSuccess(payload.user, tok);
        })
        .catch((err) => {
          setAuthExternalError(err?.message || 'Unable to complete sign-in. Please try again.');
          setAuthModalMode('signin');
          setShowAuthModal(true);
        })
        .finally(() => {
          window.setTimeout(() => IN_FLIGHT_OAUTH_CODES.delete(oauthCode), 5000);
        });
    }
  }, [handleAuthUserSuccess]);

  const handleHistoryChatAppended = useCallback(() => {
    if (getStoredAccessToken()) {
      refreshUserHistory();
    }
  }, [refreshUserHistory]);

  // Smoothly reveal Tool Finder progress/results/error without manual scrolling
  useEffect(() => {
    if (!toolFinderMode) return undefined;
    if (status === 'loading' || status === 'success' || status === 'batch' || Boolean(errorMessage)) {
      const id = window.requestAnimationFrame(() => {
        auditWorkspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      return () => window.cancelAnimationFrame(id);
    }
    if (status === 'idle' && !errorMessage) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return undefined;
  }, [toolFinderMode, status, errorMessage]);

  return (
    <div className="relative flex min-h-[100dvh] flex-col overflow-x-clip bg-[#F6F4EF] text-[#111318]">
      {/* Dedicated zero-delay GPU opacity obsidian crossfade layer (zero white flash, zero snap) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-0 bg-[#050608] transition-opacity duration-[850ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          toolFinderMode ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {toolFinderMode && (
        <TubesBackground className="fixed inset-0 z-0 bg-black" />
      )}
      <Suspense fallback={null}>
        {Boolean(upgradeModalMode) && (
          <ProUpgradeModal
            isOpen={Boolean(upgradeModalMode)}
            initialMode={upgradeModalMode || 'signup'}
            onClose={() => setUpgradeModalMode(null)}
            onAuthSuccess={handleAuthSuccess}
          />
        )}

        {showAuthModal && (
          <AuthModal
            isOpen={showAuthModal}
            initialMode={authModalMode}
            prefillEmail={authModalPrefillEmail}
            externalError={authExternalError}
            draft={authDraft}
            onDraftChange={setAuthDraft}
            onResetDraft={() => setAuthDraft(INITIAL_AUTH_DRAFT)}
            onClose={() => {
              setShowAuthModal(false);
              setAuthExternalError(null);
              setReopenHistoryAfterAuth(false);
            }}
            onSuccess={handleAuthUserSuccess}
          />
        )}

        {showHistoryModal && (
          <AuditHistoryModal
            isOpen={showHistoryModal}
            onClose={() => setShowHistoryModal(false)}
            userEmail={currentUserEmail}
            needsReauth={historyNeedsReauth}
            historyItems={userHistory}
            isLoading={historyLoading}
            error={historyError}
            onRequestSignIn={() => {
              setShowHistoryModal(false);
              setReopenHistoryAfterAuth(true);
              openAuthModal('signin', currentUserEmail || '');
            }}
            onSelectItem={handleSelectHistoryId}
            onDeleteItem={handleDeleteHistoryItem}
          />
        )}

        {Boolean(saveCampaignItems) && (
          <SaveToCampaignModal
            isOpen={Boolean(saveCampaignItems)}
            itemsToSave={saveCampaignItems || []}
            onClose={() => setSaveCampaignItems(null)}
          />
        )}

        {Boolean(reportIssueTarget) && (
          <ReportIssueModal
            isOpen={Boolean(reportIssueTarget)}
            target={reportIssueTarget}
            onClose={() => setReportIssueTarget(null)}
            onSubmitted={handleDisputeSubmitted}
          />
        )}

        {showCreatorsIndex && (
          <CreatorsIndexModal
            isOpen={showCreatorsIndex}
            initialPlatform={creatorsIndexPlatform}
            watchedHandles={watchedHandles}
            onToggleWatchCreator={handleToggleWatchCreator}
            onDeepAudit={(url) => {
              setShowCreatorsIndex(false);
              setCreatorsIndexPlatform('all');
              handleQuickAudit(url);
            }}
            onClose={() => {
              setShowCreatorsIndex(false);
              setCreatorsIndexPlatform('all');
            }}
          />
        )}
      </Suspense>

      {/* Sticky Header slides into view cleanly once scrolled past HaloArchHero */}
      <Header
        visible={
          scrolledPastHero ||
          ((showCampaignWorkspace || showSavedHistory || showWatchlist) && !toolFinderMode)
        }
        onFocusInput={handleFocusInput}
        onOpenCreatorsIndex={() => setShowCreatorsIndex(true)}
        onOpenCampaigns={handleOpenCampaigns}
        onOpenWatchlist={handleOpenWatchlist}
        onOpenSavedHistory={handleOpenSavedHistory}
        toolFinderMode={toolFinderMode}
        onOpenToolFinder={handleOpenToolFinder}
        onExitToolFinder={handleExitToolFinder}
        userSession={effectiveProSession}
        onSignOut={handleSignOut}
        authUser={displayedAuthUser}
        onOpenSignUp={() => openAuthModal('signup')}
        onLogout={handleAuthLogout}
        onOpenUpgrade={(mode) => setUpgradeModalMode(mode || 'signup')}
      />

      {/* Full-Viewport Three.js Halo Arch Hero Stage (hidden when Campaign Workspace, Watchlist, or Saved History is open in Light Mode) */}
      <div
        ref={heroWrapRef}
        className={`relative z-10 flex flex-col ${
          status === 'idle' && !toolFinderMode && !showCampaignWorkspace && !showSavedHistory && !showWatchlist
            ? 'flex-1'
            : ''
        } ${(showCampaignWorkspace || showSavedHistory || showWatchlist) && !toolFinderMode ? 'hidden' : ''}`}
      >
        <HaloArchHero
          userSession={effectiveProSession}
          onSignOut={handleSignOut}
          onOpenWatchlist={handleOpenWatchlist}
          authUser={displayedAuthUser}
          onOpenSignUp={() => openAuthModal('signup')}
          onLogout={handleAuthLogout}
          onOpenUpgrade={(mode) => setUpgradeModalMode(mode || 'signup')}
          onAnalyzeScroll={() => handleFocusInput(null)}
          onOpenCreatorsIndex={(plat) => {
            setCreatorsIndexPlatform(plat || 'all');
            setShowCreatorsIndex(true);
          }}
          onOpenCampaigns={handleOpenCampaigns}
          onOpenSavedHistory={handleOpenSavedHistory}
          toolFinderMode={toolFinderMode}
          toolFinderActive={toolFinderMode && (status !== 'idle' || Boolean(errorMessage))}
          onOpenToolFinder={handleOpenToolFinder}
          onExitToolFinder={handleExitToolFinder}
          onQuickAudit={handleQuickAudit}
          onScrollToReality={() => smoothScrollTo(0, { offset: 0 })}
          introActive
          lightHeroContent={
            <div
              id="analyze-workspace"
              ref={analyzeSectionRef}
              className="w-full scroll-mt-24"
            >
              <SmartInputCard
                inHero
                onAnalyze={handleAnalyze}
                onBatchAnalyze={handleBatchAnalyze}
                isProUser={isProUser}
                isLoading={status === 'loading'}
                focusSignal={focusSignal}
                platformHint={platformHint}
                recentAudits={recentAudits}
                externalUrlSignal={externalUrlSignal}
                isSignedIn={Boolean(currentUserEmail && accessToken && !historyNeedsReauth)}
                userHistory={userHistory}
                onOpenHistory={handleOpenHistory}
                onOpenCampaigns={handleOpenCampaigns}
                onOpenSavedHistory={handleOpenSavedHistory}
                onSelectHistoryId={(id) => {
                  handleSelectHistoryId(id).catch((err) => {
                    setErrorMessage(err?.message || 'Unable to open saved audit.');
                  });
                }}
              />
            </div>
          }
        />
      </div>

      {/* Audit Error Banner (Light Mode) */}
      {!toolFinderMode && errorMessage && (
        <div className="relative z-20 mx-auto w-full max-w-4xl px-6 pt-5 pb-2">
          {isTierErrorObject(errorMessage) ? (
            <div className="mx-auto max-w-2xl">
              <TierErrorCard
                error={errorMessage}
                service="Analysis"
                contextUrl={auditResult?.source_url || externalUrlSignal?.url || ''}
                onUpgradePro={() => setUpgradeModalMode('signup')}
                onDismiss={() => setErrorMessage(null)}
              />
            </div>
          ) : (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 shadow-sm"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                <p className="leading-relaxed">{errorMessage}</p>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="rounded-full p-1 text-rose-500 hover:bg-rose-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tool Finder Studio Errors */}
      {toolFinderMode && errorMessage && (
        <div className="relative z-20 mx-auto w-full max-w-2xl px-6 pb-4">
          {isTierErrorObject(errorMessage) ? (
            <TierErrorCard
              error={errorMessage}
              service="Tool Finder"
              contextUrl={auditResult?.source_url || externalUrlSignal?.url || ''}
              onUpgradePro={() => setUpgradeModalMode('signup')}
              onDismiss={() => setErrorMessage(null)}
            />
          ) : (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 backdrop-blur-md"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <p className="leading-relaxed">{errorMessage}</p>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="rounded-full p-1 text-rose-300 hover:bg-rose-500/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Campaign Workspace View (hidden whenever Tool Finder Dark Mode is active) */}
      {showCampaignWorkspace && !toolFinderMode && (
        <main className="relative z-10 w-full flex-1 pt-20">
          <ErrorBoundary onReset={() => setShowCampaignWorkspace(false)}>
            <Suspense
              fallback={
                <div className="py-16 text-center font-mono text-xs uppercase tracking-[0.14em] text-zinc-500">
                  Loading campaigns...
                </div>
              }
            >
              <CampaignWorkspace
                onBack={() => setShowCampaignWorkspace(false)}
                onOpenAudit={handleOpenAuditFromCampaign}
              />
            </Suspense>
          </ErrorBoundary>
        </main>
      )}

      {/* Saved Evidence & History View (hidden whenever Tool Finder Dark Mode is active) */}
      {showSavedHistory && !toolFinderMode && (
        <main className="relative z-10 w-full flex-1 pt-20">
          <ErrorBoundary onReset={() => setShowSavedHistory(false)}>
            <Suspense
              fallback={
                <div className="py-16 text-center font-mono text-xs uppercase tracking-[0.14em] text-zinc-500">
                  Loading saved history...
                </div>
              }
            >
              <SavedHistoryView
                onBack={() => setShowSavedHistory(false)}
                onSelectHistoryId={(id) => {
                  handleSelectHistoryId(id).catch((err) => {
                    setErrorMessage(err?.message || 'Unable to open saved audit.');
                  });
                }}
                onHistoryChanged={() => {
                  if (getStoredAccessToken()) refreshUserHistory();
                }}
              />
            </Suspense>
          </ErrorBoundary>
        </main>
      )}

      {/* Creator Watchlists View (hidden whenever Tool Finder Dark Mode is active) */}
      {showWatchlist && !toolFinderMode && (
        <main className="relative z-10 w-full flex-1 pt-20">
          <ErrorBoundary onReset={() => setShowWatchlist(false)}>
            <Suspense
              fallback={
                <div className="py-16 text-center font-mono text-xs uppercase tracking-[0.14em] text-zinc-500">
                  Loading watchlists...
                </div>
              }
            >
              <WatchlistView
                entries={watchlistEntries}
                loading={watchlistLoading}
                error={watchlistError}
                onReload={refreshWatchlist}
                onEntriesChange={setWatchlistEntries}
                onBack={() => setShowWatchlist(false)}
                onInspectEvidence={() => {
                  setCreatorsIndexPlatform('all');
                  setShowCreatorsIndex(true);
                }}
                onAuditLatestUrl={(url) => {
                  setShowWatchlist(false);
                  handleQuickAudit(url);
                }}
                onBatchAuditUrls={(urls) => {
                  setShowWatchlist(false);
                  handleBatchAnalyze(urls);
                }}
              />
            </Suspense>
          </ErrorBoundary>
        </main>
      )}

      {/* Main Content Stage Below Hero */}
      <main
        id="audit-workspace"
        ref={auditWorkspaceRef}
        className={`relative z-10 w-full flex-1 scroll-mt-16 ${
          status === 'idle' || ((showCampaignWorkspace || showSavedHistory || showWatchlist) && !toolFinderMode)
            ? 'hidden'
            : toolFinderMode
              ? 'py-8 pb-20'
              : 'py-10 pb-20'
        }`}
      >
        {status === 'loading' && (
          <div className="mx-auto w-full max-w-[1340px] px-6 py-8">
            {toolFinderMode ? (
              <ToolFinderScanner progress={progress} stepLabel={stepLabel} />
            ) : (
              <LoadingPipeline progress={progress} stepLabel={stepLabel} />
            )}
          </div>
        )}

        {status === 'batch' && batchData && (
          <div className="mx-auto w-full max-w-[1340px] px-6">
            <ErrorBoundary onReset={handleReset}>
              <Suspense
                fallback={
                  <div className="py-12 text-center font-mono text-xs uppercase tracking-[0.14em] text-zinc-500">
                    Loading batch workspace...
                  </div>
                }
              >
                <BatchAuditPanel
                  batch={batchData}
                  onReset={handleReset}
                  onRetryItem={handleRetryBatchItem}
                  onSaveBatchToCampaign={handleSaveToCampaign}
                  onSaveToCampaign={handleSaveToCampaign}
                  retryingIndices={batchRetryingMap}
                  isPro={isProUser}
                  onOpenUpgradeModal={(mode) => setUpgradeModalMode(mode || 'signup')}
                  onOpenCreatorsIndex={(plat) => {
                    setCreatorsIndexPlatform(plat || 'all');
                    setShowCreatorsIndex(true);
                  }}
                  onModalOpenChange={setDashboardModalOpen}
                  userEmail={currentUserEmail}
                  onChatAppended={handleHistoryChatAppended}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}

        {status === 'results' && auditResult && (
          <div className="mx-auto w-full max-w-[1340px] px-6">
            <div
              className={
                toolFinderMode
                  ? 'relative mx-auto max-w-4xl'
                  : 'relative overflow-hidden rounded-[32px] border border-black/[0.08] bg-white/85 p-5 shadow-[0_12px_40px_-20px_rgba(194,65,12,0.12)] backdrop-blur-sm before:pointer-events-none before:absolute before:inset-x-10 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-[#FF7A45]/45 before:to-transparent sm:p-8'
              }
            >
              <ErrorBoundary onReset={handleReset}>
                <Suspense
                  fallback={
                    <div
                      className={`py-12 text-center font-mono text-xs uppercase tracking-[0.14em] ${
                        toolFinderMode ? 'text-zinc-400' : 'text-zinc-500'
                      }`}
                    >
                      Loading audit workspace...
                    </div>
                  }
                >
                  <AuditDashboard
                    audit={auditResult}
                    onReset={handleReset}
                    toolFinderMode={activeAuditToolFinderMode}
                    darkMode={toolFinderMode}
                    isPro={isProUser}
                    onOpenUpgradeModal={(mode) => setUpgradeModalMode(mode || 'signup')}
                    onOpenCreatorsIndex={(plat) => {
                      setCreatorsIndexPlatform(plat || 'all');
                      setShowCreatorsIndex(true);
                    }}
                    onSaveToCampaign={handleSaveToCampaign}
                    isCreatorWatched={watchedHandles.has(
                      String(auditResult?.creatorHandle || auditResult?.creator || '')
                        .replace(/^@+/, '')
                        .trim()
                        .toLowerCase()
                    )}
                    onToggleWatchCreator={handleToggleWatchCreator}
                    onRerunFresh={handleRerunFresh}
                    onReportIssue={(target) => setReportIssueTarget(target)}
                    disputedKeys={
                      disputedMap[
                        String(
                          auditResult?.id ||
                            auditResult?.history_id ||
                            auditResult?.source_url ||
                            'current'
                        )
                      ] || null
                    }
                    onModalOpenChange={setDashboardModalOpen}
                    userEmail={currentUserEmail}
                    historyId={activeHistoryId}
                    initialChatHistory={activeChatHistory}
                    onChatAppended={handleHistoryChatAppended}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          </div>
        )}
      </main>

      {/* Whisper-clean Minimal Editorial Footer (hidden in Tool Finder dark sanctuary) */}
      {!toolFinderMode && (
      <footer className="relative shrink-0 border-t border-black/[0.08] bg-[#F6F4EF]/90 transition-colors duration-150">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#FF7A45]/40 to-transparent"
        />
        <div className="mx-auto flex w-full max-w-[1380px] flex-col items-start justify-end gap-4 px-6 py-4 sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-5 text-xs">
            <button
              type="button"
              onClick={() => setLegalModalTab('privacy')}
              className="text-zinc-600 transition-colors hover:text-[#111318] hover:underline hover:underline-offset-2"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => setLegalModalTab('terms')}
              className="text-zinc-600 transition-colors hover:text-[#111318] hover:underline hover:underline-offset-2"
            >
              Terms
            </button>
            <a
              href={`mailto:${SUPPORT_EMAIL}?subject=Verity%20Support`}
              className="group inline-flex flex-wrap items-baseline gap-1.5 text-zinc-600 transition-colors hover:text-[#111318]"
            >
              <span>Support</span>
              <span aria-hidden="true">·</span>
              <span className="group-hover:underline group-hover:underline-offset-2">
                {SUPPORT_EMAIL}
              </span>
            </a>
            <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-700">
              © 2026 VERITY
            </span>
          </div>
        </div>
      </footer>
      )}
      <LegalModal
        isOpen={Boolean(legalModalTab)}
        tab={legalModalTab || 'privacy'}
        onClose={() => setLegalModalTab(null)}
      />
    </div>
  );
}
