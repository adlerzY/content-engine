BEGIN;

CREATE TABLE IF NOT EXISTS workspace_projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'news' CHECK (kind IN ('news', 'gaming', 'technology', 'mixed')),
  icon TEXT NOT NULL DEFAULT 'newspaper',
  status TEXT NOT NULL DEFAULT 'setup' CHECK (status IN ('setup', 'active', 'paused', 'archived')),
  setup_step TEXT NOT NULL DEFAULT 'identity',
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
  telegram_user_id BIGINT NOT NULL CHECK (telegram_user_id > 0),
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner', 'administrator', 'editor', 'approver', 'operator', 'viewer')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  invited_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, telegram_user_id)
);

CREATE TABLE IF NOT EXISTS project_settings (
  project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
  setting_key TEXT NOT NULL,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, setting_key)
);

CREATE TABLE IF NOT EXISTS destinations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'telegram',
  chat_id TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  hourly_limit INTEGER,
  daily_limit INTEGER,
  min_gap_minutes INTEGER NOT NULL DEFAULT 0,
  window_start_hour INTEGER NOT NULL DEFAULT 0,
  window_end_hour INTEGER NOT NULL DEFAULT 24,
  timezone TEXT NOT NULL DEFAULT 'Asia/Tehran',
  allowed_days JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT,
  last_checked_at TIMESTAMPTZ,
  last_published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE destinations ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'telegram';
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS chat_id TEXT NOT NULL DEFAULT '';
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS hourly_limit INTEGER;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS daily_limit INTEGER;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS min_gap_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS window_start_hour INTEGER NOT NULL DEFAULT 0;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS window_end_hour INTEGER NOT NULL DEFAULT 24;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Tehran';
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS allowed_days JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS last_status TEXT NOT NULL DEFAULT 'never';
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS last_published_at TIMESTAMPTZ;
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS publish_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'review' CHECK (mode IN ('review', 'auto', 'paused')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  all_sources BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE publish_rules ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE publish_rules ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'review';
ALTER TABLE publish_rules ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE publish_rules ADD COLUMN IF NOT EXISTS all_sources BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE publish_rules ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE publish_rules ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS rule_sources (
  rule_id TEXT NOT NULL REFERENCES publish_rules(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  PRIMARY KEY (rule_id, source_id)
);

CREATE TABLE IF NOT EXISTS rule_destinations (
  rule_id TEXT NOT NULL REFERENCES publish_rules(id) ON DELETE CASCADE,
  destination_id TEXT NOT NULL REFERENCES destinations(id) ON DELETE CASCADE,
  PRIMARY KEY (rule_id, destination_id)
);

CREATE TABLE IF NOT EXISTS article_deliveries (
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  destination_id TEXT NOT NULL REFERENCES destinations(id) ON DELETE CASCADE,
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'auto')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  message_id BIGINT,
  error_message TEXT,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (article_id, destination_id)
);

CREATE TABLE IF NOT EXISTS admin_users (
  telegram_user_id BIGINT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'viewer',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  added_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activity_log (
  id BIGSERIAL PRIMARY KEY,
  actor_id BIGINT,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO workspace_projects (id, slug, name, description, kind, icon, status, setup_step)
VALUES (
  'content-engine',
  'gaming-tech-news',
  'Gaming & Tech News',
  'گردآوری و پردازش خبرهای بازی، تکنولوژی و موضوعات مرتبط.',
  'mixed',
  'newspaper',
  'active',
  'complete'
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE articles ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE news_sources ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE publish_rules ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE article_deliveries ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE ai_profiles ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE ai_usage_events ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';
ALTER TABLE activity_log ADD COLUMN IF NOT EXISTS project_id TEXT DEFAULT 'content-engine';

UPDATE articles SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE news_sources SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE automation_runs SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE destinations SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE publish_rules SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE article_deliveries SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE ai_profiles SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE ai_usage_events SET project_id = 'content-engine' WHERE project_id IS NULL;
UPDATE activity_log SET project_id = 'content-engine' WHERE project_id IS NULL;

ALTER TABLE articles ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE articles ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE news_sources ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE news_sources ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE automation_runs ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE automation_runs ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE destinations ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE destinations ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE publish_rules ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE publish_rules ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE article_deliveries ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE article_deliveries ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE ai_profiles ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE ai_profiles ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE ai_usage_events ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE ai_usage_events ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE activity_log ALTER COLUMN project_id SET DEFAULT 'content-engine';
ALTER TABLE activity_log ALTER COLUMN project_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'articles_project_id_fkey') THEN
    ALTER TABLE articles ADD CONSTRAINT articles_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'news_sources_project_id_fkey') THEN
    ALTER TABLE news_sources ADD CONSTRAINT news_sources_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'automation_runs_project_id_fkey') THEN
    ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'destinations_project_id_fkey') THEN
    ALTER TABLE destinations ADD CONSTRAINT destinations_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'publish_rules_project_id_fkey') THEN
    ALTER TABLE publish_rules ADD CONSTRAINT publish_rules_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'article_deliveries_project_id_fkey') THEN
    ALTER TABLE article_deliveries ADD CONSTRAINT article_deliveries_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_profiles_project_id_fkey') THEN
    ALTER TABLE ai_profiles ADD CONSTRAINT ai_profiles_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_usage_events_project_id_fkey') THEN
    ALTER TABLE ai_usage_events ADD CONSTRAINT ai_usage_events_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activity_log_project_id_fkey') THEN
    ALTER TABLE activity_log ADD CONSTRAINT activity_log_project_id_fkey FOREIGN KEY (project_id) REFERENCES workspace_projects(id) ON DELETE RESTRICT;
  END IF;
END $$;

INSERT INTO project_members (project_id, telegram_user_id, display_name, role, enabled, invited_by)
SELECT 'content-engine', telegram_user_id, display_name, role, enabled, added_by
FROM admin_users
WHERE role IN ('owner', 'administrator', 'editor', 'approver', 'operator', 'viewer')
ON CONFLICT (project_id, telegram_user_id) DO NOTHING;

INSERT INTO project_settings (project_id, setting_key, value)
VALUES
  ('content-engine', 'auto_publish_enabled', 'false'::jsonb),
  ('content-engine', 'global_kill_switch', 'true'::jsonb),
  ('content-engine', 'retention_days', '14'::jsonb),
  ('content-engine', 'dedup_retention_days', '365'::jsonb),
  ('content-engine', 'log_retention_days', '90'::jsonb)
ON CONFLICT (project_id, setting_key) DO NOTHING;

CREATE INDEX IF NOT EXISTS project_members_user_idx ON project_members (telegram_user_id, enabled);
CREATE INDEX IF NOT EXISTS workspace_projects_status_idx ON workspace_projects (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS articles_project_status_created_idx ON articles (project_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS news_sources_project_due_idx ON news_sources (project_id, enabled, next_fetch_at ASC);
CREATE INDEX IF NOT EXISTS destinations_project_enabled_idx ON destinations (project_id, enabled);
CREATE INDEX IF NOT EXISTS publish_rules_project_enabled_idx ON publish_rules (project_id, enabled);
CREATE INDEX IF NOT EXISTS article_deliveries_queue_idx ON article_deliveries (status, queued_at ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS article_deliveries_project_queue_idx ON article_deliveries (project_id, status, queued_at ASC);
CREATE INDEX IF NOT EXISTS ai_profiles_project_task_idx ON ai_profiles (project_id, task, enabled, priority ASC);
CREATE INDEX IF NOT EXISTS ai_usage_events_project_created_idx ON ai_usage_events (project_id, created_at DESC);

COMMIT;
