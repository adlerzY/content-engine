CREATE UNIQUE INDEX IF NOT EXISTS news_sources_telegram_channel_idx
  ON news_sources (project_id, feed_url) WHERE kind = 'telegram' AND archived_at IS NULL;
CREATE TABLE IF NOT EXISTS telegram_source_posts (
  source_id TEXT NOT NULL REFERENCES news_sources(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
  message_id BIGINT NOT NULL,
  update_id BIGINT NOT NULL,
  group_key TEXT NOT NULL,
  content TEXT NOT NULL,
  media JSONB,
  link TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  revision BIGINT NOT NULL,
  ready_at TIMESTAMPTZ NOT NULL,
  processed_at TIMESTAMPTZ,
  PRIMARY KEY (project_id, source_id, message_id),
  UNIQUE (project_id, source_id, update_id)
);
CREATE INDEX IF NOT EXISTS telegram_posts_due_idx
  ON telegram_source_posts (project_id, source_id, group_key, ready_at) WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS telegram_posts_cleanup_idx ON telegram_source_posts (project_id, published_at);
