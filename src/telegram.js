import { generateReply } from "./ai/gemini.js";
import {
  hydrateOwnerStateFromD1,
  isD1Bound,
  persistOwnerChatTurnToD1,
  syncOwnerSettingsToD1
} from "./db/personal-d1-service.js";
import { checkRateLimit, isAdmin, isOwner, validateUserInput } from "./security/access.js";
import {
  appendChatTurn,
  clearActiveFlow,
  getActiveFlow,
  getSettings,
  getSystemState,
  navigateTo,
  recordEvent,
  touchUser,
  updateSettings
} from "./state/store.js";
import {
  editMessageText,
  ensureWebhookSupportsCallbacks,
  sendChatAction,
  sendMessage
} from "./telegram/api.js";
import {
  handleCallbackQuery,
  registerCallbackPrefix,
  renderScreenByName
} from "./telegram/callbacks.js";
import { handleOwnerChannelAddFlow, handleOwnerChannelSetIdFlow } from "./services/channels.js";
import { handleOwnerCallback, handleOwnerContextFlow } from "./services/owner.js";
import { handleAiCallback } from "./services/ai-assistant.js";
import {
  handleCxrnerCallback,
  handleCxrnerSearchFlow,
  handleRoyaltyCalcFlow
} from "./services/cxrner.js";
import {
  handlePersonalAddFlow,
  handlePersonalCallback
} from "./services/personal.js";
import {
  handleContentBriefFlow,
  handleContentCallback,
  handleContentEditFlow,
  handleContentFormatSearchFlow,
  handleContentImageFlow,
  handleContentLinkEditFlow,
  handleContentMissingMetaFlow,
  handleIncomingMusicLinks
} from "./services/content.js";
import { extractUrls } from "./services/link-parser.js";
import {
  handleDesignBriefFlow,
  handleDesignCallback
} from "./services/design.js";
import { handleAnalyticsCallback } from "./services/analytics.js";
import { handleAutopilotCallback } from "./services/autopilot.js";
import { answerNoderaPrompt } from "./services/nodera-ai.js";
import { formatAiAnswerHtml } from "./services/editorial.js";
import { loadActiveFlowDurable, syncActiveFlowDurable } from "./db/draft-persistence.js";
import { recordBotVisitor } from "./core/nodera-db.js";
import { resolveWorkspaceContext } from "./core/context.js";
import {
  handleWorkspaceCallback,
  handleWorkspaceTextFlow,
  isMultiTenantActive,
  recoverPendingWorkspaceChannelFlow
} from "./services/nodera-ui.js";
import { handleOnboardingAuditFlow, handleOnboardingCallback, handleOnboardingSetupFlow } from "./services/onboarding.js";
import {
  handleGrowthCallback,
  handleGrowthCustomFlow
} from "./services/growth.js";
import { handleCalendarCallback } from "./services/calendar.js";
import { aiReplyKeyboard, inlineKeyboard, navRow } from "./ui/keyboards.js";
import {
  buildHelpScreen,
  buildHomeScreen,
  buildSettingsScreen
} from "./ui/screens.js";
import { esc, renderCard, renderHeader } from "./ui/theme.js";

export { sendMessage };

// Extensible flow handlers populated by domain modules
const flowHandlers = new Map();
export function registerFlowHandler(flowType, handler) {
  flowHandlers.set(flowType, handler);
}

