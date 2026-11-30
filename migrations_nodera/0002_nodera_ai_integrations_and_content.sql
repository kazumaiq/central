-- NODERA Platform DB Migration 0002: AI Profiles, Memory, Knowledge, Encrypted Integrations, Channels, Content & Workspace Modules
-- Engine: Cloudflare D1 (SQLite).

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
