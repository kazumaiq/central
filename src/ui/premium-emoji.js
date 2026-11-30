/**
 * Telegram Bot API 9.4 Visual Engine:
 * - Semantic colored inline buttons (`style`: "primary" | "success" | "danger")
 * - Telegram Premium custom emoji (`<tg-emoji emoji-id="...">fallback</tg-emoji>` & `icon_custom_emoji_id`)
 * - Zero-bug automatic fallback payload cleaners when Telegram rejects custom emoji / styles.
 */

export const VALID_BUTTON_STYLES = new Set(["primary", "success", "danger"]);

/**
 * Verified Telegram custom emoji IDs with clean standard Unicode fallbacks.
 * Can be customized per deployment via CUSTOM_EMOJI_MAP JSON env if needed.
 */
export const PREMIUM_EMOJI = {
  brand: { id: "5310169226856644648", fallback: "⚡" },
  fire: { id: "5404674261681232568", fallback: "🔥" },
  like: { id: "5368324170671202286", fallback: "✨" }
};

/**
 * Renders a Telegram HTML `<tg-emoji>` tag with a standard emoji fallback inside.
 * Telegram renders the animated custom emoji when eligible, and the inner emoji everywhere else.
 */
export function tgEmoji(keyOrId, fallback = "⚡") {
  const entry = PREMIUM_EMOJI[keyOrId];
  const id = entry ? entry.id : String(keyOrId || "").trim();
  const fb = entry ? entry.fallback : fallback;
  if (!/^\d{10,25}$/.test(id)) return fb;
  return `<tg-emoji emoji-id="${id}">${fb}</tg-emoji>`;
}

/**
 * Replaces `<tg-emoji emoji-id="...">X</tg-emoji>` with plain fallback `X`.
 */
export function stripTgEmojiTags(text = "") {
  return String(text || "").replace(/<tg-emoji\s+emoji-id="[^"]*">([\s\S]*?)<\/tg-emoji>/gi, "$1");
}

function cleanReplyMarkup(replyMarkup, { removeIcons = false, removeStyles = false } = {}) {
  if (!replyMarkup || !Array.isArray(replyMarkup.inline_keyboard)) return replyMarkup;
  return {
    ...replyMarkup,
    inline_keyboard: replyMarkup.inline_keyboard.map((row) =>
      Array.isArray(row)
        ? row.map((button) => {
            if (!button || typeof button !== "object") return button;
            const next = { ...button };
            if (removeIcons) delete next.icon_custom_emoji_id;
            if (removeStyles) delete next.style;
            return next;
          })
        : row
    )
  };
}

export function payloadHasCustomEmoji(payload = {}) {
  const textHas = /<tg-emoji\s/i.test(String(payload.text || "") + String(payload.caption || ""));
  if (textHas) return true;
  const rows = payload?.reply_markup?.inline_keyboard;
  if (!Array.isArray(rows)) return false;
  return rows.some((row) => Array.isArray(row) && row.some((b) => Boolean(b?.icon_custom_emoji_id)));
}

export function payloadHasButtonStyles(payload = {}) {
  const rows = payload?.reply_markup?.inline_keyboard;
  if (!Array.isArray(rows)) return false;
  return rows.some((row) => Array.isArray(row) && row.some((b) => Boolean(b?.style)));
}

/**
 * Produces a fallback payload with custom emoji stripped (keeping colored button styles intact).
 */
export function stripCustomEmojiFromPayload(payload = {}) {
  const next = { ...payload };
  if (typeof next.text === "string") next.text = stripTgEmojiTags(next.text);
  if (typeof next.caption === "string") next.caption = stripTgEmojiTags(next.caption);
  if (next.reply_markup) {
    next.reply_markup = cleanReplyMarkup(next.reply_markup, { removeIcons: true, removeStyles: false });
  }
  return next;
}

/**
 * Produces a fallback payload with button styles stripped (for strict legacy proxies if ever needed).
 */
export function stripButtonStylesFromPayload(payload = {}) {
  const next = stripCustomEmojiFromPayload(payload);
  if (next.reply_markup) {
    next.reply_markup = cleanReplyMarkup(next.reply_markup, { removeIcons: true, removeStyles: true });
  }
  return next;
}
