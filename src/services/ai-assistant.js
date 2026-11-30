import { generateReply } from "../ai/gemini.js";
import {
  clearOwnerChatHistoryInD1,
  persistOwnerChatTurnToD1,
  syncOwnerSettingsToD1
} from "../db/personal-d1-service.js";
import { checkRateLimit, isAdmin } from "../security/access.js";
import {
  appendChatTurn,
  clearActiveFlow,
  clearChatHistory,
  getSession,
  getSettings,
  getSystemState,
  navigateTo,
  recordEvent,
  setActiveFlow,
  updateSettings
} from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendChatAction } from "../telegram/api.js";
import { aiAssistantKeyboard, aiReplyKeyboard, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { consumeSectionHint } from "../ui/hints.js";
import { esc, formatLatency, renderCard, renderHeader, renderKeyValues, renderScreen } from "../ui/theme.js";

const QUICK_PROMPTS = {
  summary:
    "Сделай краткую управленческую сводку по текущему состоянию лейбла CXRNER MUSIC на основе доступных данных базы: резиденты, последние заявки/релизы, узкие места и 3 приоритетных действия на сегодня.",
  promo:
    "Предложи 3 сильные креативные механики продвижения нового релиза артиста CXRNER MUSIC (Яндекс Музыка, VK Музыка, Telegram, Shorts/TikTok) с нулевым рекламным бюджетом.",
  forms:
    "Проанализируй последние заявки на дистрибуцию из базы CXRNER MUSIC: какие статусы преобладают, есть ли релизы без UPC или на модерации, и на что обратить внимание A&R-менеджеру."
};

export function buildAiHomeView(userId, env = {}) {
  const settings = getSettings(env);
  const session = getSession(userId);
  const aiReady = Boolean(env.GEMINI_API_KEY || env.OPENROUTER_API_KEY);
  const hint = consumeSectionHint(userId, "ai", env);

  return {
    text: renderScreen({
      title: "AI Assistant",
      subtitle: "Умный помощник по управлению лейблом",
      hint,
      sections: [
        renderCard([
          renderKeyValues([
            ["AI-помощник", aiReady ? "работает" : "требует настройки"],
            ["Память диалога", settings.enableHistory ? `включена (${session.chatHistory.length}/12)` : "выключена"],
            ["Контекст базы", settings.enableDbContext ? "подключён" : "выключен"]
          ])
        ])
      ],
      action: "Напишите вопрос в чат или выберите готовый сценарий:"
    }),
    replyMarkup: aiAssistantKeyboard({
      hasHistory: session.chatHistory.length > 0,
      isAdminUser: isAdmin(userId, env)
    })
  };
}

async function executeQuickAiPrompt({ prompt, userId, chatId, messageId, env }) {
  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await editMessageText(
      env,
      chatId,
      messageId,
      `⏳ Превышен лимит запросов к AI. Подожди ${rl.retryAfterSec} сек.`,
      { replyMarkup: inlineKeyboard([navRow("ai:home")]) }
    );
    return;
  }

  await editMessageText(
    env,
    chatId,
    messageId,
    "⚡ <b>CXRNER AI</b> · Анализирую контекст и формирую ответ…",
    { parseMode: "HTML" }
  );
  await sendChatAction(env, chatId, "typing");

  const answer = await generateReply(prompt, env, { userId });
  const settings = getSettings(env);
  if (settings.enableHistory) {
    appendChatTurn(userId, "user", prompt);
    appendChatTurn(userId, "model", answer);
    await persistOwnerChatTurnToD1(userId, env, {
      userText: prompt,
      modelText: answer,
      modelUsed: settings.activeModel
    });
  }

  await editMessageText(env, chatId, messageId, `🟣 <b>CXRNER AI</b>\n\n${esc(answer)}`, {
    parseMode: "HTML",
    replyMarkup: aiReplyKeyboard()
  });
}

export async function handleAiCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "ai:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "ai:home");
    const view = buildAiHomeView(userId, env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ai:prompt") {
    setActiveFlow(userId, { type: "ai_chat" });
    await answerCallbackQuery(env, queryId, "Жду твой вопрос");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Новый запрос к AI", "Режим диалога с памятью контекста"),
        "Отправь задачу или вопрос обычным сообщением:",
        "",
        "• <i>«Разбери статус последних заявок и релизов»</i>",
        "• <i>«Составь план промо пятничного фонк-релиза»</i>",
        "• <i>«Посчитай выплату артисту 70/30 с 84 500 ₽ и напиши отчёт»</i>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("ai:home")]) }
    );
    return;
  }

  if (data === "ai:toggle:db") {
    const settings = getSettings(env);
    const nextDb = !settings.enableDbContext;
    updateSettings({ enableDbContext: nextDb });
    await syncOwnerSettingsToD1(userId, env, { enableDbContext: nextDb });
    await answerCallbackQuery(
      env,
      queryId,
      nextDb ? "🗄 Контекст БД включён" : "⚪ Контекст БД выключен"
    );
    const view = buildAiHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ai:clear") {
    clearChatHistory(userId);
    await clearOwnerChatHistoryInD1(userId, env);
    recordEvent("ai_memory_clear", "Cleared conversation history", userId);
    await answerCallbackQuery(env, queryId, "🧹 Память диалога очищена");
    const view = buildAiHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ai:info") {
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Архитектура AI Assistant", "Как работает память и защита данных"),
        renderCard([
          "▫️ <b>Разделение слоёв:</b> системные правила лейбла, контекст пользователя и выборочные срезы БД изолированы.",
          "▫️ <b>Экономия и скорость:</b> в модель передаются только релевантные запросу записи, а не вся база.",
          "▫️ <b>Защита от инъекций:</b> все поля заявок оборачиваются в защитный контейнер.",
          "▫️ <b>Надёжность:</b> при перегрузке основной модели срабатывает автоматический переход на резервную Flash-модель."
        ])
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("ai:home")]) }
    );
    return;
  }

  if (data === "ai:retry") {
    const session = getSession(userId);
    if (!session.lastPrompt) {
      await answerCallbackQuery(env, queryId, "Нет предыдущего запроса для повтора", true);
      return;
    }
    await answerCallbackQuery(env, queryId, "Повторяю генерацию…");
    await executeQuickAiPrompt({
      prompt: session.lastPrompt,
      userId,
      chatId,
      messageId,
      env
    });
    return;
  }

  if (data.startsWith("ai:quick:")) {
    const key = data.slice("ai:quick:".length);
    const prompt = QUICK_PROMPTS[key];
    if (!prompt) {
      await answerCallbackQuery(env, queryId, "Сценарий не найден");
      return;
    }
    await answerCallbackQuery(env, queryId, "Запускаю AI-сценарий…");
    await executeQuickAiPrompt({ prompt, userId, chatId, messageId, env });
  }
}

handleAiCallback.renderScreen = async (_screenName, userId, env) => buildAiHomeView(userId, env);
