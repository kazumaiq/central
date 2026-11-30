/**
 * CXRNER SMART INLINE TEXT EDITOR — "PATCH, NOT REWRITE".
 *
 * Works on the CURRENT draft (never regenerates from the source link).
 * The model sees numbered paragraph blocks and may only return changes for blocks
 * that are inside the detected edit scope. Everything else is kept byte-identical by code,
 * not by trust. Protected elements (URLs, names, numbers, dates, @usernames, contacts)
 * are verified after the model answers.
 *
 * Modes: LOCAL PATCH (default) · STYLE PATCH · FULL REWRITE (only on explicit request).
 */

import { generateReply } from "../ai/gemini.js";
import { buildBrandVoiceSystemPrompt } from "../ai/brand-voice.js";
import {
  EDITORIAL_RULES,
  TELEGRAM_CAPTION_LIMIT,
  TELEGRAM_TEXT_LIMIT,
  autoFormatPost,
  compareFacts,
  extractFacts,
  layoutHintFor,
  plainText,
  resolveEditMode,
  sanitizeTelegramHtml,
  validatePostHtml,
  visibleLength
} from "./editorial.js";

export const EDIT_MODE_LABELS = {
  local: "LOCAL PATCH",
  style: "STYLE PATCH",
  full: "FULL REWRITE"
};

export const QUICK_COMMANDS = {
  noai: {
    title: "Меньше AI-стиля",
    edit: "style",
    instruction:
      "Сделай меньше ИИ-стиля: убери шаблонные обороты, перечисления «по три», канцелярит и излишнюю гладкость. Пиши как живой редактор музыкального медиа. Факты не трогай."
  },
  water: {
    title: "Убрать воду",
    edit: "local",
    instruction:
      "Убери воду и бессмысленные предложения, которые не несут информации. Предложения с фактами, ссылками, цифрами и именами не удаляй."
  },
  live: { title: "Сделать живее", edit: "style", instruction: "Сделай текст живее и ритмичнее, без пафоса. Структуру и факты сохрани." },
  short: {
    title: "Сократить",
    edit: "style",
    instruction: "Сократи текст примерно на треть: убери повторы и лишние слова. Все факты, ссылки, цифры и имена сохрани."
  },
  nopathos: { title: "Убрать пафос", edit: "style", instruction: "Убери пафос и высокопарные формулировки, оставь спокойный уверенный тон." },
  headline: {
    title: "Улучшить заголовок",
    edit: "local",
    scope: "headline",
    instruction: "Улучши заголовок: точнее и сильнее, без кликбейта. Имена артистов и названия сохрани."
  },
  repeats: { title: "Исправить повторы", edit: "local", instruction: "Найди и исправь повторы одной мысли и однокоренных слов. Меняй только проблемные предложения." },
  pro: { title: "Сделать профессиональнее", edit: "style", instruction: "Сделай текст профессиональнее: точные формулировки, уверенный тон музыкальной редакции, без канцелярита." },
  simple: { title: "Упростить язык", edit: "style", instruction: "Упрости язык: короткие предложения, понятные слова, без сложных конструкций. Смысл и факты сохрани." }
};

/* -------------------------------------------------------------------------- */
/* Block model                                                                */
/* -------------------------------------------------------------------------- */

export function splitBlocks(html = "") {
  return String(html || "")
    .trim()
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
}

export function joinBlocks(blocks = []) {
  return blocks.join("\n\n");
}

export function blockLabel(index, blocks = []) {
  if (index === 0 && hasHeadline(blocks)) return "Заголовок";
  return `Абзац ${index + (hasHeadline(blocks) ? 0 : 1)}`;
}

function hasHeadline(blocks) {
  const first = blocks[0] || "";
  return Boolean(first) && !first.includes("\n") && visibleLength(first) <= 140;
}

function isLinkOnly(block = "") {
  return /<a\s/i.test(block) && visibleLength(block) <= 70 && !/[.!?]\s+\S/.test(plainText(block));
}

/* -------------------------------------------------------------------------- */
/* Instruction understanding (deterministic pre-analysis)                      */
/* -------------------------------------------------------------------------- */

const ORDINALS = [
  [/перв/i, 0],
  [/втор/i, 1],
  [/трет/i, 2],
  [/четв[её]рт/i, 3],
  [/пят/i, 4],
  [/шест/i, 5]
];

