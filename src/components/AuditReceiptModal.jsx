import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Download, X } from 'lucide-react';
import { getSemanticHex, resolveDisclosureTone, resolveSemanticTone, splitVerdictPhrase } from '../utils/verdictSemantics';

function wrapCanvasText(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const candidate = current ? `${current} ${words[i]}` : words[i];
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = words[i];
      } else {
        lines.push(words[i]);
        current = '';
      }
      if (lines.length === maxLines - 1) {
        const remaining = [current, ...words.slice(i + 1)].filter(Boolean).join(' ');
        let clipped = remaining;
        while (clipped.length > 3 && ctx.measureText(`${clipped}…`).width > maxWidth) {
          clipped = clipped.slice(0, -1).trimEnd();
        }
        lines.push(clipped !== remaining ? `${clipped}…` : clipped);
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function renderAuditReceiptCanvas(canvas, audit, variant = 'dark') {
  if (!canvas || !audit) return;
  const W = 1200;
  const H = 1480;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const bg = '#F6F4EF';
  const cardBg = '#FFFFFF';
  const ink = '#111318';
  const muted = '#5F6368';
  const hairline = 'rgba(17,19,24,0.1)';
  const accent = '#C2410C';

  // Canvas Background
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Atmospheric radial glow
  const glow = ctx.createRadialGradient(W * 0.5, 160, 40, W * 0.5, 160, 720);
  glow.addColorStop(0, 'rgba(255,122,69,0.14)');
  glow.addColorStop(0.55, 'rgba(245,158,11,0.06)');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Inner Card Surface
  const pad = 64;
  drawRoundedRect(ctx, pad, pad, W - pad * 2, H - pad * 2, 40);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.strokeStyle = hairline;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top Specular Accent Hairline
  const topLine = ctx.createLinearGradient(pad + 60, pad, W - pad - 60, pad);
  topLine.addColorStop(0, 'transparent');
  topLine.addColorStop(0.5, accent);
  topLine.addColorStop(1, 'transparent');
  ctx.strokeStyle = topLine;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pad + 80, pad + 1);
  ctx.lineTo(W - pad - 80, pad + 1);
  ctx.stroke();

  const innerX = pad + 64;
  const innerW = W - (pad + 64) * 2;
  let y = pad + 66;

  // Brand Emblem + Receipt Label
  drawRoundedRect(ctx, innerX, y, 52, 52, 14);
  ctx.fillStyle = '#111318';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(innerX + 15, y + 17);
  ctx.lineTo(innerX + 26, y + 36);
  ctx.lineTo(innerX + 37, y + 17);
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.font = '600 28px Georgia, "Times New Roman", serif';
  ctx.fillText('Verity.', innerX + 68, y + 24);

  ctx.fillStyle = muted;
  ctx.font = '500 16px "JetBrains Mono", Menlo, monospace';
  ctx.fillText('FORENSIC AUDIT DOSSIER', innerX + 68, y + 48);

  const dateText = new Date(audit.analyzedAt || Date.now()).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  ctx.textAlign = 'right';
  ctx.fillStyle = muted;
  ctx.font = '500 18px "JetBrains Mono", Menlo, monospace';
  ctx.fillText(dateText.toUpperCase(), innerX + innerW, y + 26);
  ctx.fillText(String(audit.id || 'AUDIT').toUpperCase(), innerX + innerW, y + 50);
  ctx.textAlign = 'left';

  y += 96;
  ctx.strokeStyle = hairline;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, y);
  ctx.lineTo(innerX + innerW, y);
  ctx.stroke();

  y += 50;

  // Creator & Platform Micro-Line
  const platformTag = String(audit.sourcePlatformLabel || audit.platform || 'Social Post').toUpperCase();
  ctx.fillStyle = accent;
  ctx.font = '600 18px "JetBrains Mono", Menlo, monospace';
  ctx.fillText(`${platformTag}  •  ${audit.creatorHandle || audit.creator || 'Creator'}`, innerX, y);

  y += 46;

  // Title (Editorial Serif)
  ctx.fillStyle = ink;
  ctx.font = '400 44px Georgia, "Times New Roman", serif';
  const titleLines = wrapCanvasText(ctx, audit.videoTitle || audit.title || 'Untitled Content Audit', innerW, 3);
  for (const line of titleLines) {
    ctx.fillText(line, innerX, y);
    y += 54;
  }

  y += 16;

  // Dual Score Boxes (Overall Reliability + Promotional Share)
  const score = Math.max(0, Math.min(100, Math.round(audit.finalVerdict?.score ?? audit.overall_reliability ?? 0)));
  const promoPct = Math.max(0, Math.min(100, Math.round(audit.promoShare?.percentage ?? audit.promo_percentage ?? 0)));
  const gap = 28;
  const boxW = (innerW - gap) / 2;
  const boxH = 210;

  const drawMetricCard = (bx, label, valueText, subText, ratio, barColor) => {
    drawRoundedRect(ctx, bx, y, boxW, boxH, 24);
    ctx.fillStyle = '#F8F6F1';
    ctx.fill();
    ctx.strokeStyle = hairline;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = muted;
    ctx.font = '600 16px "JetBrains Mono", Menlo, monospace';
    ctx.fillText(label, bx + 28, y + 40);

    ctx.fillStyle = ink;
    ctx.font = '400 66px Georgia, "Times New Roman", serif';
    ctx.fillText(valueText, bx + 28, y + 116);

    // Bar track
    const trackY = y + 142;
    const trackW = boxW - 56;
    drawRoundedRect(ctx, bx + 28, trackY, trackW, 10, 5);
    ctx.fillStyle = 'rgba(17,19,24,0.09)';
    ctx.fill();

    if (ratio > 0) {
      drawRoundedRect(ctx, bx + 28, trackY, Math.max(12, trackW * ratio), 10, 5);
      ctx.fillStyle = barColor;
      ctx.fill();
    }

    ctx.fillStyle = muted;
    ctx.font = '500 17px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
    ctx.fillText(subText, bx + 28, y + 184);
  };

  const verdictTone = resolveSemanticTone(
    audit.finalVerdict?.worthTrusting,
    audit.finalVerdict?.trustVariant || (score >= 75 ? 'success' : score >= 45 ? 'warning' : 'danger')
  );
  const { badge: verdictBadge } = splitVerdictPhrase(audit.finalVerdict?.worthTrusting || 'Trust Score');
  const disclosureTone = resolveDisclosureTone(audit.disclosure?.status, audit.disclosure?.variant);
  const relColor = getSemanticHex(verdictTone);
  const promoColor =
    promoPct === 0 ? '#10B981' : promoPct >= 35 || disclosureTone === 'danger' ? '#F43F5E' : '#F59E0B';

  drawMetricCard(
    innerX,
    'OVERALL RELIABILITY',
    `${score}/100`,
    verdictBadge,
    score / 100,
    relColor
  );
  drawMetricCard(
    innerX + boxW + gap,
    'PROMOTIONAL SHARE',
    `${promoPct}%`,
    audit.disclosure?.status || 'Disclosure Check',
    promoPct / 100,
    promoColor
  );

  y += boxH + 40;

  // Claim Verification Tally Strip
  const counts = audit.authenticity?.counts || { verified: 0, exaggerated: 0, misleading: 0 };
  drawRoundedRect(ctx, innerX, y, innerW, 92, 20);
  ctx.fillStyle = '#FAF9F6';
  ctx.fill();
  ctx.strokeStyle = hairline;
  ctx.stroke();

  ctx.fillStyle = muted;
  ctx.font = '600 15px "JetBrains Mono", Menlo, monospace';
  ctx.fillText('CLAIM FACT-CHECK LEDGER', innerX + 28, y + 34);

  const tallyY = y + 66;
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
  ctx.fillStyle = '#10B981';
  ctx.fillText(`${counts.verified || 0} Verified`, innerX + 28, tallyY);
  ctx.fillStyle = '#F59E0B';
  ctx.fillText(`${counts.exaggerated || 0} Exaggerated`, innerX + 210, tallyY);
  ctx.fillStyle = '#F43F5E';
  ctx.fillText(`${counts.misleading || 0} Misleading`, innerX + 430, tallyY);

  ctx.textAlign = 'right';
  ctx.fillStyle = ink;
  ctx.font = '500 17px "JetBrains Mono", Menlo, monospace';
  ctx.fillText(`${(audit.redFlags || []).length} RED FLAGS`, innerX + innerW - 28, tallyY);
  ctx.textAlign = 'left';

  y += 134;

  // Bottom Line Takeaway
  ctx.fillStyle = accent;
  ctx.font = '600 16px "JetBrains Mono", Menlo, monospace';
  ctx.fillText('VERITY VERDICT TAKEAWAY', innerX, y);
  y += 38;

  ctx.fillStyle = ink;
  ctx.font = '400 24px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
  const takeawayLines = wrapCanvasText(
    ctx,
    audit.finalVerdict?.takeaway || 'Audit complete. Review individual claims and disclosures.',
    innerW,
    5
  );
  for (const line of takeawayLines) {
    ctx.fillText(line, innerX, y);
    y += 36;
  }

  // Footer Authenticity Seal + Barcode
  const footerY = H - pad - 92;
  ctx.strokeStyle = hairline;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, footerY);
  ctx.lineTo(innerX + innerW, footerY);
  ctx.stroke();

  ctx.fillStyle = muted;
  ctx.font = '500 16px "JetBrains Mono", Menlo, monospace';
  ctx.fillText('AUDITED BY VERITY  •  MULTIMODAL PROMO & CLAIM ENGINE', innerX, footerY + 42);
  ctx.fillStyle = ink;
  ctx.font = '500 15px "JetBrains Mono", Menlo, monospace';
  const srcText = String(audit.canonical_url || audit.sourceLabel || '').slice(0, 68);
  ctx.fillText(srcText, innerX, footerY + 68);

  // Decorative deterministic verification barcode right side
  const barsX = innerX + innerW - 140;
  for (let i = 0; i < 18; i += 1) {
    const bw = (i * 7 + score) % 3 === 0 ? 4 : 2;
    ctx.fillStyle = 'rgba(17,19,24,0.45)';
    ctx.fillRect(barsX + i * 8, footerY + 24, bw, 42);
  }
}

