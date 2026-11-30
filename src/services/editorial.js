/**
 * CXRNER EDITORIAL FORMATTING ENGINE
 *
 * - sanitizeTelegramHtml: converts stray Markdown, keeps only Telegram-supported tags,
 *   escapes special characters and balances tags.
 * - validatePostHtml: tag balance, URLs, Telegram limits (4096 text / 1024 caption), emoji discipline.
 * - extractFacts / compareFacts: guard that rewrites never lose links/@mentions or invent numbers.
 * - rewritePost: AI-assisted edit modes (format / livelier / style / headline / shorten / expand).
 *
 * Pure Workers-compatible code (no Node-only globals).
 */

import { generateReply } from "../ai/gemini.js";
import { CXRNER_BRAND_VOICE_PROFILE, buildBrandVoiceSystemPrompt } from "../ai/brand-voice.js";
import { validateHttpUrl } from "./link-parser.js";

export const TELEGRAM_TEXT_LIMIT = 4096;
export const TELEGRAM_CAPTION_LIMIT = 1024;

const ALLOWED_TAGS = new Set(["b", "i", "u", "s", "code", "pre", "blockquote", "a"]);
const TAG_ALIASES = { strong: "b", em: "i", ins: "u", strike: "s", del: "s" };
const KNOWN_TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?>/g;
const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;

/* -------------------------------------------------------------------------- */
/* Entities / text helpers                                                    */
/* -------------------------------------------------------------------------- */

