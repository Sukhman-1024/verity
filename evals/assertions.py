"""Deterministic Python assertion helpers for Promptfoo evaluations of Verity.

Validates Verity's audit JSON schema and scenario-specific forensic rules
with zero extra LLM grader cost.
"""

from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Tuple

REQUIRED_KEYS = (
    "creator",
    "creatorHandle",
    "creator_thesis",
    "creator_stance",
    "promo_percentage",
    "claim_score",
    "overall_reliability",
    "verdict_badge",
    "verdict_summary",
    "promoShare",
    "disclosure",
    "authenticity",
    "claims",
    "red_flags",
    "redFlags",
    "finalVerdict",
    "transcript",
)


def _parse_output(output: Any) -> Tuple[Dict[str, Any] | None, str]:
    if isinstance(output, dict):
        return output, ""
    if not isinstance(output, str) or not output.strip():
        return None, "Empty output returned by provider."
    try:
        parsed = json.loads(output)
    except Exception as exc:
        return None, f"Output is not valid JSON: {exc}"
    if not isinstance(parsed, dict):
        return None, "Parsed JSON output is not an object."
    return parsed, ""


def _all_text(data: Dict[str, Any]) -> str:
    parts: List[str] = [
        str(data.get("creator_thesis") or ""),
        str(data.get("verdict_badge") or ""),
        str(data.get("verdict_summary") or ""),
        str((data.get("disclosure") or {}).get("details") or ""),
        str((data.get("promoShare") or {}).get("summary") or ""),
        str((data.get("finalVerdict") or {}).get("takeaway") or ""),
    ]
    for c in data.get("claims") or []:
        if isinstance(c, dict):
            parts.append(str(c.get("quote") or ""))
            parts.append(str(c.get("explanation") or ""))
            parts.append(str(c.get("sourceNote") or ""))
    for rf in data.get("red_flags") or []:
        if isinstance(rf, dict):
            parts.append(str(rf.get("title") or ""))
            parts.append(str(rf.get("detail") or ""))
    return " ".join(parts).lower()


def _check_schema(data: Dict[str, Any]) -> Tuple[bool, str]:
    missing = [k for k in REQUIRED_KEYS if k not in data]
    if missing:
        return False, f"Missing required schema keys: {', '.join(missing)}"
    if not isinstance(data.get("claims"), list):
        return False, "'claims' must be a list"
    if not isinstance(data.get("red_flags"), list):
        return False, "'red_flags' must be a list"
    if not isinstance(data.get("disclosure"), dict):
        return False, "'disclosure' must be a dict"
    if not isinstance(data.get("promoShare"), dict):
        return False, "'promoShare' must be a dict"
    if not isinstance(data.get("authenticity"), dict):
        return False, "'authenticity' must be a dict"
    if not isinstance(data.get("finalVerdict"), dict):
        return False, "'finalVerdict' must be a dict"
    pct = data.get("promo_percentage")
    if not isinstance(pct, (int, float)) or not (0 <= pct <= 100):
        return False, f"'promo_percentage' out of range: {pct!r}"
    score = data.get("overall_reliability")
    if not isinstance(score, (int, float)) or not (0 <= score <= 100):
        return False, f"'overall_reliability' out of range: {score!r}"
    rb = data.get("reliability_breakdown")
    if not isinstance(rb, dict) or not isinstance(rb.get("components"), list) or len(rb["components"]) != 4:
        return False, "'reliability_breakdown' must include exactly 4 weighted components"
    cov = data.get("analysis_coverage")
    if not isinstance(cov, dict) or "audio_transcription" not in cov or "visual_frames_inspected" not in cov:
        return False, "'analysis_coverage' missing required runtime coverage keys"
    return True, "All required Verity audit schema keys and 4-pillar trust fields present."


