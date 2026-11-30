import { checkProjectConfigured } from "../db/supabase.js";
import { isAdmin, isOwner } from "../security/access.js";
import { fetchLabelArtists, fetchUnifiedReleases } from "../services/cxrner.js";
import { listPersonalItems } from "../services/personal.js";
import { getSession, getSettings } from "../state/store.js";
import {
  btn,
  helpKeyboard,
  inlineKeyboard,
  mainMenuKeyboard,
  navRow,
  projectsHubKeyboard,
  settingsKeyboard
} from "./keyboards.js";
import { esc, renderCard, renderHeader, renderKeyValues, statusDot } from "./theme.js";

export async function buildHomeScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const admin = isAdmin(userId, env);

  if (!owner && !admin) {
    const settings = getSettings(env);
    if (settings.guestMode === "strict") {
      return {
        text: [
          renderHeader("PRIVATE ACCESS", "AI Marketing & Management System"),
          "🔒 Доступ ограничен авторизованной командой <b>CXRNER MUSIC</b>.",
          "",
          "Для отправки релиза используй официального бота дистрибуции @moder_cxrner_bot."
        ].join("\n"),
        replyMarkup: mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false })
      };
    }

    return {
      text: [
        "💜 <b>CXRNER CENTRAL</b>",
        "<i>AI Marketing &amp; Label Ecosystem · CXRNER MUSIC</i>",
        "━━━━━━━━━━━━━━━━━━━━",
        "Добро пожаловать в экосистему независимого лейбла <b>CXRNER MUSIC</b>.",
        "",
        renderCard([
          "▫️ <b>Дистрибуция:</b> 150+ мировых DSP-площадок",
          "▫️ <b>Роялти:</b> фиксированные 70% артисту / 30% лейблу",
          "▫️ <b>Смарт-ссылки:</b> CXRNER LINK + аналитика",
          "▫️ <b>Отправка демо и релизов:</b> @moder_cxrner_bot"
        ]),
        "",
        "<i>Панель управления доступна владельцу и команде лейбла.</i>"
      ].join("\n"),
      replyMarkup: mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false })
    };
  }

  const aiConfigured = Boolean(env.GEMINI_API_KEY || env.OPENROUTER_API_KEY);
  const cxDbConfigured = await checkProjectConfigured(env, "cxrner");
  const settings = getSettings(env);

  const [{ artists }, { items: releases }] = await Promise.all([
    fetchLabelArtists(env),
    fetchUnifiedReleases(env)
  ]);
  const approvedReleasesCount = releases.filter((r) => r.status === "approved").length;

  let activeTasksCount = 0;
  if (owner) {
    try {
      const { items } = await listPersonalItems(userId, env);
      activeTasksCount = items.filter((i) => i.status !== "done").length;
    } catch {
      activeTasksCount = 0;
    }
  }

  const providerLabel =
    settings.aiProvider === "openrouter"
      ? `OpenRouter (${settings.openRouterModel})`
      : `Gemini (${settings.activeModel})`;

  const text = [
    "💜 <b>CXRNER CENTRAL</b>",
    "<i>AI Marketing Director · Content Studio · Growth System</i>",
    "━━━━━━━━━━━━━━━━━━━━",
    renderCard([
      `${statusDot(aiConfigured)} <b>AI Core:</b> ${aiConfigured ? esc(providerLabel) : "Не подключён"}`,
      `${statusDot(cxDbConfigured, !cxDbConfigured)} <b>Подключение базы:</b> ${cxDbConfigured ? "Supabase Live" : "Каталог-адаптер"}`,
      `🎧 <b>Количество артистов:</b> ${artists.length}`,
      `💿 <b>Количество релизов:</b> ${approvedReleasesCount}`,
      `📌 <b>Активные задачи:</b> ${activeTasksCount}`
    ]),
    "Пришли <b>ссылку на трек</b> прямо в чат для мгновенного поста или выбери раздел ниже:"
  ].join("\n");

  return {
    text,
    replyMarkup: mainMenuKeyboard({ isOwnerUser: owner, isAdminUser: admin })
  };
}

