-- graph_runs is bootstrapped by ensureWorkflowSchema on first use.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS workflow_parent_id TEXT, ADD COLUMN IF NOT EXISTS workflow_destination_id TEXT, ADD COLUMN IF NOT EXISTS workflow_tags JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS articles_workflow_output_idx ON articles (project_id, workflow_parent_id, workflow_destination_id) WHERE workflow_parent_id IS NOT NULL;
DO $$ BEGIN
  IF to_regclass('graph_runs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS graph_runs_article_idx ON graph_runs (project_id, article_id) WHERE article_id IS NOT NULL;
  END IF;
END $$;
