import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, Loader2 } from 'lucide-react';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

export default function AsciDraftCheckCard() {
  const [caption, setCaption] = useState('');
  const [durationSec, setDurationSec] = useState('30');
  const [overlaySec, setOverlaySec] = useState('10');
  const [isAiPersona, setIsAiPersona] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handleRunCheck = async () => {
    setLoading(true);
    setError('');
    try {
      const resp = await fetch(`${API_BASE_URL}/api/asci-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caption,
          duration_seconds: Number(durationSec) || 0,
          overlay_duration_seconds: overlaySec === '' ? null : Number(overlaySec),
          is_virtual_influencer: isAiPersona,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.detail || `ASCI check failed (${resp.status})`);
      setResult(data);
    } catch (err) {
      setError(err?.message || 'Unable to run ASCI draft check.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-3 rounded-2xl border border-zinc-200/90 bg-white p-4 text-left text-[#111318] shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-600">
          ASCI 2025/2026 Draft Compliance Check
        </p>
      </div>

      <div className="mt-3 space-y-2.5">
        <textarea
          rows={2}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="Paste draft caption (lines 1–2 checked for #Ad / #Sponsored)..."
          aria-label="Draft caption for ASCI check"
          className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-[#111318] placeholder:text-zinc-500 focus:border-zinc-400 focus:bg-white focus:outline-none"
        />
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5 text-zinc-700">
            <span>Duration (s)</span>
            <input
              type="number"
              min="0"
              value={durationSec}
              onChange={(e) => setDurationSec(e.target.value)}
              className="w-16 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs tabular-nums"
            />
          </label>
          <label className="flex items-center gap-1.5 text-zinc-700">
            <span>Overlay (s)</span>
            <input
              type="number"
              min="0"
              value={overlaySec}
              onChange={(e) => setOverlaySec(e.target.value)}
              className="w-16 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs tabular-nums"
            />
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 text-zinc-700">
            <input
              type="checkbox"
              checked={isAiPersona}
              onChange={(e) => setIsAiPersona(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#111318]"
            />
            <span>AI / virtual persona</span>
          </label>
          <button
            type="button"
            onClick={handleRunCheck}
            disabled={loading}
            className="ml-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#111318] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            <span>Check Draft</span>
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-xs text-rose-700">
          {error}
        </p>
      )}

      {result && (
        <div className="mt-3 space-y-2 border-t border-zinc-200/80 pt-3">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-800">
            Overall: {result.overall_status}
          </p>
          <ul className="space-y-1.5 text-xs">
            {(result.checks || []).map((c, idx) => (
              <li key={`${c.rule}-${idx}`} className="flex items-start gap-2 text-zinc-700">
                {c.status === 'pass' ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
                ) : c.status === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-700" aria-hidden="true" />
                )}
                <span>{c.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
