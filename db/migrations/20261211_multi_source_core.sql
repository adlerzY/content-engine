-- Content Engine: multi-source ingestion, durable deduplication and retention.
-- Apply once in the Neon SQL Editor before deploying the matching application files.

CREATE TABLE IF NOT EXISTS news_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'rss',
  feed_url TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  poll_interval_minutes INTEGER NOT NULL DEFAULT 10 CHECK (poll_interval_minutes BETWEEN 1 AND 10080),
  include_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  exclude_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  retention_days INTEGER CHECK (retention_days IS NULL OR retention_days BETWEEN 1 AND 365),
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT,
  last_fetched_at TIMESTAMPTZ,
  next_fetch_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_item_count INTEGER NOT NULL DEFAULT 0,
  last_inserted_count INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE articles ADD COLUMN IF NOT EXISTS origin_source_id TEXT;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS origin_source_name TEXT;
ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS source_id TEXT;

CREATE INDEX IF NOT EXISTS news_sources_due_idx
  ON news_sources (next_fetch_at ASC)
  WHERE enabled = TRUE AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS articles_origin_source_idx
  ON articles (origin_source_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS article_dedup_registry (
  source_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  guid TEXT,
  canonical_url TEXT,
  article_id TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (source_id, fingerprint)
);

CREATE INDEX IF NOT EXISTS article_dedup_expiry_idx
  ON article_dedup_registry (expires_at ASC);

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_settings (setting_key, value)
VALUES
  ('retention_days', '14'::jsonb),
  ('dedup_retention_days', '365'::jsonb),
  ('log_retention_days', '90'::jsonb),
  ('auto_publish_enabled', 'false'::jsonb),
  ('global_kill_switch', 'true'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

-- Keep the existing Wowhead source as the first managed source.
INSERT INTO news_sources (
  id, name, kind, feed_url, enabled, poll_interval_minutes, next_fetch_at
)
VALUES (
  'wowhead', 'Wowhead', 'rss',
  'https://www.wowhead.com/news/rss/all', TRUE, 5, NOW()
)
ON CONFLICT (id) DO NOTHING;

UPDATE articles
SET origin_source_id = 'wowhead',
    origin_source_name = COALESCE(origin_source_name, 'Wowhead')
WHERE source_key = 'wowhead'
  AND origin_source_id IS NULL;

UPDATE automation_runs
SET source_id = 'wowhead'
WHERE source_key = 'wowhead' AND source_id IS NULL;

-- Recover valid old queue items that were previously labelled superseded.
UPDATE articles
SET status = 'discovered', attempt_count = 0, error_message = NULL, updated_at = NOW()
WHERE source_key = 'wowhead' AND status = 'superseded';

-- Backfill a lightweight fingerprint registry before article retention is enabled.
-- MD5 is used only as a compact dedupe key, not for security or authentication.
INSERT INTO article_dedup_registry (
  source_id, fingerprint, guid, canonical_url, article_id, expires_at
)
SELECT
  COALESCE(origin_source_id, 'wowhead'),
  fingerprint,
  guid,
  link,
  id,
  NOW() + INTERVAL '365 days'
FROM (
  SELECT id, origin_source_id, guid, link,
         md5('guid:' || COALESCE(NULLIF(guid, ''), link)) AS fingerprint
  FROM articles WHERE source_key = 'wowhead'
  UNION
  SELECT id, origin_source_id, guid, link,
         md5('url:' || link) AS fingerprint
  FROM articles WHERE source_key = 'wowhead'
  UNION
  SELECT id, origin_source_id, guid, link,
         md5('content:' || lower(COALESCE(source_title, '')) || '|' || lower(COALESCE(source_excerpt, ''))) AS fingerprint
  FROM articles
  WHERE source_key = 'wowhead' AND length(COALESCE(source_excerpt, '')) >= 100
) AS fingerprints
ON CONFLICT (source_id, fingerprint) DO NOTHING;


CREATE INDEX IF NOT EXISTS automation_runs_source_started_idx
  ON automation_runs (source_id, started_at DESC);
