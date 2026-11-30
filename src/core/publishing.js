/**
 * NODERA Multi-Tenant Telegram Channel & Publishing Engine (Phases 3 & 4).
 *
 * Lifecycle: DRAFT -> EDITING -> PREVIEW -> APPROVED -> PUBLISHED (+ REJECTED / FAILED / CANCELLED)
 * Enforces:
 *   - Strict workspace_id scoping
 *   - RBAC (editor can publish to test, only owner/admin can publish to production)
 *   - Test vs Production chat_id collision guard & channel lock guard
 *   - HTML & Telegram length validation (4096 text / 1024 caption)
 *   - Explicit two-step approval gate + pre-flight bot permission check + duplicate prevention
 *   - Persistent D1 version history & rollback
 */

import { isValidChannelChatId } from "../services/channels.js";
import { sanitizeTelegramHtml, validatePostHtml } from "../services/editorial.js";
import {
  buildPublishedPostUrl,
  formatTelegramChannelError,
  sendMessage,
  sendPhoto,
  verifyBotChannelAccess
} from "../telegram/api.js";
import { generateShortId } from "../utils/format.js";
import { assertWorkspacePermission } from "./rbac.js";

/* -------------------------------------------------------------------------- */
/* Phase 3: Multi-Tenant Channel Connection & Verification                    */
/* -------------------------------------------------------------------------- */

export async function connectWorkspaceChannel(
  ctx,
  { channelKey, title, chatId, channelType = "production", isDefault = false, verify = false, env = {} }
) {
  assertWorkspacePermission(ctx, "channels:manage");

  const cleanChatId = String(chatId || "").trim();
  if (!isValidChannelChatId(cleanChatId)) {
    throw new Error("INVALID_CHANNEL_CHAT_ID");
  }
  const safeType = channelType === "test" ? "test" : "production";

  // Prevent test & production channels in the same workspace from sharing one chat_id
  const existing = await ctx.repo.listChannels();
  const collision = existing.find(
    (c) =>
      c.channel_key !== channelKey &&
      c.chat_id &&
      c.chat_id.toLowerCase() === cleanChatId.toLowerCase()
  );
  if (collision) {
    throw new Error("DUPLICATE_CHAT_ID_IN_WORKSPACE");
  }

  let connectionStatus = "connected";
  let lastError = "";
  if (verify) {
    const check = await verifyBotChannelAccess(env, cleanChatId);
    connectionStatus = check.ok ? "connected" : "error";
    lastError = check.ok ? "" : check.reason;
  }

  const saved = await ctx.repo.upsertChannel({
    channelKey,
    title: String(title || cleanChatId).trim(),
    chatId: cleanChatId,
    channelType: safeType,
    connectionStatus,
    enabled: true,
    isDefault
  });

  if (lastError) {
    await ctx.repo.db
      .prepare("UPDATE connected_channels SET last_error = ? WHERE id = ? AND workspace_id = ?")
      .bind(lastError, saved.id, ctx.workspace.id)
      .run();
  }

  await ctx.platform.writeAuditLog({
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    actorRole: ctx.role,
    action: "channel.connected",
    targetType: "channel",
    targetId: saved.id,
    metadata: { channelKey, channelType: safeType, connectionStatus }
  });

  return ctx.repo.getChannelById(saved.id);
}

/* -------------------------------------------------------------------------- */
/* Phase 4: D1-Persisted Drafts & Inline Editor Version History               */
/* -------------------------------------------------------------------------- */

export async function createWorkspaceDraft(ctx, { formatKey = "release", source = "manual", brief = "", primaryUrl = "", text = "" }) {
  assertWorkspacePermission(ctx, "content:create");
  const safeHtml = sanitizeTelegramHtml(text);
  const draft = await ctx.repo.createDraft({
    authorUserId: ctx.user.id,
    formatKey,
    source,
    brief,
    primaryUrl,
    currentText: safeHtml
  });
  await ctx.repo.addDraftVersion({
    draftId: draft.id,
    text: safeHtml,
    editMode: "initial",
    instruction: "Initial draft",
    createdBy: ctx.user.id
  });
  return draft;
}

