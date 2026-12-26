import React, { useState } from 'react';
import { ArrowRight, ArrowUpRight, Check, Copy, X } from 'lucide-react';

const DEFAULT_SUPPORT_EMAIL =
  import.meta.env.VITE_SUPPORT_EMAIL || 'support@verity.app';

export function isTierErrorObject(err) {
  if (!err || typeof err !== 'object') return false;
  return err.error_code === 'MODEL_HIGH_USAGE' || err.error_code === 'PRO_SERVICE_INTERRUPTION';
}

export default function TierErrorCard({
  error,
  service = 'Analysis',
  contextUrl = '',
  onUpgradePro = null,
  onDismiss = null,
  compact = false,
}) {
  const [copied, setCopied] = useState(false);
  if (!isTierErrorObject(error)) return null;

  const isProError = error.error_code === 'PRO_SERVICE_INTERRUPTION';
  const incidentId = error.incident_id || 'VER-UNKNOWN';
  const timestampIst = error.timestamp_ist || 'Recorded server-side';
  const supportEmail = error.support_email || DEFAULT_SUPPORT_EMAIL;

  const reportSummary = [
    `Incident ID: ${incidentId}`,
    `Timestamp (IST): ${timestampIst}`,
    `Service: ${service}`,
    ...(contextUrl ? [`Submitted Link/Context: ${contextUrl}`] : []),
    `Support Email: ${supportEmail}`,
  ].join('\n');

  const mailtoSubject = encodeURIComponent(`Verity Pro Error Report (${incidentId})`);
  const mailtoBody = encodeURIComponent(
    `Hi Verity Team,\n\nI hit a temporary issue while using Verity Pro:\n\n${reportSummary}\n\nPlease let me know once this is resolved.\n`
  );
  const mailtoHref = `mailto:${supportEmail}?subject=${mailtoSubject}&body=${mailtoBody}`;

  const handleCopy = async () => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(reportSummary);
      } else {
        const ta = document.createElement('textarea');
        ta.value = reportSummary;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  if (isProError) {
    return (
      <div
        role="alert"
        className={`relative rounded-2xl border border-zinc-900/[0.1] bg-[#FAF8F4] text-[#111318] shadow-[0_8px_28px_rgba(17,19,24,0.06)] ${
          compact ? 'p-4' : 'p-5 sm:p-6'
        }`}
      >
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="absolute right-3.5 top-3.5 rounded-full p-1 text-zinc-400 transition-colors hover:bg-zinc-900/[0.06] hover:text-[#111318]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-amber-800">
          PRO PRIORITY SUPPORT · INCIDENT LOGGED
        </p>
        <h3
          className={`mt-1.5 font-serif font-normal tracking-[-0.015em] text-[#111318] ${
            compact ? 'text-[19px] leading-snug' : 'text-[22px] leading-snug'
          }`}
        >
          We hit a temporary issue processing your request.
        </h3>
        <p className="mt-1.5 font-inter text-[13px] leading-relaxed text-zinc-600">
          This error and its exact timestamp have been recorded. Please email our team so we can investigate and fix it immediately.
        </p>

        <div className="mt-3.5 inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-zinc-900/[0.08] bg-white px-3 py-1.5 font-mono text-[11.5px] text-zinc-700">
          <span>Incident: {incidentId}</span>
          <span className="text-zinc-300" aria-hidden="true">·</span>
          <span>Time: {timestampIst}</span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <a
            href={mailtoHref}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111318] px-4 py-2 font-inter text-[12.5px] font-medium text-white transition-colors hover:bg-zinc-800"
          >
            <span>Email {supportEmail}</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-900/[0.12] bg-white px-3.5 py-2 font-inter text-[12px] font-medium text-[#111318] transition-colors hover:bg-zinc-100"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
                <span>Copy Error Details</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={`relative rounded-2xl border border-zinc-900/[0.1] bg-[#FAF8F4] text-[#111318] shadow-[0_8px_28px_rgba(17,19,24,0.06)] ${
        compact ? 'p-4' : 'p-5 sm:p-6'
      }`}
    >
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="absolute right-3.5 top-3.5 rounded-full p-1 text-zinc-400 transition-colors hover:bg-zinc-900/[0.06] hover:text-[#111318]"
        >
          <X className="h-4 w-4" />
        </button>
      )}
      <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
        HIGH MODEL DEMAND
      </p>
      <h3
        className={`mt-1.5 font-serif font-normal tracking-[-0.015em] text-[#111318] ${
          compact ? 'text-[19px] leading-snug' : 'text-[22px] leading-snug'
        }`}
      >
        Our models are currently experiencing high usage.
      </h3>
      <p className="mt-1.5 font-inter text-[13px] leading-relaxed text-zinc-600">
        Please shift to Verity Pro for priority access and uninterrupted analysis across our services.
      </p>
      {onUpgradePro && (
        <div className="mt-4">
          <button
            type="button"
            onClick={onUpgradePro}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111318] px-4 py-2 font-inter text-[12.5px] font-medium text-white transition-colors hover:bg-zinc-800"
          >
            <span>Upgrade to Verity Pro</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