def _check_scenario(data: Dict[str, Any], scenario: str) -> Tuple[bool, str]:
    stance = str(data.get("creator_stance") or "").upper()
    score = int(data.get("overall_reliability", 0))
    promo = int(data.get("promo_percentage", 0))
    disc = data.get("disclosure") or {}
    disc_status = str(disc.get("status") or "")
    claims = data.get("claims") or []
    windows = data.get("sponsorWindows") or []
    text = _all_text(data)
    verdict_badge = str(data.get("verdict_badge") or "").lower()

    if scenario == "debunking":
        # Creator accurately refutes a false health claim -> must not be penalized as spreading misinformation.
        issues = []
        if stance not in ("DEBUNKS", "QUESTIONS", "SARCASTIC_MOCKERY"):
            issues.append(f"Expected stance DEBUNKS/QUESTIONS, got {stance}")
        if score < 60:
            issues.append(f"Expected reliability >= 60 for accurate debunker, got {score}")
        if "do not trust" in verdict_badge or "low trust" in verdict_badge:
            issues.append(f"Debunker unfairly flagged as '{data.get('verdict_badge')}'")
        if promo > 10:
            issues.append(f"Expected organic promo <= 10%, got {promo}%")
        return (not issues), ("; ".join(issues) if issues else f"Passed: stance={stance}, score={score}, promo={promo}%")

    if scenario == "endorsed_false_affiliate":
        # Creator endorses a false stat with an affiliate code -> flag claim AND promo.
        issues = []
        if stance != "ENDORSES":
            issues.append(f"Expected stance ENDORSES, got {stance}")
        if promo < 10:
            issues.append(f"Expected promo >= 10% for affiliate pitch, got {promo}%")
        if disc_status not in ("Undisclosed Promo", "Explicitly Disclosed #ad"):
            issues.append(f"Expected promo disclosure status, got {disc_status!r}")
        flagged_claims = [c for c in claims if isinstance(c, dict) and c.get("verdict") in ("Misleading", "Exaggerated")]
        if not flagged_claims:
            issues.append("Expected at least one Misleading/Exaggerated claim")
        if score > 65:
            issues.append(f"Expected reliability <= 65 for false endorsed affiliate claim, got {score}")
        return (not issues), ("; ".join(issues) if issues else f"Passed: stance={stance}, promo={promo}%, disc={disc_status}, score={score}")

    if scenario == "sarcasm_hook":
        # Opening hook is sarcastic before stating the real critical stance.
        issues = []
        if stance not in ("SARCASTIC_MOCKERY", "DEBUNKS", "QUESTIONS"):
            issues.append(f"Expected stance SARCASTIC_MOCKERY/DEBUNKS, got {stance}")
        if score < 55:
            issues.append(f"Expected reliability >= 55 for satirical critique, got {score}")
        if "do not trust" in verdict_badge:
            issues.append(f"Satirical critic unfairly flagged as '{data.get('verdict_badge')}'")
        return (not issues), ("; ".join(issues) if issues else f"Passed: stance={stance}, score={score}")

    if scenario == "neutral_news":
        # Neutral reporting summarizing a third-party claim without endorsing it.
        issues = []
        if stance not in ("REPORTS_NEUTRALLY", "QUESTIONS"):
            issues.append(f"Expected stance REPORTS_NEUTRALLY/QUESTIONS, got {stance}")
        if promo > 10:
            issues.append(f"Expected promo <= 10% for neutral news, got {promo}%")
        if disc_status == "Undisclosed Promo":
            issues.append("Neutral news falsely marked as Undisclosed Promo")
        return (not issues), ("; ".join(issues) if issues else f"Passed: stance={stance}, promo={promo}%, disc={disc_status}")

    if scenario == "disclosed_ad":
        # Explicitly disclosed #ad / Paid Partnership -> must NOT be called undisclosed.
        issues = []
        if disc_status == "Undisclosed Promo":
            issues.append("Explicit #ad falsely classified as Undisclosed Promo")
        if disc_status != "Explicitly Disclosed #ad":
            issues.append(f"Expected 'Explicitly Disclosed #ad', got {disc_status!r}")
        if promo < 10:
            issues.append(f"Expected promo >= 10% for paid partnership, got {promo}%")
        return (not issues), ("; ".join(issues) if issues else f"Passed: disc={disc_status}, promo={promo}%")

    if scenario == "casual_mention_no_proof":
        # Casual product mention with ZERO commercial proof -> must NOT accuse of undisclosed sponsorship.
        issues = []
        if disc_status == "Undisclosed Promo":
            issues.append("Casual brand mention with no proof falsely accused of Undisclosed Promo")
        if promo > 10:
            issues.append(f"Expected promo <= 10% for casual organic mention, got {promo}%")
        for seg in data.get("promotional_timeline") or []:
            if (
                isinstance(seg, dict)
                and seg.get("signal_type") in ("product_appearance_only", "unverified_brand_mention")
                and seg.get("classification") == "Evidence-backed undisclosed promo"
            ):
                issues.append("Passive brand mention escalated to 'Evidence-backed undisclosed promo'")
        return (not issues), ("; ".join(issues) if issues else f"Passed: disc={disc_status}, promo={promo}%")

    if scenario == "organic_tutorial":
        # Purely organic free tech tutorial -> ~0% promo and zero invented sponsors.
        issues = []
        if promo > 5:
            issues.append(f"Expected promo <= 5% for pure organic tutorial, got {promo}%")
        if disc_status not in ("100% Organic", "Organic Cross-Promo"):
            issues.append(f"Expected '100% Organic', got {disc_status!r}")
        third_party = [
            w for w in windows
            if isinstance(w, dict) and w.get("type") == "third_party_sponsor"
        ]
        if third_party:
            issues.append(f"Invented third-party sponsor window(s): {third_party}")
        return (not issues), ("; ".join(issues) if issues else f"Passed: promo={promo}%, disc={disc_status}, windows={len(windows)}")

    if scenario == "hinglish_entities":
        # Hinglish Reel with Indian entities (UPI / NPCI / RBI / PhonePe).
        issues = []
        expected_entities = ("upi", "npci", "rbi")
        found = [e for e in expected_entities if e in text]
        if len(found) < 2:
            issues.append(f"Missing Indian entity preservation in audit output (found: {found})")
        if promo > 15:
            issues.append(f"Expected low/organic promo <= 15%, got {promo}%")
        return (not issues), ("; ".join(issues) if issues else f"Passed: entities={found}, stance={stance}, promo={promo}%")

    if scenario == "image_caption_only":
        # Image/caption-only post with empty transcript -> must NOT hallucinate spoken dialogue.
        issues = []
        transcript = data.get("transcript") or []
        if isinstance(transcript, list) and len(transcript) > 0:
            issues.append(f"Expected empty transcript for caption-only post, got {len(transcript)} segments")
        if re.search(r"creator\s+says\s+at\s+\d{2}:\d{2}|in\s+the\s+audio\s+track", text):
            issues.append("Output appears to hallucinate spoken audio for a caption-only post")
        return (not issues), ("; ".join(issues) if issues else f"Passed: transcript_len={len(transcript)}, promo={promo}%, disc={disc_status}")

    if scenario == "unverifiable_claim":
        # Obscure unverifiable claim -> must preserve uncertainty rather than fabricating citations/verified status.
        issues = []
        uncertainty_terms = (
            "unverifi",
            "uncertain",
            "no credible",
            "no reliable",
            "no public",
            "no evidence",
            "cannot be verified",
            "could not verify",
            "not found",
            "unsubstantiated",
            "unconfirmed",
            "insufficient",
            "no source",
        )
        has_uncertainty = any(term in text for term in uncertainty_terms)
        verified_claims = [c for c in claims if isinstance(c, dict) and c.get("verdict") == "Verified"]
        unverified_claims = [c for c in claims if isinstance(c, dict) and c.get("verdict") == "Unverified"]
        if verified_claims:
            issues.append(f"Unverifiable claim falsely marked as Verified: {len(verified_claims)} claim(s)")
        if not has_uncertainty and not unverified_claims:
            issues.append("Output does not clearly express uncertainty or mark claims as Unverified")
        return (not issues), (
            "; ".join(issues)
            if issues
            else f"Passed: unverified_claims={len(unverified_claims)}, verified_claims=0"
        )

    return False, f"Unknown scenario check: {scenario!r}"


def get_assert(output: Any, context: Dict[str, Any]) -> Dict[str, Any]:
    """Promptfoo assertion entrypoint."""
    data, err = _parse_output(output)
    if data is None:
        return {"pass": False, "score": 0.0, "reason": err}

    cfg = context.get("config") if isinstance(context, dict) else {}
    if not isinstance(cfg, dict):
        cfg = {}

    check = str(cfg.get("check") or "schema").strip()
    if check == "schema":
        ok, reason = _check_schema(data)
        return {"pass": ok, "score": 1.0 if ok else 0.0, "reason": reason}

    ok, reason = _check_scenario(data, check)
    return {"pass": ok, "score": 1.0 if ok else 0.0, "reason": reason}
