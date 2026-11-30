import { getOwnerId, isOwner } from "../security/access.js";
import { getSession, recordDbOperation, updateSettings } from "../state/store.js";
import { generateShortId, truncate } from "../utils/format.js";

export const PERSONAL_D1_TABLES = [
  "personal_profile",
  "personal_projects",
  "personal_tasks",
  "personal_notes",
  "personal_ideas",
  "personal_plans",
  "personal_reminders",
  "personal_chat_history",
  "personal_ai_memory",
  "personal_settings",
  "personal_activity_log",
  "personal_channels",
  "personal_publish_history"
];

function nowIso() {
  return new Date().toISOString();
}

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function isD1Bound(env = {}) {
  return Boolean(env?.PERSONAL_DB && typeof env.PERSONAL_DB.prepare === "function");
}

/**
 * Dedicated Cloudflare D1 CRUD service for CXRNER PERSONAL DB (cxrner_personal / env.PERSONAL_DB).
 * Enforces strict Owner Isolation (Telegram ID 881379104) at both the application guard
 * and parameterized SQL `WHERE owner_id = ?` level.
 */
export class PersonalDatabaseService {
  constructor(env = {}, actorUserId = null) {
    this.env = env;
    this.db = env?.PERSONAL_DB || null;
    this.actorUserId = actorUserId ? String(actorUserId).trim() : null;
    this.expectedOwnerId = getOwnerId(env);
  }

  isAvailable() {
    return Boolean(this.db && typeof this.db.prepare === "function");
  }

  requireOwner() {
    if (!this.actorUserId || !isOwner(this.actorUserId, this.env)) {
      throw new Error(
        "PERSONAL_DB_ACCESS_DENIED: Личная база cxrner_personal доступна исключительно владельцу."
      );
    }
    if (!this.isAvailable()) {
      throw new Error("PERSONAL_DB_NOT_BOUND: Привязка PERSONAL_DB (Cloudflare D1) не найдена в окружении Worker.");
    }
    return this.expectedOwnerId;
  }

  async ensureProfile(profileDefaults = {}) {
    const ownerId = this.requireOwner();
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO personal_profile (
          owner_id, username, display_name, bio, timezone, preferences_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        ownerId,
        String(profileDefaults.username || "kazumaiq"),
        String(profileDefaults.displayName || "Kazuma (@kazumaiq)"),
        String(profileDefaults.bio || "Founder & CEO of CXRNER MUSIC"),
        String(profileDefaults.timezone || "Asia/Bishkek"),
        JSON.stringify(profileDefaults.preferences || {}),
        ts,
        ts
      )
      .run();
    recordDbOperation("write");
    return ownerId;
  }

  // =========================================================================
  // 1. personal_profile
  // =========================================================================
  async getProfile() {
    const ownerId = await this.ensureProfile();
    const row = await this.db
      .prepare(`SELECT * FROM personal_profile WHERE owner_id = ? LIMIT 1`)
      .bind(ownerId)
      .first();
    recordDbOperation("read");
    if (!row) return null;
    return {
      ...row,
      preferences: safeJsonParse(row.preferences_json, {})
    };
  }

  async updateProfile(patch = {}) {
    const ownerId = await this.ensureProfile();
    const current = await this.getProfile();
    const ts = nowIso();
    const nextPrefs =
      patch.preferences !== undefined
        ? JSON.stringify(patch.preferences)
        : current?.preferences_json || "{}";

    await this.db
      .prepare(
        `UPDATE personal_profile
         SET username = ?, display_name = ?, bio = ?, timezone = ?, preferences_json = ?, updated_at = ?
         WHERE owner_id = ?`
      )
      .bind(
        patch.username !== undefined ? String(patch.username) : current.username,
        patch.displayName !== undefined ? String(patch.displayName) : current.display_name,
        patch.bio !== undefined ? truncate(patch.bio, 500) : current.bio,
        patch.timezone !== undefined ? String(patch.timezone) : current.timezone,
        nextPrefs,
        ts,
        ownerId
      )
      .run();
    recordDbOperation("write");
    return this.getProfile();
  }

  // =========================================================================
  // 2. personal_projects
  // =========================================================================
  async createProject({ title, description = "", status = "active", priority = "normal", targetDate = "", tags = [] }) {
    const ownerId = await this.ensureProfile();
    const id = generateShortId("prj");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO personal_projects (
          id, owner_id, title, description, status, priority, target_date, tags_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        truncate(title, 180),
        truncate(description, 1000),
        status,
        priority,
        String(targetDate || ""),
        JSON.stringify(Array.isArray(tags) ? tags : []),
        ts,
        ts
      )
      .run();
    recordDbOperation("write");
    await this.logActivity("create", "project", id, `Создан проект: ${truncate(title, 80)}`);
    return this.getProject(id);
  }

