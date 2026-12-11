-- Content Engine: encrypted AI connections, reusable model profiles and usage history.
-- Apply once in the Neon SQL Editor before deploying the matching application files.

CREATE TABLE IF NOT EXISTS ai_connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  provider TEXT NOT NULL CHECK (provider IN ('gemini', 'openai', 'anthropic', 'openai_compatible')),
  base_url TEXT,
  api_key_encrypted TEXT NOT NULL,
  key_hint TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  daily_request_limit INTEGER CHECK (daily_request_limit IS NULL OR daily_request_limit BETWEEN 1 AND 1000000),
  daily_token_limit BIGINT CHECK (daily_token_limit IS NULL OR daily_token_limit BETWEEN 1 AND 1000000000),
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  requests_today INTEGER NOT NULL DEFAULT 0 CHECK (requests_today >= 0),
  input_tokens_today BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens_today >= 0),
  output_tokens_today BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens_today >= 0),
  last_status TEXT NOT NULL DEFAULT 'never',
  last_error TEXT,
  last_used_at TIMESTAMPTZ,
  exhausted_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (provider = 'openai_compatible' OR base_url IS NULL)
);

CREATE TABLE IF NOT EXISTS ai_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  task TEXT NOT NULL DEFAULT 'news_draft' CHECK (task IN ('news_draft')),
  connection_id TEXT NOT NULL REFERENCES ai_connections(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL CHECK (char_length(model_id) BETWEEN 1 AND 160),
  temperature NUMERIC(3,2) NOT NULL DEFAULT 0.20 CHECK (temperature BETWEEN 0 AND 2),
  max_output_tokens INTEGER NOT NULL DEFAULT 700 CHECK (max_output_tokens BETWEEN 128 AND 8000),
  timeout_seconds INTEGER NOT NULL DEFAULT 7 CHECK (timeout_seconds BETWEEN 5 AND 7),
  priority INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 1 AND 1000),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ai_profiles_task_enabled_priority_idx
  ON ai_profiles (task, enabled, priority ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS ai_profiles_connection_idx
  ON ai_profiles (connection_id);

CREATE TABLE IF NOT EXISTS ai_usage_events (
  id BIGSERIAL PRIMARY KEY,
  connection_id TEXT REFERENCES ai_connections(id) ON DELETE SET NULL,
  profile_id TEXT REFERENCES ai_profiles(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  status TEXT NOT NULL,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ai_usage_events_created_idx
  ON ai_usage_events (created_at DESC);

CREATE INDEX IF NOT EXISTS ai_usage_events_connection_created_idx
  ON ai_usage_events (connection_id, created_at DESC);
