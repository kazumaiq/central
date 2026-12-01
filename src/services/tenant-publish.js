/**
 * NODERA tenant publishing flow (Content Studio -> the customer's OWN connected channels).
 *
 * Callbacks (never touch the owner's CXRNER channels):
 *   cs:tp:go:<draftId>                 pick a channel (or jump straight to confirmation)
 *   cs:tp:ask:<channelId>:<draftId>    confirmation screen with the final post
 *   cs:tp:ok:<channelId>:<draftId>     publish (two-step approval via core/publishing.js)
 *   cs:th                              publication history of the workspace
 */

import { resolveWorkspaceContext } from "../core/context.js";
import { approveWorkspacePublication, createWorkspaceDraft, executeApprovedPublication } from "../core/publishing.js";
import { loadDraftDurable, persistDraftDurable } from "../db/draft-persistence.js";
import { consumeIdempotencyKey } from "../security/access.js";
import { answerCallbackQuery, editMessageText, formatTelegramChannelError } from "../telegram/api.js";
import { btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { esc, renderCard, renderHeader, renderKeyValues } from "../ui/theme.js";
import { stripHtml, truncate } from "../utils/format.js";
import { sanitizeTelegramHtml, validatePostHtml, visibleLength } from "./editorial.js";

const MAX_SCREEN_POST_CHARS = 2400;

function channelReady(ch) {
  return Boolean(ch && Number(ch.enabled) && ch.chat_id);
}

function channelIcon(ch) {
  return ch?.channel_type === "test" ? "🧪" : "📡";
}

function channelLabel(ch) {
  return `${channelIcon(ch)} ${truncate(ch.title || ch.chat_id, 28)}${ch.channel_type === "test" ? " (тест)" : ""}`;
}

function ownDraft(userId, draft) {
  return Boolean(draft) && (!draft.ownerId || String(draft.ownerId) === String(userId));
}

async function showExpiredDraft(env, queryId, chatId, messageId) {
  await answerCallbackQuery(env, queryId, "Черновик устарел или удалён", true);
  await editMessageText(
    env,
    chatId,
    messageId,
    [
      renderHeader("Черновик не найден", "Публикация"),
      "Этот черновик уже недоступен. Создайте публикацию заново — это займёт полминуты."
    ].join("\n"),
    { replyMarkup: inlineKeyboard([[btn("✨ Создать публикацию", "cs:cats", { style: "success" })], navRow("cs:home")]) }
  );
}

function noChannelView(draft) {
  return {
    text: [
      renderHeader("Канал ещё не подключён", "Публикация"),
      renderCard([
        "Чтобы публиковать прямо из бота, подключите свой Telegram-канал:",
        "1️⃣ Добавьте бота администратором канала с правом «Публикация сообщений»",
        "2️⃣ Нажмите «Подключить канал» и пришлите @username или перешлите любой пост из канала"
      ]),
      "Пока можно забрать готовый текст кнопкой «📋 Копия» и опубликовать вручную."
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("➕ Подключить канал", "ws:channels", { style: "success" })],
      [btn("📋 Копия текста", `cs:cpy:${draft.id}`), btn("⬅️ Назад к посту", `cs:prv:${draft.id}`)]
    ])
  };
}

function buildConfirmView(draft, channel) {
  const text = sanitizeTelegramHtml(draft.text || "");
  const long = visibleLength(text) > MAX_SCREEN_POST_CHARS;
  const hasMedia = Boolean(draft.photoFileId || draft.coverUrl);
  const body = long
    ? `<i>Пост длинный (${visibleLength(text)} симв.) и будет опубликован целиком. Нажмите «👁 Предпросмотр» в черновике, чтобы увидеть его полностью.</i>`
    : text;
  return {
    text: [
      renderHeader("Подтверждение публикации", `${channelIcon(channel)} ${esc(channel.title)}`),
      renderCard([
        renderKeyValues([
          ["Канал", `<b>${esc(channel.title)}</b>`],
          ["Адрес", `<code>${esc(channel.chat_id)}</code>`],
          ["Формат", hasMedia ? "🖼 Обложка + текст" : "📝 Текст"]
        ])
      ]),
      "⚠️ <b>Проверьте финальную версию:</b>",
      "",
      body,
      "━━━━━━━━━━━━━━━━━━━━",
      `Опубликовать в <b>${esc(channel.title)}</b>?`
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("🚀 Опубликовать сейчас", `cs:tp:ok:${channel.id}:${draft.id}`, { style: "success" })],
      [btn("📡 Другой канал", `cs:tp:go:${draft.id}`), btn("⬅️ К посту", `cs:prv:${draft.id}`)]
    ])
  };
}

