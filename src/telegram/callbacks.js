import {
  acquireActionLock,
  authorizeCallback,
  checkRateLimit,
  isOwner
} from "../security/access.js";
import {
  clearOwnerChatHistoryInD1,
  hydrateOwnerStateFromD1,
  syncOwnerSettingsToD1
} from "../db/personal-d1-service.js";
import { syncActiveFlowDurable } from "../db/draft-persistence.js";
import { recordBotVisitor } from "../core/nodera-db.js";
import {
  clearActiveFlow,
  clearChatHistory,
  getActiveFlow,
  getSettings,
  navigateTo,
  popNavigation,
  recordEvent,
  setActiveFlow,
  touchUser,
  updateSettings
} from "../state/store.js";
import { answerCallbackQuery, editMessageText } from "./api.js";
import { buildGuideTopicView } from "../ui/hints.js";
import {
  buildGuestFaqScreen,
  buildHelpScreen,
  buildHomeScreen,
  buildProjectsHubScreen,
  buildSettingsScreen,
  buildSettingsStyleScreen
} from "../ui/screens.js";
import { inlineKeyboard, navRow } from "../ui/keyboards.js";
import { renderHeader } from "../ui/theme.js";

// Extensible module registry populated as Phases 3–7 register their specialized handlers
const prefixHandlers = [];

export function registerCallbackPrefix(prefix, handler) {
  const existingIdx = prefixHandlers.findIndex((item) => item.prefix === prefix);
  if (existingIdx >= 0) {
    prefixHandlers[existingIdx].handler = handler;
  } else {
    prefixHandlers.push({ prefix, handler });
  }
}

export async function renderScreenByName(screenName, userId, env) {
  switch (screenName) {
    case "home":
      return buildHomeScreen(userId, env);
    case "settings":
      return buildSettingsScreen(userId, env);
    case "help":
      return buildHelpScreen(userId, env);
    case "projects":
      return buildProjectsHubScreen(userId, env);
    default: {
      // Allow registered modules to resolve screen names on back navigation
      for (const { prefix, handler } of prefixHandlers) {
        if (screenName.startsWith(prefix) && typeof handler.renderScreen === "function") {
          const view = await handler.renderScreen(screenName, userId, env);
          if (view) return view;
        }
      }
      return buildHomeScreen(userId, env);
    }
  }
}

