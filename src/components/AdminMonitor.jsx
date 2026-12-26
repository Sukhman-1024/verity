import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  fetchAdminMonitor,
  resolveAdminIncidents,
  unresolveAdminIncident,
} from '../services/auditService';

const SESSION_ADMIN_KEY = 'verity_admin_monitor_key';

const LEVEL_OPTIONS = [
  { id: 'ALL', label: 'All' },
  { id: 'PRO_CRITICAL', label: 'Pro Critical' },
  { id: 'API_KEY_ERROR', label: 'API Key Errors' },
  { id: 'RUNTIME_ERROR', label: 'Runtime' },
  { id: 'TOTAL_FAILURE', label: 'Total Fail' },
  { id: 'SECURITY_WARN', label: 'Security' },
  { id: 'ACTIVITY', label: 'Activity' },
];

const REFRESH_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 5000, label: '5s' },
  { value: 10000, label: '10s' },
  { value: 15000, label: '15s' },
  { value: 30000, label: '30s' },
];

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getLevelBadgeClass(level) {
  switch (level) {
    case 'PRO_CRITICAL':
      return 'border-rose-300 bg-rose-50 text-rose-800';
    case 'RUNTIME_ERROR':
    case 'TOTAL_FAILURE':
      return 'border-rose-200 bg-rose-50/80 text-rose-700';
    case 'API_KEY_ERROR':
    case 'SECURITY_WARN':
      return 'border-amber-300/80 bg-amber-50 text-amber-800';
    default:
      return 'border-zinc-200 bg-zinc-50 text-zinc-700';
  }
}

function getStatusBadgeClass(statusStr) {
  const num = Number(statusStr);
  if (num >= 500) return 'border-rose-200 bg-rose-50 text-rose-700';
  if (num >= 400) return 'border-amber-200 bg-amber-50 text-amber-800';
  if (num >= 200 && num < 400) return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-zinc-200 bg-zinc-50 text-zinc-600';
}

