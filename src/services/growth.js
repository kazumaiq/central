import { buildBrandVoiceSystemPrompt } from "../ai/brand-voice.js";
import { generateReply } from "../ai/gemini.js";
import {
  buildAuditPostsBreakdownView,
  buildChannelAuditSummaryView,
  buildChannelOptimizationView,
  createOptimizationDraft,
  HISTORICAL_AUDIT_BASELINE
} from "./channel-audit.js";
import { buildDraftPreviewScreen } from "./content.js";
import { checkRateLimit } from "../security/access.js";
import {
  clearActiveFlow,
  navigateTo,
  recordEvent,
  saveDraft,
  setActiveFlow
} from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendChatAction } from "../telegram/api.js";
import { btn, growthHubKeyboard, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { esc, renderCard, renderHeader } from "../ui/theme.js";
import { formatAiAnswerHtml } from "./editorial.js";
import { generateShortId } from "../utils/format.js";

const GROWTH_DIRECTOR_PROMPT = buildBrandVoiceSystemPrompt(
  "Ты выступаешь как директор по росту (Head of Growth & A&R) лейбла CXRNER MUSIC. Предлагай ТОЛЬКО белые органические механики (никаких накруток, ботов и спам-рассылок)."
);

export function buildGrowthHomeView() {
  return {
    text: [
      renderHeader("📈 Рост и маркетинг", "AI Growth Engine · Привлечение артистов и аудитории"),
      renderCard([
        "▫️ <b>Аудит @cxrnermusic:</b> разбор 546 постов + live-мониторинг охватов",
        "▫️ <b>Artist Acquisition:</b> воронка поиска и рекрутинга сильных независимых музыкантов",
        "▫️ <b>Audience Growth:</b> органические механики репостов, баттлов и коллабораций без накруток",
        "▫️ <b>Контент-план:</b> пошаговая система роста на 30 дней"
      ]),
      "Выбери контур маркетинга:"
    ].join("\n"),
    replyMarkup: growthHubKeyboard()
  };
}

export function buildGrowthStrategyView() {
  return {
    text: [
      renderHeader("🚀 Стратегия органического роста", "Цель: от 209 к 1 000+ целевых подписчиков без спама"),
      "<b>4 столпа роста канала @cxrnermusic:</b>",
      renderCard([
        "<b>1. Шеринговый контент для резидентов (Artist Ego-Share):</b>\nКаждую пятницу и при круглых цифрах слушателей выпускать карточки/посты, которые артист сам репостит в свой ТГК и сторис — это даёт до +150–300 внешних просмотров бесплатно.",
        "",
        "<b>2. Ежемесячный DEMO BATTLE / Sample Challenge:</b>\nПо данным аудита баттлы дают <b>372–398+</b> просмотров (вдвое выше обычных новостей), потому что участники приводят свою аудиторию голосовать.",
        "",
        "<b>3. Тематические VA-альбомы (модель COLD RUSH):</b>\nСборник на 8–10 артистов объединяет фан-базы сразу 10 музыкантов на одном релизе и одной смарт-ссылке CXRNER LINK.",
        "",
        "<b>4. Взаимные коллаборации со смежными комьюнити:</b>\nОбмен полезными постами (разборы сведения, обложек, питчинга) с пабликами битмейкеров, дизайнеров и студий (150–800 подписчиков)."
      ])
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("⚡ Идея вирусного поста (AI)", "gr:ai:viral"), btn("📊 Опрос для вовлечения", "cs:new:poll_post")],
      [btn("🤝 Сценарий коллаборации", "gr:ai:collab")],
      navRow("gr:home")
    ])
  };
}