function escapeTextNode(text = "") {
  return String(text)
    .replace(/&(?!(?:amp|lt|gt|quot|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function decodeEntities(text = "") {
  return String(text)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

/** Visible length as Telegram counts it (after entity parsing, without tags). */
export function visibleLength(html = "") {
  return [...decodeEntities(String(html).replace(/<[^>]+>/g, ""))].length;
}

export function plainText(html = "") {
  return decodeEntities(String(html).replace(/<[^>]+>/g, ""));
}

export function countEmoji(html = "") {
  return (plainText(html).match(EMOJI_RE) || []).length;
}

/* -------------------------------------------------------------------------- */
/* Markdown -> Telegram HTML (outside of existing tags)                       */
/* -------------------------------------------------------------------------- */

function convertStrayMarkdown(raw = "") {
  return String(raw)
    .replace(/^```[a-zA-Z]*\s*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|span|h[1-6]|ul|ol|li)(\s[^<>]*)?>/gi, (m) =>
      /^<\/(p|div|h[1-6]|li)/i.test(m) ? "\n" : ""
    )
    // [text](url)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    // # headings -> bold line
    .replace(/^[ \t]*#{1,6}[ \t]+(.+)$/gm, "<b>$1</b>")
    // **bold** / __bold__
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/__([^_\n]+)__/g, "<b>$1</b>")
    // *italic* (not bullets "* item") and _italic_ on word boundaries
    .replace(/(^|[\s(])\*(?!\s)([^*\n]+?)(?<!\s)\*(?=[\s.,!?:;)]|$)/g, "$1<i>$2</i>")
    .replace(/(^|[\s(])_(?!\s)([^_\n]+?)(?<!\s)_(?=[\s.,!?:;)]|$)/g, "$1<i>$2</i>")
    // `code`
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    // bullets "- item" / "* item" -> "• item"
    .replace(/^[ \t]*[-*][ \t]+(?=\S)/gm, "• ");
}

/* -------------------------------------------------------------------------- */
/* Sanitizer                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Produces Telegram-safe HTML: only supported tags, escaped special chars,
 * balanced and non-empty tags, validated href values.
 */
export function sanitizeTelegramHtml(raw = "") {
  const source = convertStrayMarkdown(raw);
  const out = [];
  const stack = []; // open tag names
  let last = 0;
  let m;
  KNOWN_TAG_RE.lastIndex = 0;

  const pushText = (t) => {
    if (t) out.push(escapeTextNode(t));
  };

  while ((m = KNOWN_TAG_RE.exec(source)) !== null) {
    pushText(source.slice(last, m.index));
    last = m.index + m[0].length;

    const full = m[0];
    let name = m[1].toLowerCase();
    name = TAG_ALIASES[name] || name;
    const closing = full.startsWith("</");
    if (!ALLOWED_TAGS.has(name)) continue; // drop unsupported tag, keep inner text

    if (!closing) {
      if (name === "a") {
        const href = (m[2] || "").match(/href\s*=\s*["']([^"']+)["']/i);
        const valid = href ? validateHttpUrl(decodeEntities(href[1])) : null;
        if (!valid) {
          stack.push("a-invalid");
          continue;
        }
        stack.push("a");
        out.push(`<a href="${valid.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">`);
      } else {
        stack.push(name);
        out.push(`<${name}>`);
      }
    } else {
      const wanted = name === "a" ? ["a", "a-invalid"] : [name];
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (wanted.includes(stack[i])) {
          idx = i;
          break;
        }
      }
      if (idx === -1) continue; // stray closing tag
      // close nested tags that were left open, then close target
      while (stack.length - 1 > idx) {
        const inner = stack.pop();
        if (inner !== "a-invalid") out.push(`</${inner}>`);
      }
      const closed = stack.pop();
      if (closed !== "a-invalid") out.push(`</${closed}>`);
    }
  }
  pushText(source.slice(last));
  while (stack.length) {
    const t = stack.pop();
    if (t !== "a-invalid") out.push(`</${t}>`);
  }

  return out
    .join("")
    .replace(/<(b|i|u|s|code)>\s*<\/\1>/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Facts guard                                                                */
/* -------------------------------------------------------------------------- */

export function extractLinks(html = "") {
  const urls = new Set();
  for (const m of String(html).matchAll(/href\s*=\s*"([^"]+)"/gi)) {
    urls.add(decodeEntities(m[1]));
  }
  for (const m of String(plainText(html)).matchAll(/https?:\/\/[^\s<>"')]+/g)) {
    urls.add(m[0].replace(/[.,;:!?]+$/, ""));
  }
  return [...urls];
}

export function extractFacts(html = "") {
  const text = plainText(html)
    // drop list numbering like "1. " / "2) " at line start
    .replace(/^\s*\d+[.)]\s+/gm, "");
  const withoutUrls = text.replace(/https?:\/\/\S+/g, " ");
  const numbers = new Set(
    (withoutUrls.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(",", "."))
  );
  const mentions = new Set((withoutUrls.match(/@[A-Za-z0-9_]{4,}/g) || []).map((x) => x.toLowerCase()));
  return { links: extractLinks(html), numbers, mentions };
}

/**
 * Compares a rewrite against its source of truth.
 * - missingLinks / missingMentions: must be repaired.
 * - inventedNumbers: numbers that appear in neither the original nor extra source texts.
 */
export function compareFacts(originalHtml, nextHtml, extraSources = []) {
  const a = extractFacts(originalHtml);
  const b = extractFacts(nextHtml);
  const known = new Set(a.numbers);
  for (const src of extraSources) for (const n of extractFacts(src).numbers) known.add(n);

  const normUrl = (u) => u.replace(/\/+$/, "");
  const nextLinks = new Set(b.links.map(normUrl));
  return {
    missingLinks: a.links.filter((u) => !nextLinks.has(normUrl(u))),
    missingMentions: [...a.mentions].filter((x) => !b.mentions.has(x)),
    inventedNumbers: [...b.numbers].filter((n) => !known.has(n))
  };
}

/* -------------------------------------------------------------------------- */
/* Validator                                                                  */
/* -------------------------------------------------------------------------- */

const CLICHE_RE = new RegExp(
  CXRNER_BRAND_VOICE_PROFILE.bannedCliches.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  "i"
);

/**
 * @returns {{ok:boolean, errors:string[], warnings:string[], length:number, limit:number, emoji:number, links:string[]}}
 */
export function validatePostHtml(html = "", { hasMedia = false } = {}) {
  const errors = [];
  const warnings = [];
  const text = String(html || "");
  const limit = hasMedia ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_TEXT_LIMIT;
  const length = visibleLength(text);

  if (!plainText(text).trim()) errors.push("Текст публикации пуст.");

  // Structural check: sanitize() must be a no-op on valid HTML
  const maskHref = (h) => h.replace(/href="[^"]*"/g, 'href=""');
  if (text.trim() && maskHref(sanitizeTelegramHtml(text)) !== maskHref(text.trim())) {
    errors.push("HTML-разметка содержит ошибки (незакрытые/неподдерживаемые теги или неэкранированные символы).");
  }

  for (const m of text.matchAll(/<a\s+href="([^"]*)"/gi)) {
    if (!validateHttpUrl(decodeEntities(m[1]))) errors.push(`Некорректная ссылка: ${m[1].slice(0, 60)}`);
  }

  if (length > limit) {
    errors.push(
      hasMedia
        ? `Подпись к фото ${length}/${limit} симв. — Telegram не принимает такую длину. Нажми «✂️ Сократить» или убери обложку.`
        : `Текст ${length}/${limit} симв. — превышает лимит Telegram. Нажми «✂️ Сократить».`
    );
  } else if (length > limit * 0.92) {
    warnings.push(`Текст близок к лимиту Telegram (${length}/${limit}).`);
  }

  const emoji = countEmoji(text);
  if (emoji > 8) warnings.push(`Слишком много эмодзи (${emoji}).`);
  if (new RegExp(`(?:${EMOJI_RE.source}\\s*){3,}`, "u").test(plainText(text))) {
    warnings.push("Несколько эмодзи подряд — лучше оставить один.");
  }
  if (/\*\*|^#{1,6}\s|__/m.test(plainText(text))) warnings.push("В тексте остались Markdown-символы.");
  if (CLICHE_RE.test(plainText(text))) warnings.push("Найден шаблонный оборот — перепиши живее.");
  if (extractLinks(text).length === 0) warnings.push("В посте нет ссылки.");

  return { ok: errors.length === 0, errors, warnings, length, limit, emoji, links: extractLinks(text) };
}

export function formatValidationLine(v) {
  if (v.ok && v.warnings.length === 0) return `✅ Проверка: разметка валидна · ${v.length}/${v.limit} симв.`;
  const parts = [...v.errors.map((e) => `⛔ ${e}`), ...v.warnings.map((w) => `⚠️ ${w}`)];
  return [`${v.ok ? "⚠️" : "⛔"} Проверка · ${v.length}/${v.limit} симв.`, ...parts.map((p) => escForNote(p))].join("\n");
}

function escForNote(s) {
  return escapeTextNode(s);
}

/* -------------------------------------------------------------------------- */
/* Deterministic auto-format (no AI required)                                 */
/* -------------------------------------------------------------------------- */

/** Ensures bold headline, clean spacing and sanitized markup without changing wording. */
export function autoFormatPost(html = "") {
  let text = sanitizeTelegramHtml(html);
  const lines = text.split("\n");
  const first = lines[0] || "";
  if (first && !/^\s*(?:\p{Extended_Pictographic}\uFE0F?\s*)?<b>/u.test(first) && visibleLength(first) <= 120) {
    lines[0] = `<b>${first.replace(/<\/?b>/g, "")}</b>`;
  }
  text = lines.join("\n").replace(/\n{3,}/g, "\n\n");
  return sanitizeTelegramHtml(text);
}

/* -------------------------------------------------------------------------- */
/* Editorial rules & per-format layouts                                       */
/* -------------------------------------------------------------------------- */

export const EDITORIAL_RULES = [
  "ОФОРМЛЕНИЕ (Telegram HTML): <b> — заголовки и ключевые акценты, <i> — короткие дополнительные акценты, <a href> — релизы/артисты/сервисы, <code> — только технические данные (BPM, тональность, ISRC и т.п.). Никакого Markdown.",
  "ЭМОДЗИ: максимум 1 в заголовке, максимум 1 перед важным пунктом списка; смысловые (🎧 релиз, 🔥 дроп, 🏆 достижение, 📅 дата, 🎁 приз, 📩 заявка); никогда не в каждом предложении, без детских/случайных комбинаций, без рекламной перегруженности.",
  "СТРУКТУРА: сильный заголовок → короткий вводный абзац (1–2 строки) → логические блоки с выразительными подзаголовками → короткие абзацы (1–3 строки) → понятный призыв к действию. Разделители используй редко и только когда они помогают (пустая строка важнее линий).",
  "ГОЛОС: современное музыкальное медиа, уверенно и живо; без канцелярита, без пафоса, без повторов одной мысли, без штампов вроде «рады представить», «уникальная атмосфера», «не оставит равнодушным».",
  "ФАКТЫ: не выдумывай названия, имена, жанры, цифры, даты, достижения, призы и обещания. Используй только то, что есть во входных данных. Все ссылки и @упоминания сохраняй.",
  "ПОДПИСЬ: фирменная подпись «CXRNER MUSIC» (можно со ссылкой на @cxrnermusic) — только когда уместна, не обязательна в каждом посте.",
  "Структура НЕ должна быть одинаковым шаблоном — подстраивай её под тип публикации."
].join("\n");

export const EDITORIAL_LAYOUTS = {
  friday_drop:
    "Пятничный дроп: цепляющий заголовок с датой/пятницей → 1 строка-заход → нумерованный или маркированный список «<b>Артист — Трек</b> · короткая характеристика звука» со ссылкой у каждого трека → финальный вопрос к аудитории.",
  release:
    "Анонс релиза: заголовок «Артист — Название» → 2–3 предложения про звук и настроение (только из данных) → блок «о релизе» (жанр, дата, если известны) → ссылка на прослушивание → один естественный CTA.",
  artist_intro:
    "Промо артиста: заголовок с ником → кто это и какой у него звук (только факты из данных) → «с чего начать» с лучшей ссылкой → ссылки на профили → CTA поддержать/подписаться.",
  congrats:
    "Поздравление артиста: тёплый, но сдержанный заголовок → за что именно поздравляем (только реальный факт) → 1–2 строки про работу артиста → короткое финальное слово от команды.",
  stream_results:
    "Результаты недели: заголовок с периодом → короткий итог одной строкой → компактный список только подтверждённых цифр и треков → вывод и CTA.",
  news:
    "Новость лейбла: заголовок-суть → что произошло в 1–2 строках → блок «Что это значит для артистов» списком → куда писать/что делать дальше.",
  announce:
    "Объявление: самое важное в первой строке → чёткий список правил/сроков → контакт для вопросов. Минимум эмодзи, максимум ясности.",
  contest:
    "Конкурс: заголовок → суть в 1 строке → блок «Призы» → блок «Как участвовать» шагами → дата итогов жирным → CTA.",
  demo_battle:
    "DEMO BATTLE: драйвовый заголовок → формат отбора → блок «Правила подачи» → как проходит голосование и когда → награда → CTA отправить демо.",
  sample_battle:
    "Sample Challenge: заголовок-вызов → условия (сэмпл, жанр/BPM, если указаны) → куда сдавать → дедлайн жирным → награда → CTA.",
  artist_story:
    "Сторителлинг: цепляющая первая строка → короткие абзацы без списков → один акцент курсивом → мягкий финал со ссылкой.",
  case_review:
    "Кейс: задача → что сделали → результат (только реальный) → как подать трек.",
  edu: "Мини-гайд: заголовок-проблема → 3–5 пунктов с подзаголовками → одна главная мысль курсивом → CTA сохранить/переслать.",
  artist_invite:
    "Набор артистов: заголовок → кого ищем → условия списком (только реальные) → CTA отправить демо в @moder_cxrner_bot.",
  best_comp:
    "Подборка: заголовок с настроением → 1 строка-заход → список треков со ссылками → CTA сохранить пост.",
  poll_post: "Опрос: короткий вопрос-заголовок → 1–2 строки контекста → варианты ответа списком → CTA проголосовать."
};

export function layoutHintFor(formatId = "") {
  return EDITORIAL_LAYOUTS[formatId] || "";
}

/* -------------------------------------------------------------------------- */
/* AI rewrite modes                                                           */
/* -------------------------------------------------------------------------- */

export const STYLE_PRESETS = {
  editorial: { icon: "📰", title: "Журнальный", prompt: "Сдержанный редакторский стиль музыкального медиа: точные формулировки, чистая иерархия, минимум эмодзи." },
  club: { icon: "🌑", title: "Клубный", prompt: "Плотный ночной клубный тон: короткие рубленые фразы, энергия, образы звука; без фамильярности и рекламности." },
  story: { icon: "🎙", title: "Сторителлинг", prompt: "Повествовательный тон: короткие абзацы, живая подача, меньше списков, один сильный образ." },
  clean: { icon: "▫️", title: "Минимализм", prompt: "Максимально лаконично: заголовок, 2–4 строки сути, ссылка, без лишних блоков и украшений." },
  news: { icon: "⚡", title: "Новостной", prompt: "Информационный тон: суть в первой строке, факты списком, без эмоциональных оценок." }
};

export const EDIT_MODES = {
  fmt: {
    title: "Улучшить оформление",
    prompt:
      "Улучши ТОЛЬКО оформление: расставь иерархию (жирный заголовок, подзаголовки, короткие абзацы), аккуратные маркеры, 1 уместный эмодзи в заголовке и не более 1 перед важными пунктами, курсив для коротких акцентов, <code> только для технических данных. Формулировки меняй минимально."
  },
  live: {
    title: "Сделать текст живее",
    prompt:
      "Перепиши текст живее и современнее: убери канцелярит и шаблонные фразы, сократи повторы, добавь ритм. Структуру и факты сохрани."
  },
  hl: {
    title: "Усилить заголовок",
    prompt:
      "Усиль ТОЛЬКО заголовок (первую строку): точнее, ярче, без кликбейта и выдумок, формат «Артист — Название» сохраняй, если он есть. Остальной текст верни без изменений, символ в символ."
  },
  short: {
    title: "Сократить",
    prompt:
      "Сократи пост примерно на треть: убери повторы и воду, сохрани заголовок, ключевые факты, даты, цифры и ВСЕ ссылки. Структуру упрости."
  },
  more: {
    title: "Добавить подробностей",
    prompt:
      "Добавь подробностей ТОЛЬКО из источника фактов (исходные данные ниже): раскрой звук, контекст, условия. Если фактов нет — не добавляй ничего нового, лишь аккуратнее раскрой уже сказанное. Не выдумывай цифры, имена и достижения."
  }
};

function resolveMode(modeKey = "") {
  if (EDIT_MODES[modeKey]) return { key: modeKey, ...EDIT_MODES[modeKey] };
  if (modeKey.startsWith("st_")) {
    const style = STYLE_PRESETS[modeKey.slice(3)];
    if (style) {
      return {
        key: modeKey,
        title: `Стиль: ${style.title}`,
        prompt: `Измени подачу в стиле «${style.title}»: ${style.prompt} Факты, ссылки, цифры и @упоминания сохрани без изменений.`
      };
    }
  }
  return null;
}

export function isValidEditMode(modeKey = "") {
  return Boolean(resolveMode(modeKey));
}

export function getEditModeTitle(modeKey = "") {
  return resolveMode(modeKey)?.title || "Редактирование";
}

function stripAiEnvelope(reply = "") {
  let t = String(reply || "").trim();
  const m = t.match(/===POST===([\s\S]*)$/i);
  if (m) t = m[1];
  return t.replace(/^===+\w*===+\s*/gm, "").trim();
}

/** Re-appends links/mentions lost in a rewrite. */
function repairLostFacts(html, missingLinks, missingMentions) {
  let out = html;
  if (missingLinks.length) {
    const block = missingLinks.map((u) => `🔗 <a href="${u.replace(/&/g, "&amp;")}">Слушать / открыть</a>`).join("\n");
    out = `${out}\n\n${block}`;
  }
  if (missingMentions.length) {
    out = `${out}\n\n${missingMentions.join(" ")}`;
  }
  return sanitizeTelegramHtml(out);
}

/**
 * Rewrites a draft post according to the selected mode.
 * Never throws: returns { ok:false, reason } and leaves the caller to keep the original.
 *
 * @returns {Promise<{ok:true, html:string, notes:string[], usedAi:boolean}|{ok:false, reason:string}>}
 */
export async function rewritePost({ draft, modeKey, env, userId, hasMedia = false }) {
  const mode = resolveMode(modeKey);
  if (!mode) return { ok: false, reason: "Неизвестный режим редактирования." };

  const original = sanitizeTelegramHtml(draft.text || "");
  if (!original) return { ok: false, reason: "В черновике нет текста." };

  const limit = hasMedia ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_TEXT_LIMIT;
  const layout = layoutHintFor(draft.templateKey);
  const prompt = [
    `Задача редактуры: ${mode.prompt}`,
    layout ? `Рекомендуемая структура для этого типа поста:\n${layout}` : "",
    `Лимит: не более ${limit} видимых символов (с учётом разметки Telegram).`,
    draft.brief ? `Источник фактов (единственная правда):\n${String(draft.brief).slice(0, 1500)}` : "",
    `Текущий пост (Telegram HTML):\n${original}`,
    "",
    "Верни ТОЛЬКО готовый текст поста в Telegram HTML, без пояснений, без markdown, без блоков кода."
  ]
    .filter(Boolean)
    .join("\n\n");

  let aiHtml = "";
  let usedAi = true;
  try {
    const reply = await generateReply(prompt, env, {
      userId,
      systemInstructionOverride: buildBrandVoiceSystemPrompt(
        `Ты редактор Telegram-канала. ${EDITORIAL_RULES}`
      ),
      temperature: mode.key === "hl" || mode.key === "fmt" ? 0.5 : 0.7,
      maxOutputTokens: 1400,
      skipHistory: true,
      isInternalTask: true
    });
    // generateReply reports provider failures as "⚠️ ..." strings instead of throwing
    aiHtml = String(reply || "").trim().startsWith("⚠️") ? "" : sanitizeTelegramHtml(stripAiEnvelope(reply));
  } catch {
    aiHtml = "";
  }

  // Formatting mode degrades gracefully to deterministic formatting without AI.
  if (!aiHtml) {
    if (mode.key === "fmt") {
      usedAi = false;
      aiHtml = autoFormatPost(original);
    } else {
      return { ok: false, reason: "AI сейчас недоступен — текст не изменён." };
    }
  }

  const notes = [];
  let candidate = aiHtml;

  // Headline mode: body must stay byte-identical, only the first line may change.
  if (mode.key === "hl") {
    const newFirst = candidate.split("\n")[0].trim();
    const rest = original.split("\n").slice(1).join("\n");
    const first = /^\s*<b>/.test(newFirst) || /<b>/.test(newFirst) ? newFirst : `<b>${newFirst}</b>`;
    candidate = sanitizeTelegramHtml(`${first}\n${rest}`);
  }

  const facts = compareFacts(original, candidate, [draft.brief || ""]);
  if (facts.inventedNumbers.length) {
    return {
      ok: false,
      reason: `AI добавил непроверенные цифры (${facts.inventedNumbers.slice(0, 4).join(", ")}) — правка отклонена, текст не изменён.`
    };
  }
  if (facts.missingLinks.length || facts.missingMentions.length) {
    candidate = repairLostFacts(candidate, facts.missingLinks, facts.missingMentions);
    notes.push("Потерянные ссылки/упоминания восстановлены автоматически.");
  }

  let verdict = validatePostHtml(candidate, { hasMedia });
  if (!verdict.ok) {
    // Last resort: deterministic cleanup
    candidate = autoFormatPost(candidate);
    verdict = validatePostHtml(candidate, { hasMedia });
  }
  if (!verdict.ok) {
    return { ok: false, reason: `Результат не прошёл проверку: ${verdict.errors[0]}` };
  }
  if (candidate === original) notes.push("Текст уже в хорошей форме — изменений нет.");
  return { ok: true, html: candidate, notes, usedAi };
}
