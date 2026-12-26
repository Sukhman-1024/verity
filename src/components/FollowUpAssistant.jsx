import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Check, Copy, Loader2, MessageSquare } from 'lucide-react';
import { sendFollowUpQuestion } from '../services/auditService';
import SpotlightSurface from './SpotlightSurface';
import TierErrorCard, { isTierErrorObject } from './TierErrorCard';

const FREE_QUESTION_LIMIT = 3;
const MAX_QUESTION_CHARS = 800;

function getOrCreateClientSessionId() {
  if (typeof window === 'undefined') return 'anon-session';
  const storageKey = 'verity_client_session_id';
  try {
    let sessionId = window.localStorage.getItem(storageKey);
    if (!sessionId) {
      sessionId = `vs-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
      window.localStorage.setItem(storageKey, sessionId);
    }
    return sessionId;
  } catch {
    return 'anon-session';
  }
}

const STARTER_QUESTIONS = [
  'Which claims had zero proof?',
  'Quote the exact sponsor pitch or funnel',
  'Summarize the useful takeaways without the hype',
];

function renderInlineFormatted(text) {
  // Highlight **bold**, *italic*, `code`, and bracketed timestamps like [00:24] or [Slide 2]
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*\s][^*]*?\*|`[^`]+`|\[[^\]]{1,24}\])/g;
  const parts = String(text || '').split(tokenRegex);

  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#111318]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic text-[#111318]">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-zinc-200/70 px-1 py-0.5 font-mono text-[12px] text-[#111318]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('[') && part.endsWith(']')) {
      return (
        <span
          key={idx}
          className="inline-block rounded border border-zinc-200/80 bg-zinc-100/80 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#111318]"
        >
          {part}
        </span>
      );
    }
    return part;
  });
}

function parseTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isMarkdownSeparatorRow(line) {
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line.trim());
}

