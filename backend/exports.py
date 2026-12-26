"""Editorial PDF Forensic Reports (ReportLab) & OWASP-safe CSV Exports."""

import csv
import io
import re
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from database import get_campaign_detail, get_campaign_raw

# Verity archival editorial palette
OBS_INK = colors.HexColor("#111318")
MUTED_SLATE = colors.HexColor("#52525B")
HAIRLINE = colors.HexColor("#E4E4E7")
PAPER_TINT = colors.HexColor("#F6F4EF")
WHITE = colors.white

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
_MAX_EXPORT_ITEMS = 25


def safe_pdf_text(value: Any, fallback: str = "") -> str:
    """
    Sanitize text for ReportLab Paragraph:
    - Strip unsupported control chars and non-BMP emojis that break Type1 core fonts.
    - Escape XML entities (&, <, >) so scraped content never breaks ReportLab markup.
    """
    if value is None:
        return xml_escape(fallback)
    raw = str(value)
    # Remove ASCII control characters except newline/space/tab, and drop non-BMP symbols/emojis
    cleaned = "".join(
        ch for ch in raw if (ch == "\n" or ch == "\t" or (ord(ch) >= 32 and ord(ch) <= 0xFFFF))
    )
    cleaned = re.sub(r"[ \t]+", " ", cleaned).strip()
    if not cleaned:
        return xml_escape(fallback)
    return xml_escape(cleaned).replace("\n", "<br/>")


def safe_csv_cell(value: Any) -> str:
    """OWASP CSV formula injection defense: prefix dangerous leading characters with a single quote."""
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in _FORMULA_PREFIXES:
        return f"'{text}"
    return text


def safe_filename(prefix: str, slug: str, ext: str) -> str:
    """Generate ASCII-safe attachment filename stripped of path traversal / header injection chars."""
    clean_prefix = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(prefix or "verity-report")).strip("-").lower()
    clean_slug = re.sub(r"[^a-zA-Z0-9]+", "-", str(slug or "audit")).strip("-").lower()
    clean_slug = clean_slug[:40].strip("-") or "audit"
    clean_ext = re.sub(r"[^a-z0-9]+", "", str(ext or "pdf").lower()) or "pdf"
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    return f"{clean_prefix}-{clean_slug}-{stamp}.{clean_ext}"


