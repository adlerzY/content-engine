BEGIN;

ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
UPDATE ai_connections SET project_id = 'content-engine' WHERE project_id IS NULL;
ALTER TABLE ai_connections ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE ai_connections ALTER COLUMN project_id SET NOT NULL;

ALTER TABLE rule_sources ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
UPDATE rule_sources rs SET project_id = COALESCE((SELECT r.project_id FROM publish_rules r WHERE r.id = rs.rule_id), 'content-engine') WHERE rs.project_id IS NULL;
ALTER TABLE rule_sources ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE rule_sources ALTER COLUMN project_id SET NOT NULL;

ALTER TABLE rule_destinations ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
UPDATE rule_destinations rd SET project_id = COALESCE((SELECT r.project_id FROM publish_rules r WHERE r.id = rd.rule_id), 'content-engine') WHERE rd.project_id IS NULL;
ALTER TABLE rule_destinations ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE rule_destinations ALTER COLUMN project_id SET NOT NULL;

ALTER TABLE article_dedup_registry ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
UPDATE article_dedup_registry registry
SET project_id = COALESCE((SELECT source.project_id FROM news_sources source WHERE source.id = registry.source_id), 'content-engine')
WHERE registry.project_id IS NULL;
ALTER TABLE article_dedup_registry ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE article_dedup_registry ALTER COLUMN project_id SET NOT NULL;

ALTER TABLE workspace_projects ADD COLUMN IF NOT EXISTS last_tick_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_connections_project_id_fkey') THEN
    ALTER TABLE ai_connections ADD CONSTRAINT ai_connections_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rule_sources_project_id_fkey') THEN
    ALTER TABLE rule_sources ADD CONSTRAINT rule_sources_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rule_destinations_project_id_fkey') THEN
    ALTER TABLE rule_destinations ADD CONSTRAINT rule_destinations_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'article_dedup_registry_project_id_fkey') THEN
    ALTER TABLE article_dedup_registry ADD CONSTRAINT article_dedup_registry_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS ai_connections_project_enabled_idx ON ai_connections (project_id, enabled);
CREATE INDEX IF NOT EXISTS ai_profiles_project_connection_idx ON ai_profiles (project_id, connection_id);
CREATE INDEX IF NOT EXISTS rule_sources_project_rule_idx ON rule_sources (project_id, rule_id);
CREATE INDEX IF NOT EXISTS rule_destinations_project_rule_idx ON rule_destinations (project_id, rule_id);
CREATE INDEX IF NOT EXISTS dedup_project_fingerprint_idx ON article_dedup_registry (project_id, fingerprint, expires_at);
CREATE INDEX IF NOT EXISTS workspace_projects_tick_idx ON workspace_projects (status, last_tick_at NULLS FIRST, created_at);

INSERT INTO project_settings (project_id, setting_key, value)
VALUES
  ('content-engine', 'retention_days', '14'::jsonb),
  ('content-engine', 'dedup_retention_days', '365'::jsonb),
  ('content-engine', 'log_retention_days', '90'::jsonb),
  ('content-engine', 'auto_publish_enabled', 'false'::jsonb)
ON CONFLICT (project_id, setting_key) DO NOTHING;

COMMIT;
