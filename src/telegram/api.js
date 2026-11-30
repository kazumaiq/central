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
    if (
      payload.parse_mode &&
      String(error?.telegramDescription || "").toLowerCase().includes("can't parse entities")
    ) {
      const plainPayload = {
        chat_id: chatId,
        text: stripHtml(formattedText).slice(0, 4050),
        disable_web_page_preview: options.disablePreview !== false,
        ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {})
      };
      return telegramRequest(env, "sendMessage", plainPayload);
    }
    throw error;
  }
}

/**
 * Sends a photo with Telegram HTML caption (up to 1024 chars).
 * If caption exceeds 1000 chars or image URL cannot be fetched by Telegram, gracefully falls back
 * so publishing or preview never fails.
 */
export async function sendPhoto(env, chatId, photo, caption = "", options = {}) {
  if (!photo) {
    return sendMessage(env, chatId, caption, options);
  }

  const plainLen = stripHtml(caption).length;
  if (plainLen > 1000 || String(caption).length > 1020) {
    // Send cover first, then full rich post text if caption exceeds Telegram's 1024-char photo limit
    try {
      await telegramRequest(env, "sendPhoto", { chat_id: chatId, photo });
    } catch {
      // Ignore cover failure and still deliver full text
    }
    return sendMessage(env, chatId, caption, options);
  }

  const payload = {
    chat_id: chatId,
    photo,
    caption: String(caption || ""),
    ...(options.parseMode !== null ? { parse_mode: options.parseMode || "HTML" } : {}),
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {})
  };

  try {
    return await telegramRequest(env, "sendPhoto", payload, 12000);
  } catch (error) {
    const desc = String(error?.telegramDescription || "").toLowerCase();
    if (payload.parse_mode && desc.includes("can't parse entities")) {
      return telegramRequest(env, "sendPhoto", {
        chat_id: chatId,
        photo,
        caption: stripHtml(caption).slice(0, 1000),
        ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {})
      });
    }
    // If remote image URL rejected by Telegram servers, fall back to text message
    return sendMessage(env, chatId, caption, options);
  }
}

export function buildPublishedPostUrl(channelId, resultObj) {
  const msgId = resultObj?.result?.message_id;
  const chatUsername =
    resultObj?.result?.chat?.username ||
    (String(channelId || "").startsWith("@") ? String(channelId).slice(1) : "");

  if (chatUsername && msgId) {
    return `https://t.me/${chatUsername}/${msgId}`;
  }
  if (String(channelId || "").startsWith("-100") && msgId) {
    return `https://t.me/c/${String(channelId).slice(4)}/${msgId}`;
  }
  return null;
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
    if (desc.includes("message is not modified")) {
      return { ok: true, unchanged: true, result: { message_id: messageId } };
    }
    if (
      desc.includes("message can't be edited") ||
      desc.includes("message to edit not found") ||
      desc.includes("message_id_invalid") ||
      desc.includes("there is no text in the message to edit")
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
    // Expired callback query IDs can safely be ignored
  }
}

export async function sendChatAction(env, chatId, action = "typing") {
  try {
    await telegramRequest(env, "sendChatAction", { chat_id: chatId, action }, 4000);
  } catch {
    // Optional indicator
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