function csvEscape(val) {
  const s = String(val ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export default function AdminMonitor() {
  const [adminKey, setAdminKey] = useState(() => {
    try {
      return window.sessionStorage.getItem(SESSION_ADMIN_KEY) || '';
    } catch {
      return '';
    }
  });
  const [keyInput, setKeyInput] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [authError, setAuthError] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');

  const [activeTab, setActiveTab] = useState('feed'); // 'feed' | 'keys' | 'services'
  const [levelFilter, setLevelFilter] = useState('ALL');
  const [tierFilter, setTierFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshMs, setRefreshMs] = useState(10000);
  const [expandedRow, setExpandedRow] = useState(null);
  const [copiedId, setCopiedId] = useState('');
  const [clearingIds, setClearingIds] = useState({});
  const [clearingAll, setClearingAll] = useState(false);
  const [restoringIds, setRestoringIds] = useState({});

  const isVisibleRef = useRef(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  );

  // Set page title & noindex meta strictly while on /admin/monitor
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Verity';
    let meta = document.querySelector('meta[name="robots"]');
    let createdMeta = false;
    const prevContent = meta ? meta.getAttribute('content') : null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
      createdMeta = true;
    }
    meta.setAttribute('content', 'noindex, nofollow');
    return () => {
      document.title = prevTitle;
      if (createdMeta && meta.parentNode) {
        meta.parentNode.removeChild(meta);
      } else if (meta && prevContent !== null) {
        meta.setAttribute('content', prevContent);
      }
    };
  }, []);

  const handleLock = useCallback(() => {
    try {
      window.sessionStorage.removeItem(SESSION_ADMIN_KEY);
    } catch {
      // Ignore storage errors
    }
    setAdminKey('');
    setKeyInput('');
    setUnlocked(false);
    setData(null);
    setFetchError('');
    setExpandedRow(null);
  }, []);

  const loadMonitor = useCallback(
    async (keyToUse, { level = levelFilter, tier = tierFilter, search = searchQuery } = {}) => {
      if (!keyToUse) return false;
      setLoading(true);
      setFetchError('');
      try {
        const res = await fetchAdminMonitor(keyToUse, {
          level,
          tier,
          search,
          limit: 300,
        });
        setData(res);
        setLastUpdated(
          new Date().toLocaleTimeString('en-IN', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: 'Asia/Kolkata',
          }) + ' IST'
        );
        return true;
      } catch (err) {
        if (err?.isUnauthorized) {
          handleLock();
          setAuthError('Invalid Admin API Key');
          return false;
        }
        setFetchError(err?.message || 'Unable to fetch telemetry.');
        return false;
      } finally {
        setLoading(false);
      }
    },
    [levelFilter, tierFilter, searchQuery, handleLock]
  );

  // Auto-unlock cleanly if key exists in sessionStorage for current tab
  useEffect(() => {
    if (adminKey && !unlocked) {
      let active = true;
      setUnlocking(true);
      loadMonitor(adminKey).then((ok) => {
        if (!active) return;
        if (ok) {
          setUnlocked(true);
          setAuthError('');
        }
        setUnlocking(false);
      });
      return () => {
        active = false;
      };
    }
  }, [adminKey, unlocked, loadMonitor]);

  // Re-fetch when filters change while unlocked
  useEffect(() => {
    if (!unlocked || !adminKey) return;
    const t = window.setTimeout(() => {
      loadMonitor(adminKey, {
        level: levelFilter,
        tier: tierFilter,
        search: searchQuery,
      });
    }, 150);
    return () => window.clearTimeout(t);
  }, [unlocked, adminKey, levelFilter, tierFilter, searchQuery, loadMonitor]);

  // Auto-refresh interval (pauses automatically when tab is hidden)
  useEffect(() => {
    const onVis = () => {
      isVisibleRef.current = document.visibilityState === 'visible';
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (!unlocked || !adminKey || refreshMs <= 0) return undefined;
    const timer = window.setInterval(() => {
      if (isVisibleRef.current) {
        loadMonitor(adminKey);
      }
    }, refreshMs);
    return () => window.clearInterval(timer);
  }, [unlocked, adminKey, refreshMs, loadMonitor]);

  const handleUnlockSubmit = async (e) => {
    e.preventDefault();
    const cleaned = keyInput.trim();
    if (!cleaned || unlocking) return;
    setAuthError('');
    setUnlocking(true);
    try {
      const ok = await loadMonitor(cleaned);
      if (ok) {
        try {
          window.sessionStorage.setItem(SESSION_ADMIN_KEY, cleaned);
        } catch {
          // Ignore storage error
        }
        setAdminKey(cleaned);
        setUnlocked(true);
        setKeyInput('');
      }
    } finally {
      setUnlocking(false);
    }
  };

  const handleCopyIncident = async (id) => {
    if (!id) return;
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(''), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const applyLocalResolveState = useCallback((ids, resolvedFlag) => {
    const idSet = new Set(ids.map((id) => String(id || '').trim().toUpperCase()));
    const nowIso = resolvedFlag ? new Date().toISOString() : null;
    setData((prev) => {
      if (!prev) return prev;
      const nextIncidents = (prev.pro_incidents || []).map((inc) => {
        const key = String(inc.incident_id || '').trim().toUpperCase();
        return idSet.has(key)
          ? { ...inc, resolved: resolvedFlag, resolved_at: nowIso }
          : inc;
      });
      const nextEvents = (prev.events || []).map((ev) => {
        if (ev.level !== 'PRO_CRITICAL') return ev;
        const key = String(ev.incident_id || '').trim().toUpperCase();
        return idSet.has(key)
          ? { ...ev, resolved: resolvedFlag, resolved_at: nowIso }
          : ev;
      });
      const resolvedCount = nextIncidents.filter((inc) => inc.resolved).length;
      const activeCount = nextIncidents.length - resolvedCount;
      return {
        ...prev,
        overview: {
          ...(prev.overview || {}),
          pro_critical_active: activeCount,
          pro_critical_resolved: resolvedCount,
          pro_critical_total: nextIncidents.length,
        },
        pro_incidents: nextIncidents,
        events: nextEvents,
      };
    });
  }, []);

  const handleClearIncident = async (incidentId) => {
    const cleanId = String(incidentId || '').trim().toUpperCase();
    if (!cleanId || !adminKey || clearingIds[cleanId]) return;
    setFetchError('');
    setClearingIds((prev) => ({ ...prev, [cleanId]: true }));
    const prevSnapshot = data;
    applyLocalResolveState([cleanId], true);
    try {
      await resolveAdminIncidents(adminKey, [cleanId]);
      await loadMonitor(adminKey);
    } catch (err) {
      if (err?.isUnauthorized) {
        handleLock();
        setAuthError('Invalid Admin API Key');
        return;
      }
      setData(prevSnapshot);
      setFetchError(err?.message || 'Unable to clear incident.');
    } finally {
      setClearingIds((prev) => {
        const next = { ...prev };
        delete next[cleanId];
        return next;
      });
    }
  };

  const handleClearAllIncidents = async (ids) => {
    const cleanIds = Array.from(
      new Set((ids || []).map((id) => String(id || '').trim().toUpperCase()).filter(Boolean))
    );
    if (!cleanIds.length || !adminKey || clearingAll) return;
    setFetchError('');
    setClearingAll(true);
    const prevSnapshot = data;
    applyLocalResolveState(cleanIds, true);
    try {
      await resolveAdminIncidents(adminKey, cleanIds);
      await loadMonitor(adminKey);
    } catch (err) {
      if (err?.isUnauthorized) {
        handleLock();
        setAuthError('Invalid Admin API Key');
        return;
      }
      setData(prevSnapshot);
      setFetchError(err?.message || 'Unable to clear incidents.');
    } finally {
      setClearingAll(false);
    }
  };

  const handleRestoreIncident = async (incidentId) => {
    const cleanId = String(incidentId || '').trim().toUpperCase();
    if (!cleanId || !adminKey || restoringIds[cleanId]) return;
    setFetchError('');
    setRestoringIds((prev) => ({ ...prev, [cleanId]: true }));
    const prevSnapshot = data;
    applyLocalResolveState([cleanId], false);
    try {
      await unresolveAdminIncident(adminKey, cleanId);
      await loadMonitor(adminKey);
    } catch (err) {
      if (err?.isUnauthorized) {
        handleLock();
        setAuthError('Invalid Admin API Key');
        return;
      }
      setData(prevSnapshot);
      setFetchError(err?.message || 'Unable to restore incident.');
    } finally {
      setRestoringIds((prev) => {
        const next = { ...prev };
        delete next[cleanId];
        return next;
      });
    }
  };

  const handleExportCsv = () => {
    const rows = data?.events || [];
    if (!rows.length) return;
    const headers = [
      'IST Time',
      'Level',
      'Incident ID',
      'User',
      'Plan',
      'Service / Key',
      'Status',
      'Latency (ms)',
      'Detail',
    ];
    const lines = [
      headers.map(csvEscape).join(','),
      ...rows.map((ev) =>
        [
          ev.timestamp_ist,
          ev.level,
          ev.incident_id,
          ev.user,
          ev.plan,
          ev.service_or_key,
          ev.status,
          ev.latency_ms ?? '',
          ev.detail,
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `verity_monitor_export_${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const overview = data?.overview || {};
  const proIncidents = data?.pro_incidents || [];
  const apiKeyFailures = data?.api_key_failures || [];
  const serviceStats = data?.service_stats || [];
  const userStats = data?.user_stats || [];
  const events = useMemo(() => data?.events || [], [data]);

  if (!unlocked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F4EF] px-5 py-12 text-[#111318]">
        <div className="w-full max-w-md rounded-[24px] border border-zinc-900/[0.09] bg-white p-8 shadow-[0_24px_64px_rgba(17,19,24,0.08)]">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#111318] font-serif text-lg font-medium text-white">
              V
            </div>
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-zinc-500">
              PRIVATE TELEMETRY · ADMIN ONLY
            </span>
          </div>

          <h1 className="mt-5 font-serif text-[30px] font-normal leading-tight tracking-[-0.02em] text-[#111318]">
            Admin Monitor
          </h1>
          <p className="mt-1.5 font-inter text-[13px] leading-relaxed text-zinc-600">
            Enter your server <code className="font-mono text-[12px] text-[#111318]">ADMIN_API_KEY</code> to view live, read-only telemetry. Stored only in this tab&apos;s session memory.
          </p>

          <form onSubmit={handleUnlockSubmit} className="mt-6 space-y-3.5">
            <div>
              <label
                htmlFor="admin-monitor-key"
                className="mb-1.5 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500"
              >
                Admin API Key
              </label>
              <input
                id="admin-monitor-key"
                type="password"
                autoComplete="off"
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  if (authError) setAuthError('');
                }}
                placeholder="Enter ADMIN_API_KEY"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50/75 px-3.5 py-2.5 font-mono text-[13px] text-[#111318] placeholder-zinc-400 transition-colors focus:border-zinc-400 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
              />
            </div>

            {authError && (
              <p role="alert" className="font-inter text-xs text-rose-700">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={unlocking || !keyInput.trim()}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[#111318] px-6 py-2.5 font-inter text-[13px] font-medium text-white transition-[background-color,opacity] hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <span>{unlocking ? 'Verifying…' : 'Unlock Monitor'}</span>
              {!unlocking && <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F4EF] text-[#111318]">
      {/* Sticky Editorial Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-900/[0.08] bg-[#F6F4EF]/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1380px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#111318] font-serif text-[15px] text-white">
              V
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-serif text-[19px] font-normal leading-none tracking-[-0.015em] text-[#111318]">
                  Admin Monitor
                </h1>
                {refreshMs > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-wider text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Live
                  </span>
                )}
              </div>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-500">
                {lastUpdated ? `Last updated ${lastUpdated}` : 'Reading verity_monitor.log'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Auto refresh interval"
              value={refreshMs}
              onChange={(e) => setRefreshMs(Number(e.target.value))}
              className="rounded-full border border-zinc-900/[0.12] bg-white px-3 py-1.5 font-mono text-[11px] text-[#111318] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111318]/20"
            >
              {REFRESH_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Refresh: {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => loadMonitor(adminKey)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-900/[0.12] bg-white px-3 py-1.5 font-inter text-[12px] font-medium text-[#111318] transition-colors hover:bg-zinc-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!events.length}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-900/[0.12] bg-white px-3 py-1.5 font-inter text-[12px] font-medium text-[#111318] transition-colors hover:bg-zinc-100 disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>

            <button
              type="button"
              onClick={handleLock}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111318] px-3.5 py-1.5 font-inter text-[12px] font-medium text-white transition-colors hover:bg-zinc-800"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lock</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1380px] space-y-5 px-4 py-6 sm:px-6">
        {fetchError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 font-inter text-xs text-rose-700"
          >
            {fetchError}
          </div>
        )}

        {/* 6-Card KPI Strip */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {(() => {
            const activeProCount =
              overview.pro_critical_active ??
              proIncidents.filter((inc) => !inc.resolved).length;
            const resolvedProCount =
              overview.pro_critical_resolved ??
              proIncidents.filter((inc) => inc.resolved).length;
            return [
              { label: 'Total Events', value: overview.total_events ?? 0 },
              {
                label: 'Pro Critical',
                value: activeProCount,
                footnote: resolvedProCount > 0 ? `${resolvedProCount} resolved` : '',
                tone: activeProCount > 0 ? 'crimson' : 'emerald',
              },
              {
                label: 'API Key Errors',
                value: overview.api_key_errors ?? 0,
                tone: (overview.api_key_errors ?? 0) > 0 ? 'amber' : 'neutral',
              },
              {
                label: 'Non-Pro High Usage',
                value: overview.non_pro_high_usage ?? 0,
              },
              {
                label: 'Active Users (P/F/A)',
                value: `${overview.distinct_users?.pro ?? 0}/${overview.distinct_users?.free ?? 0}/${overview.distinct_users?.anonymous ?? 0}`,
              },
              {
                label: 'Log Size',
                value: formatBytes(overview.file_size_bytes),
              },
            ];
          })().map((kpi) => (
            <div
              key={kpi.label}
              className={`rounded-2xl border bg-white px-4 py-3.5 ${
                kpi.tone === 'crimson'
                  ? 'border-rose-200 bg-rose-50/40'
                  : kpi.tone === 'amber'
                    ? 'border-amber-200/80'
                    : 'border-zinc-900/[0.08]'
              }`}
            >
              <p className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-zinc-500">
                {kpi.label}
              </p>
              <p
                className={`mt-1 font-serif text-[26px] font-normal leading-none tabular-nums ${
                  kpi.tone === 'crimson'
                    ? 'text-rose-700'
                    : kpi.tone === 'emerald'
                      ? 'text-emerald-700'
                      : kpi.tone === 'amber'
                        ? 'text-amber-700'
                        : 'text-[#111318]'
                }`}
              >
                {kpi.value}
              </p>
              {kpi.footnote && (
                <p className="mt-1 font-mono text-[9.5px] text-zinc-500">
                  {kpi.footnote}
                </p>
              )}
            </div>
          ))}
        </section>

        {/* Priority Pro Critical Incidents Panel */}
        {(() => {
          const activeProIncidents = proIncidents.filter((inc) => !inc.resolved);
          const resolvedProCount =
            overview.pro_critical_resolved ??
            proIncidents.filter((inc) => inc.resolved).length;
          if (activeProIncidents.length > 0) {
            return (
              <section className="rounded-2xl border border-rose-200 bg-white p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-rose-700" aria-hidden="true" />
                    <h2 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-rose-800">
                      Pro Critical Incidents ({activeProIncidents.length})
                    </h2>
                  </div>
                  {activeProIncidents.length > 1 && (
                    <button
                      type="button"
                      disabled={clearingAll}
                      onClick={() =>
                        handleClearAllIncidents(activeProIncidents.map((i) => i.incident_id))
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-3 py-1 font-mono text-[10px] font-medium text-rose-800 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                      <span>{clearingAll ? 'Clearing…' : 'Clear All'}</span>
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  {activeProIncidents.map((inc) => {
                    const isClearing = Boolean(clearingIds[String(inc.incident_id || '').toUpperCase()]);
                    return (
                      <div
                        key={`${inc.incident_id}-${inc.timestamp_ist}`}
                        className="rounded-xl border border-rose-100 bg-rose-50/40 p-3.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="font-semibold text-rose-800">{inc.incident_id}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyIncident(inc.incident_id)}
                              className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-2 py-0.5 text-[10px] text-rose-700 transition-colors hover:bg-rose-50"
                            >
                              {copiedId === inc.incident_id ? (
                                <>
                                  <Check className="h-2.5 w-2.5" /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-2.5 w-2.5" /> Copy
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={isClearing || clearingAll}
                              onClick={() => handleClearIncident(inc.incident_id)}
                              className="inline-flex items-center gap-1 rounded-full border border-zinc-900/[0.14] bg-white px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#111318] transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 disabled:cursor-not-allowed disabled:opacity-55"
                            >
                              <Check className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>{isClearing ? 'Clearing…' : 'Clear'}</span>
                            </button>
                            <span className="text-zinc-500">{inc.timestamp_ist}</span>
                          </div>
                          <span className="font-mono text-[11px] text-zinc-700">{inc.user}</span>
                        </div>
                        <p className="mt-1.5 font-inter text-[12.5px] text-[#111318]">
                          <span className="font-medium">{inc.service}</span> · {inc.where_failed}
                        </p>
                        <p className="mt-1 font-mono text-[10.5px] text-zinc-600 break-words">
                          Chain: {inc.failed_chain}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          }
          return (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 font-mono text-[11px] text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>0 Active Pro Critical Incidents</span>
              </div>
              {resolvedProCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('feed');
                    setLevelFilter('PRO_CRITICAL');
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-zinc-900/[0.1] bg-white px-3 py-1 font-mono text-[10.5px] text-zinc-600 transition-colors hover:border-zinc-400 hover:text-[#111318]"
                >
                  <span>{resolvedProCount} resolved in log</span>
                </button>
              )}
            </div>
          );
        })()}

        {/* Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-900/[0.08] pb-3">
          {[
            { id: 'feed', label: `Live Feed (${events.length})` },
            { id: 'keys', label: `API Key Health (${apiKeyFailures.length})` },
            { id: 'services', label: `Services & Users (${serviceStats.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-full px-4 py-1.5 font-inter text-[12.5px] font-medium transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#111318] text-white'
                  : 'border border-zinc-900/[0.1] bg-white text-zinc-600 hover:text-[#111318]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Live Feed */}
        {activeTab === 'feed' && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {LEVEL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLevelFilter(opt.id)}
                    className={`rounded-full px-3 py-1 font-mono text-[10.5px] transition-colors ${
                      levelFilter === opt.id
                        ? 'bg-[#111318] text-white'
                        : 'border border-zinc-900/[0.09] bg-white text-zinc-600 hover:bg-zinc-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <select
                  aria-label="Filter by user tier"
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value)}
                  className="rounded-full border border-zinc-900/[0.1] bg-white px-3 py-1.5 font-inter text-[12px] text-[#111318]"
                >
                  <option value="ALL">All Tiers</option>
                  <option value="PRO">Pro</option>
                  <option value="FREE">Free</option>
                  <option value="ANONYMOUS">Anonymous</option>
                </select>

                <div className="relative flex-1 sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Incident ID, key, route, user..."
                    className="w-full rounded-full border border-zinc-900/[0.1] bg-white py-1.5 pl-8 pr-3 font-inter text-[12px] text-[#111318] placeholder-zinc-400 focus:border-zinc-400 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-white">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] border-collapse text-left text-[12px]">
                  <thead className="border-b border-zinc-900/[0.08] bg-[#FAF8F4] font-mono text-[10px] uppercase tracking-[0.1em] text-zinc-500">
                    <tr>
                      <th className="w-7 px-3 py-2.5" />
                      <th className="px-3 py-2.5">IST Time</th>
                      <th className="px-3 py-2.5">Level</th>
                      <th className="px-3 py-2.5">User (Plan)</th>
                      <th className="px-3 py-2.5">Service / Key</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Detail / Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {events.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center font-inter text-xs text-zinc-500">
                          No log events match the active filters.
                        </td>
                      </tr>
                    ) : (
                      events.map((ev, idx) => {
                        const rowId = `${ev.timestamp_ist}-${ev.level}-${idx}`;
                        const isOpen = expandedRow === rowId;
                        return (
                          <React.Fragment key={rowId}>
                            <tr
                              onClick={() => setExpandedRow(isOpen ? null : rowId)}
                              className="cursor-pointer transition-colors hover:bg-zinc-50/80"
                            >
                              <td className="px-3 py-2.5 text-zinc-400">
                                {isOpen ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-zinc-600">
                                {ev.timestamp_ist}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <div className="inline-flex items-center gap-1.5">
                                  <span
                                    className={`inline-block rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-medium uppercase ${getLevelBadgeClass(ev.level)}`}
                                  >
                                    {ev.level}
                                  </span>
                                  {ev.level === 'PRO_CRITICAL' && ev.resolved && (
                                    <span className="inline-block rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 font-mono text-[9px] font-medium uppercase text-zinc-600">
                                      Resolved
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-zinc-700">
                                {ev.user}
                              </td>
                              <td className="max-w-[260px] truncate px-3 py-2.5 font-mono text-[11px] text-[#111318]">
                                {ev.service_or_key}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                <span
                                  className={`inline-block rounded-full border px-2 py-0.5 font-mono text-[10px] ${getStatusBadgeClass(ev.status)}`}
                                >
                                  {ev.status}
                                </span>
                              </td>
                              <td className="max-w-[240px] truncate px-3 py-2.5 font-mono text-[11px] text-zinc-600">
                                {ev.detail}
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-[#FAF8F4]">
                                <td colSpan={7} className="px-4 py-3">
                                  {ev.level === 'PRO_CRITICAL' && ev.incident_id && (
                                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-mono text-[10px] text-zinc-500">
                                        {ev.resolved
                                          ? `Resolved ${ev.resolved_at || ''}`.trim()
                                          : 'Active alert in top banner'}
                                      </span>
                                      {ev.resolved ? (
                                        <button
                                          type="button"
                                          disabled={Boolean(restoringIds[String(ev.incident_id).toUpperCase()])}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleRestoreIncident(ev.incident_id);
                                          }}
                                          className="inline-flex items-center gap-1 rounded-full border border-zinc-900/[0.12] bg-white px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#111318] transition-colors hover:bg-zinc-100 disabled:opacity-55"
                                        >
                                          {restoringIds[String(ev.incident_id).toUpperCase()]
                                            ? 'Restoring…'
                                            : 'Restore alert'}
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={Boolean(clearingIds[String(ev.incident_id).toUpperCase()])}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleClearIncident(ev.incident_id);
                                          }}
                                          className="inline-flex items-center gap-1 rounded-full border border-zinc-900/[0.12] bg-white px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#111318] transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-55"
                                        >
                                          <Check className="h-2.5 w-2.5" aria-hidden="true" />
                                          <span>
                                            {clearingIds[String(ev.incident_id).toUpperCase()]
                                              ? 'Clearing…'
                                              : 'Clear'}
                                          </span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                  <pre className="whitespace-pre-wrap break-all rounded-lg border border-zinc-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-zinc-700">
                                    {ev.raw_line}
                                  </pre>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* Tab 2: API Key Health */}
        {activeTab === 'keys' && (
          <section className="overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] border-collapse text-left text-[12px]">
                <thead className="border-b border-zinc-900/[0.08] bg-[#FAF8F4] font-mono text-[10px] uppercase tracking-[0.1em] text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Key / Provider</th>
                    <th className="px-4 py-2.5">Failures</th>
                    <th className="px-4 py-2.5">HTTP Statuses</th>
                    <th className="px-4 py-2.5">Exact Stage</th>
                    <th className="px-4 py-2.5">Top Reason</th>
                    <th className="px-4 py-2.5">Last Failed (IST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {apiKeyFailures.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center font-inter text-xs text-zinc-500">
                        Zero API key failures recorded.
                      </td>
                    </tr>
                  ) : (
                    apiKeyFailures.map((row) => (
                      <tr
                        key={`${row.key_env}-${row.provider}`}
                        className={row.count >= 5 ? 'bg-amber-50/35' : ''}
                      >
                        <td className="px-4 py-3 font-mono text-[11.5px] font-medium text-[#111318]">
                          <div>{row.key_env}</div>
                          <div className="text-[10.5px] font-normal text-zinc-500">{row.provider}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                              row.count >= 5
                                ? 'border-amber-300 bg-amber-100 text-amber-900'
                                : 'border-zinc-200 bg-zinc-50 text-zinc-700'
                            }`}
                          >
                            {row.count}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-zinc-600">
                          {Object.entries(row.statuses || {})
                            .map(([k, v]) => `${k}: ${v}`)
                            .join(', ')}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-zinc-700">
                          {(row.stages || []).join(', ')}
                        </td>
                        <td className="max-w-[220px] truncate px-4 py-3 font-mono text-[11px] text-zinc-600">
                          {row.top_reason}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-zinc-600">
                          {row.last_failed_ist}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 3: Services & Users */}
        {activeTab === 'services' && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <section className="overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-white lg:col-span-2">
              <div className="border-b border-zinc-900/[0.08] bg-[#FAF8F4] px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">
                By Service / Route
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="border-b border-zinc-100 font-mono text-[10px] uppercase tracking-[0.08em] text-zinc-400">
                    <tr>
                      <th className="px-4 py-2">Service / Route</th>
                      <th className="px-4 py-2 text-right">Calls</th>
                      <th className="px-4 py-2 text-right">2xx</th>
                      <th className="px-4 py-2 text-right">4xx/5xx</th>
                      <th className="px-4 py-2 text-right">Avg ms</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 font-mono text-[11px]">
                    {serviceStats.map((s) => (
                      <tr key={`${s.service}-${s.route}`}>
                        <td className="px-4 py-2.5 text-[#111318]">
                          <span className="font-medium">{s.service}</span>{' '}
                          <span className="text-zinc-500">{s.route}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-[#111318]">{s.calls}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">{s.ok_2xx}</td>
                        <td
                          className={`px-4 py-2.5 text-right tabular-nums ${
                            s.err_4xx_5xx > 0 ? 'font-semibold text-amber-700' : 'text-zinc-400'
                          }`}
                        >
                          {s.err_4xx_5xx}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-zinc-600">{s.avg_latency_ms}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-zinc-900/[0.08] bg-white">
              <div className="border-b border-zinc-900/[0.08] bg-[#FAF8F4] px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">
                By Active User
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="border-b border-zinc-100 font-mono text-[10px] uppercase tracking-[0.08em] text-zinc-400">
                    <tr>
                      <th className="px-4 py-2">User (Masked)</th>
                      <th className="px-4 py-2 text-right">Reqs</th>
                      <th className="px-4 py-2">Top</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 font-mono text-[11px]">
                    {userStats.map((u) => (
                      <tr key={u.user}>
                        <td className="px-4 py-2.5 text-[#111318]">
                          <div>{u.user}</div>
                          <div className="text-[9.5px] text-zinc-400">{u.last_active_ist}</div>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-[#111318]">{u.requests}</td>
                        <td className="px-4 py-2.5 text-zinc-600">{u.top_service}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
