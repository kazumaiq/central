-- Migration 0004: CXRNER PERSONAL DB — Centralized Publishing Channels & Publication History
-- Engine: Cloudflare D1 (SQLite)
-- Supports simultaneous Main (CXRNER MUSIC) and Test (CXRNER TEST) channels + custom channels.
-- D1 applies each migration atomically; no manual transaction statements.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS personal_channels (
  owner_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (length(trim(id)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  chat_id TEXT NOT NULL DEFAULT '',
  channel_type TEXT NOT NULL DEFAULT 'test' CHECK (channel_type IN ('main', 'test')),
  connection_status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (connection_status IN ('connected', 'unconfigured', 'error', 'unreachable')),
  last_error TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS personal_publish_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  channel_key TEXT NOT NULL,
  channel_title TEXT NOT NULL DEFAULT '',
  chat_id TEXT NOT NULL,
  channel_type TEXT NOT NULL DEFAULT 'main' CHECK (channel_type IN ('main', 'test')),
  format_key TEXT NOT NULL DEFAULT 'release',
  post_url TEXT NOT NULL DEFAULT '',
  message_id TEXT NOT NULL DEFAULT '',
  has_media INTEGER NOT NULL DEFAULT 0 CHECK (has_media IN (0, 1)),
  text_excerpt TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (owner_id, draft_id, channel_key),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_personal_channels_owner_type
  ON personal_channels (owner_id, channel_type, is_default DESC);

CREATE INDEX IF NOT EXISTS idx_personal_publish_history_owner_date
  ON personal_publish_history (owner_id, id DESC);

-- Ensure Owner profile exists before seeding default channels
INSERT OR IGNORE INTO personal_profile (
  owner_id, username, display_name, bio, timezone
) VALUES (
  '881379104', 'kazumaiq', 'Kazuma (@kazumaiq)', 'Founder & CEO of CXRNER MUSIC', 'Asia/Bishkek'
);

-- Seed Main Channel: CXRNER MUSIC (@cxrnermusic)
INSERT OR IGNORE INTO personal_channels (
  owner_id, id, title, chat_id, channel_type, connection_status, enabled, is_default
) VALUES (
  '881379104', 'main', 'CXRNER MUSIC', '@cxrnermusic', 'main', 'connected', 1, 1
);

-- Seed Test Channel: CXRNER TEST (ready for Owner to set chat_id)
INSERT OR IGNORE INTO personal_channels (
  owner_id, id, title, chat_id, channel_type, connection_status, enabled, is_default
) VALUES (
  '881379104', 'test', 'CXRNER TEST', '', 'test', 'unconfigured', 1, 0
);
