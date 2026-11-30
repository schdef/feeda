import asyncio
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch, AsyncMock

import httpx
from fastapi.testclient import TestClient
from httpx import AsyncClient, ASGITransport

BASE_DIR = Path(__file__).resolve().parent.parent if Path(__file__).resolve().parent.name == "tests" else Path(__file__).resolve().parent
MIGRATIONS_DIR = str(BASE_DIR / "backend" / "migrations")
sys.path.insert(0, str(BASE_DIR / "backend"))
sys.path.insert(0, str(BASE_DIR / "tests"))

from feeda.database import db
from feeda.app import create_app
from feeda.models import ModelSummary
from feeda.services.feed_parser import parse_entries, discover_feed_url, sanitize_feed_html
from feeda.services import feed_poller
from feeda.services.maintenance import run_maintenance
from conftest import setup_test_database, teardown_test_database


class TestMigrationsAndFTS(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db, self.db_path = await setup_test_database()

    async def asyncTearDown(self):
        await teardown_test_database(self.db, self.db_path)

    async def test_migration_idempotency_and_columns(self):
        # Running migrations and connect again must be idempotent
        await self.db.run_migrations(MIGRATIONS_DIR)
        await self.db.connect()

        feed_cols = {r["name"] for r in await self.db.fetch_all("PRAGMA table_info(feeds)")}
        self.assertIn("is_paused", feed_cols)
        self.assertIn("consecutive_failures", feed_cols)

        art_cols = {r["name"] for r in await self.db.fetch_all("PRAGMA table_info(articles)")}
        self.assertIn("audio_url", art_cols)
        self.assertIn("audio_duration", art_cols)
        self.assertIn("is_bulk_dismissed", art_cols)

        idx_rows = await self.db.fetch_all("SELECT name FROM sqlite_master WHERE type='index'")
        idx_names = {r["name"] for r in idx_rows}
        self.assertIn("idx_articles_feed_guid", idx_names)
        self.assertIn("idx_articles_category_slug", idx_names)

        # app_meta get/set
        self.assertIsNone(await self.db.get_meta("nonexistent_key"))
        self.assertEqual(await self.db.get_meta("nonexistent_key", "fallback"), "fallback")
        await self.db.set_meta("test_key", "hello")
        self.assertEqual(await self.db.get_meta("test_key"), "hello")
        await self.db.set_meta("test_key", "world")
        self.assertEqual(await self.db.get_meta("test_key"), "world")

        # ModelSummary default decay_factor
        summary = ModelSummary(total_learned_terms=1, positive_terms_count=1, negative_terms_count=0)
        self.assertEqual(summary.decay_factor, 0.985)

    async def test_fts_insert_update_delete_and_ai_summary_match(self):
        feed_id = await self.db.execute("INSERT INTO feeds (title, url) VALUES ('FTS Feed', 'https://fts.example.com/rss')")

        art_id = await self.db.execute("""
            INSERT INTO articles (feed_id, url, url_hash, title, summary, content, ai_summary)
            VALUES (?, 'https://fts.example.com/1', 'fts_h1', 'Quantum Computing', 'Short summary', 'Full body text', 'Superconducting qubit milestone reached')
        """, (feed_id,))

        # Match on ai_summary
        hits = await self.db.fetch_all(
            "SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?",
            ('"qubit"*',),
        )
        self.assertEqual([h["rowid"] for h in hits], [art_id])

        # Update ai_summary -> old token removed, new token searchable
        await self.db.execute(
            "UPDATE articles SET ai_summary = ? WHERE id = ?",
            ("Topological fermion breakthrough confirmed", art_id),
        )
        old_hits = await self.db.fetch_all(
            "SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?",
            ('"qubit"*',),
        )
        self.assertEqual(old_hits, [])
        new_hits = await self.db.fetch_all(
            "SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?",
            ('"fermion"*',),
        )
        self.assertEqual([h["rowid"] for h in new_hits], [art_id])

        # Delete article -> removed from FTS
        await self.db.execute("DELETE FROM articles WHERE id = ?", (art_id,))
        after_del = await self.db.fetch_all(
            "SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?",
            ('"fermion"*',),
        )
        self.assertEqual(after_del, [])


class TestFeedParserEnhancements(unittest.TestCase):
    def test_audio_enclosure_and_duration_extraction(self):
        rss_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
          <channel>
            <title>Podcast Feed</title>
            <item>
              <title>Episode 42</title>
              <link>https://pod.example.com/ep42</link>
              <guid>ep-42</guid>
              <description><![CDATA[<p>Show notes</p>]]></description>
              <enclosure url="https://cdn.example.com/ep42.mp3" type="audio/mpeg" length="123456" />
              <itunes:duration>45:12</itunes:duration>
            </item>
          </channel>
        </rss>"""
        entries = parse_entries(rss_xml)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["audio_url"], "https://cdn.example.com/ep42.mp3")
        self.assertEqual(entries[0]["audio_duration"], "45:12")

    def test_discover_feed_url(self):
        html_rss = """
        <html><head>
          <link rel="stylesheet" href="/style.css">
          <link rel="alternate" type="application/rss+xml" title="RSS" href="/blog/feed.xml">
        </head></html>
        """
        self.assertEqual(
            discover_feed_url(html_rss, "https://example.com/blog/post"),
            "https://example.com/blog/feed.xml",
        )

        html_atom = """
        <html><head>
          <link rel="alternate" type="application/atom+xml; charset=utf-8" href="atom.xml">
        </head></html>
        """
        self.assertEqual(
            discover_feed_url(html_atom, "https://example.com/news/"),
            "https://example.com/news/atom.xml",
        )

        html_json = """
        <html><head>
          <link rel="alternate" type="application/feed+json" href="https://cdn.example.com/feed.json">
        </head></html>
        """
        self.assertEqual(
            discover_feed_url(html_json, "https://example.com/"),
            "https://cdn.example.com/feed.json",
        )
        self.assertIsNone(discover_feed_url("<html><body>No feeds</body></html>", "https://example.com"))

    def test_sanitize_feed_html(self):
        dirty = (
            '<div class="post">'
            '<p onclick="steal()" onmouseover="x()">Hello <strong>World</strong></p>'
            '<script>alert("xss")</script>'
            '<iframe src="https://evil.com/frame"></iframe>'
            '<object data="evil.swf"></object>'
            '<embed src="evil.swf" />'
            '<style>body { display: none; }</style>'
            '<a href="javascript:alert(1)">Bad Link</a>'
            '<a href="data:text/html,<script>alert(1)</script>">Bad Data</a>'
            '<a href="https://example.com/good">Good Link</a>'
            '</div>'
        )
        cleaned = sanitize_feed_html(dirty)
        self.assertNotIn("<script", cleaned)
        self.assertNotIn("<iframe", cleaned)
        self.assertNotIn("<object", cleaned)
        self.assertNotIn("<embed", cleaned)
        self.assertNotIn("<style", cleaned)
        self.assertNotIn("onclick", cleaned)
        self.assertNotIn("onmouseover", cleaned)
        self.assertNotIn("javascript:", cleaned)
        self.assertNotIn("data:text/html", cleaned)
        self.assertIn("<strong>World</strong>", cleaned)
        self.assertIn('href="https://example.com/good"', cleaned)
        self.assertIsNone(sanitize_feed_html(None))
        self.assertEqual(sanitize_feed_html(""), "")


class TestFeedHealthCircuitBreakerAndDiscovery(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db, self.db_path = await setup_test_database()
        self.app = create_app()
        self.transport = ASGITransport(app=self.app)

    async def asyncTearDown(self):
        await teardown_test_database(self.db, self.db_path)

    async def test_circuit_breaker_threshold_410_and_retry(self):
        # 1. Threshold auto-pause at 24 consecutive failures
        feed_id = await self.db.execute("""
            INSERT INTO feeds (url, title, error_count, consecutive_failures, is_paused)
            VALUES ('https://broken.example.com/rss', 'Broken Feed', 23, 23, 0)
        """)

        req = httpx.Request("GET", "https://broken.example.com/rss")
        resp_500 = httpx.Response(500, request=req)

        async def mock_get_500(self_client, url, *args, **kwargs):
            return resp_500

        with patch.object(httpx.AsyncClient, "get", mock_get_500):
            await feed_poller.poll_single_feed(feed_id)

        row = await self.db.fetch_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
        self.assertEqual(row["error_count"], 24)
        self.assertEqual(row["consecutive_failures"], 24)
        self.assertEqual(row["is_paused"], 1)
        self.assertIn("Auto-paused", row["last_error"])

        # 2. HTTP 410 Gone auto-pauses immediately on first failure
        feed_410_id = await self.db.execute("""
            INSERT INTO feeds (url, title, error_count, consecutive_failures, is_paused)
            VALUES ('https://gone.example.com/rss', 'Gone Feed', 0, 0, 0)
        """)
        req_410 = httpx.Request("GET", "https://gone.example.com/rss")
        resp_410 = httpx.Response(410, request=req_410)

        async def mock_get_410(self_client, url, *args, **kwargs):
            return resp_410

        with patch.object(httpx.AsyncClient, "get", mock_get_410):
            await feed_poller.poll_single_feed(feed_410_id)

        row_410 = await self.db.fetch_one("SELECT * FROM feeds WHERE id = ?", (feed_410_id,))
        self.assertEqual(row_410["is_paused"], 1)
        self.assertEqual(row_410["consecutive_failures"], 1)
        self.assertIn("410", row_410["last_error"])

        # 3. Check GET /api/feeds/health
        async with AsyncClient(transport=self.transport, base_url="http://test") as client:
            r_health = await client.get("/api/feeds/health")
            self.assertEqual(r_health.status_code, 200, r_health.text)
            h_data = r_health.json()
            self.assertEqual(h_data["total_feeds"], 2)
            self.assertEqual(h_data["paused_count"], 2)
            self.assertEqual(h_data["healthy_count"], 0)
            self.assertEqual(len(h_data["feeds"]), 2)

            # 4. Retry endpoint resets pause/errors and schedules poll
            with patch("feeda.services.feed_poller.poll_single_feed", new_callable=AsyncMock) as mock_poll:
                r_retry = await client.post(f"/api/feeds/{feed_id}/retry")
                self.assertEqual(r_retry.status_code, 200, r_retry.text)
                mock_poll.assert_called_once_with(feed_id)

            retried = await self.db.fetch_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
            self.assertEqual(retried["is_paused"], 0)
            self.assertEqual(retried["error_count"], 0)
            self.assertEqual(retried["consecutive_failures"], 0)
            self.assertIsNone(retried["last_error"])

            # 5. refresh-all skips paused feeds unless include_paused=true, and skips active polls
            feed_poller._active_feed_polls.add(feed_id)
            try:
                with patch("feeda.services.feed_poller.poll_single_feed", new_callable=AsyncMock) as mock_poll:
                    r_ref = await client.post("/api/feeds/refresh-all")
                    self.assertEqual(r_ref.status_code, 200)
                    # feed_id is active, feed_410_id is paused -> 0 scheduled
                    self.assertEqual(r_ref.json()["count"], 0)
                    mock_poll.assert_not_called()

                with patch("feeda.services.feed_poller.poll_single_feed", new_callable=AsyncMock) as mock_poll:
                    r_ref_inc = await client.post("/api/feeds/refresh-all?include_paused=true")
                    self.assertEqual(r_ref_inc.status_code, 200)
                    self.assertEqual(r_ref_inc.json()["count"], 1)
                    mock_poll.assert_called_once_with(feed_410_id)
            finally:
                feed_poller._active_feed_polls.discard(feed_id)

    async def test_empty_exception_message_records_type_name(self):
        feed_id = await self.db.execute("""
            INSERT INTO feeds (url, title, error_count, consecutive_failures, is_paused)
            VALUES ('https://timeout.example.com/rss', 'Timeout Feed', 0, 0, 0)
        """)

        async def mock_get_timeout(self_client, url, *args, **kwargs):
            raise httpx.ReadTimeout("")

        with patch.object(httpx.AsyncClient, "get", mock_get_timeout):
            await feed_poller.poll_single_feed(feed_id)

        row = await self.db.fetch_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
        self.assertEqual(row["error_count"], 1)
        self.assertEqual(row["consecutive_failures"], 1)
        self.assertEqual(row["last_error"], "ReadTimeout")

    async def test_301_redirect_etag_proxy_pref_and_og_enrichment(self):
        rss_bytes = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
          <channel>
            <title>Redirected Feed</title>
            <item>
              <title>Audio Story</title>
              <link>https://new.example.com/story1</link>
              <guid>story-1</guid>
              <description>Story summary</description>
              <enclosure url="https://new.example.com/ep1.mp3" type="audio/mpeg" length="500" />
              <itunes:duration>12:34</itunes:duration>
            </item>
          </channel>
        </rss>"""

        feed_id = await self.db.execute("""
            INSERT INTO feeds (url, title, etag, last_modified)
            VALUES ('https://old.example.com/rss', 'Old Feed', '"etag-old"', 'Wed, 01 Jan 2025 00:00:00 GMT')
        """)

        async def mock_get_redirect(self_client, url, *args, **kwargs):
            url_str = str(url)
            if url_str == "https://old.example.com/rss":
                req_old = httpx.Request("GET", "https://old.example.com/rss")
                hist_resp = httpx.Response(301, headers={"Location": "https://new.example.com/rss"}, request=req_old)
                req_new = httpx.Request("GET", "https://new.example.com/rss")
                return httpx.Response(
                    200,
                    headers={"ETag": '"etag-new"', "Last-Modified": "Thu, 02 Jan 2025 00:00:00 GMT"},
                    content=rss_bytes,
                    history=[hist_resp],
                    request=req_new,
                )
            elif url_str == "https://new.example.com/story1":
                return httpx.Response(
                    200,
                    content=b'<html><head><meta property="og:image" content="https://new.example.com/cover.jpg"></head></html>',
                    request=httpx.Request("GET", url_str),
                )
            raise RuntimeError(f"Unexpected URL: {url_str}")

        with patch.object(httpx.AsyncClient, "get", mock_get_redirect):
            await feed_poller.poll_single_feed(feed_id)
            await asyncio.sleep(0.1)

        updated_feed = await self.db.fetch_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
        self.assertEqual(updated_feed["url"], "https://new.example.com/rss")
        self.assertEqual(updated_feed["etag"], '"etag-new"')

        art = await self.db.fetch_one("SELECT * FROM articles WHERE feed_id = ?", (feed_id,))
        self.assertEqual(art["audio_url"], "https://new.example.com/ep1.mp3")
        self.assertEqual(art["audio_duration"], "12:34")
        self.assertEqual(art["image_url"], "https://new.example.com/cover.jpg")

        # Test proxy_fallback_enabled = false prevents proxy fallback & keeps etag on 403
        await self.db.set_meta("proxy_fallback_enabled", "false")
        async def mock_get_403(self_client, url, *args, **kwargs):
            return httpx.Response(403, content=b"Forbidden", request=httpx.Request("GET", str(url)))

        with patch.object(httpx.AsyncClient, "get", mock_get_403):
            await feed_poller.poll_single_feed(feed_id)

        after_fail = await self.db.fetch_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
        self.assertEqual(after_fail["error_count"], 1)
        self.assertEqual(after_fail["etag"], '"etag-new"')
        self.assertIn("proxy fallback is disabled", after_fail["last_error"])

    async def test_post_feed_autodiscovery_duplicate_409_and_put_url(self):
        rss_bytes = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Discovered Blog</title>
        <link>https://blog.example.com</link><description>Tech blog</description>
        <item><title>Hello</title><link>https://blog.example.com/1</link></item>
        </channel></rss>"""

        html_page = b"""<!DOCTYPE html><html><head>
        <title>My Blog</title>
        <link rel="alternate" type="application/rss+xml" href="/feed.xml">
        </head><body>Welcome</body></html>"""

        async def mock_get(self_client, url, *args, **kwargs):
            url_str = str(url)
            if url_str == "https://blog.example.com":
                return httpx.Response(200, content=html_page, request=httpx.Request("GET", url_str))
            elif url_str == "https://blog.example.com/feed.xml":
                return httpx.Response(200, content=rss_bytes, request=httpx.Request("GET", url_str))
            return httpx.Response(404, request=httpx.Request("GET", url_str))

        async with AsyncClient(transport=self.transport, base_url="http://test") as client:
            with patch.object(httpx.AsyncClient, "get", mock_get), \
                 patch("feeda.services.feed_poller.poll_single_feed", new_callable=AsyncMock) as mock_poll:
                r = await client.post("/api/feeds", json={"url": "https://blog.example.com"})
                self.assertEqual(r.status_code, 200, r.text)
                data = r.json()
                self.assertEqual(data["url"], "https://blog.example.com/feed.xml")
                self.assertEqual(data["title"], "Discovered Blog")
                self.assertFalse(data["is_paused"])
                self.assertEqual(data["consecutive_failures"], 0)
                mock_poll.assert_called_once_with(data["id"])

            # Duplicate URL returns HTTP 409
            r_dup = await client.post("/api/feeds", json={"url": "https://blog.example.com/feed.xml"})
            self.assertEqual(r_dup.status_code, 409)

            # Simulate pause/errors then PUT url clears error state
            feed_id = data["id"]
            await self.db.execute(
                "UPDATE feeds SET is_paused = 1, error_count = 5, consecutive_failures = 5, last_error = 'oops' WHERE id = ?",
                (feed_id,),
            )
            r_put = await client.put(f"/api/feeds/{feed_id}", json={"url": "https://blog.example.com/rss2.xml"})
            self.assertEqual(r_put.status_code, 200, r_put.text)
            put_data = r_put.json()
            self.assertEqual(put_data["url"], "https://blog.example.com/rss2.xml")
            self.assertFalse(put_data["is_paused"])
            self.assertEqual(put_data["error_count"], 0)
            self.assertEqual(put_data["consecutive_failures"], 0)
            self.assertIsNone(put_data["last_error"])


class TestSettingsAndMaintenance(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db, self.db_path = await setup_test_database()
        self.app = create_app()
        self.transport = ASGITransport(app=self.app)

    async def asyncTearDown(self):
        await teardown_test_database(self.db, self.db_path)

    async def test_settings_endpoints_and_retention_maintenance(self):
        feed_id = await self.db.execute("INSERT INTO feeds (title, url, error_count, is_paused) VALUES ('Maint Feed', 'https://maint.example.com/rss', 2, 1)")
        board_id = await self.db.execute("INSERT INTO boards (name) VALUES ('Saved Board')")

        old_date = (datetime.utcnow() - timedelta(days=120)).strftime("%Y-%m-%d %H:%M:%S")
        recent_date = (datetime.utcnow() - timedelta(days=10)).strftime("%Y-%m-%d %H:%M:%S")

        c_orphan = await self.db.execute("INSERT INTO clusters (primary_article_id) VALUES (NULL)")
        c_active = await self.db.execute("INSERT INTO clusters (primary_article_id) VALUES (NULL)")

        # 1. Old read, unstarred, not on board -> SHOULD BE DELETED
        art_del = await self.db.execute("""
            INSERT INTO articles (feed_id, url, url_hash, title, is_read, is_starred, read_at, published_at)
            VALUES (?, 'https://maint.example.com/1', 'm_h1', 'Old Read', 1, 0, ?, ?)
        """, (feed_id, old_date, old_date))

        # 2. Old read, STARRED -> MUST BE PRESERVED
        art_star = await self.db.execute("""
            INSERT INTO articles (feed_id, url, url_hash, title, is_read, is_starred, read_at, published_at)
            VALUES (?, 'https://maint.example.com/2', 'm_h2', 'Old Starred', 1, 1, ?, ?)
        """, (feed_id, old_date, old_date))

        # 3. Old read, ON BOARD -> MUST BE PRESERVED
        art_board = await self.db.execute("""
            INSERT INTO articles (feed_id, cluster_id, url, url_hash, title, is_read, is_starred, read_at, published_at)
            VALUES (?, ?, 'https://maint.example.com/3', 'm_h3', 'Old Board Saved', 1, 0, ?, ?)
        """, (feed_id, c_active, old_date, old_date))
        await self.db.execute("INSERT INTO board_articles (board_id, article_id) VALUES (?, ?)", (board_id, art_board))

        # 4. Old UNREAD -> MUST BE PRESERVED
        art_unread = await self.db.execute("""
            INSERT INTO articles (feed_id, url, url_hash, title, is_read, is_starred, published_at)
            VALUES (?, 'https://maint.example.com/4', 'm_h4', 'Old Unread', 0, 0, ?)
        """, (feed_id, old_date))

        # 5. Recent read -> MUST BE PRESERVED
        art_recent = await self.db.execute("""
            INSERT INTO articles (feed_id, url, url_hash, title, is_read, is_starred, read_at, published_at)
            VALUES (?, 'https://maint.example.com/5', 'm_h5', 'Recent Read', 1, 0, ?, ?)
        """, (feed_id, recent_date, recent_date))

        # Term weights: one near-zero (< 0.15), one significant
        await self.db.execute("INSERT INTO term_weights (term, positive_score, negative_score) VALUES ('staleword', 0.05, 0.02)")
        await self.db.execute("INSERT INTO term_weights (term, positive_score, negative_score) VALUES ('activeword', 2.5, 0.0)")

        async with AsyncClient(transport=self.transport, base_url="http://test") as client:
            r_get = await client.get("/api/settings")
            self.assertEqual(r_get.status_code, 200, r_get.text)
            s0 = r_get.json()
            self.assertEqual(s0["retention_days"], 90)
            self.assertTrue(s0["scroll_mark_read"])
            self.assertTrue(s0["proxy_fallback_enabled"])
            self.assertEqual(s0["unhealthy_feed_count"], 1)
            self.assertGreater(s0["db_size_bytes"], 0)

            # Validation: retention_days < 7 rejected
            r_bad = await client.put("/api/settings", json={"retention_days": 3})
            self.assertEqual(r_bad.status_code, 422)

            r_put = await client.put("/api/settings", json={
                "retention_days": 60,
                "scroll_mark_read": False,
                "show_ai_tldr": False,
                "proxy_fallback_enabled": False,
            })
            self.assertEqual(r_put.status_code, 200, r_put.text)
            s1 = r_put.json()
            self.assertEqual(s1["retention_days"], 60)
            self.assertFalse(s1["scroll_mark_read"])
            self.assertFalse(s1["show_ai_tldr"])
            self.assertFalse(s1["proxy_fallback_enabled"])

            r_get_false = await client.get("/api/settings")
            self.assertEqual(r_get_false.status_code, 200, r_get_false.text)
            self.assertFalse(r_get_false.json()["scroll_mark_read"])

            r_put_true = await client.put("/api/settings", json={"scroll_mark_read": True})
            self.assertEqual(r_put_true.status_code, 200, r_put_true.text)
            self.assertTrue(r_put_true.json()["scroll_mark_read"])

            # Run maintenance endpoint
            r_maint = await client.post("/api/maintenance/run")
            self.assertEqual(r_maint.status_code, 200, r_maint.text)
            m = r_maint.json()
            self.assertEqual(m["deleted_articles"], 1)
            self.assertEqual(m["deleted_clusters"], 1)
            self.assertEqual(m["pruned_terms"], 1)
            self.assertTrue(m["ran_at"])

        # Verify preserved records
        self.assertIsNone(await self.db.fetch_one("SELECT id FROM articles WHERE id = ?", (art_del,)))
        self.assertIsNotNone(await self.db.fetch_one("SELECT id FROM articles WHERE id = ?", (art_star,)))
        self.assertIsNotNone(await self.db.fetch_one("SELECT id FROM articles WHERE id = ?", (art_board,)))
        self.assertIsNotNone(await self.db.fetch_one("SELECT id FROM articles WHERE id = ?", (art_unread,)))
        self.assertIsNotNone(await self.db.fetch_one("SELECT id FROM articles WHERE id = ?", (art_recent,)))
        self.assertIsNone(await self.db.fetch_one("SELECT id FROM clusters WHERE id = ?", (c_orphan,)))
        self.assertIsNotNone(await self.db.fetch_one("SELECT id FROM clusters WHERE id = ?", (c_active,)))
        self.assertIsNone(await self.db.fetch_one("SELECT term FROM term_weights WHERE term = 'staleword'"))
        self.assertIsNotNone(await self.db.fetch_one("SELECT term FROM term_weights WHERE term = 'activeword'"))

        # Verify non-forced run_maintenance skips within 24h
        m_dedup = await run_maintenance(self.db, retention_days=60, force=False)
        self.assertEqual(m_dedup["deleted_articles"], 0)
        self.assertEqual(m_dedup["deleted_clusters"], 0)
        self.assertEqual(m_dedup["pruned_terms"], 0)

    async def test_periodic_decay_persistence(self):
        await self.db.execute("INSERT INTO term_weights (term, positive_score, negative_score) VALUES ('rust', 10.0, 0.0)")
        # Set last_decay_at to 1 hour ago -> should NOT decay
        recent = (datetime.utcnow() - timedelta(hours=1)).isoformat()
        await self.db.set_meta("last_decay_at", recent)
        await self.db.set_meta("last_maintenance_at", recent)

        await feed_poller.maybe_run_periodic_jobs(self.db)
        row1 = await self.db.fetch_one("SELECT positive_score FROM term_weights WHERE term = 'rust'")
        self.assertAlmostEqual(row1["positive_score"], 10.0, places=3)

        # Set last_decay_at to 13 hours ago -> SHOULD decay
        old = (datetime.utcnow() - timedelta(hours=13)).isoformat()
        await self.db.set_meta("last_decay_at", old)
        await feed_poller.maybe_run_periodic_jobs(self.db)
        row2 = await self.db.fetch_one("SELECT positive_score FROM term_weights WHERE term = 'rust'")
        self.assertAlmostEqual(row2["positive_score"], 9.85, places=3)


class TestAppLifespanBoot(unittest.TestCase):
    def test_lifespan_startup_and_clean_shutdown(self):
        temp_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        db_path = temp_file.name
        temp_file.close()
        orig_path = db.db_path
        db.db_path = db_path
        os.environ["FEEDA_DB_PATH"] = db_path
        try:
            with patch("feeda.app.feed_poller_task", new_callable=AsyncMock):
                app = create_app()
                with TestClient(app) as client:
                    resp = client.get("/api/health")
                    self.assertEqual(resp.status_code, 200)
                    r_settings = client.get("/api/settings")
                    self.assertEqual(r_settings.status_code, 200)
        finally:
            db.db_path = orig_path
            if os.path.exists(db_path):
                os.remove(db_path)