export function buildGuestFaqScreen() {
  return {
    text: [
      renderHeader("CXRNER MUSIC · FAQ", "Условия дистрибуции и работы лейбла"),
      renderCard([
        "💰 <b>Роялти:</b> 70% артисту / 30% лейблу (квартальные выплаты: 15.03, 15.06, 15.09, 15.12)",
        "🌍 <b>Площадки:</b> Spotify, Apple Music, Яндекс Музыка, VK Музыка, Звук, TikTok, YouTube Content ID (150+ DSP)",
        "⏱ <b>Модерация:</b> 24–72 часа, отгрузка от 12 часов",
        "🎯 <b>Промо:</b> бесплатный питчинг редакторам при подаче за 3–4 недели"
      ]),
      "",
      "Подать релиз: @moder_cxrner_bot · Основатель: @kazumaiq"
    ].join("\n"),
    replyMarkup: inlineKeyboard([[btn("🏠 На главную", "nav:home")]])
  };
}

export function buildSettingsScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const settings = getSettings(env);
  const session = getSession(userId);

  const tempLabel =
    settings.temperature <= 0.4
      ? "Точный (0.3)"
      : settings.temperature >= 0.85
        ? "Креативный (0.9)"
        : `Сбалансированный (${settings.temperature})`;

  const lines = [
    renderHeader("Настройки", "Параметры генерации и публикации"),
    renderCard([
      renderKeyValues([
        ["Стиль генерации", esc(tempLabel)],
        ["Память диалога", settings.enableHistory ? `🟢 Вкл (${session.chatHistory.length}/12)` : "⚪ Выкл"],
        ["Данные лейбла в AI", settings.enableDbContext ? "🟢 Авто" : "⚪ Выкл"],
        ...(owner ? [["Канал публикации", `<code>${esc(settings.channelId)}</code>`]] : [])
      ])
    ]),
    "Переключи нужный параметр одним нажатием:"
  ];

  return {
    text: lines.join("\n"),
    replyMarkup: settingsKeyboard(settings, { isOwnerUser: owner })
  };
}

export function buildHelpScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const admin = isAdmin(userId, env);

  if (!owner && !admin) {
    return buildGuestFaqScreen();
  }

  const lines = [
    renderHeader("Help & Navigation", "Справочник CXRNER CENTRAL 2.0"),
    "<b>Основные разделы:</b>",
    "▫️ <b>🧠 AI Assistant</b> — диалог с директором по маркетингу и памятью контекста.",
    "▫️ <b>📝 Контент и публикации</b> — генератор постов по ссылкам, Пятничный дроп, 16 форматов и превью.",
    "▫️ <b>📈 Рост и маркетинг</b> — аудит @cxrnermusic, привлечение артистов и план на 30 дней.",
    "▫️ <b>🎧 Артисты и релизы</b> — каталог резидентов, треков, коды UPC и роялти 70/30.",
    "▫️ <b>📊 Аналитика</b> — живые метрики канала и еженедельный AI-отчёт.",
    "▫️ <b>📁 Мои проекты</b> — личные задачи, проекты и Design Studio.",
    ...(owner ? ["▫️ <b>👑 Панель владельца</b> — системная диагностика, модели AI, БД и вебхук."] : []),
    "",
    renderCard([
      "<b>Быстрый сценарий:</b> просто отправь ссылку на трек в чат — бот сам разберёт метаданные и подготовит пост для @cxrnermusic!"
    ])
  ];

  return {
    text: lines.join("\n"),
    replyMarkup: helpKeyboard({ isOwnerUser: owner, isAdminUser: admin })
  };
}

export async function buildProjectsHubScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  let activeCount = 0;
  if (owner) {
    try {
      const { items } = await listPersonalItems(userId, env);
      activeCount = items.filter((i) => i.status !== "done").length;
    } catch {
      activeCount = 0;
    }
  }

  return {
    text: [
      renderHeader("📁 Мои проекты", "Личные задачи, дизайн-концепты и релизный пайплайн"),
      renderCard([
        ...(owner ? [`▫️ <b>Активных личных задач и проектов:</b> ${activeCount}`] : []),
        "▫️ <b>Дизайн и обложки:</b> генерация идей 3000×3000, видеошотов и EN-промптов",
        "▫️ <b>Релизы в работе:</b> контроль очереди дистрибуции"
      ]),
      "Выбери рабочий инструмент:"
    ].join("\n"),
    replyMarkup: projectsHubKeyboard({ isOwnerUser: owner })
  };
}
