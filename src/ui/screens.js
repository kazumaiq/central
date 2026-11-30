import { isD1Bound } from "../db/personal-d1-service.js";
import { checkProjectConfigured } from "../db/supabase.js";
import { isAdmin, isOwner } from "../security/access.js";
import { fetchLabelArtists, fetchUnifiedReleases } from "../services/cxrner.js";
import { buildNoderaHomeScreen, isMultiTenantActive } from "../services/nodera-ui.js";
import { listPersonalItems } from "../services/personal.js";
import { getSession, getSettings } from "../state/store.js";
import { buildGuideHomeView, consumeSectionHint } from "./hints.js";
import {
  btn,
  inlineKeyboard,
  mainMenuKeyboard,
  navRow,
  projectsHubKeyboard,
  settingsKeyboard
} from "./keyboards.js";
import { esc, renderCard, renderHeader, renderKeyValues, renderScreen } from "./theme.js";

export async function buildHomeScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const admin = isAdmin(userId, env);

  if (!owner && !admin) {
    if (isMultiTenantActive(env)) {
      return buildNoderaHomeScreen(userId, env);
    }
    const settings = getSettings(env);
    if (settings.guestMode === "strict") {
      return {
        text: renderScreen({
          title: "Закрытый доступ",
          subtitle: "Система управления CXRNER MUSIC",
          sections: [
            "🔒 Доступ ограничен командой <b>CXRNER MUSIC</b>.",
            "Отправить релиз можно через официального бота: @moder_cxrner_bot."
          ]
        }),
        replyMarkup: mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false })
      };
    }

    return {
      text: renderScreen({
        title: "AI-студия CXRNER",
        subtitle: "Умный помощник, контент и дизайн в одном боте",
        sections: [
          renderCard([
            "🤖 <b>AI Assistant</b> — задайте любой вопрос прямо в чат",
            "✍️ <b>Создать пост</b> — отправьте ссылку на трек или тему, и бот оформит публикацию",
            "🎨 <b>Дизайн-студия</b> — концепции обложек 3000×3000 и готовые промпты",
            "🎵 <b>CXRNER MUSIC</b> — дистрибуция на 150+ площадок · роялти 70/30"
          ])
        ],
        action: "Просто напишите сообщение, пришлите ссылку или выберите инструмент ниже:"
      }),
      replyMarkup: mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false })
    };
  }

  const aiReady = Boolean(env.GEMINI_API_KEY || env.OPENROUTER_API_KEY);
  const labelDbReady = await checkProjectConfigured(env, "cxrner");
  const personalDbReady = isD1Bound(env) || (await checkProjectConfigured(env, "personal"));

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

  const statusLines = [
    `🤖 <b>AI-помощник:</b> ${aiReady ? "работает" : "требует настройки"}`,
    ...(owner
      ? [`🗂️ <b>Личное хранилище:</b> ${personalDbReady ? "подключено" : "локальный режим"}`]
      : []),
    `🎵 <b>База лейбла:</b> ${labelDbReady ? "подключена" : "ожидает подключения"}`
  ];

  const summaryLine = owner
    ? `Артистов: <b>${artists.length}</b> · Релизов: <b>${approvedReleasesCount}</b> · Задач: <b>${activeTasksCount}</b>`
    : `Артистов: <b>${artists.length}</b> · Релизов: <b>${approvedReleasesCount}</b>`;

  return {
    text: renderScreen({
      title: "Главное меню",
      subtitle: "Центр управления лейблом CXRNER MUSIC",
      sections: [renderCard(statusLines), summaryLine],
      action: "Отправьте ссылку на трек для быстрого поста или выберите раздел:"
    }),
    replyMarkup: mainMenuKeyboard({ isOwnerUser: owner, isAdminUser: admin })
  };
}

