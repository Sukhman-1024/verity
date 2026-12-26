import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import PlatformGlyph from './PlatformGlyph';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';
const FIREWORK_COLORS = ['#4285F4', '#6366F1', '#34A853', '#FBBF24'];

const PLATFORM_NAMES = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  reddit: 'Reddit',
  twitter: 'X / Twitter',
  x: 'X / Twitter',
};

function MicroFireworksCanvas({ active }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!active) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return undefined;

    const rect = canvas.getBoundingClientRect();
    const width = rect.width || 480;
    const height = rect.height || 220;
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bursts = [
      { delay: 0, cx: width * 0.25, cy: height * 0.34, count: 24 },
      { delay: 180, cx: width * 0.72, cy: height * 0.28, count: 26 },
      { delay: 380, cx: width * 0.5, cy: height * 0.24, count: 28 },
    ];

    const sparks = [];
    bursts.forEach((b) => {
      for (let i = 0; i < b.count; i += 1) {
        const angle = (Math.PI * 2 * i) / b.count + (i % 3) * 0.08;
        const speed = 1.4 + (i % 5) * 0.55;
        sparks.push({
          delay: b.delay,
          x: b.cx,
          y: b.cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.5,
          radius: 1.4 + (i % 3) * 0.55,
          color: FIREWORK_COLORS[i % FIREWORK_COLORS.length],
          spawned: false,
          life: 0,
          maxLife: 1100 + (i % 4) * 160,
        });
      }
    });

    const startTime = performance.now();
    let lastTime = startTime;
    let rafId = null;

    const tick = (now) => {
      const totalElapsed = now - startTime;
      const dt = Math.min(32, Math.max(1, now - lastTime));
      lastTime = now;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      let aliveCount = 0;
      for (let i = 0; i < sparks.length; i += 1) {
        const sp = sparks[i];
        if (totalElapsed < sp.delay) {
          aliveCount += 1;
          continue;
        }
        sp.life += dt;
        if (sp.life >= sp.maxLife) continue;

        aliveCount += 1;
        const step = dt / 16.67;
        sp.vx *= 0.975;
        sp.vy = sp.vy * 0.975 + 0.045 * step;
        sp.x += sp.vx * step;
        sp.y += sp.vy * step;

        const progress = sp.life / sp.maxLife;
        const alpha = Math.max(0, 1 - progress * progress);

        ctx.globalAlpha = alpha;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.radius * (1 - progress * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (totalElapsed < 2200 && aliveCount > 0) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [active]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-20 h-56 w-full"
    />
  );
}

export default function CreatorCredibilityModal({
  isOpen,
  audit,
  onClose,
  onExploreTop500,
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [stage, setStage] = useState('initial'); // 'initial' | 'checking' | 'revealed'
  const [ringAnimated, setRingAnimated] = useState(false);
  const revealTimerRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !audit) return undefined;

    setStage('initial');
    setRingAnimated(false);
    setError(null);
    setLoading(true);

    const controller = new AbortController();
    fetch(`${API_BASE_URL}/api/creator-credibility`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        creator: audit.creatorHandle || 'Creator',
        platform: audit.sourcePlatformLabel || audit.sourceType || 'youtube',
        video_reliability_score: Math.round(audit?.finalVerdict?.score ?? 70),
        promo_percentage: Math.round(audit?.promoShare?.percentage ?? 0),
        disclosure_status: audit?.disclosure?.status || 'Unknown',
      }),
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json?.detail || 'Unable to check creator credibility.');
        }
        setData(json);
        window.requestAnimationFrame(() => setRingAnimated(true));
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Unable to reach creator credibility service.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, [isOpen, audit]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleCompareClick = () => {
    if (stage !== 'initial' || !data) return;
    setStage('checking');
    revealTimerRef.current = window.setTimeout(() => {
      setStage('revealed');
    }, 650);
  };

  const score = Math.max(0, Math.min(100, Math.round(data?.credibility_score ?? 0)));
  const videoScore = Number(data?.video_reliability_score ?? audit?.finalVerdict?.score ?? 0);
  const showUnlistedWarning = !data?.in_top_500 && Math.max(score, videoScore) <= 70;
  const scoreBarColor =
    score > 70 ? 'bg-emerald-500' : score >= 45 ? 'bg-amber-500' : 'bg-rose-500';
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const ringOffset = circumference - ((ringAnimated ? score : 0) / 100) * circumference;
  const ringColor = score > 70 ? '#10B981' : score >= 45 ? '#F59E0B' : '#F43F5E';

  const platformKey = data?.platform || (audit?.sourceType === 'x' ? 'twitter' : audit?.sourceType) || 'youtube';
  const glyphId = platformKey === 'twitter' ? 'x' : platformKey;
  const platformDisplay = PLATFORM_NAMES[platformKey] || 'Social Media';

  const delta = data?.delta_from_video ?? 0;
  const deltaLabel = delta >= 0 ? `+${delta}` : `${delta}`;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="creator-credibility-title"
      data-lenis-prevent
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-[#F6F4EF]/65 p-4 backdrop-blur-[5px] transition-opacity duration-200"
    >
      <div className="animate-fade-slide-in relative w-full max-w-[540px] overflow-hidden rounded-3xl border border-black/[0.09] bg-[#FFFEFA] p-7 shadow-[0_24px_70px_-18px_rgba(17,19,24,0.22)] backdrop-blur-md before:pointer-events-none before:absolute before:inset-x-8 before:top-0 before:z-30 before:h-px before:bg-gradient-to-r before:from-transparent before:via-zinc-400/35 before:to-transparent sm:p-8">
        {/* Subtle Retina Canvas Micro-Fireworks on Top 500 Confirmation */}
        <MicroFireworksCanvas active={stage === 'revealed' && Boolean(data?.in_top_500)} />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close creator credibility modal"
          className="absolute right-4 top-4 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-zinc-200/80 text-zinc-500 transition-[background-color,color,transform] duration-150 hover:bg-zinc-100 hover:text-[#111318] active:scale-[0.96] sm:right-5 sm:top-5 sm:h-8 sm:w-8"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        {/* Header */}
        <div className="relative z-10 pr-10">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-100/80 px-2.5 py-0.5 text-[11px] font-medium text-zinc-700">
            <PlatformGlyph id={glyphId} className="h-3 w-3" />
            <span>{platformDisplay}</span>
          </div>

          <h2
            id="creator-credibility-title"
            className="mt-2.5 font-serif text-[26px] font-normal leading-[1.15] tracking-[-0.02em] text-[#111318] sm:text-[28px]"
          >
            {data?.matched_name || audit?.creatorHandle || 'Creator Credibility'}
          </h2>
          <p className="mt-0.5 font-mono text-xs text-zinc-500">
            {data?.matched_handle || audit?.creatorHandle}
            {data?.category ? ` · ${data.category}` : ''}
            {data?.followers_label ? ` · ${data.followers_label} reach` : ''}
          </p>
        </div>

        {/* Body */}
        <div className="relative z-10 mt-6">
          {loading ? (
            <div className="flex items-center justify-center gap-2.5 py-12 text-xs font-medium text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Evaluating creator track record…</span>
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-xs text-rose-700">
              {error}
            </div>
          ) : data ? (
            <div className="space-y-5">
              {/* Score Dial + Video Comparison Chip */}
              <div className="flex flex-col items-center gap-5 rounded-2xl border border-zinc-200/80 bg-zinc-50/75 p-5 sm:flex-row">
                <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
                  <svg className="h-24 w-24 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
                    <circle
                      cx="40"
                      cy="40"
                      r={radius}
                      fill="none"
                      strokeWidth="5"
                      className="stroke-zinc-200/80"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r={radius}
                      fill="none"
                      stroke={ringColor}
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={ringOffset}
                      className="transition-[stroke-dashoffset] duration-700 ease-out"
                    />
                  </svg>
                  <div className="absolute flex flex-col items-center">
                    <span className="font-mono text-lg font-bold tabular-nums leading-none text-[#111318]">
                      {score}
                    </span>
                    <span className="mt-0.5 font-mono text-[9.5px] text-zinc-400">
                      / 100
                    </span>
                  </div>
                </div>

                <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
                  <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-400">
                    CREATOR CREDIBILITY SCORE
                  </p>
                  <p className="text-[13.5px] leading-relaxed text-zinc-600">
                    Estimated creator reliability across disclosures, promotional density, and factual accuracy.
                  </p>
                  <div className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-zinc-200/90 bg-white px-3 py-1 font-mono text-[11px] tabular-nums text-zinc-700">
                    <span>Video Score: {data.video_reliability_score}</span>
                    <span className="text-zinc-300">•</span>
                    <span>
                      Creator Est: <strong>{score}</strong> ({deltaLabel})
                    </span>
                  </div>
                </div>
              </div>

              {/* Initial CTA or Checking Transition or Comparison Reveal */}
              {stage === 'initial' && (
                <button
                  type="button"
                  onClick={handleCompareClick}
                  className="group inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[#111318] px-6 py-3 text-[13.5px] font-medium text-white shadow-sm transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.985]"
                >
                  <Sparkles className="h-4 w-4 transition-transform duration-300 group-hover:scale-110" aria-hidden="true" />
                  <span>Compare with Verity Top 500</span>
                </button>
              )}

              {stage === 'checking' && (
                <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 py-4 text-xs font-medium text-zinc-600">
                  <Loader2 className="h-4 w-4 animate-spin text-[#4285F4]" />
                  <span className="font-mono text-[11px] uppercase tracking-wider">
                    Cross-referencing Verity Top 500…
                  </span>
                </div>
              )}

              {stage === 'revealed' && (
                <div className="animate-fade-slide-in space-y-4">
                  {data.in_top_500 ? (
                    <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/[0.08] via-indigo-500/[0.05] to-transparent p-5">
                      <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-emerald-700">
                        <Award className="h-3 w-3" />
                        <span>VERITY TOP 500 • RANK {data.rank_label}</span>
                      </div>

                      <h3 className="mt-2.5 font-serif text-[23px] font-normal leading-tight text-[#111318]">
                        Credible Creator Confirmed.
                      </h3>
                      <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-600">
                        Ranked {data.rank_label} on {platformDisplay} with a {score}/100 Credibility Rating — verified against the Verity Top 500 index.
                      </p>

                      {data.filter_breakdown && (
                        <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[10.5px]">
                          <span className="rounded-full border border-zinc-200/80 bg-white/80 px-2.5 py-0.5 text-zinc-700">
                            Low Promo: {data.filter_breakdown.promo_filter_score}
                          </span>
                          <span className="rounded-full border border-zinc-200/80 bg-white/80 px-2.5 py-0.5 text-zinc-700">
                            Low Hype: {data.filter_breakdown.hype_filter_score}
                          </span>
                          <span className="rounded-full border border-zinc-200/80 bg-white/80 px-2.5 py-0.5 text-zinc-700">
                            Accuracy: {data.filter_breakdown.accuracy_filter_score}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : showUnlistedWarning ? (
                    <div className="rounded-2xl border border-zinc-200/90 bg-zinc-50/80 p-5">
                      <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-300/80 bg-white px-2.5 py-0.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-700">
                        <span>INSUFFICIENT SAMPLE</span>
                      </div>

                      <h3 className="mt-2.5 font-serif text-[23px] font-normal leading-tight text-[#111318]">
                        Insufficient Audited Sample.
                      </h3>
                      <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-600">
                        Fewer than 5 publicly audited posts are available for this creator. Metrics reflect deterministic analysis of public posts published in good faith for consumer awareness (BNS Section 356 due-care standard). An open right of reply is available via our correction form.
                      </p>
                    </div>
                  ) : null}

                  {/* Mini Visual Comparison Bar: This Creator vs Platform Top 500 Average */}
                  <div className="space-y-2.5 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-4">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="text-zinc-600">
                          {data.in_top_500 ? 'This Creator' : 'Creator Est. Score'}
                        </span>
                        <span className="font-semibold text-[#111318]">
                          {score}/100
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
                        <div
                          style={{ transform: `scaleX(${Math.max(0, Math.min(1, score / 100))})` }}
                          className={`h-full w-full origin-left rounded-full transition-transform duration-700 ease-out ${scoreBarColor}`}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="text-zinc-500">
                          {platformDisplay} Top 500 Average
                        </span>
                        <span className="font-semibold text-zinc-700">
                          {data.platform_top_avg}/100
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
                        <div
                          style={{
                            transform: `scaleX(${Math.max(
                              0,
                              Math.min(1, (data.platform_top_avg || 0) / 100)
                            )})`,
                          }}
                          className="h-full w-full origin-left rounded-full bg-zinc-500 transition-transform duration-700 ease-out"
                        />
                      </div>
                    </div>
                  </div>

                  {!data.in_top_500 && onExploreTop500 && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onExploreTop500(platformKey);
                      }}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full border border-zinc-200/90 bg-zinc-50/90 px-5 py-2.5 text-xs font-medium text-[#111318] transition-[background-color,border-color,transform] duration-150 hover:border-zinc-300 hover:bg-zinc-100 active:scale-[0.985] sm:min-h-0"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Explore Verity Top 500 →</span>
                    </button>
                  )}

                  {data.in_top_500 && (
                    <div className="flex items-center justify-center gap-1.5 text-xs text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Verified in Verity Tech Index</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}