export async function handleCallbackQuery(callbackQuery, env) {
  const queryId = callbackQuery?.id;
  const from = callbackQuery?.from;
  const userId = from?.id;
  const chatId = callbackQuery?.message?.chat?.id;
  const messageId = callbackQuery?.message?.message_id;
  const data = String(callbackQuery?.data || "").trim();

  if (!userId || !chatId || !data) {
    await answerCallbackQuery(env, queryId);
    return;
  }

  touchUser(from);
  await recordBotVisitor(env, from);
  await hydrateOwnerStateFromD1(userId, env);

  // Rate limit protection
  const rl = checkRateLimit(userId, "ui");
  if (!rl.allowed) {
    await answerCallbackQuery(env, queryId, `⏳ Подожди ${rl.retryAfterSec} сек.`, true);
    return;
  }

  // Double-tap guard
  if (!acquireActionLock(userId, `cb:${data}`, 900)) {
    await answerCallbackQuery(env, queryId, "⏳ Действие уже выполняется…");
    return;
  }

  // Security & RBAC check
  const auth = authorizeCallback(userId, data, env);
  if (!auth.allowed) {
    recordEvent("security_denied", `Blocked ${data}`, userId);
    await answerCallbackQuery(env, queryId, auth.reason, true);
    return;
  }

  recordEvent("callback", data, userId);

  // Core navigation routes
  if (data === "nav:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "home");
    const view = await buildHomeScreen(userId, env);
    await answerCallbackQuery(env, queryId, "Главное меню");
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "nav:back") {
    clearActiveFlow(userId);
    const targetScreen = popNavigation(userId);
    const view = await renderScreenByName(targetScreen, userId, env);
    await answerCallbackQuery(env, queryId, "Назад");
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "nav:help") {
    clearActiveFlow(userId);
    navigateTo(userId, "help");
    const view = buildHelpScreen(userId, env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("help:")) {
    const topicKey = data.slice("help:".length);
    const isNoderaTenant =
      String(env.NODERA_MULTI_TENANT_ENABLED || "").toLowerCase() === "true" &&
      Boolean(env.NODERA_DB) &&
      !isOwner(userId, env);
    const view = buildGuideTopicView(topicKey, { isNoderaTenant });
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "guest:faq") {
    const view = buildGuestFaqScreen();
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "prj:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "projects");
    const view = await buildProjectsHubScreen(userId, env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Settings routes
  if (data.startsWith("set:")) {
    const settings = getSettings(env);
    let toast = "";

    if (data === "set:home") {
      clearActiveFlow(userId);
      navigateTo(userId, "settings");
    } else if (data === "set:style") {
      await answerCallbackQuery(env, queryId);
      const view = buildSettingsStyleScreen(env);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    } else if (data === "set:toggle:hints") {
      const nextHints = settings.enableHints === false;
      updateSettings({ enableHints: nextHints });
      toast = nextHints ? "💡 Подсказки включены" : "⚪ Подсказки выключены";
    } else if (data === "set:toggle:notif") {
      const nextNotif = settings.enableNotifications === false;
      updateSettings({ enableNotifications: nextNotif });
      toast = nextNotif ? "🔔 Уведомления включены" : "⚪ Уведомления выключены";
    } else if (data === "set:toggle:history") {
      const nextHist = !settings.enableHistory;
      updateSettings({ enableHistory: nextHist });
      await syncOwnerSettingsToD1(userId, env, { enableHistory: nextHist });
      toast = nextHist ? "🧠 Память диалога включена" : "⚪ Память диалога выключена";
    } else if (data === "set:toggle:db") {
      const nextDb = !settings.enableDbContext;
      updateSettings({ enableDbContext: nextDb });
      await syncOwnerSettingsToD1(userId, env, { enableDbContext: nextDb });
      toast = nextDb ? "🗄 Контекст БД включён" : "⚪ Контекст БД выключен";
    } else if (data.startsWith("set:temp:")) {
      const val = Number(data.slice("set:temp:".length));
      if ([0.3, 0.65, 0.9].includes(val)) {
        updateSettings({ temperature: val });
        await syncOwnerSettingsToD1(userId, env, { temperature: val });
        toast = `Температура генерации: ${val}`;
      }
    } else if (data === "set:mut:channel" && isOwner(userId, env)) {
      setActiveFlow(userId, { type: "set_channel" });
      await answerCallbackQuery(env, queryId, "Настройка канала");
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Канал публикации", "Настройка Telegram-канала CXRNER MUSIC"),
          "Отправь <code>@username</code> канала (например, <code>@cxrnermusic</code>) или числовой ID (<code>-100...</code>), либо перешли сюда любое сообщение из канала.",
          "",
          "<i>Убедись, что бот добавлен в администраторы канала с правом публикации сообщений. Отправь <code>-</code> чтобы сбросить канал.</i>"
        ].join("\n"),
        { replyMarkup: inlineKeyboard([navRow("set:home")]) }
      );
      return;
    }

    const view = buildSettingsScreen(userId, env);
    await answerCallbackQuery(env, queryId, toast);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Quick global AI clear if module not yet overriding
  if (data === "ai:clear" && !prefixHandlers.some((p) => p.prefix === "ai:")) {
    clearChatHistory(userId);
    await clearOwnerChatHistoryInD1(userId, env);
    await answerCallbackQuery(env, queryId, "🧹 История диалога очищена");
    const view = buildSettingsScreen(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Delegate to registered domain handlers (Owner Panel, AI, CXRNER DB, Content Studio, Design, Personal, Analytics)
  for (const { prefix, handler } of prefixHandlers) {
    if (data.startsWith(prefix)) {
      await handler({ callbackQuery, queryId, userId, chatId, messageId, data, env });
      await syncActiveFlowDurable(env, userId, getActiveFlow(userId));
      return;
    }
  }

  // Graceful fallback for stale/outdated callback buttons
  navigateTo(userId, "home");
  const fallbackView = await buildHomeScreen(userId, env);
  await answerCallbackQuery(env, queryId, "🔄 Раздел обновлён");
  await editMessageText(env, chatId, messageId, fallbackView.text, {
    replyMarkup: fallbackView.replyMarkup
  });
}
