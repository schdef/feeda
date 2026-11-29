from fastapi import APIRouter, HTTPException
from ..models import InteractionCreate, VoteRequest, MarkAllReadRequest, BatchUnreadRequest
from ..database import db
from ..services.ranker import update_term_weights, rescore_articles
from .articles import get_for_you_threshold, sanitize_fts_query
import asyncio
import datetime

router = APIRouter(prefix="/api/articles", tags=["actions"])

@router.post("/{article_id}/read")
async def mark_read(article_id: int):
    article = await db.fetch_one("SELECT id, cluster_id, is_read FROM articles WHERE id = ?", (article_id,))
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    now = datetime.datetime.utcnow().isoformat()
    was_unread = not bool(article.get('is_read'))

    if article.get('cluster_id'):
        await db.execute(
            "UPDATE articles SET is_read = 1, read_at = COALESCE(read_at, ?), is_bulk_dismissed = 0 WHERE cluster_id = ?",
            (now, article['cluster_id']),
        )
    else:
        await db.execute(
            "UPDATE articles SET is_read = 1, read_at = COALESCE(read_at, ?), is_bulk_dismissed = 0 WHERE id = ?",
            (now, article_id),
        )

    if was_unread:
        await db.execute("INSERT INTO interactions (article_id, action) VALUES (?, 'open_article')", (article_id,))
        await update_term_weights(article_id, 'open_article', db)
        asyncio.create_task(rescore_articles(db))

    return {"status": "ok", "was_unread": was_unread}

@router.post("/{article_id}/unread")
async def mark_unread(article_id: int):
    article = await db.fetch_one("SELECT id, cluster_id FROM articles WHERE id = ?", (article_id,))
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    if article.get('cluster_id'):
        await db.execute(
            "UPDATE articles SET is_read = 0, read_at = NULL, is_bulk_dismissed = 0 WHERE cluster_id = ?",
            (article['cluster_id'],),
        )
    else:
        await db.execute(
            "UPDATE articles SET is_read = 0, read_at = NULL, is_bulk_dismissed = 0 WHERE id = ?",
            (article_id,),
        )
    return {"status": "ok"}

@router.post("/{article_id}/star")
async def toggle_star(article_id: int):
    article = await db.fetch_one("SELECT is_starred FROM articles WHERE id = ?", (article_id,))
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    new_val = 0 if article['is_starred'] else 1
    await db.execute("UPDATE articles SET is_starred = ? WHERE id = ?", (new_val, article_id))
    action = 'star' if new_val else 'unstar'
    await db.execute("INSERT INTO interactions (article_id, action) VALUES (?, ?)", (article_id, action))
    await update_term_weights(article_id, action, db)
    asyncio.create_task(rescore_articles(db))
    return {"status": "ok", "is_starred": bool(new_val)}

@router.post("/{article_id}/vote")
async def vote_article(article_id: int, req: VoteRequest):
    article = await db.fetch_one("SELECT id FROM articles WHERE id = ?", (article_id,))
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    await db.execute("UPDATE articles SET user_vote = ? WHERE id = ?", (req.direction, article_id))
    action = 'vote_up' if req.direction == 1 else ('vote_down' if req.direction == -1 else 'vote_neutral')
    if req.direction in (1, -1):
        await db.execute("INSERT INTO interactions (article_id, action) VALUES (?, ?)", (article_id, action))
    await update_term_weights(article_id, action, db)
    asyncio.create_task(rescore_articles(db))
    return {"status": "ok"}

@router.post("/{article_id}/open")
async def open_article(article_id: int):
    article = await db.fetch_one("SELECT id, feed_id, cluster_id FROM articles WHERE id = ?", (article_id,))
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    now = datetime.datetime.utcnow().isoformat()
    if article.get('cluster_id'):
        await db.execute(
            "UPDATE articles SET is_read = 1, read_at = COALESCE(read_at, ?), is_bulk_dismissed = 0 WHERE cluster_id = ?",
            (now, article['cluster_id']),
        )
    else:
        await db.execute(
            "UPDATE articles SET is_read = 1, read_at = COALESCE(read_at, ?), is_bulk_dismissed = 0 WHERE id = ?",
            (now, article_id),
        )

    await db.execute("INSERT INTO interactions (article_id, action) VALUES (?, 'open_website')", (article_id,))
    await update_term_weights(article_id, 'open_website', db)
    asyncio.create_task(rescore_articles(db))
    return {"status": "ok", "article_id": article_id}

