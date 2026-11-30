import { getSystemState, recordError } from "../state/store.js";
import { stripHtml } from "../utils/format.js";

export const ALLOWED_WEBHOOK_UPDATES = ["message", "callback_query", "edited_message"];

export async function telegramRequest(env, method, payload = {}, timeoutMs = 10000) {
  if (!env?.TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  }

  const fetchImpl = env.__fetch || fetch;
  const response = await fetchImpl(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    }
  );

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(`Telegram API invalid JSON (${method}): HTTP ${response.status}`);
  }

  if (!response.ok || !result?.ok) {
    const desc = result?.description || `HTTP ${response.status}`;
    const err = new Error(`Telegram API error (${method}): ${desc}`);
    err.telegramDescription = desc;
    err.httpStatus = response.status;
    throw err;
  }

  return result;
}

export async function sendMessage(env, chatId, text, options = {}) {
  const formattedText = String(text ?? "").slice(0, 4050);
  const payload = {
    chat_id: chatId,
    text: formattedText,
    disable_web_page_preview: options.disablePreview !== false,
    ...(options.parseMode !== null ? { parse_mode: options.parseMode || "HTML" } : {}),
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {})
  };

  try {
    return await telegramRequest(env, "sendMessage", payload);
  } catch (error) {
    // Fallback to plain text if an unescaped HTML tag caused a 400 parse error
    if (
      payload.parse_mode &&
      String(error?.telegramDescription || "").toLowerCase().includes("can't parse entities")
    ) {
      const plainPayload = {
        chat_id: chatId,
        text: stripHtml(formattedText).slice(0, 4050),
        disable_web_page_preview: true,
        ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {})
      };
      return telegramRequest(env, "sendMessage", plainPayload);
    }
    throw error;
  }
}

export async function editMessageText(env, chatId, messageId, text, options = {}) {
  if (!messageId) {
    return sendMessage(env, chatId, text, options);
  }

  const formattedText = String(text ?? "").slice(0, 4050);
  const payload = {
    chat_id: chatId,
    message_id: messageId,
    text: formattedText,
    disable_web_page_preview: options.disablePreview !== false,
    ...(options.parseMode !== null ? { parse_mode: options.parseMode || "HTML" } : {}),
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {})
  };

  try {
    return await telegramRequest(env, "editMessageText", payload);
  } catch (error) {
    const desc = String(error?.telegramDescription || "").toLowerCase();
    // Pressing the same tab/refresh when text + markup are identical is not an error
    if (desc.includes("message is not modified")) {
      return { ok: true, unchanged: true, result: { message_id: messageId } };
    }
    // Stale or non-editable message: seamlessly deliver a fresh message
    if (
      desc.includes("message can't be edited") ||
      desc.includes("message to edit not found") ||
      desc.includes("message_id_invalid")
    ) {
      return sendMessage(env, chatId, text, options);
    }
    if (payload.parse_mode && desc.includes("can't parse entities")) {
      return sendMessage(env, chatId, stripHtml(formattedText), {
        ...options,
        parseMode: null
      });
    }
    throw error;
  }
}

export async function answerCallbackQuery(env, callbackQueryId, text = "", showAlert = false) {
  if (!callbackQueryId) return;
  try {
    await telegramRequest(
      env,
      "answerCallbackQuery",
      {
        callback_query_id: callbackQueryId,
        ...(text ? { text: String(text).slice(0, 195) } : {}),
        show_alert: Boolean(showAlert)
      },
      5000
    );
  } catch {
    // Expired callback query IDs (>15s old) can safely be ignored after logging silently
  }
}

export async function sendChatAction(env, chatId, action = "typing") {
  try {
    await telegramRequest(env, "sendChatAction", { chat_id: chatId, action }, 4000);
  } catch {
    // Non-critical indicator
  }
}

export async function getWebhookInfo(env) {
  const res = await telegramRequest(env, "getWebhookInfo", {}, 6000);
  return res.result || {};
}

export async function registerWebhook(env, webhookUrl) {
  if (!env?.TELEGRAM_BOT_TOKEN || !env?.TELEGRAM_WEBHOOK_SECRET) {
    throw new Error("Telegram bot token or webhook secret is not configured");
  }
  return telegramRequest(
    env,
    "setWebhook",
    {
      url: webhookUrl,
      secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ALLOWED_WEBHOOK_UPDATES,
      drop_pending_updates: false
    },
    8000
  );
}

/**
 * Safely upgrades an existing production webhook that was previously registered with
 * allowed_updates: ["message"] so inline keyboard callback_query updates arrive immediately.
 */
export async function ensureWebhookSupportsCallbacks(env, origin) {
  if (!origin || !env?.TELEGRAM_BOT_TOKEN || !env?.TELEGRAM_WEBHOOK_SECRET) return false;
  const sys = getSystemState();
  if (sys.webhookSyncedOrigins.has(origin)) return false;
  sys.webhookSyncedOrigins.add(origin);

  try {
    const info = await getWebhookInfo(env);
    const expectedUrl = `${origin.replace(/\/$/, "")}/telegram/webhook`;
    if (!info?.url || info.url !== expectedUrl) return false;

    const allowed = Array.isArray(info.allowed_updates) ? info.allowed_updates : [];
    // Note: in Telegram API, empty/omitted allowed_updates defaults to most updates including callback_query,
    // whereas ["message"] explicitly blocks callback_query!
    if (allowed.length > 0 && !allowed.includes("callback_query")) {
      await registerWebhook(env, expectedUrl);
      return true;
    }
    return false;
  } catch (err) {
    recordError("telegram_webhook_sync", err?.message || "Webhook sync check failed", env);
    return false;
  }
}
