import { generateReply } from "../ai/gemini.js";
import {
  clearOwnerChatHistoryInD1,
  persistOwnerChatTurnToD1,
  syncOwnerSettingsToD1
} from "../db/personal-d1-service.js";
import { checkRateLimit, isAdmin, isOwner } from "../security/access.js";
import {
  appendChatTurn,
  clearActiveFlow,
  clearChatHistory,
  getSession,
  getSettings,
  navigateTo,
  recordEvent,
  setActiveFlow,
  updateSettings
} from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendChatAction } from "../telegram/api.js";
import { aiAssistantKeyboard, aiReplyKeyboard, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { consumeSectionHint } from "../ui/hints.js";
import { renderCard, renderHeader, renderKeyValues, renderScreen } from "../ui/theme.js";
import { isMultiTenantActive } from "./nodera-ui.js";
import { formatAiAnswerHtml } from "./editorial.js";
import { answerNoderaPrompt } from "./nodera-ai.js";

function isNoderaCustomer(userId, env = {}) {
  return isMultiTenantActive(env) && !isOwner(userId, env);
}

const QUICK_PROMPTS = {
  summary:
    "Сделай краткую управленческую сводку по текущему состоянию лейбла CXRNER MUSIC на основе доступных данных базы: резиденты, последние заявки/релизы, узкие места и 3 приоритетных действия на сегодня.",
  promo:
    "Предложи 3 сильные креативные механики продвижения нового релиза артиста CXRNER MUSIC (Яндекс Музыка, VK Музыка, Telegram, Shorts/TikTok) с нулевым рекламным бюджетом.",
  forms:
    "Проанализируй последние заявки на дистрибуцию из базы CXRNER MUSIC: какие статусы преобладают, есть ли релизы без UPC или на модерации, и на что обратить внимание A&R-менеджеру."
};

const NODERA_QUICK_PROMPTS = {
  ideas:
    "Дай 5 готовых идей постов для моего Telegram-канала прямо сейчас. Для каждой: <b>рабочий заголовок</b>, угол подачи в одну строку и формат (разбор, кейс, опрос, инструкция, подборка). Если ниша не очевидна — предложи универсально сильные идеи, которые легко адаптировать. В конце — один короткий вопрос, чтобы следующая подборка стала точнее.",
  promo:
    "Дай 3 реалистичные механики органического роста и вовлечения для моего Telegram-канала без бюджета: что именно сделать, как это выглядит на практике и первый шаг на сегодня. Без выдуманной статистики.",
  summary:
    "Составь план контента и вовлечения на ближайшую неделю: 3 приоритетных шага, для каждого — что опубликовать или сделать и зачем. Сразу готовый план, без встречных вопросов."
};

export function buildAiHomeView(userId, env = {}) {
  const settings = getSettings(env);
  const session = getSession(userId);
  const aiReady = Boolean(env.GEMINI_API_KEY || env.OPENROUTER_API_KEY);
  const hint = consumeSectionHint(userId, "ai", env);
  const nodera = isNoderaCustomer(userId, env);

  return {
    text: renderScreen({
      title: nodera ? "NODERA · AI-ассистент" : "AI Assistant",
      subtitle: nodera ? "Персональный AI-ассистент вашего проекта" : "Умный помощник по управлению лейблом",
      hint,
      sections: [
        renderCard([
          renderKeyValues([
            ["AI-помощник", aiReady ? "работает" : "требует настройки"],
            ["Память диалога", settings.enableHistory ? `включена (${session.chatHistory.length}/12)` : "выключена"],
            [nodera ? "Профиль и память" : "Контекст базы", nodera ? "изолированы" : settings.enableDbContext ? "подключён" : "выключен"]
          ])
        ])
      ],
      action: "Напишите вопрос в чат или выберите готовый сценарий:"
    }),
    replyMarkup: aiAssistantKeyboard({
      hasHistory: session.chatHistory.length > 0,
      isAdminUser: isAdmin(userId, env),
      isNoderaTenant: nodera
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

  const nodera = isNoderaCustomer(userId, env);
  const brandLabel = nodera ? "NODERA AI" : "CXRNER AI";
  const brandIcon = nodera ? "🟢" : "🟣";

  await editMessageText(
    env,
    chatId,
    messageId,
    `⚡ <b>${brandLabel}</b> · Анализирую контекст и формирую ответ…`,
    { parseMode: "HTML" }
  );
  await sendChatAction(env, chatId, "typing");

  const settings = getSettings(env);
  let bodyHtml;
  let answer = "";
  let answered = true;

  if (nodera) {
    const res = await answerNoderaPrompt({ userId, from: { id: userId }, prompt, env });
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
    if (!nodera) {
      await persistOwnerChatTurnToD1(userId, env, {
        userText: prompt,
        modelText: answer,
        modelUsed: settings.activeModel
      });
    }
  }

  await editMessageText(env, chatId, messageId, `${brandIcon} <b>${brandLabel}</b>\n\n${bodyHtml}`, {
    parseMode: "HTML",
    replyMarkup: aiReplyKeyboard()
  });
}

export async function handleAiCallback({ queryId, userId, chatId, messageId, data, env }) {
  const nodera = isNoderaCustomer(userId, env);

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
    await answerCallbackQuery(env, queryId, "Жду ваш вопрос");
    const examples = nodera
      ? [
          "• <i>«Придумай 5 тем для постов в мой Telegram-канал»</i>",
          "• <i>«Напиши короткий анонс нового продукта без воды»</i>",
          "• <i>«Как поднять вовлечённость и реакции в канале?»</i>"
        ]
      : [
          "• <i>«Разбери статус последних заявок и релизов»</i>",
          "• <i>«Составь план промо пятничного фонк-релиза»</i>",
          "• <i>«Посчитай выплату артисту 70/30 с 84 500 ₽ и напиши отчёт»</i>"
        ];
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Новый запрос к AI", "Режим диалога с памятью контекста"),
        "Отправьте задачу или вопрос обычным сообщением:",
        "",
        ...examples
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("ai:home")]) }
    );
    return;
  }

  if (data === "ai:toggle:db") {
    const settings = getSettings(env);
    const nextDb = !settings.enableDbContext;
    updateSettings({ enableDbContext: nextDb });
    if (!nodera) {
      await syncOwnerSettingsToD1(userId, env, { enableDbContext: nextDb });
    }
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
    if (!nodera) {
      await clearOwnerChatHistoryInD1(userId, env);
    }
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
          nodera
            ? "▫️ <b>Изоляция воркспейса:</b> профиль проекта, память AI и история доступны только внутри вашего рабочего пространства."
            : "▫️ <b>Разделение слоёв:</b> системные правила лейбла, контекст пользователя и выборочные срезы БД изолированы.",
          "▫️ <b>Экономия и скорость:</b> в модель передаются только релевантные запросу данные.",
          "▫️ <b>Точность:</b> факты проекта отделены от предположений, модель не выдумывает статистику.",
          "▫️ <b>Надёжность:</b> при перегрузке основной модели срабатывает автоматический резервный переход."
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
    const prompt = nodera ? NODERA_QUICK_PROMPTS[key] || NODERA_QUICK_PROMPTS.ideas : QUICK_PROMPTS[key];
    if (!prompt) {
      await answerCallbackQuery(env, queryId, "Сценарий не найден");
      return;
    }
    getSession(userId).lastPrompt = prompt;
    await answerCallbackQuery(env, queryId, "Запускаю AI-сценарий…");
    await executeQuickAiPrompt({ prompt, userId, chatId, messageId, env });
  }
}

handleAiCallback.renderScreen = async (_screenName, userId, env) => buildAiHomeView(userId, env);
