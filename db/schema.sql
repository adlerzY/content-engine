CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL,
  guid TEXT NOT NULL,
  link TEXT NOT NULL,
  source_title TEXT NOT NULL,
  source_excerpt TEXT,
  image_url TEXT,
  published_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'discovered',
  draft_title TEXT,
  draft_body TEXT,
  ai_mode TEXT NOT NULL DEFAULT 'original',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  review_chat_id TEXT,
  review_message_id BIGINT,
  published_chat_id TEXT,
  published_message_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at_actual TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS articles_status_published_idx
  ON articles (status, published_at DESC);

CREATE INDEX IF NOT EXISTS articles_source_created_idx
  ON articles (source_key, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_runs (
  id BIGSERIAL PRIMARY KEY,
  source_key TEXT NOT NULL,
  status TEXT NOT NULL,
  scanned_count INTEGER NOT NULL DEFAULT 0,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  drafted_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS job_locks (
  name TEXT PRIMARY KEY,
  locked_until TIMESTAMPTZ NOT NULL
);


CREATE TABLE IF NOT EXISTS source_cursors (
  source_key TEXT PRIMARY KEY,
  last_seen_guid TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
