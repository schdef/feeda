from fastapi import APIRouter, Query, HTTPException
from typing import List, Optional, Union
import asyncio
import math
import re
from ..models import ArticleResponse, ArticleListResponse, SearchResponse, InterestBoardResponse
from ..database import db
from ..services.llm_dedup import deduplicate_articles_sync, cluster_unclustered_articles_background
from ..services.feed_parser import decode_html_text
from ..services.ranker import compute_score_reasons

router = APIRouter(prefix="/api/articles", tags=["articles"])

async def get_likelihood_thresholds(db_instance=None):
    database = db_instance or db
    rows = await database.fetch_all("""
        SELECT interest_score FROM articles 
        WHERE is_read = 0 AND (published_at IS NULL OR datetime(published_at) >= datetime('now', '-6 months'))
        ORDER BY interest_score DESC
    """)
    scores = [float(r['interest_score']) for r in rows if r.get('interest_score') is not None]
    if not scores:
        rows = await database.fetch_all("""
            SELECT interest_score FROM articles 
            WHERE published_at IS NULL OR datetime(published_at) >= datetime('now', '-6 months')
            ORDER BY interest_score DESC
        """)
        scores = [float(r['interest_score']) for r in rows if r.get('interest_score') is not None]

    if not scores:
        return 0.0, 0.5, 0.0, 0.0

    max_score = scores[0]
    min_score = scores[-1]
    spread = max_score - min_score

    if spread <= 1e-6:
        likely_threshold = min_score
        high_threshold = likely_threshold + 0.05
    else:
        likely_threshold = sum(scores) / len(scores)
        if len(scores) >= 10:
            top_idx = max(1, int(len(scores) * 0.25))
        else:
            top_idx = max(0, min(len(scores) - 1, int(len(scores) * 0.35)))
        quantile_score = scores[top_idx]

        if quantile_score > likely_threshold:
            high_threshold = quantile_score
        else:
            above_mean = [s for s in scores if s > likely_threshold]
            if above_mean:
                mid_idx = min(len(above_mean) - 1, max(0, int(len(above_mean) * 0.5)))
                high_threshold = above_mean[mid_idx]
            else:
                high_threshold = likely_threshold + max(0.01, spread * 0.1)

    if high_threshold <= likely_threshold:
        high_threshold = likely_threshold + max(0.01, spread * 0.1 if spread > 0 else 0.05)

    return likely_threshold, high_threshold, min_score, max_score

async def get_for_you_threshold(db_instance=None) -> float:
    likely_threshold, high_threshold, _, max_score = await get_likelihood_thresholds(db_instance)
    if max_score < high_threshold:
        return min(likely_threshold, max_score)
    return high_threshold

def compute_likelihood_tier(score: float, likely_threshold: float, high_threshold: float) -> str:
    if score < likely_threshold:
        return "low"
    elif score >= high_threshold:
        return "high"
    else:
        return "medium"

async def _load_scoring_context(database=None) -> tuple[dict, dict, dict, dict]:
    target_db = database or db
    fa_rows = await target_db.fetch_all("SELECT feed_id, affinity_score FROM feed_affinity")
    feed_affinity_map = {
        r["feed_id"]: float(r["affinity_score"])
        for r in fa_rows if r.get("affinity_score") is not None
    }

    fl_rows = await target_db.fetch_all("""
        SELECT f.folder_id, AVG(fa.affinity_score) as avg_affinity
        FROM feed_affinity fa
        JOIN feeds f ON fa.feed_id = f.id
        WHERE f.folder_id IS NOT NULL AND fa.affinity_score IS NOT NULL
        GROUP BY f.folder_id
    """)
    folder_affinity_map = {
        r["folder_id"]: float(r["avg_affinity"])
        for r in fl_rows if r.get("folder_id") is not None and r.get("avg_affinity") is not None
    }

    cat_rows = await target_db.fetch_all("""
        SELECT category_slug,
               COUNT(*) as total_cnt,
               SUM(CASE WHEN is_read = 1 AND COALESCE(is_bulk_dismissed, 0) = 0 THEN 1 ELSE 0 END) as read_cnt,
               SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END) as star_cnt
        FROM articles
        WHERE category_slug IS NOT NULL
        GROUP BY category_slug
    """)
    category_affinity_map: dict[str, float] = {}
    for r in cat_rows:
        slug = r.get("category_slug")
        if not slug:
            continue
        read_cnt = int(r.get("read_cnt") or 0)
        star_cnt = int(r.get("star_cnt") or 0)
        total_cnt = int(r.get("total_cnt") or 0)
        if read_cnt + star_cnt == 0:
            category_affinity_map[slug] = 0.5
        else:
            category_affinity_map[slug] = min(
                1.0,
                max(0.1, (read_cnt + 0.5 * star_cnt + 1.0) / (total_cnt + 2.0) * 1.5),
            )

    tw_rows = await target_db.fetch_all("SELECT term, positive_score, negative_score FROM term_weights")
    term_weights_map = {
        r["term"]: (float(r["positive_score"]), float(r["negative_score"]))
        for r in tw_rows
    }

    return feed_affinity_map, folder_affinity_map, category_affinity_map, term_weights_map

