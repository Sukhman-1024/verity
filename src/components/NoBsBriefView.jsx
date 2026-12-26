import React from 'react';
import { AlertTriangle, CheckCircle2, MessageSquare, ShieldAlert, Sparkles, XCircle } from 'lucide-react';
import SpotlightSurface from './SpotlightSurface';
import {
  getSponsorTypeMeta,
  normalizeSponsorWindows,
  resolveDisclosureTone,
} from '../utils/verdictSemantics';

/**
 * "No-BS Brief" (Stripped Reality View) — isolates commercial scripts & affiliate funnels
 * on one side while distilling pure verifiable takeaways on the other.
 */
export default function NoBsBriefView({ audit, onAskFollowUp }) {
  const promoPct = Math.max(0, Math.min(100, Math.round(audit?.promoShare?.percentage ?? 0)));
  const signalPct = 100 - promoPct;
  const claims = Array.isArray(audit?.claims) ? audit.claims : [];
  const redFlags = Array.isArray(audit?.redFlags) ? audit.redFlags : [];
  const sponsorWindows = normalizeSponsorWindows(audit);
  const disclosureTone = resolveDisclosureTone(audit?.disclosure?.status, audit?.disclosure?.variant);
  const isUndisclosedPromo = disclosureTone === 'danger';

  const verifiedClaims = claims.filter((c) => c.verdict === 'Verified');
  const cautionedClaims = claims.filter((c) => c.verdict !== 'Verified');
  const hasPromo = promoPct > 0 || audit?.disclosure?.status !== '100% Organic';

  return (
    <div className="animate-fade-slide-in space-y-5">
      {/* Signal-to-Fluff Split Header */}
      <SpotlightSurface className="rounded-3xl p-6 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-[#C2410C]">
              STRIPPED REALITY BRIEF · SPONSOR &amp; HYPE REMOVED
            </span>
            <h3 className="mt-2 font-serif text-2xl font-normal tracking-[-0.02em] text-[#111318] sm:text-3xl">
              What’s actually real in this post.
            </h3>
          </div>
          <div className="flex items-baseline gap-2 font-mono text-xs tabular-nums">
            <span className="text-zinc-500">SIGNAL RATIO</span>
            <span className="font-serif text-2xl text-[#111318]">{signalPct}%</span>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
            <div
              style={{ width: `${signalPct}%` }}
              className="bg-emerald-500/85 transition-[width] duration-500"
              title={`Pure Signal: ${signalPct}%`}
            />
            {promoPct > 0 && (
              <div
                style={{ width: `${promoPct}%` }}
                className="bg-[#FF7A45] transition-[width] duration-500"
                title={`Promotional / Sponsor Script: ${promoPct}%`}
              />
            )}
          </div>
          <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-zinc-500">
            <span>{signalPct}% Pure Content</span>
            <span>{promoPct}% Sponsor / Pitch</span>
          </div>
        </div>
      </SpotlightSurface>

      {/* Two-Column Split: Commercial Funnel Quarantined vs Pure Takeaways */}
      <div className="grid gap-5 md:grid-cols-12">
        {/* Left 5 cols: Quarantined Commercial Script */}
        <SpotlightSurface className="rounded-3xl p-6 sm:p-7 md:col-span-5">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#C25934]">
            01 · STRIPPED OUT (COMMERCIAL SCRIPT)
          </p>
          <h4 className="mt-2 font-serif text-xl text-[#111318]">
            {hasPromo ? 'What they are pushing' : 'No paid pitch detected'}
          </h4>

          <div className="mt-4 space-y-3 text-[13.5px] leading-relaxed text-zinc-600">
            <div
              className={`rounded-2xl border p-4 ${
                disclosureTone === 'danger'
                  ? 'border-rose-500/25 bg-rose-500/[0.06]'
                  : disclosureTone === 'success'
                    ? 'border-emerald-500/25 bg-emerald-500/[0.05]'
                    : 'border-amber-500/25 bg-[#F59E0B]/[0.07]'
              }`}
            >
              <p
                className={`font-mono text-[10.5px] uppercase tracking-wider ${
                  disclosureTone === 'danger'
                    ? 'text-rose-700'
                    : disclosureTone === 'success'
                      ? 'text-emerald-700'
                      : 'text-[#9A3412]'
                }`}
              >
                {audit?.disclosure?.status || 'Disclosure Check'}
              </p>
              <p className="mt-1.5 text-zinc-700">
                {audit?.disclosure?.details}
              </p>
              {sponsorWindows.length > 0 ? (
                <ul className="mt-2.5 flex flex-wrap gap-1.5">
                  {sponsorWindows.map((win, idx) => {
                    const typeMeta = getSponsorTypeMeta(win.type, isUndisclosedPromo);
                    return (
                      <li
                        key={`${win.start}-${win.end}-${idx}`}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] ${typeMeta.badgeClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${typeMeta.dotClass}`} />
                        <span className="font-mono font-semibold tabular-nums">
                          {win.start}–{win.end}
                        </span>
                        <span className="font-sans font-medium">{win.label}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                audit?.promoShare?.promoRange &&
                !String(audit.promoShare.promoRange).toLowerCase().includes('no promo') && (
                  <p className="mt-2 font-mono text-[11px] text-zinc-500">
                    Window: {audit.promoShare.promoRange}
                  </p>
                )
              )}
            </div>

            {redFlags.length > 0 ? (
              <ul className="space-y-2">
                {redFlags.map((flag) => (
                  <li
                    key={flag.id}
                    className="flex items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-white/70 p-3"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                    <div>
                      <p className="text-xs font-semibold text-[#111318]">
                        {flag.title}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-600">
                        {flag.detail}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] px-3.5 py-3 text-xs text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Zero artificial scarcity or manipulative sales hooks detected.</span>
              </div>
            )}
          </div>
        </SpotlightSurface>

        {/* Right 7 cols: Distilled Pure Facts */}
        <SpotlightSurface className="rounded-3xl p-6 sm:p-7 md:col-span-7">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-emerald-700">
            02 · PURE SIGNAL (VERIFIED FACTS &amp; BOTTOM LINE)
          </p>
          <h4 className="mt-2 font-serif text-xl text-[#111318]">
            Distilled Consumer Takeaway
          </h4>

          <p className="mt-3 rounded-2xl border border-black/[0.07] bg-zinc-50/80 p-4 text-[14.5px] leading-[1.65] text-[#111318]">
            {audit?.finalVerdict?.takeaway}
          </p>

          <div className="mt-5 space-y-4">
            {verifiedClaims.length > 0 && (
              <div>
                <p className="mb-2 flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-emerald-700">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Verified Points ({verifiedClaims.length})</span>
                </p>
                <ul className="space-y-2">
                  {verifiedClaims.map((c) => (
                    <li
                      key={c.id}
                      className="flex items-start gap-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] px-3.5 py-2.5 text-[13.5px]"
                    >
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <div>
                        <p className="font-medium text-[#111318]">{c.quote}</p>
                        <p className="mt-0.5 text-xs text-zinc-600">
                          {c.explanation}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {cautionedClaims.length > 0 && (
              <div>
                <p className="mb-2 flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-amber-700">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Claims to Discount / Verify ({cautionedClaims.length})</span>
                </p>
                <ul className="space-y-2">
                  {cautionedClaims.map((c) => {
                    const isMisleading = c.verdict === 'Misleading';
                    const Icon = isMisleading ? XCircle : AlertTriangle;
                    return (
                      <li
                        key={c.id}
                        className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13.5px] ${
                          isMisleading
                            ? 'border-rose-500/20 bg-rose-500/[0.04]'
                            : 'border-amber-500/20 bg-amber-500/[0.04]'
                        }`}
                      >
                        <Icon
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            isMisleading
                              ? 'text-rose-600'
                              : 'text-amber-600'
                          }`}
                        />
                        <div>
                          <p className="font-medium text-[#111318]">{c.quote}</p>
                          <p className="mt-0.5 text-xs text-zinc-600">
                            {c.explanation}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <div className="pt-2">
              <button
                type="button"
                onClick={() =>
                  onAskFollowUp?.(
                    'Give me a 5-bullet pure factual summary with zero sponsor pitches or hype.'
                  )
                }
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-black/[0.1] bg-white px-4 py-1.5 text-xs font-medium text-[#111318] transition-colors hover:bg-zinc-50"
              >
                <MessageSquare className="h-3.5 w-3.5 text-[#C2410C]" />
                <span>Ask Verity for Deeper 5-Bullet Strip</span>
              </button>
            </div>
          </div>
        </SpotlightSurface>
      </div>
    </div>
  );
}