export async function applyDraftEditVersion(ctx, { draftId, newText, editMode = "local", instruction = "" }) {
  assertWorkspacePermission(ctx, "content:edit");
  const draft = await ctx.repo.getDraftById(draftId);
  if (!draft) throw new Error("DRAFT_NOT_FOUND_IN_WORKSPACE");

  const safeHtml = sanitizeTelegramHtml(newText);
  const hasMedia = Boolean(draft.photo_file_id || draft.cover_url);
  const verdict = validatePostHtml(safeHtml, { hasMedia });
  if (!verdict.ok) {
    throw new Error(`INVALID_POST_HTML:${verdict.errors[0]}`);
  }

  const version = await ctx.repo.addDraftVersion({
    draftId: draft.id,
    text: safeHtml,
    editMode,
    instruction,
    createdBy: ctx.user.id
  });

  // Reset status to EDITING so any modified text requires fresh approval before publish
  const updated = await ctx.repo.updateDraft(draft.id, {
    currentText: safeHtml,
    status: "EDITING",
    pendingPatchJson: null
  });

  return { draft: updated, version };
}

export async function rollbackDraftVersion(ctx, { draftId, versionNum }) {
  assertWorkspacePermission(ctx, "content:edit");
  const versions = await ctx.repo.listDraftVersions(draftId);
  const target = versions.find((v) => Number(v.version_num) === Number(versionNum));
  if (!target) throw new Error("VERSION_NOT_FOUND");

  return applyDraftEditVersion(ctx, {
    draftId,
    newText: target.text,
    editMode: "rollback",
    instruction: `Rollback to v${versionNum}`
  });
}

/* -------------------------------------------------------------------------- */
/* Two-Step Approved Publication Pipeline                                     */
/* -------------------------------------------------------------------------- */

export async function approveWorkspacePublication(ctx, { draftId, channelId }) {
  if (!ctx.subscription?.active && !ctx.isSuperAdmin) {
    throw new Error("SUBSCRIPTION_EXPIRED");
  }

  const draft = await ctx.repo.getDraftById(draftId);
  if (!draft) throw new Error("DRAFT_NOT_FOUND_IN_WORKSPACE");

  const channel = await ctx.repo.getChannelById(channelId);
  if (!channel) throw new Error("CHANNEL_NOT_FOUND_IN_WORKSPACE");
  if (!Number(channel.enabled) || !channel.chat_id) {
    throw new Error("CHANNEL_NOT_READY");
  }

  const requiredPerm = channel.channel_type === "test" ? "content:publish_test" : "content:publish_prod";
  assertWorkspacePermission(ctx, requiredPerm);

  // Cross-channel lock protection (never confuse test & production)
  if (Number(draft.channel_locked) === 1 && draft.target_channel_id && draft.target_channel_id !== channel.id) {
    throw new Error("CHANNEL_LOCK_MISMATCH");
  }

  const hasMedia = Boolean(draft.photo_file_id || draft.cover_url);
  const verdict = validatePostHtml(draft.current_text, { hasMedia });
  if (!verdict.ok) {
    throw new Error(`INVALID_POST_HTML:${verdict.errors[0]}`);
  }

  // Duplicate publication check
  const existingPub = await ctx.repo.db
    .prepare(
      "SELECT * FROM publications WHERE workspace_id = ? AND draft_id = ? AND channel_id = ? AND status = 'PUBLISHED'"
    )
    .bind(ctx.workspace.id, draft.id, channel.id)
    .first();
  if (existingPub) {
    throw new Error("DUPLICATE_PUBLICATION_BLOCKED");
  }

  const pubId = generateShortId("pub");
  const ts = new Date().toISOString();
  await ctx.repo.db
    .prepare(
      `INSERT INTO publications (id, workspace_id, draft_id, channel_id, approved_by_user_id, approved_at, status)
       VALUES (?, ?, ?, ?, ?, ?, 'APPROVED')
       ON CONFLICT(workspace_id, draft_id, channel_id) DO UPDATE SET
         approved_by_user_id = excluded.approved_by_user_id,
         approved_at = excluded.approved_at,
         status = 'APPROVED',
         error_message = ''`
    )
    .bind(pubId, ctx.workspace.id, draft.id, channel.id, ctx.user.id, ts)
    .run();

  await ctx.repo.updateDraft(draft.id, { status: "APPROVED", targetChannelId: channel.id });

  return ctx.repo.db
    .prepare("SELECT * FROM publications WHERE workspace_id = ? AND draft_id = ? AND channel_id = ?")
    .bind(ctx.workspace.id, draft.id, channel.id)
    .first();
}