def _extract_audit_fields(raw_item: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize either a raw audit payload or a campaign/batch wrapper dict."""
    if not isinstance(raw_item, dict):
        raw_item = {}
    audit = raw_item.get("audit") if isinstance(raw_item.get("audit"), dict) else (
        raw_item.get("result") if isinstance(raw_item.get("result"), dict) else raw_item
    )
    promo = audit.get("promoShare") if isinstance(audit.get("promoShare"), dict) else {}
    verdict = audit.get("finalVerdict") if isinstance(audit.get("finalVerdict"), dict) else {}
    disclosure = audit.get("disclosure") if isinstance(audit.get("disclosure"), dict) else {}
    auth_obj = audit.get("authenticity") if isinstance(audit.get("authenticity"), dict) else {}

    source_url = str(
        raw_item.get("source_url")
        or audit.get("source_url")
        or audit.get("sourceUrl")
        or audit.get("canonical_url")
        or ""
    ).strip()
    platform = str(
        raw_item.get("platform")
        or audit.get("sourcePlatformLabel")
        or audit.get("sourceType")
        or audit.get("source_type")
        or "Audit"
    ).strip()
    creator = str(
        raw_item.get("creator")
        or audit.get("creatorHandle")
        or audit.get("creator")
        or "Creator"
    ).strip()
    title = str(
        raw_item.get("title")
        or audit.get("videoTitle")
        or audit.get("title")
        or "Untitled Content"
    ).strip()

    raw_score = raw_item.get("reliability_score")
    if raw_score is None:
        raw_score = verdict.get("score") if verdict.get("score") is not None else audit.get("reliabilityScore", audit.get("score", 0))
    try:
        reliability_score = max(0, min(100, int(round(float(raw_score or 0)))))
    except (TypeError, ValueError):
        reliability_score = 0

    raw_promo = raw_item.get("promo_percentage")
    if raw_promo is None:
        raw_promo = promo.get("percentage") if promo.get("percentage") is not None else audit.get("promotionalPercentage", 0)
    try:
        promo_percentage = max(0, min(100, int(round(float(raw_promo or 0)))))
    except (TypeError, ValueError):
        promo_percentage = 0

    disclosure_status = str(
        raw_item.get("disclosure_status")
        or disclosure.get("status")
        or audit.get("disclosureStatus")
        or "Unknown"
    ).strip()
    disclosure_details = str(
        disclosure.get("details") or disclosure.get("explanation") or ""
    ).strip()
    verdict_badge = str(
        raw_item.get("verdict_badge")
        or verdict.get("worthTrusting")
        or auth_obj.get("verdictLabel")
        or audit.get("verdict")
        or "Evaluated"
    ).strip()
    creator_stance = str(
        audit.get("creatorStance")
        or audit.get("creator_stance")
        or audit.get("stance")
        or verdict_badge
    ).strip()
    takeaway = str(
        verdict.get("takeaway")
        or auth_obj.get("summaryText")
        or ""
    ).strip()
    claims = audit.get("claims") if isinstance(audit.get("claims"), list) else []
    red_flags = audit.get("redFlags") if isinstance(audit.get("redFlags"), list) else []
    sponsor_windows = promo.get("sponsorWindows") if isinstance(promo.get("sponsorWindows"), list) else []
    transcript = audit.get("transcript") if isinstance(audit.get("transcript"), list) else []
    from_cache = bool(audit.get("from_cache") or raw_item.get("from_cache"))
    cached_at = str(audit.get("cached_at") or raw_item.get("cached_at") or raw_item.get("added_at") or "").strip()

    return {
        "source_url": source_url,
        "platform": platform,
        "creator": creator,
        "title": title,
        "reliability_score": reliability_score,
        "promo_percentage": promo_percentage,
        "disclosure_status": disclosure_status,
        "disclosure_details": disclosure_details,
        "verdict_badge": verdict_badge,
        "creator_stance": creator_stance,
        "takeaway": takeaway,
        "claims": claims,
        "red_flags": red_flags,
        "sponsor_windows": sponsor_windows,
        "transcript_count": len(transcript),
        "from_cache": from_cache,
        "cached_at": cached_at,
        "is_video": bool(audit.get("is_video", False)),
    }


def _is_flagged_status(disclosure_status: str) -> bool:
    text = (disclosure_status or "").lower()
    return any(tok in text for tok in ("undisclosed", "partial", "hidden", "no #ad", "missing", "unmarked"))


def _build_pdf_styles() -> Dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "eyebrow": ParagraphStyle(
            "VerityEyebrow",
            parent=base["Normal"],
            fontName="Courier-Bold",
            fontSize=7.5,
            leading=10,
            textColor=MUTED_SLATE,
            spaceAfter=4,
        ),
        "title": ParagraphStyle(
            "VerityTitle",
            parent=base["Title"],
            fontName="Times-Bold",
            fontSize=20,
            leading=24,
            textColor=OBS_INK,
            alignment=0,
            spaceAfter=4,
        ),
        "subtitle": ParagraphStyle(
            "VeritySubtitle",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9,
            leading=13,
            textColor=MUTED_SLATE,
            spaceAfter=2,
        ),
        "section": ParagraphStyle(
            "VeritySection",
            parent=base["Heading2"],
            fontName="Times-Bold",
            fontSize=12.5,
            leading=16,
            textColor=OBS_INK,
            spaceBefore=12,
            spaceAfter=5,
        ),
        "body": ParagraphStyle(
            "VerityBody",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8.8,
            leading=12.5,
            textColor=OBS_INK,
        ),
        "muted": ParagraphStyle(
            "VerityMuted",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=7.8,
            leading=11,
            textColor=MUTED_SLATE,
        ),
        "kpi_label": ParagraphStyle(
            "VerityKpiLabel",
            parent=base["Normal"],
            fontName="Courier",
            fontSize=6.8,
            leading=9,
            textColor=MUTED_SLATE,
        ),
        "kpi_val": ParagraphStyle(
            "VerityKpiVal",
            parent=base["Normal"],
            fontName="Courier-Bold",
            fontSize=11,
            leading=14,
            textColor=OBS_INK,
        ),
        "cell": ParagraphStyle(
            "VerityCell",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=7.8,
            leading=10.8,
            textColor=OBS_INK,
        ),
        "cell_mono": ParagraphStyle(
            "VerityCellMono",
            parent=base["Normal"],
            fontName="Courier",
            fontSize=7.4,
            leading=10,
            textColor=MUTED_SLATE,
        ),
        "th": ParagraphStyle(
            "VerityTh",
            parent=base["Normal"],
            fontName="Courier-Bold",
            fontSize=7.2,
            leading=9.5,
            textColor=OBS_INK,
        ),
    }


def _draw_page_footer(canvas, doc) -> None:
    canvas.saveState()
    canvas.setStrokeColor(HAIRLINE)
    canvas.setLineWidth(0.5)
    canvas.line(0.6 * inch, 0.55 * inch, letter[0] - 0.6 * inch, 0.55 * inch)
    canvas.setFont("Courier", 7.2)
    canvas.setFillColor(MUTED_SLATE)
    canvas.drawString(0.6 * inch, 0.37 * inch, f"Verity Forensic Brief  ·  Page {doc.page}")
    canvas.drawRightString(
        letter[0] - 0.6 * inch,
        0.37 * inch,
        datetime.now(timezone.utc).strftime("Generated %Y-%m-%d %H:%M UTC"),
    )
    canvas.restoreState()


def _kpi_table(pairs: List[tuple], styles: Dict[str, ParagraphStyle], width: float) -> Table:
    col_w = width / len(pairs)
    data = [
        [Paragraph(safe_pdf_text(lbl.upper()), styles["kpi_label"]) for lbl, _ in pairs],
        [Paragraph(safe_pdf_text(val), styles["kpi_val"]) for _, val in pairs],
    ]
    tbl = Table(data, colWidths=[col_w] * len(pairs))
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PAPER_TINT),
                ("BOX", (0, 0), (-1, -1), 0.6, HAIRLINE),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, HAIRLINE),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, 0), 7),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
                ("TOPPADDING", (0, 1), (-1, 1), 2),
                ("BOTTOMPADDING", (0, 1), (-1, 1), 7),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    return tbl


def build_single_audit_pdf(audit: Dict[str, Any]) -> bytes:
    f = _extract_audit_fields(audit)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=letter,
        leftMargin=0.6 * inch,
        rightMargin=0.6 * inch,
        topMargin=0.55 * inch,
        bottomMargin=0.72 * inch,
        title=f"Verity Forensic Brief — {f['title'][:80]}",
    )
    styles = _build_pdf_styles()
    content_w = letter[0] - 1.2 * inch
    story: List[Any] = []

    mode_tag = "SAVED EVIDENCE" if f["from_cache"] else "LIVE AUDIT"
    utc_stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    # Header band
    header_data = [
        [
            Paragraph(
                safe_pdf_text(f"VERITY · FORENSIC CONTENT BRIEF · {mode_tag}"),
                styles["eyebrow"],
            ),
            Paragraph(safe_pdf_text(utc_stamp), styles["cell_mono"]),
        ],
        [
            Paragraph(safe_pdf_text(f["title"]), styles["title"]),
            Paragraph("", styles["body"]),
        ],
        [
            Paragraph(
                safe_pdf_text(f"{f['platform']}  ·  {f['creator']}"),
                styles["subtitle"],
            ),
            Paragraph("", styles["body"]),
        ],
    ]
    hdr_tbl = Table(header_data, colWidths=[content_w * 0.75, content_w * 0.25])
    hdr_tbl.setStyle(
        TableStyle(
            [
                ("SPAN", (0, 1), (1, 1)),
                ("SPAN", (0, 2), (1, 2)),
                ("BACKGROUND", (0, 0), (-1, -1), PAPER_TINT),
                ("BOX", (0, 0), (-1, -1), 0.6, HAIRLINE),
                ("LEFTPADDING", (0, 0), (-1, -1), 12),
                ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                ("TOPPADDING", (0, 0), (-1, 0), 10),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 10),
                ("ALIGN", (1, 0), (1, 0), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story.append(hdr_tbl)
    if f["source_url"]:
        story.append(Spacer(1, 5))
        story.append(Paragraph(f"Source: {safe_pdf_text(f['source_url'])}", styles["muted"]))
    story.append(Spacer(1, 10))

    # 4-Column Executive Summary Strip
    story.append(
        _kpi_table(
            [
                ("Reliability Score", f"{f['reliability_score']}/100"),
                ("Promo Share", f"{f['promo_percentage']}%"),
                ("Disclosure Status", f["disclosure_status"]),
                ("Creator Stance / Verdict", f["verdict_badge"]),
            ],
            styles,
            content_w,
        )
    )

    # Final Verdict narrative
    story.append(Paragraph("Final Verdict", styles["section"]))
    verdict_text = f["takeaway"] or "No summary narrative was recorded for this audit."
    if f["disclosure_details"]:
        verdict_text = f"{verdict_text} {f['disclosure_details']}"
    story.append(Paragraph(safe_pdf_text(verdict_text), styles["body"]))

    # Optional Pillar 3: Explainable Reliability Breakdown
    rb = audit.get("reliability_breakdown")
    if isinstance(rb, dict) and isinstance(rb.get("components"), list) and rb["components"]:
        story.append(Paragraph("Explainable Reliability Assessment", styles["section"]))
        rb_rows = [
            [
                Paragraph("COMPONENT", styles["th"]),
                Paragraph("WEIGHT", styles["th"]),
                Paragraph("SCORE", styles["th"]),
                Paragraph("IMPACT &amp; EXPLANATION", styles["th"]),
            ]
        ]
        for comp in rb["components"]:
            if not isinstance(comp, dict):
                continue
            rb_rows.append(
                [
                    Paragraph(safe_pdf_text(comp.get("label") or comp.get("key") or ""), styles["cell"]),
                    Paragraph(safe_pdf_text(f"{comp.get('weight_pct', 0)}%"), styles["cell_mono"]),
                    Paragraph(safe_pdf_text(f"{comp.get('score', 0)}/100"), styles["cell_mono"]),
                    Paragraph(
                        safe_pdf_text(f"[{str(comp.get('impact') or 'neutral').upper()}] {comp.get('explanation') or ''}"),
                        styles["cell"],
                    ),
                ]
            )
        rb_tbl = Table(
            rb_rows,
            colWidths=[content_w * 0.24, content_w * 0.10, content_w * 0.11, content_w * 0.55],
            repeatRows=1,
        )
        rb_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), PAPER_TINT),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.7, OBS_INK),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.4, HAIRLINE),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(rb_tbl)

    # Optional Pillar 2: Promotional Evidence Timeline
    pt = audit.get("promotional_timeline")
    if isinstance(pt, list) and pt:
        story.append(Paragraph("Promotional Evidence Timeline", styles["section"]))
        pt_rows = [
            [
                Paragraph("WINDOW", styles["th"]),
                Paragraph("BRAND / SIGNAL", styles["th"]),
                Paragraph("CLASSIFICATION", styles["th"]),
                Paragraph("REASONING", styles["th"]),
            ]
        ]
        for seg in pt:
            if not isinstance(seg, dict):
                continue
            win = f"{seg.get('start_ts') or '—'}–{seg.get('end_ts') or '—'}"
            brand = f"{seg.get('brand_or_product') or '—'} ({seg.get('signal_type') or 'cue'})"
            cls_txt = f"{seg.get('classification') or '—'} ({'Disclosed' if seg.get('disclosure_detected') else 'No disclosure'})"
            pt_rows.append(
                [
                    Paragraph(safe_pdf_text(win), styles["cell_mono"]),
                    Paragraph(safe_pdf_text(brand), styles["cell"]),
                    Paragraph(safe_pdf_text(cls_txt), styles["cell"]),
                    Paragraph(safe_pdf_text(seg.get("reasoning") or ""), styles["cell"]),
                ]
            )
        pt_tbl = Table(
            pt_rows,
            colWidths=[content_w * 0.14, content_w * 0.24, content_w * 0.24, content_w * 0.38],
            repeatRows=1,
        )
        pt_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), PAPER_TINT),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.7, OBS_INK),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.4, HAIRLINE),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(pt_tbl)

    # Claim-by-Claim Evidence Ledger
    story.append(Paragraph("Claim-by-Claim Evidence Ledger", styles["section"]))
    if f["claims"]:
        claim_rows = [
            [
                Paragraph("TIME", styles["th"]),
                Paragraph("EXTRACTED CLAIM", styles["th"]),
                Paragraph("VERDICT", styles["th"]),
                Paragraph("EVIDENCE &amp; SOURCES", styles["th"]),
            ]
        ]
        for c in f["claims"]:
            if not isinstance(c, dict):
                continue
            ts = safe_pdf_text(c.get("timestamp") or "—")
            quote = safe_pdf_text(c.get("quote") or c.get("claim") or "—")
            c_verdict = safe_pdf_text(c.get("verdict") or "Unverified")
            exp_parts = []
            if c.get("explanation"):
                exp_parts.append(str(c["explanation"]))
            if c.get("sourceNote"):
                exp_parts.append(f"Basis: {c['sourceNote']}")
            if not exp_parts:
                exp_parts.append("Insufficient evidence recorded.")
            claim_rows.append(
                [
                    Paragraph(ts, styles["cell_mono"]),
                    Paragraph(quote, styles["cell"]),
                    Paragraph(c_verdict, styles["cell_mono"]),
                    Paragraph(safe_pdf_text(" ".join(exp_parts)), styles["cell"]),
                ]
            )
        c_tbl = Table(
            claim_rows,
            colWidths=[content_w * 0.10, content_w * 0.34, content_w * 0.16, content_w * 0.40],
            repeatRows=1,
        )
        c_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), PAPER_TINT),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.8, OBS_INK),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.4, HAIRLINE),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        story.append(c_tbl)
    else:
        story.append(
            Paragraph(
                safe_pdf_text("No discrete factual claims were extracted for this item (e.g., image-only or unverified commentary)."),
                styles["muted"],
            )
        )

    # Promotional & Manipulation Signals
    story.append(Paragraph("Promotional &amp; Manipulation Signals", styles["section"]))
    signals: List[str] = []
    for win in f["sponsor_windows"]:
        if isinstance(win, dict):
            rng = f"{win.get('start') or '?'}–{win.get('end') or '?'}"
            signals.append(f"Promo Window ({rng}): {win.get('label') or win.get('type') or 'Sponsored segment'}")
    for rf in f["red_flags"]:
        if isinstance(rf, dict):
            sev = str(rf.get("severity") or "note").upper()
            signals.append(f"[{sev}] {rf.get('title') or 'Signal'}: {rf.get('detail') or ''}")
        elif isinstance(rf, str) and rf.strip():
            signals.append(rf.strip())
    if signals:
        for sig in signals:
            story.append(Paragraph(f"• {safe_pdf_text(sig)}", styles["body"]))
            story.append(Spacer(1, 2))
    else:
        story.append(Paragraph("None detected.", styles["muted"]))

    # Coverage & Limitations Footer
    story.append(Spacer(1, 12))
    story.append(HRFlowable(width="100%", thickness=0.6, color=HAIRLINE))
    story.append(Spacer(1, 6))
    cov = audit.get("analysis_coverage")
    if isinstance(cov, dict):
        aud_info = cov.get("audio_transcription") or {}
        cov_line = (
            f"Coverage: Audio {aud_info.get('status', 'unknown')} ({aud_info.get('method', 'none')}, "
            f"{aud_info.get('word_count', 0)} words) · Frames inspected: {cov.get('visual_frames_inspected', 0)} · "
            f"OCR: {'Available' if cov.get('ocr_available') else 'Unavailable'} · "
            f"Sources checked: {cov.get('sources_checked_count', 0)}."
        )
        unverified_parts = cov.get("unverified_parts") or []
        if unverified_parts:
            cov_line += " Limitations: " + " | ".join(str(p) for p in unverified_parts[:4])
    else:
        transcript_note = (
            f"{f['transcript_count']} transcript segment(s) available."
            if f["transcript_count"] > 0
            else "No spoken transcript segments recorded (caption/visual/metadata analysis)."
        )
        cov_line = f"Coverage & Limitations: {transcript_note}"
    story.append(
        Paragraph(
            safe_pdf_text(
                f"{cov_line} Promotional share and disclosure flags represent automated forensic signals grounded in observable content and public evidence—not legal proof of commercial contracts or undisclosed payments."
            ),
            styles["muted"],
        )
    )

    doc.build(story, onFirstPage=_draw_page_footer, onLaterPages=_draw_page_footer)
    return buf.getvalue()


def build_collection_pdf(
    title: str,
    subtitle: str,
    items: List[Dict[str, Any]],
    notes: str = "",
) -> bytes:
    parsed = [_extract_audit_fields(it) for it in (items or [])]
    count = len(parsed)
    avg_rel = round(sum(i["reliability_score"] for i in parsed) / count) if count else 0
    avg_promo = round(sum(i["promo_percentage"] for i in parsed) / count) if count else 0
    flagged = sum(1 for i in parsed if _is_flagged_status(i["disclosure_status"]))

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=letter,
        leftMargin=0.6 * inch,
        rightMargin=0.6 * inch,
        topMargin=0.55 * inch,
        bottomMargin=0.72 * inch,
        title=f"Verity Report — {title[:80]}",
    )
    styles = _build_pdf_styles()
    content_w = letter[0] - 1.2 * inch
    story: List[Any] = []

    story.append(Paragraph("VERITY · COLLECTION FORENSIC REPORT", styles["eyebrow"]))
    story.append(Paragraph(safe_pdf_text(title or "Verity Batch / Campaign Report"), styles["title"]))
    if subtitle:
        story.append(Paragraph(safe_pdf_text(subtitle), styles["subtitle"]))
    if notes:
        story.append(Paragraph(safe_pdf_text(notes), styles["muted"]))
    story.append(Spacer(1, 10))

    story.append(
        _kpi_table(
            [
                ("Creators Audited", str(count)),
                ("Avg Reliability", f"{avg_rel}/100" if count else "—"),
                ("Avg Promo Share", f"{avg_promo}%" if count else "—"),
                ("Flagged / Undisclosed", str(flagged)),
            ],
            styles,
            content_w,
        )
    )

    story.append(Paragraph("Comparison Summary", styles["section"]))
    rows = [
        [
            Paragraph("CREATOR", styles["th"]),
            Paragraph("PLATFORM", styles["th"]),
            Paragraph("SCORE", styles["th"]),
            Paragraph("PROMO", styles["th"]),
            Paragraph("DISCLOSURE", styles["th"]),
            Paragraph("VERDICT", styles["th"]),
        ]
    ]
    for f in parsed:
        rows.append(
            [
                Paragraph(safe_pdf_text(f["creator"]), styles["cell"]),
                Paragraph(safe_pdf_text(f["platform"]), styles["cell"]),
                Paragraph(safe_pdf_text(f"{f['reliability_score']}/100"), styles["cell_mono"]),
                Paragraph(safe_pdf_text(f"{f['promo_percentage']}%"), styles["cell_mono"]),
                Paragraph(safe_pdf_text(f["disclosure_status"]), styles["cell"]),
                Paragraph(safe_pdf_text(f["verdict_badge"]), styles["cell"]),
            ]
        )
    comp_tbl = Table(
        rows,
        colWidths=[
            content_w * 0.21,
            content_w * 0.14,
            content_w * 0.11,
            content_w * 0.10,
            content_w * 0.22,
            content_w * 0.22,
        ],
        repeatRows=1,
    )
    comp_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), PAPER_TINT),
                ("LINEBELOW", (0, 0), (-1, 0), 0.8, OBS_INK),
                ("LINEBELOW", (0, 1), (-1, -1), 0.4, HAIRLINE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(comp_tbl)

    story.append(Paragraph("Per-Creator Forensic Breakdowns", styles["section"]))
    for idx, f in enumerate(parsed, start=1):
        story.append(
            Paragraph(
                safe_pdf_text(f"{idx}. {f['creator']} — {f['title']}"),
                ParagraphStyle(
                    f"ItemHead{idx}",
                    parent=styles["body"],
                    fontName="Times-Bold",
                    fontSize=10.5,
                    leading=14,
                    spaceBefore=7,
                    spaceAfter=2,
                ),
            )
        )
        if f["source_url"]:
            story.append(Paragraph(safe_pdf_text(f["source_url"]), styles["muted"]))
        summary_line = (
            f"Reliability: {f['reliability_score']}/100  ·  Promo: {f['promo_percentage']}%  ·  "
            f"Disclosure: {f['disclosure_status']}  ·  Verdict: {f['verdict_badge']}"
        )
        story.append(Paragraph(safe_pdf_text(summary_line), styles["cell_mono"]))
        if f["takeaway"]:
            story.append(Paragraph(safe_pdf_text(f["takeaway"]), styles["body"]))
        if f["claims"]:
            top_claims = f["claims"][:3]
            for c in top_claims:
                if isinstance(c, dict):
                    story.append(
                        Paragraph(
                            safe_pdf_text(f"• [{c.get('verdict') or 'Unverified'}] {c.get('quote') or ''}"),
                            styles["muted"],
                        )
                    )
        story.append(Spacer(1, 3))
        story.append(HRFlowable(width="100%", thickness=0.4, color=HAIRLINE))

    story.append(Spacer(1, 10))
    story.append(
        Paragraph(
            safe_pdf_text(
                "Coverage & Limitations: Automated forensic signals derived from observable transcript, frame, caption, and public web evidence. These indicators do not constitute legal proof of commercial contracts or undisclosed payments."
            ),
            styles["muted"],
        )
    )

    doc.build(story, onFirstPage=_draw_page_footer, onLaterPages=_draw_page_footer)
    return buf.getvalue()


def build_single_audit_csv(audit: Dict[str, Any]) -> bytes:
    f = _extract_audit_fields(audit)
    out = io.StringIO()
    writer = csv.writer(out)
    headers = [
        "platform",
        "creator",
        "title",
        "source_url",
        "reliability_score",
        "promo_percentage",
        "disclosure_status",
        "verdict_badge",
        "claim_timestamp",
        "claim_text",
        "claim_verdict",
        "claim_evidence",
    ]
    writer.writerow(headers)

    if f["claims"]:
        for c in f["claims"]:
            if not isinstance(c, dict):
                continue
            evidence_text = " ".join(
                part for part in [str(c.get("explanation") or "").strip(), str(c.get("sourceNote") or "").strip()] if part
            )
            writer.writerow(
                [
                    safe_csv_cell(f["platform"]),
                    safe_csv_cell(f["creator"]),
                    safe_csv_cell(f["title"]),
                    safe_csv_cell(f["source_url"]),
                    safe_csv_cell(f["reliability_score"]),
                    safe_csv_cell(f["promo_percentage"]),
                    safe_csv_cell(f["disclosure_status"]),
                    safe_csv_cell(f["verdict_badge"]),
                    safe_csv_cell(c.get("timestamp") or ""),
                    safe_csv_cell(c.get("quote") or c.get("claim") or ""),
                    safe_csv_cell(c.get("verdict") or "Unverified"),
                    safe_csv_cell(evidence_text),
                ]
            )
    else:
        writer.writerow(
            [
                safe_csv_cell(f["platform"]),
                safe_csv_cell(f["creator"]),
                safe_csv_cell(f["title"]),
                safe_csv_cell(f["source_url"]),
                safe_csv_cell(f["reliability_score"]),
                safe_csv_cell(f["promo_percentage"]),
                safe_csv_cell(f["disclosure_status"]),
                safe_csv_cell(f["verdict_badge"]),
                "",
                "",
                "",
                safe_csv_cell(f["takeaway"]),
            ]
        )

    return out.getvalue().encode("utf-8-sig")


def build_collection_csv(items: List[Dict[str, Any]], collection_name: str = "") -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    headers = [
        "collection",
        "audited_at",
        "platform",
        "creator",
        "title",
        "source_url",
        "reliability_score",
        "promo_percentage",
        "disclosure_status",
        "creator_stance",
        "verdict_badge",
        "claims_count",
        "red_flags_count",
        "final_verdict",
    ]
    writer.writerow(headers)

    for raw in items or []:
        f = _extract_audit_fields(raw)
        writer.writerow(
            [
                safe_csv_cell(collection_name),
                safe_csv_cell(f["cached_at"] or raw.get("updated_at") or raw.get("created_at") or ""),
                safe_csv_cell(f["platform"]),
                safe_csv_cell(f["creator"]),
                safe_csv_cell(f["title"]),
                safe_csv_cell(f["source_url"]),
                safe_csv_cell(f["reliability_score"]),
                safe_csv_cell(f["promo_percentage"]),
                safe_csv_cell(f["disclosure_status"]),
                safe_csv_cell(f["creator_stance"]),
                safe_csv_cell(f["verdict_badge"]),
                safe_csv_cell(len(f["claims"])),
                safe_csv_cell(len(f["red_flags"])),
                safe_csv_cell(f["takeaway"]),
            ]
        )

    return out.getvalue().encode("utf-8-sig")


class ExportRequest(BaseModel):
    mode: str = "single"  # "single" | "batch"
    title: str = ""
    subtitle: str = ""
    notes: str = ""
    audit: Optional[Dict[str, Any]] = None
    items: List[Dict[str, Any]] = Field(default_factory=list)


def build_exports_router(get_current_user: Callable[..., Dict[str, Any]]) -> APIRouter:
    router = APIRouter(tags=["exports"])

    @router.post("/api/exports/pdf")
    def export_pdf_endpoint(payload: ExportRequest):
        mode = (payload.mode or "single").strip().lower()
        if mode == "batch":
            items = payload.items or []
            if not items:
                raise HTTPException(status_code=400, detail="Provide at least one audit item to export.")
            if len(items) > _MAX_EXPORT_ITEMS:
                raise HTTPException(status_code=400, detail=f"Cannot export more than {_MAX_EXPORT_ITEMS} items at once.")
            title = (payload.title or "Batch Forensic Brief").strip()[:120]
            pdf_bytes = build_collection_pdf(
                title=title,
                subtitle=(payload.subtitle or "").strip()[:160],
                items=items,
                notes=(payload.notes or "").strip()[:400],
            )
            fname = safe_filename("verity-batch", title, "pdf")
        else:
            audit = payload.audit or (payload.items[0] if payload.items else None)
            if not isinstance(audit, dict):
                raise HTTPException(status_code=400, detail="Missing audit payload for PDF export.")
            slug = str(audit.get("creatorHandle") or audit.get("creator") or audit.get("videoTitle") or "audit")
            pdf_bytes = build_single_audit_pdf(audit)
            fname = safe_filename("verity-report", slug, "pdf")

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )

    @router.post("/api/exports/csv")
    def export_csv_endpoint(payload: ExportRequest):
        mode = (payload.mode or "single").strip().lower()
        if mode == "batch":
            items = payload.items or []
            if not items:
                raise HTTPException(status_code=400, detail="Provide at least one audit item to export.")
            if len(items) > _MAX_EXPORT_ITEMS:
                raise HTTPException(status_code=400, detail=f"Cannot export more than {_MAX_EXPORT_ITEMS} items at once.")
            title = (payload.title or "Batch Audit").strip()[:120]
            csv_bytes = build_collection_csv(items, collection_name=title)
            fname = safe_filename("verity-batch", title, "csv")
        else:
            audit = payload.audit or (payload.items[0] if payload.items else None)
            if not isinstance(audit, dict):
                raise HTTPException(status_code=400, detail="Missing audit payload for CSV export.")
            slug = str(audit.get("creatorHandle") or audit.get("creator") or audit.get("videoTitle") or "audit")
            csv_bytes = build_single_audit_csv(audit)
            fname = safe_filename("verity-report", slug, "csv")

        return Response(
            content=csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )

    @router.get("/api/campaigns/{campaign_id}/export")
    def export_campaign_endpoint(
        campaign_id: str,
        format: str = Query(default="pdf", pattern="^(pdf|csv)$"),
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        raw = get_campaign_raw(campaign_id)
        if raw is None:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        if int(raw["user_id"]) != uid:
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to export this campaign.",
            )
        detail = get_campaign_detail(campaign_id, uid)
        if detail is None:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        items = detail.get("items") or []
        name = str(detail.get("name") or "Campaign")
        brand = str(detail.get("client_brand") or "")
        notes = str(detail.get("notes") or "")

        if format == "csv":
            csv_bytes = build_collection_csv(items, collection_name=name)
            fname = safe_filename("verity-campaign", name, "csv")
            return Response(
                content=csv_bytes,
                media_type="text/csv; charset=utf-8",
                headers={
                    "Content-Disposition": f'attachment; filename="{fname}"',
                    "Cache-Control": "no-store",
                },
            )

        pdf_bytes = build_collection_pdf(
            title=name,
            subtitle=f"Client / Brand: {brand}" if brand else "",
            items=items,
            notes=notes,
        )
        fname = safe_filename("verity-campaign", name, "pdf")
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "Cache-Control": "no-store",
            },
        )

    return router
