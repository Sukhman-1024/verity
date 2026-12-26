import React, { useEffect } from 'react';
import { X } from 'lucide-react';

const SUPPORT_EMAIL =
  import.meta.env.VITE_SUPPORT_EMAIL || 'support@verity.app';

export default function LegalModal({ isOpen, tab = 'privacy', onClose }) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isPrivacy = tab !== 'terms';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isPrivacy ? 'Privacy Policy' : 'Terms of Service'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="relative max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-black/[0.08] bg-[#FFFFFF] p-6 text-[#111318] shadow-xl sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close legal dialog"
          className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-[#111318]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-zinc-500">
          {isPrivacy ? 'DPDP RULES 2025 · PRIVACY NOTICE' : 'VERITY · TERMS OF SERVICE'}
        </p>
        <h2 className="mt-2 font-newsreader text-2xl font-normal tracking-[-0.02em] text-[#111318]">
          {isPrivacy ? 'Privacy Policy & Data Principal Rights' : 'Terms of Service'}
        </h2>

        {isPrivacy ? (
          <div className="mt-5 space-y-4 text-[13.5px] leading-relaxed text-zinc-700">
            <section>
              <h3 className="font-medium text-[#111318]">1. Data We Collect &amp; Purpose</h3>
              <p className="mt-1">
                We collect your name, email address, and encrypted authentication credentials solely to operate your Verity account, manage saved audit history, campaigns, and creator watchlists, and send transactional verification emails.
              </p>
            </section>
            <section>
              <h3 className="font-medium text-[#111318]">2. Zero Persistent Raw Media</h3>
              <p className="mt-1">
                Uploaded videos, audio tracks, and images are processed inside isolated temporary storage and permanently deleted immediately when analysis completes or fails. Verity does not retain raw uploaded media.
              </p>
            </section>
            <section>
              <h3 className="font-medium text-[#111318]">3. Your Rights Under India&apos;s DPDP Rules 2025</h3>
              <p className="mt-1">
                You may request access, correction, history clearing (<code className="font-mono text-xs">DELETE /api/history</code>), or full cascading account erasure (<code className="font-mono text-xs">DELETE /api/account</code>) at any time. Formal Data Principal grievances receive a response within a <strong>90-day SLA</strong> via{' '}
                <a className="underline underline-offset-2" href={`mailto:${SUPPORT_EMAIL}`}>
                  {SUPPORT_EMAIL}
                </a>.
              </p>
            </section>
          </div>
        ) : (
          <div className="mt-5 space-y-4 text-[13.5px] leading-relaxed text-zinc-700">
            <section>
              <h3 className="font-medium text-[#111318]">1. Automated Evidence-Assisted Audits</h3>
              <p className="mt-1">
                Verity analyzes publicly shared URLs and user-uploaded media to produce evidence-linked authenticity, sponsorship, and claim assessments. Outputs are informational and preserve uncertainty when claims cannot be independently verified.
              </p>
            </section>
            <section>
              <h3 className="font-medium text-[#111318]">2. Acceptable Use</h3>
              <p className="mt-1">
                Do not upload malicious files, attempt to bypass authentication or rate limits, probe private infrastructure, or submit unauthorized third-party private content.
              </p>
            </section>
            <section>
              <h3 className="font-medium text-[#111318]">3. Contact &amp; Disputes</h3>
              <p className="mt-1">
                Dispute any individual claim or overall verdict using the in-app correction tool, or reach support at{' '}
                <a className="underline underline-offset-2" href={`mailto:${SUPPORT_EMAIL}`}>
                  {SUPPORT_EMAIL}
                </a>.
              </p>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
