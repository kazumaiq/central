/**
 * Durable cross-isolate draft persistence for Cloudflare Workers.
 *
 * In-memory `state.drafts` resets whenever a Worker isolate recycles or a new
 * version deploys (e.g., cron autopilot sends a draft at 15:00 and the user
 * clicks "Publish" at 15:45). This module mirrors drafts into D1
 * (`NODERA_DB.system_settings` and/or `PERSONAL_DB.personal_settings`) and
 * also recovers legacy pre-persistence messages directly from Telegram
 * `callback_query.message` (preserving entities such as links, bold, blockquote).
 */

import { isOwner } from "../security/access.js";
import { deleteDraft, getDraft, listDraftsForUser, saveDraft } from "../state/store.js";
import { sanitizeTelegramHtml } from "../services/editorial.js";
import { esc } from "../ui/theme.js";
import { isD1Bound } from "./personal-d1-service.js";

const DRAFT_KEY_PREFIX = "draft:";
const MAX_SERIALIZED_HISTORY = 5;

function draftKey(draftId) {
  return `${DRAFT_KEY_PREFIX}${String(draftId || "").trim()}`;
}

function serializeDraft(draft) {
  return JSON.stringify({
    id: draft.id,
    ownerId: String(draft.ownerId || ""),
    templateKey: draft.templateKey || "news",
    brief: String(draft.brief || "").slice(0, 1500),
    headlines: Array.isArray(draft.headlines) ? draft.headlines.slice(0, 5) : [],
    text: String(draft.text || ""),
    originalText: String(draft.originalText || ""),
    primaryUrl: String(draft.primaryUrl || ""),
    coverUrl: String(draft.coverUrl || ""),
    photoFileId: String(draft.photoFileId || ""),
    platform: String(draft.platform || ""),
    source: String(draft.source || ""),
    autopilotSlotId: String(draft.autopilotSlotId || ""),
    status: String(draft.status || "draft"),
    targetChannelKey: draft.targetChannelKey || null,
    channelLocked: Boolean(draft.channelLocked),
    pendingConfirmChannelKey: draft.pendingConfirmChannelKey || null,
    pendingConfirmChatId: draft.pendingConfirmChatId || null,
    editMode: draft.editMode || null,
    pendingEdit: draft.pendingEdit || null,
    history: Array.isArray(draft.history) ? draft.history.slice(-MAX_SERIALIZED_HISTORY) : [],
    updatedAt: draft.updatedAt || new Date().toISOString()
  });
}

function isNoderaDbAvailable(env = {}) {
  return Boolean(env?.NODERA_DB && typeof env.NODERA_DB.prepare === "function");
}

/**
 * Saves draft in memory and mirrors it durably into D1 (never throws on DB errors).
 */
