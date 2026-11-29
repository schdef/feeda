import asyncio
import re
import math
from datetime import datetime, timezone
from dateutil import parser

_rescore_in_progress = False
_rescore_requested = False
_rescore_loop = None
_counted_feed_articles: set[tuple] = set()

DECAY_FACTOR = 0.985

ACTION_WEIGHTS = {
    'save_to_board': 4.0,
    'star': 3.5,
    'open_website': 3.0,
    'click_through': 2.5,
    'open_article': 2.0,
    'vote_up': 2.0,
    'read': 1.5,
    'read_long': 1.5,
    'read_medium': 0.5,
    'vote_down': -3.0,
    'skip': -0.2,
    'read_short': -0.5,
    'unstar': -1.0,
}

POSITIVE_AFFINITY_ACTIONS = {
    'open_website', 'click_through', 'star', 'vote_up',
    'read_long', 'open_article', 'read', 'save_to_board',
}

NEGATIVE_AFFINITY_PENALTIES = {
    'vote_down': 0.08,
    'read_short': 0.03,
    'skip': 0.02,
}

SHORT_TECH_TOKENS = {
    'o1', 'o3', 'ai', 'ki', '5g', '6g', 'ev', 'eu', 'vr', 'ar', 'ml', 'os', 'db', 'go',
}

STOP_WORDS = {
    # Web / feed boilerplate tokens
    'http', 'https', 'www', 'com', 'org', 'net', 'html', 'amp', 'rss', 'xml',
    'feed', 'url', 'item', 'title', 'link', 'article', 'comments', 'points',
    # English functional / filler words
    'the', 'and', 'for', 'with', 'that', 'this', 'have', 'from', 'but', 'not',
    'are', 'was', 'were', 'will', 'by', 'its', 'it', 'has', 'had', 'having',
    'more', 'most', 'can', 'could', 'would', 'shall', 'should', 'may', 'might',
    'must', 'one', 'two', 'three', 'first', 'after', 'before', 'over', 'under',
    'into', 'onto', 'than', 'then', 'been', 'being', 'there', 'their', 'they',
    'them', 'these', 'those', 'about', 'also', 'such', 'some', 'any', 'other',
    'only', 'very', 'just', 'even', 'now', 'new', 'out', 'how', 'what',
    'when', 'where', 'which', 'who', 'whom', 'why', 'all', 'both', 'each', 'few',
    'says', 'said', 'saying', 'via',
    # German functional / filler words
    'der', 'die', 'das', 'und', 'fuer', 'für', 'mit', 'auf', 'von', 'den',
    'dem', 'ein', 'eine', 'einer', 'eines', 'einem', 'einen', 'ist', 'sind',
    'war', 'nicht', 'wie', 'als', 'ueber', 'über', 'nach', 'bei', 'aus',
    'durch', 'oder', 'aber', 'auch', 'zur', 'zum', 'sich', 'dass', 'hat',
    'haben', 'hatte', 'hatten', 'mehr', 'kann', 'können', 'koennen', 'konnte',
    'konnten', 'muss', 'müssen', 'muessen', 'musste', 'mussten', 'soll',
    'sollen', 'sollte', 'sollten', 'will', 'wollen', 'wollte', 'wollten',
    'wird', 'werden', 'wurde', 'wurden', 'worden', 'dieser', 'dieses', 'diesem',
    'diesen', 'diese', 'dies', 'jede', 'jeder', 'jedes', 'jedem', 'jeden',
    'alle', 'aller', 'alles', 'allem', 'allen', 'noch', 'schon', 'sehr',
    'immer', 'wieder', 'beim', 'unter', 'vor', 'zwischen', 'gegen', 'ohne',
    'sein', 'seine', 'seiner', 'seinem', 'seinen', 'seines', 'ihr', 'ihre',
    'ihrer', 'ihrem', 'ihren', 'ihres', 'wir', 'uns', 'unser', 'unsere',
    'euch', 'euer', 'eure', 'heute', 'bereits', 'sowie', 'könnte', 'koennte',
    'könnten', 'koennten', 'wäre', 'waere', 'wären', 'hätte', 'haette',
    'hätten', 'vom', 'ins', 'ans', 'ums', 'aufs', 'man', 'nur', 'erst',
    'mal', 'etwa', 'rund', 'laut', 'damit', 'dabei', 'dafür', 'dafuer',
    'dazu', 'davon', 'davor', 'danach', 'denn', 'weil', 'wenn', 'obwohl',
    'falls', 'sobald', 'solange', 'seit', 'während', 'wegen', 'trotz',
    'statt', 'außer', 'doch', 'hier', 'dort', 'dann', 'wann', 'warum',
    'welche', 'welcher', 'welches', 'welchem', 'welchen',
}

