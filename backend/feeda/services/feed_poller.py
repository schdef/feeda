import asyncio
import base64
import httpx
import logging
from datetime import datetime
import re
import urllib.parse
import xml.etree.ElementTree as ET
from email.utils import formatdate
from typing import Optional
from ..database import db
from .feed_parser import parse_entries, decode_html_text, sanitize_feed_html
from .dedup import find_duplicate, url_hash, title_shingles, compute_simhash, update_cluster_primary
from .ai_summary import analyze_article
from .interest_grouper import classify_article_category
from .ranker import score_article, apply_decay, rescore_articles
from .maintenance import run_maintenance
from .plugin_manager import hook_manager
from .llm_dedup import cluster_unclustered_articles_background

logger = logging.getLogger(__name__)

_active_feed_polls: set[int] = set()
_poll_semaphore = asyncio.Semaphore(3)
_poll_semaphore_loop = None
_og_semaphore = asyncio.Semaphore(4)
_og_semaphore_loop = None


def _get_poll_semaphore() -> asyncio.Semaphore:
    global _poll_semaphore, _poll_semaphore_loop
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return _poll_semaphore
    if _poll_semaphore_loop is not None and _poll_semaphore_loop is not loop:
        _poll_semaphore = asyncio.Semaphore(3)
    _poll_semaphore_loop = loop
    return _poll_semaphore


def _get_og_semaphore() -> asyncio.Semaphore:
    global _og_semaphore, _og_semaphore_loop
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return _og_semaphore
    if _og_semaphore_loop is not None and _og_semaphore_loop is not loop:
        _og_semaphore = asyncio.Semaphore(4)
    _og_semaphore_loop = loop
    return _og_semaphore


def _get_header_ci(headers, name: str) -> Optional[str]:
    if not headers:
        return None
    target = name.lower()
    for k, v in headers.items():
        if str(k).lower() == target:
            return v
    return None


def _extract_permanent_redirect_url(original_url: str, resp) -> Optional[str]:
    history = getattr(resp, "history", None) or []
    if not history:
        return None
    perm_url = None
    for r in history:
        if getattr(r, "status_code", None) == 301:
            loc = _get_header_ci(getattr(r, "headers", None), "Location")
            if loc and getattr(r, "url", None):
                perm_url = urllib.parse.urljoin(str(r.url), loc)
            elif getattr(resp, "url", None):
                perm_url = str(resp.url)
        else:
            break
    if perm_url and perm_url != original_url and perm_url.startswith(("http://", "https://")):
        return perm_url
    return None


async def fetch_og_image(url: str) -> str | None:
    """Fetch OpenGraph image from article webpage if RSS feed has no media tags."""
    if not url or not url.startswith('http'):
        return None
    try:
        async with httpx.AsyncClient(timeout=1.5, follow_redirects=True) as client:
            resp = await client.get(url, headers={"User-Agent": "Mozilla/5.0 Feeda/0.1"})
            m = re.search(r'property=[\"\']og:image[\"\'][^>]+content=[\"\']([^\"\']+)[\"\']', resp.text) or re.search(r'content=[\"\']([^\"\']+)[\"\'][^>]+property=[\"\']og:image[\"\']', resp.text)
            if m:
                img_url = m.group(1).strip()
                if img_url.startswith('http'):
                    return img_url
    except Exception:
        pass
    return None


async def _enrich_single_og_image(article_id: int, url: str):
    async with _get_og_semaphore():
        try:
            img_url = await fetch_og_image(url)
            if img_url and getattr(db, "_conn", None) is not None:
                await db.execute(
                    "UPDATE articles SET image_url = ? WHERE id = ? AND (image_url IS NULL OR image_url = '')",
                    (img_url, article_id),
                )
        except Exception as e:
            logger.debug(f"OG image enrichment failed for article {article_id}: {e}")


async def _enrich_og_images(items: list[tuple[int, str]]):
    if not items:
        return
    await asyncio.gather(*(_enrich_single_og_image(aid, url) for aid, url in items), return_exceptions=True)

CLOUD_STREAM_API = base64.b64decode(b"aHR0cHM6Ly9jbG91ZC5mZWVkbHkuY29t").decode("ascii")

