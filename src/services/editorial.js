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

import { CXRNER_BRAND_VOICE_PROFILE } from "../ai/brand-voice.js";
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

/**
 * Renders a free-form AI answer as safe Telegram HTML for a chat message:
 * converts stray Markdown, balances tags and never exceeds Telegram's message limit
 * (cut at a paragraph/sentence boundary, never mid-tag).
 */
export function formatAiAnswerHtml(raw = "", { limit = 3600 } = {}) {
  let source = String(raw || "").trim();
  if (!source) return "";
  let html = sanitizeTelegramHtml(source);
  if (visibleLength(html) <= limit) return html;

  // Cut the *source* (so tags are re-balanced by the sanitizer) at a natural boundary.
  let cut = source.slice(0, limit);
  const boundary = Math.max(cut.lastIndexOf("\n\n"), cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
  if (boundary > limit * 0.5) cut = cut.slice(0, boundary + 1);
  html = sanitizeTelegramHtml(cut);
  while (visibleLength(html) > limit && cut.length > 200) {
    cut = cut.slice(0, Math.floor(cut.length * 0.9));
    html = sanitizeTelegramHtml(cut);
  }
  return `${html}\n\n<i>…ответ сокращён. Напишите «продолжай», чтобы получить остальное.</i>`;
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
  "ОФОРМЛЕНИЕ (Telegram HTML): <b> — заголовки и ключевые акценты, <i> — короткие дополнительные акценты, <blockquote> — стильная карточка для главных тезисов/списков/условий, <a href> — кликабельные ссылки, <code> — только технические данные. Никакого Markdown.",
  "ЭМОДЗИ: максимум 1 в заголовке, максимум 1 перед важным пунктом списка; смысловые (🎧 релиз, 🔥 дроп, 🏆 достижение, 📅 дата, 🎁 приз, 📩 заявка); никогда не в каждом предложении, без детских/случайных комбинаций, без рекламной перегруженности.",
  "СТРУКТУРА: сильный заголовок → короткий вводный абзац (1–2 строки) → ключевые пункты в <blockquote> или логических блоках → короткие абзацы (1–3 строки) → понятный призыв к действию. Разделители используй редко и только когда они помогают (пустая строка важнее линий).",
  "ГОЛОС: современное музыкальное медиа, уверенно и живо; без канцелярита, без пафоса, без повторов одной мысли, без штампов вроде «рады представить», «уникальная атмосфера», «не оставит равнодушным».",
  "ФАКТЫ: не выдумывай названия, имена, жанры, цифры, даты, достижения, призы и обещания. Используй только то, что есть во входных данных. Все ссылки и @упоминания сохраняй.",
  "ПОДПИСЬ: фирменная подпись «CXRNER MUSIC» (можно со ссылкой на @cxrnermusic) — только когда уместна, не обязательна в каждом посте.",
  "Структура НЕ должна быть одинаковым шаблоном — подстраивай её под тип публикации."
].join("\n");

export const NODERA_EDITORIAL_RULES = [
  "ОФОРМЛЕНИЕ (Telegram HTML): <b> — заголовки, цифры и ключевые акценты, <i> — мягкие акценты, <blockquote> — стильная карточка-цитата для ключевых пунктов, условий, преимуществ или итогов (3–5 коротких строк), <a href> — аккуратные кликабельные ссылки. Никакого Markdown (** или #).",
  "ЭМОДЗИ: 1 выразительный эмодзи в заголовке и по 1 смысловому эмодзи в начале строк внутри <blockquote>; без визуального мусора и перегруза.",
  "СТРУКТУРА (премиальный Telegram-формат): цепляющая первая строка (<b>Заголовок</b> — суть в 1–2 строки) → компактная карточка <blockquote> с жирными акцентами и фактами → 1 короткий вывод или понятный CTA.",
  "ГОЛОС: живой, уверенный и современный, строго под профиль и аудиторию проекта; без канцелярита, воды и штампов вроде «рады представить» или «уникальное предложение».",
  "ФАКТЫ: используй только проверенные данные из брифа и памяти проекта. Никогда не выдумывай цифры, даты, скидки, имена и ссылки. Все ссылки и @упоминания сохраняй точно."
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
    edit: "style",
    prompt:
      "Улучши ТОЛЬКО оформление: расставь иерархию (жирный заголовок, подзаголовки, короткие абзацы), аккуратные маркеры, 1 уместный эмодзи в заголовке и не более 1 перед важными пунктами, курсив для коротких акцентов, <code> только для технических данных. Формулировки меняй минимально."
  },
  live: {
    title: "Сделать текст живее",
    edit: "style",
    prompt:
      "Перепиши текст живее и современнее: убери канцелярит и шаблонные фразы, сократи повторы, добавь ритм. Структуру и факты сохрани."
  },
  hl: {
    title: "Усилить заголовок",
    edit: "local",
    scope: "headline",
    prompt:
      "Усиль ТОЛЬКО заголовок (первую строку): точнее, ярче, без кликбейта и выдумок, формат «Артист — Название» сохраняй, если он есть. Остальной текст верни без изменений, символ в символ."
  },
  short: {
    title: "Сократить",
    edit: "style",
    prompt:
      "Сократи пост примерно на треть: убери повторы и воду, сохрани заголовок, ключевые факты, даты, цифры и ВСЕ ссылки. Структуру упрости."
  },
  more: {
    title: "Добавить подробностей",
    edit: "style",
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
        edit: "style",
        title: `Стиль: ${style.title}`,
        prompt: `Измени подачу в стиле «${style.title}»: ${style.prompt} Факты, ссылки, цифры и @упоминания сохрани без изменений.`
      };
    }
  }
  return null;
}

export function resolveEditMode(modeKey = "") {
  return resolveMode(modeKey);
}

export function isValidEditMode(modeKey = "") {
  return Boolean(resolveMode(modeKey));
}

export function getEditModeTitle(modeKey = "") {
  return resolveMode(modeKey)?.title || "Редактирование";
}
