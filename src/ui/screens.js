import { checkProjectConfigured } from "../db/supabase.js";
import { isAdmin, isOwner } from "../security/access.js";
import { getSession, getSettings, getSystemState } from "../state/store.js";
import {
  helpKeyboard,
  inlineKeyboard,
  mainMenuKeyboard,
  navRow,
  projectsHubKeyboard,
  settingsKeyboard,
  btn
} from "./keyboards.js";
import { esc, formatLatency, renderCard, renderHeader, renderKeyValues, statusDot } from "./theme.js";

export async function buildHomeScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const admin = isAdmin(userId, env);

  if (!owner && !admin) {
    const settings = getSettings(env);
    if (settings.guestMode === "strict") {
      return {
        text: [
          renderHeader("PRIVATE ACCESS", "AI Management System"),
          "🔒 Доступ ограничен авторизованной командой <b>CXRNER MUSIC</b>.",
          "",
          "Для отправки релиза используй официального бота дистрибуции @moder_cxrner_bot."
        ].join("\n"),
        replyMarkup: mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false })
      };
    }

    return {
      text: [
        "🟣 <b>CXRNER CENTRAL</b>",
        "<i>AI Management System · CXRNER MUSIC</i>",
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
        "<i>Внутренние модули управления доступны владельцу и A&amp;R-команде лейбла.</i>"
      ].join("\n"),
      replyMarkup: mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false })
    };
  }

  const aiConfigured = Boolean(env.GEMINI_API_KEY);
  const cxDbConfigured = await checkProjectConfigured(env, "cxrner");
  const personalDbConfigured = await checkProjectConfigured(env, "personal");
  const sys = getSystemState();
  const settings = getSettings(env);
  const session = getSession(userId);

  const text = [
    "🟣 <b>CXRNER CENTRAL</b>",
    "<code>AI Management System</code>",
    "━━━━━━━━━━━━━━━━━━━━",
    "Центр управления <b>CXRNER MUSIC</b>.",
    "",
    renderCard([
      `${statusDot(aiConfigured)} <b>AI Core:</b> ${aiConfigured ? esc(settings.activeModel) : "Не подключён"}`,
      `${statusDot(cxDbConfigured)} <b>CXRNER DB:</b> ${cxDbConfigured ? "Подключена" : "Ожидает ключей"}`,
      ...(owner
        ? [`${statusDot(personalDbConfigured)} <b>Personal DB:</b> ${personalDbConfigured ? "Подключена" : "Локальная сессия"}`]
        : []),
      `⚡ <b>Память чата:</b> ${session.chatHistory.length} сообщ. · Задержка AI: ${formatLatency(sys.metrics.lastAiLatencyMs)}`
    ]),
    "",
    "Выбери модуль ниже или просто напиши запрос в чат — <b>AI Assistant</b> ответит с учётом контекста лейбла."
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
    renderHeader("Settings", "Параметры интерфейса и AI-движка"),
    renderCard([
      renderKeyValues([
        ["Активная модель", `<code>${esc(settings.activeModel)}</code>`],
        ["Резервная модель", `<code>${esc(settings.fallbackModel)}</code>`],
        ["Стиль генерации", esc(tempLabel)],
        ["Память диалога", settings.enableHistory ? `🟢 Включена (${session.chatHistory.length}/12)` : "⚪ Выключена"],
        ["Контекст CXRNER DB", settings.enableDbContext ? "🟢 Автоматический" : "⚪ Отключён"],
        ...(owner
          ? [
              [
                "Канал для постов",
                settings.channelId ? `<code>${esc(settings.channelId)}</code>` : "⚪ Не задан (только превью)"
              ]
            ]
          : [])
      ])
    ]),
    "",
    "Нажми на параметр ниже для мгновенного переключения:"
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
    renderHeader("Help & Navigation", "Справочник модулей CXRNER CENTRAL 2.0"),
    "<b>Основные разделы:</b>",
    "▫️ <b>🧠 AI Assistant</b> — умный чат с памятью диалога и доступом к данным лейбла.",
    "▫️ <b>🎵 CXRNER MUSIC</b> — артисты, релизы, коды UPC, финансы 70/30, заявки и поиск.",
    "▫️ <b>✍️ Content Studio</b> — 10 форматов постов для канала с обязательным превью и подтверждением.",
    "▫️ <b>🎨 Design Studio</b> — концепты обложек, визуалов, брендинга и готовые промпты.",
    "▫️ <b>📊 Analytics</b> — реальная сводка по релизам, заявкам, AI и публикациям.",
    ...(owner
      ? [
          "▫️ <b>👤 Personal Workspace</b> — изолированная личная база задач, проектов, идей и заметок.",
          "▫️ <b>👑 OWNER PANEL</b> — диагностика систем, управление моделями Gemini, БД и вебхуком."
        ]
      : []),
    "",
    renderCard([
      "<b>Быстрые команды:</b>",
      "<code>/start</code> — главное меню",
      "<code>/ai &lt;запрос&gt;</code> — быстрый вопрос AI (или просто напиши текст)",
      "<code>/studio</code> — открыть Content Studio",
      "<code>/cxrner</code> — база лейбла CXRNER MUSIC",
      ...(owner ? ["<code>/owner</code> — панель владельца"] : []),
      "<code>/status</code> — экспресс-статус систем",
      "<code>/cancel</code> — отменить текущий ввод"
    ])
  ];

  return {
    text: lines.join("\n"),
    replyMarkup: helpKeyboard({ isOwnerUser: owner, isAdminUser: admin })
  };
}

export function buildProjectsHubScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const personalCount = getSystemState().personalFallbackItems.filter(
    (item) => item.category === "projects"
  ).length;

  return {
    text: [
      renderHeader("Projects Hub", "Управление релизами, кампаниями и проектами"),
      renderCard([
        "▫️ <b>Релизный пайплайн:</b> контроль заявок на отгрузке, модерации и с кодами UPC",
        "▫️ <b>Контент-кампании:</b> подготовка анонсов, пятничных дропов и баттлов",
        ...(owner
          ? [`▫️ <b>Личные проекты владельца:</b> быстрый переход в Personal Workspace (${personalCount} в кэше)`]
          : [])
      ]),
      "",
      "Выбери направление работы:"
    ].join("\n"),
    replyMarkup: projectsHubKeyboard({ isOwnerUser: owner })
  };
}

export function buildModulePlaceholderScreen(title, subtitle, description) {
  return {
    text: [renderHeader(title, subtitle), description].join("\n"),
    replyMarkup: inlineKeyboard([navRow("nav:back")])
  };
}