def format_article_dict(
    item: dict,
    likely_threshold: float = 0.0,
    high_threshold: float = 0.0,
    default_tier: Optional[str] = None,
    scoring_context: Optional[tuple[dict, dict, dict, dict]] = None,
) -> dict:
    from ..services.interest_grouper import classify_article_category
    item['is_read'] = bool(item.get('is_read', False))
    item['is_starred'] = bool(item.get('is_starred', False))
    item['feed_title'] = decode_html_text(item.get('feed_title')) or 'Feed'
    item['title'] = decode_html_text(item.get('title'))
    item['summary'] = decode_html_text(item.get('summary'))
    if item.get('author'):
        item['author'] = decode_html_text(item.get('author'))
    if item.get('content'):
        item['content'] = decode_html_text(item.get('content'))
    raw_sources = item.get('other_cluster_sources')
    if raw_sources:
        item['cluster_sources'] = [decode_html_text(s.strip()) for s in raw_sources.split(',') if s.strip()]
    elif 'cluster_sources' not in item:
        item['cluster_sources'] = []
    item['cluster_count'] = item.get('cluster_count') or 1
    item['interest_score'] = float(item.get('interest_score') or 0.0)
    if default_tier:
        item['likelihood_tier'] = default_tier
    else:
        item['likelihood_tier'] = compute_likelihood_tier(item['interest_score'], likely_threshold, high_threshold)

    if not item.get('category') or not item.get('category_slug'):
        c_name, c_emoji, c_slug = classify_article_category(
            item.get('title'),
            item.get('summary'),
            item.get('content'),
            folder_name=item.get('folder_name'),
        )
        item['category'] = item.get('category') or c_name
        item['category_emoji'] = item.get('category_emoji') or c_emoji
        item['category_slug'] = item.get('category_slug') or c_slug

    item['audio_url'] = item.get('audio_url')
    item['audio_duration'] = item.get('audio_duration')

    if scoring_context is not None:
        feed_aff, folder_aff, cat_aff, tw_map = scoring_context
        item['score_reasons'] = compute_score_reasons(item, feed_aff, folder_aff, cat_aff, tw_map)
    else:
        item['score_reasons'] = compute_score_reasons(item)

    return item

