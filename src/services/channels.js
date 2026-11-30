import { createPersonalD1Service, isD1Bound, syncOwnerSettingsToD1 } from "../db/personal-d1-service.js";
import { getOwnerId, isOwner } from "../security/access.js";
import {
  clearActiveFlow,
  getSettings,
  getSystemState,
  listPublishedPosts,
  navigateTo,
  recordEvent,
  recordPublishedPost,
  setActiveFlow,
  updateSettings
} from "../state/store.js";
import {
  answerCallbackQuery,
  editMessageText,
  verifyBotChannelAccess
} from "../telegram/api.js";
import { btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { esc, renderCard, renderHeader, renderKeyValues } from "../ui/theme.js";
import { generateShortId, stripHtml, truncate } from "../utils/format.js";

export const VALID_CHAT_ID_REGEX = /^(@[a-zA-Z0-9_]{4,}|-100\d{5,})$/;

export function isValidChannelChatId(value = "") {
  return VALID_CHAT_ID_REGEX.test(String(value || "").trim());
}

export function channelBadgeIcon(channel) {
  if (!channel) return "📡";
  return channel.type === "test" ? "🧪" : "📡";
}

export function formatConnectionStatus(channel) {
  if (!channel) return "⚪ Не найден";
  if (!channel.enabled) return "⏸ Выключен владельцем";
  if (!channel.chatId) return "⚪ Не подключён (не задан chat_id)";
  if (channel.connectionStatus === "error" || channel.connectionStatus === "unreachable") {
    return `🔴 Ошибка доступа${channel.lastError ? `: ${truncate(channel.lastError, 70)}` : ""}`;
  }
  return "🟢 Подключён";
}

function syncMemoryChannelsWithEnv(env = {}) {
  const sys = getSystemState();
  const settings = getSettings(env);
  const main = sys.channels.get("main");
  if (main) {
    const effectiveMainChatId = settings.channelId || env.TELEGRAM_CHANNEL_ID || main.chatId || "@cxrnermusic";
    if (main.chatId !== effectiveMainChatId) {
      sys.channels.set("main", {
        ...main,
        chatId: effectiveMainChatId,
        connectionStatus: effectiveMainChatId ? "connected" : "unconfigured"
      });
    }
  }
  const testCh = sys.channels.get("test");
  if (testCh && !testCh.chatId && env.TELEGRAM_TEST_CHANNEL_ID) {
    const envTestId = String(env.TELEGRAM_TEST_CHANNEL_ID).trim();
    sys.channels.set("test", {
      ...testCh,
      chatId: envTestId,
      connectionStatus: envTestId ? "connected" : "unconfigured"
    });
  }
  return sys.channels;
}

function mirrorChannelsToMemory(channels = []) {
  const sys = getSystemState();
  sys.channels.clear();
  for (const ch of channels) {
    sys.channels.set(ch.id, { ...ch });
  }
  const main = sys.channels.get("main");
  if (main && main.chatId !== undefined) {
    sys.settings.channelId = main.chatId;
  }
}

export async function listChannels(env = {}, actorUserId = null) {
  const ownerId = actorUserId && isOwner(actorUserId, env) ? String(actorUserId) : getOwnerId(env);

  if (isD1Bound(env)) {
    try {
      const d1 = createPersonalD1Service(env, ownerId);
      const list = await d1.listChannels();
      if (list.length > 0) {
        mirrorChannelsToMemory(list);
        return list;
      }
    } catch {
      // Graceful fallback if migration 0004 is not yet applied on remote D1
    }
  }

  const memMap = syncMemoryChannelsWithEnv(env);
  return Array.from(memMap.values());
}

export async function getChannelByKey(env = {}, channelKey = "main", actorUserId = null) {
  const all = await listChannels(env, actorUserId);
  return all.find((c) => c.id === String(channelKey)) || null;
}

export async function getDefaultChannel(env = {}, actorUserId = null) {
  const all = await listChannels(env, actorUserId);
  return (
    all.find((c) => c.isDefault && c.enabled && c.chatId) ||
    all.find((c) => c.isDefault) ||
    all.find((c) => c.id === "main") ||
    all[0] ||
    null
  );
}

/**
 * Evaluates whether a channel can accept a publication right now and returns an actionable reason if blocked.
 */
export function evaluateChannelReadiness(channel) {
  if (!channel) {
    return {
      ready: false,
      reason: "Выбранный канал не найден в конфигурации CXRNER CENTRAL."
    };
  }
  if (!channel.enabled) {
    return {
      ready: false,
      reason: `Канал «${channel.title}» сейчас выключен. Включи его в Панели владельца → Управление каналами.`
    };
  }
  if (!channel.chatId || !isValidChannelChatId(channel.chatId)) {
    return {
      ready: false,
      reason: `Канал «${channel.title}» ещё не подключён: не указан корректный Telegram chat_id (@username или -100...).`
    };
  }
  return { ready: true, reason: "" };
}

export async function upsertChannelConfig(env = {}, userId, patch) {
  if (!isOwner(userId, env)) {
    throw new Error("OWNER_ONLY_CHANNEL_MUTATION");
  }

  const currentList = await listChannels(env, userId);
  const id = String(patch.id || generateShortId("ch")).trim();
  const existing = currentList.find((c) => c.id === id) || null;
  const cleanChatId =
    patch.chatId !== undefined ? String(patch.chatId || "").trim() : existing?.chatId || "";

  if (cleanChatId && !isValidChannelChatId(cleanChatId)) {
    throw new Error("Укажи корректный @username канала или числовой ID вида -100...");
  }

  // Prevent main and test channels from ever pointing to the same Telegram chat_id!
  if (cleanChatId) {
    const normalized = cleanChatId.toLowerCase();
    const duplicate = currentList.find(
      (c) => c.id !== id && c.chatId && c.chatId.toLowerCase() === normalized
    );
    if (duplicate) {
      throw new Error(
        `Этот chat_id (${cleanChatId}) уже привязан к каналу «${duplicate.title}» (${duplicate.id}). Основной и тестовый каналы не могут совпадать!`
      );
    }
  }

  const now = new Date().toISOString();
  const nextRecord = {
    id,
    title: truncate(patch.title !== undefined ? patch.title : existing?.title || id, 80),
    chatId: cleanChatId,
    type: patch.type !== undefined ? (patch.type === "main" ? "main" : "test") : existing?.type || "test",
    connectionStatus:
      patch.connectionStatus !== undefined
        ? patch.connectionStatus
        : cleanChatId
          ? existing?.chatId === cleanChatId && existing?.connectionStatus
            ? existing.connectionStatus
            : "connected"
          : "unconfigured",
    lastError: patch.lastError !== undefined ? patch.lastError : cleanChatId ? "" : "",
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing ? existing.enabled : true,
    isDefault: patch.isDefault !== undefined ? Boolean(patch.isDefault) : existing ? existing.isDefault : false,
    addedAt: existing?.addedAt || now,
    updatedAt: now
  };

  if (isD1Bound(env)) {
    try {
      const d1 = createPersonalD1Service(env, userId);
      const saved = await d1.upsertChannel(nextRecord);
      await d1.logActivity("upsert", "channel", id, `Обновлён канал ${saved.title} (${saved.chatId || "без ID"})`);
      if (id === "main") {
        await syncOwnerSettingsToD1(userId, env, { channelId: cleanChatId });
      }
      await listChannels(env, userId);
      return saved;
    } catch {
      // Fall back to in-memory update below if 0004 migration not yet run
    }
  }

  const sys = getSystemState();
  sys.channels.set(id, nextRecord);
  if (id === "main") {
    updateSettings({ channelId: cleanChatId });
  }
  return nextRecord;
}

export async function setDefaultChannelConfig(env = {}, userId, channelId) {
  if (!isOwner(userId, env)) throw new Error("OWNER_ONLY_CHANNEL_MUTATION");
  const all = await listChannels(env, userId);
  const target = all.find((c) => c.id === channelId);
  if (!target) throw new Error("Канал не найден.");

  if (isD1Bound(env)) {
    try {
      const d1 = createPersonalD1Service(env, userId);
      const updated = await d1.setDefaultChannel(channelId);
      await d1.logActivity("set_default", "channel", channelId, `Канал по умолчанию -> ${target.title}`);
      await listChannels(env, userId);
      return updated;
    } catch {
      // Fallback below
    }
  }

  const sys = getSystemState();
  for (const [k, v] of sys.channels.entries()) {
    sys.channels.set(k, { ...v, isDefault: k === channelId });
  }
  return sys.channels.get(channelId);
}

export async function removeCustomChannelConfig(env = {}, userId, channelId) {
  if (!isOwner(userId, env)) throw new Error("OWNER_ONLY_CHANNEL_MUTATION");
  if (channelId === "main" || channelId === "test") {
    throw new Error("Слоты main и test являются системными (можно выключить или сменить chat_id).");
  }

  if (isD1Bound(env)) {
    try {
      const d1 = createPersonalD1Service(env, userId);
      await d1.deleteChannel(channelId);
      await listChannels(env, userId);
      return true;
    } catch {
      // Fallback below
    }
  }

  return getSystemState().channels.delete(channelId);
}

export async function probeAndSaveChannelStatus(env = {}, userId, channelId) {
  const channel = await getChannelByKey(env, channelId, userId);
  if (!channel) {
    return { ok: false, reason: "Канал не найден." };
  }
  if (!channel.chatId) {
    const updated = await upsertChannelConfig(env, userId, {
      id: channel.id,
      connectionStatus: "unconfigured",
      lastError: "Не указан chat_id"
    });
    return { ok: false, channel: updated, reason: "Не задан Telegram chat_id (@username или -100...)." };
  }

  const probe = await verifyBotChannelAccess(env, channel.chatId);
  const updated = await upsertChannelConfig(env, userId, {
    id: channel.id,
    connectionStatus: probe.ok ? "connected" : "error",
    lastError: probe.ok ? "" : probe.reason
  });

  return {
    ok: probe.ok,
    channel: updated,
    chatTitle: probe.chatTitle || "",
    memberStatus: probe.memberStatus || "",
    reason: probe.reason || ""
  };
}

export async function hasDraftBeenSentToChannel(env = {}, userId, draftId, channelKey) {
  const memKey = `${draftId}:${channelKey}`;
  if (getSystemState().publishedChannelKeys.has(memKey)) {
    return true;
  }
  if (isD1Bound(env) && isOwner(userId, env)) {
    try {
      const d1 = createPersonalD1Service(env, userId);
      return await d1.hasPublishedDraftToChannel(draftId, channelKey);
    } catch {
      return false;
    }
  }
  return false;
}

export async function recordChannelPublicationEvent(
  env = {},
  userId,
  { draftId, channel, formatKey, postUrl = "", messageId = "", hasMedia = false, text = "" }
) {
  const memKey = `${draftId}:${channel.id}`;
  const sys = getSystemState();
  sys.publishedChannelKeys.add(memKey);
  sys.metrics.publishedPosts += 1;

  recordPublishedPost({
    draftId,
    channelKey: channel.id,
    channelTitle: channel.title,
    channelType: channel.type,
    channelId: channel.chatId,
    templateKey: formatKey,
    postUrl,
    hasMedia,
    text
  });

  if (isD1Bound(env) && isOwner(userId, env)) {
    try {
      const d1 = createPersonalD1Service(env, userId);
      await d1.recordPublishHistory({
        draftId,
        channelKey: channel.id,
        channelTitle: channel.title,
        chatId: channel.chatId,
        channelType: channel.type,
        formatKey,
        postUrl: postUrl || "",
        messageId: String(messageId || ""),
        hasMedia,
        textExcerpt: stripHtml(text).replace(/\s+/g, " ").trim()
      });
      await d1.logActivity(
        "publish",
        "channel_post",
        draftId,
        `Опубликован пост в ${channel.title} (${channel.chatId})`
      );
    } catch {
      // Memory history already recorded above
    }
  }
}

export async function getUnifiedPublishHistory(env = {}, userId, limit = 10) {
  if (isD1Bound(env) && isOwner(userId, env)) {
    try {
      const d1 = createPersonalD1Service(env, userId);
      const rows = await d1.listPublishHistory({ limit });
      if (rows.length > 0) {
        return rows.map((r) => ({
          draftId: r.draft_id,
          channelKey: r.channel_key,
          channelTitle: r.channel_title || r.channel_key,
          channelType: r.channel_type || "main",
          channelId: r.chat_id,
          templateKey: r.format_key,
          postUrl: r.post_url || null,
          hasMedia: Boolean(r.has_media),
          text: r.text_excerpt,
          publishedAt: r.published_at
        }));
      }
    } catch {
      // Fallback to in-memory list
    }
  }
  return listPublishedPosts().slice(0, limit);
}

// ============================================================================
// OWNER PANEL — Channel Management Views & Handlers (own:ch*)
// ============================================================================

export async function buildOwnerChannelsHomeView(userId, env = {}, banner = "") {
  const channels = await listChannels(env, userId);

  const lines = channels.map((ch) => {
    const icon = channelBadgeIcon(ch);
    const defStar = ch.isDefault ? " ⭐ <b>[По умолчанию]</b>" : "";
    const typeTag = ch.type === "main" ? "Основной (main)" : "Тестовый (test)";
    return [
      `${icon} <b>${esc(ch.title)}</b> <code>[${esc(ch.id)}]</code>${defStar}`,
      `   ▫️ Тип: ${typeTag} · Chat ID: <code>${esc(ch.chatId || "не задан")}</code>`,
      `   ▫️ Статус: ${esc(formatConnectionStatus(ch))}`
    ].join("\n");
  });

  const rows = channels.map((ch) => [
    btn(
      `${channelBadgeIcon(ch)} ${ch.isDefault ? "⭐ " : ""}${truncate(ch.title, 22)} (${ch.enabled && ch.chatId ? "ON" : "НАСТРОИТЬ"})`,
      `own:ch:v:${ch.id}`
    )
  ]);

  rows.push([
    btn("➕ Добавить канал", "own:ch:add"),
    btn("🔍 Проверить все", "own:ch:chkall")
  ]);
  rows.push([btn("📝 Content Studio", "cs:home"), btn("⬅️ Owner Panel", "own:home")]);

  return {
    text: [
      renderHeader("📡 Управление каналами", "Централизованная маршрутизация публикаций CXRNER"),
      ...(banner ? [banner] : []),
      renderCard(lines),
      "Выбери канал для настройки <code>chat_id</code>, проверки прав бота или смены канала по умолчанию:"
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}

export async function buildOwnerChannelDetailView(userId, env = {}, channelKey, banner = "") {
  const ch = await getChannelByKey(env, channelKey, userId);
  if (!ch) {
    return buildOwnerChannelsHomeView(userId, env, "⚠️ Канал не найден.");
  }

  const rows = [
    [
      btn("✏️ Изменить chat_id", `own:ch:id:${ch.id}`),
      btn("🔍 Проверить подключение", `own:ch:chk:${ch.id}`)
    ],
    [
      btn(ch.enabled ? "⏸ Выключить канал" : "▶️ Включить канал", `own:ch:tog:${ch.id}`),
      ...(!ch.isDefault ? [btn("⭐ Сделать по умолчанию", `own:ch:def:${ch.id}`)] : [])
    ]
  ];

  if (ch.id !== "main" && ch.id !== "test") {
    rows.push([btn("🗑 Удалить канал", `own:ch:del:${ch.id}`)]);
  }
  rows.push([btn("⬅️ Все каналы", "own:ch"), btn("🏠 Главное меню", "nav:home")]);

  return {
    text: [
      renderHeader(`${channelBadgeIcon(ch)} ${ch.title}`, `Управление каналом · ID: ${ch.id}`),
      ...(banner ? [banner] : []),
      renderCard([
        renderKeyValues([
          ["Внутренний ID", `<code>${esc(ch.id)}</code>`],
          ["Название", `<b>${esc(ch.title)}</b>`],
          ["Telegram chat_id", `<code>${esc(ch.chatId || "не задан")}</code>`],
          ["Тип контура", ch.type === "main" ? "🚀 Основной (main)" : "🧪 Тестовый (test)"],
          ["Статус подключения", esc(formatConnectionStatus(ch))],
          ["Активность (enabled)", ch.enabled ? "🟢 Включён" : "⏸ Выключен"],
          ["По умолчанию", ch.isDefault ? "⭐ Да" : "Нет"],
          ["Дата добавления", `<code>${esc(String(ch.addedAt || "").slice(0, 19).replace("T", " "))}</code>`]
        ])
      ]),
      "<i>Для публикации бот должен быть добавлен в администраторы канала с правом «Публикация сообщений».</i>"
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}

export async function handleOwnerChannelCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (!isOwner(userId, env)) {
    await answerCallbackQuery(env, queryId, "⛔ Управление каналами доступно только владельцу.", true);
    return;
  }

  if (data === "own:ch") {
    clearActiveFlow(userId);
    navigateTo(userId, "own:ch");
    await answerCallbackQuery(env, queryId);
    const view = await buildOwnerChannelsHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:ch:chkall") {
    await answerCallbackQuery(env, queryId, "Проверяю доступность каналов…");
    const channels = await listChannels(env, userId);
    const reportLines = [];
    for (const ch of channels) {
      if (!ch.chatId) {
        reportLines.push(`⚪ <b>${esc(ch.title)}:</b> chat_id не задан`);
        continue;
      }
      const res = await probeAndSaveChannelStatus(env, userId, ch.id);
      reportLines.push(
        res.ok
          ? `🟢 <b>${esc(ch.title)}</b> (<code>${esc(ch.chatId)}</code>): бот имеет доступ`
          : `🔴 <b>${esc(ch.title)}</b> (<code>${esc(ch.chatId)}</code>): ${esc(truncate(res.reason, 90))}`
      );
    }
    const view = await buildOwnerChannelsHomeView(userId, env, renderCard(reportLines));
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:ch:add") {
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("➕ Добавить канал", "Выбор типа канала"),
        "Выбери контур для нового Telegram-канала:",
        renderCard([
          "🧪 <b>Тестовый (test)</b> — для безопасной проверки вёрстки, фото и ссылок перед выходом в паблик.",
          "🚀 <b>Основной (main)</b> — боевой витринный канал для подписчиков."
        ])
      ].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("🧪 Тестовый канал", "own:ch:new:test"), btn("🚀 Основной канал", "own:ch:new:main")],
          [btn("⬅️ Назад к каналам", "own:ch")]
        ])
      }
    );
    return;
  }

  if (data.startsWith("own:ch:new:")) {
    const channelType = data.slice("own:ch:new:".length) === "main" ? "main" : "test";
    setActiveFlow(userId, { type: "owner_channel_add", channelType });
    await answerCallbackQuery(env, queryId, "Отправь название и chat_id");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("➕ Новый канал", `Тип: ${channelType === "main" ? "Основной" : "Тестовый"}`),
        "Отправь <b>Название</b> на первой строке и <b>@username</b> (или <code>-100...</code>) на второй строке — либо просто <b>перешли сюда любое сообщение из нужного канала</b>!",
        "",
        "<i>Пример:</i>\n<code>CXRNER SANDBOX\n@cxrner_test_stage</code>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Отмена", "own:ch")]]) }
    );
    return;
  }

  if (data.startsWith("own:ch:v:")) {
    const key = data.slice("own:ch:v:".length);
    clearActiveFlow(userId);
    navigateTo(userId, `own:ch:v:${key}`);
    await answerCallbackQuery(env, queryId);
    const view = await buildOwnerChannelDetailView(userId, env, key);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("own:ch:id:")) {
    const key = data.slice("own:ch:id:".length);
    const ch = await getChannelByKey(env, key, userId);
    if (!ch) {
      await answerCallbackQuery(env, queryId, "Канал не найден", true);
      return;
    }
    setActiveFlow(userId, { type: "owner_channel_setid", channelKey: key });
    await answerCallbackQuery(env, queryId, "Укажи chat_id канала");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(`✏️ Настройка chat_id · ${ch.title}`, `Внутренний ID: ${ch.id}`),
        `Текущий <code>chat_id</code>: <code>${esc(ch.chatId || "не задан")}</code>`,
        "",
        "Отправь одним сообщением:",
        "• публичный юзернейм вида <code>@cxrner_test</code>;",
        "• закрытый числовой ID вида <code>-1001234567890</code>;",
        "• или <b>перешли сюда любой пост</b> из этого канала (бот сам определит ID!).",
        "",
        "Отправь <code>-</code>, чтобы отвязать <code>chat_id</code>."
      ].join("\n"),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Назад к каналу", `own:ch:v:${ch.id}`)]]) }
    );
    return;
  }

  if (data.startsWith("own:ch:chk:")) {
    const key = data.slice("own:ch:chk:".length);
    await answerCallbackQuery(env, queryId, "Проверяю права бота в канале…");
    const res = await probeAndSaveChannelStatus(env, userId, key);
    const banner = res.ok
      ? renderCard([
          `🟢 <b>Подключение подтверждено!</b>`,
          ...(res.chatTitle ? [`▫️ Канал в Telegram: <b>${esc(res.chatTitle)}</b>`] : []),
          `▫️ Права бота: <code>${esc(res.memberStatus || "administrator")}</code>`
        ])
      : renderCard([`🔴 <b>Проверка не пройдена:</b> ${esc(res.reason)}`]);
    const view = await buildOwnerChannelDetailView(userId, env, key, banner);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("own:ch:tog:")) {
    const key = data.slice("own:ch:tog:".length);
    const ch = await getChannelByKey(env, key, userId);
    if (!ch) {
      await answerCallbackQuery(env, queryId, "Канал не найден", true);
      return;
    }
    const nextEnabled = !ch.enabled;
    await upsertChannelConfig(env, userId, { id: key, enabled: nextEnabled });
    recordEvent("owner_channel_toggle", `${ch.title} -> ${nextEnabled ? "enabled" : "disabled"}`, userId);
    await answerCallbackQuery(env, queryId, nextEnabled ? "🟢 Канал включён" : "⏸ Канал выключен");
    const view = await buildOwnerChannelDetailView(userId, env, key);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("own:ch:def:")) {
    const key = data.slice("own:ch:def:".length);
    const ch = await getChannelByKey(env, key, userId);
    if (!ch) {
      await answerCallbackQuery(env, queryId, "Канал не найден", true);
      return;
    }
    await setDefaultChannelConfig(env, userId, key);
    recordEvent("owner_channel_default", `Default channel -> ${ch.title}`, userId);
    await answerCallbackQuery(env, queryId, `⭐ ${ch.title} выбран по умолчанию`);
    const view = await buildOwnerChannelDetailView(
      userId,
      env,
      key,
      renderCard([`⭐ Канал <b>${esc(ch.title)}</b> установлен каналом по умолчанию.`])
    );
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("own:ch:del:")) {
    const key = data.slice("own:ch:del:".length);
    try {
      await removeCustomChannelConfig(env, userId, key);
      await answerCallbackQuery(env, queryId, "🗑 Канал удалён");
      const view = await buildOwnerChannelsHomeView(userId, env, renderCard(["🗑 Дополнительный канал удалён."]));
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    } catch (err) {
      await answerCallbackQuery(env, queryId, err?.message || "Ошибка удаления", true);
    }
  }
}