export function buildGuestFaqScreen() {
  return {
    text: renderScreen({
      title: "О лейбле CXRNER MUSIC",
      subtitle: "Условия дистрибуции и сотрудничества",
      sections: [
        renderCard([
          "💰 <b>Роялти:</b> 70% артисту / 30% лейблу (выплаты: 15.03, 15.06, 15.09, 15.12)",
          "🌍 <b>Площадки:</b> Spotify, Apple Music, Яндекс Музыка, VK Музыка, Звук, TikTok, YouTube (150+ DSP)",
          "⏱ <b>Модерация:</b> 24–72 часа",
          "🎯 <b>Промо:</b> бесплатный питчинг редакторам при подаче за 3–4 недели"
        ]),
        "Подать релиз: @moder_cxrner_bot · Основатель: @kazumaiq"
      ]
    }),
    replyMarkup: inlineKeyboard([[btn("🏠 Главное меню", "nav:home")]])
  };
}

export function buildSettingsScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const settings = getSettings(env);
  const session = getSession(userId);
  const hint = consumeSectionHint(userId, "settings", env);

  const tempLabel =
    settings.temperature <= 0.4
      ? "Точный"
      : settings.temperature >= 0.85
        ? "Креативный"
        : "Сбалансированный";

  return {
    text: renderScreen({
      title: "Настройки",
      subtitle: "Поведение AI, каналы и интерфейс",
      hint,
      sections: [
        renderCard([
          renderKeyValues([
            ["Стиль генерации", esc(tempLabel)],
            ["Память диалога", settings.enableHistory ? `включена (${session.chatHistory.length}/12)` : "выключена"],
            ["Контекст базы данных", settings.enableDbContext ? "включён" : "выключен"],
            ["Подсказки разделов", settings.enableHints !== false ? "включены" : "выключены"],
            ["Уведомления", settings.enableNotifications !== false ? "включены" : "выключены"],
            ...(owner ? [["Основной канал", `<code>${esc(settings.channelId || "не задан")}</code>`]] : [])
          ])
        ])
      ],
      action: "Выберите параметр для изменения:"
    }),
    replyMarkup: settingsKeyboard(settings, { isOwnerUser: owner })
  };
}

export function buildSettingsStyleScreen(env = {}) {
  const settings = getSettings(env);
  const mark = (v) => (Math.abs((settings.temperature ?? 0.65) - v) < 0.1 ? "● " : "");
  return {
    text: renderScreen({
      title: "Стиль генерации",
      subtitle: "Насколько свободно AI формулирует ответы",
      sections: [
        renderCard([
          "🎯 <b>Точный</b> — строгие факты и спокойные формулировки.",
          "⚖️ <b>Сбалансированный</b> — оптимально для постов и задач.",
          "🔥 <b>Креативный</b> — более яркие образы и идеи."
        ])
      ],
      action: "Выберите режим:"
    }),
    replyMarkup: inlineKeyboard([
      [btn(`${mark(0.3)}🎯 Точный`, "set:temp:0.3"), btn(`${mark(0.65)}⚖️ Сбалансированный`, "set:temp:0.65")],
      [btn(`${mark(0.9)}🔥 Креативный`, "set:temp:0.9")],
      navRow("set:home")
    ])
  };
}

export function buildHelpScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const admin = isAdmin(userId, env);

  if (!owner && !admin) {
    return buildGuestFaqScreen();
  }

  return buildGuideHomeView();
}

export async function buildProjectsHubScreen(userId, env = {}) {
  const owner = isOwner(userId, env);
  const hint = consumeSectionHint(userId, "projects", env);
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
    text: renderScreen({
      title: "Мои проекты",
      subtitle: "Проекты, задачи, заметки, идеи и планы",
      hint,
      sections: [
        renderCard([
          ...(owner ? [`▫️ <b>Активных записей:</b> ${activeCount}`] : []),
          "▫️ <b>Быстрая запись:</b> добавляйте задачи и заметки в одно касание",
          "▫️ <b>AI-планировщик:</b> помогает расставить приоритеты"
        ])
      ],
      action: "Выберите раздел:"
    }),
    replyMarkup: projectsHubKeyboard({ isOwnerUser: owner })
  };
}
