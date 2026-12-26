"""Correction / False-Positive Dispute Feedback API router."""

import ipaddress
from typing import Any, Callable, Dict, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from database import create_audit_feedback, list_user_feedback

ALLOWED_TARGET_TYPES = {"overall_verdict", "claim", "promo_classification", "transcript"}
ALLOWED_ISSUE_CATEGORIES = {
    "false_positive_promo",
    "wrong_creator_stance",
    "inaccurate_fact_check",
    "missing_source",
    "transcript_error",
    "other",
}


class AuditFeedbackRequest(BaseModel):
    audit_id: Optional[str] = None
    source_url: str = ""
    creator: str = ""
    target_type: str
    target_index: Optional[int] = Field(default=None, ge=0, le=500)
    target_excerpt: str = ""
    issue_category: str
    note: str
    evidence_url: str = ""


def _validate_evidence_url_syntax(raw_url: str) -> str:
    """Validate optional evidence URL is public http(s) syntax without ever fetching it."""
    cleaned = str(raw_url or "").strip()
    if not cleaned:
        return ""
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in ("http", "https"):
        raise HTTPException(
            status_code=400,
            detail="Supporting evidence URL must start with http:// or https://.",
        )
    host = (parsed.hostname or "").strip().lower()
    if not host or "." not in host or host in ("localhost",):
        raise HTTPException(
            status_code=400,
            detail="Supporting evidence URL must point to a valid public domain.",
        )
    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
            raise HTTPException(
                status_code=400,
                detail="Supporting evidence URL cannot point to a private or loopback IP.",
            )
    except ValueError:
        pass
    return cleaned[:500]


def build_feedback_router(
    get_current_user: Callable[..., Dict[str, Any]],
    get_optional_current_user: Callable[..., Optional[Dict[str, Any]]],
    rate_limiter: Any,
    client_ip_fn: Callable[[Request], str],
) -> APIRouter:
    router = APIRouter(prefix="/api/feedback", tags=["feedback"])

    @router.post("", status_code=status.HTTP_201_CREATED)
    def submit_feedback_endpoint(
        request: Request,
        payload: AuditFeedbackRequest,
        current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
    ):
        rate_key = (
            f"user:{current_user['id']}"
            if current_user is not None
            else f"ip:{client_ip_fn(request)}"
        )
        rate_limiter.check("feedback", rate_key, limit=10, window_seconds=3600)

        target_type = str(payload.target_type or "").strip().lower()
        if target_type not in ALLOWED_TARGET_TYPES:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid target_type. Allowed: {', '.join(sorted(ALLOWED_TARGET_TYPES))}.",
            )

        issue_category = str(payload.issue_category or "").strip().lower()
        if issue_category not in ALLOWED_ISSUE_CATEGORIES:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid issue_category. Allowed: {', '.join(sorted(ALLOWED_ISSUE_CATEGORIES))}.",
            )

        note = str(payload.note or "").strip()
        if len(note) < 5 or len(note) > 1000:
            raise HTTPException(
                status_code=400,
                detail="Please provide a note between 5 and 1000 characters.",
            )

        evidence_url = _validate_evidence_url_syntax(payload.evidence_url)

        created = create_audit_feedback(
            user_id=int(current_user["id"]) if current_user is not None else None,
            audit_id=payload.audit_id,
            source_url=payload.source_url,
            creator=payload.creator,
            target_type=target_type,
            target_index=payload.target_index,
            target_excerpt=payload.target_excerpt,
            issue_category=issue_category,
            note=note,
            evidence_url=evidence_url,
        )
        return created

    @router.get("/mine")
    def list_my_feedback_endpoint(
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        return {"feedback": list_user_feedback(int(current_user["id"]))}

    return router