def cloud_stream_to_rss_xml(stream_json: dict, original_url: str) -> bytes:
    """
    Constructs standard RSS 2.0 XML from cloud stream JSON.
    Extracts items: <title>, <link>, <guid>, <description>, <author>, <pubDate>.
    Returns UTF-8 encoded XML bytes.
    """
    rss = ET.Element("rss", version="2.0")
    channel = ET.SubElement(rss, "channel")
    feed_title = stream_json.get("title") or original_url
    ET.SubElement(channel, "title").text = feed_title
    ET.SubElement(channel, "link").text = original_url
    ET.SubElement(channel, "description").text = feed_title

    for it in stream_json.get("items", []):
        item_el = ET.SubElement(channel, "item")
        ET.SubElement(item_el, "title").text = it.get("title", "Untitled")

        # Link
        link_val = ""
        alternate = it.get("alternate")
        if isinstance(alternate, list) and len(alternate) > 0 and isinstance(alternate[0], dict):
            link_val = alternate[0].get("href", "")
        if not link_val:
            link_val = it.get("originId") or it.get("id") or original_url
        ET.SubElement(item_el, "link").text = link_val

        # Guid
        guid_val = it.get("originId") or it.get("id") or link_val
        ET.SubElement(item_el, "guid").text = guid_val

        # Description
        desc_val = ""
        summary_obj = it.get("summary")
        content_obj = it.get("content")
        if isinstance(content_obj, dict) and content_obj.get("content"):
            desc_val = content_obj["content"]
        elif isinstance(summary_obj, dict) and summary_obj.get("content"):
            desc_val = summary_obj["content"]
        elif isinstance(summary_obj, str):
            desc_val = summary_obj
        elif isinstance(content_obj, str):
            desc_val = content_obj
        ET.SubElement(item_el, "description").text = desc_val

        # Author
        author_val = it.get("author") or ""
        if author_val:
            ET.SubElement(item_el, "author").text = author_val

        # pubDate (RFC 822 format from ms timestamp)
        ms_ts = it.get("published") or it.get("crawled")
        if ms_ts:
            try:
                ET.SubElement(item_el, "pubDate").text = formatdate(ms_ts / 1000.0, usegmt=True)
            except Exception:
                pass

        # Visual / enclosure if present
        visual = it.get("visual")
        if isinstance(visual, dict) and visual.get("url") and visual.get("url") != "none":
            ET.SubElement(item_el, "enclosure", url=visual["url"], type="image/jpeg", length="0")
        elif isinstance(it.get("enclosure"), list):
            for enc in it["enclosure"]:
                if isinstance(enc, dict) and enc.get("href"):
                    ET.SubElement(item_el, "enclosure", url=enc["href"], type=enc.get("type", "image/jpeg"), length=str(enc.get("length", 0)))

    return ET.tostring(rss, encoding="utf-8", xml_declaration=True)

