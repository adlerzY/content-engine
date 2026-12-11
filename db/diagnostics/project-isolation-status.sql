-- Read-only diagnostic for Workspace / Phase 4A / Phase 4B prerequisites.
-- Safe to run in Neon SQL Editor. It does not modify data or schema.
WITH checks AS (
  SELECT 'workspace_projects table'::text AS check_name,
         to_regclass('public.workspace_projects') IS NOT NULL AS ready,
         'Required by Workspace and project pages'::text AS purpose
  UNION ALL SELECT 'project_members table', to_regclass('public.project_members') IS NOT NULL,
         'Project membership and access control'
  UNION ALL SELECT 'project_settings table', to_regclass('public.project_settings') IS NOT NULL,
         'Per-project switches and review chat'
  UNION ALL SELECT 'destinations table', to_regclass('public.destinations') IS NOT NULL,
         'Publishing destinations'
  UNION ALL SELECT 'publish_rules table', to_regclass('public.publish_rules') IS NOT NULL,
         'Project routing rules'
  UNION ALL SELECT 'rule_sources table', to_regclass('public.rule_sources') IS NOT NULL,
         'Source-to-rule relationships'
  UNION ALL SELECT 'rule_destinations table', to_regclass('public.rule_destinations') IS NOT NULL,
         'Rule-to-destination relationships'
  UNION ALL SELECT 'article_deliveries table', to_regclass('public.article_deliveries') IS NOT NULL,
         'Delivery history and retries'
  UNION ALL SELECT 'activity_log table', to_regclass('public.activity_log') IS NOT NULL,
         'Project activity history'
  UNION ALL SELECT 'media_assets table', to_regclass('public.media_assets') IS NOT NULL,
         'Phase 4B project media library'
  UNION ALL SELECT 'workspace_projects.last_tick_at', EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'workspace_projects' AND column_name = 'last_tick_at'),
         'Phase 4B fair scheduler state'
  UNION ALL SELECT 'workspace_projects.last_maintenance_at', EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'workspace_projects' AND column_name = 'last_maintenance_at'),
         'Phase 4B maintenance state'
  UNION ALL SELECT 'workspace_projects.logo_url', EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'workspace_projects' AND column_name = 'logo_url'),
         'Phase 4 UI project logo support'
  UNION ALL SELECT 'articles.project_id', EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'project_id'),
         'Project-scoped queue'
  UNION ALL SELECT 'news_sources.project_id', EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'news_sources' AND column_name = 'project_id'),
         'Project-scoped sources'
  UNION ALL SELECT 'ai_connections.project_id', EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'ai_connections' AND column_name = 'project_id'),
         'Phase 4A isolated AI connections'
  UNION ALL SELECT 'automation_runs.project_id', EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'automation_runs' AND column_name = 'project_id'),
         'Project-scoped scheduler runs'
)
SELECT check_name, ready, purpose
FROM checks
ORDER BY ready ASC, check_name ASC;
