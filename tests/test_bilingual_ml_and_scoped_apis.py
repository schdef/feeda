import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from httpx import AsyncClient, ASGITransport

BASE_DIR = Path(__file__).resolve().parent.parent if Path(__file__).resolve().parent.name == "tests" else Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR / "backend"))

from feeda.database import Database
import feeda.database
from feeda.app import create_app
from feeda.services.ai_summary import extract_entities, extract_actions, extract_keypoints
from feeda.services.interest_grouper import (
    classify_article_topic,
    classify_article_category,
    backfill_article_categories,
    build_interest_board,
    TOPIC_CATALOG,
)
from feeda.services.ranker import (
    STOP_WORDS,
    ACTION_WEIGHTS,
    DECAY_FACTOR,
    extract_terms,
    stem_term,
    update_term_weights,
    update_feed_affinity,
    score_article,
    compute_score_reasons,
    rescore_articles,
)
from feeda.services.feed_discovery import STOP_TERMS
from feeda.services.analytics import (
    get_interest_trends,
    get_learning_inspector_data,
    extract_category_hot_topics,
)
from feeda.routers import articles as articles_router


class TestBilingualMLAndScopedAPIs(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp_db_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.db_path = self.temp_db_file.name
        self.temp_db_file.close()

        self.db = Database()
        self.db.db_path = self.db_path
        await self.db.connect()

        migrations_dir = str(BASE_DIR / "backend" / "migrations")
        await self.db.run_migrations(migrations_dir)

        self.orig_db_path = feeda.database.db.db_path
        self.orig_db_conn = feeda.database.db._conn
        feeda.database.db.db_path = self.db_path
        feeda.database.db._conn = self.db._conn

        self.app = create_app()
        self.transport = ASGITransport(app=self.app)

    async def asyncTearDown(self):
        await self.db.close()
        feeda.database.db.db_path = self.orig_db_path
        feeda.database.db._conn = self.orig_db_conn
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    async def test_bilingual_entities_actions_and_keypoints(self):
        ents = extract_entities(
            "Künstliche Intelligenz: Bundesregierung prüft Datenschutz bei E-Auto und Halbleiter-Lieferketten"
        )
        self.assertIn("ai", ents)
        self.assertIn("bundesregierung", ents)
        self.assertIn("datenschutz", ents)
        self.assertIn("elektroauto", ents)
        self.assertIn("halbleiter", ents)

        acts_launch = extract_actions("Siemens stellt vor: Neue Plattform startet heute")
        self.assertEqual(acts_launch["primary_cluster"], "product_launch_release")
        self.assertIn("unveil", acts_launch["actions"])

        acts_deal = extract_actions("SAP übernimmt KI-Startup und investiert Millionen")
        self.assertEqual(acts_deal["primary_cluster"], "business_deal")
        self.assertIn("acquire", acts_deal["actions"])
        self.assertIn("invest", acts_deal["actions"])

        acts_sec = extract_actions("BSI warnt vor kritischer Sicherheitslücke nach Hack")
        self.assertEqual(acts_sec["primary_cluster"], "security_incident")
        self.assertIn("warn", acts_sec["actions"])
        self.assertIn("vulnerability", acts_sec["actions"])
        self.assertIn("hack", acts_sec["actions"])

        acts_stop = extract_actions("Hersteller stoppt Produktion wegen Rückruf")
        self.assertIn("stop", acts_stop["actions"])

        keys = extract_keypoints("Große Überraschung über Künstliche Intelligenz für Ärzte heute")
        self.assertIn("überraschung", keys)
        self.assertNotIn("heute", keys)

    async def test_topic_taxonomy_new_domains_german_and_folder_priors(self):
        self.assertIn("crypto-web3", TOPIC_CATALOG)
        self.assertEqual(TOPIC_CATALOG["crypto-web3"]["emoji"], "₿")
        self.assertIn("smart-home-maker", TOPIC_CATALOG)
        self.assertEqual(TOPIC_CATALOG["smart-home-maker"]["emoji"], "🛠️")
        self.assertIn("world-politics", TOPIC_CATALOG)
        self.assertEqual(TOPIC_CATALOG["world-politics"]["emoji"], "🌍")

        # German topic classification
        self.assertEqual(
            classify_article_topic({"title": "Neues KI-Modell für maschinelles Lernen"}),
            "ai-machine-learning",
        )
        self.assertEqual(
            classify_article_topic({"title": "Elektroauto-Batterie mit längerer Reichweite"}),
            "electric-vehicles-mobility",
        )
        self.assertEqual(
            classify_article_topic({"title": "Bitcoin Halving und DeFi Wallet im Fokus"}),
            "crypto-web3",
        )
        self.assertEqual(
            classify_article_topic({"title": "Home Assistant mit Zigbee, Matter und ESP32 Sensor"}),
            "smart-home-maker",
        )
        self.assertEqual(
            classify_article_topic({"title": "Bundestag debattiert über neue Zölle und Geopolitik"}),
            "world-politics",
        )

        # Folder priors
        self.assertEqual(
            classify_article_topic({"title": "Wöchentliches Update", "folder_name": "Blockchain"}),
            "crypto-web3",
        )
        self.assertEqual(
            classify_article_topic({"title": "Neue Staffel startet bald", "folder_name": "Serien"}),
            "media-entertainment",
        )
        self.assertEqual(
            classify_article_topic({"title": "Startup-Update", "folder_name": "Lean"}),
            "business-markets",
        )
        # Podcast folder must NOT override strong topic matches
        self.assertEqual(
            classify_article_topic({
                "title": "OpenAI ChatGPT Deep Learning Agents",
                "folder_name": "Podcast",
            }),
            "ai-machine-learning",
        )
        # Podcast folder without content cues does not force media-entertainment
        self.assertEqual(
            classify_article_topic({"title": "Random Weekly Conversation", "folder_name": "Podcast"}),
            "general-other",
        )

        # Backward-compatible classify_article_category with optional folder_name
        name, emoji, slug = classify_article_category("Weekly Notes", "", "", folder_name="Blockchain")
        self.assertEqual((name, emoji, slug), ("Crypto & Web3", "₿", "crypto-web3"))

    async def test_backfill_uses_folder_priors_and_interest_board_dedup(self):
        folder_id = await self.db.execute("INSERT INTO folders (name, position) VALUES ('Blockchain', 1)")
        feed1 = await self.db.execute(
            "INSERT INTO feeds (folder_id, title, url) VALUES (?, 'Chain Weekly', 'https://chain.example.com/rss')",
            (folder_id,),
        )
        feed2 = await self.db.execute(
            "INSERT INTO feeds (title, url) VALUES ('Tech Mirror', 'https://mirror.example.com/rss')"
        )

        # Uncategorized article whose only cue is its Blockchain folder
        art_bf = await self.db.execute(
            """
            INSERT INTO articles (feed_id, title, url, url_hash, interest_score, is_read)
            VALUES (?, 'Weekly Digest Edition 42', 'https://chain.example.com/42', 'h_bf_1', 0.6, 0)
            """,
            (feed1,),
        )
        await backfill_article_categories(self.db)
        row = await self.db.fetch_one("SELECT category_slug FROM articles WHERE id = ?", (art_bf,))
        self.assertEqual(row["category_slug"], "crypto-web3")

        # Cluster deduplication + persisted category_slug usage in build_interest_board
        cid = await self.db.execute("INSERT INTO clusters (primary_article_id) VALUES (NULL)")
        await self.db.execute(
            """
            INSERT INTO articles (feed_id, cluster_id, title, url, url_hash, interest_score, is_read, category, category_emoji, category_slug)
            VALUES
              (?, ?, 'Clustered AI Story', 'https://chain.example.com/c1', 'hc1', 0.9, 0, 'AI & Machine Learning', '🤖', 'ai-machine-learning'),
              (?, ?, 'Clustered AI Story Mirror', 'https://mirror.example.com/c2', 'hc2', 0.7, 0, 'AI & Machine Learning', '🤖', 'ai-machine-learning'),
              (?, NULL, 'Normal Read Story', 'https://mirror.example.com/r1', 'hr1', 0.95, 1, 'AI & Machine Learning', '🤖', 'ai-machine-learning')
            """,
            (feed1, cid, feed2, cid, feed2),
        )
        board = await build_interest_board(self.db, max_groups=5)
        ai_group = next(g for g in board["groups"] if g["slug"] == "ai-machine-learning")
        # Cluster deduplicated to 1 representative, normal read article excluded
        self.assertEqual(ai_group["article_count"], 1)
        self.assertEqual(ai_group["articles"][0]["title"], "Clustered AI Story")
        self.assertIn("Tech Mirror", ai_group["articles"][0]["cluster_sources"])

    async def test_ranker_terms_stemming_dwell_affinity_and_reasons(self):
        # Stop words shared with feed_discovery
        for sw in ("heute", "mehr", "wurden", "bereits", "sowie", "schon", "könnte", "worden", "unter", "zwischen", "https", "html", "amp"):
            self.assertIn(sw, STOP_WORDS)
            self.assertIn(sw, STOP_TERMS)

        # Alphanumeric tech tokens preserved while pure numbers dropped
        terms = extract_terms("GPT4 and o3 on B200 with 5G and ES2026 in 2026 vs 12 today heute")
        for expected in ("gpt4", "o3", "b200", "5g", "es2026"):
            self.assertIn(expected, terms)
        self.assertNotIn("2026", terms)
        self.assertNotIn("12", terms)
        self.assertNotIn("heute", terms)

        # Stemming alignment
        self.assertEqual(stem_term("elektroautos"), "elektroauto")
        self.assertEqual(stem_term("künstlichen"), stem_term("künstliche"))

        folder_id = await self.db.execute("INSERT INTO folders (name, position) VALUES ('Tech', 1)")
        feed_id = await self.db.execute(
            "INSERT INTO feeds (folder_id, title, url) VALUES (?, 'MIT Tech Review', 'https://mit.example.com/rss')",
            (folder_id,),
        )
        art1 = await self.db.execute(
            """
            INSERT INTO articles (feed_id, title, url, url_hash, summary, published_at, category, category_slug, category_emoji)
            VALUES (?, 'Elektroautos mit neuer Batterie', 'https://mit.example.com/1', 'rm1', 'Fortschritt bei Akkus', ?, 'Electric Vehicles & Mobility', 'electric-vehicles-mobility', '🚗')
            """,
            (feed_id, datetime.now(timezone.utc).isoformat()),
        )
        art2 = await self.db.execute(
            """
            INSERT INTO articles (feed_id, title, url, url_hash, summary, published_at, category, category_slug, category_emoji)
            VALUES (?, 'Neues Elektroauto im Test', 'https://mit.example.com/2', 'rm2', 'Reichweite im Winter', ?, 'Electric Vehicles & Mobility', 'electric-vehicles-mobility', '🚗')
            """,
            (feed_id, datetime.now(timezone.utc).isoformat()),
        )

        # Dwell clamping & multiplier check (30s vs 240s vs 999s)
        await update_term_weights(art1, "read_long", self.db, dwell_time=30.0)
        row_30 = await self.db.fetch_one("SELECT positive_score FROM term_weights WHERE term = 'elektroautos'")
        self.assertAlmostEqual(row_30["positive_score"], 1.5, places=3)

        await update_term_weights(art1, "read_long", self.db, dwell_time=999.0)  # clamped to 300 -> 1.5x -> +2.25
        row_clamped = await self.db.fetch_one("SELECT positive_score FROM term_weights WHERE term = 'elektroautos'")
        self.assertAlmostEqual(row_clamped["positive_score"], 1.5 + 2.25, places=3)

        # Feed affinity deduplication per (feed_id, article_id)
        for act in ("open_article", "open_website", "read_long"):
            await self.db.execute("INSERT INTO interactions (article_id, action) VALUES (?, ?)", (art1, act))
            await update_feed_affinity(feed_id, act, self.db, article_id=art1)
        fa_row = await self.db.fetch_one("SELECT articles_read, affinity_score FROM feed_affinity WHERE feed_id = ?", (feed_id,))
        self.assertEqual(fa_row["articles_read"], 1)  # NOT inflated to 3!
        score_before_neg = fa_row["affinity_score"]

        # Negative action lowers feed affinity
        await update_feed_affinity(feed_id, "vote_down", self.db, article_id=art2)
        fa_after_neg = await self.db.fetch_one("SELECT affinity_score FROM feed_affinity WHERE feed_id = ?", (feed_id,))
        self.assertLess(fa_after_neg["affinity_score"], score_before_neg)

        # UTC timezone equivalence on published_at + bounded s_bayes + folder/category/cluster signals
        now_utc = datetime.now(timezone.utc)
        now_plus2 = now_utc.astimezone(timezone(timedelta(hours=2)))
        base_art = {
            "feed_id": feed_id,
            "folder_id": folder_id,
            "folder_name": "Tech",
            "feed_title": "MIT Tech Review",
            "category": "Electric Vehicles & Mobility",
            "category_slug": "electric-vehicles-mobility",
            "title": "Neues Elektroauto im Test",
            "summary": "",
            "content": "",
            "user_vote": 0,
            "is_starred": False,
            "cluster_count": 3,
        }
        s_utc = await score_article({**base_art, "published_at": now_utc.isoformat()}, self.db)
        s_tz = await score_article({**base_art, "published_at": now_plus2.isoformat()}, self.db)
        self.assertAlmostEqual(s_utc, s_tz, places=4)

        # Cluster boost and score reasons
        s_single = await score_article({**base_art, "published_at": now_utc.isoformat(), "cluster_count": 1}, self.db)
        self.assertGreater(s_utc, s_single)

        reasons = compute_score_reasons(
            {**base_art, "published_at": now_utc.isoformat()},
            feed_affinity_map={feed_id: 0.85},
            folder_affinity_map={folder_id: 0.8},
            category_affinity_map={"electric-vehicles-mobility": 0.75},
            term_weights_map={"elektroauto": (5.0, 0.0)},
        )
        self.assertLessEqual(len(reasons), 3)
        self.assertIn("Multi-source (3)", reasons)
        self.assertIn("+MIT Tech Review", reasons)
        self.assertIn("Topic Match", reasons)

        # Rescore in batch
        await rescore_articles(self.db)
        scored_art = await self.db.fetch_one("SELECT interest_score FROM articles WHERE id = ?", (art2,))
        self.assertGreater(scored_art["interest_score"], 0.0)

    async def test_actions_scoped_mark_all_read_undo_and_analytics_calibration(self):
        folder_a = await self.db.execute("INSERT INTO folders (name, position) VALUES ('Tech', 1)")
        feed_a = await self.db.execute(
            "INSERT INTO feeds (folder_id, title, url) VALUES (?, 'Feed A', 'https://a.example.com/rss')",
            (folder_a,),
        )
        feed_b = await self.db.execute(
            "INSERT INTO feeds (title, url) VALUES ('Feed B', 'https://b.example.com/rss')"
        )

        now = datetime.now(timezone.utc)
        now_iso = now.isoformat()
        old_iso = (now - timedelta(days=10)).isoformat()

        a1 = await self.db.execute(
            """
            INSERT INTO articles (feed_id, title, url, url_hash, summary, published_at, is_read, interest_score, category, category_slug, category_emoji, audio_url, audio_duration)
            VALUES (?, 'OpenAI Agent Breakthrough', 'https://a.example.com/1', 'a1', 'Autonomous coding agents', ?, 0, 0.9, 'AI & Machine Learning', 'ai-machine-learning', '🤖', 'https://cdn.example.com/ep1.mp3', '12:34')
            """,
            (feed_a, now_iso),
        )
        a2 = await self.db.execute(
            """
            INSERT INTO articles (feed_id, title, url, url_hash, summary, published_at, is_read, interest_score, category, category_slug, category_emoji)
            VALUES (?, 'Old Crypto Digest', 'https://a.example.com/2', 'a2', 'Bitcoin halving summary', ?, 0, 0.4, 'Crypto & Web3', 'crypto-web3', '₿')
            """,
            (feed_a, old_iso),
        )
        b1 = await self.db.execute(
            """
            INSERT INTO articles (feed_id, title, url, url_hash, summary, published_at, is_read, interest_score, category, category_slug, category_emoji)
            VALUES (?, 'Quantum Physics Today', 'https://b.example.com/1', 'b1', 'Fusion reactor research', ?, 0, 0.5, 'Science & Space', 'science-space', '🚀')
            """,
            (feed_b, now_iso),
        )

        async with AsyncClient(transport=self.transport, base_url="http://test") as client:
            # 1. mark_read deduplication & was_unread flag
            r1 = await client.post(f"/api/articles/{a1}/read")
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(r1.json(), {"status": "ok", "was_unread": True})

            r2 = await client.post(f"/api/articles/{a1}/read")
            self.assertEqual(r2.status_code, 200)
            self.assertEqual(r2.json(), {"status": "ok", "was_unread": False})

            open_cnt = await self.db.fetch_one(
                "SELECT COUNT(*) as c FROM interactions WHERE article_id = ? AND action = 'open_article'",
                (a1,),
            )
            self.assertEqual(open_cnt["c"], 1)

            # 2. star and vote record interactions
            r_star = await client.post(f"/api/articles/{a1}/star")
            self.assertEqual(r_star.status_code, 200)
            r_vote = await client.post(f"/api/articles/{b1}/vote", json={"direction": -1})
            self.assertEqual(r_vote.status_code, 200)

            star_inter = await self.db.fetch_one(
                "SELECT action FROM interactions WHERE article_id = ? AND action = 'star'",
                (a1,),
            )
            self.assertIsNotNone(star_inter)
            vote_inter = await self.db.fetch_one(
                "SELECT action FROM interactions WHERE article_id = ? AND action = 'vote_down'",
                (b1,),
            )
            self.assertIsNotNone(vote_inter)

            # 3. interact clamps dwell_time <= 300.0
            r_inter = await client.post(
                f"/api/articles/{a1}/interact",
                json={"action": "read_long", "dwell_time": 900.0},
            )
            self.assertEqual(r_inter.status_code, 200)
            dwell_row = await self.db.fetch_one(
                "SELECT dwell_time_seconds FROM interactions WHERE article_id = ? AND action = 'read_long' ORDER BY id DESC LIMIT 1",
                (a1,),
            )
            self.assertEqual(dwell_row["dwell_time_seconds"], 300.0)

            # 4. mark_unread resets is_read and is_bulk_dismissed
            r_un = await client.post(f"/api/articles/{a1}/unread")
            self.assertEqual(r_un.status_code, 200)

            # 5. Scoped mark-all-read by category + batch unread undo
            r_mark = await client.post(
                "/api/articles/mark-all-read",
                json={"category": "crypto-web3", "filter_view": "interests"},
            )
            self.assertEqual(r_mark.status_code, 200)
            mark_data = r_mark.json()
            self.assertEqual(mark_data["marked_count"], 1)
            self.assertEqual(mark_data["article_ids"], [a2])

            a2_row = await self.db.fetch_one("SELECT is_read, is_bulk_dismissed FROM articles WHERE id = ?", (a2,))
            self.assertEqual(a2_row["is_read"], 1)
            self.assertEqual(a2_row["is_bulk_dismissed"], 1)
            # b1 should remain unread
            b1_row = await self.db.fetch_one("SELECT is_read FROM articles WHERE id = ?", (b1,))
            self.assertEqual(b1_row["is_read"], 0)

            # Bulk-dismissed crypto-web3 must not inflate read_count in analytics
            trends = await get_interest_trends(self.db, period="all")
            self.assertFalse(trends.is_demo)
            self.assertEqual(trends.daily_timeline[-1].date, datetime.now(timezone.utc).strftime("%Y-%m-%d"))
            crypto_cat = next((c for c in trends.categories if c.slug == "crypto-web3"), None)
            if crypto_cat:
                self.assertEqual(crypto_cat.read_count, 0)

            # Ensure no synthetic avg_dwell=42.0 padding
            hot = extract_category_hot_topics(
                [{"title": "Quantum Fusion", "summary": "", "story_signature": "", "interest_score": 1.0}],
                "science-space",
                limit=5,
            )
            self.assertTrue(len(hot) < 5)

            # Batch unread undo
            r_undo = await client.post(
                "/api/articles/mark-unread-batch",
                json={"article_ids": mark_data["article_ids"]},
            )
            self.assertEqual(r_undo.status_code, 200)
            self.assertEqual(r_undo.json()["unmarked_count"], 1)
            a2_after = await self.db.fetch_one("SELECT is_read, is_bulk_dismissed FROM articles WHERE id = ?", (a2,))
            self.assertEqual(a2_after["is_read"], 0)
            self.assertEqual(a2_after["is_bulk_dismissed"], 0)

            # Learning Inspector calibration
            insp = await get_learning_inspector_data(self.db, limit=20)
            self.assertFalse(insp.is_demo)
            self.assertEqual(insp.model_summary.decay_factor, DECAY_FACTOR)
            self.assertEqual(insp.action_weights, ACTION_WEIGHTS)
            # Downvoted article event should include negative terms from title/summary
            down_ev = next((e for e in insp.recent_events if e.action == "vote_down"), None)
            self.assertIsNotNone(down_ev)
            self.assertTrue(any(t in down_ev.boosted_terms for t in ("quantum", "physics", "fusion", "reactor")))

    async def test_search_cold_start_foryou_404_and_route_dedup(self):
        folder_id = await self.db.execute("INSERT INTO folders (name, position) VALUES ('Tech', 1)")
        feed_id = await self.db.execute(
            "INSERT INTO feeds (folder_id, title, url) VALUES (?, 'Podcast Daily', 'https://pod.example.com/rss')",
            (folder_id,),
        )
        now_iso = datetime.now(timezone.utc).isoformat()

        # Insert 6 unread articles with IDENTICAL cold-start scores (0.5) and empty term_weights
        art_ids = []
        for i in range(6):
            aid = await self.db.execute(
                """
                INSERT INTO articles (feed_id, title, url, url_hash, summary, published_at, is_read, interest_score, category, category_slug, category_emoji, audio_url, audio_duration)
                VALUES (?, ?, ?, ?, ?, ?, 0, 0.5, 'AI & Machine Learning', 'ai-machine-learning', '🤖', ?, ?)
                """,
                (
                    feed_id,
                    f"AI Systems Episode {i}",
                    f"https://pod.example.com/{i}",
                    f"pod_h_{i}",
                    f"Deep discussion about autonomous transformers and robotics #{i}",
                    now_iso,
                    f"https://pod.example.com/audio/{i}.mp3",
                    "45:00",
                ),
            )
            art_ids.append(aid)

        # Mark one read to verify unread_only filter in search
        await self.db.execute("UPDATE articles SET is_read = 1 WHERE id = ?", (art_ids[0],))

        # Check no duplicate /api/articles/{article_id}/boards route exists in articles.router
        article_route_paths = [r.path for r in articles_router.router.routes]
        self.assertNotIn("/api/articles/{article_id}/boards", article_route_paths)

        async with AsyncClient(transport=self.transport, base_url="http://test") as client:
            # Cold-start for-you must NOT return 0 items when unread recent articles exist
            r_fy = await client.get("/api/articles/for-you")
            self.assertEqual(r_fy.status_code, 200)
            fy_data = r_fy.json()
            self.assertGreater(fy_data["total"], 0)
            self.assertGreater(len(fy_data["articles"]), 0)
            self.assertEqual(fy_data["articles"][0]["audio_url"], f"https://pod.example.com/audio/{fy_data['articles'][0]['id'] - art_ids[0]}.mp3")
            self.assertEqual(fy_data["articles"][0]["audio_duration"], "45:00")
            self.assertIsInstance(fy_data["articles"][0]["score_reasons"], list)

            # Missing article returns 404
            r_404 = await client.get("/api/articles/999999")
            self.assertEqual(r_404.status_code, 404)

            # List articles with category filter + audio/score_reasons fields
            r_cat = await client.get("/api/articles?category=ai-machine-learning")
            self.assertEqual(r_cat.status_code, 200)
            self.assertGreaterEqual(r_cat.json()["total"], 5)

            # Upgraded FTS5 search with snippet, pagination, filters, unread_only
            r_search = await client.get(
                f"/api/articles/search?q=autonomous&page=1&limit=2&feed_id={feed_id}&folder_id={folder_id}&category=ai-machine-learning&unread_only=true"
            )
            self.assertEqual(r_search.status_code, 200)
            s_data = r_search.json()
            self.assertEqual(s_data["total"], 5)
            self.assertEqual(len(s_data["articles"]), 2)
            self.assertTrue(s_data["has_more"])
            self.assertEqual(s_data["page"], 1)
            self.assertEqual(s_data["limit"], 2)
            self.assertIn("<mark>", s_data["articles"][0]["snippet"])
            self.assertIsNotNone(s_data["articles"][0]["audio_url"])

            # Boards route still reachable via canonical boards.py registration
            r_boards = await client.get(f"/api/articles/{art_ids[1]}/boards")
            self.assertEqual(r_boards.status_code, 200)
            self.assertEqual(r_boards.json()["article_id"], art_ids[1])