async def fetch_feed_content(url: str, headers: dict, proxy_fallback_enabled: Optional[bool] = None) -> tuple[bytes, dict, bool]:
    """
    Attempts to fetch feed directly. If 403, 503, or Cloudflare challenge is encountered,
    attempts fallback via public CORS/RSS proxies (if proxy_fallback_enabled is True).
    Returns (content_bytes, response_headers, used_proxy).
    """
    if proxy_fallback_enabled is None:
        pref_val = await db.get_meta("proxy_fallback_enabled", "true")
        proxy_fallback_enabled = str(pref_val).strip().lower() not in ("false", "0", "no")

    headers_client = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "*/*"
    }
    
    needs_fallback = False
    direct_status = None
    direct_err_msg = ""
    
    async with httpx.AsyncClient(headers=headers_client, timeout=12.0, follow_redirects=True) as client:
        try:
            resp = await client.get(url, headers=headers)
            perm_redirect_url = _extract_permanent_redirect_url(url, resp)
            resp_headers_out = dict(resp.headers)
            if perm_redirect_url:
                resp_headers_out["X-Feeda-Permanent-Redirect-Url"] = perm_redirect_url

            if resp.status_code == 304:
                return b"", resp_headers_out, False
                
            direct_status = resp.status_code
            if resp.status_code in (403, 503):
                needs_fallback = True
            elif "cf-mitigated" in resp.headers or b"challenges.cloudflare.com" in resp.content or b"Just a moment..." in resp.content:
                needs_fallback = True
            else:
                resp.raise_for_status()
                entries = parse_entries(resp.content)
                if not entries and (b"cloudflare" in resp.content.lower() or b"cf-ray" in resp.content.lower()):
                    needs_fallback = True
                else:
                    return resp.content, resp_headers_out, False
        except httpx.HTTPStatusError as e:
            direct_status = e.response.status_code
            direct_err_msg = str(e)
            if direct_status in (403, 503):
                needs_fallback = True
            else:
                raise
        except Exception as e:
            # Re-raise generic errors (like DNS resolution failure or network unreachable)
            raise

        if needs_fallback:
            if not proxy_fallback_enabled:
                raise Exception(f"Direct request failed ({direct_status or direct_err_msg}) and proxy fallback is disabled")

            logger.info(f"Feed {url} encountered direct issue ({direct_status or direct_err_msg}). Trying fallback...")

            # 1. First try cloud stream API
            try:
                encoded_url = urllib.parse.quote(url)
                stream_url = f"{CLOUD_STREAM_API}/v3/streams/contents?streamId=feed%2F{encoded_url}&count=30"
                f_resp = await client.get(stream_url, headers={"User-Agent": "Mozilla/5.0 Feeda/0.1"})
                if f_resp.status_code == 200:
                    stream_json = f_resp.json()
                    if stream_json.get("items"):
                        logger.info(f"Cloud stream fallback succeeded for {url} ({len(stream_json['items'])} items)")
                        rss_xml = cloud_stream_to_rss_xml(stream_json, url)
                        return rss_xml, f_resp.headers, True
            except Exception as fe:
                logger.debug(f"Cloud stream fallback failed for {url}: {fe}")

            # 2. Proceed with existing proxy list
            encoded_url = urllib.parse.quote(url)
            proxy_urls = [
                f"https://api.allorigins.win/raw?url={encoded_url}",
                f"https://corsproxy.io/?{encoded_url}",
                f"https://api.codetabs.com/v1/proxy?quest={encoded_url}",
            ]
            
            last_proxy_err = None
            for proxy_url in proxy_urls:
                try:
                    p_resp = await client.get(proxy_url, headers={"User-Agent": "Mozilla/5.0 Feeda/0.1"})
                    if p_resp.status_code == 200 and p_resp.content:
                        p_entries = parse_entries(p_resp.content)
                        if p_entries:
                            logger.info(f"Proxy fallback succeeded for {url} via {proxy_url[:40]}")
                            return p_resp.content, p_resp.headers, True
                except Exception as pe:
                    last_proxy_err = pe
                    logger.debug(f"Proxy {proxy_url[:40]} failed: {pe}")
            
            raise Exception(f"Direct request failed ({direct_status or direct_err_msg}) and proxy fallbacks failed: {last_proxy_err}")

async def poll_single_feed(feed_id: int):
    _active_feed_polls.add(feed_id)
    try:
        async with _get_poll_semaphore():
            await _poll_single_feed_impl(feed_id)
    finally:
        _active_feed_polls.discard(feed_id)


