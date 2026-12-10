-- Apply once in the Neon SQL Editor after deploying the queue update.
-- No table data is deleted or rewritten by this migration.

CREATE INDEX IF NOT EXISTS articles_queue_order_idx
  ON articles (source_key, status, published_at ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS articles_retry_idx
  ON articles (source_key, status, updated_at ASC);

CREATE INDEX IF NOT EXISTS articles_terminal_retention_idx
  ON articles (source_key, status, updated_at DESC, created_at DESC);
