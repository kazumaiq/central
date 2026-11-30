-- NODERA Platform DB Migration 0003: Composite Workspace-Scoped Indexes & Flagship CXRNER Workspace Seed
-- Engine: Cloudflare D1 (SQLite).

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

-- Seed Platform Super Admin (@kazumaiq) & Flagship Private CXRNER MUSIC Workspace (idempotent)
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
