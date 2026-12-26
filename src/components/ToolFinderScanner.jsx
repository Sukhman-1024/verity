import React, { useEffect, useState } from 'react';
import { Compass } from 'lucide-react';

const SCANNER_MESSAGES = [
  'Scanning this reel strictly to extract the useful tool or resource you actually need…',
  "You don't need to comment on every reel or follow every creator just to get their new agent or tool.",
  'Filtering out 99% engagement bait — verifying real GitHub repos, cloud features, and direct links.',
  'Cross-checking the live web so you get the exact source or the closest free alternative.',
];

export default function ToolFinderScanner({ progress = 8, stepLabel = 'Scanning signal…' }) {
  const [msgIndex, setMsgIndex] = useState(0);
  const [msgVisible, setMsgVisible] = useState(true);
  const [isHidden, setIsHidden] = useState(
    () => typeof document !== 'undefined' && Boolean(document.hidden)
  );

  useEffect(() => {
    const onVisibilityChange = () => {
      setIsHidden(Boolean(document.hidden));
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    if (isHidden) return undefined;
    let fadeTimeout = null;
    const interval = window.setInterval(() => {
      setMsgVisible(false);
      fadeTimeout = window.setTimeout(() => {
        setMsgIndex((prev) => (prev + 1) % SCANNER_MESSAGES.length);
        setMsgVisible(true);
      }, 280);
    }, 3200);

    return () => {
      window.clearInterval(interval);
      if (fadeTimeout !== null) window.clearTimeout(fadeTimeout);
    };
  }, [isHidden]);

  const pct = Math.max(4, Math.min(100, Math.round(Number(progress) || 0)));

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative mx-auto w-full max-w-xl overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] p-7 text-zinc-100 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.85)] backdrop-blur-md sm:p-8"
    >
      {/* Subtle horizontal light-sweep bar */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden bg-white/[0.08]"
      >
        <div
          className={`tf-scan-sweep h-full w-1/3 bg-gradient-to-r from-transparent via-white/80 to-transparent ${
            isHidden ? 'tf-anim-paused' : ''
          }`}
        />
      </div>

      {/* Header row with concentric signal ring + 1 / 100 indicator */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.04]">
            <span
              aria-hidden="true"
              className={`tf-signal-ring absolute inset-0 rounded-full border border-white/25 ${
                isHidden ? 'tf-anim-paused' : ''
              }`}
            />
            <Compass className="h-4 w-4 text-white" strokeWidth={1.8} aria-hidden="true" />
          </div>
          <div>
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-zinc-400">
              AI Tool Finder · Extracting
            </p>
            <p className="mt-0.5 font-inter text-[13px] font-medium text-zinc-100">
              {stepLabel || 'Scanning this reel…'}
            </p>
          </div>
        </div>

        <div className="shrink-0 text-right">
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
            1 / 100
          </p>
          <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-white">
            {pct}%
          </p>
        </div>
      </div>

      {/* Progress track (pure transform scaleX GPU animation) */}
      <div className="mt-6 h-[3px] w-full overflow-hidden rounded-full bg-white/[0.08]">
        <div
          className="h-full w-full origin-left rounded-full bg-white transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>

      {/* Rotating editorial copy */}
      <p
        className={`mt-5 min-h-[44px] font-inter text-[13.5px] leading-[1.6] text-zinc-400 transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          msgVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {SCANNER_MESSAGES[msgIndex]}
      </p>
    </div>
  );
}