async def prune_stop_words_from_term_weights(db) -> int:
    if not STOP_WORDS:
        return 0
    placeholders = ",".join("?" for _ in STOP_WORDS)
    row = await db.fetch_one(
        f"SELECT COUNT(*) as c FROM term_weights WHERE term IN ({placeholders})",
        tuple(STOP_WORDS),
    )
    count = row["c"] if row and row.get("c") else 0
    if count > 0:
        await db.execute(
            f"DELETE FROM term_weights WHERE term IN ({placeholders})",
            tuple(STOP_WORDS),
        )
    return count


def stem_term(term: str) -> str:
    """
    Lightweight EN+DE suffix normalization so singular/plural and inflected forms align
    without mutating exact tokens returned by extract_terms().
    """
    if not term or len(term) < 5 or any(ch.isdigit() for ch in term):
        return term
    if term.endswith("ungen") and len(term) >= 8:
        return term[:-2]
    if term.endswith(("keiten", "heiten")) and len(term) >= 9:
        return term[:-2]
    if term.endswith(("ischen", "ischer", "isches")) and len(term) >= 9:
        return term[:-6] + "isch"
    if term.endswith("ische") and len(term) >= 8:
        return term[:-1]
    if term.endswith("ies") and len(term) >= 5:
        return term[:-3] + "y"
    if term.endswith("ing") and len(term) >= 7:
        return term[:-3]
    if term.endswith("ed") and len(term) >= 6:
        return term[:-2]
    if term.endswith("en") and len(term) >= 6:
        return term[:-2]
    if term.endswith("es") and len(term) >= 6:
        return term[:-2]
    if term.endswith("s") and len(term) >= 5 and not term.endswith(("ss", "us", "is", "as")):
        return term[:-1]
    if term.endswith("e") and len(term) >= 6:
        return term[:-1]
    return term


def extract_terms(text: str) -> list:
    if not text:
        return []
    clean = re.sub(r'<[^>]+>', ' ', text.lower())
    words = re.findall(r'(?u)\b[a-z0-9äöüß]{2,}\b', clean)
    result = []
    for w in words:
        if w in STOP_WORDS or w.isdigit():
            continue
        if len(w) < 3 and w not in SHORT_TECH_TOKENS:
            continue
        result.append(w)
    return result


