import { buildBrandVoiceSystemPrompt, CONTENT_FORMATS } from "../ai/brand-voice.js";
import { generateReply } from "../ai/gemini.js";
import {
  channelBadgeIcon,
  evaluateChannelReadiness,
  formatConnectionStatus,
  getChannelByKey,
  getDefaultChannel,
  getUnifiedPublishHistory,
  hasDraftBeenSentToChannel,
  listChannels,
  recordChannelPublicationEvent,
  setDefaultChannelConfig,
  upsertChannelConfig
} from "./channels.js";
import {
  EDIT_MODES,
  EDITORIAL_RULES,
  STYLE_PRESETS,
  compareFacts,
  formatValidationLine,
  getEditModeTitle,
  isValidEditMode,
  layoutHintFor,
  rewritePost,
  sanitizeTelegramHtml,
  validatePostHtml,
  visibleLength
} from "./editorial.js";
import { fetchUnifiedReleases } from "./cxrner.js";
import {
  analyzeMusicLink,
  extractUrls,
  recommendFormatForLink,
  validateHttpUrl
} from "./link-parser.js";
import {
  checkRateLimit,
  consumeIdempotencyKey,
  isOwner
} from "../security/access.js";
import {
  clearActiveFlow,
  deleteDraft,
  getDraft,
  getSession,
  listDraftsForUser,
  navigateTo,
  recordEvent,
  recordGeneration,
  saveDraft,
  setActiveFlow
} from "../state/store.js";
import {
  answerCallbackQuery,
  buildPublishedPostUrl,
  editMessageText,
  formatTelegramChannelError,
  sendChatAction,
  sendMessage,
  sendPhoto,
  verifyBotChannelAccess
} from "../telegram/api.js";
import {
  btn,
  contentPreviewKeyboard,
  contentPublishConfirmKeyboard,
  contentStudioKeyboard,
  inlineKeyboard,
  navRow,
  urlBtn
} from "../ui/keyboards.js";
import { esc, renderCard, renderHeader, renderKeyValues } from "../ui/theme.js";
import { generateShortId, stripHtml, truncate } from "../utils/format.js";

// Backward-compatible alias + full 16 formats registry
export const POST_TEMPLATES = {
  ...CONTENT_FORMATS,
  friday: CONTENT_FORMATS.friday_drop,
  weekly: CONTENT_FORMATS.stream_results,
  promo: CONTENT_FORMATS.artist_intro
};

export const CONTENT_SYSTEM_INSTRUCTION = buildBrandVoiceSystemPrompt(
  `Создавай готовые публикации для Telegram-канала @cxrnermusic с идеальной Telegram HTML-разметкой.\n${EDITORIAL_RULES}`
);

/**
 * Sanitizes AI output to ensure only valid Telegram HTML tags remain,
 * converting stray Markdown (**bold**) if the model emitted any.
 */
export function normalizeTelegramPostHtml(raw = "") {
  return sanitizeTelegramHtml(raw);
}

function parseHeadlinesAndPost(aiRaw = "", fallbackUrl = "") {
  const raw = String(aiRaw || "").trim();
  const headlines = [];

  const hlBlockMatch = raw.match(/===HEADLINES===([\s\S]*?)===POST===([\s\S]*)$/i);
  let postPart = raw;

  if (hlBlockMatch) {
    const hlLines = hlBlockMatch[1]
      .split("\n")
      .map((l) => l.replace(/^\d+[.)]\s*/, "").trim())
      .filter(Boolean);
    headlines.push(...hlLines.slice(0, 3));
    postPart = hlBlockMatch[2].trim();
  }

  let normalizedPost = normalizeTelegramPostHtml(postPart);

  // Ensure the primary link is present if provided and not already linked
  if (fallbackUrl && !normalizedPost.includes(fallbackUrl)) {
    normalizedPost = `${normalizedPost}\n\n🔗 <a href="${fallbackUrl}">Слушать / Открыть релиз</a>`;
  }

  if (headlines.length === 0) {
    const firstLine = stripHtml(normalizedPost.split("\n")[0] || "").trim();
    if (firstLine) {
      headlines.push(
        firstLine,
        `🔥 ${firstLine.replace(/^[^\p{L}\p{N}]+/u, "")}`,
        `⚡ CXRNER MUSIC: ${firstLine.replace(/^[^\p{L}\p{N}]+/u, "")}`
      );
    }
  }

  return {
    headlines: headlines.slice(0, 3),
    postHtml: normalizedPost
  };
}

export async function generateStructuredPost({
  formatKey,
  brief,
  primaryUrl = "",
  extraInstruction = "",
  env,
  userId
}) {
  const tpl = POST_TEMPLATES[formatKey] || CONTENT_FORMATS.release;
  const prompt = [
    `Формат публикации: ${tpl.title} (#${tpl.num || 1}).`,
    `Задача: ${tpl.blueprint}`,
    ...(layoutHintFor(tpl.id || formatKey) ? [`Структура именно для этого типа поста (не используй один и тот же шаблон):\n${layoutHintFor(tpl.id || formatKey)}`] : []),
    `Проверенные входные данные:\n${brief}`,
    ...(primaryUrl ? [`Основная ссылка публикации (обязательно встрой кликабельно через <a href="${primaryUrl}">...</a>): ${primaryUrl}`] : []),
    ...(extraInstruction ? [`Дополнительные указания владельца:\n${extraInstruction}`] : []),
    "",
    "Верни ответ СТРОГО в двух секциях:",
    "===HEADLINES===",
    "1. Вариант заголовка 1",
    "2. Вариант заголовка 2",
    "3. Вариант заголовка 3",
    "===POST===",
    "Готовый текст поста в Telegram HTML-разметке (первая строка — лучший жирный заголовок <b>...</b>)."
  ].join("\n\n");

  const aiReply = await generateReply(prompt, env, {
    userId,
    systemInstructionOverride: CONTENT_SYSTEM_INSTRUCTION,
    temperature: 0.74,
    maxOutputTokens: 1400,
    skipHistory: true,
    isInternalTask: true
  });

  const parsed = parseHeadlinesAndPost(aiReply, primaryUrl);
  recordGeneration({
    userId: String(userId || ""),
    formatKey: tpl.id || formatKey,
    brief: truncate(brief, 180),
    primaryUrl
  });

  return parsed;
}

export async function buildContentHomeView(userId, env = {}) {
  const drafts = listDraftsForUser(userId);
  const [published, channels, defChannel] = await Promise.all([
    getUnifiedPublishHistory(env, userId, 20),
    listChannels(env, userId),
    getDefaultChannel(env, userId)
  ]);
  const basket = getSession(userId).fridayDropBasket || [];
  const mainCh = channels.find((c) => c.id === "main");
  const testCh = channels.find((c) => c.id === "test");

  return {
    text: [
      renderHeader("Контент и публикации", `AI Content Studio · По умолчанию: ${defChannel?.title || "CXRNER MUSIC"}`),
      renderCard([
        `📡 <b>Основной канал:</b> ${esc(mainCh?.title || "CXRNER MUSIC")} (${esc(mainCh?.chatId || "не задан")}) — ${esc(formatConnectionStatus(mainCh))}`,
        `🧪 <b>Тестовый канал:</b> ${esc(testCh?.title || "CXRNER TEST")} (${esc(testCh?.chatId || "не подключён")}) — ${esc(formatConnectionStatus(testCh))}`,
        `🔥 <b>Пятничный дроп:</b> в подборке <b>${basket.length}</b> трек(ов)`,
        `📝 <b>Черновики:</b> ${drafts.length} · <b>Опубликовано:</b> ${published.length}`
      ]),
      "Отправь ссылку на релиз прямо в чат или выбери инструмент студии:"
    ].join("\n"),
    replyMarkup: contentStudioKeyboard()
  };
}

