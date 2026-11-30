import { generateReply } from "./ai/gemini.js";

const parseAdminIds = (value = "") =>
  new Set(value.split(",").map((id) => id.trim()).filter(Boolean));

async function telegramRequest(env, method, payload) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured");

  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    }
  );

  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(`Telegram API error: ${result.description || response.status}`);
  }
  return result;
}

export async function sendMessage(env, chatId, text) {
  return telegramRequest(env, "sendMessage", {
    chat_id: chatId,
    text: String(text).slice(0, 4000),
    disable_web_page_preview: true
  });
}

export async function handleTelegramUpdate(update, env) {
  const message = update?.message;
  const chatId = message?.chat?.id;
  const fromId = message?.from?.id;
  const text = message?.text?.trim();

  if (!chatId || !fromId || !text) return;

  const admins = parseAdminIds(env.ADMIN_TELEGRAM_IDS);
  if (admins.size === 0 || !admins.has(String(fromId))) {
    await sendMessage(env, chatId, "Доступ закрыт. CXRNER CENTRAL находится в режиме настройки.");
    return;
  }

  if (text === "/start" || text === "/help") {
    await sendMessage(
      env,
      chatId,
      "CXRNER CENTRAL\n\nAI-центр управления CXRNER MUSIC.\n\n/start - запуск\n/help - помощь\n/status - состояние сервисов\n/ai <вопрос> - задать вопрос AI"
    );
    return;
  }

  if (text === "/status") {
    const aiReady = Boolean(env.GEMINI_API_KEY);
    const dbReady = Boolean(env.CXRNER_SUPABASE_URL && env.CXRNER_SUPABASE_SERVICE_ROLE_KEY);
    await sendMessage(
      env,
      chatId,
      `CXRNER CENTRAL\nTelegram: OK\nGemini: ${aiReady ? "configured" : "not configured"}\nCXRNER DB: ${dbReady ? "configured" : "not configured"}\nPersonal DB: ${env.PERSONAL_SUPABASE_URL ? "configured" : "not configured"}\n\nЭто проверка конфигурации, не полная проверка доступности сервисов.`
    );
    return;
  }

  const prompt = text.startsWith("/ai ") ? text.slice(4).trim() : text;
  if (!prompt) {
    await sendMessage(env, chatId, "Напиши вопрос после /ai или отправь сообщение обычным текстом.");
    return;
  }

  if (!env.GEMINI_API_KEY) {
    await sendMessage(env, chatId, "AI пока не подключён. Добавь GEMINI_API_KEY в Cloudflare Secrets.");
    return;
  }

  await sendMessage(env, chatId, "⏳ Запрос принят. Обращаюсь к Gemini...");
  try {
    await telegramRequest(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  } catch {
    // Typing indicator is optional; continue with the AI request.
  }

  const answer = await generateReply(prompt, env);
  await sendMessage(env, chatId, answer);
}
