import React from 'react';

export default function LoadingPipeline({
  progress = 0,
  stepLabel = 'Starting audit job...',
}) {
  const clampedPct = Math.max(0, Math.min(100, Math.round(progress)));
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference - (clampedPct / 100) * circumference;

  return (
    <section
      aria-live="polite"
      className="relative mx-auto w-full max-w-4xl overflow-hidden rounded-[28px] border border-black/[0.08] bg-white shadow-[0_8px_30px_rgba(17,19,24,0.05)] before:pointer-events-none before:absolute before:inset-x-8 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-zinc-400/35 before:to-transparent"
    >
      <div className="flex items-center justify-between gap-4 px-6 py-5">
        <div className="flex items-center gap-4">
          {/* Circular % Progress Ring */}
          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
            <svg className="h-12 w-12 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
              <circle
                cx="22"
                cy="22"
                r={radius}
                fill="none"
                strokeWidth="3"
                className="stroke-[#F1F3F4]"
              />
              <circle
                cx="22"
                cy="22"
                r={radius}
                fill="none"
                stroke="#FF7A45"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeOffset}
                className="transition-all duration-500 ease-out"
              />
            </svg>
            <span className="absolute font-mono text-[11px] font-semibold tabular-nums text-[#111318]">
              {clampedPct}%
            </span>
          </div>

          <div>
            <p className="text-sm font-semibold text-[#111318]">{stepLabel}</p>
            <p className="mt-0.5 text-xs text-[#5F6368]">
              Extracting frames, analyzing transcript, and verifying claims
            </p>
          </div>
        </div>

        <span className="hidden rounded-full border border-zinc-200 bg-[#F8F9FA] px-3 py-1 font-mono text-xs font-medium tabular-nums text-[#111318] sm:inline-block">
          {clampedPct}%
        </span>
      </div>

      {/* Smooth progress bar */}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clampedPct}
        className="h-1 w-full bg-[#F1F3F4]"
      >
        <div
          className="h-full bg-gradient-to-r from-[#FF7A45] via-[#F59E0B] to-[#6366F1] transition-all duration-500 ease-out"
          style={{ width: `${clampedPct}%` }}
        />
      </div>
    </section>
  );
}
