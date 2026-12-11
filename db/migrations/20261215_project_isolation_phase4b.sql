-- Phase 4B: project-isolated ingestion, queue, routing, deliveries and scheduler.
-- Apply only after the Phase 4A migration has completed successfully.
BEGIN;

ALTER TABLE workspace_projects ADD COLUMN IF NOT EXISTS last_tick_at TIMESTAMPTZ;
ALTER TABLE workspace_projects ADD COLUMN IF NOT EXISTS last_maintenance_at TIMESTAMPTZ;

-- Safe defaults for every project. Auto-publish remains disabled and the kill
-- switch remains enabled until a project manager explicitly changes them.
INSERT INTO project_settings (project_id, setting_key, value)
SELECT p.id, defaults.setting_key, defaults.value
FROM workspace_projects p
CROSS JOIN (VALUES
  ('auto_publish_enabled', 'false'::jsonb),
  ('global_kill_switch', 'true'::jsonb),
  ('retention_days', '14'::jsonb),
  ('dedup_retention_days', '365'::jsonb),
  ('log_retention_days', '90'::jsonb)
) AS defaults(setting_key, value)
ON CONFLICT (project_id, setting_key) DO NOTHING;

-- Clean invalid cross-project relationships before enforcing composite FKs.
DELETE FROM rule_sources rs
USING publish_rules r, news_sources s
WHERE rs.rule_id = r.id
  AND rs.source_id = s.id
  AND (rs.project_id <> r.project_id OR rs.project_id <> s.project_id);

DELETE FROM rule_sources rs
WHERE NOT EXISTS (
  SELECT 1 FROM news_sources s
  WHERE s.id = rs.source_id AND s.project_id = rs.project_id
);

DELETE FROM rule_destinations rd
USING publish_rules r, destinations d
WHERE rd.rule_id = r.id
  AND rd.destination_id = d.id
  AND (rd.project_id <> r.project_id OR rd.project_id <> d.project_id);

DELETE FROM rule_destinations rd
WHERE NOT EXISTS (
  SELECT 1 FROM destinations d
  WHERE d.id = rd.destination_id AND d.project_id = rd.project_id
);

-- Remove any delivery row whose article and destination belong to different
-- projects. Such a row must never be retried by the dispatcher.
DELETE FROM article_deliveries del
WHERE NOT EXISTS (
  SELECT 1 FROM articles a
  WHERE a.id = del.article_id AND a.project_id = del.project_id
) OR NOT EXISTS (
  SELECT 1 FROM destinations d
  WHERE d.id = del.destination_id AND d.project_id = del.project_id
);

-- Composite unique keys let PostgreSQL enforce project ownership at relation
-- boundaries, not just in application code.
CREATE UNIQUE INDEX IF NOT EXISTS articles_id_project_uidx ON articles (id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS news_sources_id_project_uidx ON news_sources (id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS destinations_id_project_uidx ON destinations (id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS publish_rules_id_project_uidx ON publish_rules (id, project_id);

DO $$
DECLARE primary_name TEXT;
BEGIN
  SELECT conname INTO primary_name
  FROM pg_constraint
  WHERE conrelid = 'article_dedup_registry'::regclass AND contype = 'p'
  LIMIT 1;
  IF primary_name IS NOT NULL AND primary_name <> 'article_dedup_registry_pkey' THEN
    EXECUTE format('ALTER TABLE article_dedup_registry DROP CONSTRAINT %I', primary_name);
  ELSIF primary_name = 'article_dedup_registry_pkey' THEN
    ALTER TABLE article_dedup_registry DROP CONSTRAINT article_dedup_registry_pkey;
  END IF;
  ALTER TABLE article_dedup_registry
    ADD CONSTRAINT article_dedup_registry_pkey PRIMARY KEY (project_id, source_id, fingerprint);
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'article_deliveries_article_project_fkey') THEN
    ALTER TABLE article_deliveries
      ADD CONSTRAINT article_deliveries_article_project_fkey
      FOREIGN KEY (article_id, project_id) REFERENCES articles(id, project_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'article_deliveries_destination_project_fkey') THEN
    ALTER TABLE article_deliveries
      ADD CONSTRAINT article_deliveries_destination_project_fkey
      FOREIGN KEY (destination_id, project_id) REFERENCES destinations(id, project_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rule_sources_rule_project_fkey') THEN
    ALTER TABLE rule_sources
      ADD CONSTRAINT rule_sources_rule_project_fkey
      FOREIGN KEY (rule_id, project_id) REFERENCES publish_rules(id, project_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rule_sources_source_project_fkey') THEN
    ALTER TABLE rule_sources
      ADD CONSTRAINT rule_sources_source_project_fkey
      FOREIGN KEY (source_id, project_id) REFERENCES news_sources(id, project_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rule_destinations_rule_project_fkey') THEN
    ALTER TABLE rule_destinations
      ADD CONSTRAINT rule_destinations_rule_project_fkey
      FOREIGN KEY (rule_id, project_id) REFERENCES publish_rules(id, project_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rule_destinations_destination_project_fkey') THEN
    ALTER TABLE rule_destinations
      ADD CONSTRAINT rule_destinations_destination_project_fkey
      FOREIGN KEY (destination_id, project_id) REFERENCES destinations(id, project_id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS article_dedup_project_expiry_idx
  ON article_dedup_registry (project_id, expires_at ASC);
CREATE INDEX IF NOT EXISTS article_deliveries_project_due_idx
  ON article_deliveries (project_id, status, queued_at ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS automation_runs_project_started_idx
  ON automation_runs (project_id, started_at DESC);
CREATE INDEX IF NOT EXISTS activity_log_project_created_idx
  ON activity_log (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS workspace_projects_scheduler_fair_idx
  ON workspace_projects (status, last_tick_at ASC NULLS FIRST, created_at ASC);


CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  public_url TEXT NOT NULL,
  alt_text TEXT NOT NULL DEFAULT '',
  uploaded_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS media_assets_project_created_idx
  ON media_assets (project_id, created_at DESC);

COMMIT;
