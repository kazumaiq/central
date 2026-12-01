/**
 * NODERA Multi-Tenant D1 Repository Layer.
 *
 * - NoderaPlatformRepository: identity, workspace registration, membership, billing, platform KPIs, audit logs.
 * - WorkspaceScopedRepository: strictly bound to a single verified `workspace_id`;
 *   every SELECT / UPDATE / DELETE includes `WHERE workspace_id = ?`.
 */

import { generateShortId } from "../utils/format.js";
import { decryptWorkspaceSecret, encryptWorkspaceSecret } from "./crypto.js";

export const NODERA_PLATFORM_TABLES = [
  "users",
  "workspaces",
  "workspace_roles",
  "workspace_members",
  "subscriptions",
  "payments",
  "usage_records",
  "audit_logs",
  "system_settings",
  "ai_profiles",
  "ai_memories",
  "knowledge_sources",
  "integrations",
  "integration_secrets",
  "connected_channels",
  "content_drafts",
  "content_versions",
  "publications",
  "publication_history",
  "projects",
  "tasks",
  "notes",
  "automation_rules"
];

export function isNoderaDbBound(env = {}) {
  return Boolean(env?.NODERA_DB && typeof env.NODERA_DB.prepare === "function");
}

function nowIso() {
  return new Date().toISOString();
}

export class WorkspaceScopedRepository {
  constructor(db, workspaceId, env = {}) {
    if (!db || typeof db.prepare !== "function") throw new Error("NODERA_DB is not bound");
    if (!workspaceId) throw new Error("WorkspaceScopedRepository requires workspaceId");
    this.db = db;
    this.workspaceId = String(workspaceId);
    this.env = env;
  }

  /* ---- AI Profile & Persistent Memory ---- */
  async getAiProfile() {
    return this.db
      .prepare("SELECT * FROM ai_profiles WHERE workspace_id = ?")
      .bind(this.workspaceId)
      .first();
  }

  async upsertAiProfile(patch = {}) {
    const existing = await this.getAiProfile();
    const ts = nowIso();
    const merged = {
      provider: patch.provider ?? existing?.provider ?? "gemini",
      model: patch.model ?? existing?.model ?? "",
      fallback_model: patch.fallbackModel ?? existing?.fallback_model ?? "",
      temperature: patch.temperature ?? existing?.temperature ?? 0.65,
      industry: patch.industry ?? existing?.industry ?? "",
      project_description: patch.projectDescription ?? existing?.project_description ?? "",
      target_audience: patch.targetAudience ?? existing?.target_audience ?? "",
      communication_style: patch.communicationStyle ?? existing?.communication_style ?? "",
      brand_voice: patch.brandVoice ?? existing?.brand_voice ?? "",
      forbidden_expressions_json:
        patch.forbiddenExpressions !== undefined
          ? JSON.stringify(patch.forbiddenExpressions)
          : existing?.forbidden_expressions_json ?? "[]",
      formatting_profile_json:
        patch.formattingProfile !== undefined
          ? JSON.stringify(patch.formattingProfile)
          : existing?.formatting_profile_json ?? "{}",
      known_facts_json:
        patch.knownFacts !== undefined
          ? JSON.stringify(patch.knownFacts)
          : existing?.known_facts_json ?? "[]",
      relevant_links_json:
        patch.relevantLinks !== undefined
          ? JSON.stringify(patch.relevantLinks)
          : existing?.relevant_links_json ?? "[]",
      custom_instructions: patch.customInstructions ?? existing?.custom_instructions ?? ""
    };

    await this.db
      .prepare(
        `INSERT INTO ai_profiles (
           workspace_id, provider, model, fallback_model, temperature, industry,
           project_description, target_audience, communication_style, brand_voice,
           forbidden_expressions_json, formatting_profile_json, known_facts_json,
           relevant_links_json, custom_instructions, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id) DO UPDATE SET
           provider = excluded.provider,
           model = excluded.model,
           fallback_model = excluded.fallback_model,
           temperature = excluded.temperature,
           industry = excluded.industry,
           project_description = excluded.project_description,
           target_audience = excluded.target_audience,
           communication_style = excluded.communication_style,
           brand_voice = excluded.brand_voice,
           forbidden_expressions_json = excluded.forbidden_expressions_json,
           formatting_profile_json = excluded.formatting_profile_json,
           known_facts_json = excluded.known_facts_json,
           relevant_links_json = excluded.relevant_links_json,
           custom_instructions = excluded.custom_instructions,
           updated_at = excluded.updated_at`
      )
      .bind(
        this.workspaceId,
        merged.provider,
        merged.model,
        merged.fallback_model,
        merged.temperature,
        merged.industry,
        merged.project_description,
        merged.target_audience,
        merged.communication_style,
        merged.brand_voice,
        merged.forbidden_expressions_json,
        merged.formatting_profile_json,
        merged.known_facts_json,
        merged.relevant_links_json,
        merged.custom_instructions,
        ts
      )
      .run();
    return this.getAiProfile();
  }

