"""Authenticated, IDOR-safe Creator Watchlists API router."""

from typing import Any, Callable, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from database import (
    delete_watchlist_entry,
    get_watchlist_entry_raw,
    list_user_watchlist,
    normalize_creator_handle,
    update_watchlist_entry,
    upsert_watchlist_entry,
)


class WatchlistCreateRequest(BaseModel):
    handle: str
    platform: str = ""
    notes: str = ""


class WatchlistUpdateRequest(BaseModel):
    platform: Optional[str] = None
    notes: Optional[str] = None


def build_watchlists_router(get_current_user: Callable[..., Dict[str, Any]]) -> APIRouter:
    router = APIRouter(prefix="/api/watchlists", tags=["watchlists"])

    def _assert_entry_owner(entry_id: str, user_id: int) -> None:
        raw = get_watchlist_entry_raw(entry_id)
        if raw is None:
            raise HTTPException(status_code=404, detail="Watchlist entry not found.")
        if int(raw["user_id"]) != int(user_id):
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to access this watchlist entry.",
            )

    @router.get("")
    def list_watchlist_endpoint(current_user: Dict[str, Any] = Depends(get_current_user)):
        return {"watchlist": list_user_watchlist(int(current_user["id"]))}

    @router.post("", status_code=status.HTTP_201_CREATED)
    def add_watchlist_endpoint(
        payload: WatchlistCreateRequest,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        norm_handle, _ = normalize_creator_handle(payload.handle)
        if not norm_handle or len(norm_handle) > 80:
            raise HTTPException(
                status_code=400,
                detail="Creator handle must be between 1 and 80 characters.",
            )
        notes = str(payload.notes or "").strip()
        if len(notes) > 300:
            raise HTTPException(
                status_code=400,
                detail="Notes must be 300 characters or fewer.",
            )
        platform = str(payload.platform or "").strip()[:40]
        return upsert_watchlist_entry(
            user_id=int(current_user["id"]),
            handle=payload.handle,
            platform=platform,
            notes=notes,
        )

    @router.patch("/{entry_id}")
    def update_watchlist_endpoint(
        entry_id: str,
        payload: WatchlistUpdateRequest,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        _assert_entry_owner(entry_id, uid)
        next_notes: Optional[str] = None
        if payload.notes is not None:
            cleaned = str(payload.notes).strip()
            if len(cleaned) > 300:
                raise HTTPException(
                    status_code=400,
                    detail="Notes must be 300 characters or fewer.",
                )
            next_notes = cleaned
        next_platform = str(payload.platform).strip()[:40] if payload.platform is not None else None
        updated = update_watchlist_entry(
            entry_id=entry_id,
            user_id=uid,
            platform=next_platform,
            notes=next_notes,
        )
        if updated is None:
            raise HTTPException(status_code=404, detail="Watchlist entry not found.")
        return updated

    @router.delete("/{entry_id}")
    def delete_watchlist_endpoint(
        entry_id: str,
        current_user: Dict[str, Any] = Depends(get_current_user),
    ):
        uid = int(current_user["id"])
        _assert_entry_owner(entry_id, uid)
        deleted = delete_watchlist_entry(entry_id=entry_id, user_id=uid)
        if not deleted:
            raise HTTPException(status_code=404, detail="Watchlist entry not found.")
        return {"deleted": True, "id": entry_id}

    return router
