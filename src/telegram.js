import { generateReply } from "./ai/gemini.js";
import { checkRateLimit, isAdmin, validateUserInput } from "./security/access.js";
import { getSystemState, recordEvent, touchUser } from "./state/store.js";
import { ensureWebhookSupportsCallbacks, sendChatAction, sendMessage } from "./telegram/api.js";

export { sendMessage };

export async function handleTelegramUpdate(update, env, meta = {}) {
  const sys = getSystemState();
  sys.metrics.totalUpdates += 1;

  if (meta?.origin) {
    await ensureWebhookSupportsCallbacks(env, meta.origin);
  }

  const message = update?.message;
  const chatId = message?.chat?.id;
  const from = message?.from;
  const fromId = from?.id;
  const text = validateUserInput(message?.text || "");

  if (!chatId || !fromId || !text) return;

  touchUser(from);

  const rl = checkRateLimit(fromId, "ui");
  if (!rl.allowed) {
    await sendMessage(env, chatId, `⏳ Слишком много запросов. Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  if (!isAdmin(fromId, env)) {
    await sendMessage(env, chatId, "🔒 Доступ ограничен. CXRNER CENTRAL доступен только авторизованной команде.");
    return;
  }

  recordEvent("command", text.slice(0, 60), fromId);

  if (text === "/start" || text === "/help") {
    await sendMessage(
      env,
      chatId,
      "<b>CXRNER CENTRAL</b>\nAI Management System\n\nЦентр управления CXRNER MUSIC.\n\n/start — главное меню\n/help — помощь\n/status — состояние сервисов\n/ai &lt;вопрос&gt; — задать вопрос AI"
    );
    return;
  }

  if (text === "/status") {
    const aiReady = Boolean(env.GEMINI_API_KEY);
    const dbReady = Boolean(env.CXRNER_SUPABASE_URL && env.CXRNER_SUPABASE_SERVICE_ROLE_KEY);
    const personalReady = Boolean(env.PERSONAL_SUPABASE_URL && env.PERSONAL_SUPABASE_SERVICE_ROLE_KEY);
    await sendMessage(
      env,
      chatId,
      `<b>CXRNER CENTRAL · Статус</b>\nTelegram: 🟢 OK\nGemini: ${aiReady ? "🟢 configured" : "⚪ not configured"}\nCXRNER DB: ${dbReady ? "🟢 configured" : "⚪ not configured"}\nPersonal DB: ${personalReady ? "🟢 configured" : "⚪ not configured"}`
    );
    return;
  }

  const prompt = text.startsWith("/ai ") ? text.slice(4).trim() : text;
  if (!prompt) {
    await sendMessage(env, chatId, "Напиши вопрос после <code>/ai</code> или отправь сообщение обычным текстом.");
    return;
  }

  const aiLimit = checkRateLimit(fromId, "ai");
  if (!aiLimit.allowed) {
    await sendMessage(env, chatId, `⏳ Лимит запросов к AI. Попробуй через ${aiLimit.retryAfterSec} сек.`);
    return;
  }

  if (!env.GEMINI_API_KEY) {
    await sendMessage(env, chatId, "AI пока не подключён. Добавь <code>GEMINI_API_KEY</code> в Cloudflare Secrets.");
    return;
  }

  await sendMessage(env, chatId, "⏳ Запрос принят. Обращаюсь к Gemini...");
  await sendChatAction(env, chatId, "typing");

  const answer = await generateReply(prompt, env);
  await sendMessage(env, chatId, answer, { parseMode: null });
}
