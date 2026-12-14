-- Minimal pre-workflow schema. The application creates the remaining tables on first use.
create table job_locks(name text primary key, locked_until timestamptz);

create table schema_meta(name text primary key, hash text, applied_at timestamptz);

create table project_settings(project_id text,
  setting_key text, value jsonb);

create table workspace_projects(id text primary key, status text, name text,
  created_by bigint, last_tick_at timestamptz);

insert into workspace_projects values ('p','active','Sample',999,NOW()),('q','active','Q',999,NOW());

create table admin_users(telegram_user_id bigint, display_name text, role text, enabled bool);

create table project_members(project_id text,
  telegram_user_id bigint, display_name text, role text, enabled bool);

insert into project_members values('p',42,'Local','viewer',true);

create table news_sources(id text primary key, project_id text, name text, kind text,
  feed_url text, enabled bool, archived_at timestamptz, poll_interval_minutes int,
  last_status text, last_error text, last_fetched_at timestamptz, next_fetch_at timestamptz,
  last_item_count int, last_inserted_count int, created_at timestamptz, updated_at timestamptz,
  retention_days int, include_keywords jsonb, exclude_keywords jsonb);

insert into news_sources(id,project_id,name,kind,feed_url,enabled,exclude_keywords) values ('s','p','WoW','telegram','https://t.me/c/1234567890',true,'["sponsor"]'),('s2','q','other','telegram','https://t.me/c/1234567890',true,'[]');

create table destinations(id text primary key, project_id text, enabled bool, name text,
  chat_id text);

insert into destinations values ('d','p',true,'Main','@notmine');

create table articles(id text primary key, project_id text, source_key text, guid text,
  origin_source_id text, origin_source_name text, source_title text, source_excerpt text,
  link text, published_at timestamptz, image_url text, draft_title text,
  draft_body text, ai_mode text, status text, updated_at timestamptz,
  published_at_actual timestamptz, review_chat_id text, review_message_id bigint,
  created_at timestamptz default now(), attempt_count int default 0, error_message text);

create table article_deliveries(article_id text references articles(id), project_id text,
  destination_id text, origin text, status text, message_id bigint,
  primary key(article_id,destination_id));

create table article_dedup_registry(project_id text, source_id text, fingerprint text, guid text,
  canonical_url text, article_id text, last_seen_at timestamptz default now(), expires_at timestamptz,
  primary key(project_id, source_id, fingerprint));

create table automation_runs(project_id text, source_id text, source_key text, status text,
  scanned_count int, inserted_count int, finished_at timestamptz);
