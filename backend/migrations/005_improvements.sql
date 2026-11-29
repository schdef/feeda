-- Migration 005: App metadata, performance indexes, and FTS5 ai_summary indexing

CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_articles_feed_guid ON articles(feed_id, guid);
CREATE INDEX IF NOT EXISTS idx_articles_category_slug ON articles(category_slug);

-- Rebuild FTS5 index & triggers to include ai_summary alongside title, summary, content
DROP TRIGGER IF EXISTS articles_ai;
DROP TRIGGER IF EXISTS articles_ad;
DROP TRIGGER IF EXISTS articles_au;
DROP TABLE IF EXISTS articles_fts;

CREATE VIRTUAL TABLE articles_fts USING fts5(
    title,
    summary,
    content,
    ai_summary,
    content='articles',
    content_rowid='id',
    tokenize='porter unicode61'
);

CREATE TRIGGER articles_ai AFTER INSERT ON articles BEGIN
    INSERT INTO articles_fts(rowid, title, summary, content, ai_summary)
    VALUES (new.id, new.title, new.summary, new.content, new.ai_summary);
END;

CREATE TRIGGER articles_ad AFTER DELETE ON articles BEGIN
    INSERT INTO articles_fts(articles_fts, rowid, title, summary, content, ai_summary)
    VALUES('delete', old.id, old.title, old.summary, old.content, old.ai_summary);
END;

CREATE TRIGGER articles_au AFTER UPDATE ON articles BEGIN
    INSERT INTO articles_fts(articles_fts, rowid, title, summary, content, ai_summary)
    VALUES('delete', old.id, old.title, old.summary, old.content, old.ai_summary);
    INSERT INTO articles_fts(rowid, title, summary, content, ai_summary)
    VALUES (new.id, new.title, new.summary, new.content, new.ai_summary);
END;

INSERT INTO articles_fts(articles_fts) VALUES('rebuild');
