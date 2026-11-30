import { buildLabelKnowledgeBlock } from "./label-knowledge.js";
import { checkProjectConfigured, selectRows } from "../db/supabase.js";
import { isAdmin, isOwner, sanitizeForPrompt, wrapUntrustedData } from "../security/access.js";
import { getSettings, getSystemState } from "../state/store.js";

const LABEL_KEYWORDS =
  /(артист|резидент|слушател|релиз|трек|дроп|сингл|альбом|ep|upc|заявк|модерац|отгруз|статист|сводк|отч[её]т|роялти|доход|выплат|финанс|ссылк|link|cxrner)/i;

const PERSONAL_KEYWORDS =
  /(мои\s+задач|личн|проект|план|заметк|иде[яий]|напоминан|todo|расписан|фокус\s+дня)/i;

let customLabelContextBuilder = null;
let customPersonalContextBuilder = null;

export function registerLabelContextBuilder(fn) {
  customLabelContextBuilder = fn;
}

export function registerPersonalContextBuilder(fn) {
  customPersonalContextBuilder = fn;
}

export function detectQueryIntents(query = "") {
  const q = String(query || "").trim();
  return {
    needsLabelDb: LABEL_KEYWORDS.test(q) || /\b\d{12,13}\b/.test(q),
    needsPersonalDb: PERSONAL_KEYWORDS.test(q),
    upcMatch: q.match(/\b(\d{12,13})\b/)?.[1] || null
  };
}

async function defaultSelectiveLabelFetch(query, env) {
  if (!(await checkProjectConfigured(env, "cxrner"))) return "";

  const slices = [];
  const qLower = query.toLowerCase();

  // 1. Artists snapshot if query mentions artists or summary
  if (/(артист|резидент|слушател|сводк|отч[её]т)/i.test(qLower)) {
    try {
      const cfg = await selectRows(
        env,
        "cxrner",
        "artists_config",
        { select: "items", id: "eq.current", limit: "1" },
        3500
      );
      const items = Array.isArray(cfg?.[0]?.items) ? cfg[0].items.slice(0, 12) : [];
      if (items.length > 0) {
        const formatted = items
          .map(
            (a) =>
              `- ${sanitizeForPrompt(a.name, 60)} (${sanitizeForPrompt(a.listeners || "—", 30)} слуш./мес, жанры: ${sanitizeForPrompt((a.genres || []).join(", "), 60)})`
          )
          .join("\n");
        slices.push(`Резиденты CXRNER MUSIC (${items.length}):\n${formatted}`);
      }
    } catch {
      // Optional table fallback
    }
  }

  // 2. Recent submissions / releases from cxrner_forms or cxrner_public_releases
  if (/(релиз|трек|заявк|модерац|upc|сводк|отч[её]т|дроп)/i.test(qLower) || /\b\d{12,13}\b/.test(qLower)) {
    try {
      const forms = await selectRows(
        env,
        "cxrner",
        "cxrner_forms",
        { select: "*", order: "created_at.desc", limit: "12" },
        3500
      );
      if (Array.isArray(forms) && forms.length > 0) {
        const formatted = forms
          .map((f) => {
            const artist = sanitizeForPrompt(f.artist_name || f.artists || f.form_payload?.nick || "Артист", 60);
            const title = sanitizeForPrompt(f.track_name || f.title || f.form_payload?.name || "Без названия", 80);
            const status = sanitizeForPrompt(f.status || "pending", 30);
            const upc = sanitizeForPrompt(f.upc || "нет UPC", 20);
            return `- ${artist} — "${title}" | статус: ${status} | UPC: ${upc}`;
          })
          .join("\n");
        slices.push(`Последние заявки/релизы cxrner_forms (показано ${forms.length}):\n${formatted}`);
      }
    } catch {
      // Optional table fallback
    }
  }

  if (slices.length === 0) return "";
  return wrapUntrustedData("cxrner_supabase", slices.join("\n\n"));
}

