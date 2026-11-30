-- Migration 0001: CXRNER PERSONAL DB — Core Workspace Tables
-- Engine: Cloudflare D1 (SQLite)
-- Strictly isolated for Owner (Telegram ID 881379104). Do NOT include BEGIN/COMMIT in D1 migrations.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS personal_profile (
  owner_id TEXT PRIMARY KEY CHECK (length(trim(owner_id)) > 0),
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT 'Owner',
  bio TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  preferences_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS personal_projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'archived')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  target_date TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS personal_tasks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT DEFAULT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done', 'archived')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  due_at TEXT NOT NULL DEFAULT '',
  completed_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES personal_projects(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS personal_notes (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT DEFAULT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  content TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES personal_projects(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS personal_ideas (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT DEFAULT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  summary TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'exploring', 'approved', 'parked', 'archived')),
  impact_score INTEGER NOT NULL DEFAULT 3 CHECK (impact_score BETWEEN 1 AND 5),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES personal_projects(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS personal_plans (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT DEFAULT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  horizon TEXT NOT NULL DEFAULT 'weekly' CHECK (horizon IN ('daily', 'weekly', 'monthly', 'quarterly', 'custom')),
  goals_json TEXT NOT NULL DEFAULT '[]',
  content TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  period_start TEXT NOT NULL DEFAULT '',
  period_end TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES personal_projects(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS personal_reminders (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT DEFAULT NULL,
  task_id TEXT DEFAULT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  note TEXT NOT NULL DEFAULT '',
  remind_at TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'done', 'cancelled')),
  repeat_rule TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_id) REFERENCES personal_profile(owner_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES personal_projects(id) ON DELETE SET NULL,
  FOREIGN KEY (task_id) REFERENCES personal_tasks(id) ON DELETE SET NULL
);
