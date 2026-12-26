import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Cloud, Cpu, Github, Zap } from 'lucide-react';

const VERIFIED_PAYLOADS = [
  {
    endpoint: 'github.com/cloudflare/cloudflared',
    subtitle: 'Secure local-to-edge HTTPS tunnel daemon',
    badge: 'EXACT MATCH',
    Icon: Github,
  },
  {
    endpoint: 'developers.cloudflare.com/workers',
    subtitle: 'Serverless edge runtime with 100k req/day free',
    badge: 'FREE TIER',
    Icon: Cloud,
  },
  {
    endpoint: 'github.com/ollama/ollama',
    subtitle: 'Run open-weight LLMs locally in one command',
    badge: 'OPEN SOURCE',
    Icon: Cpu,
  },
  {
    endpoint: 'aws.amazon.com/lambda',
    subtitle: 'Event-driven compute · 1M free requests/month',
    badge: 'FREE TIER',
    Icon: Zap,
  },
];

// 9 graceful cubic bezier waveguides converging from far-left edge (0, y) into (600, 120)
const WAVEGUIDES = [
  { id: 'w1', d: 'M0,16 C180,16 320,120 600,120', dur: '3.6s', delay: '0s', keep: false },
  { id: 'w2', d: 'M0,42 C200,42 350,120 600,120', dur: '3.1s', delay: '0.6s', keep: false },
  { id: 'w3', d: 'M0,68 C220,68 380,120 600,120', dur: '2.8s', delay: '1.1s', keep: false },
  { id: 'w4', d: 'M0,94 C240,94 400,120 600,120', dur: '3.4s', delay: '0.3s', keep: false },
  { id: 'w5', d: 'M0,120 C240,120 420,120 600,120', dur: '2.6s', delay: '0.9s', keep: true },
  { id: 'w6', d: 'M0,146 C240,146 400,120 600,120', dur: '3.3s', delay: '1.5s', keep: false },
  { id: 'w7', d: 'M0,172 C220,172 380,120 600,120', dur: '2.9s', delay: '0.4s', keep: false },
  { id: 'w8', d: 'M0,198 C200,198 350,120 600,120', dur: '3.5s', delay: '1.3s', keep: false },
  { id: 'w9', d: 'M0,224 C180,224 320,120 600,120', dur: '3.8s', delay: '0.8s', keep: false },
];

const NOISE_TAGS = [
  { label: 'COMMENT_BAIT', top: '20%', delay: '0s', dur: '5.2s' },
  { label: 'FOLLOW_GATE', top: '50%', delay: '1.7s', dur: '4.8s' },
  { label: 'DM_FUNNEL', top: '80%', delay: '3.1s', dur: '5.5s' },
];

