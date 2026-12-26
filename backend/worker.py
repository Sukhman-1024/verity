"""
Standalone Procrastinate v3 durable worker process (separate from FastAPI lifespan).

Run in production as a dedicated worker container:
    procrastinate --app=backend.worker.procrastinate_app worker

Uses PostgreSQL LISTEN/NOTIFY + FOR UPDATE SKIP LOCKED via PsycopgConnector bound
strictly to DIRECT_DATABASE_URL (port 5432, Session Mode / Direct).
"""

from __future__ import annotations

import os
from typing import Any, Callable, Dict, List, Optional

from redis_store import redis_store

DIRECT_DATABASE_URL = (os.getenv("DIRECT_DATABASE_URL") or "").strip()


class _LocalTaskShim:
    """Lightweight task registry shim used only when procrastinate is not installed locally."""

    def __init__(self, app: "_LocalProcrastinateApp", name: str, func: Callable[..., Any]) -> None:
        self.app = app
        self.name = name
        self.func = func

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        return self.func(*args, **kwargs)

    def defer(self, **kwargs: Any) -> Any:
        return self.func(**kwargs)


class _LocalProcrastinateApp:
    def __init__(self) -> None:
        self.tasks: Dict[str, _LocalTaskShim] = {}

    def task(self, *, name: str, **_: Any) -> Callable[[Callable[..., Any]], _LocalTaskShim]:
        def decorator(fn: Callable[..., Any]) -> _LocalTaskShim:
            task_obj = _LocalTaskShim(self, name, fn)
            self.tasks[name] = task_obj
            return task_obj

        return decorator


def _build_app() -> Any:
    try:
        import procrastinate  # type: ignore

        conn_kwargs: Dict[str, Any] = {}
        if DIRECT_DATABASE_URL:
            conn_kwargs["conninfo"] = DIRECT_DATABASE_URL
        connector = procrastinate.PsycopgConnector(**conn_kwargs)
        return procrastinate.App(connector=connector)
    except ImportError:
        return _LocalProcrastinateApp()


procrastinate_app = _build_app()


@procrastinate_app.task(name="run_audit_job", queue="audits", retry=1)
def run_audit_job(
    job_id: str,
    url: Optional[str] = None,
    r2_key: Optional[str] = None,
    original_filename: Optional[str] = None,
    prioritize_tool_finder: bool = False,
) -> Dict[str, Any]:
    """Durable single-audit worker task updating progress via redis_store."""
    redis_store.set_job_progress(
        job_id,
        {"job_id": job_id, "status": "processing", "progress": 10, "step_label": "Starting worker audit..."},
    )
    try:
        from pipeline import analyze_video

        def _cb(progress: int, label: str) -> None:
            redis_store.set_job_progress(
                job_id,
                {"job_id": job_id, "status": "processing", "progress": int(progress), "step_label": label},
            )

        if r2_key:
            from storage_r2 import ephemeral_r2_object

            with ephemeral_r2_object(r2_key) as local_media:
                result = analyze_video(
                    url=None,
                    uploaded_file_path=local_media,
                    original_filename=original_filename,
                    progress_cb=_cb,
                    prioritize_tool_finder=prioritize_tool_finder,
                )
        else:
            result = analyze_video(
                url=url,
                progress_cb=_cb,
                prioritize_tool_finder=prioritize_tool_finder,
            )

        record = {
            "job_id": job_id,
            "status": "completed",
            "progress": 100,
            "step_label": "Audit complete",
            "result": result,
        }
        redis_store.set_job_progress(job_id, record)
        return record
    except Exception as exc:
        err_record = {
            "job_id": job_id,
            "status": "failed",
            "progress": 100,
            "step_label": "Audit failed",
            "error": str(exc)[:400],
        }
        redis_store.set_job_progress(job_id, err_record)
        raise


@procrastinate_app.task(name="run_batch_audit_job", queue="batches", retry=0)
def run_batch_audit_job(batch_id: str, urls: List[str]) -> Dict[str, Any]:
    """Durable batch-audit worker task dispatching per-URL audits and tracking batch progress."""
    redis_store.set_batch_progress(
        batch_id,
        {"batch_id": batch_id, "status": "processing", "total": len(urls), "completed": 0, "items": []},
    )
    items: List[Dict[str, Any]] = []
    for idx, u in enumerate(urls, start=1):
        sub_id = f"{batch_id}_{idx}"
        try:
            res = run_audit_job(job_id=sub_id, url=u)
            items.append({"url": u, "status": "completed", "result": res.get("result")})
        except Exception as exc:
            items.append({"url": u, "status": "failed", "error": str(exc)[:240]})
        redis_store.set_batch_progress(
            batch_id,
            {"batch_id": batch_id, "status": "processing", "total": len(urls), "completed": idx, "items": items},
        )
    final_record = {
        "batch_id": batch_id,
        "status": "completed",
        "total": len(urls),
        "completed": len(urls),
        "items": items,
    }
    redis_store.set_batch_progress(batch_id, final_record)
    return final_record


@procrastinate_app.task(name="generate_dossier_export_job", queue="exports", retry=1)
def generate_dossier_export_job(
    export_id: str,
    fmt: str,
    items: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Async worker task for PDF/CSV forensic dossier generation (keeps heavy export
    memory off the FastAPI API container). Includes BNS Section 356 methodology note.
    """
    from exports import build_collection_csv

    redis_store.set_job_progress(
        export_id,
        {"export_id": export_id, "status": "processing", "format": fmt},
    )
    bns_note = (
        "Deterministic analysis of publicly audited posts published in good faith "
        "for consumer awareness (BNS Section 356 First & Ninth Exception)."
    )
    payload: Dict[str, Any] = {
        "export_id": export_id,
        "status": "completed",
        "format": (fmt or "csv").lower(),
        "bns_methodology_note": bns_note,
        "row_count": len(items or []),
    }
    if payload["format"] == "csv":
        payload["content_preview"] = build_collection_csv(items or [])[:500]
    redis_store.set_job_progress(export_id, payload)
    return payload