async def update_feed_affinity(feed_id: int, action: str, db, article_id: int | None = None):
    if not feed_id:
        return
    is_pos = action in POSITIVE_AFFINITY_ACTIONS
    is_neg = action in NEGATIVE_AFFINITY_PENALTIES
    if not is_pos and not is_neg:
        return

    row = await db.fetch_one(
        "SELECT articles_received, articles_read, affinity_score FROM feed_affinity WHERE feed_id = ?",
        (feed_id,),
    )
    count_row = await db.fetch_one("SELECT COUNT(*) as cnt FROM articles WHERE feed_id = ?", (feed_id,))
    total_articles = count_row['cnt'] if count_row and count_row['cnt'] else 1

    if is_pos:
        already_counted = False
        cache_key = None
        if article_id is not None:
            cache_key = (
                getattr(db, 'db_path', None),
                id(getattr(db, '_conn', db)),
                int(feed_id),
                int(article_id),
            )
            if cache_key in _counted_feed_articles:
                already_counted = True
            else:
                placeholders = ",".join("?" for _ in POSITIVE_AFFINITY_ACTIONS)
                inter_row = await db.fetch_one(
                    f"SELECT COUNT(*) as cnt FROM interactions WHERE article_id = ? AND action IN ({placeholders})",
                    tuple([article_id] + list(POSITIVE_AFFINITY_ACTIONS)),
                )
                if inter_row and (inter_row.get("cnt") or 0) > 1:
                    already_counted = True
                if len(_counted_feed_articles) > 10000:
                    _counted_feed_articles.clear()
                _counted_feed_articles.add(cache_key)

        if not row:
            already_counted = False

        if row:
            articles_received = max(row['articles_received'], total_articles)
            articles_read = row['articles_read'] + (0 if already_counted else 1)
        else:
            articles_received = max(1, total_articles)
            articles_read = 1

        if articles_received < articles_read:
            articles_received = articles_read

        if row and already_counted and row.get("affinity_score") is not None:
            affinity_score = float(row["affinity_score"])
        else:
            affinity_score = min(1.0, max(0.1, (articles_read + 1.0) / (articles_received + 2.0) * 1.5))
    else:
        penalty = NEGATIVE_AFFINITY_PENALTIES[action]
        base_score = float(row['affinity_score']) if row and row.get('affinity_score') is not None else 0.5
        articles_received = max(row['articles_received'] if row else 0, total_articles, 1)
        articles_read = row['articles_read'] if row else 0
        affinity_score = round(max(0.1, base_score - penalty), 4)

    await db.execute("""
        INSERT INTO feed_affinity (feed_id, articles_received, articles_read, affinity_score)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(feed_id) DO UPDATE SET
            articles_received = excluded.articles_received,
            articles_read = excluded.articles_read,
            affinity_score = excluded.affinity_score
    """, (feed_id, articles_received, articles_read, affinity_score))


async def update_term_weights(article_id: int, action: str, db, dwell_time: float | None = None):
    weight = ACTION_WEIGHTS.get(action, 0.0)

    if action in ('read_long', 'read_medium') and dwell_time is not None and weight > 0:
        clamped_dwell = max(0.0, min(float(dwell_time), 300.0))
        if clamped_dwell > 30.0:
            multiplier = 1.0 + 0.5 * min(1.0, (clamped_dwell - 30.0) / 150.0)
            weight = weight * multiplier

    article = await db.fetch_one("SELECT feed_id, title, summary, content FROM articles WHERE id = ?", (article_id,))
    if not article:
        return

    if article.get('feed_id'):
        await update_feed_affinity(article['feed_id'], action, db, article_id=article_id)

    if weight == 0.0:
        return

    terms = set(extract_terms((article.get('title') or "") + " " + (article.get('summary') or "") + " " + (article.get('content') or "")))
    if not terms:
        return

    term_deltas: dict[str, float] = {}
    for term in terms:
        term_deltas[term] = term_deltas.get(term, 0.0) + weight
        stemmed = stem_term(term)
        if stemmed != term and stemmed not in STOP_WORDS:
            term_deltas[stemmed] = term_deltas.get(stemmed, 0.0) + (weight * 0.5)

    if weight > 0:
        query = """
            INSERT INTO term_weights (term, positive_score) VALUES (?, ?)
            ON CONFLICT(term) DO UPDATE SET positive_score = positive_score + ?, updated_at = CURRENT_TIMESTAMP
        """
        params_list = [(term, delta, delta) for term, delta in term_deltas.items()]
    else:
        query = """
            INSERT INTO term_weights (term, negative_score) VALUES (?, ?)
            ON CONFLICT(term) DO UPDATE SET negative_score = negative_score + ?, updated_at = CURRENT_TIMESTAMP
        """
        params_list = [(term, abs(delta), abs(delta)) for term, delta in term_deltas.items()]

    if hasattr(db, "execute_many"):
        await db.execute_many(query, params_list)
    elif getattr(db, "_conn", None) is not None:
        await db._conn.executemany(query, params_list)
        await db._conn.commit()
    else:
        for params in params_list:
            await db.execute(query, params)


