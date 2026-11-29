import asyncio
import logging
from datetime import datetime

logger = logging.getLogger(__name__)

_maintenance_in_progress: bool = False
_maintenance_lock = asyncio.Lock()
_maintenance_lock_loop = None


def _get_maintenance_lock() -> asyncio.Lock:
    global _maintenance_lock, _maintenance_lock_loop
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return _maintenance_lock
    if _maintenance_lock_loop is not None and _maintenance_lock_loop is not loop:
        _maintenance_lock = asyncio.Lock()
    _maintenance_lock_loop = loop
    return _maintenance_lock


async def run_maintenance(database, retention_days: int = 90, force: bool = False) -> dict:
    """
    Prune old read articles (preserving starred and board-saved items), orphan clusters,
    and near-zero decayed term weights. Enforces a single-flight lock and 24h dedup when force=False.
    """
    global _maintenance_in_progress

    if _maintenance_in_progress:
        last_ran = await database.get_meta("last_maintenance_at") if hasattr(database, "get_meta") else None
        return {
            "deleted_articles": 0,
            "deleted_clusters": 0,
            "pruned_terms": 0,
            "ran_at": last_ran or datetime.utcnow().isoformat(),
        }

    lock = _get_maintenance_lock()
    async with lock:
        if _maintenance_in_progress:
            last_ran = await database.get_meta("last_maintenance_at") if hasattr(database, "get_meta") else None
            return {
                "deleted_articles": 0,
                "deleted_clusters": 0,
                "pruned_terms": 0,
                "ran_at": last_ran or datetime.utcnow().isoformat(),
            }

        _maintenance_in_progress = True
        try:
            now = datetime.utcnow()
            if not force and hasattr(database, "get_meta"):
                last_str = await database.get_meta("last_maintenance_at")
                if last_str:
                    try:
                        last_dt = datetime.fromisoformat(last_str)
                        if (now - last_dt).total_seconds() < 86400:
                            return {
                                "deleted_articles": 0,
                                "deleted_clusters": 0,
                                "pruned_terms": 0,
                                "ran_at": last_str,
                            }
                    except Exception:
                        pass

            days_val = max(1, int(retention_days))

            articles_where = (
                "is_read = 1 "
                "AND is_starred = 0 "
                "AND id NOT IN (SELECT article_id FROM board_articles) "
                "AND datetime(COALESCE(read_at, published_at, fetched_at)) < datetime('now', '-' || ? || ' days')"
            )
            art_count_row = await database.fetch_one(
                f"SELECT COUNT(*) as c FROM articles WHERE {articles_where}",
                (days_val,),
            )
            deleted_articles = int(art_count_row["c"]) if art_count_row and art_count_row.get("c") else 0
            if deleted_articles > 0:
                await database.execute(f"DELETE FROM articles WHERE {articles_where}", (days_val,))

            cluster_where = "id NOT IN (SELECT DISTINCT cluster_id FROM articles WHERE cluster_id IS NOT NULL)"
            cluster_count_row = await database.fetch_one(
                f"SELECT COUNT(*) as c FROM clusters WHERE {cluster_where}"
            )
            deleted_clusters = int(cluster_count_row["c"]) if cluster_count_row and cluster_count_row.get("c") else 0
            if deleted_clusters > 0:
                await database.execute(f"DELETE FROM clusters WHERE {cluster_where}")

            terms_where = "positive_score < 0.15 AND negative_score < 0.15"
            terms_count_row = await database.fetch_one(
                f"SELECT COUNT(*) as c FROM term_weights WHERE {terms_where}"
            )
            pruned_terms = int(terms_count_row["c"]) if terms_count_row and terms_count_row.get("c") else 0
            if pruned_terms > 0:
                await database.execute(f"DELETE FROM term_weights WHERE {terms_where}")

            ran_at = now.isoformat()
            if hasattr(database, "set_meta"):
                await database.set_meta("last_maintenance_at", ran_at)

            try:
                await database.execute("PRAGMA optimize;")
            except Exception as opt_err:
                logger.debug(f"PRAGMA optimize notice: {opt_err}")

            return {
                "deleted_articles": deleted_articles,
                "deleted_clusters": deleted_clusters,
                "pruned_terms": pruned_terms,
                "ran_at": ran_at,
            }
        finally:
            _maintenance_in_progress = False