@router.get("", response_model=ArticleListResponse)
async def list_articles(
    feed_id: Optional[int] = None,
    folder_id: Optional[int] = None,
    category: Optional[str] = None,
    is_read: Optional[bool] = None,
    is_starred: Optional[bool] = None,
    today: Optional[bool] = None,
    likelihood: Optional[str] = Query(None, pattern="^(likely|not_likely|all)$"),
    sort: str = Query("date", pattern="^(date|score)$"),
    page: int = 1,
    limit: int = 50,
    dedup: bool = Query(True)
):
    where = []
    params = []
    
    if feed_id:
        where.append("a.feed_id = ?")
        params.append(feed_id)
    if folder_id:
        where.append("f.folder_id = ?")
        params.append(folder_id)
    if category:
        where.append("(a.category_slug = ? OR a.category = ?)")
        params.extend([category, category])
    if is_read is not None:
        where.append("a.is_read = ?")
        params.append(1 if is_read else 0)
    if is_starred is not None:
        where.append("a.is_starred = ?")
        params.append(1 if is_starred else 0)
    if today:
        where.append("(date(a.published_at) = date('now') OR datetime(a.published_at) >= datetime('now', '-24 hours'))")

    likely_threshold, high_threshold, min_score, max_score = await get_likelihood_thresholds()
    score_spread = max_score - min_score

    if is_starred and (likelihood is None or likelihood == "likely"):
        effective_likelihood = "all"
    elif likelihood is not None:
        effective_likelihood = likelihood
    elif today or feed_id or folder_id or category or is_starred:
        effective_likelihood = "all"
    else:
        effective_likelihood = "likely"

    if effective_likelihood == "likely":
        if score_spread > 0.05:
            where.append("a.interest_score >= ?")
            params.append(likely_threshold)
    elif effective_likelihood == "not_likely":
        where.append("a.interest_score < ?")
        params.append(likely_threshold)

    if (effective_likelihood == "likely" or sort == "score") and not is_starred:
        where.append("(a.published_at IS NULL OR datetime(a.published_at) >= datetime('now', '-6 months'))")

    if sort == "date":
        order_clause = "ORDER BY a.published_at DESC, a.id DESC"
    else:
        order_clause = "ORDER BY a.interest_score ASC, a.published_at DESC, a.id DESC" if effective_likelihood == "not_likely" else "ORDER BY a.interest_score DESC, a.published_at DESC, a.id DESC"

    effective_dedup = False if is_starred else dedup

    if effective_dedup:
        subquery_where = ["a2.cluster_id = a.cluster_id"]
        subquery_joins = ""

        if feed_id:
            subquery_where.append("a2.feed_id = a.feed_id")
        elif folder_id:
            subquery_joins = "JOIN feeds f2 ON a2.feed_id = f2.id"
            subquery_where.append("f2.folder_id = f.folder_id")

        if is_read is not None:
            subquery_where.append(f"a2.is_read = {1 if is_read else 0}")

        subquery_where_str = " AND ".join(subquery_where)
        where.append(f"""(a.cluster_id IS NULL OR a.id = (
            SELECT a2.id FROM articles a2 
            {subquery_joins}
            WHERE {subquery_where_str}
            ORDER BY datetime(COALESCE(a2.published_at, a2.fetched_at)) ASC, a2.id ASC 
            LIMIT 1
        ))""")

    where_clause = f"WHERE {' AND '.join(where)}" if where else ""
    offset = (page - 1) * limit
    
    query = f"""
        SELECT a.*, 
               f.title as feed_title,
               f.favicon_url as feed_favicon_url,
               f.folder_id as folder_id,
               fl.name as folder_name,
               (SELECT COUNT(*) FROM articles ac WHERE ac.cluster_id = a.cluster_id) as cluster_count,
               (SELECT GROUP_CONCAT(DISTINCT f2.title) 
                FROM articles ac2 
                JOIN feeds f2 ON ac2.feed_id = f2.id 
                WHERE ac2.cluster_id = a.cluster_id AND ac2.id != a.id) as other_cluster_sources
        FROM articles a
        LEFT JOIN feeds f ON a.feed_id = f.id
        LEFT JOIN folders fl ON f.folder_id = fl.id
        {where_clause}
        {order_clause}
        LIMIT ? OFFSET ?
    """
    
    count_query = f"SELECT COUNT(*) as total FROM articles a LEFT JOIN feeds f ON a.feed_id = f.id {where_clause}"
    
    if effective_dedup:
        fetch_limit = max(page * limit * 3, page * limit + 100)
        items = await db.fetch_all(query, tuple(params + [fetch_limit, 0]))
    else:
        items = await db.fetch_all(query, tuple(params + [limit, offset]))

    scoring_context = await _load_scoring_context(db)
    for item in items:
        format_article_dict(item, likely_threshold, high_threshold, scoring_context=scoring_context)
        
    if effective_dedup:
        items = deduplicate_articles_sync(items)
        if not feed_id and not folder_id:
            if any(not a.get("cluster_id") for a in items):
                asyncio.create_task(cluster_unclustered_articles_background(db))
        items = items[offset : offset + limit]
    
    total_row = await db.fetch_one(count_query, tuple(params))
    
    total = total_row['total'] if total_row else 0
    return {
        "articles": items,
        "total": total,
        "page": page,
        "limit": limit,
        "has_more": (page * limit) < total
    }