export function buildAllFormatsView(page = 0) {
  const all = Object.values(CONTENT_FORMATS);
  const perPage = 8;
  const totalPages = Math.ceil(all.length / perPage);
  const p = Math.max(0, Math.min(page, totalPages - 1));
  const slice = all.slice(p * perPage, (p + 1) * perPage);

  const rows = [];
  for (let i = 0; i < slice.length; i += 2) {
    rows.push(
      slice.slice(i, i + 2).map((f) => btn(`${f.icon} ${f.shortTitle}`, `cs:new:${f.id}`))
    );
  }

  const pag = [];
  if (p > 0) pag.push(btn("⬅️ Форматы 1–8", `cs:formats:${p - 1}`));
  if (p + 1 < totalPages) pag.push(btn("Форматы 9–16 ➡️", `cs:formats:${p + 1}`));
  if (pag.length) rows.push(pag);
  rows.push(navRow("cs:home"));

  const listLines = slice.map((f) => `${f.num}. ${f.icon} <b>${esc(f.title)}</b>`);

  return {
    text: [
      renderHeader("16 форматов контента", `Выбор рубрики CXRNER MUSIC · Стр. ${p + 1}/${totalPages}`),
      renderCard(listLines),
      "Выбери формат публикации:"
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}

export function buildFridayDropBasketView(userId) {
  const basket = getSession(userId).fridayDropBasket || [];
  const lines =
    basket.length > 0
      ? basket.map(
          (item, i) =>
            `<b>${i + 1}. ${esc(item.artist || "Артист")} — ${esc(item.title || "Релиз")}</b>\n   🔗 ${esc(item.platform)}: <code>${esc(truncate(item.url, 48))}</code>`
        )
      : [
          "Корзина пятничного дропа пуста.",
          "Отправляй ссылки на релизы <b>по одной подряд или сразу списком</b> прямо в чат!"
        ];

  const rows = [];
  if (basket.length > 0) {
    rows.push([btn(`🔥 Сформировать пост дропа (${basket.length})`, "cs:friday:build")]);
    rows.push([btn("🧹 Очистить подборку", "cs:friday:clear")]);
  }
  rows.push([btn("⚡ Подтянуть релизы из каталога", "cs:auto:friday_drop")]);
  rows.push(navRow("cs:home"));

  return {
    text: [
      renderHeader("🔥 Пятничный дроп", "Сборщик единой релизной подборки недели"),
      renderCard(lines),
      "Кидай следующую ссылку в чат (можно с пометкой <code>Артист — Трек, жанр https://...</code>) или нажми <b>Сформировать пост дропа</b>:"
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}

export async function resolveDraftTargetChannel(draft, userId, env = {}) {
  if (draft?.targetChannelKey) {
    const chosen = await getChannelByKey(env, draft.targetChannelKey, userId);
    if (chosen) return chosen;
  }
  return getDefaultChannel(env, userId);
}

export async function buildChannelSelectionView(userId, env = {}, draftId = null, banner = "") {
  const channels = await listChannels(env, userId);
  const draft = draftId ? getDraft(draftId) : null;
  const currentTarget = draft
    ? await resolveDraftTargetChannel(draft, userId, env)
    : await getDefaultChannel(env, userId);
  const owner = isOwner(userId, env);

  const lines = channels.map((ch) => {
    const activeMark = currentTarget?.id === ch.id ? " 🟣 <b>[ВЫБРАН]</b>" : "";
    const labelPrefix =
      ch.id === "main"
        ? "📡 Основной канал"
        : ch.id === "test"
          ? "🧪 Тестовый канал"
          : `${channelBadgeIcon(ch)} Доп. канал`;
    const readiness = evaluateChannelReadiness(ch);
    return [
      `${labelPrefix} <b>${esc(ch.title)}</b>${activeMark}`,
      `   ▫️ Chat ID: <code>${esc(ch.chatId || "не подключён")}</code>`,
      `   ▫️ Статус: ${readiness.ready ? esc(formatConnectionStatus(ch)) : `🔴 Заблокирован — ${esc(readiness.reason)}`}`
    ].join("\n");
  });

  const rows = [];
  const mainCh = channels.find((c) => c.id === "main");
  const testCh = channels.find((c) => c.id === "test");

  if (mainCh) {
    const mark = currentTarget?.id === "main" ? "✅ " : "";
    rows.push([
      btn(
        `${mark}📡 Основной канал ${mainCh.title}`,
        draft ? `cs:ch:pick:main:${draft.id}` : "cs:ch:def:main"
      )
    ]);
  }
  if (testCh) {
    const mark = currentTarget?.id === "test" ? "✅ " : "";
    rows.push([
      btn(
        `${mark}🧪 Тестовый канал ${testCh.title}`,
        draft ? `cs:ch:pick:test:${draft.id}` : "cs:ch:def:test"
      )
    ]);
  }

  for (const extra of channels.filter((c) => c.id !== "main" && c.id !== "test")) {
    const mark = currentTarget?.id === extra.id ? "✅ " : "";
    rows.push([
      btn(
        `${mark}${channelBadgeIcon(extra)} ${truncate(extra.title, 26)}`,
        draft ? `cs:ch:pick:${extra.id}:${draft.id}` : `cs:ch:def:${extra.id}`
      )
    ]);
  }

  if (owner) {
    rows.push([btn("⚙️ Управление каналами (Owner Panel)", "own:ch")]);
  }

  if (draft) {
    if (owner && currentTarget && evaluateChannelReadiness(currentTarget).ready) {
      rows.push([
        btn(
          `${channelBadgeIcon(currentTarget)} Перейти к подтверждению (${truncate(currentTarget.title, 16)})`,
          `cs:pub:ask:${currentTarget.id}:${draft.id}`
        )
      ]);
    }
    rows.push([btn("⬅️ Назад к превью поста", `cs:prv:${draft.id}`)]);
  } else {
    rows.push(navRow("cs:home"));
  }

  return {
    text: [
      renderHeader(
        "📡 Выбор канала публикации",
        draft ? "Content Studio · Маршрут для текущего поста" : "Content Studio · Активные каналы лейбла"
      ),
      ...(banner ? [banner] : []),
      renderCard(lines),
      "Если канал не подключён или выключен, публикация в него автоматически блокируется."
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}

export async function buildDraftPreviewScreen(draft, userId, env = {}) {
  const tpl = POST_TEMPLATES[draft.templateKey] || CONTENT_FORMATS.release;
  const owner = isOwner(userId, env);
  const hasMedia = Boolean(draft.photoFileId || draft.coverUrl);
  const targetChannel = await resolveDraftTargetChannel(draft, userId, env);

  const statusBadge =
    draft.status === "published"
      ? "🟢 Опубликовано в основной"
      : draft.status === "tested"
        ? "🧪 Проверено в тестовом"
        : "🟡 Черновик (ждёт подтверждения)";

  const metaBadges = [
    statusBadge,
    hasMedia ? "🖼 С обложкой" : "📝 Текстовый пост",
    ...(draft.platform ? [`🎵 ${draft.platform}`] : [])
  ].join(" · ");

  const channelLine = targetChannel
    ? `${channelBadgeIcon(targetChannel)} <b>Активный канал:</b> ${esc(targetChannel.title)} (<code>${esc(targetChannel.chatId || "не задан")}</code>)${draft.channelLocked ? " 🔒" : ""}`
    : "📡 <b>Активный канал:</b> не выбран";

  const safeText = sanitizeTelegramHtml(draft.text || "");
  const verdict = validatePostHtml(safeText, { hasMedia });
  const bodyForScreen =
    visibleLength(safeText) > 3200
      ? `<i>Текст слишком длинный для встроенного экрана (${visibleLength(safeText)} симв.). Нажми «👁 Предпросмотр», чтобы увидеть реальное сообщение.</i>`
      : safeText;

  return {
    text: [
      renderHeader(`Предпросмотр · ${tpl.title}`, metaBadges),
      bodyForScreen,
      "━━━━━━━━━━━━━━━━━━━━",
      `<i>${formatValidationLine(verdict)}</i>`,
      channelLine,
      hasMedia
        ? "<i>🖼 Обложка прикреплена (нажми «👁 Предпросмотр» для проверки реального фото-поста или «🖼 Изображение» для замены).</i>"
        : "<i>Отредактируй текст, прикрепи обложку или выбери канал отправки кнопками ниже:</i>"
    ].join("\n"),
    replyMarkup: contentPreviewKeyboard(draft.id, {
      isOwnerUser: owner,
      targetChannel,
      canUndo: Boolean(draft.prevText)
    })
  };
}

export function buildDraftDesignView(draft) {
  const headlines = Array.isArray(draft.headlines) ? draft.headlines : [];
  const hasMedia = Boolean(draft.photoFileId || draft.coverUrl);

  const hlLines =
    headlines.length > 0
      ? headlines.map((h, i) => `<b>${i + 1}.</b> ${esc(h)}`)
      : ["Варианты заголовков не заданы."];

  const hlButtons = headlines.map((_, i) => btn(`Заголовок #${i + 1}`, `cs:hl:${i}:${draft.id}`));
  const rows = [];
  if (hlButtons.length > 0) rows.push(hlButtons);
  rows.push([
    btn("🖼 Загрузить / URL обложки", `cs:img:${draft.id}`),
    ...(hasMedia ? [btn("🗑 Убрать обложку", `cs:imgrm:${draft.id}`)] : [])
  ]);
  rows.push([btn("⬅️ Назад к публикации", `cs:prv:${draft.id}`)]);

  return {
    text: [
      renderHeader("🎨 Дизайн и заголовки", "Настройка визуала и первой строки поста"),
      `<b>Обложка:</b> ${hasMedia ? "🟢 Прикреплена" : "⚪ Не прикреплена"}`,
      "",
      "<b>Альтернативные варианты заголовка:</b>",
      renderCard(hlLines),
      "Выбери заголовок в 1 клик или прикрепи обложку (можно прислать фото прямо в чат):"
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}

function applyHeadlineChoice(draft, idx) {
  const chosen = draft.headlines?.[idx];
  if (!chosen) return draft;
  const lines = String(draft.text || "").split("\n");
  lines[0] = `<b>${esc(stripHtml(chosen))}</b>`;
  return saveDraft({ ...draft, text: lines.join("\n"), status: "draft" });
}

/**
 * Handles 1 or more music links sent by the user (either from [Создать пост по ссылке],
 * [Пятничный дроп] collector, or directly pasted in chat).
 */
export async function handleIncomingMusicLinks({
  userId,
  chatId,
  text,
  urls,
  mode = "auto", // "auto" | "friday_collector"
  env,
  sendMessageFn
}) {
  const session = getSession(userId);

  // Friday Drop collector mode: append validated links to basket
  if (mode === "friday_collector") {
    const waitMsg = await sendMessageFn(env, chatId, `🔍 Проверяю ссылк${urls.length > 1 ? "и" : "у"} для Пятничного дропа…`);
    const nonUrlHint = text.replace(/https?:\/\/[^\s]+/gi, "").replace(/^[\s—–-]+|[\s—–-]+$/g, "").trim();

    for (const u of urls) {
      const meta = await analyzeMusicLink(u, env);
      let artist = meta.artist;
      let title = meta.title;

      // Parse user-provided inline "Artist — Title" if metadata wasn't exposed by platform
      if ((!artist || !title) && nonUrlHint && urls.length === 1) {
        const parts = nonUrlHint.split(/\s+[-–—]\s+/);
        if (parts.length >= 2) {
          artist = artist || parts[0].trim();
          title = title || parts.slice(1).join(" — ").trim();
        } else {
          title = title || nonUrlHint;
        }
      }

      session.fridayDropBasket.push({
        url: meta.url,
        platform: meta.platform,
        artist: artist || "Уточнить артиста",
        title: title || "Уточнить название",
        genre: meta.genre || "",
        coverUrl: meta.coverUrl || "",
        needsHint: !artist || !title
      });
    }

    setActiveFlow(userId, { type: "friday_collector" });
    const view = buildFridayDropBasketView(userId);
    const missingNote = session.fridayDropBasket.some((i) => i.needsHint)
      ? "\n\n⚠️ <i>По одной из ссылок площадка скрыла название — при необходимости подпиши текстом при генерации или отправляй в формате <code>Артист — Трек https://...</code>.</i>"
      : "";
    await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text + missingNote, {
      replyMarkup: view.replyMarkup
    });
    return;
  }

  // Auto / Link-to-Post mode
  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await sendMessageFn(env, chatId, `⏳ Подожди ${rl.retryAfterSec} сек. перед новой генерацией.`);
    return;
  }

  const waitMsg = await sendMessageFn(
    env,
    chatId,
    "🔍 <b>Content Studio</b> · Анализирую ссылку и метаданные релиза…"
  );
  await sendChatAction(env, chatId, "typing");

  const extraNotes = text.replace(/https?:\/\/[^\s]+/gi, "").trim();

  // Multiple links in a single message -> auto-build Friday Drop / compilation
  if (urls.length >= 2) {
    const metas = await Promise.all(urls.slice(0, 10).map((u) => analyzeMusicLink(u, env)));
    const incomplete = metas.filter((m) => !m.isComplete);

    if (incomplete.length > 0 && extraNotes.length < 5) {
      setActiveFlow(userId, {
        type: "content_missing_meta",
        metas,
        formatKey: "friday_drop"
      });
      await editMessageText(
        env,
        chatId,
        waitMsg?.result?.message_id,
        [
          renderHeader("Уточни названия релизов", "Часть площадок скрыла метаданные"),
          `Проверено ссылок: <b>${metas.length}</b>, но для <b>${incomplete.length}</b> из них не удалось получить точное имя артиста и трека.`,
          "",
          "Я не выдумываю названия. Отправь список артистов и треков (по строкам), и я соберу единый пост со всеми твоими ссылками:"
        ].join("\n"),
        { replyMarkup: inlineKeyboard([navRow("cs:home")]) }
      );
      return;
    }

    const briefLines = metas.map(
      (m, i) =>
        `${i + 1}. ${m.artist || "Артист"} — ${m.title || "Трек"} | площадка: ${m.platform} | ссылка: ${m.url}${m.genre ? ` | жанр: ${m.genre}` : ""}`
    );
    if (extraNotes) briefLines.push(`\nКомментарий владельца:\n${extraNotes}`);

    const generated = await generateStructuredPost({
      formatKey: "friday_drop",
      brief: briefLines.join("\n"),
      env,
      userId
    });

    const firstCover = metas.find((m) => m.coverUrl)?.coverUrl || "";
    const draft = saveDraft({
      id: generateShortId("dr"),
      ownerId: String(userId),
      templateKey: "friday_drop",
      brief: briefLines.join("\n"),
      headlines: generated.headlines,
      text: generated.postHtml,
      primaryUrl: metas[0]?.url || "",
      coverUrl: firstCover,
      photoFileId: "",
      platform: "Мульти-подборка",
      status: "draft"
    });

    clearActiveFlow(userId);
    const view = await buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text, {
      replyMarkup: view.replyMarkup
    });
    return;
  }

  // Single link flow
  const meta = await analyzeMusicLink(urls[0], env);
  const formatKey = recommendFormatForLink(meta, 1);

  // Strict Anti-Hallucination check: if link metadata is unavailable and user gave no inline details, ask!
  if (!meta.isComplete && extraNotes.length < 4) {
    setActiveFlow(userId, {
      type: "content_missing_meta",
      metas: [meta],
      formatKey
    });

    await editMessageText(
      env,
      chatId,
      waitMsg?.result?.message_id,
      [
        renderHeader("Нужны данные по релизу", `${meta.platform} · Защита от выдумывания`),
        `Ссылка проверена: <code>${esc(truncate(meta.url, 60))}</code>`,
        `Не удалось автоматически прочитать: <b>${esc(meta.missingFields.join(", "))}</b>.`,
        "",
        "Напиши одной строкой <b>Артиста, Название и жанр/вайб</b> (например: <code>Neimeks — Paranoia Is Everywhere, дарк-фонк</code>), и я мгновенно соберу пост с этой ссылкой:"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("cs:home")]) }
    );
    return;
  }

  const structuredBrief = [
    `Платформа: ${meta.platform} (тип: ${meta.materialType})`,
    ...(meta.artist ? [`Артист: ${meta.artist}`] : []),
    ...(meta.title ? [`Название: ${meta.title}`] : []),
    ...(meta.genre ? [`Жанр: ${meta.genre}`] : []),
    ...(meta.releaseDate ? [`Дата релиза: ${meta.releaseDate}`] : []),
    ...(meta.description ? [`Описание со страницы: ${meta.description}`] : []),
    ...(extraNotes ? [`Дополнительная информация от владельца: ${extraNotes}`] : [])
  ].join("\n");

  await editMessageText(
    env,
    chatId,
    waitMsg?.result?.message_id,
    `⚡ <b>Content Studio</b> · Формат: <b>${esc(POST_TEMPLATES[formatKey].title)}</b> · Пишу пост в стиле CXRNER MUSIC…`
  );

  const generated = await generateStructuredPost({
    formatKey,
    brief: structuredBrief,
    primaryUrl: meta.url,
    env,
    userId
  });

  const draft = saveDraft({
    id: generateShortId("dr"),
    ownerId: String(userId),
    templateKey: formatKey,
    brief: structuredBrief,
    headlines: generated.headlines,
    text: generated.postHtml,
    primaryUrl: meta.url,
    coverUrl: meta.coverUrl || "",
    photoFileId: "",
    platform: meta.platform,
    status: "draft"
  });

  clearActiveFlow(userId);
  recordEvent("content_link_post", `${meta.platform}: ${meta.artist || ""} ${meta.title || ""}`.trim(), userId);

  const view = await buildDraftPreviewScreen(draft, userId, env);
  await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text, {
    replyMarkup: view.replyMarkup
  });
}

function parseChannelAndDraftId(rawSuffix = "") {
  const parts = String(rawSuffix || "").split(":");
  if (parts.length >= 2) {
    return {
      explicitChannelKey: parts[0],
      draftId: parts.slice(1).join(":")
    };
  }
  return {
    explicitChannelKey: null,
    draftId: parts[0] || ""
  };
}

export async function handleContentCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "cs:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "cs:home");
    await answerCallbackQuery(env, queryId);
    const view = await buildContentHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Content Studio Channel Selection Screen (standalone & per-draft)
  if (data === "cs:channels") {
    clearActiveFlow(userId);
    navigateTo(userId, "cs:channels");
    await answerCallbackQuery(env, queryId);
    const view = await buildChannelSelectionView(userId, env, null);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:ch:def:")) {
    if (!isOwner(userId, env)) {
      await answerCallbackQuery(env, queryId, "⛔ Смена канала по умолчанию доступна только владельцу.", true);
      return;
    }
    const chKey = data.slice("cs:ch:def:".length);
    const target = await getChannelByKey(env, chKey, userId);
    const readiness = evaluateChannelReadiness(target);
    if (!readiness.ready) {
      await answerCallbackQuery(env, queryId, "⛔ Канал не подключён", true);
      const blockedView = await buildChannelSelectionView(
        userId,
        env,
        null,
        renderCard([
          `⛔ <b>Нельзя выбрать «${esc(target?.title || chKey)}» по умолчанию:</b>`,
          esc(readiness.reason)
        ])
      );
      await editMessageText(env, chatId, messageId, blockedView.text, { replyMarkup: blockedView.replyMarkup });
      return;
    }

    await setDefaultChannelConfig(env, userId, chKey);
    await answerCallbackQuery(env, queryId, `⭐ По умолчанию: ${target.title}`);
    const view = await buildChannelSelectionView(
      userId,
      env,
      null,
      renderCard([`🟢 Активный канал по умолчанию переключён на <b>${esc(target.title)}</b> (<code>${esc(target.chatId)}</code>).`])
    );
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:ch:sel:")) {
    const draftId = data.slice("cs:ch:sel:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    await answerCallbackQuery(env, queryId, "Выбор канала публикации");
    const view = await buildChannelSelectionView(userId, env, draft.id);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:ch:pick:")) {
    const { explicitChannelKey, draftId } = parseChannelAndDraftId(data.slice("cs:ch:pick:".length));
    const draft = getDraft(draftId);
    if (!draft || !explicitChannelKey) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    const channel = await getChannelByKey(env, explicitChannelKey, userId);
    const readiness = evaluateChannelReadiness(channel);
    if (!readiness.ready) {
      await answerCallbackQuery(env, queryId, "⛔ Канал не подключён", true);
      const view = await buildChannelSelectionView(
        userId,
        env,
        draft.id,
        renderCard([
          `⛔ <b>Публикация в «${esc(channel?.title || explicitChannelKey)}» заблокирована:</b>`,
          esc(readiness.reason),
          ...(isOwner(userId, env) ? ["Нажми <b>⚙️ Управление каналами</b> ниже, чтобы указать chat_id и включить канал."] : [])
        ])
      );
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }

    const updated = saveDraft({
      ...draft,
      targetChannelKey: channel.id,
      channelLocked: true,
      pendingConfirmChannelKey: null,
      pendingConfirmChatId: null
    });
    await answerCallbackQuery(env, queryId, `Выбран канал: ${channel.title}`);
    const view = await buildChannelSelectionView(
      userId,
      env,
      updated.id,
      renderCard([
        `✅ <b>Для этого поста выбран канал:</b> ${channelBadgeIcon(channel)} <b>${esc(channel.title)}</b> (<code>${esc(channel.chatId)}</code>)`,
        "Случайная отправка в другой канал заблокирована."
      ])
    );
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Promote from Test channel to Main channel after verifying test post
  if (data.startsWith("cs:ch:prom:")) {
    if (!isOwner(userId, env)) {
      await answerCallbackQuery(env, queryId, "⛔ Только владелец может публиковать посты.", true);
      return;
    }
    const draftId = data.slice("cs:ch:prom:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    saveDraft({
      ...draft,
      targetChannelKey: "main",
      channelLocked: true,
      pendingConfirmChannelKey: null,
      pendingConfirmChatId: null
    });
    // Delegate directly into main confirmation gate
    return handleContentCallback({
      queryId,
      userId,
      chatId,
      messageId,
      data: `cs:pub:ask:main:${draft.id}`,
      env
    });
  }

  if (data === "cs:link") {
    setActiveFlow(userId, { type: "content_link" });
    await answerCallbackQuery(env, queryId, "Отправь ссылку на релиз");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("🔗 Пост по ссылке", "Автоанализ релиза / артиста / клипа"),
        "Отправь ссылку на любой музыкальный материал:",
        renderCard([
          "• Spotify · Яндекс Музыка · VK Music · Apple Music",
          "• SoundCloud · YouTube · YouTube Music · Deezer",
          "• CXRNER LINK · BandLink и другие смарт-ссылки"
        ]),
        "<i>Можно добавить пару слов от себя рядом со ссылкой. Если площадка закроет метаданные — я уточню недостающие поля и ничего не выдумаю.</i>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("cs:home")]) }
    );
    return;
  }

  if (data === "cs:friday") {
    setActiveFlow(userId, { type: "friday_collector" });
    navigateTo(userId, "cs:friday");
    await answerCallbackQuery(env, queryId, "Режим сборки Пятничного дропа");
    const view = buildFridayDropBasketView(userId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "cs:friday:clear") {
    getSession(userId).fridayDropBasket = [];
    await answerCallbackQuery(env, queryId, "🧹 Список очищен");
    const view = buildFridayDropBasketView(userId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "cs:friday:build") {
    const basket = getSession(userId).fridayDropBasket || [];
    if (basket.length === 0) {
      await answerCallbackQuery(env, queryId, "Сначала добавь хотя бы 1 ссылку", true);
      return;
    }
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Собираю Пятничный дроп…");
    await editMessageText(env, chatId, messageId, "🔥 <b>Content Studio</b> · Собираю единую подборку Пятничного дропа и проверяю ссылки…");
    await sendChatAction(env, chatId, "typing");

    const brief = basket
      .map(
        (it, idx) =>
          `${idx + 1}. ${it.artist} — ${it.title}${it.genre ? ` (${it.genre})` : ""} | Платформа: ${it.platform} | Проверенная ссылка: ${it.url}`
      )
      .join("\n");

    const generated = await generateStructuredPost({
      formatKey: "friday_drop",
      brief,
      env,
      userId
    });

    const firstCover = basket.find((i) => i.coverUrl)?.coverUrl || "";
    const draft = saveDraft({
      id: generateShortId("dr"),
      ownerId: String(userId),
      templateKey: "friday_drop",
      brief,
      headlines: generated.headlines,
      text: generated.postHtml,
      primaryUrl: basket[0]?.url || "",
      coverUrl: firstCover,
      photoFileId: "",
      platform: `Пятничный дроп (${basket.length} релиз.)`,
      status: "draft"
    });

    getSession(userId).fridayDropBasket = [];
    clearActiveFlow(userId);

    const view = await buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:formats:")) {
    const page = Number(data.slice("cs:formats:".length)) || 0;
    await answerCallbackQuery(env, queryId);
    const view = buildAllFormatsView(page);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "cs:drafts") {
    const drafts = listDraftsForUser(userId).slice(0, 7);
    const rows = drafts.map((d) => {
      const tpl = POST_TEMPLATES[d.templateKey] || CONTENT_FORMATS.release;
      return [btn(`${tpl.icon} ${truncate(stripHtml(d.text).replace(/\s+/g, " "), 28)}`, `cs:prv:${d.id}`)];
    });
    rows.push(navRow("cs:home"));

    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Черновики публикаций", `Активных черновиков: ${drafts.length}`),
        drafts.length > 0 ? "Выбери черновик для редактирования или публикации:" : "Черновиков пока нет."
      ].join("\n"),
      { replyMarkup: inlineKeyboard(rows) }
    );
    return;
  }

  if (data === "cs:history") {
    const history = await getUnifiedPublishHistory(env, userId, 10);
    const lines =
      history.length > 0
        ? history.map((p, idx) => {
            const chIcon = p.channelType === "test" ? "🧪" : "📡";
            const chLabel = p.channelTitle || p.channelId || "Канал";
            return `<b>${idx + 1}.</b> <code>${esc(String(p.publishedAt || "").slice(0, 16).replace("T", " "))}</code> · ${chIcon} <b>${esc(chLabel)}</b>\n   ${esc(truncate(stripHtml(p.text || "").replace(/\s+/g, " "), 52))}${p.postUrl ? ` · <a href="${esc(p.postUrl)}">Открыть пост</a>` : ""}`;
          })
        : ["Публикаций через Content Studio пока не зафиксировано."];

    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader("История публикаций", `Записей в журнале: ${history.length}`), renderCard(lines)].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("cs:home")]) }
    );
    return;
  }

  if (data.startsWith("cs:new:")) {
    const rawKey = data.slice("cs:new:".length);
    if (rawKey === "friday" || rawKey === "friday_drop") {
      setActiveFlow(userId, { type: "friday_collector" });
      await answerCallbackQuery(env, queryId, "Пятничный дроп");
      const view = buildFridayDropBasketView(userId);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }

    const tpl = POST_TEMPLATES[rawKey];
    if (!tpl) {
      await answerCallbackQuery(env, queryId, "Формат не найден");
      return;
    }

    setActiveFlow(userId, { type: "content_brief", templateKey: tpl.id || rawKey });
    const extraButtons = [];
    if (rawKey === "release") {
      extraButtons.push([btn("⚡ Взять свежий релиз из каталога", "cs:auto:release")]);
    }
    extraButtons.push(navRow("cs:home"));

    await answerCallbackQuery(env, queryId, tpl.title);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(`${tpl.icon} ${tpl.title}`, "Content Studio · Ввод фактуры"),
        esc(tpl.hint),
        "",
        "<i>Отправь ссылку или детали обычным сообщением:</i>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard(extraButtons) }
    );
    return;
  }

  if (data.startsWith("cs:auto:")) {
    const templateKey = data.slice("cs:auto:".length);
    await answerCallbackQuery(env, queryId, "Беру релизы из каталога…");
    const { items } = await fetchUnifiedReleases(env);
    const approved = items
      .filter((r) => r.status === "approved")
      .slice(0, templateKey.startsWith("friday") ? 4 : 1);

    if (approved.length === 0) {
      await editMessageText(
        env,
        chatId,
        messageId,
        [renderHeader("Каталог пуст", "Content Studio"), "Отправь ссылку или детали релиза текстом."].join("\n"),
        { replyMarkup: inlineKeyboard([navRow("cs:home")]) }
      );
      return;
    }

    const autoBrief = approved
      .map(
        (r) =>
          `${r.artist} — ${r.title} (жанр: ${r.genre}${r.smartLink ? `, ссылка: ${r.smartLink}` : ""}${r.upc ? `, UPC: ${r.upc}` : ""})`
      )
      .join("\n");

    clearActiveFlow(userId);
    await editMessageText(env, chatId, messageId, "⚡ <b>Content Studio</b> · Генерирую публикацию…");
    await sendChatAction(env, chatId, "typing");

    const normKey = templateKey.startsWith("friday") ? "friday_drop" : "release";
    const primaryUrl = approved[0]?.smartLink || "";
    const generated = await generateStructuredPost({
      formatKey: normKey,
      brief: autoBrief,
      primaryUrl,
      env,
      userId
    });

    const draft = saveDraft({
      id: generateShortId("dr"),
      ownerId: String(userId),
      templateKey: normKey,
      brief: autoBrief,
      headlines: generated.headlines,
      text: generated.postHtml,
      primaryUrl,
      coverUrl: "",
      photoFileId: "",
      status: "draft"
    });

    const view = await buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:prv:")) {
    const draftId = data.slice("cs:prv:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик устарел или удалён", true);
      const view = await buildContentHomeView(userId, env);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }
    clearActiveFlow(userId);
    const targetChannel = await resolveDraftTargetChannel(draft, userId, env);
    const media = draft.photoFileId || draft.coverUrl;
    if (media) {
      const previewText = sanitizeTelegramHtml(draft.text || "");
      const capCheck = validatePostHtml(previewText, { hasMedia: true });
      if (!capCheck.ok) {
        await answerCallbackQuery(env, queryId, "⚠️ Подпись к фото не проходит проверку Telegram", true);
        const view = await buildDraftPreviewScreen(draft, userId, env);
        await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
        return;
      }
      await answerCallbackQuery(env, queryId, "Отправляю превью с обложкой…");
      await sendPhoto(env, chatId, media, previewText, {
        replyMarkup: contentPreviewKeyboard(draft.id, {
          isOwnerUser: isOwner(userId, env),
          targetChannel,
          canUndo: Boolean(draft.prevText)
        })
      });
      return;
    }

    await answerCallbackQuery(env, queryId, "Предпросмотр");
    const view = await buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:dsn:")) {
    const draftId = data.slice("cs:dsn:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    await answerCallbackQuery(env, queryId, "Дизайн и заголовки");
    const view = buildDraftDesignView(draft);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:hl:")) {
    const parts = data.split(":");
    const idx = Number(parts[2]) || 0;
    const draftId = parts.slice(3).join(":");
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    const updated = applyHeadlineChoice(draft, idx);
    await answerCallbackQuery(env, queryId, `Выбран заголовок #${idx + 1}`);
    const view = await buildDraftPreviewScreen(updated, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:img:")) {
    const draftId = data.slice("cs:img:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    setActiveFlow(userId, { type: "content_image", draftId });
    const hasMedia = Boolean(draft.photoFileId || draft.coverUrl);
    await answerCallbackQuery(env, queryId, "Отправь фото или ссылку");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("🖼 Изображение публикации", "Content Studio · Замена обложки"),
        `Текущий статус: ${hasMedia ? "🟢 Обложка прикреплена" : "⚪ Без обложки"}`,
        "",
        "Отправь прямо сюда <b>картинку/фотографию</b> (сжатым фото Telegram) ИЛИ прямую <code>https://...</code> ссылку на обложку:"
      ].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          ...(hasMedia ? [[btn("🗑 Убрать текущую обложку", `cs:imgrm:${draft.id}`)]] : []),
          [btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]
        ])
      }
    );
    return;
  }

  if (data.startsWith("cs:imgrm:")) {
    const draftId = data.slice("cs:imgrm:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    const updated = saveDraft({ ...draft, coverUrl: "", photoFileId: "" });
    await answerCallbackQuery(env, queryId, "Обложка убрана");
    const view = await buildDraftPreviewScreen(updated, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:lnk:")) {
    const draftId = data.slice("cs:lnk:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    setActiveFlow(userId, { type: "content_link_edit", draftId });
    await answerCallbackQuery(env, queryId, "Отправь новую ссылку");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("🔗 Изменить ссылку", "Content Studio"),
        draft.primaryUrl ? `Текущая ссылка: <code>${esc(draft.primaryUrl)}</code>\n` : "",
        "Отправь новый URL (например, смарт-ссылку CXRNER LINK или площадку):"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]]) }
    );
    return;
  }

  if (data.startsWith("cs:ed:")) {
    const rest = data.slice("cs:ed:".length);
    const [action, ...parts] = rest.split(":");
    const draftIdFromParts = parts[parts.length - 1];
    const draft = getDraft(draftIdFromParts);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    if (action === "sty") {
      await answerCallbackQuery(env, queryId);
      const rows = Object.entries(STYLE_PRESETS).map(([key, st]) => [
        btn(`${st.icon} ${st.title}`, `cs:ed:do:st_${key}:${draft.id}`)
      ]);
      rows.push([btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]);
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Изменить стиль", "Факты и ссылки сохраняются"),
          "Выбери подачу — содержание поста не изменится, только тон и оформление:"
        ].join("\n"),
        { replyMarkup: inlineKeyboard(rows) }
      );
      return;
    }

    if (action === "undo") {
      if (!draft.prevText) {
        await answerCallbackQuery(env, queryId, "Нечего откатывать", true);
        return;
      }
      const restored = saveDraft({
        ...draft,
        text: draft.prevText,
        prevText: null,
        status: "draft",
        pendingConfirmChannelKey: null,
        pendingConfirmChatId: null
      });
      await answerCallbackQuery(env, queryId, "↩️ Возвращён предыдущий текст");
      const view = await buildDraftPreviewScreen(restored, userId, env);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }

    if (action === "do") {
      const modeKey = parts[0];
      if (!isValidEditMode(modeKey)) {
        await answerCallbackQuery(env, queryId, "Неизвестный режим", true);
        return;
      }
      const rl = checkRateLimit(userId, "ai");
      if (!rl.allowed) {
        await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
        return;
      }
      await answerCallbackQuery(env, queryId, `${getEditModeTitle(modeKey)}…`);
      await editMessageText(
        env,
        chatId,
        messageId,
        `✨ <b>Editorial Engine</b> · ${esc(getEditModeTitle(modeKey))}…`
      );
      await sendChatAction(env, chatId, "typing");

      const hasMedia = Boolean(draft.photoFileId || draft.coverUrl);
      const result = await rewritePost({ draft, modeKey, env, userId, hasMedia });

      let current = draft;
      let banner = "";
      if (result.ok && result.html !== sanitizeTelegramHtml(draft.text || "")) {
        current = saveDraft({
          ...draft,
          prevText: draft.text,
          text: result.html,
          status: "draft",
          pendingConfirmChannelKey: null,
          pendingConfirmChatId: null
        });
        banner = `✅ ${getEditModeTitle(modeKey)}: готово${result.usedAi ? "" : " (локальное оформление)"}. ${result.notes.join(" ")}`;
      } else if (result.ok) {
        banner = `ℹ️ ${result.notes.join(" ") || "Изменений нет."}`;
      } else {
        banner = `⚠️ ${result.reason}`;
      }

      const view = await buildDraftPreviewScreen(current, userId, env);
      await editMessageText(env, chatId, messageId, `<b>${esc(banner)}</b>\n\n${view.text}`.slice(0, 4096), {
        replyMarkup: view.replyMarkup
      });
      return;
    }

    await answerCallbackQuery(env, queryId);
    return;
  }

  if (data.startsWith("cs:edt:")) {
    const draftId = data.slice("cs:edt:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    setActiveFlow(userId, { type: "content_edit", draftId });
    await answerCallbackQuery(env, queryId, "Изменение текста");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("✏️ Редактировать текст", "Content Studio"),
        "1️⃣ <b>Правка через AI:</b> напиши, что поменять (например: <i>«сделай короче, усиль акцент на дарк-звук»</i>).",
        "2️⃣ <b>Свой готовый текст:</b> начни сообщение со знака <code>=</code> и вставь полный текст поста."
      ].join("\n"),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]]) }
    );
    return;
  }

  if (data.startsWith("cs:reg:")) {
    const draftId = data.slice("cs:reg:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Генерирую другой вариант…");
    await editMessageText(env, chatId, messageId, "🔄 <b>Content Studio</b> · Пишу альтернативный вариант в фирменном стиле…");
    await sendChatAction(env, chatId, "typing");

    const generated = await generateStructuredPost({
      formatKey: draft.templateKey,
      brief: draft.brief,
      primaryUrl: draft.primaryUrl || "",
      extraInstruction: "Напиши другой вариант с новым углом подачи, другим ритмом фраз и новыми заголовками.",
      env,
      userId
    });

    const updated = saveDraft({
      ...draft,
      headlines: generated.headlines,
      text: generated.postHtml,
      status: "draft",
      pendingConfirmChannelKey: null,
      pendingConfirmChatId: null
    });
    const view = await buildDraftPreviewScreen(updated, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:cpy:")) {
    const draftId = data.slice("cs:cpy:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    await answerCallbackQuery(env, queryId, "📋 Готово для копирования");
    await sendMessage(
      env,
      chatId,
      `📋 <b>Текст поста для копирования:</b>\n\n<pre>${esc(stripHtml(draft.text))}</pre>`,
      { replyMarkup: inlineKeyboard([[btn("👁 Вернуться к превью", `cs:prv:${draft.id}`)]]) }
    );
    return;
  }

  if (data.startsWith("cs:del:")) {
    const draftId = data.slice("cs:del:".length);
    deleteDraft(draftId);
    clearActiveFlow(userId);
    await answerCallbackQuery(env, queryId, "❌ Публикация отменена");
    const view = await buildContentHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Step 1 of Publish: Mandatory Owner Confirmation Gate + Channel Lock & Readiness Checks
  if (data.startsWith("cs:pub:ask:")) {
    if (!isOwner(userId, env)) {
      await answerCallbackQuery(env, queryId, "⛔ Публикация разрешена только владельцу.", true);
      return;
    }

    const { explicitChannelKey, draftId } = parseChannelAndDraftId(data.slice("cs:pub:ask:".length));
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    const activeSelected = await resolveDraftTargetChannel(draft, userId, env);
    const requestedChannel = explicitChannelKey
      ? await getChannelByKey(env, explicitChannelKey, userId)
      : activeSelected;

    // Cross-Channel Mismatch Guard:
    // If Owner explicitly selected/locked a channel in "📡 Выбрать канал" (e.g. test),
    // block direct clicks on the opposite channel button (e.g. main) until explicitly switched!
    if (
      draft.channelLocked &&
      explicitChannelKey &&
      draft.targetChannelKey &&
      draft.targetChannelKey !== explicitChannelKey
    ) {
      const lockedCh = await getChannelByKey(env, draft.targetChannelKey, userId);
      await answerCallbackQuery(
        env,
        queryId,
        `⛔ Выбран канал «${lockedCh?.title || draft.targetChannelKey}»!`,
        true
      );
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("⛔ Защита от публикации не в тот канал", "Safety Gate · Content Studio"),
          `Для этого поста в меню выбора канала закреплён контур <b>${esc(lockedCh?.title || draft.targetChannelKey)}</b> (<code>${esc(lockedCh?.chatId || "")}</code>), а нажата отправка в <b>${esc(requestedChannel?.title || explicitChannelKey)}</b>.`,
          "",
          "Публикация заблокирована, чтобы исключить случайное попадание тестового поста в основной канал (и наоборот). Переключи целевой канал явно:"
        ].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            [btn("📡 Переключить в «Выбрать канал»", `cs:ch:sel:${draft.id}`)],
            [btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]
          ])
        }
      );
      return;
    }

    // Channel Readiness Check (connected + enabled + valid chat_id)
    const readiness = evaluateChannelReadiness(requestedChannel);
    if (!readiness.ready) {
      await answerCallbackQuery(env, queryId, "⛔ Канал не подключён", true);
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("⛔ Канал недоступен для публикации", requestedChannel?.title || "Канал"),
          `🔴 ${esc(readiness.reason)}`,
          "",
          "Настрой <code>chat_id</code> канала в Панели владельца или выбери другой подключённый канал:"
        ].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            ...(requestedChannel ? [[btn("⚙️ Подключить этот канал", `own:ch:id:${requestedChannel.id}`)]] : []),
            [btn("📡 Выбрать другой канал", `cs:ch:sel:${draft.id}`)],
            [btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]
          ])
        }
      );
      return;
    }

    // Duplicate send check per (draft, channel)
    if (await hasDraftBeenSentToChannel(env, userId, draft.id, requestedChannel.id)) {
      await answerCallbackQuery(
        env,
        queryId,
        `✅ Этот пост уже отправлен в «${requestedChannel.title}»`,
        true
      );
      return;
    }

    // Lock pending confirmation strictly to this exact channel & chatId
    saveDraft({
      ...draft,
      targetChannelKey: requestedChannel.id,
      pendingConfirmChannelKey: requestedChannel.id,
      pendingConfirmChatId: requestedChannel.chatId
    });

    const hasMedia = Boolean(draft.photoFileId || draft.coverUrl);
    const contourLabel =
      requestedChannel.type === "test" ? "🧪 ТЕСТОВЫЙ КАНАЛ" : "🚀 ОСНОВНОЙ КАНАЛ";

    await answerCallbackQuery(env, queryId, "Подтверди публикацию");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(
          "Подтверждение публикации",
          `${contourLabel} · ${requestedChannel.title} (${requestedChannel.chatId})`
        ),
        renderCard([
          renderKeyValues([
            ["Контур", contourLabel],
            ["Название канала", `<b>${esc(requestedChannel.title)}</b>`],
            ["Telegram chat_id", `<code>${esc(requestedChannel.chatId)}</code>`],
            ["Формат медиа", hasMedia ? "🖼 Обложка + HTML-текст" : "📝 HTML-текст"]
          ])
        ]),
        "⚠️ <b>Проверь финальную версию перед отправкой:</b>",
        "",
        draft.text,
        "━━━━━━━━━━━━━━━━━━━━",
        `Подтверждаешь отправку поста в <b>${esc(requestedChannel.title)}</b> (<code>${esc(requestedChannel.chatId)}</code>)?`
      ].join("\n"),
      {
        replyMarkup: contentPublishConfirmKeyboard(draft.id, requestedChannel.id, {
          channelType: requestedChannel.type
        })
      }
    );
    return;
  }

  // Step 2 of Publish: Confirmed Owner Execution + Pre-Send Bot Access Check + Post URL Report
  if (data.startsWith("cs:pub:ok:")) {
    if (!isOwner(userId, env)) {
      await answerCallbackQuery(env, queryId, "⛔ Только владелец может публиковать посты.", true);
      return;
    }

    const { explicitChannelKey, draftId } = parseChannelAndDraftId(data.slice("cs:pub:ok:".length));
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    const resolvedKey = explicitChannelKey || draft.pendingConfirmChannelKey || draft.targetChannelKey || "main";
    const targetChannel = await getChannelByKey(env, resolvedKey, userId);

    // Strict Anti-Bypass & Cross-Channel Mismatch Guard:
    // Publication MUST match the exact channel & chat_id shown on the Confirmation Gate!
    if (
      !targetChannel ||
      !draft.pendingConfirmChannelKey ||
      draft.pendingConfirmChannelKey !== targetChannel.id ||
      (draft.channelLocked && draft.targetChannelKey && draft.targetChannelKey !== targetChannel.id) ||
      (draft.pendingConfirmChatId && draft.pendingConfirmChatId !== targetChannel.chatId)
    ) {
      await answerCallbackQuery(
        env,
        queryId,
        "⛔ Требуется явное подтверждение для выбранного канала!",
        true
      );
      const view = await buildDraftPreviewScreen(draft, userId, env);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }

    const readiness = evaluateChannelReadiness(targetChannel);
    if (!readiness.ready) {
      await answerCallbackQuery(env, queryId, "⛔ Канал не подключён или выключен", true);
      return;
    }

    // Duplicate send guard (both persistent D1/store history and idempotency lock)
    const alreadySent = await hasDraftBeenSentToChannel(env, userId, draft.id, targetChannel.id);
    if (alreadySent || !consumeIdempotencyKey(`publish:${draft.id}:${targetChannel.id}`)) {
      await answerCallbackQuery(
        env,
        queryId,
        `✅ Этот пост уже отправлен в «${targetChannel.title}»`,
        true
      );
      return;
    }

    const pubRl = checkRateLimit(userId, "publish");
    if (!pubRl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${pubRl.retryAfterSec} сек.`, true);
      return;
    }

    // Pre-flight check: verify bot availability & admin posting rights in target channel BEFORE sending!
    const preflight = await verifyBotChannelAccess(env, targetChannel.chatId);
    if (!preflight.ok) {
      await upsertChannelConfig(env, userId, {
        id: targetChannel.id,
        connectionStatus: "error",
        lastError: preflight.reason
      });
      await answerCallbackQuery(env, queryId, "⛔ Бот не имеет доступа к каналу", true);
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Ошибка доступа к каналу", `${targetChannel.title} (${targetChannel.chatId})`),
          `🔴 <b>Отправка остановлена до публикации:</b> ${esc(preflight.reason)}`,
          "",
          `Добавь бота в администраторы канала <b>${esc(targetChannel.title)}</b> с правом публикации сообщений и повтори попытку.`
        ].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            [btn("🔍 Проверить подключение", `own:ch:chk:${targetChannel.id}`)],
            [btn("📡 Выбрать другой канал", `cs:ch:sel:${draft.id}`)],
            [btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]
          ])
        }
      );
      return;
    }

    const channelChatId = targetChannel.chatId;
    const media = draft.photoFileId || draft.coverUrl;

    // Editorial validation: tags, escaping, URLs, Telegram limits (text 4096 / caption 1024)
    const publishText = sanitizeTelegramHtml(draft.text || "");
    const publishCheck = validatePostHtml(publishText, { hasMedia: Boolean(media) });
    if (!publishCheck.ok) {
      await answerCallbackQuery(env, queryId, "⛔ Пост не прошёл проверку оформления", true);
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Публикация остановлена", "Проверка оформления"),
          ...publishCheck.errors.map((e) => `⛔ ${esc(e)}`),
          "",
          "Исправь пост (✂️ Сократить / ✨ Улучшить оформление / ✏️ Редактировать) и повтори публикацию."
        ].join("\n"),
        { replyMarkup: inlineKeyboard([[btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]]) }
      );
      return;
    }

    try {
      const sendRes = media
        ? await sendPhoto(env, channelChatId, media, publishText, {
            parseMode: "HTML",
            disablePreview: false
          })
        : await sendMessage(env, channelChatId, publishText, {
            parseMode: "HTML",
            disablePreview: false
          });

      const postUrl = buildPublishedPostUrl(channelChatId, sendRes);
      const sentMsgId = sendRes?.result?.message_id || "";
      const isTestChannel = targetChannel.type === "test";

      await upsertChannelConfig(env, userId, {
        id: targetChannel.id,
        connectionStatus: "connected",
        lastError: ""
      });

      saveDraft({
        ...draft,
        status: isTestChannel ? "tested" : "published",
        postUrl: postUrl || draft.postUrl || null,
        publishedAt: new Date().toISOString(),
        pendingConfirmChannelKey: null,
        pendingConfirmChatId: null
      });

      await recordChannelPublicationEvent(env, userId, {
        draftId: draft.id,
        channel: targetChannel,
        formatKey: draft.templateKey,
        postUrl: postUrl || "",
        messageId: sentMsgId,
        hasMedia: Boolean(media),
        text: draft.text
      });

      recordEvent(
        isTestChannel ? "channel_publish_test" : "channel_publish_main",
        `Published ${draft.templateKey} -> ${targetChannel.title} (${postUrl || channelChatId})`,
        userId
      );

      const resultButtons = [];
      if (postUrl) {
        resultButtons.push([urlBtn("↗️ Открыть пост в канале", postUrl)]);
      }
      if (isTestChannel) {
        resultButtons.push([
          btn("🚀 Опубликовать в основной канал CXRNER MUSIC", `cs:ch:prom:${draft.id}`)
        ]);
        resultButtons.push([btn("✏️ Доработать черновик", `cs:prv:${draft.id}`)]);
      }
      resultButtons.push([
        btn("📝 Новый пост", "cs:home"),
        btn("📢 История", "cs:history")
      ]);
      resultButtons.push([btn("🏠 Главное меню", "nav:home")]);

      await answerCallbackQuery(
        env,
        queryId,
        isTestChannel ? "🧪 Отправлено в тестовый канал!" : "🚀 Опубликовано в основной канал!"
      );
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader(
            isTestChannel ? "🧪 Отправлено в тестовый канал!" : "✅ Пост опубликован!",
            `${targetChannel.title} · ${channelChatId}`
          ),
          postUrl
            ? `🔗 <b>Ссылка на пост:</b> <a href="${esc(postUrl)}">${esc(postUrl)}</a>`
            : `Канал: <code>${esc(channelChatId)}</code>`,
          "",
          renderCard([
            `▫️ Контур: ${isTestChannel ? "Тестовый (проверка перед релизом)" : "Основной паблик лейбла"}`,
            `▫️ Канал: <b>${esc(targetChannel.title)}</b> (<code>${esc(channelChatId)}</code>)`,
            `▫️ Формат: ${esc((POST_TEMPLATES[draft.templateKey] || CONTENT_FORMATS.release).title)}`,
            `▫️ Медиа: ${media ? "С обложкой" : "Текст"}`,
            isTestChannel
              ? "▫️ <i>Проверь вёрстку в тестовом канале. Если всё отлично — нажми кнопку ниже для публикации в основной канал с подтверждением.</i>"
              : "▫️ Совет директора по маркетингу: закрепи первый комментарий с вопросом к слушателям для разгона реакций."
          ])
        ].join("\n"),
        { replyMarkup: inlineKeyboard(resultButtons) }
      );
    } catch (err) {
      const readableErr = formatTelegramChannelError(err);
      await answerCallbackQuery(env, queryId, "Ошибка отправки в канал", true);
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Ошибка публикации", `${targetChannel.title} (${channelChatId})`),
          `🔴 Не удалось отправить пост в <code>${esc(channelChatId)}</code>:`,
          `<code>${esc(truncate(readableErr, 220))}</code>`,
          "",
          `Проверь права администратора бота в канале <b>${esc(targetChannel.title)}</b>.`
        ].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            [btn("⚙️ Управление каналами", `own:ch:v:${targetChannel.id}`)],
            [btn("📡 Выбрать другой канал", `cs:ch:sel:${draft.id}`)],
            [btn("⬅️ Вернуться к превью", `cs:prv:${draft.id}`)]
          ])
        }
      );
    }
  }
}

handleContentCallback.renderScreen = async (screenName, userId, env) => {
  if (screenName === "cs:friday") return buildFridayDropBasketView(userId);
  if (screenName === "cs:channels") return buildChannelSelectionView(userId, env, null);
  return buildContentHomeView(userId, env);
};

export async function handleContentBriefFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  const urls = extractUrls(text);
  if (urls.length > 0) {
    await handleIncomingMusicLinks({
      userId,
      chatId,
      text,
      urls,
      mode: flow?.templateKey === "friday_drop" ? "friday_collector" : "auto",
      env,
      sendMessageFn
    });
    return;
  }

  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await sendMessageFn(env, chatId, `⏳ Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  clearActiveFlow(userId);
  const templateKey = flow?.templateKey || "release";
  const tpl = POST_TEMPLATES[templateKey] || CONTENT_FORMATS.release;
  recordEvent("content_generate", tpl.title, userId);

  const waitMsg = await sendMessageFn(
    env,
    chatId,
    `⚡ <b>Content Studio</b> · Создаю публикацию «${esc(tpl.title)}» в стиле CXRNER MUSIC…`
  );
  await sendChatAction(env, chatId, "typing");

  const generated = await generateStructuredPost({
    formatKey: templateKey,
    brief: text,
    env,
    userId
  });

  const draft = saveDraft({
    id: generateShortId("dr"),
    ownerId: String(userId),
    templateKey,
    brief: text,
    headlines: generated.headlines,
    text: generated.postHtml,
    primaryUrl: "",
    coverUrl: "",
    photoFileId: "",
    status: "draft"
  });

  const view = await buildDraftPreviewScreen(draft, userId, env);
  await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text, {
    replyMarkup: view.replyMarkup
  });
}

