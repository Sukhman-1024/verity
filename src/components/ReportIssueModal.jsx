import React, { useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { submitAuditFeedback } from '../services/feedbackService';

const ISSUE_CATEGORIES = [
  { id: 'false_positive_promo', label: 'False promo flag' },
  { id: 'wrong_creator_stance', label: 'Wrong stance / sarcasm' },
  { id: 'inaccurate_fact_check', label: 'Fact-check error' },
  { id: 'missing_source', label: 'Missing source' },
  { id: 'transcript_error', label: 'Transcript error' },
  { id: 'other', label: 'Other' },
];

export default function ReportIssueModal({
  isOpen,
  onClose,
  target = null,
  onSubmitted = null,
}) {
  const [category, setCategory] = useState('false_positive_promo');
  const [note, setNote] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [receipt, setReceipt] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setCategory(
      target?.target_type === 'claim' ? 'inaccurate_fact_check' : 'false_positive_promo'
    );
    setNote('');
    setEvidenceUrl('');
    setError(null);
    setReceipt(null);
  }, [isOpen, target]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !target) return null;

  const trimmedNote = note.trim();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (trimmedNote.length < 5) {
      setError('Please describe the issue in at least 5 characters.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await submitAuditFeedback({
        audit_id: target.audit_id || null,
        source_url: target.source_url || '',
        creator: target.creator || '',
        target_type: target.target_type || 'overall_verdict',
        target_index:
          typeof target.target_index === 'number' ? target.target_index : null,
        target_excerpt: target.target_excerpt || '',
        issue_category: category,
        note: trimmedNote,
        evidence_url: evidenceUrl.trim(),
      });
      setReceipt(created);
      onSubmitted?.(target, created);
    } catch (err) {
      setError(err?.message || 'Unable to submit dispute. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-issue-title"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-[#111318]/40 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-[26px] border border-black/[0.08] bg-[#FAF8F4] shadow-[0_24px_60px_-20px_rgba(17,19,24,0.28)]">
        <div className="flex items-start justify-between gap-3 border-b border-black/[0.06] bg-white px-6 py-5">
          <div>
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-zinc-500">
              {target.target_type === 'claim'
                ? `CLAIM #${(target.target_index ?? 0) + 1} DISPUTE`
                : 'OVERALL AUDIT DISPUTE'}
            </p>
            <h2
              id="report-issue-title"
              className="mt-1 font-serif text-[22px] font-normal tracking-[-0.015em] text-[#111318]"
            >
              Report a false positive or dispute
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dispute modal"
            className="rounded-full p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-[#111318]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-6 py-5">
          {receipt ? (
            <div className="space-y-4 py-3 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700">
                <Check className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="font-serif text-xl text-[#111318]">Dispute logged</p>
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-zinc-500">
                  Dispute logged · Ref #{String(receipt.id || '').slice(0, 12)}
                </p>
              </div>
              <p className="mx-auto max-w-sm text-xs leading-relaxed text-[#5F6368]">
                Thanks for flagging this. Your note is recorded for quality review without modifying existing public audits.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 items-center justify-center rounded-full bg-[#111318] px-5 text-xs font-medium text-white hover:bg-[#23262F]"
              >
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {target.target_excerpt && (
                <div className="rounded-2xl border border-black/[0.06] bg-white px-4 py-2.5 text-xs text-zinc-600">
                  <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-zinc-400">
                    Target
                  </span>
                  <p className="mt-1 line-clamp-2 text-[#111318]">
                    &ldquo;{target.target_excerpt}&rdquo;
                  </p>
                </div>
              )}

              <div>
                <p className="mb-2 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                  Issue Category
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ISSUE_CATEGORIES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCategory(item.id)}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                        category === item.id
                          ? 'bg-[#111318] text-white'
                          : 'bg-white text-zinc-600 ring-1 ring-black/[0.08] hover:text-[#111318]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="dispute-note"
                    className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500"
                  >
                    Explanation
                  </label>
                  <span className="font-mono text-[10px] tabular-nums text-zinc-400">
                    {note.length} / 1000
                  </span>
                </div>
                <textarea
                  id="dispute-note"
                  name="dispute_note"
                  rows={3}
                  maxLength={1000}
                  required
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Explain what Verity got wrong (e.g., creator was debunking this claim, or the brand mention was unpaid)…"
                  className="w-full resize-none rounded-2xl bg-white px-3.5 py-2.5 text-sm text-[#111318] placeholder-zinc-400 ring-1 ring-black/[0.08] focus:outline-none focus-visible:ring-black/25"
                />
              </div>

              <div>
                <label
                  htmlFor="dispute-evidence-url"
                  className="mb-1.5 block font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-zinc-500"
                >
                  Supporting source URL (optional)
                </label>
                <input
                  id="dispute-evidence-url"
                  name="evidence_url"
                  type="url"
                  value={evidenceUrl}
                  onChange={(e) => {
                    setEvidenceUrl(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="https://..."
                  className="w-full rounded-full bg-white px-4 py-2 text-xs text-[#111318] placeholder-zinc-400 ring-1 ring-black/[0.08] focus:outline-none focus-visible:ring-black/25"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700"
                >
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-full px-4 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-200/60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#111318] px-5 text-xs font-medium text-white transition-colors hover:bg-[#23262F] disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>{submitting ? 'Submitting…' : 'Submit Dispute'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