@router.get("/for-you", response_model=ArticleListResponse)
async def for_you(
    page: int = 1,
    limit: int = 50,
    is_read: Optional[Union[bool, str]] = Query(False),
    dedup: bool = Query(True),
    sort: str = Query("date", pattern="^(date|score)$")
):
    if hasattr(is_read, "default"):
        is_read = is_read.default
    if hasattr(dedup, "default"):
        dedup = dedup.default

    actual_is_read: Optional[bool]
    if isinstance(is_read, str):
        if is_read.lower() in ("all", "none", "null", ""):
            actual_is_read = None
        elif is_read.lower() in ("true", "1"):
            actual_is_read = True
        elif is_read.lower() in ("false", "0"):
            actual_is_read = False
        else:
            actual_is_read = False
    elif is_read is None:
        actual_is_read = None
    else:
        actual_is_read = bool(is_read)

    likely_threshold, high_threshold, _, _ = await get_likelihood_thresholds()
    threshold = await get_for_you_threshold()
    offset = (page - 1) * limit

    base_where = ["(a.published_at IS NULL OR datetime(a.published_at) >= datetime('now', '-6 months'))"]
    base_params: list = []

    if actual_is_read is not None:
        base_where.append("a.is_read = ?")
        base_params.append(1 if actual_is_read else 0)

    if dedup:
        subquery_where = ["a2.cluster_id = a.cluster_id"]
        if actual_is_read is not None:
            subquery_where.append(f"a2.is_read = {1 if actual_is_read else 0}")

        subquery_where_str = " AND ".join(subquery_where)
        base_where.append(f"""(a.cluster_id IS NULL OR a.id = (
            SELECT a2.id FROM articles a2 
            WHERE {subquery_where_str}
            ORDER BY datetime(COALESCE(a2.published_at, a2.fetched_at)) ASC, a2.id ASC 
            LIMIT 1
        ))""")

    where = ["a.interest_score >= ?"] + list(base_where)
    params = [threshold] + list(base_params)
    where_clause = f"WHERE {' AND '.join(where)}"
    order_clause = "ORDER BY a.published_at DESC, a.id DESC" if sort == "date" else "ORDER BY a.interest_score DESC, a.published_at DESC, a.id DESC"

    query = f"""
        SELECT a.*, 
               f.title as feed_title,
               f.favicon_url as feed_favicon_url,
               f.folder_id as folder_id,
               fl.name as folder_name,
               (SELECT COUNT(*) FROM articles ac WHERE ac.cluster_id = a.cluster_id) as cluster_count,
               (SELECT GROUP_CONCAT(DISTINCT f2.title) 
                FROM articles ac2 
                JOIN feeds f2 ON ac2.feed_id = f2.id 
                WHERE ac2.cluster_id = a.cluster_id AND ac2.id != a.id) as other_cluster_sources
        FROM articles a
        LEFT JOIN feeds f ON a.feed_id = f.id
        LEFT JOIN folders fl ON f.folder_id = fl.id
        {where_clause}
        {order_clause}
        LIMIT ? OFFSET ?
    """
    if dedup:
        fetch_limit = max(page * limit * 3, page * limit + 100)
        items = await db.fetch_all(query, tuple(params + [fetch_limit, 0]))
    else:
        items = await db.fetch_all(query, tuple(params + [limit, offset]))

    count_row = await db.fetch_one(
        f"SELECT COUNT(*) as total FROM articles a LEFT JOIN feeds f ON a.feed_id = f.id {where_clause}",
        tuple(params)
    )
    total = count_row['total'] if count_row else 0

    scoring_context = await _load_scoring_context(db)

    # Cold-start / sparse-weight fallback: never return 0 items when unread recent articles exist
    if total == 0 and actual_is_read is not True:
        fb_where_clause = f"WHERE {' AND '.join(base_where)}"
        fb_count_row = await db.fetch_one(
            f"SELECT COUNT(*) as total FROM articles a LEFT JOIN feeds f ON a.feed_id = f.id {fb_where_clause}",
            tuple(base_params),
        )
        fb_pool_total = int(fb_count_row['total']) if fb_count_row else 0
        if fb_pool_total > 0:
            top_cap = max(1, math.ceil(fb_pool_total * 0.35))
            fb_order = "ORDER BY a.interest_score DESC, a.published_at DESC, a.id DESC"
            fb_query = f"""
                SELECT a.*, 
                       f.title as feed_title,
                       f.favicon_url as feed_favicon_url,
                       f.folder_id as folder_id,
                       fl.name as folder_name,
                       (SELECT COUNT(*) FROM articles ac WHERE ac.cluster_id = a.cluster_id) as cluster_count,
                       (SELECT GROUP_CONCAT(DISTINCT f2.title) 
                        FROM articles ac2 
                        JOIN feeds f2 ON ac2.feed_id = f2.id 
                        WHERE ac2.cluster_id = a.cluster_id AND ac2.id != a.id) as other_cluster_sources
                FROM articles a
                LEFT JOIN feeds f ON a.feed_id = f.id
                LEFT JOIN folders fl ON f.folder_id = fl.id
                {fb_where_clause}
                {fb_order}
                LIMIT ?
            """
            fb_items = await db.fetch_all(fb_query, tuple(base_params + [top_cap * 3 if dedup else top_cap]))
            for item in fb_items:
                format_article_dict(
                    item,
                    likely_threshold=likely_threshold,
                    high_threshold=high_threshold,
                    scoring_context=scoring_context,
                )
            if dedup:
                fb_items = deduplicate_articles_sync(fb_items)
            fb_items = fb_items[:top_cap]
            if sort == "date":
                fb_items.sort(key=lambda a: (str(a.get("published_at") or ""), int(a.get("id") or 0)), reverse=True)
            total = fb_pool_total
            paged_items = fb_items[offset : offset + limit]
            return {
                "articles": paged_items,
                "total": total,
                "page": page,
                "limit": limit,
                "has_more": (page * limit) < total,
            }

    for item in items:
        format_article_dict(
            item,
            likely_threshold=likely_threshold,
            high_threshold=high_threshold,
            default_tier='high',
            scoring_context=scoring_context,
        )

    if dedup:
        items = deduplicate_articles_sync(items)
        items = items[offset : offset + limit]

    return {
        "articles": items,
        "total": total,
        "page": page,
        "limit": limit,
        "has_more": (page * limit) < total
    }