export async function handleContentMissingMetaFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  clearActiveFlow(userId);
  const metas = flow?.metas || [];
  const formatKey = flow?.formatKey || "release";
  const primaryUrl = metas[0]?.url || "";
  const firstCover = metas.find((m) => m.coverUrl)?.coverUrl || "";

  const waitMsg = await sendMessageFn(
    env,
    chatId,
    "⚡ <b>Content Studio</b> · Данные получены, генерирую готовый пост…"
  );
  await sendChatAction(env, chatId, "typing");

  const brief = [
    `Проверенные ссылки: ${metas.map((m) => `${m.platform} (${m.url})`).join(", ")}`,
    `Данные от владельца:\n${text}`
  ].join("\n\n");

  const generated = await generateStructuredPost({
    formatKey,
    brief,
    primaryUrl: metas.length === 1 ? primaryUrl : "",
    env,
    userId
  });

  const draft = saveDraft({
    id: generateShortId("dr"),
    ownerId: String(userId),
    templateKey: formatKey,
    brief,
    headlines: generated.headlines,
    text: generated.postHtml,
    primaryUrl,
    coverUrl: firstCover,
    photoFileId: "",
    platform: metas[0]?.platform || "",
    status: "draft"
  });

  const view = await buildDraftPreviewScreen(draft, userId, env);
  await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text, {
    replyMarkup: view.replyMarkup
  });
}