async def _poll_single_feed_impl(feed_id: int):
    feed = await db.fetch_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
    if not feed: return
    
    headers = {}
    if feed['etag']: headers['If-None-Match'] = feed['etag']
    if feed['last_modified']: headers['If-Modified-Since'] = feed['last_modified']
    
    try:
        content, resp_headers, used_proxy = await fetch_feed_content(feed['url'], headers)
        perm_redirect_url = _get_header_ci(resp_headers, "X-Feeda-Permanent-Redirect-Url")
        new_feed_url = feed['url']
        if perm_redirect_url and perm_redirect_url != feed['url']:
            conflict = await db.fetch_one("SELECT id FROM feeds WHERE url = ? AND id != ?", (perm_redirect_url, feed_id))
            if not conflict:
                new_feed_url = perm_redirect_url

        # 304 Not Modified
        if not content and not used_proxy:
            await db.execute("""
                UPDATE feeds
                SET url = ?, last_polled_at = CURRENT_TIMESTAMP, error_count = 0, consecutive_failures = 0, last_error = NULL
                WHERE id = ?
            """, (new_feed_url, feed_id))
            return
            
        entries = parse_entries(content)
        term_weights_map = None
        feed_affinity_map = None
        starred_counts_map = None
        articles_needing_og: list[tuple[int, str]] = []

        for entry in entries:
            uhash = url_hash(entry['url'])
            guid = entry.get('guid')

            # Check if this article already exists in this feed by guid or url_hash
            existing_article = None
            if guid:
                existing_article = await db.fetch_one(
                    "SELECT id, cluster_id FROM articles WHERE feed_id = ? AND guid = ?",
                    (feed_id, guid)
                )
            if not existing_article:
                existing_article = await db.fetch_one(
                    "SELECT id, cluster_id FROM articles WHERE feed_id = ? AND url_hash = ?",
                    (feed_id, uhash)
                )

            if existing_article:
                # Update existing article rather than inserting a duplicate
                entry['title'] = decode_html_text(entry.get('title'))
                entry['summary'] = decode_html_text(entry.get('summary'))
                entry['author'] = decode_html_text(entry.get('author'))
                if entry.get('content'):
                    entry['content'] = sanitize_feed_html(decode_html_text(entry['content']))
                cat_name, cat_emoji, cat_slug = classify_article_category(
                    entry['title'], entry.get('summary'), entry.get('content')
                )
                try:
                    await db.execute("""
                        UPDATE articles 
                        SET title = ?, summary = ?, content = ?, published_at = ?, url = ?, url_hash = ?,
                            audio_url = COALESCE(audio_url, ?), audio_duration = COALESCE(audio_duration, ?),
                            category = COALESCE(category, ?), category_emoji = COALESCE(category_emoji, ?), category_slug = COALESCE(category_slug, ?)
                        WHERE id = ?
                    """, (
                        entry['title'], entry['summary'], entry.get('content'), entry['published_at'],
                        entry['url'], uhash, entry.get('audio_url'), entry.get('audio_duration'),
                        cat_name, cat_emoji, cat_slug, existing_article['id']
                    ))
                except Exception as e:
                    logger.warning(f"Error updating article {existing_article['id']} in feed {feed_id}: {e}")
                continue

            entry['title'] = decode_html_text(entry.get('title'))
            entry['summary'] = decode_html_text(entry.get('summary'))
            entry['author'] = decode_html_text(entry.get('author'))
            if entry.get('content'):
                entry['content'] = sanitize_feed_html(decode_html_text(entry['content']))
            
            await hook_manager.run('process_article', entry)
            
            ai_data = await analyze_article(entry['title'], entry.get('content') or "", entry.get('summary') or "")
            entry['ai_summary'] = ai_data.get('ai_summary')
            entry['story_signature'] = ai_data.get('story_signature')

            shingles = ",".join(title_shingles(entry['title']))
            simhash_val = compute_simhash(entry['content'] or entry['summary'] or "")
            
            cluster_id = await find_duplicate(entry, db)
            
            image_url = entry.get('image_url')

            if term_weights_map is None:
                tw_rows = await db.fetch_all("SELECT term, positive_score, negative_score FROM term_weights")
                term_weights_map = {
                    r["term"]: (float(r["positive_score"]), float(r["negative_score"]))
                    for r in tw_rows
                }
                fa_row = await db.fetch_one("SELECT affinity_score FROM feed_affinity WHERE feed_id = ?", (feed_id,))
                feed_affinity_map = (
                    {feed_id: float(fa_row["affinity_score"])}
                    if fa_row and fa_row.get("affinity_score") is not None
                    else {}
                )
                sc_row = await db.fetch_one("SELECT COUNT(*) as c FROM articles WHERE feed_id = ? AND is_starred = 1", (feed_id,))
                starred_counts_map = {feed_id: int(sc_row["c"]) if sc_row and sc_row.get("c") else 0}

            entry['feed_id'] = feed_id
            score = await score_article(
                entry,
                db,
                term_weights_map=term_weights_map,
                feed_affinity_map=feed_affinity_map,
                starred_counts_map=starred_counts_map,
            )

            cat_name, cat_emoji, cat_slug = classify_article_category(
                entry['title'], entry.get('summary'), entry.get('content')
            )
            entry['category'] = cat_name
            entry['category_emoji'] = cat_emoji
            entry['category_slug'] = cat_slug

            try:
                new_article_id = await db.execute("""
                    INSERT INTO articles (
                        feed_id, cluster_id, guid, url, url_hash, title, author, summary, content, 
                        image_url, audio_url, audio_duration, published_at, title_shingles, content_simhash, interest_score, 
                        ai_summary, story_signature, category, category_emoji, category_slug
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    feed_id, cluster_id, entry['guid'], entry['url'], uhash, entry['title'], 
                    entry['author'], entry['summary'], entry['content'], image_url,
                    entry.get('audio_url'), entry.get('audio_duration'),
                    entry['published_at'], shingles, simhash_val, score, entry['ai_summary'], 
                    entry['story_signature'], cat_name, cat_emoji, cat_slug
                ))

                if not image_url and new_article_id and entry.get('url'):
                    articles_needing_og.append((new_article_id, entry['url']))

                if cluster_id:
                    await update_cluster_primary(db, cluster_id)

                await db.execute("""
                    INSERT INTO feed_affinity (feed_id, articles_received, articles_read, affinity_score)
                    VALUES (?, 1, 0, 0.5)
                    ON CONFLICT(feed_id) DO UPDATE SET articles_received = articles_received + 1
                """, (feed_id,))
            except Exception as e:
                logger.warning(f"Error inserting article {entry.get('url')} in feed {feed_id}: {e}")
            
        if not used_proxy:
            etag = _get_header_ci(resp_headers, 'ETag') or None
            last_mod = _get_header_ci(resp_headers, 'Last-Modified') or None
        else:
            etag = feed.get('etag')
            last_mod = feed.get('last_modified')
        
        await db.execute("""
            UPDATE feeds
            SET url = ?, last_polled_at = CURRENT_TIMESTAMP, etag = ?, last_modified = ?,
                error_count = 0, consecutive_failures = 0, last_error = NULL
            WHERE id = ?
        """, (new_feed_url, etag, last_mod, feed_id))
        
        asyncio.create_task(cluster_unclustered_articles_background(db))
        if articles_needing_og:
            asyncio.create_task(_enrich_og_images(articles_needing_og))
        
    except Exception as e:
        raw_err = str(e).strip() or type(e).__name__
        logger.error(f"Error polling feed {feed_id}: {raw_err}")
        status_code = None
        if isinstance(e, httpx.HTTPStatusError) and e.response is not None:
            status_code = e.response.status_code
        elif getattr(e, "status_code", None) is not None:
            status_code = getattr(e, "status_code")

        prev_consecutive = int(feed.get("consecutive_failures") or 0)
        new_consecutive = prev_consecutive + 1
        is_410 = (status_code == 410)
        should_pause = 1 if (is_410 or new_consecutive >= 24) else int(feed.get("is_paused") or 0)

        if is_410:
            err_msg = f"HTTP 410 Gone (feed permanently removed; auto-paused): {raw_err}"
        elif new_consecutive >= 24:
            err_msg = f"Auto-paused after {new_consecutive} consecutive failures: {raw_err}"
        else:
            err_msg = raw_err

        await db.execute("""
            UPDATE feeds
            SET last_polled_at = CURRENT_TIMESTAMP,
                error_count = error_count + 1,
                consecutive_failures = ?,
                is_paused = ?,
                last_error = ?
            WHERE id = ?
        """, (new_consecutive, should_pause, err_msg, feed_id))


async def maybe_run_periodic_jobs(database=None):
    target_db = database or db
    now = datetime.utcnow()

    last_decay_str = await target_db.get_meta("last_decay_at")
    should_decay = False
    if not last_decay_str:
        should_decay = True
    else:
        try:
            last_decay = datetime.fromisoformat(last_decay_str)
            if (now - last_decay).total_seconds() >= 3600 * 12:
                should_decay = True
        except Exception:
            should_decay = True

    if should_decay:
        await apply_decay(target_db)
        await rescore_articles(target_db)
        await target_db.set_meta("last_decay_at", now.isoformat())

    retention_str = await target_db.get_meta("retention_days", "90")
    try:
        retention_days = max(7, min(3650, int(retention_str)))
    except Exception:
        retention_days = 90
    await run_maintenance(target_db, retention_days=retention_days, force=False)


async def feed_poller_task():
    await asyncio.sleep(10)
    while True:
        try:
            await maybe_run_periodic_jobs(db)
            
            # Simple polling: get all non-paused feeds that need polling
            feeds = await db.fetch_all("""
                SELECT id, poll_interval_minutes, last_polled_at, error_count
                FROM feeds
                WHERE COALESCE(is_paused, 0) = 0
            """)
            
            now = datetime.utcnow()
            for feed in feeds:
                poll = False
                if not feed['last_polled_at']:
                    poll = True
                else:
                    try:
                        last = datetime.fromisoformat(feed['last_polled_at'])
                        minutes_since = (now - last).total_seconds() / 60.0
                        
                        # backoff
                        interval = feed['poll_interval_minutes']
                        if feed['error_count'] > 0:
                            interval = min(interval * (2 ** min(feed['error_count'], 6)), 360)
                            
                        if minutes_since >= interval:
                            poll = True
                    except:
                        poll = True
                        
                if poll and feed['id'] not in _active_feed_polls:
                    _active_feed_polls.add(feed['id'])
                    task = asyncio.create_task(poll_single_feed(feed['id']))
                    task.add_done_callback(lambda _t, fid=feed['id']: _active_feed_polls.discard(fid))
                    
        except Exception as e:
            logger.error(f"Poller loop error: {e}")
            
        await asyncio.sleep(60)
