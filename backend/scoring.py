"""Pure, deterministic forensic normalization & explainable scoring engine (verity-score-v1)."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

ALLOWED_STANCES = (
    "ENDORSES",
    "DEBUNKS",
    "QUESTIONS",
    "REPORTS_NEUTRALLY",
    "SARCASTIC_MOCKERY",
    "UNCLEAR",
)
ALLOWED_VERDICTS = ("Verified", "Exaggerated", "Misleading", "Unverified")
ALLOWED_CONFIDENCE = ("High", "Medium", "Low")
ALLOWED_SIGNAL_TYPES = (
    "explicit_ad_tag",
    "affiliate_code_or_link",
    "direct_cta_funnel",
    "paid_partnership_mention",
    "product_appearance_only",
    "unverified_brand_mention",
)
ALLOWED_CLASSIFICATIONS = (
    "Disclosed promotion",
    "Evidence-backed undisclosed promo",
    "Own Product / Service",
    "Potential promotional signal",
    "Insufficient evidence",
)
NON_COMMERCIAL_PROOF_SIGNALS = frozenset(
    ("product_appearance_only", "unverified_brand_mention")
)
COMMERCIAL_PROOF_SIGNALS = frozenset(
    (
        "explicit_ad_tag",
        "affiliate_code_or_link",
        "direct_cta_funnel",
        "paid_partnership_mention",
    )
)


def _clamp_int(value: float, low: int = 0, high: int = 100) -> int:
    return max(low, min(high, int(round(value))))


def _validate_source_url(raw_url: Any) -> Optional[str]:
    text = str(raw_url or "").strip()
    if not text:
        return None
    try:
        parsed = urlparse(text)
    except Exception:
        return None
    if parsed.scheme.lower() not in ("http", "https"):
        return None
    host = (parsed.hostname or "").strip().lower()
    if not host or "." not in host or host in ("localhost", "127.0.0.1"):
        return None
    return text


def _extract_domain(url: str) -> Optional[str]:
    try:
        host = (urlparse(url).hostname or "").strip().lower()
        return host.removeprefix("www.") if host else None
    except Exception:
        return None


def _normalize_str_list(raw: Any, max_items: int = 6) -> List[str]:
    if not isinstance(raw, list):
        return []
    out: List[str] = []
    for item in raw:
        s = str(item or "").strip()
        if s:
            out.append(s[:400])
        if len(out) >= max_items:
            break
    return out


def _normalize_sources(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    seen: set[str] = set()
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        url = _validate_source_url(entry.get("url"))
        if not url or url in seen:
            continue
        seen.add(url)
        title = str(entry.get("title") or _extract_domain(url) or "Source").strip()[:180]
        raw_date = entry.get("published_date")
        pub_date = str(raw_date).strip()[:40] if raw_date not in (None, "", "null", "None") else None
        out.append({"title": title, "url": url, "published_date": pub_date})
        if len(out) >= 8:
            break
    return out


def normalize_claim_entry(
    claim: Dict[str, Any],
    idx: int,
    default_stance: str = "REPORTS_NEUTRALLY",
) -> Dict[str, Any]:
    """Normalize a claim into Verity's enriched Claim Evidence Ledger schema (backward compatible)."""
    raw_verdict = str(claim.get("verdict") or "").strip()
    verdict_map = {
        "verified": "Verified",
        "exaggerated": "Exaggerated",
        "misleading": "Misleading",
        "unverified": "Unverified",
        "uncertain": "Unverified",
        "insufficient evidence": "Unverified",
        "unconfirmed": "Unverified",
    }
    verdict = verdict_map.get(raw_verdict.lower(), raw_verdict)
    if verdict not in ALLOWED_VERDICTS:
        verdict = "Unverified"

    raw_stance = str(claim.get("creator_stance") or default_stance or "UNCLEAR").strip().upper()
    stance = raw_stance if raw_stance in ALLOWED_STANCES else "UNCLEAR"

    quote = str(claim.get("quote") or claim.get("statement") or "").strip()
    statement = str(claim.get("statement") or quote).strip()
    explanation = str(claim.get("explanation") or "").strip()
    source_note = str(claim.get("sourceNote") or "Google Search grounded review").strip()
    timestamp = str(claim.get("timestamp") or "Post / Caption").strip()

    supporting = _normalize_str_list(claim.get("supporting_evidence"))
    contradicting = _normalize_str_list(claim.get("contradicting_evidence"))
    sources = _normalize_sources(claim.get("sources"))

    raw_conf = str(claim.get("confidence") or "").strip().capitalize()
    if raw_conf in ALLOWED_CONFIDENCE:
        confidence = raw_conf
    elif verdict == "Unverified" or (not sources and not supporting and not contradicting):
        confidence = "Low"
    elif sources and verdict in ("Verified", "Misleading"):
        confidence = "High"
    else:
        confidence = "Medium"

    raw_uncertainty = str(claim.get("uncertainty_reason") or "").strip()
    if verdict == "Unverified" and not raw_uncertainty:
        raw_uncertainty = "No authoritative primary source verified this claim during the audit."
    elif confidence == "Low" and not raw_uncertainty:
        raw_uncertainty = "Limited corroborating primary sources retrieved."
    elif confidence == "Medium" and not raw_uncertainty:
        raw_uncertainty = "Based on partial or secondary context; verify primary source directly."
    elif confidence == "High" and sources:
        raw_uncertainty = str(claim.get("uncertainty_reason") or "").strip()

    return {
        "id": str(claim.get("id") or f"c{idx}"),
        "timestamp": timestamp,
        "quote": quote or statement,
        "statement": statement or quote,
        "creator_stance": stance,
        "verdict": verdict,
        "explanation": explanation,
        "sourceNote": source_note,
        "supporting_evidence": supporting,
        "contradicting_evidence": contradicting,
        "sources": sources,
        "confidence": confidence,
        "uncertainty_reason": raw_uncertainty,
    }


