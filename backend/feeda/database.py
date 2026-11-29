import asyncio
import aiosqlite
import os
import logging
from .config import get_settings

logger = logging.getLogger(__name__)

class Database:
    def __init__(self):
        self.db_path = get_settings().db_path
        self._conn = None
        self._write_lock = asyncio.Lock()
        self._write_lock_loop = None

    def _get_write_lock(self) -> asyncio.Lock:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        lock = getattr(self, "_write_lock", None)
        lock_loop = getattr(self, "_write_lock_loop", None)
        if lock is None or (loop is not None and lock_loop is not None and lock_loop is not loop):
            lock = asyncio.Lock()
            self._write_lock = lock
            self._write_lock_loop = loop
        elif lock_loop is None and loop is not None:
            self._write_lock_loop = loop
        return lock

    async def connect(self):
        self._conn = await aiosqlite.connect(self.db_path)
        self._conn.row_factory = aiosqlite.Row
        
        await self._conn.execute("PRAGMA busy_timeout = 15000;")
        await self._conn.execute("PRAGMA journal_mode = WAL;")
        await self._conn.execute("PRAGMA synchronous = NORMAL;")
        await self._conn.execute("PRAGMA temp_store = MEMORY;")
        await self._conn.execute("PRAGMA cache_size = -8000;")
        await self._conn.execute("PRAGMA foreign_keys = ON;")
        await self._conn.commit()

        await self._ensure_schema_columns()

    async def _ensure_schema_columns(self):
        """Idempotently ensure required tables and columns exist across schema versions."""
        try:
            await self._conn.execute("""
                CREATE TABLE IF NOT EXISTS app_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            """)
            async with self._conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='feeds'") as cur:
                feeds_exists = await cur.fetchone()
            if feeds_exists:
                async with self._conn.execute("PRAGMA table_info(feeds)") as cur:
                    feed_cols = {r[1] for r in await cur.fetchall()}
                if "is_paused" not in feed_cols:
                    await self._conn.execute("ALTER TABLE feeds ADD COLUMN is_paused INTEGER DEFAULT 0;")
                if "consecutive_failures" not in feed_cols:
                    await self._conn.execute("ALTER TABLE feeds ADD COLUMN consecutive_failures INTEGER DEFAULT 0;")

            async with self._conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='articles'") as cur:
                table_exists = await cur.fetchone()
            if table_exists:
                async with self._conn.execute("PRAGMA table_info(articles)") as cur:
                    rows = await cur.fetchall()
                    existing_cols = {r[1] for r in rows}
                if "ai_summary" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN ai_summary TEXT;")
                if "story_signature" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN story_signature TEXT;")
                if "category" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN category TEXT DEFAULT NULL;")
                if "category_slug" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN category_slug TEXT DEFAULT NULL;")
                if "category_emoji" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN category_emoji TEXT DEFAULT NULL;")
                if "audio_url" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN audio_url TEXT;")
                if "audio_duration" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN audio_duration TEXT;")
                if "is_bulk_dismissed" not in existing_cols:
                    await self._conn.execute("ALTER TABLE articles ADD COLUMN is_bulk_dismissed INTEGER DEFAULT 0;")
            await self._conn.commit()
        except Exception as e:
            logger.warning(f"Notice during schema column check: {e}")

    async def close(self):
        if self._conn:
            await self._conn.close()
            self._conn = None
        self._write_lock = asyncio.Lock()
        self._write_lock_loop = None

    async def execute(self, query: str, params: tuple = ()):
        if not self._conn:
            await self.connect()
        async with self._get_write_lock():
            async with self._conn.execute(query, params) as cursor:
                await self._conn.commit()
                return cursor.lastrowid

    async def execute_many(self, query: str, params_list: list[tuple]):
        if not params_list:
            return
        if not self._conn:
            await self.connect()
        async with self._get_write_lock():
            await self._conn.executemany(query, params_list)
            await self._conn.commit()

    async def fetch_one(self, query: str, params: tuple = ()):
        if not self._conn:
            await self.connect()
        async with self._conn.execute(query, params) as cursor:
            row = await cursor.fetchone()
            return dict(row) if row else None

    async def fetch_all(self, query: str, params: tuple = ()):
        if not self._conn:
            await self.connect()
        async with self._conn.execute(query, params) as cursor:
            rows = await cursor.fetchall()
            return [dict(row) for row in rows]

    async def get_meta(self, key: str, default: str | None = None) -> str | None:
        try:
            row = await self.fetch_one("SELECT value FROM app_meta WHERE key = ?", (key,))
            if row is not None and row.get("value") is not None:
                return row["value"]
        except Exception:
            pass
        return default

    async def set_meta(self, key: str, value: str) -> None:
        await self.execute("""
            INSERT INTO app_meta (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = CURRENT_TIMESTAMP
        """, (key, str(value)))

    async def run_migrations(self, migrations_dir: str):
        await self.connect()
        if not os.path.exists(migrations_dir):
            logger.warning(f"Migrations directory {migrations_dir} not found.")
            return

        async with self._get_write_lock():
            await self._conn.execute("""
                CREATE TABLE IF NOT EXISTS _migrations (
                    filename TEXT PRIMARY KEY,
                    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """)
            await self._conn.commit()

            async with self._conn.execute("SELECT filename FROM _migrations") as cur:
                applied = {r[0] for r in await cur.fetchall()}

            for filename in sorted(os.listdir(migrations_dir)):
                if filename.endswith(".sql"):
                    if filename in applied:
                        continue
                    filepath = os.path.join(migrations_dir, filename)
                    with open(filepath, "r") as f:
                        script = f.read()
                    try:
                        await self._conn.executescript(script)
                    except Exception as e:
                        if "duplicate column name" in str(e).lower():
                            logger.debug(f"Columns in migration {filename} already exist: {e}")
                        else:
                            raise
                    await self._conn.execute("INSERT OR IGNORE INTO _migrations (filename) VALUES (?)", (filename,))
                    await self._conn.commit()
                    logger.info(f"Ran migration: {filename}")

        await self._ensure_schema_columns()

db = Database()