  async addMemory({ category, title = "", content, createdBy = "" }) {
    const id = generateShortId("mem");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO ai_memories (id, workspace_id, category, title, content, version, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .bind(id, this.workspaceId, category, title, content, String(createdBy), ts, ts)
      .run();
    return this.getMemoryById(id);
  }

  async getMemoryById(id) {
    return this.db
      .prepare("SELECT * FROM ai_memories WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .first();
  }

  async listMemories({ category = null, search = "" } = {}) {
    if (category) {
      const res = await this.db
        .prepare("SELECT * FROM ai_memories WHERE workspace_id = ? AND category = ? ORDER BY updated_at DESC")
        .bind(this.workspaceId, category)
        .all();
      return res.results || [];
    }
    if (search) {
      const like = `%${search.trim()}%`;
      const res = await this.db
        .prepare(
          "SELECT * FROM ai_memories WHERE workspace_id = ? AND (title LIKE ? OR content LIKE ?) ORDER BY updated_at DESC"
        )
        .bind(this.workspaceId, like, like)
        .all();
      return res.results || [];
    }
    const res = await this.db
      .prepare("SELECT * FROM ai_memories WHERE workspace_id = ? ORDER BY updated_at DESC")
      .bind(this.workspaceId)
      .all();
    return res.results || [];
  }

  async deleteMemory(id) {
    const res = await this.db
      .prepare("DELETE FROM ai_memories WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .run();
    return (res?.meta?.changes || 0) > 0;
  }

  /* ---- Integrations & Encrypted Secrets ---- */
  async createIntegration({ provider, label, config = {}, status = "unconfigured" }) {
    const id = generateShortId("int");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO integrations (id, workspace_id, provider, label, config_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, this.workspaceId, provider, label, JSON.stringify(config), status, ts, ts)
      .run();
    return this.getIntegrationById(id);
  }

  async getIntegrationById(id) {
    return this.db
      .prepare("SELECT * FROM integrations WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .first();
  }

  async hasIntegrationProvider(provider) {
    const row = await this.db
      .prepare("SELECT id FROM integrations WHERE workspace_id = ? AND provider = ? AND status = 'connected' LIMIT 1")
      .bind(this.workspaceId, provider)
      .first();
    return Boolean(row?.id);
  }

  async saveEncryptedSecret({ integrationId, secretName, plaintext, keyVersion = 1 }) {
    const integ = await this.getIntegrationById(integrationId);
    if (!integ) throw new Error("INTEGRATION_NOT_FOUND_IN_WORKSPACE");

    const encrypted = await encryptWorkspaceSecret(this.env, {
      workspaceId: this.workspaceId,
      integrationId,
      secretName,
      plaintext,
      keyVersion
    });
    const id = generateShortId("sec");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO integration_secrets (id, workspace_id, integration_id, secret_name, ciphertext_b64, iv_b64, key_version, rotated_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT(integration_id, secret_name) DO UPDATE SET
           ciphertext_b64 = excluded.ciphertext_b64,
           iv_b64 = excluded.iv_b64,
           key_version = excluded.key_version,
           rotated_at = excluded.rotated_at,
           revoked_at = NULL`
      )
      .bind(id, this.workspaceId, integrationId, secretName, encrypted.ciphertextB64, encrypted.ivB64, keyVersion, ts, ts)
      .run();
    return { integrationId, secretName, keyVersion, rotatedAt: ts };
  }

  async readDecryptedSecret({ integrationId, secretName }) {
    const row = await this.db
      .prepare(
        `SELECT * FROM integration_secrets
         WHERE workspace_id = ? AND integration_id = ? AND secret_name = ? AND revoked_at IS NULL`
      )
      .bind(this.workspaceId, integrationId, secretName)
      .first();
    if (!row) return null;
    return decryptWorkspaceSecret(this.env, {
      workspaceId: this.workspaceId,
      integrationId,
      secretName,
      ciphertextB64: row.ciphertext_b64,
      ivB64: row.iv_b64
    });
  }

  async revokeSecret({ integrationId, secretName }) {
    const res = await this.db
      .prepare(
        `UPDATE integration_secrets SET revoked_at = ?
         WHERE workspace_id = ? AND integration_id = ? AND secret_name = ?`
      )
      .bind(nowIso(), this.workspaceId, integrationId, secretName)
      .run();
    return (res?.meta?.changes || 0) > 0;
  }

  /* ---- Connected Channels ---- */
  async upsertChannel({ channelKey, title, chatId = "", channelType = "production", connectionStatus = "unconfigured", enabled = true, isDefault = false }) {
    const id = generateShortId("ch");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO connected_channels (id, workspace_id, channel_key, title, chat_id, channel_type, connection_status, enabled, is_default, added_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, channel_key) DO UPDATE SET
           title = excluded.title,
           chat_id = excluded.chat_id,
           channel_type = excluded.channel_type,
           connection_status = excluded.connection_status,
           enabled = excluded.enabled,
           is_default = excluded.is_default,
           updated_at = excluded.updated_at`
      )
      .bind(id, this.workspaceId, channelKey, title, chatId, channelType, connectionStatus, enabled ? 1 : 0, isDefault ? 1 : 0, ts, ts)
      .run();
    return this.db
      .prepare("SELECT * FROM connected_channels WHERE workspace_id = ? AND channel_key = ?")
      .bind(this.workspaceId, channelKey)
      .first();
  }

  async listChannels() {
    const res = await this.db
      .prepare("SELECT * FROM connected_channels WHERE workspace_id = ? ORDER BY is_default DESC, added_at ASC")
      .bind(this.workspaceId)
      .all();
    return res.results || [];
  }

  async getChannelById(id) {
    return this.db
      .prepare("SELECT * FROM connected_channels WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .first();
  }

  async getChannelByKey(channelKey) {
    return this.db
      .prepare("SELECT * FROM connected_channels WHERE channel_key = ? AND workspace_id = ?")
      .bind(channelKey, this.workspaceId)
      .first();
  }

  async deleteChannel(id) {
    const res = await this.db
      .prepare("DELETE FROM connected_channels WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .run();
    return (res?.meta?.changes || 0) > 0;
  }

  /* ---- Content Drafts & Versions ---- */
  async createDraft({ authorUserId = "", formatKey = "release", source = "manual", brief = "", primaryUrl = "", currentText }) {
    const id = generateShortId("dr");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO content_drafts (id, workspace_id, author_user_id, format_key, source, brief, primary_url, original_text, current_text, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?)`
      )
      .bind(id, this.workspaceId, String(authorUserId), formatKey, source, brief, primaryUrl, currentText, currentText, ts, ts)
      .run();
    return this.getDraftById(id);
  }

  async getDraftById(id) {
    return this.db
      .prepare("SELECT * FROM content_drafts WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .first();
  }

  async listDrafts(limit = 20) {
    const res = await this.db
      .prepare("SELECT * FROM content_drafts WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT ?")
      .bind(this.workspaceId, limit)
      .all();
    return res.results || [];
  }

  async updateDraft(id, patch = {}) {
    const cur = await this.getDraftById(id);
    if (!cur) return null;
    const ts = nowIso();
    await this.db
      .prepare(
        `UPDATE content_drafts
         SET current_text = ?, status = ?, target_channel_id = ?, channel_locked = ?,
             cover_url = ?, photo_file_id = ?, pending_patch_json = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`
      )
      .bind(
        patch.currentText ?? cur.current_text,
        patch.status ?? cur.status,
        patch.targetChannelId !== undefined ? patch.targetChannelId : cur.target_channel_id,
        patch.channelLocked !== undefined ? (patch.channelLocked ? 1 : 0) : cur.channel_locked,
        patch.coverUrl !== undefined ? patch.coverUrl : cur.cover_url,
        patch.photoFileId !== undefined ? patch.photoFileId : cur.photo_file_id,
        patch.pendingPatchJson !== undefined ? patch.pendingPatchJson : cur.pending_patch_json,
        ts,
        id,
        this.workspaceId
      )
      .run();
    return this.getDraftById(id);
  }

  async addDraftVersion({ draftId, text, editMode = "", instruction = "", createdBy = "" }) {
    const draft = await this.getDraftById(draftId);
    if (!draft) throw new Error("DRAFT_NOT_FOUND_IN_WORKSPACE");
    const last = await this.db
      .prepare("SELECT COALESCE(MAX(version_num), 0) AS m FROM content_versions WHERE workspace_id = ? AND draft_id = ?")
      .bind(this.workspaceId, draftId)
      .first();
    const versionNum = Number(last?.m || 0) + 1;
    const id = generateShortId("ver");
    await this.db
      .prepare(
        `INSERT INTO content_versions (id, workspace_id, draft_id, version_num, text, edit_mode, instruction, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, this.workspaceId, draftId, versionNum, text, editMode, instruction, String(createdBy), nowIso())
      .run();
    return this.db
      .prepare("SELECT * FROM content_versions WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .first();
  }

  async listDraftVersions(draftId) {
    const res = await this.db
      .prepare("SELECT * FROM content_versions WHERE workspace_id = ? AND draft_id = ? ORDER BY version_num ASC")
      .bind(this.workspaceId, draftId)
      .all();
    return res.results || [];
  }

  async listPublicationHistory(limit = 20) {
    const res = await this.db
      .prepare("SELECT * FROM publication_history WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?")
      .bind(this.workspaceId, limit)
      .all();
    return res.results || [];
  }

  /* ---- Projects, Tasks & Notes ---- */
  async createTask({ title, details = "", priority = "medium", projectId = null }) {
    const id = generateShortId("tsk");
    const ts = nowIso();
    await this.db
      .prepare(
        `INSERT INTO tasks (id, workspace_id, project_id, title, details, status, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`
      )
      .bind(id, this.workspaceId, projectId, title, details, priority, ts, ts)
      .run();
    return this.getTaskById(id);
  }

  async getTaskById(id) {
    return this.db
      .prepare("SELECT * FROM tasks WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .first();
  }

  async listTasks() {
    const res = await this.db
      .prepare("SELECT * FROM tasks WHERE workspace_id = ? ORDER BY created_at DESC")
      .bind(this.workspaceId)
      .all();
    return res.results || [];
  }

  async deleteTask(id) {
    const res = await this.db
      .prepare("DELETE FROM tasks WHERE id = ? AND workspace_id = ?")
      .bind(id, this.workspaceId)
      .run();
    return (res?.meta?.changes || 0) > 0;
  }

  /* ---- Usage Metering ---- */
  async recordUsage({ userId = null, metric, quantity = 1, provider = "", model = "", estimatedCostUsd = 0 }) {
    const id = generateShortId("usg");
    await this.db
      .prepare(
        `INSERT INTO usage_records (id, workspace_id, user_id, metric, quantity, provider, model, estimated_cost_usd, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, this.workspaceId, userId, metric, quantity, provider, model, estimatedCostUsd, nowIso())
      .run();
    return id;
  }
}

export class NoderaPlatformRepository {
  constructor(db, env = {}) {
    if (!db || typeof db.prepare !== "function") throw new Error("NODERA_DB is not bound");
    this.db = db;
    this.env = env;
  }

  forWorkspace(workspaceId) {
    return new WorkspaceScopedRepository(this.db, workspaceId, this.env);
  }

  async getUserByTelegramId(telegramId) {
    return this.db
      .prepare("SELECT * FROM users WHERE telegram_id = ?")
      .bind(String(telegramId))
      .first();
  }

  async upsertUser({ telegramId, username = "", firstName = "", languageCode = "ru", isPlatformAdmin = false }) {
    const existing = await this.getUserByTelegramId(telegramId);
    const ts = nowIso();
    if (existing) {
      await this.db
        .prepare("UPDATE users SET username = ?, first_name = ?, updated_at = ? WHERE id = ?")
        .bind(username || existing.username, firstName || existing.first_name, ts, existing.id)
        .run();
      return this.getUserByTelegramId(telegramId);
    }

    const id = generateShortId("usr");
    await this.db
      .prepare(
        `INSERT INTO users (id, telegram_id, username, first_name, language_code, is_platform_admin, trial_used, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .bind(id, String(telegramId), username, firstName, languageCode, isPlatformAdmin ? 1 : 0, ts, ts)
      .run();
    return this.getUserByTelegramId(telegramId);
  }

  async createWorkspace({ ownerUserId, name, projectType = "telegram_channel", description = "", targetAudience = "", primaryGoals = "", language = "ru" }) {
    const wsId = generateShortId("ws");
    const slug = `${wsId}_${String(name || "project").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 12)}`;
    const ts = nowIso();

    await this.db
      .prepare(
        `INSERT INTO workspaces (id, slug, name, project_type, description, target_audience, primary_goals, language, owner_user_id, status, onboarding_completed, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)`
      )
      .bind(wsId, slug, name, projectType, description, targetAudience, primaryGoals, language, ownerUserId, ts, ts)
      .run();

    await this.db
      .prepare(
        `INSERT INTO workspace_members (id, workspace_id, user_id, role_code, created_at)
         VALUES (?, ?, ?, 'owner', ?)`
      )
      .bind(generateShortId("wm"), wsId, ownerUserId, ts)
      .run();

    await this.db
      .prepare("UPDATE users SET active_workspace_id = ?, updated_at = ? WHERE id = ?")
      .bind(wsId, ts, ownerUserId)
      .run();

    await this.forWorkspace(wsId).upsertAiProfile({
      industry: projectType,
      projectDescription: description,
      targetAudience
    });

    return this.db.prepare("SELECT * FROM workspaces WHERE id = ?").bind(wsId).first();
  }

  async getMembership(workspaceId, userId) {
    return this.db
      .prepare("SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?")
      .bind(workspaceId, userId)
      .first();
  }

  async listUserWorkspaces(userId) {
    const res = await this.db
      .prepare(
        `SELECT w.*, m.role_code
         FROM workspaces w
         JOIN workspace_members m ON m.workspace_id = w.id
         WHERE m.user_id = ? AND w.status = 'active'
         ORDER BY w.created_at ASC`
      )
      .bind(userId)
      .all();
    return res.results || [];
  }

  async writeAuditLog({ workspaceId = null, actorUserId = null, actorRole = "", action, targetType = "", targetId = "", metadata = {} }) {
    const id = generateShortId("aud");
    await this.db
      .prepare(
        `INSERT INTO audit_logs (id, workspace_id, actor_user_id, actor_role, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, workspaceId, actorUserId, actorRole, action, targetType, targetId, JSON.stringify(metadata), nowIso())
      .run();
    return id;
  }

  async getPlatformStats() {
    const latestFilter = "rowid IN (SELECT MAX(rowid) FROM subscriptions GROUP BY workspace_id)";
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const [users, new24h, new7d, workspaces, activeSubs, trialSubs, expiredSubs, pendingPayments, paidSum] = await Promise.all([
      this.db.prepare("SELECT COUNT(*) AS c FROM users").first(),
      this.db.prepare("SELECT COUNT(*) AS c FROM users WHERE created_at >= ?").bind(since24h).first(),
      this.db.prepare("SELECT COUNT(*) AS c FROM users WHERE created_at >= ?").bind(since7d).first(),
      this.db.prepare("SELECT COUNT(*) AS c FROM workspaces").first(),
      this.db.prepare(`SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'ACTIVE' AND ${latestFilter}`).first(),
      this.db.prepare(`SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'TRIAL' AND ${latestFilter}`).first(),
      this.db.prepare(`SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'EXPIRED' AND ${latestFilter}`).first(),
      this.db.prepare("SELECT COUNT(*) AS c FROM payments WHERE status = 'pending'").first(),
      this.db.prepare("SELECT COALESCE(SUM(amount_minor), 0) AS total FROM payments WHERE status = 'paid' AND currency = 'RUB'").first()
    ]);

    const totalUsers = Number(users?.c || 0);
    const activeSubscriptions = Number(activeSubs?.c || 0);
    const trialAccounts = Number(trialSubs?.c || 0);

    return {
      totalUsers,
      newUsers24h: Number(new24h?.c || 0),
      newUsers7d: Number(new7d?.c || 0),
      usersWithoutActiveSub: Math.max(0, totalUsers - activeSubscriptions - trialAccounts),
      totalWorkspaces: Number(workspaces?.c || 0),
      activeSubscriptions,
      trialAccounts,
      expiredSubscriptions: Number(expiredSubs?.c || 0),
      pendingPayments: Number(pendingPayments?.c || 0),
      revenueRub: Math.round(Number(paidSum?.total || 0) / 100)
    };
  }

  async listAllUsers(limit = 15, offset = 0) {
    const res = await this.db
      .prepare(
        `SELECT u.id, u.telegram_id, u.username, u.first_name, u.created_at, u.updated_at,
                w.name AS workspace_name,
                s.status AS sub_status, s.expires_at
         FROM users u
         LEFT JOIN workspaces w ON w.id = u.active_workspace_id
         LEFT JOIN subscriptions s
           ON w.id IS NOT NULL
          AND s.rowid = (SELECT MAX(s2.rowid) FROM subscriptions s2 WHERE s2.workspace_id = w.id)
         ORDER BY u.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .bind(limit, offset)
      .all();
    return res.results || [];
  }

  async listClientSubscriptions(limit = 15) {
    const res = await this.db
      .prepare(
        `SELECT w.id AS workspace_id, w.name AS workspace_name,
                u.telegram_id, u.username, u.first_name,
                s.plan_code, s.status AS sub_status, s.expires_at
         FROM workspaces w
         JOIN users u ON u.id = w.owner_user_id
         LEFT JOIN subscriptions s
           ON s.rowid = (SELECT MAX(s2.rowid) FROM subscriptions s2 WHERE s2.workspace_id = w.id)
         ORDER BY w.created_at DESC
         LIMIT ?`
      )
      .bind(limit)
      .all();
    return res.results || [];
  }
}

const visitorTouchCache = new Map();

/**
 * Persists every unique Telegram visitor into `NODERA_DB.users` (even without
 * creating a workspace or subscription) so the Owner Panel always shows the
 * true total user count across the whole bot.
 */
export async function recordBotVisitor(env = {}, from = null) {
  const tgId = String(from?.id || "").trim();
  if (!tgId || !env?.NODERA_DB || typeof env.NODERA_DB.prepare !== "function") return;
  const now = Date.now();
  const last = visitorTouchCache.get(tgId) || 0;
  if (now - last < 5 * 60 * 1000) return;
  visitorTouchCache.set(tgId, now);
  if (visitorTouchCache.size > 500) {
    const oldest = visitorTouchCache.keys().next().value;
    if (oldest) visitorTouchCache.delete(oldest);
  }
  try {
    const platform = new NoderaPlatformRepository(env.NODERA_DB, env);
    await platform.upsertUser({
      telegramId: tgId,
      username: from?.username || "",
      firstName: from?.first_name || "",
      languageCode: from?.language_code || "ru"
    });
  } catch {
    // Non-fatal: never block user interaction if visitor tracking fails
  }
}