def normalize_promotional_timeline(
    raw_timeline: Any,
    disclosure_status: str,
    sponsor_windows: List[Dict[str, Any]],
) -> Tuple[List[Dict[str, Any]], bool]:
    """
    Normalize promotional_timeline[] and enforce the non-accusation forensic rule:
    - product_appearance_only / unverified_brand_mention MUST NEVER be classified
      as 'Evidence-backed undisclosed promo'.
    Returns (timeline_list, has_commercial_evidence).
    """
    out: List[Dict[str, Any]] = []
    source_rows: List[Dict[str, Any]] = []
    if isinstance(raw_timeline, list) and raw_timeline:
        source_rows = [r for r in raw_timeline if isinstance(r, dict)]
    elif isinstance(sponsor_windows, list) and sponsor_windows:
        # Synthesize structured timeline rows cleanly from legacy sponsor_windows
        disc_lower = (disclosure_status or "").lower()
        is_disclosed = "explicit" in disc_lower or "#ad" in disc_lower
        for win in sponsor_windows:
            if not isinstance(win, dict):
                continue
            w_type = str(win.get("type") or "").lower()
            if w_type == "affiliate":
                sig = "affiliate_code_or_link"
            elif w_type == "self_promo":
                sig = "direct_cta_funnel"
            elif is_disclosed:
                sig = "explicit_ad_tag"
            else:
                sig = "paid_partnership_mention"
            source_rows.append(
                {
                    "start_ts": win.get("start") or win.get("startLabel") or "Caption",
                    "end_ts": win.get("end") or win.get("endLabel") or "Caption",
                    "brand_or_product": win.get("label") or "Promotional segment",
                    "signal_type": sig,
                    "disclosure_detected": is_disclosed,
                    "classification": (
                        "Disclosed promotion"
                        if is_disclosed
                        else "Evidence-backed undisclosed promo"
                        if "undisclosed" in disc_lower
                        else "Potential promotional signal"
                    ),
                    "reasoning": f"Derived from detected {w_type or 'commercial'} window.",
                }
            )

    has_commercial_evidence = False
    is_self_promo_audit = "self-promo" in str(disclosure_status or "").lower()
    for entry in source_rows:
        sig = str(entry.get("signal_type") or "unverified_brand_mention").strip().lower()
        if sig not in ALLOWED_SIGNAL_TYPES:
            sig = "unverified_brand_mention"

        disclosure_detected = bool(entry.get("disclosure_detected"))
        if sig == "explicit_ad_tag":
            disclosure_detected = True

        classification = str(entry.get("classification") or "").strip()
        reasoning = str(entry.get("reasoning") or "").strip()
        is_self_promo_seg = False

        # HARD FORENSIC RULE: passive/unverified brand mention NEVER implies undisclosed promo
        if sig in NON_COMMERCIAL_PROOF_SIGNALS:
            if classification in ("Evidence-backed undisclosed promo", "Own Product / Service") or classification not in ALLOWED_CLASSIFICATIONS:
                classification = "Insufficient evidence" if not reasoning else "Potential promotional signal"
                note = "Brand/product appearance alone lacks affiliate, link, or sponsorship proof; downgraded to prevent false accusation."
                reasoning = f"{reasoning} {note}".strip()
        else:
            has_commercial_evidence = True
            if is_self_promo_audit and not disclosure_detected and classification not in ("Evidence-backed undisclosed promo", "Disclosed promotion"):
                classification = "Own Product / Service"
                is_self_promo_seg = True
            elif classification == "Own Product / Service":
                is_self_promo_seg = True
            elif classification not in ALLOWED_CLASSIFICATIONS:
                classification = (
                    "Disclosed promotion"
                    if disclosure_detected
                    else "Evidence-backed undisclosed promo"
                    if sig in COMMERCIAL_PROOF_SIGNALS
                    else "Potential promotional signal"
                )
            elif disclosure_detected and classification == "Evidence-backed undisclosed promo":
                classification = "Disclosed promotion"

        if not reasoning:
            reasoning = (
                "Explicit disclosure signal detected."
                if disclosure_detected
                else "Creator promotes their own product, agency, or service."
                if is_self_promo_seg
                else "Observed commercial cue requiring viewer awareness."
            )

        out.append(
            {
                "start_ts": str(entry.get("start_ts") or "Caption").strip()[:24],
                "end_ts": str(entry.get("end_ts") or entry.get("start_ts") or "Caption").strip()[:24],
                "brand_or_product": str(entry.get("brand_or_product") or "Mentioned brand").strip()[:120],
                "signal_type": sig,
                "disclosure_detected": disclosure_detected,
                "classification": classification,
                "is_self_promo": is_self_promo_seg,
                "reasoning": reasoning[:400],
            }
        )

    return out, has_commercial_evidence


