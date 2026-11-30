/**
 * Idempotent Non-Destructive Data Migration:
 * Copies CXRNER owner records from `cxrner_personal` (PERSONAL_DB) into the private
 * `ws_cxrner` workspace inside `nodera_platform` (NODERA_DB).
 *
 * - Never modifies or deletes anything in PERSONAL_DB.
 * - Uses INSERT OR IGNORE with deterministic IDs so re-running is 100% safe.
 * - Never sends any Telegram messages or posts.
 */

import { NoderaPlatformRepository } from "./nodera-db.js";

export async function migratePersonalD1ToNoderaWorkspace(
  personalD1,
  noderaD1,
  { ownerTelegramId = "881379104", workspaceId = "ws_cxrner" } = {}
) {
  const counts = {
    projects: 0,
    tasks: 0,
    notes: 0,
    memories: 0,
    channels: 0,
    publishHistory: 0
  };

  // 1. Projects
  const prjRes = await personalD1
    .prepare("SELECT * FROM personal_projects WHERE owner_id = ?")
    .bind(ownerTelegramId)
    .all();
  for (const p of prjRes.results || []) {
    const r = await noderaD1
      .prepare(
        `INSERT OR IGNORE INTO projects (id, workspace_id, title, description, status, priority, target_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(`mig_${p.id}`, workspaceId, p.title, p.description || "", p.status || "active", p.priority || "medium", p.target_date || null, p.created_at, p.updated_at)
      .run();
    if (r?.meta?.changes) counts.projects++;
  }

  // 2. Tasks
  const tskRes = await personalD1
    .prepare("SELECT * FROM personal_tasks WHERE owner_id = ?")
    .bind(ownerTelegramId)
    .all();
  for (const t of tskRes.results || []) {
    const r = await noderaD1
      .prepare(
        `INSERT OR IGNORE INTO tasks (id, workspace_id, project_id, title, details, status, priority, due_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        `mig_${t.id}`,
        workspaceId,
        t.project_id ? `mig_${t.project_id}` : null,
        t.title,
        t.details || "",
        t.status || "open",
        t.priority || "medium",
        t.due_at || null,
        t.created_at,
        t.updated_at
      )
      .run();
    if (r?.meta?.changes) counts.tasks++;
  }

  // 3. Notes, Ideas, Plans, Reminders -> unified `notes` table
  const noteSources = [
    ["personal_notes", "note", "body"],
    ["personal_ideas", "idea", "details"],
    ["personal_plans", "plan", "details"],
    ["personal_reminders", "reminder", "details"]
  ];
  for (const [tbl, kind, bodyCol] of noteSources) {
    try {
      const res = await personalD1.prepare(`SELECT * FROM ${tbl} WHERE owner_id = ?`).bind(ownerTelegramId).all();
      for (const row of res.results || []) {
        const r = await noderaD1
          .prepare(
            `INSERT OR IGNORE INTO notes (id, workspace_id, kind, title, content, remind_at, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            `mig_${kind}_${row.id}`,
            workspaceId,
            kind,
            row.title || kind,
            row[bodyCol] || "",
            row.remind_at || null,
            row.status || "active",
            row.created_at,
            row.updated_at || row.created_at
          )
          .run();
        if (r?.meta?.changes) counts.notes++;
      }
    } catch {
      // Optional table may not exist in older snapshots
    }
  }

  // 4. AI Memory
  const memRes = await personalD1
    .prepare("SELECT * FROM personal_ai_memory WHERE owner_id = ?")
    .bind(ownerTelegramId)
    .all();
  for (const m of memRes.results || []) {
    const r = await noderaD1
      .prepare(
        `INSERT OR IGNORE INTO ai_memories (id, workspace_id, category, title, content, version, created_by, created_at, updated_at)
         VALUES (?, ?, 'business_knowledge', ?, ?, 1, 'usr_cxrner_owner', ?, ?)`
      )
      .bind(`mig_${m.id}`, workspaceId, m.memory_key || "Memory", m.memory_value || "", m.created_at, m.updated_at)
      .run();
    if (r?.meta?.changes) counts.memories++;
  }

  // 5. Publishing Channels
  try {
    const chRes = await personalD1
      .prepare("SELECT * FROM personal_channels WHERE owner_id = ?")
      .bind(ownerTelegramId)
      .all();
    for (const c of chRes.results || []) {
      const r = await noderaD1
        .prepare(
          `INSERT OR IGNORE INTO connected_channels (id, workspace_id, channel_key, title, chat_id, channel_type, connection_status, last_error, enabled, is_default, added_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          `mig_ch_${c.id}`,
          workspaceId,
          c.id,
          c.title,
          c.chat_id || "",
          c.channel_type === "test" ? "test" : "production",
          c.connection_status || "unconfigured",
          c.last_error || "",
          c.enabled ?? 1,
          c.is_default ?? 0,
          c.added_at,
          c.updated_at
        )
        .run();
      if (r?.meta?.changes) counts.channels++;
    }
  } catch {
    // Migration 0004 may not be present in legacy DB
  }

  // 6. Publication History
  try {
    const phRes = await personalD1
      .prepare("SELECT * FROM personal_publish_history WHERE owner_id = ?")
      .bind(ownerTelegramId)
      .all();
    for (const h of phRes.results || []) {
      const r = await noderaD1
        .prepare(
          `INSERT OR IGNORE INTO publication_history (id, workspace_id, draft_id, channel_id, channel_type, telegram_message_id, post_url, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          `mig_ph_${h.id}`,
          workspaceId,
          h.draft_id,
          `mig_ch_${h.channel_key}`,
          h.channel_type === "test" ? "test" : "production",
          h.message_id || "",
          h.post_url || "",
          "PUBLISHED",
          h.published_at
        )
        .run();
      if (r?.meta?.changes) counts.publishHistory++;
    }
  } catch {
    // Optional
  }

  const platform = new NoderaPlatformRepository(noderaD1);
  await platform.writeAuditLog({
    workspaceId,
    actorUserId: "usr_cxrner_owner",
    actorRole: "platform_super_admin",
    action: "migration.cxrner_personal_to_nodera",
    targetType: "workspace",
    targetId: workspaceId,
    metadata: counts
  });

  return { ok: true, workspaceId, migrated: counts };
}