registerCallbackPrefix("own:", handleOwnerCallback);
registerCallbackPrefix("ai:", handleAiCallback);
registerCallbackPrefix("cx:", handleCxrnerCallback);
registerCallbackPrefix("pw:", handlePersonalCallback);
registerCallbackPrefix("cs:", handleContentCallback);
registerCallbackPrefix("ap:", handleAutopilotCallback);
registerCallbackPrefix("onb:", handleOnboardingCallback);
registerCallbackPrefix("ws:", handleWorkspaceCallback);
registerCallbackPrefix("ds:", handleDesignCallback);
registerCallbackPrefix("an:", handleAnalyticsCallback);
registerCallbackPrefix("gr:", handleGrowthCallback);
registerCallbackPrefix("cal:", handleCalendarCallback);
registerFlowHandler("growth_custom", (ctx) =>
  handleGrowthCustomFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("owner_channel_setid", (ctx) =>
  handleOwnerChannelSetIdFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("owner_channel_add", (ctx) =>
  handleOwnerChannelAddFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("owner_ai_context", (ctx) =>
  handleOwnerContextFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("cxrner_search", (ctx) =>
  handleCxrnerSearchFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("royalty_calc", (ctx) =>
  handleRoyaltyCalcFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("personal_add", (ctx) =>
  handlePersonalAddFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("content_brief", (ctx) =>
  handleContentBriefFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("content_link", (ctx) => {
  const urls = extractUrls(ctx.text);
  if (urls.length > 0) {
    return handleIncomingMusicLinks({ ...ctx, urls, mode: "auto", sendMessageFn: sendMessage });
  }
  return handleContentBriefFlow({
    ...ctx,
    flow: { templateKey: "release" },
    sendMessageFn: sendMessage
  });
});
registerFlowHandler("friday_collector", (ctx) => {
  const urls = extractUrls(ctx.text);
  if (urls.length > 0) {
    return handleIncomingMusicLinks({
      ...ctx,
      urls,
      mode: "friday_collector",
      sendMessageFn: sendMessage
    });
  }
  return handleContentBriefFlow({
    ...ctx,
    flow: { templateKey: "friday_drop" },
    sendMessageFn: sendMessage
  });
});
registerFlowHandler("content_missing_meta", (ctx) =>
  handleContentMissingMetaFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("content_format_search", (ctx) =>
  handleContentFormatSearchFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("content_edit", (ctx) =>
  handleContentEditFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("content_link_edit", (ctx) =>
  handleContentLinkEditFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("content_image", (ctx) =>
  handleContentImageFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("ws_task_add", (ctx) =>
  handleWorkspaceTextFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("ws_mem_add", (ctx) =>
  handleWorkspaceTextFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("ws_channel_add", (ctx) =>
  handleWorkspaceTextFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("ws_profile_edit", (ctx) =>
  handleWorkspaceTextFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("onboarding_audit", (ctx) =>
  handleOnboardingAuditFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("onboarding_setup", (ctx) =>
  handleOnboardingSetupFlow({ ...ctx, sendMessageFn: sendMessage })
);
registerFlowHandler("design_brief", (ctx) =>
  handleDesignBriefFlow({ ...ctx, sendMessageFn: sendMessage })
);

export async function handleTelegramUpdate(update, env, meta = {}) {
  const sys = getSystemState();
  sys.metrics.totalUpdates += 1;

  if (meta?.origin) {
    await ensureWebhookSupportsCallbacks(env, meta.origin);
  }

  if (update?.callback_query) {
    await handleCallbackQuery(update.callback_query, env);
    return;
  }

  const message = update?.message || update?.edited_message;
  const chatId = message?.chat?.id;
  const from = message?.from;
  const userId = from?.id;

  if (!chatId || !userId) return;
  touchUser(from);
  await recordBotVisitor(env, from);
  await hydrateOwnerStateFromD1(userId, env);

  // Detect forwarded channel messages & recover durable activeFlow across Worker isolates
  let activeFlow = getActiveFlow(userId);
  const forwardedChat = message?.forward_origin?.chat || message?.forward_from_chat;
  const rawMsgText = String(message?.text || message?.caption || "").trim();
  if (!activeFlow && !rawMsgText.startsWith("/")) {
    activeFlow = await loadActiveFlowDurable(env, userId);
    if (!activeFlow && isMultiTenantActive(env)) {
      activeFlow = await recoverPendingWorkspaceChannelFlow(userId, env);
    }
  }

  if (activeFlow?.type === "set_channel" && forwardedChat?.id && isOwner(userId, env)) {
    const detectedId = forwardedChat.username ? `@${forwardedChat.username}` : String(forwardedChat.id);
    updateSettings({ channelId: detectedId });
    await syncOwnerSettingsToD1(userId, env, { channelId: detectedId });
    clearActiveFlow(userId);
    await sendMessage(
      env,
      chatId,
      `✅ Канал публикации сохранён: <code>${esc(detectedId)}</code> (${esc(forwardedChat.title || "Канал")})`,
      { replyMarkup: inlineKeyboard([navRow("set:home")]) }
    );
    return;
  }

  if (
    (activeFlow?.type === "owner_channel_setid" || activeFlow?.type === "owner_channel_add") &&
    forwardedChat?.id &&
    isOwner(userId, env)
  ) {
    const fn = activeFlow.type === "owner_channel_setid" ? handleOwnerChannelSetIdFlow : handleOwnerChannelAddFlow;
    await fn({ userId, chatId, text: "", forwardedChat, flow: activeFlow, env, sendMessageFn: sendMessage });
    return;
  }

  if (activeFlow?.type === "onboarding_audit" && forwardedChat?.id) {
    await handleOnboardingAuditFlow({ userId, chatId, text: "", forwardedChat, env, sendMessageFn: sendMessage });
    return;
  }

  if (activeFlow?.type === "ws_channel_add" && forwardedChat?.id) {
    await handleWorkspaceTextFlow({
      userId,
      chatId,
      text: "",
      forwardedChat,
      flow: activeFlow,
      env,
      sendMessageFn: sendMessage
    });
    return;
  }

  const photos = Array.isArray(message?.photo) ? message.photo : [];
  const bestPhotoFileId = photos.length > 0 ? photos[photos.length - 1]?.file_id : null;
  if (activeFlow?.type === "content_image" && bestPhotoFileId && (isAdmin(userId, env) || getSettings(env).guestMode !== "strict")) {
    await handleContentImageFlow({
      userId,
      chatId,
      text: "",
      photoFileId: bestPhotoFileId,
      flow: activeFlow,
      env,
      sendMessageFn: sendMessage
    });
    return;
  }

  const text = validateUserInput(message?.text || message?.caption || "");
  if (!text) return;

  const rl = checkRateLimit(userId, "ui");
  if (!rl.allowed) {
    await sendMessage(env, chatId, `⏳ Слишком много запросов. Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  // Normalize /command@botname -> /command
  const commandMatch = text.match(/^(\/[a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/);
  const cmd = commandMatch ? commandMatch[1].toLowerCase() : null;
  const cmdArg = commandMatch ? (commandMatch[2] || "").trim() : "";

  if (cmd === "/start") {
    clearActiveFlow(userId);
    navigateTo(userId, "home");
    recordEvent("command", "/start", userId);
    const home = await buildHomeScreen(userId, env);
    await sendMessage(env, chatId, home.text, { replyMarkup: home.replyMarkup });
    return;
  }

  if (cmd === "/help") {
    clearActiveFlow(userId);
    navigateTo(userId, "help");
    recordEvent("command", "/help", userId);
    const help = buildHelpScreen(userId, env);
    await sendMessage(env, chatId, help.text, { replyMarkup: help.replyMarkup });
    return;
  }

  const userIsAdmin = isAdmin(userId, env);
  if (!userIsAdmin && getSettings(env).guestMode === "strict") {
    const guestHome = await buildHomeScreen(userId, env);
    await sendMessage(env, chatId, guestHome.text, { replyMarkup: guestHome.replyMarkup });
    return;
  }
  if (!userIsAdmin && ["/settings", "/owner", "/cxrner", "/status"].includes(cmd)) {
    const guestHome = await buildHomeScreen(userId, env);
    await sendMessage(env, chatId, guestHome.text, { replyMarkup: guestHome.replyMarkup });
    return;
  }

  if (cmd === "/cancel") {
    clearActiveFlow(userId);
    const home = await buildHomeScreen(userId, env);
    await sendMessage(env, chatId, "✖️ Текущее действие отменено.", { replyMarkup: home.replyMarkup });
    return;
  }

  if (cmd === "/settings") {
    clearActiveFlow(userId);
    navigateTo(userId, "settings");
    const view = buildSettingsScreen(userId, env);
    await sendMessage(env, chatId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (cmd === "/owner") {
    if (!isOwner(userId, env)) {
      await sendMessage(env, chatId, "⛔ Доступ к OWNER PANEL разрешён только владельцу.");
      return;
    }
    clearActiveFlow(userId);
    navigateTo(userId, "own:home");
    const view = await renderScreenByName("own:home", userId, env);
    await sendMessage(env, chatId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (cmd === "/studio") {
    clearActiveFlow(userId);
    navigateTo(userId, "cs:home");
    const view = await renderScreenByName("cs:home", userId, env);
    await sendMessage(env, chatId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (cmd === "/id") {
    const uname = message.from?.username ? `@${message.from.username}` : "без username";
    await sendMessage(
      env,
      chatId,
      `🆔 Ваш Telegram ID: <code>${esc(String(userId))}</code> (${esc(uname)})`,
      { parseMode: "HTML" }
    );
    return;
  }

  if (cmd === "/cxrner") {
    if (!isOwner(userId, env)) {
      await sendMessage(env, chatId, "⛔ Этот раздел доступен только владельцу.");
      return;
    }
    clearActiveFlow(userId);
    navigateTo(userId, "cx:home");
    const view = await renderScreenByName("cx:home", userId, env);
    await sendMessage(env, chatId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (cmd === "/status") {
    if (!isOwner(userId, env)) {
      await sendMessage(env, chatId, "⛔ Команда доступна только владельцу платформы.");
      return;
    }
    recordEvent("command", "/status", userId);
    const aiReady = Boolean(env.GEMINI_API_KEY);
    const dbReady = Boolean(env.CXRNER_SUPABASE_URL && env.CXRNER_SUPABASE_SERVICE_ROLE_KEY);
    const d1Bound = isD1Bound(env);
    const personalReady =
      d1Bound || Boolean(env.PERSONAL_SUPABASE_URL && env.PERSONAL_SUPABASE_SERVICE_ROLE_KEY);
    const settings = getSettings(env);
    await sendMessage(
      env,
      chatId,
      [
        renderHeader("System Status", "Экспресс-проверка конфигурации"),
        renderCard([
          "🟢 <b>Telegram Bot API:</b> подключён",
          `${aiReady ? "🟢" : "⚪"} <b>Gemini AI:</b> ${aiReady ? esc(settings.activeModel) : "не настроен"}`,
          `${dbReady ? "🟢" : "⚪"} <b>CXRNER DB:</b> ${dbReady ? "Supabase подключён" : "не настроена"}`,
          `${personalReady ? "🟢" : "⚪"} <b>Personal DB:</b> ${d1Bound ? "Cloudflare D1 (cxrner_personal)" : personalReady ? "настроена" : "не настроена"}`,
          `📊 <b>AI-запросов:</b> ${sys.metrics.aiRequests} · Ошибок: ${sys.metrics.aiErrors}`
        ])
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow(null, true)]) }
    );
    return;
  }

  // Handle built-in set_channel text input flow
  if (activeFlow?.type === "set_channel" && isOwner(userId, env) && !cmd) {
    const trimmed = text.trim();
    if (trimmed === "-") {
      updateSettings({ channelId: "" });
      await syncOwnerSettingsToD1(userId, env, { channelId: "" });
      clearActiveFlow(userId);
      await sendMessage(env, chatId, "⚪ Канал публикации сброшен.", {
        replyMarkup: inlineKeyboard([navRow("set:home")])
      });
      return;
    }
    if (/^(@[a-zA-Z0-9_]{4,}|-100\d{5,})$/.test(trimmed)) {
      updateSettings({ channelId: trimmed });
      await syncOwnerSettingsToD1(userId, env, { channelId: trimmed });
      clearActiveFlow(userId);
      await sendMessage(env, chatId, `✅ Канал публикации сохранён: <code>${esc(trimmed)}</code>`, {
        replyMarkup: inlineKeyboard([navRow("set:home")])
      });
      return;
    }
    await sendMessage(
      env,
      chatId,
      "⚠️ Укажи корректный <code>@username</code> канала или ID вида <code>-100...</code>, либо нажми Отмена.",
      { replyMarkup: inlineKeyboard([navRow("set:home")]) }
    );
    return;
  }

  // Delegate to active wizard/input flows if no slash command was entered
  if (activeFlow && !cmd && flowHandlers.has(activeFlow.type)) {
    const handler = flowHandlers.get(activeFlow.type);
    await handler({ userId, chatId, text, flow: activeFlow, env });
    await syncActiveFlowDurable(env, userId, getActiveFlow(userId));
    return;
  }

  // Direct music link drop: CXRNER MUSIC owner/legacy mode only (never hijack NODERA customer messages)
  const isNoderaTenant = isMultiTenantActive(env) && !isOwner(userId, env);
  if (!isNoderaTenant && !cmd && (!activeFlow || activeFlow.type === "ai_chat")) {
    const detectedUrls = extractUrls(text);
    if (detectedUrls.length > 0) {
      await handleIncomingMusicLinks({
        userId,
        chatId,
        text,
        urls: detectedUrls,
        mode: "auto",
        env,
        sendMessageFn: sendMessage
      });
      return;
    }
  }

  // Default: AI Assistant prompt (/ai <text> or direct natural-language message)
  const prompt = cmd === "/ai" ? cmdArg : cmd ? "" : text;
  if (!prompt) {
    await sendMessage(
      env,
      chatId,
      "Напиши вопрос после <code>/ai</code> или отправь сообщение обычным текстом.",
      { replyMarkup: inlineKeyboard([navRow(null, true)]) }
    );
    return;
  }

  const aiLimit = checkRateLimit(userId, "ai");
  if (!aiLimit.allowed) {
    await sendMessage(env, chatId, `⏳ Лимит запросов к AI. Попробуй через ${aiLimit.retryAfterSec} сек.`);
    return;
  }

  if (!env.GEMINI_API_KEY) {
    await sendMessage(
      env,
      chatId,
      "⚪ <b>Gemini API пока не подключён.</b>\nПроверь секрет <code>GEMINI_API_KEY</code> в Cloudflare Secrets.",
      { replyMarkup: inlineKeyboard([navRow(null, true)]) }
    );
    return;
  }

  recordEvent("ai_query", prompt, userId);
  const noderaCustomer = isMultiTenantActive(env) && !isOwner(userId, env);
  const aiBrand = noderaCustomer ? "NODERA AI" : "CXRNER AI";
  const aiIcon = noderaCustomer ? "🟢" : "🟣";

  const statusMsg = await sendMessage(
    env,
    chatId,
    `⚡ <b>${aiBrand}</b> · Обрабатываю запрос…`,
    { parseMode: "HTML" }
  );
  await sendChatAction(env, chatId, "typing");

  const settings = getSettings(env);
  let bodyHtml;
  let answer = "";
  let answered = true;

  if (noderaCustomer) {
    const res = await answerNoderaPrompt({ userId, from: message.from || { id: userId }, prompt, env });
    bodyHtml = res.text;
    answer = res.plain;
    answered = res.ok;
  } else {
    answer = await generateReply(prompt, env, { userId });
    bodyHtml = formatAiAnswerHtml(answer);
  }

  if (settings.enableHistory && answered && answer) {
    appendChatTurn(userId, "user", prompt);
    appendChatTurn(userId, "model", answer);
    if (!noderaCustomer) {
      await persistOwnerChatTurnToD1(userId, env, {
        userText: prompt,
        modelText: answer,
        modelUsed: settings.activeModel
      });
    }
  }

  const statusMsgId = statusMsg?.result?.message_id;
  await editMessageText(env, chatId, statusMsgId, `${aiIcon} <b>${aiBrand}</b>\n\n${bodyHtml}`, {
    parseMode: "HTML",
    replyMarkup: aiReplyKeyboard()
  });
}
