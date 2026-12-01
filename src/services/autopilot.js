/**
 * CXRNER AI CONTENT AUTOPILOT
 *
 * Autonomous editorial assistant that prepares timely, high-value Telegram posts
 * for artist acquisition & subscriber growth using verified CXRNER MUSIC knowledge
 * (https://cxrnermusic.vercel.app/) and sends them to the Owner for approval.
 *
 * HARD SAFETY RULE: Autopilot NEVER publishes to any channel directly.
 * It only sends drafts to OWNER_TELEGRAM_ID with explicit confirmation buttons.
 */

import { CXRNER_KNOWLEDGE } from "../ai/label-knowledge.js";
import { createPersonalD1Service, isD1Bound } from "../db/personal-d1-service.js";
import { deleteDraftDurable, persistDraftDurable } from "../db/draft-persistence.js";
import { checkRateLimit, isOwner } from "../security/access.js";
import {
  clearActiveFlow,
  getAutopilotConfig,
  navigateTo,
  recordEvent,
  updateAutopilotConfig
} from "../state/store.js";
import {
  answerCallbackQuery,
  editMessageText,
  sendChatAction,
  sendMessage
} from "../telegram/api.js";
import { btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { esc, formatTimestamp, renderCard, renderErrorCard, renderKeyValues, renderScreen } from "../ui/theme.js";
import { generateShortId } from "../utils/format.js";
import { generateStructuredPost } from "./content.js";
import { sanitizeTelegramHtml, validatePostHtml } from "./editorial.js";

const AUTOPILOT_D1_KEY = "autopilot_config";
const MIN_INTERVAL_MS = 5 * 60 * 60 * 1000; // 5 hours anti-spam guard

export const FREQUENCY_LABELS = {
  daily: "1 пост в день (12:00 МСК)",
  twice_daily: "2 поста в день (12:00 и 18:00 МСК)",
  "3x_week": "3 раза в неделю (Пн / Ср / Пт)"
};

export const FOCUS_LABELS = {
  balanced: "Сбалансированный (артисты + подписчики)",
  artists: "Привлечение артистов",
  subscribers: "Рост подписчиков и охваты"
};

export const AUTOPILOT_PLAYBOOK = [
  {
    id: "invite_7030",
    goal: "artists",
    formatKey: "artist_invite",
    title: "Набор артистов · Условия 70/30 без эксклюзива",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: () =>
      [
        `Тема: открытый набор независимых артистов в ${CXRNER_KNOWLEDGE.brandName}.`,
        `Проверенные факты: ${CXRNER_KNOWLEDGE.scale.streams}, ${CXRNER_KNOWLEDGE.scale.artists}, ${CXRNER_KNOWLEDGE.scale.releases}, ${CXRNER_KNOWLEDGE.scale.platforms}.`,
        `Условия: ${CXRNER_KNOWLEDGE.terms.royaltySplit}; ${CXRNER_KNOWLEDGE.terms.exclusivity}; ${CXRNER_KNOWLEDGE.terms.submissionTime}; ${CXRNER_KNOWLEDGE.terms.moderationTime}; ${CXRNER_KNOWLEDGE.terms.deliveryTime}.`,
        `Официальный сайт: ${CXRNER_KNOWLEDGE.websiteUrl}. Подача релиза: ${CXRNER_KNOWLEDGE.submissionBot}.`
      ].join("\n")
  },
  {
    id: "cxrner_link_feature",
    goal: "artists",
    formatKey: "news",
    title: "Экосистема · Бесплатные смарт-ссылки CXRNER LINK",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: () =>
      [
        "Тема: обзор бесплатного сервиса CXRNER LINK для артистов.",
        `Факты: ${CXRNER_KNOWLEDGE.ecosystem.cxrnerLink.summary}`,
        `Доступно в личном кабинете на официальном сайте ${CXRNER_KNOWLEDGE.websiteUrl}.`,
        `CTA: собрать смарт-ссылку на свой релиз и подать следующий трек через ${CXRNER_KNOWLEDGE.submissionBot}.`
      ].join("\n")
  },
  {
    id: "edu_pitching",
    goal: "artists",
    formatKey: "edu",
    title: "Гайд артистам · Как пройти питчинг без ошибок",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: () =>
      [
        "Тема: практический мини-гайд для независимых музыкантов по подготовке релиза к питчингу.",
        `Факты: ${CXRNER_KNOWLEDGE.terms.pitchingWindow}; требования к подаче — ${CXRNER_KNOWLEDGE.terms.submissionTime}; ${CXRNER_KNOWLEDGE.terms.moderationTime}.`,
        `Поддержка лейбла: питчинг в Яндекс Музыку, VK Музыку, Звук, YouTube OAC и TikTok + бесплатный CXRNER LINK на ${CXRNER_KNOWLEDGE.websiteUrl}.`,
        `CTA: сохранить пост и прислать готовый трек заранее в ${CXRNER_KNOWLEDGE.submissionBot}.`
      ].join("\n")
  },
  {
    id: "artist_reviews_case",
    goal: "artists",
    formatKey: "case_review",
    title: "Доверие · Реальные отзывы резидентов CXRNER MUSIC",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: () =>
      [
        "Тема: почему независимые артисты выбирают CXRNER MUSIC (на основе реальных отзывов с сайта).",
        ...CXRNER_KNOWLEDGE.artistTestimonials.map((t) => `Отзыв ${t.artist}: «${t.quote}»`),
        `Факты: ${CXRNER_KNOWLEDGE.terms.royaltySplit}, ${CXRNER_KNOWLEDGE.terms.moderationTime}, ${CXRNER_KNOWLEDGE.terms.exclusivity}.`,
        `Сайт: ${CXRNER_KNOWLEDGE.websiteUrl}, подача: ${CXRNER_KNOWLEDGE.submissionBot}.`
      ].join("\n")
  },
  {
    id: "demo_battle_promo",
    goal: "artists",
    formatKey: "demo_battle",
    title: "Комьюнити · Идея запуска CXRNER DEMO BATTLE",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: () =>
      [
        "Тема: анонс отбора демок и анрелизов среди подписчиков и артистов для CXRNER DEMO BATTLE в канале @cxrnermusic.",
        `Формат: открытое голосование подписчиков, фидбек по звуку, возможность выпустить трек на 150+ площадок с условиями 70/30 и поддержкой CXRNER LINK (${CXRNER_KNOWLEDGE.websiteUrl}).`,
        `Приём демо: ${CXRNER_KNOWLEDGE.submissionBot}. Не выдумывай конкретные денежные призы и даты — предложи владельцу уточнить дату при желании.`
      ].join("\n")
  },
  {
    id: "friday_catalog_spotlight",
    goal: "subscribers",
    formatKey: "friday_drop",
    fridayPreferred: true,
    title: "Пятничная подборка · Релизы каталога CXRNER MUSIC",
    primaryUrl: CXRNER_KNOWLEDGE.yandexLabelUrl,
    brief: () =>
      [
        "Тема: пятничная подборка актуальных релизов резидентов CXRNER MUSIC из официального каталога.",
        `Реальные релизы каталога: ${CXRNER_KNOWLEDGE.recentCatalog2026.slice(0, 5).join("; ")}.`,
        `Ссылка на каталог лейбла на Яндекс Музыке: ${CXRNER_KNOWLEDGE.yandexLabelUrl}.`,
        `Официальный сайт лейбла: ${CXRNER_KNOWLEDGE.websiteUrl}.`,
        "CTA: спросить подписчиков, какой трек забирает эту пятницу, и напомнить музыкантам про @moder_cxrner_bot."
      ].join("\n")
  },
  {
    id: "resident_spotlight",
    goal: "subscribers",
    formatKey: "artist_intro",
    title: "Резидент лейбла · Знакомство с артистом CXRNER",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: (dateObj = new Date()) => {
      const idx = dateObj.getUTCDate() % CXRNER_KNOWLEDGE.featuredArtists.length;
      const artist = CXRNER_KNOWLEDGE.featuredArtists[idx];
      return [
        `Тема: знакомство с резидентом CXRNER MUSIC — ${artist.name}.`,
        `Проверенные данные с сайта: жанры — ${artist.genres}; аудитория — ${artist.listeners}.${artist.releases.length ? ` Релизы: ${artist.releases.join(", ")}.` : ""}`,
        `Профиль и каталог лейбла: ${CXRNER_KNOWLEDGE.websiteUrl} и ${CXRNER_KNOWLEDGE.yandexLabelUrl}.`,
        "Не выдумывай биографию и факты, которых нет выше. Сделай живой музыкальный пост-знакомство."
      ].join("\n");
    }
  },
  {
    id: "cxrner_drop_activity",
    goal: "subscribers",
    formatKey: "contest",
    title: "Интерактив · CXRNER DROP и цифровые артефакты",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: () =>
      [
        "Тема: вовлекающий пост про CXRNER DROP — лабораторию цифровых артефактов лейбла.",
        `Проверенные факты: ${CXRNER_KNOWLEDGE.ecosystem.cxrnerDrop.summary}`,
        `Официальный сайт: ${CXRNER_KNOWLEDGE.websiteUrl}.`,
        "CTA: зайти на сайт, испытать CXRNER DROP и написать в комментариях, какой артефакт выпал."
      ].join("\n")
  },
  {
    id: "audience_poll",
    goal: "subscribers",
    formatKey: "poll_post",
    title: "Вовлечение · Опрос аудитории и дискуссия",
    primaryUrl: CXRNER_KNOWLEDGE.yandexLabelUrl,
    brief: () =>
      [
        "Тема: короткий вовлекающий пост-опрос для подписчиков @cxrnermusic, чтобы поднять комментарии и реакции.",
        "Варианты тем: какой жанр в каталоге CXRNER MUSIC слушаете чаще всего (Phonk / Drift, Hardtekk, Dark Electronic, Trap / Hip-Hop) и каких релизов ждать в следующем дропе.",
        `Ссылка на каталог лейбла: ${CXRNER_KNOWLEDGE.yandexLabelUrl}.`
      ].join("\n")
  },
  {
    id: "sample_challenge_call",
    goal: "subscribers",
    formatKey: "sample_battle",
    title: "Продюсерам · Идея Sample Challenge от CXRNER MUSIC",
    primaryUrl: CXRNER_KNOWLEDGE.websiteUrl,
    brief: () =>
      [
        "Тема: вовлекающий пост-идея продюсерского Sample Challenge для битмейкеров и подписчиков канала @cxrnermusic.",
        `Формат: один сэмпл — максимум стиля, голосование сообщества, лучшие работы попадают в канал и могут выйти на 150+ площадок через CXRNER MUSIC (70/30, ${CXRNER_KNOWLEDGE.websiteUrl}).`,
        "Не придумывай конкретный BPM или дедлайн, если их не указал владелец — оставь понятный призыв откликнуться в комментариях."
      ].join("\n")
  }
];

/* -------------------------------------------------------------------------- */
/* D1 Persistence for Autopilot Config (reuses existing personal_settings)     */
/* -------------------------------------------------------------------------- */

export async function loadAutopilotConfig(env = {}, ownerId = null) {
  const uid = String(ownerId || env.OWNER_TELEGRAM_ID || "881379104");
  if (isD1Bound(env)) {
    try {
      const svc = createPersonalD1Service(env, uid);
      const map = await svc.getSettingsMap();
      if (map[AUTOPILOT_D1_KEY]) {
        const parsed = JSON.parse(map[AUTOPILOT_D1_KEY]);
        if (parsed && typeof parsed === "object") {
          updateAutopilotConfig(parsed);
        }
      }
    } catch {
      // Non-fatal: fall back to in-memory config
    }
  }
  return getAutopilotConfig();
}

export async function persistAutopilotConfig(env = {}, ownerId = null, patch = {}) {
  const updated = updateAutopilotConfig(patch);
  const uid = String(ownerId || env.OWNER_TELEGRAM_ID || "881379104");
  if (isD1Bound(env)) {
    try {
      const svc = createPersonalD1Service(env, uid);
      await svc.setSetting(AUTOPILOT_D1_KEY, JSON.stringify(updated));
    } catch {
      // Non-fatal
    }
  }
  return updated;
}

/* -------------------------------------------------------------------------- */
/* Scheduling & Smart Topic Selection                                         */
/* -------------------------------------------------------------------------- */

export function shouldRunAutopilotAt(config, now = new Date()) {
  if (!config?.enabled) return false;
  if (config.lastRunAt) {
    const elapsed = now.getTime() - new Date(config.lastRunAt).getTime();
    if (elapsed >= 0 && elapsed < MIN_INTERVAL_MS) return false;
  }

  const utcHour = now.getUTCHours();
  const utcDay = now.getUTCDay(); // 0=Sun, 1=Mon, ..., 5=Fri

  if (config.frequency === "twice_daily") {
    return utcHour === 9 || utcHour === 15;
  }
  if (config.frequency === "3x_week") {
    return [1, 3, 5].includes(utcDay) && utcHour === 9;
  }
  // default: daily at 09:00 UTC (12:00 MSK)
  return utcHour === 9;
}

export function pickNextAutopilotSlot(config = {}, now = new Date(), excludeSlotId = null) {
  const recent = Array.isArray(config.recentSlotIds) ? config.recentSlotIds : [];
  const blocked = new Set([...recent.slice(-4), ...(excludeSlotId ? [excludeSlotId] : [])]);
  const isFriday = now.getUTCDay() === 5;

  // On Fridays prefer Friday Drop spotlight if not recently sent
  if (isFriday) {
    const fridaySlot = AUTOPILOT_PLAYBOOK.find((s) => s.fridayPreferred && !blocked.has(s.id));
    if (fridaySlot) return fridaySlot;
  }

  let pool = AUTOPILOT_PLAYBOOK.filter((s) => !blocked.has(s.id));
  if (pool.length === 0) {
    pool = AUTOPILOT_PLAYBOOK.filter((s) => s.id !== excludeSlotId);
  }

  if (config.focus === "artists") {
    const artistsPool = pool.filter((s) => s.goal === "artists");
    if (artistsPool.length) return artistsPool[0];
  } else if (config.focus === "subscribers") {
    const subsPool = pool.filter((s) => s.goal === "subscribers");
    if (subsPool.length) return subsPool[0];
  } else {
    // Balanced: alternate between artist acquisition and subscriber growth
    const lastId = recent[recent.length - 1];
    const lastSlot = AUTOPILOT_PLAYBOOK.find((s) => s.id === lastId);
    const desiredGoal = lastSlot?.goal === "artists" ? "subscribers" : "artists";
    const altPool = pool.filter((s) => s.goal === desiredGoal);
    if (altPool.length) return altPool[0];
  }

  return pool[0] || AUTOPILOT_PLAYBOOK[0];
}

/* -------------------------------------------------------------------------- */
/* Proposal Generation & Owner Delivery (NEVER auto-publishes to channel!)     */
/* -------------------------------------------------------------------------- */

export function autopilotProposalKeyboard(draftId) {
  return inlineKeyboard([
    [btn("🚀 Опубликовать в основной канал", `cs:pub:ask:main:${draftId}`, { style: "success" })],
    [btn("🧪 Отправить в тестовый канал", `cs:pub:ask:test:${draftId}`, { style: "primary" })],
    [btn("✏️ Редактировать", `cs:edt:${draftId}`, { style: "primary" }), btn("🔄 Перегенерировать", `cs:reg:${draftId}`)],
    [btn("👁 Предпросмотр", `cs:prv:${draftId}`), btn("⏭ Другая тема", `ap:skip:${draftId}`)],
    [btn("🤖 Автопилот", "ap:home"), btn("🏠 Главное меню", "nav:home")]
  ]);
}

export async function generateAndSendAutopilotProposal(
  env = {},
  { ownerId = null, excludeSlotId = null, now = new Date(), manual = false } = {}
) {
  const uid = String(ownerId || env.OWNER_TELEGRAM_ID || "881379104");
  if (!env.TELEGRAM_BOT_TOKEN) {
    return { ok: false, reason: "TELEGRAM_BOT_TOKEN не настроен." };
  }
  if (!env.GEMINI_API_KEY && !env.OPENROUTER_API_KEY) {
    return { ok: false, reason: "AI API-ключ не настроен." };
  }

  const config = await loadAutopilotConfig(env, uid);
  const slot = pickNextAutopilotSlot(config, now, excludeSlotId);
  const briefText = typeof slot.brief === "function" ? slot.brief(now) : String(slot.brief || "");

  const generated = await generateStructuredPost({
    formatKey: slot.formatKey,
    brief: briefText,
    primaryUrl: slot.primaryUrl || CXRNER_KNOWLEDGE.websiteUrl,
    extraInstruction:
      "Пост готовит автономный AI-редактор CXRNER MUSIC для согласования владельцу. Сделай публикацию максимально полезной, живой и готовой к выходу в @cxrnermusic. Используй только проверенные факты из базы знаний и брифа.",
    env,
    userId: uid
  });

  const safeHtml = sanitizeTelegramHtml(generated.postHtml || "");
  if (!safeHtml || safeHtml.startsWith("⚠️")) {
    return { ok: false, reason: "AI временно не смог сгенерировать пост — попробуйте чуть позже." };
  }

  const check = validatePostHtml(safeHtml, { hasMedia: false });
  if (!check.ok) {
    return { ok: false, reason: `Сгенерированный пост не прошёл проверку: ${check.errors[0]}` };
  }

  const draft = await persistDraftDurable(env, {
    id: generateShortId("dr"),
    ownerId: uid,
    templateKey: slot.formatKey,
    brief: briefText,
    headlines: generated.headlines,
    text: safeHtml,
    primaryUrl: slot.primaryUrl || CXRNER_KNOWLEDGE.websiteUrl,
    coverUrl: "",
    photoFileId: "",
    platform: "AI Автопилот",
    source: "autopilot",
    autopilotSlotId: slot.id,
    status: "draft"
  });

  const goalLabel = slot.goal === "artists" ? "🎯 Привлечение артистов" : "📈 Рост подписчиков";
  const headerNote = manual
    ? "🤖 <b>AI-автопилот подготовил публикацию</b>"
    : "🤖 <b>AI-автопилот · Новое предложение для канала</b>";

  const messageText = [
    headerNote,
    `<i>${esc(slot.title)} · ${goalLabel}</i>`,
    "────────────────────",
    draft.text,
    "────────────────────",
    "<i>Публикация отправится в канал только после твоего явного подтверждения.</i>"
  ].join("\n");

  await sendMessage(env, uid, messageText.slice(0, 4096), {
    parseMode: "HTML",
    disablePreview: true,
    replyMarkup: autopilotProposalKeyboard(draft.id)
  });

  const nextRecent = [...(config.recentSlotIds || []).filter((id) => id !== slot.id), slot.id].slice(-8);
  await persistAutopilotConfig(env, uid, {
    lastRunAt: now.toISOString(),
    recentSlotIds: nextRecent,
    totalSuggested: (config.totalSuggested || 0) + 1
  });

  recordEvent("autopilot_proposal", `${slot.id} -> draft ${draft.id}`, uid);
  return { ok: true, draft, slot };
}

/**
 * Entry point called by Cloudflare Worker `scheduled(controller, env, ctx)`.
 */
export async function runAutopilotTick(env = {}, { scheduledTime = Date.now() } = {}) {
  const uid = String(env.OWNER_TELEGRAM_ID || "881379104");
  const now = new Date(scheduledTime);
  const config = await loadAutopilotConfig(env, uid);

  if (!shouldRunAutopilotAt(config, now)) {
    return { ok: true, skipped: true, reason: config.enabled ? "outside_schedule" : "disabled" };
  }

  return generateAndSendAutopilotProposal(env, { ownerId: uid, now, manual: false });
}

/* -------------------------------------------------------------------------- */
/* Owner UI for Autopilot Control (`ap:*`)                                     */
/* -------------------------------------------------------------------------- */

export async function buildAutopilotHomeView(userId, env = {}, banner = "") {
  const cfg = await loadAutopilotConfig(env, userId);

  const rows = [
    [btn("⚡ Предложить пост сейчас", "ap:now", { style: "primary" })],
    [
      btn(cfg.enabled ? "⏸ Выключить автопилот" : "▶️ Включить автопилот", "ap:toggle", { style: cfg.enabled ? "danger" : "success" }),
      btn("⏱ Сменить частоту", "ap:freq")
    ],
    [btn("🎯 Сменить фокус", "ap:focus")],
    navRow("cs:home")
  ];

  return {
    text: renderScreen({
      title: "Автопилот контента",
      subtitle: "Автоматическая подготовка постов на согласование",
      sections: [
        ...(banner ? [`<b>${esc(banner)}</b>`] : []),
        renderCard([
          renderKeyValues([
            ["Статус", cfg.enabled ? "🟢 включён" : "⚪ выключен"],
            ["Частота", esc(FREQUENCY_LABELS[cfg.frequency] || FREQUENCY_LABELS.daily)],
            ["Фокус", esc(FOCUS_LABELS[cfg.focus] || FOCUS_LABELS.balanced)],
            ["Последнее предложение", esc(formatTimestamp(cfg.lastRunAt))],
            ["Подготовлено постов", String(cfg.totalSuggested || 0)],
            ["Сайт в базе знаний", "<code>cxrnermusic.vercel.app</code>"]
          ])
        ]),
        "<i>Бот сам подбирает актуальную тему и присылает готовый пост тебе в личку. В канал ничего не уходит без твоего подтверждения.</i>"
      ],
      action: "Управляйте расписанием или запросите пост прямо сейчас:"
    }),
    replyMarkup: inlineKeyboard(rows)
  };
}

const FREQ_ORDER = ["daily", "twice_daily", "3x_week"];
const FOCUS_ORDER = ["balanced", "artists", "subscribers"];

export async function handleAutopilotCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (!isOwner(userId, env)) {
    await answerCallbackQuery(env, queryId, "⛔ Автопилот доступен только владельцу.", true);
    return;
  }

  if (data === "ap:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "ap:home");
    await answerCallbackQuery(env, queryId);
    const view = await buildAutopilotHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ap:toggle") {
    const cfg = await loadAutopilotConfig(env, userId);
    const next = !cfg.enabled;
    await persistAutopilotConfig(env, userId, { enabled: next });
    await answerCallbackQuery(env, queryId, next ? "🟢 Автопилот включён" : "⚪ Автопилот выключен");
    const view = await buildAutopilotHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ap:freq") {
    const cfg = await loadAutopilotConfig(env, userId);
    const nextIdx = (FREQ_ORDER.indexOf(cfg.frequency) + 1) % FREQ_ORDER.length;
    const nextFreq = FREQ_ORDER[nextIdx];
    await persistAutopilotConfig(env, userId, { frequency: nextFreq });
    await answerCallbackQuery(env, queryId, `⏱ ${FREQUENCY_LABELS[nextFreq]}`);
    const view = await buildAutopilotHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ap:focus") {
    const cfg = await loadAutopilotConfig(env, userId);
    const nextIdx = (FOCUS_ORDER.indexOf(cfg.focus) + 1) % FOCUS_ORDER.length;
    const nextFocus = FOCUS_ORDER[nextIdx];
    await persistAutopilotConfig(env, userId, { focus: nextFocus });
    await answerCallbackQuery(env, queryId, `🎯 ${FOCUS_LABELS[nextFocus]}`);
    const view = await buildAutopilotHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ap:now" || data.startsWith("ap:skip:")) {
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `⏳ Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    let excludeSlotId = null;
    if (data.startsWith("ap:skip:")) {
      const oldDraftId = data.slice("ap:skip:".length);
      await deleteDraftDurable(env, oldDraftId, userId);
      const cfg = await loadAutopilotConfig(env, userId);
      excludeSlotId = cfg.recentSlotIds?.[cfg.recentSlotIds.length - 1] || null;
    }

    await answerCallbackQuery(env, queryId, "🤖 Готовлю предложение…");
    await sendChatAction(env, chatId, "typing");

    const res = await generateAndSendAutopilotProposal(env, {
      ownerId: userId,
      excludeSlotId,
      manual: true
    });

    if (!res.ok) {
      await editMessageText(
        env,
        chatId,
        messageId,
        renderScreen({
          title: "Автопилот контента",
          sections: [renderErrorCard({ what: res.reason, fix: "проверьте настройки AI и повторите попытку." })]
        }),
        { replyMarkup: inlineKeyboard([navRow("ap:home")]) }
      );
      return;
    }

    if (data === "ap:now") {
      const view = await buildAutopilotHomeView(userId, env, "✅ Предложение отправлено новым сообщением ниже.");
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    }
  }
}

handleAutopilotCallback.renderScreen = async (_screenName, userId, env) =>
  buildAutopilotHomeView(userId, env);