def sanitize_fts_query(q: str) -> str:
    """
    Sanitize search queries for SQLite FTS MATCH so special characters
    ('"', ':', '*', '+', 'AND', 'OR', unmatched quotes, etc.) do not trigger syntax errors.
    """
    if not q or not q.strip():
        return ""
    cleaned = re.sub(r'[\":*+^(){}\[\]~]', ' ', q)
    tokens = cleaned.strip().split()
    if not tokens:
        return ""
    return " ".join(f'"{token}"*' for token in tokens)

@router.get("/search", response_model=SearchResponse)
async def search_articles(
    q: str,
    page: int = 1,
    limit: int = 50,
    feed_id: Optional[int] = None,
    folder_id: Optional[int] = None,
    category: Optional[str] = None,
    unread_only: bool = False,
):
    page = max(1, page)
    limit = max(1, min(200, limit))
    offset = (page - 1) * limit

    sanitized_q = sanitize_fts_query(q)
    if not sanitized_q:
        return {"articles": [], "total": 0, "page": page, "limit": limit, "has_more": False}

    likely_threshold, high_threshold, _, _ = await get_likelihood_thresholds()

    where = ["articles_fts MATCH ?"]
    params: list = [sanitized_q]
    if feed_id is not None:
        where.append("a.feed_id = ?")
        params.append(feed_id)
    if folder_id is not None:
        where.append("f.folder_id = ?")
        params.append(folder_id)
    if category:
        where.append("(a.category_slug = ? OR a.category = ?)")
        params.extend([category, category])
    if unread_only:
        where.append("a.is_read = 0")

    where_sql = " AND ".join(where)

    count_query = f"""
        SELECT COUNT(*) as total
        FROM articles_fts
        JOIN articles a ON articles_fts.rowid = a.id
        LEFT JOIN feeds f ON a.feed_id = f.id
        WHERE {where_sql}
    """
    count_row = await db.fetch_one(count_query, tuple(params))
    total = int(count_row["total"]) if count_row and count_row.get("total") else 0

    query = f"""
        SELECT a.*, 
               f.title as feed_title,
               f.favicon_url as feed_favicon_url,
               f.folder_id as folder_id,
               fl.name as folder_name,
               snippet(articles_fts, -1, '<mark>', '</mark>', '...', 24) as snippet,
               (SELECT COUNT(*) FROM articles ac WHERE ac.cluster_id = a.cluster_id) as cluster_count,
               (SELECT GROUP_CONCAT(DISTINCT f2.title) 
                FROM articles ac2 
                JOIN feeds f2 ON ac2.feed_id = f2.id 
                WHERE ac2.cluster_id = a.cluster_id AND ac2.id != a.id) as other_cluster_sources
        FROM articles_fts
        JOIN articles a ON articles_fts.rowid = a.id
        LEFT JOIN feeds f ON a.feed_id = f.id
        LEFT JOIN folders fl ON f.folder_id = fl.id
        WHERE {where_sql}
        ORDER BY rank
        LIMIT ? OFFSET ?
    """
    items = await db.fetch_all(query, tuple(params + [limit, offset]))
    scoring_context = await _load_scoring_context(db)
    for item in items:
        format_article_dict(item, likely_threshold, high_threshold, scoring_context=scoring_context)
    
    return {
        "articles": items,
        "total": total,
        "page": page,
        "limit": limit,
        "has_more": (page * limit) < total,
    }