export async function executeApprovedPublication(ctx, { publicationId, env = {} }) {
  const pub = await ctx.repo.db
    .prepare("SELECT * FROM publications WHERE id = ? AND workspace_id = ?")
    .bind(publicationId, ctx.workspace.id)
    .first();

  if (!pub || pub.status !== "APPROVED") {
    throw new Error("APPROVAL_REQUIRED");
  }

  const draft = await ctx.repo.getDraftById(pub.draft_id);
  const channel = await ctx.repo.getChannelById(pub.channel_id);
  if (!draft || !channel) throw new Error("PUBLICATION_TARGET_MISSING");

  const requiredPerm = channel.channel_type === "test" ? "content:publish_test" : "content:publish_prod";
  assertWorkspacePermission(ctx, requiredPerm);

  // Pre-flight bot access check BEFORE sending
  const preflight = await verifyBotChannelAccess(env, channel.chat_id);
  if (!preflight.ok) {
    await recordFailedPublication(ctx, pub, channel, preflight.reason);
    return { ok: false, reason: preflight.reason, publicationId: pub.id };
  }

  const media = draft.photo_file_id || draft.cover_url;
  const safeText = sanitizeTelegramHtml(draft.current_text);

  try {
    const sendRes = media
      ? await sendPhoto(env, channel.chat_id, media, safeText, { parseMode: "HTML", disablePreview: false })
      : await sendMessage(env, channel.chat_id, safeText, { parseMode: "HTML", disablePreview: false });

    const msgId = String(sendRes?.result?.message_id || "");
    const postUrl = buildPublishedPostUrl(channel.chat_id, sendRes) || "";
    const ts = new Date().toISOString();

    await ctx.repo.db
      .prepare(
        `UPDATE publications SET status = 'PUBLISHED', telegram_message_id = ?, post_url = ?, published_at = ?
         WHERE id = ? AND workspace_id = ?`
      )
      .bind(msgId, postUrl, ts, pub.id, ctx.workspace.id)
      .run();

    await ctx.repo.db
      .prepare(
        `INSERT INTO publication_history (id, workspace_id, publication_id, draft_id, channel_id, channel_type, telegram_message_id, post_url, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?)`
      )
      .bind(generateShortId("ph"), ctx.workspace.id, pub.id, draft.id, channel.id, channel.channel_type, msgId, postUrl, ts)
      .run();

    await ctx.repo.updateDraft(draft.id, { status: "PUBLISHED" });
    await ctx.repo.recordUsage({ userId: ctx.user.id, metric: "post_published", quantity: 1 });
    await ctx.platform.writeAuditLog({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      actorRole: ctx.role,
      action: "publication.published",
      targetType: "publication",
      targetId: pub.id,
      metadata: { channelId: channel.id, channelType: channel.channel_type, postUrl }
    });

    return { ok: true, publicationId: pub.id, messageId: msgId, postUrl };
  } catch (err) {
    const friendly = formatTelegramChannelError(err?.telegramDescription || err?.message);
    await recordFailedPublication(ctx, pub, channel, friendly);
    return { ok: false, reason: friendly, publicationId: pub.id };
  }
}

async function recordFailedPublication(ctx, pub, channel, reason) {
  const ts = new Date().toISOString();
  await ctx.repo.db
    .prepare("UPDATE publications SET status = 'FAILED', error_message = ? WHERE id = ? AND workspace_id = ?")
    .bind(reason, pub.id, ctx.workspace.id)
    .run();

  await ctx.repo.db
    .prepare(
      `INSERT INTO publication_history (id, workspace_id, publication_id, draft_id, channel_id, channel_type, status, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'FAILED', ?, ?)`
    )
    .bind(generateShortId("ph"), ctx.workspace.id, pub.id, pub.draft_id, channel.id, channel.channel_type, reason, ts)
    .run();
}
