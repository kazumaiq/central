-- Migration 0003: CXRNER PERSONAL DB — Composite Owner-Scoped Indexes & Initial Owner Profile Seed
-- Engine: Cloudflare D1 (SQLite)

PRAGMA foreign_keys = ON;

CREATE INDEX IF NOT EXISTS idx_personal_projects_owner_status
  ON personal_projects (owner_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_tasks_owner_status
  ON personal_tasks (owner_id, status, priority, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_tasks_project
  ON personal_tasks (project_id);

CREATE INDEX IF NOT EXISTS idx_personal_notes_owner_pinned
  ON personal_notes (owner_id, is_pinned DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_notes_project
  ON personal_notes (project_id);

CREATE INDEX IF NOT EXISTS idx_personal_ideas_owner_status
  ON personal_ideas (owner_id, status, impact_score DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_plans_owner_status
  ON personal_plans (owner_id, status, horizon, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_reminders_owner_status
  ON personal_reminders (owner_id, status, remind_at ASC);

CREATE INDEX IF NOT EXISTS idx_personal_reminders_task
  ON personal_reminders (task_id);

CREATE INDEX IF NOT EXISTS idx_personal_chat_owner_session
  ON personal_chat_history (owner_id, session_key, id DESC);

CREATE INDEX IF NOT EXISTS idx_personal_ai_memory_owner_cat
  ON personal_ai_memory (owner_id, category, importance DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_activity_owner_created
  ON personal_activity_log (owner_id, id DESC);

-- Idempotent seed of root Owner Profile (Telegram ID 881379104 / @kazumaiq)
INSERT OR IGNORE INTO personal_profile (
  owner_id,
  username,
  display_name,
  bio,
  timezone
) VALUES (
  '881379104',
  'kazumaiq',
  'Kazuma (@kazumaiq)',
  'Founder & CEO of CXRNER MUSIC',
  'Asia/Bishkek'
);