export function buildArtistAcquisitionView() {
  return {
    text: [
      renderHeader("🎤 Привлечение артистов", "A&R-воронка от первого знакомства до заявки"),
      "<b>Воронка привлечения независимых музыкантов:</b>",
      renderCard([
        "<b>Этап 1 · Точечный скаутинг:</b>\nПоиск артистов с сильным звуком (5k–100k слуш. в Яндекс «Моей волне», SoundCloud, TikTok-сниппеты Phonk / Hardtekk / Dark Electronic / Trap), выпускающихся через агрегаторы без промо-поддержки.",
        "",
        "<b>Этап 2 · Крючок ценности (Lead Magnet):</b>\nБесплатный разбор трека на DEMO BATTLE, приглашение в жанровый VA-сборник или бесплатный мультилинк <b>CXRNER LINK</b>.",
        "",
        "<b>Этап 3 · Прозрачный оффер в канале:</b>\n70% роялти артисту, 150+ площадок, модерация 24–72 ч, питчинг редакторам Яндекс/VK.",
        "",
        "<b>Этап 4 · Конверсия в заявку:</b>\nБыстрая подача в 2 минуты через @moder_cxrner_bot или личный кабинет cxrnermusic.vercel.app."
      ]),
      "Инструменты рекрутинга артистов:"
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("💬 DM-скрипты для артистов", "gr:acq:scripts"), btn("🎁 Реферальная система", "gr:acq:ref")],
      [btn("🤝 Пост-приглашение в канал", "cs:new:artist_invite"), btn("🧠 Индивидуальный A&R-разбор", "gr:custom")],
      navRow("gr:home")
    ])
  };
}

export function buildOutreachScriptsView() {
  return {
    text: [
      renderHeader("💬 Сценарии общения с артистами", "Живой A&R-аутрич без спама и шаблонов"),
      "<b>Сценарий 1 — Приглашение сильного инди-артиста:</b>",
      renderCard([
        "«Салют! Послушал твой последний релиз [Название] — очень плотная работа по басу и атмосфере, круто звучит.\n\nЯ руковожу лейблом CXRNER MUSIC (@cxrnermusic). Мы сейчас собираем вокруг себя сильных продюсеров в дарк-электронике и фонке: отгружаем на 150+ площадок на честных 70/30, отправляем треки редакторам Яндекс/VK и даём свои смарт-ссылки CXRNER LINK.\n\nЕсли готовишь новый материал — давай послушаем демку и обсудим промо под следующий дроп?»"
      ]),
      "<b>Сценарий 2 — Вход через VA-сборник / Коллаборацию:</b>",
      renderCard([
        "«Йо! Заценил твой стиль в [Трек]. Мы на CXRNER MUSIC собираем тематический VA-альбом из 10 артистов с общим промо и питчингом. Твой саунд идеально ложится в концепт. Интересно закинуть эксклюзивный трек в обойму?»"
      ])
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("✨ Персонализировать под артиста (AI)", "gr:custom")],
      navRow("gr:acq")
    ])
  };
}

export function buildReferralProgramView() {
  return {
    text: [
      renderHeader("🎁 Реферальная система артистов", "Органический рост через действующих резидентов"),
      renderCard([
        "<b>Как мотивировать резидентов приводить сильных коллег:</b>",
        "• <b>Уровень 1 (Одобренный релиз друга):</b> бонус <b>+250 CXP</b> в экосистеме CXRNER DROP + редкий кейс после прохождения модерации приглашённым артистом.",
        "• <b>Уровень 2 (3 активных артиста):</b> усиленный промо-пакет на следующий сольный сингл (отдельный Artist Spotlight пост в @cxrnermusic + дизайн обложки).",
        "• <b>Уровень 3 (Совместный фит на лейбле):</b> оба артиста получают приоритетный слот в шапке Пятничного дропа и Featured-карточку на главной cxrnermusic.vercel.app."
      ]),
      "Хочешь подготовить анонс реферальной программы для канала?"
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("📝 Сгенерировать анонс рефералки", "gr:ai:refpost")],
      navRow("gr:acq")
    ])
  };
}

export function buildContentEffectivenessView() {
  const rows = HISTORICAL_AUDIT_BASELINE.formatPerformance.map(
    (item, idx) => `${idx + 1}. <b>${esc(item.format)}</b> — ср. охват <b>${item.avgViews}</b> (${item.count} публ.)`
  );

  return {
    text: [
      renderHeader("📊 Эффективность контента", "Реальный рейтинг форматов @cxrnermusic (546 постов)"),
      renderCard(rows),
      "<b>Золотая формула поста CXRNER MUSIC:</b>",
      "• Квадратная обложка 1:1 или 12-сек видео-сниппет + жирный заголовок 1-й строкой + 2 абзаца живой фактуры + 1 кликабельная смарт-ссылка + вопрос в комменты."
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("🔍 Полный аудит канала", "gr:aud"), btn("📅 План на 30 дней", "cal:home")],
      navRow("gr:home")
    ])
  };
}