export async function handleOwnerChannelSetIdFlow({
  userId,
  chatId,
  text = "",
  forwardedChat = null,
  flow,
  env,
  sendMessageFn
}) {
  if (!isOwner(userId, env)) return;
  const channelKey = flow?.channelKey || "main";

  if (forwardedChat?.id) {
    const detectedChatId = forwardedChat.username
      ? `@${forwardedChat.username}`
      : String(forwardedChat.id);
    try {
      await upsertChannelConfig(env, userId, {
        id: channelKey,
        chatId: detectedChatId
      });
      const probe = await probeAndSaveChannelStatus(env, userId, channelKey);
      clearActiveFlow(userId);
      const banner = probe.ok
        ? renderCard([`🟢 Пересланный канал <code>${esc(detectedChatId)}</code> подключён и проверен!`])
        : renderCard([`🟡 ID <code>${esc(detectedChatId)}</code> сохранён, но нужна выдача прав боту: ${esc(probe.reason)}`]);
      const view = await buildOwnerChannelDetailView(userId, env, channelKey, banner);
      await sendMessageFn(env, chatId, view.text, { replyMarkup: view.replyMarkup });
    } catch (err) {
      await sendMessageFn(env, chatId, `⚠️ ${esc(err?.message || "Ошибка сохранения канала")}`, {
        replyMarkup: inlineKeyboard([[btn("⬅️ Назад", `own:ch:v:${channelKey}`)]])
      });
    }
    return;
  }

  const trimmed = String(text || "").trim();
  if (trimmed === "-") {
    await upsertChannelConfig(env, userId, {
      id: channelKey,
      chatId: "",
      connectionStatus: "unconfigured",
      lastError: ""
    });
    clearActiveFlow(userId);
    const view = await buildOwnerChannelDetailView(
      userId,
      env,
      channelKey,
      renderCard(["⚪ Telegram <code>chat_id</code> очищен."])
    );
    await sendMessageFn(env, chatId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (!isValidChannelChatId(trimmed)) {
    await sendMessageFn(
      env,
      chatId,
      "⚠️ Укажи корректный <code>@username</code> канала или ID вида <code>-100...</code>, либо перешли сообщение из канала.",
      { replyMarkup: inlineKeyboard([[btn("⬅️ Отмена", `own:ch:v:${channelKey}`)]]) }
    );
    return;
  }

  try {
    await upsertChannelConfig(env, userId, { id: channelKey, chatId: trimmed });
    const probe = await probeAndSaveChannelStatus(env, userId, channelKey);
    clearActiveFlow(userId);
    const banner = probe.ok
      ? renderCard([`🟢 Канал <code>${esc(trimmed)}</code> успешно подключён!`])
      : renderCard([
          `🟡 <code>${esc(trimmed)}</code> сохранён, но проверка доступа вернула предупреждение: ${esc(probe.reason)}`
        ]);
    const view = await buildOwnerChannelDetailView(userId, env, channelKey, banner);
    await sendMessageFn(env, chatId, view.text, { replyMarkup: view.replyMarkup });
  } catch (err) {
    await sendMessageFn(env, chatId, `⚠️ ${esc(err?.message || "Ошибка сохранения")}`, {
      replyMarkup: inlineKeyboard([[btn("⬅️ Назад", `own:ch:v:${channelKey}`)]])
    });
  }
}

export async function handleOwnerChannelAddFlow({
  userId,
  chatId,
  text = "",
  forwardedChat = null,
  flow,
  env,
  sendMessageFn
}) {
  if (!isOwner(userId, env)) return;
  const channelType = flow?.channelType === "main" ? "main" : "test";

  let title = "";
  let targetChatId = "";

  if (forwardedChat?.id) {
    title = forwardedChat.title || (channelType === "test" ? "CXRNER TEST EXTRA" : "CXRNER CHANNEL");
    targetChatId = forwardedChat.username ? `@${forwardedChat.username}` : String(forwardedChat.id);
  } else {
    const lines = String(text || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 1 && isValidChannelChatId(lines[0])) {
      targetChatId = lines[0];
      title = lines[0];
    } else if (lines.length >= 2 && isValidChannelChatId(lines[1])) {
      title = lines[0];
      targetChatId = lines[1];
    } else {
      await sendMessageFn(
        env,
        chatId,
        "⚠️ Отправь двумя строками:\n<code>Название канала\n@username_или_-100...</code>\nлибо перешли сообщение из канала.",
        { replyMarkup: inlineKeyboard([[btn("⬅️ Отмена", "own:ch")]]) }
      );
      return;
    }
  }

  try {
    const created = await upsertChannelConfig(env, userId, {
      id: generateShortId("ch"),
      title,
      chatId: targetChatId,
      type: channelType,
      enabled: true,
      isDefault: false
    });
    const probe = await probeAndSaveChannelStatus(env, userId, created.id);
    clearActiveFlow(userId);
    const banner = probe.ok
      ? renderCard([`🟢 Канал <b>${esc(created.title)}</b> добавлен и подключён!`])
      : renderCard([`🟡 Канал добавлен, но проверь права бота: ${esc(probe.reason)}`]);
    const view = await buildOwnerChannelDetailView(userId, env, created.id, banner);
    await sendMessageFn(env, chatId, view.text, { replyMarkup: view.replyMarkup });
  } catch (err) {
    await sendMessageFn(env, chatId, `⚠️ ${esc(err?.message || "Не удалось добавить канал")}`, {
      replyMarkup: inlineKeyboard([[btn("⬅️ Назад к каналам", "own:ch")]])
    });
  }
}