function describePublishError(code = "") {
  const c = String(code);
  if (c.includes("SUBSCRIPTION_EXPIRED")) return "Доступ приостановлен: закончился пробный период или подписка. Оформите NODERA PRO в разделе «Подписка».";
  if (c.includes("CHANNEL_NOT_READY")) return "Канал не готов к публикации. Проверьте подключение в разделе «Мои каналы».";
  if (c.includes("CHANNEL_NOT_FOUND")) return "Этот канал больше не подключён к вашему пространству.";
  if (c.includes("DUPLICATE_PUBLICATION_BLOCKED")) return "Этот пост уже опубликован в выбранном канале.";
  if (c.includes("INVALID_POST_HTML")) return `Текст не проходит проверку Telegram: ${c.split("INVALID_POST_HTML:")[1] || "проверьте оформление и длину"}.`;
  if (c.includes("PERMISSION_DENIED") || c.includes("FORBIDDEN")) return "У вашей роли нет права публиковать в этот канал.";
  return "Не удалось опубликовать пост. Попробуйте ещё раз через минуту.";
}

export async function buildTenantHistoryView(ctx) {
  const res = await ctx.repo.db
    .prepare(
      `SELECT h.status, h.post_url, h.created_at, h.error_message, c.title AS channel_title, c.channel_type AS channel_type, d.current_text AS text
       FROM publication_history h
       LEFT JOIN connected_channels c ON c.id = h.channel_id
       LEFT JOIN content_drafts d ON d.id = h.draft_id
       WHERE h.workspace_id = ?
       ORDER BY h.created_at DESC LIMIT 10`
    )
    .bind(ctx.workspace.id)
    .all();
  const rows = res?.results || [];
  const lines = rows.length
    ? rows.map((r, i) => {
        const ok = r.status === "PUBLISHED";
        const when = esc(String(r.created_at || "").slice(0, 16).replace("T", " "));
        const snippet = esc(truncate(stripHtml(r.text || "").replace(/\s+/g, " "), 52));
        return `<b>${i + 1}.</b> ${ok ? "✅" : "⚠️"} <code>${when}</code> · ${r.channel_type === "test" ? "🧪" : "📡"} <b>${esc(r.channel_title || "Канал")}</b>\n   ${snippet}${r.post_url && ok ? ` · <a href="${esc(r.post_url)}">Открыть</a>` : ""}`;
      })
    : ["Публикаций пока нет. Создайте первый пост — он появится здесь."];
  return {
    text: [renderHeader("История публикаций", `Записей: ${rows.length}`), renderCard(lines)].join("\n"),
    replyMarkup: inlineKeyboard([[btn("✨ Новая публикация", "cs:cats", { style: "success" })], navRow("cs:home")])
  };
}