const FULL_RE = /(перепиши\s+(весь\s+)?(текст|пост)?\s*полностью|полностью\s+перепиши|перепиши\s+с\s+нуля|с\s+нуля|full\s*rewrite|напиши\s+заново|полная\s+переработка)/i;
const STYLE_RE =
  /(стил|тон\b|живее|живой|пафос|ии-?шност|нейросет|\bai\b|\bии\b|уверенн|профессиональн|упрост|проще|официальн|мягче|жёстче|жестче|энергичн|разговорн|меньше\s+воды\s+во\s+всём)/i;

/**
 * @returns {{mode:'local'|'style'|'full', scope:{type:'all'|'blocks'|'headline', bodyIndexes:number[], label:string}, lockHeadline:boolean}}
 */
export function analyzeInstruction(instruction = "", blocks = [], forced = {}) {
  const text = String(instruction || "").toLowerCase();
  const headline = hasHeadline(blocks);
  const bodyStart = headline ? 1 : 0;
  const body = blocks.map((_, i) => i).filter((i) => i >= bodyStart);
  const prose = body.filter((i) => !isLinkOnly(blocks[i]));

  const negHeadline = /(не\s+(трога|меня|измен|правь)[а-яёa-z]*\s+заголов|заголов[а-яёa-z]*\s+(не\s+(трога|меня|измен)|оставь)|без\s+измен[а-яёa-z]*\s+заголов)/i.test(text);
  const wantsHeadline = !negHeadline && /заголов/.test(text);

  let mode = forced.mode || null;
  if (!mode) {
    if (FULL_RE.test(text)) mode = "full";
    else if (STYLE_RE.test(text)) mode = "style";
    else mode = "local";
  }

  // Scope
  let scope = { type: "all", bodyIndexes: [...body], label: "весь текст" };
  const explicit = [];
  const ordRe = /(перв|втор|трет|четв[её]рт|пят|шест|последн)[а-яёa-z]*\s+абзац|абзац[а-яёa-z]*\s+(\d+)|вступлени|введени|заключени|концовк|финал/gi;
  let m;
  while ((m = ordRe.exec(text)) !== null) {
    const token = m[0].toLowerCase();
    if (/вступлени|введени/.test(token)) explicit.push(prose[0]);
    else if (/заключени|концовк|финал|последн/.test(token)) explicit.push(prose[prose.length - 1]);
    else if (m[2]) explicit.push(prose[Number(m[2]) - 1]);
    else {
      const hit = ORDINALS.find(([re]) => re.test(token));
      if (hit) explicit.push(prose[hit[1]]);
    }
  }
  const uniq = [...new Set(explicit.filter((v) => Number.isInteger(v)))];

  if (forced.scope === "headline" || (wantsHeadline && uniq.length === 0 && /заголов/.test(text) && !/(текст|абзац|весь)/.test(text))) {
    scope = { type: "headline", bodyIndexes: [], label: "заголовок" };
  } else if (uniq.length) {
    scope = {
      type: "blocks",
      bodyIndexes: uniq,
      label: uniq.map((i) => `абзац ${i - bodyStart + 1}`).join(", ")
    };
  }

  const lockHeadline =
    negHeadline || (scope.type !== "headline" && (mode === "local" || scope.type === "blocks"));
  return { mode, scope, lockHeadline, headline, bodyStart };
}

/* -------------------------------------------------------------------------- */
/* Protected elements                                                         */
/* -------------------------------------------------------------------------- */

export function collectProtectedElements(html = "", brief = "") {
  const facts = extractFacts(html);
  const text = plainText(html);
  const emails = text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || [];
  const phones = text.match(/\+?\d[\d\s().-]{8,}\d/g) || [];
  const dates = text.match(/\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b|\b\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\b/gi) || [];

  const names = new Set();
  const first = splitBlocks(html)[0] || "";
  const head = plainText(first).replace(/^[^\p{L}\p{N}@]+/u, "");
  if (/\s[—–-]\s/.test(head)) {
    for (const part of head.split(/\s[—–-]\s|,/)) {
      const t = part.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}!?)]+$/gu, "");
      if (t.length >= 3 && t.length <= 60) names.add(t);
    }
  }
  for (const line of String(brief || "").split("\n")) {
    const mm = line.match(/(?:артист|исполнитель|трек|название|релиз)[^:]{0,20}:\s*(.{2,60})$/i);
    if (mm) names.add(mm[1].trim());
  }

  return {
    links: facts.links,
    mentions: [...facts.mentions],
    numbers: [...facts.numbers],
    dates: [...new Set(dates)],
    contacts: [...new Set([...emails, ...phones.map((p) => p.trim())])],
    names: [...names]
  };
}