def _lookup_term_net(term: str, term_weights_map: dict) -> float:
    tw = term_weights_map.get(term)
    if tw is None:
        stemmed = stem_term(term)
        if stemmed != term:
            tw = term_weights_map.get(stemmed)
    if tw is None:
        return 0.0
    if isinstance(tw, dict):
        return float(tw['positive_score']) - float(tw['negative_score'])
    return float(tw[0]) - float(tw[1])


def _parse_utc_datetime(val) -> datetime | None:
    if not val:
        return None
    try:
        pub = parser.parse(str(val))
        if pub.tzinfo is not None:
            return pub.astimezone(timezone.utc)
        return pub.replace(tzinfo=timezone.utc)
    except Exception:
        return None


async def score_article(
    article: dict,
    db,
    term_weights_map: dict | None = None,
    feed_affinity_map: dict | None = None,
    starred_counts_map: dict | None = None,
    folder_affinity_map: dict | None = None,
    category_affinity_map: dict | None = None,
    cluster_counts_map: dict | None = None,
) -> float:
    terms = set(extract_terms((article.get('title') or "") + " " + (article.get('summary') or "") + " " + (article.get('content') or "")))
    s_bayes = 0.5
    if terms:
        raw_bayes = 0.0
        if term_weights_map is not None:
            for term in terms:
                raw_bayes += _lookup_term_net(term, term_weights_map)
        else:
            lookup_terms = set(terms)
            for t in terms:
                st = stem_term(t)
                if st != t:
                    lookup_terms.add(st)
            terms_list = list(lookup_terms)
            fetched_map: dict[str, tuple[float, float]] = {}
            chunk_size = 500
            for start in range(0, len(terms_list), chunk_size):
                chunk = terms_list[start:start + chunk_size]
                placeholders = ",".join("?" for _ in chunk)
                rows = await db.fetch_all(
                    f"SELECT term, positive_score, negative_score FROM term_weights WHERE term IN ({placeholders})",
                    tuple(chunk),
                )
                for row in rows:
                    fetched_map[row['term']] = (float(row['positive_score']), float(row['negative_score']))
            for term in terms:
                raw_bayes += _lookup_term_net(term, fetched_map)

        # Log-scaled length damping + tanh bounding into [0.0, 1.0]
        norm_factor = math.log(10 + len(terms)) / math.log(25)  # ~1.0 around 15 terms
        raw_norm_bayes = raw_bayes / max(0.5, norm_factor)
        s_bayes = 0.5 + 0.5 * math.tanh(raw_norm_bayes / 12.0)

    s_freshness = 1.0
    if article.get('published_at'):
        pub = _parse_utc_datetime(article['published_at'])
        if pub is not None:
            hours_old = (datetime.now(timezone.utc) - pub).total_seconds() / 3600.0
            # 6 months = 182.5 days * 24 hours = 4380 hours
            if hours_old > 4380:
                return 0.0
            if hours_old > 0:
                s_freshness = math.exp(-0.0288 * hours_old)  # half-life 24h

    s_explicit = float(article.get('user_vote', 0)) * 2.0
    if article.get('is_starred'):
        s_explicit += 3.5

    s_feed = 0.5
    s_starred_boost = 0.0
    feed_id = article.get('feed_id')
    if feed_id:
        if feed_affinity_map is not None:
            affinity_val = feed_affinity_map.get(feed_id)
            if affinity_val is not None:
                s_feed = float(affinity_val)
        else:
            feed_row = await db.fetch_one("SELECT affinity_score FROM feed_affinity WHERE feed_id = ?", (feed_id,))
            if feed_row and feed_row['affinity_score'] is not None:
                s_feed = float(feed_row['affinity_score'])

        if starred_counts_map is not None:
            starred_cnt = starred_counts_map.get(feed_id, 0)
            if starred_cnt > 0:
                s_starred_boost = min(1.0, starred_cnt * 0.25)
        else:
            starred_in_feed = await db.fetch_one("SELECT COUNT(*) as c FROM articles WHERE feed_id = ? AND is_starred = 1", (feed_id,))
            if starred_in_feed and starred_in_feed['c'] > 0:
                s_starred_boost = min(1.0, starred_in_feed['c'] * 0.25)

    s_folder = 0.5
    folder_id = article.get('folder_id')
    if folder_affinity_map is not None and folder_id is not None:
        folder_val = folder_affinity_map.get(folder_id)
        if folder_val is not None:
            s_folder = float(folder_val)

    s_category = 0.5
    cat_slug = article.get('category_slug')
    if category_affinity_map is not None and cat_slug:
        cat_val = category_affinity_map.get(cat_slug)
        if cat_val is not None:
            s_category = float(cat_val)

    cluster_count = 1
    cluster_id = article.get('cluster_id')
    if cluster_counts_map is not None and cluster_id is not None:
        cluster_count = int(cluster_counts_map.get(cluster_id, 1))
    elif article.get('cluster_count') is not None:
        cluster_count = int(article.get('cluster_count') or 1)
    s_cluster_boost = min(1.0, max(0.0, (cluster_count - 1) * 0.25))

    score = (
        0.32 * s_bayes
        + 0.16 * s_feed
        + 0.08 * s_folder
        + 0.08 * s_category
        + 0.20 * s_freshness
        + 0.06 * s_cluster_boost
        + 0.05 * s_starred_boost
        + 0.05 * s_explicit
    )
    return round(score, 4)


