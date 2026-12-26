"""Authenticated, IDOR-safe Campaign Workspace API router."""

from typing import Any, Callable, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from database import (
    add_campaign_items,
    create_campaign,
    delete_campaign,
    delete_campaign_item,
    get_campaign_detail,
    get_campaign_raw,
    list_user_campaigns,
    update_campaign,
)


class CampaignCreateRequest(BaseModel):
    name: str
    client_brand: str = ""
    notes: str = ""


class CampaignUpdateRequest(BaseModel):
    name: Optional[str] = None
    client_brand: Optional[str] = None
    notes: Optional[str] = None


class CampaignItemsAddRequest(BaseModel):
    items: List[Dict[str, Any]] = Field(default_factory=list)


def _normalize_item_payload(raw_item: Dict[str, Any]) -> Dict[str, Any]:
    audit_obj = raw_item.get("audit")
    if not isinstance(audit_obj, dict):
        # Accept either { audit: {...} } wrapper or direct audit payload
        audit_obj = raw_item
    promo_obj = audit_obj.get("promoShare") if isinstance(audit_obj.get("promoShare"), dict) else {}
    verdict_obj = audit_obj.get("finalVerdict") if isinstance(audit_obj.get("finalVerdict"), dict) else {}
    disclosure_obj = audit_obj.get("disclosure") if isinstance(audit_obj.get("disclosure"), dict) else {}

    source_url = str(
        raw_item.get("source_url")
        or audit_obj.get("source_url")
        or audit_obj.get("sourceUrl")
        or audit_obj.get("canonical_url")
        or ""
    ).strip()
    platform = str(
        raw_item.get("platform")
        or audit_obj.get("sourceType")
        or audit_obj.get("source_type")
        or audit_obj.get("sourcePlatformLabel")
        or "unknown"
    ).strip().lower()
    creator = str(
        raw_item.get("creator")
        or audit_obj.get("creatorHandle")
        or audit_obj.get("creator")
        or "Creator"
    ).strip()
    title = str(
        raw_item.get("title")
        or audit_obj.get("videoTitle")
        or audit_obj.get("title")
        or "Untitled Content"
    ).strip()

    raw_score = raw_item.get("reliability_score")
    if raw_score is None:
        raw_score = verdict_obj.get("score")
    try:
        reliability_score = max(0, min(100, int(round(float(raw_score or 0)))))
    except (TypeError, ValueError):
        reliability_score = 0

    raw_promo = raw_item.get("promo_percentage")
    if raw_promo is None:
        raw_promo = promo_obj.get("percentage")
    try:
        promo_percentage = max(0, min(100, int(round(float(raw_promo or 0)))))
    except (TypeError, ValueError):
        promo_percentage = 0

    disclosure_status = str(
        raw_item.get("disclosure_status")
        or disclosure_obj.get("status")
        or "Unknown"
    ).strip()
    verdict_badge = str(
        raw_item.get("verdict_badge")
        or verdict_obj.get("worthTrusting")
        or ""
    ).strip()

    return {
        "source_url": source_url,
        "platform": platform,
        "creator": creator,
        "title": title,
        "reliability_score": reliability_score,
        "promo_percentage": promo_percentage,
        "disclosure_status": disclosure_status,
        "verdict_badge": verdict_badge,
        "audit": audit_obj,
    }


def build_campaigns_router(get_current_user: Callable[..., Dict[str, Any]]) -> APIRouter:
    router = APIRouter(prefix="/api/campaigns", tags=["campaigns"])

    def _assert_campaign_owner(campaign_id: str, user_id: int) -> None:
        raw = get_campaign_raw(campaign_id)
        if raw is None:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        if int(raw["user_id"]) != int(user_id):
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to access this campaign.",
            )

    @router.get("")
    def list_campaigns_endpoint(current_user: Dict[str, Any] = Depends(get_current_user)):
        return {"campaigns": list_user_campaigns(int(current_user["id"]))}

    @router.post("", status_code=status.HTTP_201_CREATED)
    def create_campaign_endpoint(
        payload: CampaignCreateRequest,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        name = (payload.name or "").strip()
        if not name or len(name) > 100:
            raise HTTPException(
                status_code=400,
                detail="Campaign name must be between 1 and 100 characters.",
            )
        client_brand = (payload.client_brand or "").strip()[:80]
        notes = (payload.notes or "").strip()[:400]
        created = create_campaign(
            user_id=int(current_user["id"]),
            name=name,
            client_brand=client_brand,
            notes=notes,
        )
        return created

    @router.get("/{campaign_id}")
    def get_campaign_endpoint(
        campaign_id: str,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        _assert_campaign_owner(campaign_id, uid)
        detail = get_campaign_detail(campaign_id, uid)
        if detail is None:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        return detail

    @router.patch("/{campaign_id}")
    def update_campaign_endpoint(
        campaign_id: str,
        payload: CampaignUpdateRequest,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        _assert_campaign_owner(campaign_id, uid)
        next_name: Optional[str] = None
        if payload.name is not None:
            cleaned = payload.name.strip()
            if not cleaned or len(cleaned) > 100:
                raise HTTPException(
                    status_code=400,
                    detail="Campaign name must be between 1 and 100 characters.",
                )
            next_name = cleaned
        next_brand = payload.client_brand.strip()[:80] if payload.client_brand is not None else None
        next_notes = payload.notes.strip()[:400] if payload.notes is not None else None
        updated = update_campaign(
            campaign_id,
            uid,
            name=next_name,
            client_brand=next_brand,
            notes=next_notes,
        )
        if updated is None:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        return updated

    @router.delete("/{campaign_id}")
    def delete_campaign_endpoint(
        campaign_id: str,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        _assert_campaign_owner(campaign_id, uid)
        deleted = delete_campaign(campaign_id, uid)
        if not deleted:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        return {"deleted": True, "id": campaign_id}

    @router.post("/{campaign_id}/items")
    def add_campaign_items_endpoint(
        campaign_id: str,
        payload: CampaignItemsAddRequest,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        _assert_campaign_owner(campaign_id, uid)
        raw_items = payload.items or []
        if not raw_items:
            raise HTTPException(status_code=400, detail="Provide at least one audit item to save.")
        if len(raw_items) > 25:
            raise HTTPException(status_code=400, detail="Cannot add more than 25 items in a single request.")
        normalized = [
            _normalize_item_payload(item)
            for item in raw_items
            if isinstance(item, dict)
        ]
        if not normalized:
            raise HTTPException(status_code=400, detail="No valid audit items provided.")
        updated = add_campaign_items(campaign_id, uid, normalized)
        if updated is None:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        return updated

    @router.delete("/{campaign_id}/items/{item_id}")
    def remove_campaign_item_endpoint(
        campaign_id: str,
        item_id: str,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        _assert_campaign_owner(campaign_id, uid)
        removed = delete_campaign_item(campaign_id, item_id, uid)
        if not removed:
            raise HTTPException(status_code=404, detail="Campaign item not found.")
        return {"deleted": True, "id": item_id, "campaign_id": campaign_id}

    return router