export async function handleContentEditFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  const draft = getDraft(flow?.draftId);
  if (!draft) {
    clearActiveFlow(userId);
    await sendMessageFn(env, chatId, "⚠️ Черновик не найден или устарел.");
    return;
  }

  clearActiveFlow(userId);

  if (text.startsWith("=")) {
    const manualText = normalizeTelegramPostHtml(text.slice(1).trim());
    if (!manualText) {
      await sendMessageFn(env, chatId, "⚠️ Текст после знака = пустой.");
      return;
    }
    const lost = compareFacts(draft.text || "", manualText);
    const updated = saveDraft({
      ...draft,
      prevText: draft.text,
      text: manualText,
      status: "draft",
      pendingConfirmChannelKey: null,
      pendingConfirmChatId: null
    });
    const view = await buildDraftPreviewScreen(updated, userId, env);
    const lostNote = lost.missingLinks.length
      ? `⚠️ <b>В новом тексте нет ссылок:</b> ${lost.missingLinks.map((u) => esc(u)).join(", ")}\n\n`
      : "";
    await sendMessageFn(env, chatId, `${lostNote}${view.text}`.slice(0, 4096), { replyMarkup: view.replyMarkup });
    return;
  }

  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await sendMessageFn(env, chatId, `⏳ Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  const waitMsg = await sendMessageFn(env, chatId, "✏️ <b>Content Studio</b> · Вношу правки в публикацию…");
  await sendChatAction(env, chatId, "typing");

  const generated = await generateStructuredPost({
    formatKey: draft.templateKey,
    brief: `Текущий текст поста:\n${draft.text}\n\nИсходные данные:\n${draft.brief}`,
    primaryUrl: draft.primaryUrl || "",
    extraInstruction: text,
    env,
    userId
  });

  const updated = saveDraft({
    ...draft,
    headlines: generated.headlines.length ? generated.headlines : draft.headlines,
    text: generated.postHtml,
    status: "draft",
    pendingConfirmChannelKey: null,
    pendingConfirmChatId: null
  });
  const view = await buildDraftPreviewScreen(updated, userId, env);
  await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text, {
    replyMarkup: view.replyMarkup
  });
}

export async function handleContentLinkEditFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  const draft = getDraft(flow?.draftId);
  if (!draft) {
    clearActiveFlow(userId);
    await sendMessageFn(env, chatId, "⚠️ Черновик не найден.");
    return;
  }

  const urls = extractUrls(text);
  const newUrl = urls[0] || validateHttpUrl(text.trim());
  if (!newUrl) {
    await sendMessageFn(
      env,
      chatId,
      "⚠️ Некорректная ссылка. Отправь полный URL, начинающийся с <code>https://</code>.",
      { replyMarkup: inlineKeyboard([[btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]]) }
    );
    return;
  }

  clearActiveFlow(userId);
  let nextText = draft.text;
  if (draft.primaryUrl && nextText.includes(draft.primaryUrl)) {
    nextText = nextText.split(draft.primaryUrl).join(newUrl);
  } else if (!nextText.includes(newUrl)) {
    nextText = `${nextText}\n\n🔗 <a href="${newUrl}">Слушать на всех площадках</a>`;
  }

  const updated = saveDraft({
    ...draft,
    primaryUrl: newUrl,
    text: nextText,
    status: "draft",
    pendingConfirmChannelKey: null,
    pendingConfirmChatId: null
  });
  const view = await buildDraftPreviewScreen(updated, userId, env);
  await sendMessageFn(env, chatId, `✅ Ссылка обновлена.\n\n${view.text}`, {
    replyMarkup: view.replyMarkup
  });
}

export async function handleContentImageFlow({ userId, chatId, text, photoFileId, flow, env, sendMessageFn }) {
  const draft = getDraft(flow?.draftId);
  if (!draft) {
    clearActiveFlow(userId);
    await sendMessageFn(env, chatId, "⚠️ Черновик не найден.");
    return;
  }

  if (photoFileId) {
    clearActiveFlow(userId);
    const updated = saveDraft({
      ...draft,
      photoFileId,
      coverUrl: "",
      status: "draft",
      pendingConfirmChannelKey: null,
      pendingConfirmChatId: null
    });
    const view = await buildDraftPreviewScreen(updated, userId, env);
    await sendMessageFn(env, chatId, `🖼 Обложка прикреплена к публикации!\n\n${view.text}`, {
      replyMarkup: view.replyMarkup
    });
    return;
  }

  const validImgUrl = validateHttpUrl(text);
  if (!validImgUrl) {
    await sendMessageFn(
      env,
      chatId,
      "⚠️ Пришли изображение как фото в Telegram или прямую ссылку <code>https://...</code> на картинку.",
      { replyMarkup: inlineKeyboard([[btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]]) }
    );
    return;
  }

  clearActiveFlow(userId);
  const updated = saveDraft({
    ...draft,
    coverUrl: validImgUrl,
    photoFileId: "",
    status: "draft",
    pendingConfirmChannelKey: null,
    pendingConfirmChatId: null
  });
  const view = await buildDraftPreviewScreen(updated, userId, env);
  await sendMessageFn(env, chatId, `🖼 Ссылка на обложку сохранена!\n\n${view.text}`, {
    replyMarkup: view.replyMarkup
  });
}
