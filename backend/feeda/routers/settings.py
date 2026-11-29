import os
from fastapi import APIRouter
from ..models import StatsResponse, SettingsResponse, SettingsUpdate, MaintenanceResponse
from ..database import db
from ..services.maintenance import run_maintenance
from .articles import get_for_you_threshold

router = APIRouter(prefix="/api", tags=["settings"])

def _parse_bool_meta(val: str | None, default: bool) -> bool:
    if val is None:
        return default
    return str(val).strip().lower() in ("true", "1", "yes", "on")

async def _build_settings_response() -> dict:
    retention_raw = await db.get_meta("retention_days", "90")
    try:
        retention_days = max(7, min(3650, int(retention_raw)))
    except Exception:
        retention_days = 90

    scroll_mark_read = _parse_bool_meta(await db.get_meta("scroll_mark_read"), True)
    show_ai_tldr = _parse_bool_meta(await db.get_meta("show_ai_tldr"), True)
    proxy_fallback_enabled = _parse_bool_meta(await db.get_meta("proxy_fallback_enabled"), True)
    last_maintenance_at = await db.get_meta("last_maintenance_at")

    db_size_bytes = 0
    if db.db_path and os.path.exists(db.db_path):
        db_size_bytes = os.path.getsize(db.db_path)

    unhealthy_row = await db.fetch_one(
        "SELECT COUNT(*) as c FROM feeds WHERE error_count > 0 OR COALESCE(is_paused, 0) = 1"
    )
    unhealthy_feed_count = int(unhealthy_row["c"]) if unhealthy_row and unhealthy_row.get("c") else 0

    return {
        "retention_days": retention_days,
        "scroll_mark_read": scroll_mark_read,
        "show_ai_tldr": show_ai_tldr,
        "proxy_fallback_enabled": proxy_fallback_enabled,
        "db_size_bytes": db_size_bytes,
        "last_maintenance_at": last_maintenance_at,
        "unhealthy_feed_count": unhealthy_feed_count,
    }

@router.get("/health")
async def health_check():
    return {"status": "ok", "version": "0.1.0"}

@router.get("/stats", response_model=StatsResponse)
async def get_stats():
    total_feeds = (await db.fetch_one("SELECT COUNT(*) as c FROM feeds"))['c']
    total_articles = (await db.fetch_one("SELECT COUNT(*) as c FROM articles"))['c']
    unread_row = await db.fetch_one("""
        SELECT COUNT(*) as c FROM articles a 
        WHERE a.is_read = 0 
          AND (
            a.cluster_id IS NULL OR a.id = (
                SELECT a2.id FROM articles a2 
                WHERE a2.cluster_id = a.cluster_id AND a2.is_read = 0
                ORDER BY datetime(COALESCE(a2.published_at, a2.fetched_at)) ASC, a2.id ASC 
                LIMIT 1
            )
        )
    """)
    unread_count = unread_row['c'] if unread_row else 0
    starred_row = await db.fetch_one("SELECT COUNT(*) as c FROM articles WHERE is_starred = 1")
    starred_count = starred_row['c'] if starred_row else 0

    today_row = await db.fetch_one("""
        SELECT COUNT(*) as c FROM articles a 
        WHERE a.is_read = 0 
          AND (date(a.published_at) = date('now') OR datetime(a.published_at) >= datetime('now', '-24 hours'))
          AND (
            a.cluster_id IS NULL OR a.id = (
                SELECT a2.id FROM articles a2 
                WHERE a2.cluster_id = a.cluster_id AND a2.is_read = 0
                ORDER BY datetime(COALESCE(a2.published_at, a2.fetched_at)) ASC, a2.id ASC 
                LIMIT 1
            )
        )
    """)
    today_unread_count = today_row['c'] if today_row else 0

    for_you_threshold = await get_for_you_threshold()
    for_you_row = await db.fetch_one("""
        SELECT COUNT(*) as c FROM articles a 
        WHERE a.is_read = 0 
          AND a.interest_score >= ? 
          AND (a.published_at IS NULL OR datetime(a.published_at) >= datetime('now', '-6 months'))
          AND (
            a.cluster_id IS NULL OR a.id = (
                SELECT a2.id FROM articles a2 
                WHERE a2.cluster_id = a.cluster_id AND a2.is_read = 0
                ORDER BY datetime(COALESCE(a2.published_at, a2.fetched_at)) ASC, a2.id ASC 
                LIMIT 1
            )
        )
    """, (for_you_threshold,))
    for_you_unread_count = for_you_row['c'] if for_you_row else 0

    return {
        "total_feeds": total_feeds,
        "total_articles": total_articles,
        "unread_count": unread_count,
        "starred_count": starred_count,
        "today_unread_count": today_unread_count,
        "for_you_unread_count": for_you_unread_count
    }

@router.get("/settings", response_model=SettingsResponse)
async def get_app_settings():
    return await _build_settings_response()

@router.put("/settings", response_model=SettingsResponse)
async def update_app_settings(req: SettingsUpdate):
    if req.retention_days is not None:
        await db.set_meta("retention_days", str(req.retention_days))
    if req.scroll_mark_read is not None:
        await db.set_meta("scroll_mark_read", "true" if req.scroll_mark_read else "false")
    if req.show_ai_tldr is not None:
        await db.set_meta("show_ai_tldr", "true" if req.show_ai_tldr else "false")
    if req.proxy_fallback_enabled is not None:
        await db.set_meta("proxy_fallback_enabled", "true" if req.proxy_fallback_enabled else "false")
    return await _build_settings_response()

@router.post("/maintenance/run", response_model=MaintenanceResponse)
async def run_maintenance_endpoint():
    retention_raw = await db.get_meta("retention_days", "90")
    try:
        retention_days = max(7, min(3650, int(retention_raw)))
    except Exception:
        retention_days = 90
    return await run_maintenance(db, retention_days=retention_days, force=True)