function protectedSummary(p) {
  const rows = [];
  if (p.links.length) rows.push(`URL (не менять адреса): ${p.links.join(" , ")}`);
  if (p.mentions.length) rows.push(`Telegram usernames: ${p.mentions.join(", ")}`);
  if (p.names.length) rows.push(`Имена артистов/названия релизов (писать ровно так): ${p.names.join(" | ")}`);
  if (p.numbers.length) rows.push(`Числа/показатели/условия: ${p.numbers.join(", ")}`);
  if (p.dates.length) rows.push(`Даты: ${p.dates.join(", ")}`);
  if (p.contacts.length) rows.push(`Контакты: ${p.contacts.join(", ")}`);
  return rows.length ? rows.join("\n") : "нет явных защищённых элементов";
}

/* -------------------------------------------------------------------------- */
/* Model I/O                                                                  */
/* -------------------------------------------------------------------------- */

function tryParseJson(raw = "") {
  let t = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a === -1 || b <= a) return null;
  t = t.slice(a, b + 1);
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

function buildPrompt({ draft, blocks, plan, instruction, protectedEls, limit }) {
  const numbered = blocks.map((b, i) => `[${i}] ${b}`).join("\n\n");
  const editable =
    plan.mode === "full"
      ? "все блоки"
      : plan.scope.type === "headline"
        ? "только блок [0] (заголовок)"
        : [
            ...(plan.lockHeadline ? [] : plan.headline ? [0] : []),
            ...plan.scope.bodyIndexes
          ]
            .map((i) => `[${i}]`)
            .join(", ") || "нет";

  const protocol =
    plan.mode === "full"
      ? 'Верни ТОЛЬКО JSON: {"full_html":"<готовый текст поста в Telegram HTML>","summary":"что изменено"}'
      : 'Верни ТОЛЬКО JSON: {"changes":[{"index":N,"html":"<новый текст этого блока в Telegram HTML>"}],"remove":[N],"summary":"что и почему изменено"}. Включай ТОЛЬКО блоки, которые реально меняются. Если менять нечего — {"changes":[],"remove":[],"summary":"..."}.';

  const rules =
    plan.mode === "local"
      ? [
          "РЕЖИМ LOCAL PATCH: PATCH, NOT REWRITE. Найди только те предложения, которые действительно требуют правки по инструкции, и измени ТОЛЬКО их. Остальные предложения внутри блока оставь дословно. Не переписывай блок целиком без необходимости.",
          "Блоки вне области правки менять запрещено."
        ]
      : plan.mode === "style"
        ? [
            "РЕЖИМ STYLE PATCH: меняй стиль и формулировки, но сохраняй структуру (число и порядок блоков), смысл, факты и ссылки."
          ]
        : ["РЕЖИМ FULL REWRITE: пользователь прямо попросил полную переработку; смысл, факты, ссылки, имена, числа и даты обязаны остаться."];

  return [
    `ИНСТРУКЦИЯ ПОЛЬЗОВАТЕЛЯ: ${instruction}`,
    `edit_scope: ${plan.scope.label}; редактируемые блоки: ${editable}`,
    ...rules,
    "ЗАЩИЩЁННЫЕ ЭЛЕМЕНТЫ (protected_elements) — сохранять дословно, не выдумывать новых фактов:",
    protectedSummary(protectedEls),
    layoutHintFor(draft.templateKey) ? `Тип поста и его структура: ${layoutHintFor(draft.templateKey)}` : "",
    draft.originalText && draft.originalText !== draft.text ? `original_text (первая версия поста):\n${draft.originalText}` : "",
    draft.brief ? `Источник фактов:\n${String(draft.brief).slice(0, 1200)}` : "",
    `current_text (последняя принятая версия, блоки пронумерованы):\n${numbered}`,
    `Лимит: ${limit} видимых символов. Формат: только Telegram HTML (b, i, u, s, code, blockquote, a href), без Markdown.`,
    protocol
  ]
    .filter(Boolean)
    .join("\n\n");
}

