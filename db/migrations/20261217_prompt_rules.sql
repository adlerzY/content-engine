BEGIN;

CREATE TABLE IF NOT EXISTS prompt_rules (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
  project_id TEXT REFERENCES workspace_projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),
  auto_attach BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 1 AND 1000),
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((scope = 'global' AND project_id IS NULL) OR (scope = 'project' AND project_id IS NOT NULL)),
  CHECK (scope = 'global' OR auto_attach = FALSE)
);

CREATE INDEX IF NOT EXISTS prompt_rules_scope_idx ON prompt_rules (scope, enabled, auto_attach, sort_order);
CREATE INDEX IF NOT EXISTS prompt_rules_project_idx ON prompt_rules (project_id) WHERE project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_prompt_rules (
  project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL REFERENCES prompt_rules(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority INTEGER CHECK (priority IS NULL OR priority BETWEEN 1 AND 1000),
  source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, rule_id)
);

CREATE INDEX IF NOT EXISTS project_prompt_rules_rule_idx ON project_prompt_rules (rule_id);

ALTER TABLE articles ADD COLUMN IF NOT EXISTS applied_rule_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

INSERT INTO project_settings (project_id, setting_key, value)
SELECT id, 'require_ai_for_publish', 'true'::jsonb FROM workspace_projects
ON CONFLICT (project_id, setting_key) DO NOTHING;

INSERT INTO prompt_rules (id, scope, project_id, name, description, content, auto_attach, enabled, sort_order)
VALUES
  (
    'core-persian-translation', 'global', NULL,
    'ترجمه دقیق به فارسی',
    'عنوان و خلاصه را به فارسی روان و دقیق بنویس.',
    $rule$Write the headline and the summary in natural, fluent Persian (Farsi) using Persian script. Translate accurately and preserve the meaning of every fact in the source. Do not output English sentences. Avoid literal, awkward or machine-like translation. Write the summary as 2-4 short sentences when the source has enough material.$rule$,
    TRUE, TRUE, 10
  ),
  (
    'core-keep-proper-names', 'global', NULL,
    'حفظ نام‌های خاص انگلیسی',
    'نام بازی، شرکت، محصول و اصطلاح‌های فنی ترجمه یا فونتیک نشوند.',
    $rule$Keep the names of games, studios, companies, products, characters, people, places and established technical terms in their original Latin spelling instead of transliterating them. Translate only the surrounding text.$rule$,
    TRUE, TRUE, 20
  ),
  (
    'core-factual-accuracy', 'global', NULL,
    'دقت واقعیت‌محور',
    'فقط از اطلاعات موجود در عنوان و متن منبع استفاده شود.',
    $rule$Use only facts that are explicitly present in the supplied title and excerpt. Never invent dates, numbers, features, quotes, rewards or context. If the excerpt is too short for a detailed summary, write a shorter accurate summary instead of guessing.$rule$,
    TRUE, TRUE, 30
  ),
  (
    'core-neutral-tone', 'global', NULL,
    'لحن خبری بی‌طرف',
    'بدون هایپ، کلیک‌بیت و تبلیغ.',
    $rule$Use a neutral, informative news tone. No clickbait, hype, personal opinion, emojis or promotional language. The headline must be concise and informative.$rule$,
    TRUE, TRUE, 40
  )
ON CONFLICT (id) DO NOTHING;

COMMIT;