def build_analysis_coverage(
    *,
    transcript_segments: List[Dict[str, Any]],
    frame_paths_count: int,
    is_video: bool,
    source_type: str,
    claims: List[Dict[str, Any]],
    transcription_method: Optional[str] = None,
) -> Dict[str, Any]:
    """Build deterministic runtime coverage & limitations metadata."""
    words = sum(
        len(str(seg.get("text") or "").split())
        for seg in (transcript_segments or [])
        if isinstance(seg, dict)
    )
    st_lower = str(source_type or "").lower()
    is_text_only = (not is_video) and frame_paths_count == 0

    if words > 0:
        audio_status = "completed"
        if transcription_method:
            method = transcription_method
        elif st_lower == "youtube" and is_video:
            method = "youtube_captions"
        else:
            method = "groq_whisper"
    elif is_text_only:
        audio_status = "not_applicable"
        method = "none"
    else:
        audio_status = "unavailable"
        method = "none"

    domains_set: List[str] = []
    seen_domains: set[str] = set()
    sources_count = 0
    for c in claims or []:
        if not isinstance(c, dict):
            continue
        for src in c.get("sources") or []:
            if isinstance(src, dict) and src.get("url"):
                sources_count += 1
                dom = _extract_domain(src["url"])
                if dom and dom not in seen_domains:
                    seen_domains.add(dom)
                    domains_set.append(dom)

    unverified_parts: List[str] = []
    if audio_status == "unavailable":
        unverified_parts.append("No audio transcript available — audit relied on visual/caption signals only.")
    elif audio_status == "not_applicable":
        unverified_parts.append("Text/image post with no audio track.")
    if frame_paths_count == 0 and is_video:
        unverified_parts.append("No video frames were inspected; visual-only overlays may be missed.")

    unverified_claims_cnt = sum(
        1 for c in (claims or []) if isinstance(c, dict) and c.get("verdict") == "Unverified"
    )
    if unverified_claims_cnt > 0:
        unverified_parts.append(
            f"{unverified_claims_cnt} claim{'s' if unverified_claims_cnt != 1 else ''} lacked verifiable primary sources."
        )
    if not claims:
        unverified_parts.append("No discrete verifiable factual claims were extracted from this post.")

    return {
        "audio_transcription": {
            "status": audio_status,
            "method": method,
            "word_count": int(words),
        },
        "visual_frames_inspected": int(max(0, frame_paths_count)),
        "ocr_available": bool(frame_paths_count > 0),
        "sources_checked_count": int(sources_count),
        "source_domains": domains_set[:12],
        "unverified_parts": unverified_parts,
    }