export function buildPromoIdeasMenuView() {
  return {
    text: [
      renderHeader("📣 Идеи продвижения", "Генератор маркетинговых активностей лейбла"),
      "Выбери готовое направление для генерации идей или опиши свою задачу маркетинг-директору:"
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("🔥 Вирусные рубрики в ТГ", "gr:ai:viral"), btn("🤝 Взаимопиар и паблики", "gr:ai:collab")],
      [btn("🎬 Идеи Reels / Shorts для лейбла", "gr:ai:shorts"), btn("🎯 Кастомная задача", "gr:custom")],
      navRow("gr:home")
    ])
  };
}

const AI_GROWTH_SCENARIOS = {
  viral: {
    title: "Вирусные публикации для @cxrnermusic",
    prompt:
      "Предложи 4 свежие виральные идеи постов для Telegram-канала @cxrnermusic (209 подписчиков, инди-лейбл фонк/электроника/рейв/рэп), которыми сами музыканты и слушатели захотят поделиться в своих каналах и чатах. Для каждой идеи дай заголовок, механику и ожидаемый эффект."
  },
  collab: {
    title: "Партнёрства и взаимные публикации",
    prompt:
      "Разработай план из 5 конкретных форматов бесплатных партнёрств и взаимных публикаций для лейбла CXRNER MUSIC с музыкальными сообществами (битмейкеры, паблики сэмплов, дизайнеры обложек, локальные промо-группы). Включи готовый текст предложения админу паблика."
  },
  shorts: {
    title: "Контент-воронка TikTok / Reels / Shorts -> Telegram",
    prompt:
      "Придумай 5 цепляющих форматов коротких вертикальных видео (10–20 сек) от лица лейбла CXRNER MUSIC, которые легко снимать/монтировать без бюджета и которые переводят независимых артистов и слушателей в Telegram-канал @cxrnermusic."
  },
  refpost: {
    title: "Пост запуска реферальной программы резидентов",
    asDraft: true,
    prompt:
      "Напиши готовый пост для канала @cxrnermusic о запуске реферальной программы для артистов лейбла: приглашай талантливых коллег выпускаться через CXRNER MUSIC (70/30 роялти, 150+ площадок), получай CXP в CXRNER DROP, кейсы и приоритетное промо своих релизов. Верни чистый Telegram HTML."
  }
};