export async function handleTenantPublishCallback({ callbackQuery, queryId, userId, chatId, messageId, data, env }) {
  const ctx = await resolveWorkspaceContext(env, { id: userId });

  if (!ctx?.workspace || !ctx.repo) {
    await answerCallbackQuery(env, queryId, "Сначала создайте пространство: /start", true);
    return;
  }

  if (data === "cs:th") {
    await answerCallbackQuery(env, queryId);
    const view = await buildTenantHistoryView(ctx);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  const parts = data.split(":"); // cs, tp, action, ...rest
  const action = parts[2];
  const rest = parts.slice(3);
  const draftId = action === "go" ? rest[0] : rest[1];
  const channelId = action === "go" ? null : rest[0];

  const draft = await loadDraftDurable(env, draftId, {
    userId,
    fallbackMessage: callbackQuery?.message || null
  });
  if (!draft || !ownDraft(userId, draft)) {
    await showExpiredDraft(env, queryId, chatId, messageId);
    return;
  }

  const channels = (await ctx.repo.listChannels()).filter(channelReady);

  if (action === "go") {
    if (channels.length === 0) {
      await answerCallbackQuery(env, queryId);
      const view = noChannelView(draft);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }
    if (channels.length === 1) {
      await answerCallbackQuery(env, queryId, "Подтвердите публикацию");
      const view = buildConfirmView(draft, channels[0]);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader("Куда публикуем?", "Выберите канал"), "Пост уйдёт только в выбранный канал после вашего подтверждения."].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          ...channels.map((ch) => [btn(channelLabel(ch), `cs:tp:ask:${ch.id}:${draft.id}`, { style: ch.channel_type === "test" ? "primary" : "success" })]),
          [btn("⬅️ Назад к посту", `cs:prv:${draft.id}`)]
        ])
      }
    );
    return;
  }

  const channel = channels.find((c) => c.id === channelId);
  if (!channel) {
    await answerCallbackQuery(env, queryId, "Канал недоступен — выберите другой", true);
    const view = channels.length ? null : noChannelView(draft);
    if (view) await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (action === "ask") {
    await answerCallbackQuery(env, queryId, "Подтвердите публикацию");
    const view = buildConfirmView(draft, channel);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (action === "ok") {
    const text = sanitizeTelegramHtml(draft.text || "");
    const hasMedia = Boolean(draft.photoFileId || draft.coverUrl);
    const verdict = validatePostHtml(text, { hasMedia });
    if (!verdict.ok) {
      await answerCallbackQuery(env, queryId, "Текст не проходит проверку Telegram", true);
      await editMessageText(
        env,
        chatId,
        messageId,
        [renderHeader("Нужно поправить текст", "Публикация остановлена"), renderCard(verdict.errors.map((e) => `• ${esc(e)}`))].join("\n"),
        { replyMarkup: inlineKeyboard([[btn("✏️ Редактировать", `cs:edt:${draft.id}`, { style: "primary" })], [btn("⬅️ К посту", `cs:prv:${draft.id}`)]]) }
      );
      return;
    }

    if (!consumeIdempotencyKey(`tpub:${ctx.workspace.id}:${draft.id}:${channel.id}`)) {
      await answerCallbackQuery(env, queryId, "Публикация уже обрабатывается", true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Публикую…");
    await editMessageText(env, chatId, messageId, `⚡ <b>Публикую в ${esc(channel.title)}…</b>`, { parseMode: "HTML" });

    try {
      const d1Draft = await createWorkspaceDraft(ctx, {
        formatKey: draft.templateKey || "post",
        source: "bot",
        primaryUrl: draft.primaryUrl || "",
        text
      });
      if (hasMedia) {
        await ctx.repo.updateDraft(d1Draft.id, { photoFileId: draft.photoFileId || "", coverUrl: draft.coverUrl || "" });
      }
      const pub = await approveWorkspacePublication(ctx, { draftId: d1Draft.id, channelId: channel.id });
      const result = await executeApprovedPublication(ctx, { publicationId: pub.id, env });

      if (!result.ok) {
        await editMessageText(
          env,
          chatId,
          messageId,
          [
            renderHeader("Не удалось опубликовать", esc(channel.title)),
            renderCard([`🔴 ${esc(formatTelegramChannelError({ message: result.reason }))}`]),
            "Проверьте, что бот добавлен в канал администратором с правом публикации, и повторите."
          ].join("\n"),
          {
            replyMarkup: inlineKeyboard([
              [btn("🔄 Повторить", `cs:tp:ask:${channel.id}:${draft.id}`, { style: "primary" })],
              [btn("📡 Мои каналы", "ws:channels"), btn("⬅️ К посту", `cs:prv:${draft.id}`)]
            ])
          }
        );
        return;
      }

      await persistDraftDurable(env, { ...draft, status: "published" });
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Опубликовано", `${channelIcon(channel)} ${esc(channel.title)}`),
          renderCard(["✅ Пост уже в вашем канале.", ...(result.postUrl ? [`🔗 <a href="${esc(result.postUrl)}">Открыть публикацию</a>`] : [])])
        ].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            ...(result.postUrl ? [[{ text: "🔗 Открыть пост", url: result.postUrl }]] : []),
            [btn("✨ Создать ещё", "cs:cats", { style: "success" }), btn("📢 История", "cs:th")],
            navRow("cs:home")
          ])
        }
      );
    } catch (error) {
      console.error("NODERA tenant publish failure", String(error?.message || error));
      await editMessageText(
        env,
        chatId,
        messageId,
        [renderHeader("Публикация не выполнена", esc(channel.title)), renderCard([`⚠️ ${esc(describePublishError(error?.message))}`])].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            [btn("💎 Подписка", "ws:billing"), btn("📡 Мои каналы", "ws:channels")],
            [btn("⬅️ К посту", `cs:prv:${draft.id}`)]
          ])
        }
      );
    }
  }
}