function buildMarkdownBrief(audit) {
  const score = audit.finalVerdict?.score ?? audit.overall_reliability ?? 0;
  const promo = audit.promoShare?.percentage ?? audit.promo_percentage ?? 0;
  const counts = audit.authenticity?.counts || {};
  const lines = [
    `## Verity Audit — ${audit.creatorHandle || audit.creator} (${audit.sourcePlatformLabel || 'Social'})`,
    `**Title:** ${audit.videoTitle || audit.title}`,
    `**Verdict:** ${audit.finalVerdict?.worthTrusting || 'Audited'} (**${score}/100** Reliability · **${promo}%** Promotional · ${audit.disclosure?.status || 'Unknown'})`,
    `**Claims:** ${counts.verified || 0} Verified · ${counts.exaggerated || 0} Exaggerated · ${counts.misleading || 0} Misleading`,
    '',
    `> ${audit.finalVerdict?.takeaway || ''}`,
  ];
  if (audit.canonical_url || audit.sourceLabel) {
    lines.push('', `Source: ${audit.canonical_url || audit.sourceLabel}`);
  }
  return lines.join('\n');
}

export default function AuditReceiptModal({ isOpen, audit, onClose }) {
  const canvasRef = useRef(null);
  const [copied, setCopied] = useState(false);

  const markdownBrief = useMemo(() => (audit ? buildMarkdownBrief(audit) : ''), [audit]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !audit || !canvasRef.current) return;
    renderAuditReceiptCanvas(canvasRef.current, audit, 'light');
  }, [isOpen, audit]);

  if (!isOpen || !audit || typeof document === 'undefined') return null;

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const slug = String(audit.creatorHandle || audit.creator || 'post')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const link = document.createElement('a');
    link.download = `verity-audit-${slug || 'dossier'}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdownBrief);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Verity Audit Dossier"
      data-lenis-prevent
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-md"
    >
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border border-black/[0.08] bg-[#F6F4EF] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.08] px-6 py-4">
          <div>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#C2410C]">
              RETINA PNG DOSSIER
            </p>
            <h3 className="font-serif text-xl text-[#111318]">
              Shareable Audit Receipt
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close export modal"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-black/[0.1] bg-white text-zinc-600 transition-colors hover:bg-zinc-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Canvas Preview */}
        <div data-lenis-prevent className="custom-scrollbar flex-1 overflow-y-auto p-5 sm:p-6">
          <div className="mx-auto max-w-[440px] overflow-hidden rounded-2xl border border-black/[0.08] shadow-lg">
            <canvas
              ref={canvasRef}
              className="block h-auto w-full"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.08] bg-white/80 px-6 py-4">
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-black/[0.12] bg-white px-4 py-2 text-xs font-medium text-[#111318] transition-colors hover:bg-zinc-50"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                <span>Copied Markdown</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy Verdict Brief</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadPng}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#111318] px-5 py-2 text-xs font-semibold text-white shadow-sm transition-transform hover:scale-[1.01] active:scale-[0.985]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download PNG Receipt</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