export async function persistDraftDurable(env = {}, draft = null) {
  if (!draft?.id) return null;
  const saved = saveDraft(draft);
  const key = draftKey(saved.id);
  const payload = serializeDraft(saved);
  const ts = saved.updatedAt || new Date().toISOString();
  const ownerId = String(saved.ownerId || "");

  const writes = [];
  if (isNoderaDbAvailable(env)) {
    writes.push(
      env.NODERA_DB.prepare(
        `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(key, payload, ownerId, ts)
        .run()
        .catch(() => {})
    );
  }
  if (isD1Bound(env) && ownerId && isOwner(ownerId, env)) {
    writes.push(
      env.PERSONAL_DB.prepare(
        `INSERT INTO personal_settings (owner_id, key, value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(owner_id, key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`
      )
        .bind(ownerId, key, payload, ts)
        .run()
        .catch(() => {})
    );
  }

  if (writes.length > 0) {
    await Promise.all(writes);
  }
  return saved;
}

/**
 * Reconstructs Telegram HTML from plain message text + Telegram MessageEntity[]
 * (handling UTF-16 offsets, bold, italic, underline, strikethrough, code, pre,
 * blockquote, and text_link).
 */
export function telegramMessageToHtml(text = "", entities = []) {
  const src = String(text || "");
  if (!src) return "";
  if (!Array.isArray(entities) || entities.length === 0) return esc(src);

  const openAt = new Map();
  const closeAt = new Map();

  const tagFor = (ent) => {
    switch (ent.type) {
      case "bold":
        return ["<b>", "</b>"];
      case "italic":
        return ["<i>", "</i>"];
      case "underline":
        return ["<u>", "</u>"];
      case "strikethrough":
        return ["<s>", "</s>"];
      case "code":
        return ["<code>", "</code>"];
      case "pre":
        return ["<pre>", "</pre>"];
      case "blockquote":
      case "expandable_blockquote":
        return ["<blockquote>", "</blockquote>"];
      case "text_link":
        return ent.url ? [`<a href="${esc(ent.url)}">`, "</a>"] : null;
      default:
        return null;
    }
  };

  for (const ent of entities) {
    const pair = tagFor(ent);
    if (!pair) continue;
    const start = Math.max(0, Math.min(src.length, Number(ent.offset) || 0));
    const end = Math.max(start, Math.min(src.length, start + (Number(ent.length) || 0)));
    if (end <= start) continue;
    if (!openAt.has(start)) openAt.set(start, []);
    if (!closeAt.has(end)) closeAt.set(end, []);
    openAt.get(start).push({ tag: pair[0], len: end - start });
    closeAt.get(end).unshift({ tag: pair[1], len: end - start });
  }

  let out = "";
  for (let i = 0; i < src.length; i++) {
    const closes = closeAt.get(i);
    if (closes) {
      closes.sort((a, b) => a.len - b.len);
      for (const c of closes) out += c.tag;
    }
    const opens = openAt.get(i);
    if (opens) {
      opens.sort((a, b) => b.len - a.len);
      for (const o of opens) out += o.tag;
    }
    out += esc(src[i]);
  }
  const endCloses = closeAt.get(src.length);
  if (endCloses) {
    endCloses.sort((a, b) => a.len - b.len);
    for (const c of endCloses) out += c.tag;
  }
  return sanitizeTelegramHtml(out);
}

/**
 * Fallback recovery for messages sent before durable persistence existed
 * (e.g., an autopilot proposal sitting in chat from an older isolate).
 */
export function recoverDraftFromCallbackMessage(draftId, userId, message) {
  if (!draftId || !message) return null;
  const rawText = String(message.text || message.caption || "");
  const entities = message.entities || message.caption_entities || [];
  if (!rawText) return null;

  const fullHtml = telegramMessageToHtml(rawText, entities);
  let body = "";

  // Autopilot proposal format: header\n────────────────────\nBODY\n────────────────────\nfooter
  const dashSplit = fullHtml.split(/\n?─{10,}\n?/);
  if (dashSplit.length >= 3 && dashSplit[1].trim()) {
    body = dashSplit[1].trim();
  } else {
    // Content Studio preview format: header\nBODY\n━━━━━━━━━━━━━━━━━━━━\nfooter
    const heavyIdx = fullHtml.search(/\n?━{10,}/);
    if (heavyIdx > 0) {
      const headAndBody = fullHtml.slice(0, heavyIdx).trim();
      const firstBlank = headAndBody.indexOf("\n\n");
      body = (firstBlank > 0 ? headAndBody.slice(firstBlank + 2) : headAndBody).trim();
    }
  }

  if (!body) return null;

  return saveDraft({
    id: String(draftId),
    ownerId: String(userId || ""),
    templateKey: "news",
    text: sanitizeTelegramHtml(body),
    originalText: sanitizeTelegramHtml(body),
    headlines: [],
    primaryUrl: "",
    coverUrl: "",
    photoFileId: message.photo?.[message.photo.length - 1]?.file_id || "",
    source: dashSplit.length >= 3 ? "autopilot" : "recovered",
    status: "draft"
  });
}

/**
 * Loads a draft from memory -> D1 (`NODERA_DB` / `PERSONAL_DB`) -> optional callback message fallback.
 */
export async function loadDraftDurable(env = {}, draftId = "", { userId = null, fallbackMessage = null } = {}) {
  const id = String(draftId || "").trim();
  if (!id) return null;

  const inMem = getDraft(id);
  if (inMem) return inMem;

  const key = draftKey(id);
  let rawJson = null;

  if (isNoderaDbAvailable(env)) {
    try {
      const row = await env.NODERA_DB.prepare("SELECT value_json FROM system_settings WHERE key = ?")
        .bind(key)
        .first();
      if (row?.value_json) rawJson = row.value_json;
    } catch {
      // ignore
    }
  }

  if (!rawJson && isD1Bound(env)) {
    try {
      const row = userId
        ? await env.PERSONAL_DB.prepare("SELECT value FROM personal_settings WHERE owner_id = ? AND key = ?")
            .bind(String(userId), key)
            .first()
        : await env.PERSONAL_DB.prepare("SELECT value FROM personal_settings WHERE key = ? LIMIT 1")
            .bind(key)
            .first();
      if (row?.value) rawJson = row.value;
    } catch {
      // ignore
    }
  }

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && parsed.id) {
        return saveDraft(parsed);
      }
    } catch {
      // ignore malformed JSON
    }
  }

  if (fallbackMessage) {
    const recovered = recoverDraftFromCallbackMessage(id, userId, fallbackMessage);
    if (recovered) {
      await persistDraftDurable(env, recovered);
      return recovered;
    }
  }

  return null;
}

export async function deleteDraftDurable(env = {}, draftId = "", userId = null) {
  const id = String(draftId || "").trim();
  if (!id) return false;
  const removed = deleteDraft(id);
  const key = draftKey(id);

  const ops = [];
  if (isNoderaDbAvailable(env)) {
    ops.push(
      env.NODERA_DB.prepare("DELETE FROM system_settings WHERE key = ?")
        .bind(key)
        .run()
        .catch(() => {})
    );
  }
  if (isD1Bound(env) && userId && isOwner(userId, env)) {
    ops.push(
      env.PERSONAL_DB.prepare("DELETE FROM personal_settings WHERE owner_id = ? AND key = ?")
        .bind(String(userId), key)
        .run()
        .catch(() => {})
    );
  }
  if (ops.length > 0) await Promise.all(ops);
  return removed;
}

export async function listDraftsDurable(env = {}, userId = "", limit = 10) {
  const uid = String(userId || "");
  const byId = new Map();

  for (const d of listDraftsForUser(uid)) {
    byId.set(d.id, d);
  }

  if (isNoderaDbAvailable(env)) {
    try {
      const res = await env.NODERA_DB.prepare(
        `SELECT value_json FROM system_settings
         WHERE key LIKE 'draft:%' AND updated_by = ?
         ORDER BY updated_at DESC LIMIT ?`
      )
        .bind(uid, limit)
        .all();
      for (const row of res?.results || []) {
        try {
          const parsed = JSON.parse(row.value_json);
          if (parsed?.id && !byId.has(parsed.id)) {
            byId.set(parsed.id, saveDraft(parsed));
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  if (isD1Bound(env) && isOwner(uid, env)) {
    try {
      const res = await env.PERSONAL_DB.prepare(
        `SELECT value FROM personal_settings
         WHERE owner_id = ? AND key LIKE 'draft:%'
         ORDER BY updated_at DESC LIMIT ?`
      )
        .bind(uid, limit)
        .all();
      for (const row of res?.results || []) {
        try {
          const parsed = JSON.parse(row.value);
          if (parsed?.id && !byId.has(parsed.id)) {
            byId.set(parsed.id, saveDraft(parsed));
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
    .slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/* Universal Cross-Isolate Active Flow Persistence                            */
/* -------------------------------------------------------------------------- */

const FLOW_KEY_PREFIX = "flow:";
const FLOW_TTL_MS = 25 * 60 * 1000;

function flowKey(userId) {
  return `${FLOW_KEY_PREFIX}${String(userId || "").trim()}`;
}

export async function syncActiveFlowDurable(env = {}, userId = "", flow = null) {
  const uid = String(userId || "").trim();
  if (!uid) return;
  const key = flowKey(uid);
  const ts = new Date().toISOString();

  if (!flow) {
    const ops = [];
    if (isNoderaDbAvailable(env)) {
      ops.push(env.NODERA_DB.prepare("DELETE FROM system_settings WHERE key = ?").bind(key).run().catch(() => {}));
    }
    if (isD1Bound(env) && isOwner(uid, env)) {
      ops.push(
        env.PERSONAL_DB.prepare("DELETE FROM personal_settings WHERE owner_id = ? AND key = ?")
          .bind(uid, key)
          .run()
          .catch(() => {})
      );
    }
    if (ops.length > 0) await Promise.all(ops);
    return;
  }

  const payload = JSON.stringify({ ...flow, updatedAt: Date.now() });
  const ops = [];
  if (isNoderaDbAvailable(env)) {
    ops.push(
      env.NODERA_DB.prepare(
        `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(key, payload, uid, ts)
        .run()
        .catch(() => {})
    );
  }
  if (isD1Bound(env) && isOwner(uid, env)) {
    ops.push(
      env.PERSONAL_DB.prepare(
        `INSERT INTO personal_settings (owner_id, key, value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(owner_id, key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`
      )
        .bind(uid, key, payload, ts)
        .run()
        .catch(() => {})
    );
  }
  if (ops.length > 0) await Promise.all(ops);
}

export async function loadActiveFlowDurable(env = {}, userId = "") {
  const uid = String(userId || "").trim();
  if (!uid) return null;
  const key = flowKey(uid);
  let raw = null;

  if (isNoderaDbAvailable(env)) {
    try {
      const row = await env.NODERA_DB.prepare("SELECT value_json FROM system_settings WHERE key = ?").bind(key).first();
      if (row?.value_json) raw = row.value_json;
    } catch {
      // ignore
    }
  }
  if (!raw && isD1Bound(env) && isOwner(uid, env)) {
    try {
      const row = await env.PERSONAL_DB.prepare("SELECT value FROM personal_settings WHERE owner_id = ? AND key = ?")
        .bind(uid, key)
        .first();
      if (row?.value) raw = row.value;
    } catch {
      // ignore
    }
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.type) return null;
    if (parsed.updatedAt && Date.now() - Number(parsed.updatedAt) > FLOW_TTL_MS) {
      await syncActiveFlowDurable(env, uid, null);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