/* -------------------------------------------------------------------------- */
/* Diffing                                                                    */
/* -------------------------------------------------------------------------- */

function sentences(html = "") {
  return plainText(html)
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function diffBlocks(before = [], after = []) {
  const changes = [];
  const n = Math.max(before.length, after.length);
  let unchanged = 0;
  for (let i = 0; i < n; i++) {
    const a = before[i];
    const b = after[i];
    if (a === b) {
      unchanged++;
      continue;
    }
    const sa = new Set(sentences(a || ""));
    const sb = new Set(sentences(b || ""));
    changes.push({
      index: i,
      kind: a === undefined ? "added" : b === undefined ? "removed" : "changed",
      before: a || "",
      after: b || "",
      sentencesChanged: [...sb].filter((x) => !sa.has(x)).length,
      sentencesRemoved: [...sa].filter((x) => !sb.has(x)).length
    });
  }
  return { changes, unchanged };
}

/* -------------------------------------------------------------------------- */
/* Main entry                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * @returns {Promise<{ok:true, html:string, mode:string, scopeLabel:string, changes:object[], unchanged:number, notes:string[], summary:string, usedAi:boolean}
 *   | {ok:false, reason:string}>}
 */
export async function patchPost({ draft, instruction, forced = {}, env, userId, hasMedia = false }) {
  const currentHtml = sanitizeTelegramHtml(draft.text || "");
  if (!currentHtml) return { ok: false, reason: "В черновике нет текста." };
  const blocks = splitBlocks(currentHtml);
  const plan = analyzeInstruction(instruction, blocks, forced);
  const limit = hasMedia ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_TEXT_LIMIT;
  const protectedEls = collectProtectedElements(currentHtml, draft.brief || "");

  if (plan.mode !== "full" && plan.scope.type === "blocks" && plan.scope.bodyIndexes.length === 0) {
    return { ok: false, reason: "Не нашёл абзац, о котором ты говоришь. Укажи номер абзаца или опиши, что менять." };
  }

  const editableSet = new Set();
  if (plan.mode === "full") blocks.forEach((_, i) => editableSet.add(i));
  else if (plan.scope.type === "headline") editableSet.add(0);
  else {
    plan.scope.bodyIndexes.forEach((i) => editableSet.add(i));
    if (!plan.lockHeadline && plan.headline) editableSet.add(0);
  }

  const notes = [];
  let usedAi = true;
  let parsed = null;
  try {
    const reply = await generateReply(
      buildPrompt({ draft, blocks, plan, instruction, protectedEls, limit }),
      env,
      {
        userId,
        systemInstructionOverride: buildBrandVoiceSystemPrompt(
          `Ты — аккуратный литературный редактор Telegram-поста. Ты правишь существующий текст точечно, а не пишешь новый. ${EDITORIAL_RULES}`
        ),
        temperature: plan.mode === "full" ? 0.7 : 0.35,
        maxOutputTokens: 1800,
        skipHistory: true,
        isInternalTask: true
      }
    );
    const r = String(reply || "").trim();
    parsed = r.startsWith("⚠️") ? null : tryParseJson(r);
  } catch {
    parsed = null;
  }

  let newBlocks = [...blocks];
  let summary = "";

  if (!parsed) {
    // Deterministic fallback only for pure formatting requests
    if (plan.mode !== "full" && /оформлен/i.test(instruction)) {
      usedAi = false;
      newBlocks = splitBlocks(autoFormatPost(currentHtml));
      notes.push("AI недоступен — применено локальное оформление.");
    } else {
      return { ok: false, reason: "AI не вернул корректный ответ — текст не изменён. Попробуй ещё раз." };
    }
  } else if (plan.mode === "full") {
    const full = sanitizeTelegramHtml(parsed.full_html || "");
    if (!full) return { ok: false, reason: "AI вернул пустой текст — правка отклонена." };
    newBlocks = splitBlocks(full);
    summary = String(parsed.summary || "");
  } else {
    summary = String(parsed.summary || "");
    const changes = Array.isArray(parsed.changes) ? parsed.changes : [];
    const removes = Array.isArray(parsed.remove) ? parsed.remove.map(Number) : [];
    let rejectedOutside = 0;
    for (const ch of changes) {
      const idx = Number(ch?.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= blocks.length) continue;
      if (!editableSet.has(idx)) {
        rejectedOutside++;
        continue;
      }
      const html = sanitizeTelegramHtml(String(ch.html || ""));
      if (!html) {
        removes.push(idx);
        continue;
      }
      newBlocks[idx] = html;
    }
    const toRemove = new Set();
    for (const idx of removes) {
      if (!Number.isInteger(idx) || !editableSet.has(idx) || idx >= blocks.length) continue;
      const f = extractFacts(blocks[idx]);
      if (f.links.length || f.mentions.size || f.numbers.size || idx === 0) {
        notes.push(`Абзац ${idx} содержит защищённые факты — удаление отклонено.`);
        continue;
      }
      toRemove.add(idx);
    }
    if (toRemove.size) newBlocks = newBlocks.filter((_, i) => !toRemove.has(i));
    if (rejectedOutside) notes.push(`Правки вне области редактирования отклонены: ${rejectedOutside}.`);
  }

  let candidate = joinBlocks(newBlocks);
  candidate = sanitizeTelegramHtml(candidate);

  // Protected-element verification
  const facts = compareFacts(currentHtml, candidate, [draft.brief || "", instruction]);
  if (facts.inventedNumbers.length) {
    return {
      ok: false,
      reason: `AI добавил непроверенные цифры (${facts.inventedNumbers.slice(0, 4).join(", ")}) — правка отклонена.`
    };
  }
  if (facts.missingLinks.length) {
    return { ok: false, reason: "Правка потеряла ссылку — отклонена, чтобы не сломать публикацию." };
  }
  if (facts.missingMentions.length) {
    return { ok: false, reason: `Правка потеряла ${facts.missingMentions.join(", ")} — отклонена.` };
  }
  if (plan.mode !== "full") {
    const before = extractFacts(currentHtml).numbers;
    const after = extractFacts(candidate).numbers;
    const lostNums = [...before].filter((n) => !after.has(n));
    if (lostNums.length) {
      return { ok: false, reason: `Правка удалила числовые показатели (${lostNums.slice(0, 4).join(", ")}) — отклонена.` };
    }
  }
  const lowerCandidate = plainText(candidate).toLowerCase();
  const lostNames = protectedEls.names.filter((n) => !lowerCandidate.includes(n.toLowerCase()));
  if (lostNames.length) {
    return { ok: false, reason: `Правка изменила защищённые названия/имена (${lostNames.slice(0, 3).join(", ")}) — отклонена.` };
  }
  const lostDates = protectedEls.dates.filter((d) => !plainText(candidate).includes(d));
  if (lostDates.length || protectedEls.contacts.some((c) => !plainText(candidate).includes(c))) {
    return { ok: false, reason: "Правка затронула даты или контакты — отклонена." };
  }

  // Local patch guarantee: blocks outside the editable scope must be identical
  if (plan.mode === "local" && newBlocks.length === blocks.length) {
    for (let i = 0; i < blocks.length; i++) {
      if (!editableSet.has(i) && newBlocks[i] !== blocks[i]) {
        return { ok: false, reason: "Внутренняя проверка: изменён блок вне области правки — отклонено." };
      }
    }
  }

  const verdict = validatePostHtml(candidate, { hasMedia });
  if (!verdict.ok) return { ok: false, reason: `Результат не прошёл проверку: ${verdict.errors[0]}` };

  const diff = diffBlocks(blocks, splitBlocks(candidate));
  if (diff.changes.length === 0) {
    return {
      ok: true,
      html: currentHtml,
      mode: plan.mode,
      scopeLabel: plan.scope.label,
      changes: [],
      unchanged: diff.unchanged,
      notes: [...notes, "Менять нечего — текст уже соответствует инструкции."],
      summary,
      usedAi
    };
  }

  return {
    ok: true,
    html: candidate,
    mode: plan.mode,
    scopeLabel: plan.scope.label,
    changes: diff.changes,
    unchanged: diff.unchanged,
    notes,
    summary,
    usedAi
  };
}

/** Expands a legacy EDIT_MODES / style key into patchPost parameters. */
export function patchParamsForMode(modeKey) {
  const mode = resolveEditMode(modeKey);
  if (!mode) return null;
  return {
    instruction: mode.prompt,
    forced: { mode: mode.edit || "style", scope: mode.scope || null },
    title: mode.title
  };
}