function FormattedReply({ text }) {
  const blocks = useMemo(() => {
    const lines = String(text || '').split('\n');
    const grouped = [];
    let listItems = [];
    let tableRows = [];

    const flushList = () => {
      if (listItems.length > 0) {
        grouped.push({ type: 'list', items: listItems });
        listItems = [];
      }
    };

    const flushTable = () => {
      if (tableRows.length > 0) {
        const [header, ...rest] = tableRows;
        const body = rest.filter((r) => !isMarkdownSeparatorRow(r.raw)).map((r) => r.cells);
        grouped.push({ type: 'table', header: header.cells, rows: body });
        tableRows = [];
      }
    };

    lines.forEach((rawLine) => {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        flushList();
        flushTable();
        return;
      }

      if (trimmed.includes('|') && (trimmed.startsWith('|') || tableRows.length > 0)) {
        flushList();
        tableRows.push({ raw: trimmed, cells: parseTableRow(trimmed) });
        return;
      }
      flushTable();

      const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch) {
        flushList();
        grouped.push({ type: 'heading', text: headingMatch[1] });
        return;
      }

      const bulletMatch = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
      if (bulletMatch) {
        listItems.push(bulletMatch[1]);
      } else {
        flushList();
        grouped.push({ type: 'paragraph', text: trimmed });
      }
    });
    flushList();
    flushTable();
    return grouped;
  }, [text]);

  return (
    <div className="space-y-2.5 text-[14px] leading-relaxed text-[#111318]">
      {blocks.map((block, idx) => {
        if (block.type === 'list') {
          return (
            <ul key={idx} className="space-y-1.5 pl-4">
              {block.items.map((item, i) => (
                <li
                  key={i}
                  className="relative pl-1 before:absolute before:-left-3.5 before:text-zinc-400 before:content-['•']"
                >
                  {renderInlineFormatted(item)}
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === 'heading') {
          return (
            <h4
              key={idx}
              className="pt-1 font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500"
            >
              {renderInlineFormatted(block.text)}
            </h4>
          );
        }
        if (block.type === 'table') {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-xl border border-zinc-200/80"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-zinc-200/80 bg-zinc-100/70 font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                  <tr>
                    {block.header.map((cell, ci) => (
                      <th key={ci} className="px-3 py-2 font-medium">
                        {renderInlineFormatted(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/70">
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci} className="px-3 py-2 align-top text-zinc-700">
                          {renderInlineFormatted(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <p key={idx}>{renderInlineFormatted(block.text)}</p>;
      })}
    </div>
  );
}

function buildAuditContext(audit) {
  const promoPct = audit?.promoShare?.percentage ?? 0;
  const promoWindow = audit?.promoShare?.promoRange || 'No promo detected';
  return {
    platform: audit?.sourcePlatformLabel || audit?.sourceType || 'Social Post',
    creator: audit?.creatorHandle || 'Unknown',
    sourceClues: audit?.sourceClues || '',
    title: audit?.videoTitle || 'Untitled',
    duration: audit?.durationLabel || audit?.promoShare?.totalDuration || 'N/A',
    frames_inspected: audit?.analysis_coverage?.frames_inspected ?? null,
    promotionalPercentage: promoPct,
    promoWindow,
    disclosureStatus: audit?.disclosure?.status || 'Unknown',
    trustScore: audit?.finalVerdict?.score ?? 0,
    verdict: audit?.finalVerdict?.worthTrusting || 'Unknown',
    summary: audit?.finalVerdict?.takeaway || '',
    claims: (audit?.claims || []).map((c) => ({
      timestamp: c.timestamp,
      quote: c.quote,
      verdict: c.verdict,
      explanation: c.explanation,
      sourceNote: c.sourceNote,
    })),
    redFlags: (audit?.redFlags || []).map((rf) => ({
      title: rf.title,
      severity: rf.severity,
      detail: rf.detail,
    })),
    transcript: audit?.transcript || [],
    ocr_media_items: Array.isArray(audit?.ocr_media_items) ? audit.ocr_media_items : [],
    tool_finder: audit?.tool_finder || null,
  };
}

function buildCopyableBrief(ctx) {
  const claimsText =
    ctx.claims.length > 0
      ? ctx.claims
          .map(
            (c) =>
              `- [${c.timestamp}] (${c.verdict}) "${c.quote}" — ${c.explanation}`
          )
          .join('\n')
      : '- None extracted';

  const flagsText =
    ctx.redFlags.length > 0
      ? ctx.redFlags
          .map((rf) => `- [${String(rf.severity).toUpperCase()}] ${rf.title}: ${rf.detail}`)
          .join('\n')
      : '- None detected';

  const transcriptText =
    Array.isArray(ctx.transcript) && ctx.transcript.length > 0
      ? ctx.transcript
          .map(
            (line) =>
              `[${line.timestamp}]${line.isPromo ? ' [PROMO]' : ''} ${line.text}`
          )
          .join('\n')
      : '(No transcript available)';

  return [
    `VERITY AUDIT CONTEXT`,
    `Platform: ${ctx.platform}`,
    `Creator: ${ctx.creator}`,
    ...(ctx.sourceClues ? [`Source Clues: ${ctx.sourceClues}`] : []),
    `Title: ${ctx.title}`,
    `Duration / Format: ${ctx.duration}`,
    `Promotional Share: ${ctx.promotionalPercentage}% (${ctx.promoWindow})`,
    `Disclosure Status: ${ctx.disclosureStatus}`,
    `Trust Score: ${ctx.trustScore}/100 (${ctx.verdict})`,
    `Summary: ${ctx.summary}`,
    ``,
    `CLAIMS:`,
    claimsText,
    ``,
    `RED FLAGS:`,
    flagsText,
    ``,
    `FULL TRANSCRIPT / CONTENT:`,
    transcriptText,
  ].join('\n');
}

export default function FollowUpAssistant({
  audit,
  pendingPrompt = null,
  onConsumePendingPrompt = null,
  isPro = false,
  onOpenUpgradeModal = null,
  userEmail = null,
  historyId = null,
  initialMessages = [],
  onChatAppended = null,
}) {
  const [messages, setMessages] = useState(() =>
    Array.isArray(initialMessages) ? initialMessages : []
  );
  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [serverLimitReached, setServerLimitReached] = useState(false);
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const copyTimerRef = useRef(null);
  const abortRef = useRef(null);
  const handledPromptIdRef = useRef(null);
  const clientSessionId = useMemo(() => getOrCreateClientSessionId(), []);

  const auditContext = useMemo(() => buildAuditContext(audit), [audit]);

  useEffect(() => {
    abortRef.current?.abort();
    setMessages(Array.isArray(initialMessages) ? initialMessages : []);
    setInputValue('');
    setIsSending(false);
    setErrorMsg(null);
    setServerLimitReached(false);
    setCopied(false);
    handledPromptIdRef.current = null;
  }, [audit, initialMessages]);

  useEffect(() => {
    if (isPro) {
      setServerLimitReached(false);
      setErrorMsg(null);
    }
  }, [isPro]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    []
  );

  const userQuestionCount = useMemo(
    () => messages.filter((m) => m.role === 'user').length,
    [messages]
  );
  const assistantReplyCount = useMemo(
    () => messages.filter((m) => m.role === 'assistant').length,
    [messages]
  );
  const remainingFreeQuestions = serverLimitReached
    ? 0
    : Math.max(0, FREE_QUESTION_LIMIT - userQuestionCount);
  const freeQuotaExhausted =
    !isPro && (serverLimitReached || userQuestionCount >= FREE_QUESTION_LIMIT);
  const showUpgradeGate =
    !isPro && (serverLimitReached || (assistantReplyCount >= FREE_QUESTION_LIMIT && !isSending));

  const handleCopyContext = async () => {
    const text = buildCopyableBrief(auditContext);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('Unable to copy context to clipboard.');
    }
  };

  const submitQuestion = async (rawQuestion) => {
    const clean = String(rawQuestion || '').trim();
    if (!clean || isSending) return;
    if (freeQuotaExhausted) {
      setServerLimitReached(true);
      return;
    }
    if (clean.length > MAX_QUESTION_CHARS) {
      setErrorMsg(`Please keep follow-up questions under ${MAX_QUESTION_CHARS} characters.`);
      return;
    }

    setErrorMsg(null);
    const historySnapshot = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, { role: 'user', content: clean }]);
    setInputValue('');
    setIsSending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const answer = await sendFollowUpQuestion({
        audit_context: auditContext,
        history: historySnapshot,
        question: clean,
        audit_id: audit?.id,
        history_id: historyId || audit?.history_id || null,
        session_id: clientSessionId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setMessages((prev) => [...prev, { role: 'assistant', content: answer }]);
      const activeHistoryId = historyId || audit?.history_id || null;
      if (activeHistoryId && userEmail) {
        onChatAppended?.(activeHistoryId, {
          userMsg: clean,
          assistantMsg: answer,
        });
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      if (err?.code === 'FREE_LIMIT_REACHED') {
        setServerLimitReached(true);
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last?.role === 'user' && last.content === clean) {
            return prev.slice(0, -1);
          }
          return prev;
        });
        return;
      }
      setErrorMsg(
        err?.error_code === 'MODEL_HIGH_USAGE' || err?.error_code === 'PRO_SERVICE_INTERRUPTION'
          ? {
              error_code: err.error_code,
              user_tier: err.user_tier,
              incident_id: err.incident_id,
              timestamp_ist: err.timestamp_ist,
              support_email: err.support_email,
              detail: err.detail || err.message,
            }
          : err?.message || 'Unable to get a follow-up answer right now.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsSending(false);
      }
    }
  };

  useEffect(() => {
    if (!pendingPrompt?.text) return undefined;
    if (handledPromptIdRef.current === pendingPrompt.id) return undefined;

    // Defer briefly so React StrictMode double-mounts do not cancel the in-flight request.
    const timerId = window.setTimeout(() => {
      handledPromptIdRef.current = pendingPrompt.id;
      onConsumePendingPrompt?.();
      if (freeQuotaExhausted) {
        setServerLimitReached(true);
        return;
      }
      inputRef.current?.focus();
      if (isSending) {
        setInputValue(pendingPrompt.text.slice(0, MAX_QUESTION_CHARS));
      } else {
        submitQuestion(pendingPrompt.text.slice(0, MAX_QUESTION_CHARS));
      }
    }, 25);

    return () => window.clearTimeout(timerId);
  });

  const handleFormSubmit = (e) => {
    e.preventDefault();
    submitQuestion(inputValue);
  };

  return (
    <SpotlightSurface
      as="section"
      aria-label="Follow-up cross-questioning assistant"
      className="animate-fade-slide-in rounded-3xl"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/75 px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200/80 bg-zinc-50 text-[#111318]">
            <MessageSquare className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-serif text-[20px] font-normal leading-snug tracking-[-0.015em] text-[#111318] sm:text-[22px]">
              Ask Verity about this post
            </h3>
            <p className="font-sans text-xs text-zinc-500">
              Grounded in full transcript &amp; audit findings
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {isPro ? (
            <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-amber-700">
              PRO · UNLIMITED
            </span>
          ) : (
            <span className="rounded-full border border-zinc-200/85 bg-zinc-50/90 px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.14em] tabular-nums text-zinc-500">
              {userQuestionCount === 0 && !serverLimitReached
                ? `${FREE_QUESTION_LIMIT} FREE QUESTIONS`
                : `${remainingFreeQuestions} FREE LEFT`}
            </span>
          )}

          <button
            type="button"
            onClick={handleCopyContext}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-zinc-200/90 bg-zinc-50/90 px-3.5 py-1.5 text-xs font-medium text-[#111318] transition-[background-color,border-color,color] duration-150 hover:border-zinc-300 hover:bg-zinc-100 sm:min-h-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-zinc-500" />
                <span>Copy Context</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Body Area: Starter Chips + Thread */}
      <div className="px-6 py-5">
        {messages.length === 0 && !showUpgradeGate && (
          <div className="mb-5">
            <p className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-400">
              Quick Cross-Questions
            </p>
            <div className="flex flex-wrap gap-2">
              {STARTER_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={isSending || freeQuotaExhausted}
                  onClick={() => submitQuestion(q)}
                  className="cursor-pointer rounded-full border border-zinc-200/90 bg-zinc-50/80 px-3.5 py-2 text-xs font-medium text-[#111318] transition-[background-color,border-color,opacity] duration-150 hover:border-zinc-300 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 sm:py-1.5"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {(messages.length > 0 || isSending) && (
          <div
            ref={scrollRef}
            data-lenis-prevent
            className="custom-scrollbar mb-4 max-h-[380px] space-y-3.5 overflow-y-auto pr-1"
          >
            {messages.map((msg, idx) =>
              msg.role === 'user' ? (
                <div key={idx} className="animate-stagger-in flex justify-end">
                  <div className="max-w-[85%] rounded-2xl border border-zinc-200/80 bg-zinc-100/90 px-4 py-2.5 text-[13.5px] leading-relaxed text-[#111318]">
                    {msg.content}
                  </div>
                </div>
              ) : (
                <div key={idx} className="animate-stagger-in flex justify-start">
                  <div className="max-w-[92%] rounded-2xl border border-zinc-200/80 bg-zinc-50/75 px-4 py-3.5">
                    <FormattedReply text={msg.content} />
                  </div>
                </div>
              )
            )}

            {isSending && (
              <div className="animate-stagger-in flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-zinc-200/80 bg-zinc-50/80 px-4 py-2.5 text-xs text-zinc-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-500" />
                  <span className="font-mono text-[11px] uppercase tracking-wider">
                    Inspecting transcript &amp; audit evidence…
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          isTierErrorObject(errorMsg) ? (
            <div className="mb-3">
              <TierErrorCard
                error={errorMsg}
                service="Follow-Up Assistant"
                contextUrl={audit?.source_url || audit?.canonical_url || audit?.creator || ''}
                onUpgradePro={onOpenUpgradeModal}
                onDismiss={() => setErrorMsg(null)}
                compact
              />
            </div>
          ) : (
            <div
              role="alert"
              className="mb-3 rounded-2xl border border-rose-500/20 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700"
            >
              {errorMsg}
            </div>
          )
        )}

        {showUpgradeGate ? (
          <div className="animate-stagger-in relative overflow-hidden border-t border-zinc-200/80 pt-6 pb-2">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_75%_90%_at_50%_0%,rgba(245,158,11,0.09),transparent_70%)]"
            />
            <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-xl">
                <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] tabular-nums text-amber-700">
                  FREE LIMIT REACHED · {FREE_QUESTION_LIMIT} OF {FREE_QUESTION_LIMIT} QUESTIONS USED
                </p>
                <h4 className="mt-2 font-serif text-[23px] font-normal leading-tight text-[#111318] sm:text-[26px]">
                  Keep cross-questioning with <em className="italic">Verity Pro.</em>
                </h4>
                <p className="mt-2 font-sans text-[13.5px] leading-relaxed text-zinc-600">
                  Unlimited follow-up cross-questions, live search-grounded source checks, and exportable audit briefs.
                </p>
              </div>

              <div className="flex shrink-0 flex-col items-start gap-2.5 sm:items-end">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenUpgradeModal?.('signup')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[#111318] px-5 py-2.5 text-xs font-medium text-white shadow-sm transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.99] sm:min-h-0"
                  >
                    <span>Unlock Pro — ₹299/mo</span>
                    <span aria-hidden="true">→</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenUpgradeModal?.('signin')}
                    className="min-h-[44px] px-1 text-xs font-medium text-zinc-600 underline-offset-4 transition-colors hover:text-[#111318] hover:underline sm:min-h-0"
                  >
                    Already Pro? Sign in
                  </button>
                </div>
                <span className="font-mono text-[10.5px] tabular-nums text-zinc-500">
                  $5/mo USD · Cancel anytime
                </span>
              </div>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleFormSubmit}
            className="flex items-center gap-2 rounded-full border border-zinc-200/90 bg-zinc-50/80 py-1.5 pl-4 pr-1.5 transition-[border-color,background-color] focus-within:border-zinc-400 focus-within:bg-white"
          >
            <input
              ref={inputRef}
              name="followup_question"
              type="text"
              autoComplete="off"
              value={inputValue}
              maxLength={MAX_QUESTION_CHARS}
              disabled={isSending || freeQuotaExhausted}
              onChange={(e) => {
                setInputValue(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Cross-question any claim, timestamp, or product…"
              aria-label="Follow-up question"
              className="min-w-0 flex-1 bg-transparent py-1.5 text-[13.5px] text-[#111318] placeholder-zinc-400 focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:py-1"
            />

            <button
              type="submit"
              disabled={isSending || freeQuotaExhausted || !inputValue.trim()}
              aria-label="Send follow-up question"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#111318] text-white transition-[background-color,opacity,transform] duration-150 hover:bg-zinc-800 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:w-8"
            >
              {isSending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
            </button>
          </form>
        )}
      </div>
    </SpotlightSurface>
  );
}