export async function buildLayeredContext(query, env = {}, options = {}) {
  const userId = options.userId;
  const settings = getSettings(env);
  const intents = detectQueryIntents(query);
  const blocks = [];

  // Layer A: User role & owner custom operational note
  const isCxrnerTeam = isOwner(userId, env) || isAdmin(userId, env);
  const roleLabel = isOwner(userId, env)
    ? "Владелец платформы NODERA и CEO CXRNER MUSIC (@kazumaiq)"
    : isAdmin(userId, env)
      ? "Администратор команды CXRNER MUSIC"
      : "Пользователь AI-платформы NODERA";
  const userMetaLines = [`Роль собеседника: ${roleLabel}.`];
  if (settings.customContextNote) {
    userMetaLines.push(`Актуальный фокус владельца: ${sanitizeForPrompt(settings.customContextNote, 800)}`);
  }
  blocks.push(`[КОНТЕКСТ ПОЛЬЗОВАТЕЛЯ]\n${userMetaLines.join("\n")}`);
  if (isCxrnerTeam) {
    blocks.push(`[БАЗА ЗНАНИЙ CXRNER MUSIC]\n${buildLabelKnowledgeBlock()}`);
  }

  // Layer B: Selective CXRNER Label DB context
  if (!options.skipDbContext && isAdmin(userId, env) && settings.enableDbContext && intents.needsLabelDb) {
    try {
      const labelBlock = customLabelContextBuilder
        ? await customLabelContextBuilder(query, env)
        : await defaultSelectiveLabelFetch(query, env);
      if (labelBlock) {
        blocks.push(`[КОНТЕКСТ БАЗЫ CXRNER MUSIC]\n${labelBlock}`);
      }
    } catch {
      // Never block AI generation if DB context lookup fails
    }
  }

  // Layer C: Isolated Personal Workspace context (STRICTLY OWNER ONLY)
  if (!options.skipDbContext && isOwner(userId, env) && intents.needsPersonalDb) {
    try {
      if (customPersonalContextBuilder) {
        const personalBlock = await customPersonalContextBuilder(query, userId, env);
        if (personalBlock) {
          blocks.push(`[ЛИЧНОЕ ПРОСТРАНСТВО ВЛАДЕЛЬЦА]\n${personalBlock}`);
        }
      } else {
        const memItems = getSystemState().personalFallbackItems.slice(0, 10);
        if (memItems.length > 0) {
          const lines = memItems.map(
            (it) => `- [${sanitizeForPrompt(it.category, 20)}] ${sanitizeForPrompt(it.title, 120)} (${it.done ? "выполнено" : "активно"})`
          );
          blocks.push(`[ЛИЧНОЕ ПРОСТРАНСТВО ВЛАДЕЛЬЦА]\n${wrapUntrustedData("personal_workspace", lines.join("\n"))}`);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return blocks.join("\n\n");
}

/**
 * Normalizes multi-turn history so roles strictly alternate user -> model -> user -> model
 * and end with the current user prompt, preventing HTTP 400 from Gemini API.
 */
export function buildGeminiContents(history = [], finalUserText = "") {
  const normalized = [];

  for (const item of history) {
    const role = item?.role === "model" ? "model" : "user";
    const text = String(item?.text || "").trim();
    if (!text) continue;

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${prev.parts[0].text}\n\n${text}`.slice(0, 4000);
    } else {
      normalized.push({ role, parts: [{ text: text.slice(0, 4000) }] });
    }
  }

  // Gemini requires contents to start with a "user" turn
  while (normalized.length > 0 && normalized[0].role !== "user") {
    normalized.shift();
  }

  const finalPrompt = String(finalUserText || "").trim().slice(0, 12000);
  const last = normalized[normalized.length - 1];
  if (last && last.role === "user") {
    // Avoid duplicating if the last turn was identical, or append cleanly
    last.parts[0].text = `${last.parts[0].text}\n\n${finalPrompt}`.slice(0, 12000);
  } else {
    normalized.push({ role: "user", parts: [{ text: finalPrompt }] });
  }

  return normalized;
}
