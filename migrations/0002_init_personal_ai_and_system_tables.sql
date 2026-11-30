-- Migration 0002: CXRNER PERSONAL DB — AI Memory, Chat History, Settings & Activity Log
-- Engine: Cloudflare D1 (SQLite)

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS personal_chat_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  session_key TEXT NOT NULL DEFAULT 'default',
  role TEXT NOT NULL CHECK (role IN ('user', 'model', 'system')),
  content TEXT NOT NULL,
  model_used TEXT NOT NULL DEFAULT '',
  tokens_estimate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS personal_ai_memory (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  memory_key TEXT NOT NULL CHECK (length(trim(memory_key)) > 0),
  category TEXT NOT NULL DEFAULT 'context' CHECK (category IN ('preference', 'fact', 'workflow', 'goal', 'context')),
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (owner_id, memory_key),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS personal_settings (
  owner_id TEXT NOT NULL,
  setting_key TEXT NOT NULL CHECK (length(trim(setting_key)) > 0),
  setting_value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (owner_id, setting_key),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS personal_activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'system',
  entity_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE
);