@router.get("/dedup-status")
async def dedup_status():
    """Returns some basic stats about clustering in the database."""
    clusters_count = await db.fetch_one("SELECT COUNT(*) as total FROM clusters")
    clustered_articles = await db.fetch_one("SELECT COUNT(*) as total FROM articles WHERE cluster_id IS NOT NULL")
    
    return {
        "total_clusters": clusters_count["total"] if clusters_count else 0,
        "clustered_articles": clustered_articles["total"] if clustered_articles else 0,
        "llm_dedup_enabled": True
    }

@router.get("/interest-board", response_model=InterestBoardResponse)
async def get_interest_board(max_groups: int = Query(default=5, ge=1, le=10)):
    from ..services.interest_grouper import build_interest_board
    return await build_interest_board(db, max_groups=max_groups)

@router.get("/{article_id}", response_model=ArticleResponse)
async def get_article(article_id: int):
    likely_threshold, high_threshold, _, _ = await get_likelihood_thresholds()

    item = await db.fetch_one("""
        SELECT a.*, 
               f.title as feed_title,
               f.favicon_url as feed_favicon_url,
               f.folder_id as folder_id,
               fl.name as folder_name,
               (SELECT COUNT(*) FROM articles ac WHERE ac.cluster_id = a.cluster_id) as cluster_count,
               (SELECT GROUP_CONCAT(DISTINCT f2.title) 
                FROM articles ac2 
                JOIN feeds f2 ON ac2.feed_id = f2.id 
                WHERE ac2.cluster_id = a.cluster_id AND ac2.id != a.id) as other_cluster_sources
        FROM articles a
        LEFT JOIN feeds f ON a.feed_id = f.id
        LEFT JOIN folders fl ON f.folder_id = fl.id
        WHERE a.id = ?
    """, (article_id,))
    if not item:
        raise HTTPException(status_code=404, detail="Article not found")
    scoring_context = await _load_scoring_context(db)
    format_article_dict(item, likely_threshold, high_threshold, scoring_context=scoring_context)
    return item