def _impact_for(score: int) -> str:
    if score >= 75:
        return "positive"
    if score >= 45:
        return "neutral"
    return "negative"


def compute_reliability_breakdown(
    *,
    claims: List[Dict[str, Any]],
    promotional_timeline: List[Dict[str, Any]],
    disclosure_status: str,
    red_flags: List[Dict[str, Any]],
    analysis_coverage: Dict[str, Any],
    creator_stance: str = "REPORTS_NEUTRALLY",
    raw_llm_score: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Deterministic explainable 4-component reliability score (verity-score-v1):
      - Factual Accuracy:        40% (stance-aware)
      - Evidence Quality:        25%
      - Disclosure Transparency: 20%
      - Manipulation Signals:    15%
    """
    norm_stance = str(creator_stance or "REPORTS_NEUTRALLY").upper()
    is_debunk_or_critique = norm_stance in ("DEBUNKS", "SARCASTIC_MOCKERY", "QUESTIONS")

    # 1. Factual Accuracy (40%)
    total_claims = len(claims or [])
    verified = sum(1 for c in claims if c.get("verdict") == "Verified")
    exaggerated = sum(1 for c in claims if c.get("verdict") == "Exaggerated")
    misleading = sum(1 for c in claims if c.get("verdict") == "Misleading")
    unverified = sum(1 for c in claims if c.get("verdict") == "Unverified")

    if total_claims == 0:
        factual_score = _clamp_int(float(raw_llm_score if raw_llm_score is not None else 70))
        factual_exp = "No discrete factual claims extracted; baseline score reflects qualitative context."
    elif is_debunk_or_critique:
        # Accurate debunkers/satirists earn high factual score even when discussing misleading third-party claims
        factual_score = _clamp_int(92 - unverified * 4)
        factual_exp = f"Creator stance ({norm_stance}) separates critique from endorsement across {total_claims} claim(s)."
    else:
        base_fact = 95 - exaggerated * 16 - misleading * 42 - unverified * 8 + min(5, verified * 2)
        if misleading > 0 and verified == 0:
            base_fact = min(base_fact, 45)
        factual_score = _clamp_int(base_fact)
        factual_exp = (
            f"{verified} verified, {exaggerated} exaggerated, {misleading} misleading, {unverified} unverified."
        )

    # 2. Evidence Quality (25%)
    sources_cnt = int(analysis_coverage.get("sources_checked_count") or 0)
    frames_cnt = int(analysis_coverage.get("visual_frames_inspected") or 0)
    audio_status = str((analysis_coverage.get("audio_transcription") or {}).get("status") or "unavailable")
    base_ev = 55
    if audio_status == "completed":
        base_ev += 15
    elif audio_status == "not_applicable":
        base_ev += 8
    if frames_cnt > 0:
        base_ev += 10
    if sources_cnt >= 3:
        base_ev += 20
    elif sources_cnt >= 1:
        base_ev += 12
    elif total_claims > 0:
        base_ev = min(base_ev - 10, 52)
    if total_claims > 0 and unverified == total_claims:
        base_ev = min(base_ev, 48)
    evidence_score = _clamp_int(base_ev)
    evidence_exp = f"{sources_cnt} source link(s) cited, {frames_cnt} frame(s) inspected, audio {audio_status}."

    # 3. Disclosure Transparency (20%)
    disc_lower = str(disclosure_status or "").lower()
    has_evidence_undisclosed = any(
        item.get("classification") == "Evidence-backed undisclosed promo"
        for item in (promotional_timeline or [])
    )
    has_potential_only = any(
        item.get("classification") in ("Potential promotional signal", "Insufficient evidence")
        for item in (promotional_timeline or [])
    ) and not has_evidence_undisclosed

    if has_evidence_undisclosed or "undisclosed promo" in disc_lower:
        disc_score = 22
        disc_exp = "Evidence-backed undisclosed commercial promotion significantly reduced transparency score."
    elif "explicitly disclosed" in disc_lower or "#ad" in disc_lower:
        disc_score = 100
        disc_exp = "Promotional relationship was explicitly disclosed to viewers."
    elif "self-promo" in disc_lower:
        disc_score = 76
        disc_exp = "Creator promotes their own product or funnel; clearly separated from organic editorial claims."
    elif has_potential_only:
        disc_score = 88
        disc_exp = "Passive or unverified brand cue noted without penalizing as undisclosed sponsorship."
    else:
        disc_score = 100
        disc_exp = "No undisclosed commercial sponsorship or affiliate evidence detected."

    # 4. Manipulation Signals (15%)
    penalty = 0
    for rf in red_flags or []:
        if not isinstance(rf, dict):
            continue
        sev = str(rf.get("severity") or "medium").lower()
        if sev == "high":
            penalty += 35
        elif sev == "medium":
            penalty += 15
        else:
            penalty += 6
    manip_score = _clamp_int(100 - penalty)
    manip_exp = (
        f"{len(red_flags)} concrete manipulation/red-flag signal(s) reduced this component by {min(100, penalty)} pts."
        if red_flags
        else "No concrete manipulation or deceptive urgency signals detected."
    )

    overall = _clamp_int(
        factual_score * 0.40
        + evidence_score * 0.25
        + disc_score * 0.20
        + manip_score * 0.15
    )

    return {
        "overall_score": overall,
        "methodology_version": "verity-score-v1",
        "scoring_note": "40% Factual · 25% Evidence · 20% Disclosure · 15% Manipulation",
        "components": [
            {
                "key": "factual_accuracy",
                "label": "Factual Accuracy",
                "score": factual_score,
                "weight_pct": 40,
                "impact": _impact_for(factual_score),
                "explanation": factual_exp,
            },
            {
                "key": "evidence_quality",
                "label": "Evidence Quality",
                "score": evidence_score,
                "weight_pct": 25,
                "impact": _impact_for(evidence_score),
                "explanation": evidence_exp,
            },
            {
                "key": "disclosure_transparency",
                "label": "Disclosure Transparency",
                "score": disc_score,
                "weight_pct": 20,
                "impact": _impact_for(disc_score),
                "explanation": disc_exp,
            },
            {
                "key": "manipulation_signals",
                "label": "Manipulation Signals",
                "score": manip_score,
                "weight_pct": 15,
                "impact": _impact_for(manip_score),
                "explanation": manip_exp,
            },
        ],
    }
