"""
Deterministic Pre-Publish ASCI 2025/2026 Compliance Rubric (`evaluate_asci_compliance`).

Evaluates draft captions, timestamped transcripts, visual overlay durations,
AI/virtual persona indicators (with CCPA joint-liability warning), and
health/finance specialized credential requirements.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

_ACCEPTABLE_TAGS_RE = re.compile(r"(?i)(#ad\b|#sponsored\b|#paidpartnership\b|#paid\s+partnership\b)")
_COLLAB_TAG_RE = re.compile(r"(?i)#collab\b")
_WEAK_TAGS_RE = re.compile(r"(?i)(#thanksto\w*|#gift\b|#gifted\b|#spon\b)")
_VERBAL_DISCLOSURE_RE = re.compile(
    r"(?i)\b(sponsored|paid\s+partnership|paid\s+promotion|ad\b|affiliate|commission|gifted\s+by|partnered\s+with)\b"
)
_AI_PERSONA_RE = re.compile(
    r"(?i)\b(ai\s+influencer|virtual\s+influencer|ai[- ]generated\s+(persona|creator|avatar)|synthetic\s+creator|digital\s+twin)\b"
)
_HEALTH_FINANCE_RE = re.compile(
    r"(?i)\b(supplement|medicine|clinical|cure|weight\s+loss|doctor|dermatologist|skin\s+treatment|investment|stock|mutual\s+fund|crypto|trading|sebi|returns|tax|insurance|loan)\b"
)


def _parse_ts_seconds(raw_ts: Any) -> float:
    if isinstance(raw_ts, (int, float)):
        return max(0.0, float(raw_ts))
    text = str(raw_ts or "").strip()
    if not text:
        return 0.0
    parts = text.split(":")
    try:
        if len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
        return max(0.0, float(text))
    except ValueError:
        return 9999.0


def evaluate_asci_compliance(
    *,
    caption: str = "",
    transcript_segments: Optional[List[Dict[str, Any]]] = None,
    duration_seconds: float = 0.0,
    overlay_duration_seconds: Optional[float] = None,
    comment_only_disclosure: bool = False,
    is_virtual_influencer: bool = False,
    niche: str = "",
) -> Dict[str, Any]:
    """Run the deterministic ASCI 2025/2026 compliance rubric and return a structured scorecard."""
    checks: List[Dict[str, Any]] = []
    remediation: List[str] = []

    raw_lines = [ln.strip() for ln in (caption or "").splitlines() if ln.strip()]
    first_two_lines = "\n".join(raw_lines[:2])
    remaining_lines = "\n".join(raw_lines[2:])

    # 1. Disclosure Tag Validation
    has_accept_top = bool(_ACCEPTABLE_TAGS_RE.search(first_two_lines))
    has_collab_top = bool(_COLLAB_TAG_RE.search(first_two_lines))
    has_accept_buried = bool(_ACCEPTABLE_TAGS_RE.search(remaining_lines))
    has_weak = bool(_WEAK_TAGS_RE.search(caption or ""))

    if comment_only_disclosure:
        checks.append({
            "rule": "disclosure_tag",
            "status": "fail",
            "message": "Comment-only disclosure is non-compliant under ASCI rules. Place #Ad or #Sponsored in the first 2 lines of the caption.",
        })
        remediation.append("Move #Ad / #Sponsored / #PaidPartnership into the first 2 lines of the caption (never comments only).")
    elif has_accept_top:
        checks.append({
            "rule": "disclosure_tag",
            "status": "pass",
            "message": "Valid primary disclosure tag found within the first 2 lines of the caption.",
        })
    elif has_collab_top and not has_accept_top:
        checks.append({
            "rule": "disclosure_tag",
            "status": "fail",
            "message": "Standalone #Collab is insufficient under ASCI rules; pair #Collab with #Ad or #Sponsored in the first 2 lines.",
        })
        remediation.append("Pair #Collab with #Ad or #Sponsored in the first 2 lines of the caption.")
    elif has_accept_buried:
        checks.append({
            "rule": "disclosure_tag",
            "status": "fail",
            "message": "Disclosure tag is buried past line 2 (hidden behind 'more'). Move it into the first 2 lines.",
        })
        remediation.append("Move the disclosure tag above the fold (lines 1–2).")
    elif has_weak:
        checks.append({
            "rule": "disclosure_tag",
            "status": "fail",
            "message": "Weak/ambiguous tag detected (#ThanksTo, #Gift, or #Spon). Use #Ad, #Sponsored, or #PaidPartnership.",
        })
        remediation.append("Replace #ThanksTo / #Gift / #Spon with #Ad, #Sponsored, or #PaidPartnership.")
    else:
        checks.append({
            "rule": "disclosure_tag",
            "status": "fail",
            "message": "No valid ASCI disclosure tag found in the first 2 lines of the caption.",
        })
        remediation.append("Add #Ad, #Sponsored, or #PaidPartnership in the first 2 lines.")

    # 2. Verbal Disclosure Window (00:00-00:10)
    segs = transcript_segments or []
    verbal_found = False
    for seg in segs:
        ts = _parse_ts_seconds(seg.get("timestamp", seg.get("start", 9999)))
        txt = str(seg.get("text") or "")
        if ts <= 10.0 and _VERBAL_DISCLOSURE_RE.search(txt):
            verbal_found = True
            break
    if segs or duration_seconds > 0:
        if verbal_found:
            checks.append({
                "rule": "verbal_disclosure_10s",
                "status": "pass",
                "message": "Clear verbal sponsorship/material-connection disclosure detected within 00:00–00:10.",
            })
        else:
            checks.append({
                "rule": "verbal_disclosure_10s",
                "status": "fail",
                "message": "No clear verbal sponsorship disclosure found in the opening 10 seconds (00:00–00:10).",
            })
            remediation.append("State the paid/sponsored relationship clearly in the first 10 seconds of audio.")

    # 3. Visual Overlay Duration Rules (ASCI Standard)
    dur = max(0.0, float(duration_seconds or 0.0))
    if dur > 0 and overlay_duration_seconds is not None:
        ov = max(0.0, float(overlay_duration_seconds))
        if dur <= 15.0:
            required = 3.0
            label = "at least 3s for videos <=15s"
        elif dur < 120.0:
            required = round(dur / 3.0, 2)
            label = f"at least 1/3 of duration ({required}s for {dur:.0f}s video)"
        else:
            required = dur
            label = f"full video/brand-mention duration ({dur:.0f}s)"
        if ov + 1e-6 >= required:
            checks.append({
                "rule": "visual_overlay_duration",
                "status": "pass",
                "message": f"Visual disclosure overlay ({ov:.1f}s) meets ASCI minimum ({label}).",
            })
        else:
            checks.append({
                "rule": "visual_overlay_duration",
                "status": "fail",
                "message": f"Visual disclosure overlay ({ov:.1f}s) is below ASCI minimum ({label}).",
            })
            remediation.append(f"Keep the visual disclosure overlay visible for {label}.")

    # 4. AI / Virtual Influencer CCPA Joint-Liability Alert
    combined_text = f"{caption}\n{niche}\n" + " ".join(str(s.get("text") or "") for s in segs)
    ai_detected = bool(is_virtual_influencer or _AI_PERSONA_RE.search(combined_text))
    if ai_detected:
        checks.append({
            "rule": "ai_virtual_influencer_ccpa",
            "status": "warning",
            "message": (
                "AI / virtual influencer cue detected. Disclose synthetic/virtual persona clearly. "
                "CCPA joint-liability penalty warning: ₹10 lakh (first offense) to ₹50 lakh (repeat offense), "
                "shared across brand, agency, and creator."
            ),
        })
        remediation.append("Add a prominent AI/virtual persona disclosure to mitigate CCPA ₹10 lakh–₹50 lakh joint-liability risk.")

    # 5. Health / Finance Specialized Credentials Reminder
    if _HEALTH_FINANCE_RE.search(f"{niche}\n{combined_text}"):
        checks.append({
            "rule": "specialized_credentials",
            "status": "warning",
            "message": (
                "Health or finance content detected: prominently display verifiable medical, SEBI, or CA "
                "qualifications upfront under ASCI specialized-sector guidelines."
            ),
        })
        remediation.append("Display verifiable medical / SEBI / CA credentials clearly in the opening frame and caption.")

    has_fail = any(c["status"] == "fail" for c in checks)
    has_warn = any(c["status"] == "warning" for c in checks)
    overall = "fail" if has_fail else ("warning" if has_warn else "pass")

    return {
        "rubric": "ASCI-2025-2026-v1",
        "overall_status": overall,
        "checks": checks,
        "remediation": remediation,
    }