export async function handleGrowthCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "gr:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "gr:home");
    await answerCallbackQuery(env, queryId);
    const view = buildGrowthHomeView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:aud") {
    navigateTo(userId, "gr:aud");
    await answerCallbackQuery(env, queryId, "Анализирую @cxrnermusic…");
    const view = await buildChannelAuditSummaryView(env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:aud:posts") {
    await answerCallbackQuery(env, queryId);
    const view = buildAuditPostsBreakdownView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:opt") {
    navigateTo(userId, "gr:opt");
    await answerCallbackQuery(env, queryId);
    const view = buildChannelOptimizationView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:opt:pin" || data === "gr:opt:welcome") {
    const kind = data === "gr:opt:pin" ? "pin" : "welcome";
    const draft = createOptimizationDraft(userId, kind);
    await answerCallbackQuery(env, queryId, "Черновик создан! Проверь перед публикацией");
    const view = await buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:strat") {
    navigateTo(userId, "gr:strat");
    await answerCallbackQuery(env, queryId);
    const view = buildGrowthStrategyView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:acq") {
    navigateTo(userId, "gr:acq");
    await answerCallbackQuery(env, queryId);
    const view = buildArtistAcquisitionView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:acq:scripts") {
    await answerCallbackQuery(env, queryId);
    const view = buildOutreachScriptsView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:acq:ref") {
    await answerCallbackQuery(env, queryId);
    const view = buildReferralProgramView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:eff") {
    navigateTo(userId, "gr:eff");
    await answerCallbackQuery(env, queryId);
    const view = buildContentEffectivenessView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:ideas") {
    navigateTo(userId, "gr:ideas");
    await answerCallbackQuery(env, queryId);
    const view = buildPromoIdeasMenuView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "gr:custom") {
    setActiveFlow(userId, { type: "growth_custom" });
    await answerCallbackQuery(env, queryId, "Опиши маркетинговую задачу");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("🧠 Запрос директору по маркетингу", "Growth Engine · Кастомная стратегия"),
        "Опиши задачу (например: <i>«Как набрать 15 заявок в новый фонк-сборник за неделю?»</i> или <i>«Напиши персональный питч для артиста с 50к слушателей»</i>):"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("gr:home")]) }
    );
    return;
  }

  if (data.startsWith("gr:ai:")) {
    const key = data.slice("gr:ai:".length);
    const sc = AI_GROWTH_SCENARIOS[key];
    if (!sc) {
      await answerCallbackQuery(env, queryId, "Сценарий не найден");
      return;
    }

    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Генерирую стратегию…");
    await editMessageText(
      env,
      chatId,
      messageId,
      `📈 <b>Growth Engine</b> · Разрабатываю «${esc(sc.title)}»…`
    );
    await sendChatAction(env, chatId, "typing");

    const output = await generateReply(sc.prompt, env, {
      userId,
      systemInstructionOverride: GROWTH_DIRECTOR_PROMPT,
      temperature: 0.76,
      maxOutputTokens: 1350,
      skipHistory: true,
      isInternalTask: true
    });

    recordEvent("growth_ai", sc.title, userId);

    if (sc.asDraft) {
      const draft = saveDraft({
        id: generateShortId("dr"),
        ownerId: String(userId),
        templateKey: "artist_invite",
        brief: sc.title,
        headlines: ["🎁 РЕФЕРАЛЬНАЯ ПРОГРАММА CXRNER MUSIC"],
        text: output,
        primaryUrl: "https://cxrnermusic.vercel.app/",
        coverUrl: "",
        photoFileId: "",
        status: "draft"
      });
      const view = await buildDraftPreviewScreen(draft, userId, env);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }

    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader(sc.title, "Growth Engine · Рекомендации"), formatAiAnswerHtml(output)].join("\n\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("🔄 Ещё идеи", data), btn("📝 Создать пост", "cs:home")],
          navRow("gr:home")
        ])
      }
    );
  }
}

handleGrowthCallback.renderScreen = async (screenName, _userId, env) => {
  if (screenName === "gr:aud") return buildChannelAuditSummaryView(env);
  if (screenName === "gr:opt") return buildChannelOptimizationView();
  if (screenName === "gr:strat") return buildGrowthStrategyView();
  if (screenName === "gr:acq") return buildArtistAcquisitionView();
  if (screenName === "gr:eff") return buildContentEffectivenessView();
  if (screenName === "gr:ideas") return buildPromoIdeasMenuView();
  return buildGrowthHomeView();
};

export async function handleGrowthCustomFlow({ userId, chatId, text, env, sendMessageFn }) {
  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await sendMessageFn(env, chatId, `⏳ Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  clearActiveFlow(userId);
  recordEvent("growth_custom", text, userId);

  const waitMsg = await sendMessageFn(
    env,
    chatId,
    "📈 <b>Growth Engine</b> · Прорабатываю маркетинговое решение для CXRNER MUSIC…"
  );
  await sendChatAction(env, chatId, "typing");

  const answer = await generateReply(text, env, {
    userId,
    systemInstructionOverride: GROWTH_DIRECTOR_PROMPT,
    temperature: 0.72,
    maxOutputTokens: 1350,
    isInternalTask: true
  });

  await editMessageText(
    env,
    chatId,
    waitMsg?.result?.message_id,
    [renderHeader("Решение директора по росту", "CXRNER Growth Engine"), formatAiAnswerHtml(answer)].join("\n\n"),
    {
      replyMarkup: inlineKeyboard([
        [btn("🎯 Новый запрос", "gr:custom"), btn("📝 В Content Studio", "cs:home")],
        navRow("gr:home")
      ])
    }
  );
}