export default function SignalSieveVisual({ paused = false }) {
  const [payloadIdx, setPayloadIdx] = useState(0);
  const [payloadVisible, setPayloadVisible] = useState(true);
  const [tabHidden, setTabHidden] = useState(
    () => typeof document !== 'undefined' && Boolean(document.hidden)
  );

  useEffect(() => {
    const onVis = () => setTabHidden(Boolean(document.hidden));
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (paused || tabHidden) return undefined;
    let swapTimer = null;
    const interval = window.setInterval(() => {
      setPayloadVisible(false);
      swapTimer = window.setTimeout(() => {
        setPayloadIdx((prev) => (prev + 1) % VERIFIED_PAYLOADS.length);
        setPayloadVisible(true);
      }, 240);
    }, 4000);
    return () => {
      window.clearInterval(interval);
      if (swapTimer !== null) window.clearTimeout(swapTimer);
    };
  }, [paused, tabHidden]);

  const current = VERIFIED_PAYLOADS[payloadIdx];
  const PayloadIcon = current.Icon;
  const animPaused = paused || tabHidden;

  return (
    <div className="tf-pipeline-enter grid h-full w-full grid-cols-1 items-center gap-6 lg:h-[256px] lg:grid-cols-[1fr_auto_1fr] lg:gap-0">
      {/* LEFT ZONE: 9 Wide Converging SVG Waveguides (strictly clipped before aperture) */}
      <div className="relative hidden h-[240px] w-full overflow-hidden lg:block">
        <svg
          viewBox="0 0 600 240"
          preserveAspectRatio="none"
          className="h-full w-full"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="tfWaveFade" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="rgba(255,255,255,0)" />
              <stop offset="18%" stopColor="rgba(255,255,255,0.09)" />
              <stop offset="86%" stopColor="rgba(255,255,255,0.16)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.32)" />
            </linearGradient>
            <linearGradient id="tfPulseFade" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="rgba(255,255,255,0)" />
              <stop offset="45%" stopColor="rgba(186,230,253,0.7)" />
              <stop offset="92%" stopColor="rgba(255,255,255,0.9)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0)" />
            </linearGradient>
          </defs>

          {WAVEGUIDES.map((w) => (
            <g key={w.id}>
              <path
                d={w.d}
                fill="none"
                stroke="url(#tfWaveFade)"
                strokeWidth={w.keep ? 1.1 : 0.75}
              />
              <path
                d={w.d}
                fill="none"
                stroke="url(#tfPulseFade)"
                strokeWidth={w.keep ? 1.5 : 1}
                strokeDasharray="64 620"
                className={animPaused ? 'tf-anim-paused' : 'tf-waveguide-pulse'}
                style={{
                  animationDuration: w.dur,
                  animationDelay: w.delay,
                }}
              />
            </g>
          ))}
        </svg>

        {/* 3 crisp Geist Mono micro-tags drifting inward & fading strictly BEFORE aperture */}
        {NOISE_TAGS.map((tag) => (
          <span
            key={tag.label}
            aria-hidden="true"
            style={{
              top: tag.top,
              animationDuration: tag.dur,
              animationDelay: tag.delay,
            }}
            className={`pointer-events-none absolute left-0 -translate-y-1/2 rounded-[4px] border border-white/[0.06] bg-[#0B0D11]/90 px-1.5 py-0.5 font-mono text-[9.5px] font-medium tracking-[0.04em] text-zinc-500 ${
              animPaused ? 'tf-anim-paused' : 'tf-noise-tag-drift'
            }`}
          >
            {tag.label}
          </span>
        ))}
      </div>

      {/* CENTER ZONE: Machined Optical Aperture Slit (unboxed 1:100 axis label + focal diamond) */}
      <div
        aria-hidden="true"
        className="relative mx-auto hidden h-[240px] w-[44px] shrink-0 flex-col items-center justify-center lg:flex"
      >
        <span className="mb-2 font-mono text-[9.5px] font-medium tracking-[0.08em] text-zinc-500">
          1:100
        </span>
        {/* Top calibration tick */}
        <span className="h-px w-[6px] bg-white/30" />
        {/* Razor-sharp 1px vertical luminous gradient slit */}
        <div className="relative flex h-[190px] w-px items-center justify-center bg-gradient-to-b from-white/[0.08] via-white/70 to-white/[0.08]">
          {/* Sharp 6px white optical focal diamond at exact convergence point */}
          <span className="h-[6px] w-[6px] rotate-45 bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)]" />
        </div>
        {/* Bottom calibration tick */}
        <span className="h-px w-[6px] bg-white/30" />
      </div>

      {/* RIGHT ZONE: Horizontal 1px Output Trace + Top-Lit Machined Developer Payload Panel */}
      <div className="flex w-full items-center justify-center lg:justify-start">
        {/* Crisp horizontal 1px output signal trace beam */}
        <div
          aria-hidden="true"
          className="relative hidden h-px flex-1 overflow-hidden bg-gradient-to-r from-white/55 via-white/20 to-white/30 lg:block lg:max-w-[96px]"
        >
          <div
            className={`tf-trace-packet h-full w-10 bg-gradient-to-r from-transparent via-white to-transparent ${
              animPaused ? 'tf-anim-paused' : ''
            }`}
          />
        </div>

        {/* Left-edge connector node */}
        <span
          aria-hidden="true"
          className="hidden h-[5px] w-[5px] shrink-0 rounded-full border border-white/50 bg-[#050608] lg:block"
        />

        {/* Metallic top-lit hairline shell */}
        <div className="w-full max-w-[460px] rounded-[10px] bg-gradient-to-b from-white/[0.18] via-white/[0.06] to-white/[0.02] p-[1px] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)]">
          <div className="overflow-hidden rounded-[9px] bg-[#090B0F]">
            {/* Top instrument bar */}
            <div className="flex items-center justify-between border-b border-white/[0.06] bg-white/[0.015] px-4 py-2">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`h-[5px] w-[5px] shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] ${
                    animPaused ? 'tf-anim-paused' : 'tf-signal-dot-pulse'
                  }`}
                />
                <span className="font-mono text-[10px] font-medium tracking-[0.06em] text-zinc-300">
                  200 OK · DIRECT SOURCE
                </span>
              </div>
              <span className="font-mono text-[10px] font-medium tracking-[0.06em] text-emerald-400/90">
                {current.badge}
              </span>
            </div>

            {/* Main payload row */}
            <div
              className={`flex items-center gap-3.5 px-4 py-4 transition-[opacity,transform] duration-250 ease-out motion-reduce:transition-none ${
                payloadVisible ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0'
              }`}
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border border-white/[0.08] bg-white/[0.04] text-zinc-200">
                <PayloadIcon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1 text-left">
                <p className="truncate font-mono text-[12.5px] font-medium tracking-[-0.01em] text-white">
                  {current.endpoint}
                </p>
                <p className="mt-0.5 truncate text-[12px] tracking-[-0.01em] text-zinc-400">
                  {current.subtitle}
                </p>
              </div>
              <ArrowUpRight
                className="h-4 w-4 shrink-0 text-zinc-500"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
