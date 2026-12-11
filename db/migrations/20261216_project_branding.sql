-- Add an optional project logo URL for the Workspace project cards.
-- This is additive and does not change any existing encrypted values or settings.
ALTER TABLE public.workspace_projects
  ADD COLUMN IF NOT EXISTS logo_url TEXT;