def compute_score_reasons(
    article: dict,
    feed_affinity_map: dict | None = None,
    folder_affinity_map: dict | None = None,
    category_affinity_map: dict | None = None,
    term_weights_map: dict | None = None,
) -> list[str]:
    """Returns up to 3 crisp human-readable chips explaining why an article was surfaced."""
    reasons: list[str] = []

    cluster_count = int(article.get('cluster_count') or 1)
    if cluster_count > 1:
        reasons.append(f"Multi-source ({cluster_count})")

    feed_id = article.get('feed_id')
    feed_title = (article.get('feed_title') or "").strip()
    if feed_id and feed_affinity_map and float(feed_affinity_map.get(feed_id, 0.5)) >= 0.65:
        if feed_title and feed_title.lower() != "feed":
            reasons.append(f"+{feed_title}")

    if term_weights_map:
        terms = set(extract_terms((article.get('title') or "") + " " + (article.get('summary') or "")))
        pos_net = sum(max(0.0, _lookup_term_net(t, term_weights_map)) for t in terms)
        if pos_net >= 1.5:
            reasons.append("Topic Match")

    cat_name = article.get('category')
    cat_slug = article.get('category_slug')
    if cat_name and cat_slug and cat_slug != "general-other":
        cat_aff = float(category_affinity_map.get(cat_slug, 0.5)) if category_affinity_map else 0.5
        if cat_aff >= 0.6 or not reasons:
            reasons.append(cat_name)

    folder_id = article.get('folder_id')
    folder_name = (article.get('folder_name') or "").strip()
    if folder_id and folder_affinity_map and float(folder_affinity_map.get(folder_id, 0.5)) >= 0.65:
        if folder_name:
            reasons.append(f"+{folder_name}")

    pub = _parse_utc_datetime(article.get('published_at'))
    if pub is not None:
        hours_old = (datetime.now(timezone.utc) - pub).total_seconds() / 3600.0
        if -1.0 <= hours_old <= 24.0:
            reasons.append("Fresh Today")

    if article.get('is_starred'):
        reasons.append("Starred")
    elif int(article.get('user_vote') or 0) > 0:
        reasons.append("Upvoted")

    deduped = list(dict.fromkeys(reasons))
    return deduped[:3]


