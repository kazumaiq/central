PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL UNIQUE,
  username TEXT DEFAULT '',
  first_name TEXT DEFAULT '',
  language_code TEXT DEFAULT 'ru',
  is_platform_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_platform_admin IN (0, 1)),
  trial_used INTEGER NOT NULL DEFAULT 0 CHECK (trial_used IN (0, 1)),
  active_workspace_id TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE,
  name TEXT NOT NULL,
  project_type TEXT NOT NULL DEFAULT 'telegram_channel',
  description TEXT DEFAULT '',
  target_audience TEXT DEFAULT '',
  primary_goals TEXT DEFAULT '',
  language TEXT NOT NULL DEFAULT 'ru',
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  onboarding_completed INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_completed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS workspace_roles (
  code TEXT PRIMARY KEY CHECK (code IN ('owner', 'admin', 'editor', 'viewer')),
  permissions_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_members (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL REFERENCES workspace_roles(code),
  invited_by TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL DEFAULT 'trial' CHECK (plan_code IN ('trial', 'pro_90d', 'founder')),
  status TEXT NOT NULL DEFAULT 'TRIAL' CHECK (status IN ('TRIAL', 'ACTIVE', 'EXPIRED', 'CANCELLED', 'SUSPENDED')),
  provider TEXT NOT NULL DEFAULT 'trial',
  payment_id TEXT DEFAULT NULL,
  transaction_ref TEXT DEFAULT '',
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  cancelled_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id TEXT DEFAULT NULL REFERENCES subscriptions(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'manual_owner',
  provider_payment_id TEXT UNIQUE,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'RUB',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'rejected')),
  note TEXT DEFAULT '',
  approved_by_user_id TEXT DEFAULT NULL,
  paid_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS usage_records (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT DEFAULT NULL,
  metric TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  provider TEXT DEFAULT '',
  model TEXT DEFAULT '',
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT DEFAULT NULL,
  actor_user_id TEXT DEFAULT NULL,
  actor_role TEXT DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT DEFAULT '',
  target_id TEXT DEFAULT '',
  metadata_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by TEXT DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO workspace_roles (code, permissions_json) VALUES
  ('owner',  '["workspace:manage","billing:manage","members:manage","channels:manage","integrations:manage","content:create","content:edit","content:publish_prod","content:publish_test","ai:use","memory:manage","analytics:view","automation:manage"]'),
  ('admin',  '["members:manage","channels:manage","integrations:manage","content:create","content:edit","content:publish_prod","content:publish_test","ai:use","memory:manage","analytics:view","automation:manage"]'),
  ('editor', '["content:create","content:edit","content:publish_test","ai:use","memory:manage","analytics:view"]'),
  ('viewer', '["analytics:view"]');

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ai_profiles (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'gemini',
  model TEXT DEFAULT '',
  fallback_model TEXT DEFAULT '',
  temperature REAL NOT NULL DEFAULT 0.65,
  industry TEXT DEFAULT '',
  project_description TEXT DEFAULT '',
  target_audience TEXT DEFAULT '',
  communication_style TEXT DEFAULT '',
  brand_voice TEXT DEFAULT '',
  forbidden_expressions_json TEXT DEFAULT '[]',
  formatting_profile_json TEXT DEFAULT '{}',
  known_facts_json TEXT DEFAULT '[]',
  relevant_links_json TEXT DEFAULT '[]',
  custom_instructions TEXT DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_memories (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN (
    'project_identity',
    'user_preferences',
    'brand_voice',
    'important_decisions',
    'recurring_processes',
    'business_knowledge',
    'conversation_summaries'
  )),
  title TEXT DEFAULT '',
  content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL DEFAULT 'custom' CHECK (source_type IN ('website', 'document', 'faq', 'catalog', 'custom')),
  title TEXT NOT NULL,
  url TEXT DEFAULT '',
  content TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 1 CHECK (verified IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  config_json TEXT DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (status IN ('connected', 'unconfigured', 'error', 'revoked')),
  last_checked_at TEXT DEFAULT NULL,
  last_error TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS integration_secrets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  secret_name TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  rotated_at TEXT DEFAULT NULL,
  revoked_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (integration_id, secret_name)
);

CREATE TABLE IF NOT EXISTS connected_channels (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_key TEXT NOT NULL,
  title TEXT NOT NULL,
  chat_id TEXT NOT NULL DEFAULT '',
  channel_type TEXT NOT NULL DEFAULT 'production' CHECK (channel_type IN ('production', 'test')),
  connection_status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (connection_status IN ('connected', 'unconfigured', 'error', 'unreachable')),
  last_error TEXT DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  settings_json TEXT DEFAULT '{}',
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, channel_key)
);

CREATE TABLE IF NOT EXISTS content_drafts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_user_id TEXT DEFAULT '',
  format_key TEXT DEFAULT 'release',
  source TEXT NOT NULL DEFAULT 'manual',
  brief TEXT DEFAULT '',
  primary_url TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  photo_file_id TEXT DEFAULT '',
  original_text TEXT DEFAULT '',
  current_text TEXT NOT NULL,
  pending_patch_json TEXT DEFAULT NULL,
  target_channel_id TEXT DEFAULT NULL,
  channel_locked INTEGER NOT NULL DEFAULT 0 CHECK (channel_locked IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'EDITING', 'PREVIEW', 'APPROVED', 'PUBLISHED', 'REJECTED', 'FAILED', 'CANCELLED')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS content_versions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  draft_id TEXT NOT NULL REFERENCES content_drafts(id) ON DELETE CASCADE,
  version_num INTEGER NOT NULL,
  text TEXT NOT NULL,
  edit_mode TEXT DEFAULT '',
  instruction TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS publications (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  draft_id TEXT NOT NULL REFERENCES content_drafts(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES connected_channels(id) ON DELETE CASCADE,
  approved_by_user_id TEXT NOT NULL,
  approved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('APPROVED', 'PUBLISHED', 'FAILED', 'CANCELLED')),
  telegram_message_id TEXT DEFAULT '',
  post_url TEXT DEFAULT '',
  error_message TEXT DEFAULT '',
  published_at TEXT DEFAULT NULL,
  UNIQUE (workspace_id, draft_id, channel_id)
);

CREATE TABLE IF NOT EXISTS publication_history (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  publication_id TEXT DEFAULT NULL REFERENCES publications(id) ON DELETE SET NULL,
  draft_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_type TEXT NOT NULL DEFAULT 'production',
  telegram_message_id TEXT DEFAULT '',
  post_url TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PUBLISHED',
  error_message TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  priority TEXT NOT NULL DEFAULT 'medium',
  target_date TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT DEFAULT NULL REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  details TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  priority TEXT NOT NULL DEFAULT 'medium',
  due_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'idea', 'plan', 'reminder')),
  title TEXT NOT NULL,
  content TEXT DEFAULT '',
  remind_at TEXT DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS automation_rules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  rule_type TEXT NOT NULL DEFAULT 'autopilot_draft',
  schedule_json TEXT DEFAULT '{}',
  config_json TEXT DEFAULT '{}',
  requires_approval INTEGER NOT NULL DEFAULT 1 CHECK (requires_approval IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  last_run_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

PRAGMA foreign_keys = ON;

CREATE INDEX IF NOT EXISTS idx_nodera_members_user ON workspace_members (user_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_nodera_subs_ws ON subscriptions (workspace_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_nodera_payments_ws ON payments (workspace_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_nodera_usage_ws ON usage_records (workspace_id, metric, created_at);
CREATE INDEX IF NOT EXISTS idx_nodera_audit_ws ON audit_logs (workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_nodera_memories_ws ON ai_memories (workspace_id, category, updated_at);
CREATE INDEX IF NOT EXISTS idx_nodera_knowledge_ws ON knowledge_sources (workspace_id, source_type);
CREATE INDEX IF NOT EXISTS idx_nodera_integrations_ws ON integrations (workspace_id, provider, status);
CREATE INDEX IF NOT EXISTS idx_nodera_secrets_ws ON integration_secrets (workspace_id, integration_id);
CREATE INDEX IF NOT EXISTS idx_nodera_channels_ws ON connected_channels (workspace_id, channel_type, enabled);
CREATE INDEX IF NOT EXISTS idx_nodera_drafts_ws ON content_drafts (workspace_id, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_nodera_versions_draft ON content_versions (workspace_id, draft_id, version_num);
CREATE INDEX IF NOT EXISTS idx_nodera_pub_history_ws ON publication_history (workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_nodera_projects_ws ON projects (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_nodera_tasks_ws ON tasks (workspace_id, status, priority);
CREATE INDEX IF NOT EXISTS idx_nodera_notes_ws ON notes (workspace_id, kind, status);
CREATE INDEX IF NOT EXISTS idx_nodera_auto_ws ON automation_rules (workspace_id, enabled);

INSERT OR IGNORE INTO users (id, telegram_id, username, first_name, language_code, is_platform_admin, trial_used, active_workspace_id)
VALUES ('usr_cxrner_owner', '881379104', 'kazumaiq', 'Kazuma', 'ru', 1, 1, 'ws_cxrner');

INSERT OR IGNORE INTO workspaces (id, slug, name, project_type, description, target_audience, primary_goals, language, owner_user_id, status, onboarding_completed)
VALUES (
  'ws_cxrner',
  'cxrner-music',
  'CXRNER MUSIC',
  'music_label',
  'Независимый музыкальный лейбл и дистрибуция на 150+ площадок (70/30 без эксклюзива).',
  'Независимые артисты, битмейкеры, слушатели Phonk / Hardtekk / Electronic / Trap',
  'Привлечение артистов, рост Telegram-канала @cxrnermusic, автоматизация релизного контента',
  'ru',
  'usr_cxrner_owner',
  'active',
  1
);

INSERT OR IGNORE INTO workspace_members (id, workspace_id, user_id, role_code)
VALUES ('wm_cxrner_owner', 'ws_cxrner', 'usr_cxrner_owner', 'owner');

INSERT OR IGNORE INTO subscriptions (id, workspace_id, plan_code, status, provider, expires_at)
VALUES ('sub_cxrner_founder', 'ws_cxrner', 'founder', 'ACTIVE', 'founder', '2099-12-31T23:59:59.000Z');

INSERT OR IGNORE INTO ai_profiles (workspace_id, provider, industry, project_description, target_audience, brand_voice, relevant_links_json)
VALUES (
  'ws_cxrner',
  'gemini',
  'Music Label & Distribution',
  'CXRNER MUSIC — независимый музыкальный лейбл (900K+ стримов, 280+ артистов, 350+ релизов, 150+ DSP, роялти 70/30 без эксклюзива).',
  'Независимые музыканты и слушатели андеграунд-электроники и хип-хопа',
  'Современное музыкальное медиа: уверенно, живо, без канцелярита и выдуманных фактов.',
  '["https://cxrnermusic.vercel.app/","https://music.yandex.ru/label/5978511","https://t.me/cxrnermusic"]'
);

INSERT OR IGNORE INTO knowledge_sources (id, workspace_id, source_type, title, url, content, verified)
VALUES (
  'ks_cxrner_site',
  'ws_cxrner',
  'website',
  'Официальный сайт CXRNER MUSIC',
  'https://cxrnermusic.vercel.app/',
  'Роялти 70/30 без эксклюзива, 150+ площадок, подача за 2 мин (@moder_cxrner_bot), модерация 24–72 ч, CXRNER LINK бесплатно, CXRNER DROP (18 артефактов, Cover Voucher 0.1%).',
  1
);

INSERT OR IGNORE INTO integrations (id, workspace_id, provider, label, config_json, status)
VALUES (
  'int_cxrner_ecosystem',
  'ws_cxrner',
  'cxrner_ecosystem',
  'CXRNER MUSIC Private Supabase (Read-Only)',
  '{"readOnly":true,"private":true}',
  'connected'
);

INSERT OR IGNORE INTO system_settings (key, value_json, updated_by)
VALUES
  ('billing_mode', '{"provider":"manual_owner","ownerHandle":"@kazumaiq","priceRub":999,"durationDays":90,"trialDays":3}', 'system'),
  ('feature_flags', '{"multiTenantEnabled":false,"manualPaymentsOnly":true}', 'system');