  async getProject(id) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT * FROM personal_projects WHERE id = ? AND owner_id = ? LIMIT 1`)
      .bind(String(id), ownerId)
      .first();
    recordDbOperation("read");
    return row ? { ...row, tags: safeJsonParse(row.tags_json, []) } : null;
  }

  async listProjects({ status = null, limit = 30 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const res = status
      ? await this.db
          .prepare(
            `SELECT * FROM personal_projects WHERE owner_id = ? AND status = ? ORDER BY updated_at DESC LIMIT ?`
          )
          .bind(ownerId, String(status), safeLimit)
          .all()
      : await this.db
          .prepare(`SELECT * FROM personal_projects WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?`)
          .bind(ownerId, safeLimit)
          .all();
    recordDbOperation("read");
    return (res?.results || []).map((r) => ({ ...r, tags: safeJsonParse(r.tags_json, []) }));
  }

  async updateProject(id, patch = {}) {
    const ownerId = this.requireOwner();
    const existing = await this.getProject(id);
    if (!existing) return null;
    const ts = nowIso();
    await this.db
      .prepare(
        `UPDATE personal_projects
         SET title = ?, description = ?, status = ?, priority = ?, target_date = ?, tags_json = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        patch.title !== undefined ? truncate(patch.title, 180) : existing.title,
        patch.description !== undefined ? truncate(patch.description, 1000) : existing.description,
        patch.status !== undefined ? String(patch.status) : existing.status,
        patch.priority !== undefined ? String(patch.priority) : existing.priority,
        patch.targetDate !== undefined ? String(patch.targetDate) : existing.target_date,
        patch.tags !== undefined ? JSON.stringify(patch.tags) : existing.tags_json,
        ts,
        String(id),
        ownerId
      )
      .run();
    recordDbOperation("write");
    return this.getProject(id);
  }

  async deleteProject(id) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_projects WHERE id = ? AND owner_id = ?`)
      .bind(String(id), ownerId)
      .run();
    recordDbOperation("write");
    const deleted = (res?.meta?.changes ?? 0) > 0;
    if (deleted) await this.logActivity("delete", "project", String(id), "Удалён проект");
    return deleted;
  }

  // =========================================================================
  // 3. personal_tasks
  // =========================================================================
  async createTask({ title, details = "", projectId = null, status = "todo", priority = "normal", dueAt = "" }) {
    const ownerId = await this.ensureProfile();
    const id = generateShortId("tsk");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO personal_tasks (
          id, owner_id, project_id, title, details, status, priority, due_at, completed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        projectId || null,
        truncate(title, 200),
        truncate(details, 1000),
        status,
        priority,
        String(dueAt || ""),
        status === "done" ? ts : null,
        ts,
        ts
      )
      .run();
    recordDbOperation("write");
    await this.logActivity("create", "task", id, `Создана задача: ${truncate(title, 80)}`);
    return this.getTask(id);
  }

  async getTask(id) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT * FROM personal_tasks WHERE id = ? AND owner_id = ? LIMIT 1`)
      .bind(String(id), ownerId)
      .first();
    recordDbOperation("read");
    return row || null;
  }

  async listTasks({ status = null, projectId = null, limit = 40 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 40));
    let sql = `SELECT * FROM personal_tasks WHERE owner_id = ?`;
    const params = [ownerId];
    if (status) {
      sql += ` AND status = ?`;
      params.push(String(status));
    }
    if (projectId) {
      sql += ` AND project_id = ?`;
      params.push(String(projectId));
    }
    sql += ` ORDER BY CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC, created_at DESC LIMIT ?`;
    params.push(safeLimit);

    const res = await this.db.prepare(sql).bind(...params).all();
    recordDbOperation("read");
    return res?.results || [];
  }

  async updateTask(id, patch = {}) {
    const ownerId = this.requireOwner();
    const existing = await this.getTask(id);
    if (!existing) return null;
    const ts = nowIso();
    const nextStatus = patch.status !== undefined ? String(patch.status) : existing.status;
    const completedAt = nextStatus === "done" ? existing.completed_at || ts : null;

    await this.db
      .prepare(
        `UPDATE personal_tasks
         SET project_id = ?, title = ?, details = ?, status = ?, priority = ?, due_at = ?, completed_at = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        patch.projectId !== undefined ? patch.projectId : existing.project_id,
        patch.title !== undefined ? truncate(patch.title, 200) : existing.title,
        patch.details !== undefined ? truncate(patch.details, 1000) : existing.details,
        nextStatus,
        patch.priority !== undefined ? String(patch.priority) : existing.priority,
        patch.dueAt !== undefined ? String(patch.dueAt) : existing.due_at,
        completedAt,
        ts,
        String(id),
        ownerId
      )
      .run();
    recordDbOperation("write");
    return this.getTask(id);
  }

  async toggleTask(id) {
    const existing = await this.getTask(id);
    if (!existing) return null;
    const nextStatus = existing.status === "done" ? "todo" : "done";
    const updated = await this.updateTask(id, { status: nextStatus });
    await this.logActivity("toggle", "task", String(id), `Статус задачи -> ${nextStatus}`);
    return updated;
  }

  async deleteTask(id) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_tasks WHERE id = ? AND owner_id = ?`)
      .bind(String(id), ownerId)
      .run();
    recordDbOperation("write");
    const deleted = (res?.meta?.changes ?? 0) > 0;
    if (deleted) await this.logActivity("delete", "task", String(id), "Удалена задача");
    return deleted;
  }

  // =========================================================================
  // 4. personal_notes
  // =========================================================================
  async createNote({ title, content = "", projectId = null, tags = [], isPinned = false }) {
    const ownerId = await this.ensureProfile();
    const id = generateShortId("not");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO personal_notes (
          id, owner_id, project_id, title, content, tags_json, is_pinned, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        projectId || null,
        truncate(title, 180),
        truncate(content, 4000),
        JSON.stringify(Array.isArray(tags) ? tags : []),
        isPinned ? 1 : 0,
        ts,
        ts
      )
      .run();
    recordDbOperation("write");
    await this.logActivity("create", "note", id, `Создана заметка: ${truncate(title, 80)}`);
    return this.getNote(id);
  }

  async getNote(id) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT * FROM personal_notes WHERE id = ? AND owner_id = ? LIMIT 1`)
      .bind(String(id), ownerId)
      .first();
    recordDbOperation("read");
    return row ? { ...row, tags: safeJsonParse(row.tags_json, []), isPinned: Boolean(row.is_pinned) } : null;
  }

  async listNotes({ limit = 30 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const res = await this.db
      .prepare(
        `SELECT * FROM personal_notes WHERE owner_id = ? ORDER BY is_pinned DESC, updated_at DESC LIMIT ?`
      )
      .bind(ownerId, safeLimit)
      .all();
    recordDbOperation("read");
    return (res?.results || []).map((r) => ({
      ...r,
      tags: safeJsonParse(r.tags_json, []),
      isPinned: Boolean(r.is_pinned)
    }));
  }

  async updateNote(id, patch = {}) {
    const ownerId = this.requireOwner();
    const existing = await this.getNote(id);
    if (!existing) return null;
    const ts = nowIso();
    await this.db
      .prepare(
        `UPDATE personal_notes
         SET project_id = ?, title = ?, content = ?, tags_json = ?, is_pinned = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        patch.projectId !== undefined ? patch.projectId : existing.project_id,
        patch.title !== undefined ? truncate(patch.title, 180) : existing.title,
        patch.content !== undefined ? truncate(patch.content, 4000) : existing.content,
        patch.tags !== undefined ? JSON.stringify(patch.tags) : existing.tags_json,
        patch.isPinned !== undefined ? (patch.isPinned ? 1 : 0) : existing.is_pinned,
        ts,
        String(id),
        ownerId
      )
      .run();
    recordDbOperation("write");
    return this.getNote(id);
  }

  async deleteNote(id) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_notes WHERE id = ? AND owner_id = ?`)
      .bind(String(id), ownerId)
      .run();
    recordDbOperation("write");
    const deleted = (res?.meta?.changes ?? 0) > 0;
    if (deleted) await this.logActivity("delete", "note", String(id), "Удалена заметка");
    return deleted;
  }

  // =========================================================================
  // 5. personal_ideas
  // =========================================================================
  async createIdea({ title, summary = "", projectId = null, category = "general", status = "new", impactScore = 3 }) {
    const ownerId = await this.ensureProfile();
    const id = generateShortId("ida");
    const ts = nowIso();
    const score = Math.max(1, Math.min(5, Number(impactScore) || 3));
    await this.db
      .prepare(
        `INSERT INTO personal_ideas (
          id, owner_id, project_id, title, summary, category, status, impact_score, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        projectId || null,
        truncate(title, 180),
        truncate(summary, 2000),
        String(category || "general"),
        status,
        score,
        ts,
        ts
      )
      .run();
    recordDbOperation("write");
    await this.logActivity("create", "idea", id, `Добавлена идея: ${truncate(title, 80)}`);
    return this.getIdea(id);
  }

  async getIdea(id) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT * FROM personal_ideas WHERE id = ? AND owner_id = ? LIMIT 1`)
      .bind(String(id), ownerId)
      .first();
    recordDbOperation("read");
    return row || null;
  }

  async listIdeas({ limit = 30 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const res = await this.db
      .prepare(`SELECT * FROM personal_ideas WHERE owner_id = ? ORDER BY impact_score DESC, created_at DESC LIMIT ?`)
      .bind(ownerId, safeLimit)
      .all();
    recordDbOperation("read");
    return res?.results || [];
  }

  async updateIdea(id, patch = {}) {
    const ownerId = this.requireOwner();
    const existing = await this.getIdea(id);
    if (!existing) return null;
    const ts = nowIso();
    await this.db
      .prepare(
        `UPDATE personal_ideas
         SET title = ?, summary = ?, status = ?, impact_score = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        patch.title !== undefined ? truncate(patch.title, 180) : existing.title,
        patch.summary !== undefined ? truncate(patch.summary, 2000) : existing.summary,
        patch.status !== undefined ? String(patch.status) : existing.status,
        patch.impactScore !== undefined ? Math.max(1, Math.min(5, Number(patch.impactScore) || 3)) : existing.impact_score,
        ts,
        String(id),
        ownerId
      )
      .run();
    recordDbOperation("write");
    return this.getIdea(id);
  }

  async deleteIdea(id) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_ideas WHERE id = ? AND owner_id = ?`)
      .bind(String(id), ownerId)
      .run();
    recordDbOperation("write");
    const deleted = (res?.meta?.changes ?? 0) > 0;
    if (deleted) await this.logActivity("delete", "idea", String(id), "Удалена идея");
    return deleted;
  }

  // =========================================================================
  // 6. personal_plans
  // =========================================================================
  async createPlan({ title, content = "", horizon = "weekly", goals = [], projectId = null, status = "active", periodStart = "", periodEnd = "" }) {
    const ownerId = await this.ensureProfile();
    const id = generateShortId("pln");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO personal_plans (
          id, owner_id, project_id, title, horizon, goals_json, content, status, period_start, period_end, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        projectId || null,
        truncate(title, 180),
        horizon,
        JSON.stringify(Array.isArray(goals) ? goals : []),
        truncate(content, 4000),
        status,
        String(periodStart || ""),
        String(periodEnd || ""),
        ts,
        ts
      )
      .run();
    recordDbOperation("write");
    await this.logActivity("create", "plan", id, `Создан план: ${truncate(title, 80)}`);
    return this.getPlan(id);
  }

  async getPlan(id) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT * FROM personal_plans WHERE id = ? AND owner_id = ? LIMIT 1`)
      .bind(String(id), ownerId)
      .first();
    recordDbOperation("read");
    return row ? { ...row, goals: safeJsonParse(row.goals_json, []) } : null;
  }

  async listPlans({ limit = 30 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const res = await this.db
      .prepare(`SELECT * FROM personal_plans WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?`)
      .bind(ownerId, safeLimit)
      .all();
    recordDbOperation("read");
    return (res?.results || []).map((r) => ({ ...r, goals: safeJsonParse(r.goals_json, []) }));
  }

  async updatePlan(id, patch = {}) {
    const ownerId = this.requireOwner();
    const existing = await this.getPlan(id);
    if (!existing) return null;
    const ts = nowIso();
    await this.db
      .prepare(
        `UPDATE personal_plans
         SET title = ?, content = ?, status = ?, horizon = ?, goals_json = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        patch.title !== undefined ? truncate(patch.title, 180) : existing.title,
        patch.content !== undefined ? truncate(patch.content, 4000) : existing.content,
        patch.status !== undefined ? String(patch.status) : existing.status,
        patch.horizon !== undefined ? String(patch.horizon) : existing.horizon,
        patch.goals !== undefined ? JSON.stringify(patch.goals) : existing.goals_json,
        ts,
        String(id),
        ownerId
      )
      .run();
    recordDbOperation("write");
    return this.getPlan(id);
  }

  async deletePlan(id) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_plans WHERE id = ? AND owner_id = ?`)
      .bind(String(id), ownerId)
      .run();
    recordDbOperation("write");
    const deleted = (res?.meta?.changes ?? 0) > 0;
    if (deleted) await this.logActivity("delete", "plan", String(id), "Удалён план");
    return deleted;
  }

  // =========================================================================
  // 7. personal_reminders
  // =========================================================================
  async createReminder({ title, note = "", remindAt = "", projectId = null, taskId = null, repeatRule = "" }) {
    const ownerId = await this.ensureProfile();
    const id = generateShortId("rem");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO personal_reminders (
          id, owner_id, project_id, task_id, title, note, remind_at, status, repeat_rule, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        projectId || null,
        taskId || null,
        truncate(title, 180),
        truncate(note, 1000),
        String(remindAt || ""),
        String(repeatRule || ""),
        ts,
        ts
      )
      .run();
    recordDbOperation("write");
    await this.logActivity("create", "reminder", id, `Напоминание: ${truncate(title, 80)}`);
    return this.getReminder(id);
  }

  async getReminder(id) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT * FROM personal_reminders WHERE id = ? AND owner_id = ? LIMIT 1`)
      .bind(String(id), ownerId)
      .first();
    recordDbOperation("read");
    return row || null;
  }

  async listReminders({ limit = 30 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const res = await this.db
      .prepare(
        `SELECT * FROM personal_reminders WHERE owner_id = ? ORDER BY CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC, created_at DESC LIMIT ?`
      )
      .bind(ownerId, safeLimit)
      .all();
    recordDbOperation("read");
    return res?.results || [];
  }

  async updateReminder(id, patch = {}) {
    const ownerId = this.requireOwner();
    const existing = await this.getReminder(id);
    if (!existing) return null;
    const ts = nowIso();
    await this.db
      .prepare(
        `UPDATE personal_reminders
         SET title = ?, note = ?, remind_at = ?, status = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        patch.title !== undefined ? truncate(patch.title, 180) : existing.title,
        patch.note !== undefined ? truncate(patch.note, 1000) : existing.note,
        patch.remindAt !== undefined ? String(patch.remindAt) : existing.remind_at,
        patch.status !== undefined ? String(patch.status) : existing.status,
        ts,
        String(id),
        ownerId
      )
      .run();
    recordDbOperation("write");
    return this.getReminder(id);
  }

  async deleteReminder(id) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_reminders WHERE id = ? AND owner_id = ?`)
      .bind(String(id), ownerId)
      .run();
    recordDbOperation("write");
    const deleted = (res?.meta?.changes ?? 0) > 0;
    if (deleted) await this.logActivity("delete", "reminder", String(id), "Удалено напоминание");
    return deleted;
  }

  // =========================================================================
  // 8. personal_chat_history
  // =========================================================================
  async appendChatMessage({ role, content, sessionKey = "default", modelUsed = "" }) {
    const ownerId = await this.ensureProfile();
    const cleanRole = role === "model" || role === "system" ? role : "user";
    const cleanText = truncate(content, 4000);
    if (!cleanText) return null;

    const ts = nowIso();
    const res = await this.db
      .prepare(
        `INSERT INTO personal_chat_history (owner_id, session_key, role, content, model_used, tokens_estimate, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(ownerId, String(sessionKey), cleanRole, cleanText, String(modelUsed || ""), Math.ceil(cleanText.length / 4), ts)
      .run();

    // Keep table bounded to latest 100 turns per session
    await this.db
      .prepare(
        `DELETE FROM personal_chat_history
         WHERE owner_id = ? AND session_key = ? AND id NOT IN (
           SELECT id FROM personal_chat_history WHERE owner_id = ? AND session_key = ? ORDER BY id DESC LIMIT 100
         )`
      )
      .bind(ownerId, String(sessionKey), ownerId, String(sessionKey))
      .run();

    recordDbOperation("write");
    return { id: res?.meta?.last_row_id || null, role: cleanRole, content: cleanText, created_at: ts };
  }

  async listChatHistory({ sessionKey = "default", limit = 12 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 12));
    const res = await this.db
      .prepare(
        `SELECT id, role, content, model_used, created_at
         FROM personal_chat_history
         WHERE owner_id = ? AND session_key = ?
         ORDER BY id DESC LIMIT ?`
      )
      .bind(ownerId, String(sessionKey), safeLimit)
      .all();
    recordDbOperation("read");
    return (res?.results || []).reverse();
  }

  async clearChatHistory(sessionKey = "default") {
    const ownerId = this.requireOwner();
    await this.db
      .prepare(`DELETE FROM personal_chat_history WHERE owner_id = ? AND session_key = ?`)
      .bind(ownerId, String(sessionKey))
      .run();
    recordDbOperation("write");
    await this.logActivity("clear", "chat_history", String(sessionKey), "Очищена история диалога");
    return true;
  }

  // =========================================================================
  // 9. personal_ai_memory (including personal workflows!)
  // =========================================================================
  async upsertAiMemory({ memoryKey, content, category = "context", importance = 3 }) {
    const ownerId = await this.ensureProfile();
    const key = truncate(String(memoryKey || generateShortId("mem")).trim(), 120);
    const score = Math.max(1, Math.min(5, Number(importance) || 3));
    const ts = nowIso();

    const existing = await this.db
      .prepare(`SELECT id FROM personal_ai_memory WHERE owner_id = ? AND memory_key = ? LIMIT 1`)
      .bind(ownerId, key)
      .first();

    const id = existing?.id || generateShortId("mem");
    await this.db
      .prepare(
        `INSERT INTO personal_ai_memory (id, owner_id, memory_key, category, content, importance, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id, memory_key) DO UPDATE SET
           category = excluded.category,
           content = excluded.content,
           importance = excluded.importance,
           updated_at = excluded.updated_at`
      )
      .bind(id, ownerId, key, category, truncate(content, 2000), score, ts, ts)
      .run();

    recordDbOperation("write");
    return this.getAiMemoryById(id);
  }

  async getAiMemoryById(id) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT * FROM personal_ai_memory WHERE id = ? AND owner_id = ? LIMIT 1`)
      .bind(String(id), ownerId)
      .first();
    recordDbOperation("read");
    return row || null;
  }

  async listAiMemories({ category = null, limit = 30 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const res = category
      ? await this.db
          .prepare(
            `SELECT * FROM personal_ai_memory WHERE owner_id = ? AND category = ? ORDER BY importance DESC, updated_at DESC LIMIT ?`
          )
          .bind(ownerId, String(category), safeLimit)
          .all()
      : await this.db
          .prepare(
            `SELECT * FROM personal_ai_memory WHERE owner_id = ? ORDER BY importance DESC, updated_at DESC LIMIT ?`
          )
          .bind(ownerId, safeLimit)
          .all();
    recordDbOperation("read");
    return res?.results || [];
  }

  async deleteAiMemory(id) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_ai_memory WHERE id = ? AND owner_id = ?`)
      .bind(String(id), ownerId)
      .run();
    recordDbOperation("write");
    return (res?.meta?.changes ?? 0) > 0;
  }

  // =========================================================================
  // 10. personal_settings
  // =========================================================================
  async setSetting(key, value) {
    const ownerId = await this.ensureProfile();
    const ts = nowIso();
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    await this.db
      .prepare(
        `INSERT INTO personal_settings (owner_id, setting_key, setting_value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(owner_id, setting_key) DO UPDATE SET
           setting_value = excluded.setting_value,
           updated_at = excluded.updated_at`
      )
      .bind(ownerId, String(key), serialized, ts)
      .run();
    recordDbOperation("write");
    return { key: String(key), value: serialized, updated_at: ts };
  }

  async getSetting(key) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(`SELECT setting_value FROM personal_settings WHERE owner_id = ? AND setting_key = ? LIMIT 1`)
      .bind(ownerId, String(key))
      .first();
    recordDbOperation("read");
    return row ? row.setting_value : null;
  }

  async getAllSettings() {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`SELECT setting_key, setting_value, updated_at FROM personal_settings WHERE owner_id = ?`)
      .bind(ownerId)
      .all();
    recordDbOperation("read");
    const out = {};
    for (const r of res?.results || []) {
      out[r.setting_key] = r.setting_value;
    }
    return out;
  }

  async deleteSetting(key) {
    const ownerId = this.requireOwner();
    const res = await this.db
      .prepare(`DELETE FROM personal_settings WHERE owner_id = ? AND setting_key = ?`)
      .bind(ownerId, String(key))
      .run();
    recordDbOperation("write");
    return (res?.meta?.changes ?? 0) > 0;
  }

  // =========================================================================
  // 11. personal_activity_log
  // =========================================================================
  async logActivity(actionType, entityType = "system", entityId = "", summary = "", metadata = {}) {
    const ownerId = await this.ensureProfile();
    await this.db
      .prepare(
        `INSERT INTO personal_activity_log (
          owner_id, action_type, entity_type, entity_id, summary, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        ownerId,
        String(actionType),
        String(entityType),
        String(entityId || ""),
        truncate(summary, 240),
        JSON.stringify(metadata || {}),
        nowIso()
      )
      .run();
    recordDbOperation("write");
  }

  async listActivityLog({ limit = 15 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 15));
    const res = await this.db
      .prepare(`SELECT * FROM personal_activity_log WHERE owner_id = ? ORDER BY id DESC LIMIT ?`)
      .bind(ownerId, safeLimit)
      .all();
    recordDbOperation("read");
    return (res?.results || []).map((r) => ({
      ...r,
      metadata: safeJsonParse(r.metadata_json, {})
    }));
  }

  // =========================================================================
  // 12. personal_channels (Centralized Publishing Channel Registry)
  // =========================================================================
  async ensureDefaultChannels(defaultMainChatId = "@cxrnermusic", defaultTestChatId = "") {
    const ownerId = await this.ensureProfile();
    const ts = nowIso();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT OR IGNORE INTO personal_channels (
            owner_id, id, title, chat_id, channel_type, connection_status, last_error, enabled, is_default, added_at, updated_at
          ) VALUES (?, 'main', 'CXRNER MUSIC', ?, 'main', ?, '', 1, 1, ?, ?)`
        )
        .bind(
          ownerId,
          String(defaultMainChatId || "@cxrnermusic"),
          defaultMainChatId ? "connected" : "unconfigured",
          ts,
          ts
        ),
      this.db
        .prepare(
          `INSERT OR IGNORE INTO personal_channels (
            owner_id, id, title, chat_id, channel_type, connection_status, last_error, enabled, is_default, added_at, updated_at
          ) VALUES (?, 'test', 'CXRNER TEST', ?, 'test', ?, '', 1, 0, ?, ?)`
        )
        .bind(
          ownerId,
          String(defaultTestChatId || ""),
          defaultTestChatId ? "connected" : "unconfigured",
          ts,
          ts
        )
    ]);
    recordDbOperation("write");
    return ownerId;
  }

  _normalizeChannelRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      chatId: row.chat_id || "",
      type: row.channel_type || "test",
      connectionStatus: row.connection_status || "unconfigured",
      lastError: row.last_error || "",
      enabled: Boolean(row.enabled),
      isDefault: Boolean(row.is_default),
      addedAt: row.added_at,
      updatedAt: row.updated_at
    };
  }

  async listChannels() {
    const ownerId = await this.ensureDefaultChannels(
      this.env?.TELEGRAM_CHANNEL_ID || "@cxrnermusic",
      this.env?.TELEGRAM_TEST_CHANNEL_ID || ""
    );
    const res = await this.db
      .prepare(
        `SELECT * FROM personal_channels
         WHERE owner_id = ?
         ORDER BY CASE id WHEN 'main' THEN 0 WHEN 'test' THEN 1 ELSE 2 END ASC, added_at ASC`
      )
      .bind(ownerId)
      .all();
    recordDbOperation("read");
    return (res?.results || []).map((r) => this._normalizeChannelRow(r));
  }

  async getChannel(id) {
    const ownerId = await this.ensureDefaultChannels(
      this.env?.TELEGRAM_CHANNEL_ID || "@cxrnermusic",
      this.env?.TELEGRAM_TEST_CHANNEL_ID || ""
    );
    const row = await this.db
      .prepare(`SELECT * FROM personal_channels WHERE owner_id = ? AND id = ? LIMIT 1`)
      .bind(ownerId, String(id))
      .first();
    recordDbOperation("read");
    return this._normalizeChannelRow(row);
  }

  async upsertChannel({
    id,
    title,
    chatId = "",
    type = "test",
    connectionStatus = null,
    lastError = "",
    enabled = true,
    isDefault = false,
    addedAt = null
  }) {
    const ownerId = await this.ensureProfile();
    const safeId = String(id || generateShortId("ch")).trim();
    const cleanChatId = String(chatId || "").trim();
    const safeType = type === "main" ? "main" : "test";
    const safeStatus =
      connectionStatus || (cleanChatId ? "connected" : "unconfigured");
    const ts = nowIso();

    await this.db
      .prepare(
        `INSERT INTO personal_channels (
          owner_id, id, title, chat_id, channel_type, connection_status, last_error, enabled, is_default, added_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, id) DO UPDATE SET
          title = excluded.title,
          chat_id = excluded.chat_id,
          channel_type = excluded.channel_type,
          connection_status = excluded.connection_status,
          last_error = excluded.last_error,
          enabled = excluded.enabled,
          is_default = excluded.is_default,
          updated_at = excluded.updated_at`
      )
      .bind(
        ownerId,
        safeId,
        truncate(title || safeId, 80),
        cleanChatId,
        safeType,
        safeStatus,
        truncate(lastError || "", 300),
        enabled ? 1 : 0,
        isDefault ? 1 : 0,
        addedAt || ts,
        ts
      )
      .run();
    recordDbOperation("write");
    return this.getChannel(safeId);
  }

  async setDefaultChannel(id) {
    const ownerId = this.requireOwner();
    const ts = nowIso();
    await this.db.batch([
      this.db
        .prepare(`UPDATE personal_channels SET is_default = 0, updated_at = ? WHERE owner_id = ?`)
        .bind(ts, ownerId),
      this.db
        .prepare(`UPDATE personal_channels SET is_default = 1, updated_at = ? WHERE owner_id = ? AND id = ?`)
        .bind(ts, ownerId, String(id))
    ]);
    recordDbOperation("write");
    return this.getChannel(id);
  }

  async deleteChannel(id) {
    const ownerId = this.requireOwner();
    const key = String(id);
    if (key === "main" || key === "test") {
      throw new Error("Базовые слоты каналов main и test нельзя удалить (можно выключить или сменить chat_id).");
    }
    const res = await this.db
      .prepare(`DELETE FROM personal_channels WHERE owner_id = ? AND id = ?`)
      .bind(ownerId, key)
      .run();
    recordDbOperation("write");
    return (res?.meta?.changes ?? 0) > 0;
  }

  // =========================================================================
  // 13. personal_publish_history (Audit & Duplicate-Send Protection)
  // =========================================================================
  async hasPublishedDraftToChannel(draftId, channelKey) {
    const ownerId = this.requireOwner();
    const row = await this.db
      .prepare(
        `SELECT id FROM personal_publish_history
         WHERE owner_id = ? AND draft_id = ? AND channel_key = ? LIMIT 1`
      )
      .bind(ownerId, String(draftId), String(channelKey))
      .first();
    recordDbOperation("read");
    return Boolean(row);
  }

  async recordPublishHistory({
    draftId,
    channelKey,
    channelTitle = "",
    chatId,
    channelType = "main",
    formatKey = "release",
    postUrl = "",
    messageId = "",
    hasMedia = false,
    textExcerpt = ""
  }) {
    const ownerId = await this.ensureProfile();
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO personal_publish_history (
          owner_id, draft_id, channel_key, channel_title, chat_id, channel_type, format_key, post_url, message_id, has_media, text_excerpt, published_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        ownerId,
        String(draftId),
        String(channelKey),
        truncate(channelTitle, 80),
        String(chatId),
        channelType === "test" ? "test" : "main",
        String(formatKey || "release"),
        String(postUrl || ""),
        String(messageId || ""),
        hasMedia ? 1 : 0,
        truncate(textExcerpt, 400),
        ts
      )
      .run();
    recordDbOperation("write");
  }

  async listPublishHistory({ limit = 12 } = {}) {
    const ownerId = this.requireOwner();
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 12));
    const res = await this.db
      .prepare(
        `SELECT * FROM personal_publish_history WHERE owner_id = ? ORDER BY id DESC LIMIT ?`
      )
      .bind(ownerId, safeLimit)
      .all();
    recordDbOperation("read");
    return res?.results || [];
  }

  // =========================================================================
  // Diagnostics & Fast Batch Summary
  // =========================================================================
  async getWorkspaceOverview() {
    const ownerId = await this.ensureProfile();
    const statements = [
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_projects WHERE owner_id = ? AND status = 'active'`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_tasks WHERE owner_id = ? AND status != 'done'`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_tasks WHERE owner_id = ? AND status = 'done'`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_notes WHERE owner_id = ?`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_ideas WHERE owner_id = ?`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_plans WHERE owner_id = ? AND status = 'active'`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_reminders WHERE owner_id = ? AND status = 'pending'`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_ai_memory WHERE owner_id = ?`).bind(ownerId),
      this.db.prepare(`SELECT COUNT(*) AS c FROM personal_chat_history WHERE owner_id = ?`).bind(ownerId)
    ];

    const results = await this.db.batch(statements);
    recordDbOperation("read");

    const val = (idx) => Number(results?.[idx]?.results?.[0]?.c || 0);
    return {
      activeProjects: val(0),
      openTasks: val(1),
      doneTasks: val(2),
      notesCount: val(3),
      ideasCount: val(4),
      activePlans: val(5),
      pendingReminders: val(6),
      aiMemoriesCount: val(7),
      chatTurnsCount: val(8)
    };
  }

  async inspectHealth() {
    if (!this.isAvailable()) {
      return {
        bound: false,
        reachable: false,
        engine: "Cloudflare D1 (cxrner_personal)",
        error: "Привязка env.PERSONAL_DB отсутствует"
      };
    }

    const started = Date.now();
    try {
      const ownerId = this.requireOwner();
      const tablesRes = await this.db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'personal_%' ORDER BY name ASC`
        )
        .all();
      const existingTables = new Set((tablesRes?.results || []).map((r) => r.name));
      const missingTables = PERSONAL_D1_TABLES.filter((t) => !existingTables.has(t));

      const tableStats = [];
      for (const tbl of PERSONAL_D1_TABLES) {
        if (!existingTables.has(tbl)) {
          tableStats.push({ table: tbl, ok: false, count: null });
          continue;
        }
        const row = await this.db
          .prepare(`SELECT COUNT(*) AS c FROM ${tbl} WHERE owner_id = ?`)
          .bind(ownerId)
          .first();
        tableStats.push({ table: tbl, ok: true, count: Number(row?.c || 0) });
      }

      return {
        bound: true,
        reachable: true,
        schemaReady: missingTables.length === 0,
        missingTables,
        latencyMs: Date.now() - started,
        engine: "Cloudflare D1 (cxrner_personal)",
        tableStats
      };
    } catch (err) {
      return {
        bound: true,
        reachable: false,
        latencyMs: Date.now() - started,
        engine: "Cloudflare D1 (cxrner_personal)",
        error: err?.message || "D1 query error"
      };
    }
  }
}

export function createPersonalD1Service(env = {}, actorUserId = null) {
  return new PersonalDatabaseService(env, actorUserId);
}

export async function syncOwnerSettingsToD1(userId, env = {}, patch = {}) {
  if (!isOwner(userId, env) || !isD1Bound(env)) return false;
  try {
    const svc = createPersonalD1Service(env, userId);
    for (const [key, val] of Object.entries(patch)) {
      if (val !== undefined) {
        await svc.setSetting(key, String(val));
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function persistOwnerChatTurnToD1(userId, env = {}, { userText, modelText, modelUsed = "" }) {
  if (!isOwner(userId, env) || !isD1Bound(env)) return false;
  try {
    const svc = createPersonalD1Service(env, userId);
    if (userText) {
      await svc.appendChatMessage({ role: "user", content: userText, modelUsed });
    }
    if (modelText) {
      await svc.appendChatMessage({ role: "model", content: modelText, modelUsed });
    }
    return true;
  } catch {
    return false;
  }
}

export async function clearOwnerChatHistoryInD1(userId, env = {}) {
  if (!isOwner(userId, env) || !isD1Bound(env)) return false;
  try {
    const svc = createPersonalD1Service(env, userId);
    await svc.clearChatHistory("default");
    return true;
  } catch {
    return false;
  }
}

export async function hydrateOwnerStateFromD1(userId, env = {}) {
  if (!isOwner(userId, env) || !isD1Bound(env)) return false;
  const session = getSession(userId);
  if (session.d1Hydrated) return true;

  try {
    const svc = createPersonalD1Service(env, userId);
    const saved = await svc.getAllSettings();
    const patch = {};
    if (saved.aiProvider === "gemini" || saved.aiProvider === "openrouter") {
      patch.aiProvider = saved.aiProvider;
    }
    if (saved.activeModel) patch.activeModel = saved.activeModel;
    if (saved.channelId !== undefined) patch.channelId = saved.channelId;
    if (saved.customContextNote !== undefined) patch.customContextNote = saved.customContextNote;
    if (saved.guestMode === "info" || saved.guestMode === "strict") patch.guestMode = saved.guestMode;
    if (saved.temperature !== undefined && !Number.isNaN(Number(saved.temperature))) {
      patch.temperature = Number(saved.temperature);
    }
    if (saved.enableHistory !== undefined) patch.enableHistory = saved.enableHistory === "true";
    if (saved.enableDbContext !== undefined) patch.enableDbContext = saved.enableDbContext === "true";
    if (Object.keys(patch).length > 0) {
      updateSettings(patch);
    }

    if (session.chatHistory.length === 0) {
      const rows = await svc.listChatHistory({ sessionKey: "default", limit: 12 });
      for (const r of rows) {
        session.chatHistory.push({
          role: r.role === "model" ? "model" : "user",
          text: r.content,
          at: r.created_at
        });
      }
    }
    session.d1Hydrated = true;
    return true;
  } catch {
    return false;
  }
}