async def _run_rescore_once(db):
    await db.execute("""
        UPDATE articles 
        SET interest_score = 0.0 
        WHERE datetime(published_at) < datetime('now', '-6 months') AND interest_score != 0.0
    """)

    tw_rows = await db.fetch_all("SELECT term, positive_score, negative_score FROM term_weights")
    term_weights_map = {
        r["term"]: (float(r["positive_score"]), float(r["negative_score"]))
        for r in tw_rows
    }

    fa_rows = await db.fetch_all("SELECT feed_id, affinity_score FROM feed_affinity")
    feed_affinity_map = {
        r["feed_id"]: float(r["affinity_score"])
        for r in fa_rows if r.get("affinity_score") is not None
    }

    fl_rows = await db.fetch_all("""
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

    cat_rows = await db.fetch_all("""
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

    cl_rows = await db.fetch_all("""
        SELECT cluster_id, COUNT(*) as c
        FROM articles
        WHERE cluster_id IS NOT NULL
        GROUP BY cluster_id
    """)
    cluster_counts_map = {
        r["cluster_id"]: int(r["c"])
        for r in cl_rows if r.get("cluster_id") is not None
    }

    sc_rows = await db.fetch_all("SELECT feed_id, COUNT(*) as c FROM articles WHERE is_starred = 1 GROUP BY feed_id")
    starred_counts_map = {
        r["feed_id"]: int(r["c"])
        for r in sc_rows if r.get("feed_id") is not None
    }

    articles = await db.fetch_all("""
        SELECT a.id, a.feed_id, a.cluster_id, a.category_slug, a.title, a.summary, a.content,
               a.published_at, a.user_vote, a.is_starred, f.folder_id
        FROM articles a
        LEFT JOIN feeds f ON a.feed_id = f.id
        WHERE a.is_read = 0 AND (a.published_at IS NULL OR datetime(a.published_at) >= datetime('now', '-6 months'))
    """)

    updates: list[tuple[float, int]] = []
    for i, a in enumerate(articles):
        score = await score_article(
            a,
            db,
            term_weights_map=term_weights_map,
            feed_affinity_map=feed_affinity_map,
            starred_counts_map=starred_counts_map,
            folder_affinity_map=folder_affinity_map,
            category_affinity_map=category_affinity_map,
            cluster_counts_map=cluster_counts_map,
        )
        updates.append((score, a['id']))
        if (i + 1) % 200 == 0:
            await asyncio.sleep(0)

    batch_size = 500
    update_query = "UPDATE articles SET interest_score = ? WHERE id = ?"
    for start in range(0, len(updates), batch_size):
        batch = updates[start:start + batch_size]
        if hasattr(db, "execute_many"):
            await db.execute_many(update_query, batch)
        elif getattr(db, "_conn", None) is not None:
            await db._conn.executemany(update_query, batch)
            await db._conn.commit()
        else:
            for params in batch:
                await db.execute(update_query, params)
        if start + batch_size < len(updates):
            await asyncio.sleep(0)


async def rescore_articles(db):
    global _rescore_in_progress, _rescore_requested, _rescore_loop
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None

    if _rescore_in_progress and _rescore_loop is current_loop:
        _rescore_requested = True
        return

    _rescore_in_progress = True
    _rescore_loop = current_loop
    try:
        while True:
            _rescore_requested = False
            await _run_rescore_once(db)
            if not _rescore_requested:
                break
    finally:
        _rescore_in_progress = False
        _rescore_requested = False
        _rescore_loop = None

async def apply_decay(db):
    await db.execute(
        f"UPDATE term_weights SET positive_score = positive_score * {DECAY_FACTOR}, negative_score = negative_score * {DECAY_FACTOR}"
    )