@router.post("/{article_id}/interact")
async def log_interaction(article_id: int, req: InteractionCreate):
    article = await db.fetch_one("SELECT id FROM articles WHERE id = ?", (article_id,))
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    clamped_dwell = min(max(0.0, float(req.dwell_time)), 300.0) if req.dwell_time is not None else None
    await db.execute(
        "INSERT INTO interactions (article_id, action, dwell_time_seconds) VALUES (?, ?, ?)",
        (article_id, req.action, clamped_dwell),
    )
    await update_term_weights(article_id, req.action, db, dwell_time=clamped_dwell)
    asyncio.create_task(rescore_articles(db))
    return {"status": "ok"}

@router.post("/mark-all-read")
async def mark_all_read(req: MarkAllReadRequest):
    where = ["a.is_read = 0"]
    params: list = []

    if req.feed_id is not None:
        where.append("a.feed_id = ?")
        params.append(req.feed_id)
    elif req.folder_id is not None:
        where.append("a.feed_id IN (SELECT id FROM feeds WHERE folder_id = ?)")
        params.append(req.folder_id)

    cutoff_days = None
    if req.older_than == '1d' or req.days == 1:
        cutoff_days = 1
    elif req.older_than == '1w' or req.days == 7:
        cutoff_days = 7
    elif req.days and req.days > 0:
        cutoff_days = req.days

    if cutoff_days:
        cutoff = (datetime.datetime.utcnow() - datetime.timedelta(days=cutoff_days)).isoformat()
        where.append("(a.published_at < ? OR (a.published_at IS NULL AND a.fetched_at < ?))")
        params.append(cutoff)
        params.append(cutoff)

    if req.category:
        where.append("(a.category_slug = ? OR a.category = ?)")
        params.extend([req.category, req.category])

    if req.filter_view == 'today':
        where.append("(date(a.published_at) = date('now') OR datetime(a.published_at) >= datetime('now', '-24 hours'))")
    elif req.filter_view == 'for_you':
        threshold = await get_for_you_threshold()
        where.append("a.interest_score >= ?")
        params.append(threshold)
        where.append("(a.published_at IS NULL OR datetime(a.published_at) >= datetime('now', '-6 months'))")

    if req.search_query and req.search_query.strip():
        sanitized_q = sanitize_fts_query(req.search_query)
        if sanitized_q:
            where.append("a.id IN (SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?)")
            params.append(sanitized_q)
        else:
            return {"status": "ok", "marked_count": 0, "article_ids": []}

    where_sql = f"WHERE {' AND '.join(where)}"
    rows = await db.fetch_all(f"SELECT a.id FROM articles a {where_sql}", tuple(params))
    ids = [int(r["id"]) for r in rows]

    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        placeholders = ",".join("?" for _ in chunk)
        await db.execute(
            f"UPDATE articles SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP), is_bulk_dismissed = 1 WHERE id IN ({placeholders})",
            tuple(chunk),
        )

    return {"status": "ok", "marked_count": len(ids), "article_ids": ids}

@router.post("/mark-unread-batch")
async def mark_unread_batch(req: BatchUnreadRequest):
    ids = list(dict.fromkeys(int(x) for x in req.article_ids if x is not None))
    if not ids:
        return {"status": "ok", "unmarked_count": 0}

    unmarked_count = 0
    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        placeholders = ",".join("?" for _ in chunk)
        cnt_row = await db.fetch_one(
            f"SELECT COUNT(*) as c FROM articles WHERE id IN ({placeholders}) AND is_read = 1",
            tuple(chunk),
        )
        unmarked_count += int(cnt_row["c"]) if cnt_row and cnt_row.get("c") else 0
        await db.execute(
            f"UPDATE articles SET is_read = 0, read_at = NULL, is_bulk_dismissed = 0 WHERE id IN ({placeholders})",
            tuple(chunk),
        )

    return {"status": "ok", "unmarked_count": unmarked_count}
