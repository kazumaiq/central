import { registerPersonalContextBuilder } from "../ai/context.js";
import { generateReply } from "../ai/gemini.js";
import {
  checkProjectConfigured,
  deleteRows,
  insertRow,
  selectRows,
  updateRows
} from "../db/supabase.js";
import { isOwner, sanitizeForPrompt, wrapUntrustedData } from "../security/access.js";
import {
  clearActiveFlow,
  getSystemState,
  navigateTo,
  recordEvent,
  setActiveFlow
} from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendChatAction } from "../telegram/api.js";
import { btn, inlineKeyboard, navRow, personalWorkspaceKeyboard } from "../ui/keyboards.js";
import { esc, renderCard, renderHeader, renderKeyValues } from "../ui/theme.js";
import { generateShortId, truncate } from "../utils/format.js";

export const PERSONAL_CATEGORIES = {
  projects: { icon: "🗂", title: "Проекты" },
  tasks: { icon: "✅", title: "Задачи" },
  notes: { icon: "📝", title: "Заметки" },
  ideas: { icon: "💡", title: "Идеи" },
  plans: { icon: "📅", title: "Планы" },
  reminders: { icon: "⏰", title: "Напоминания" },
  workflows: { icon: "⚙️", title: "Рабочие процессы" }
};

function requireOwnerStrict(userId, env) {
  if (!isOwner(userId, env)) {
    throw new Error("PERSONAL_WORKSPACE_OWNER_ONLY");
  }
}

export async function listPersonalItems(userId, env = {}, category = null) {
  requireOwnerStrict(userId, env);
  const ownerId = String(userId);

  if (await checkProjectConfigured(env, "personal")) {
    try {
      const query = {
        select: "*",
        owner_telegram_id: `eq.${ownerId}`,
        order: "created_at.desc",
        limit: "50"
      };
      if (category && PERSONAL_CATEGORIES[category]) {
        query.category = `eq.${category}`;
      }
      const rows = await selectRows(env, "personal", "personal_items", query, 5000);
      return { storage: "supabase", items: Array.isArray(rows) ? rows : [] };
    } catch {
      // Fallback if table personal_items is not migrated yet
    }
  }

  const mem = getSystemState().personalFallbackItems.filter(
    (it) =>
      it.owner_telegram_id === ownerId &&
      (!category || it.category === category)
  );
  return { storage: "memory", items: mem };
}

export async function addPersonalItem(userId, env = {}, { category, title, details = "" }) {
  requireOwnerStrict(userId, env);
  const cat = PERSONAL_CATEGORIES[category] ? category : "tasks";
  const item = {
    id: generateShortId("pw"),
    owner_telegram_id: String(userId),
    category: cat,
    title: truncate(title, 180),
    details: truncate(details, 600),
    status: "active",
    priority: "normal",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  if (await checkProjectConfigured(env, "personal")) {
    try {
      const saved = await insertRow(env, "personal", "personal_items", item, 5000);
      return { storage: "supabase", item: saved || item };
    } catch {
      // Fallback to isolated memory store
    }
  }

  const list = getSystemState().personalFallbackItems;
  list.unshift(item);
  if (list.length > 100) list.length = 100;
  return { storage: "memory", item };
}

export async function togglePersonalItemStatus(userId, env = {}, itemId) {
  requireOwnerStrict(userId, env);
  const ownerId = String(userId);

  if (await checkProjectConfigured(env, "personal")) {
    try {
      const existing = await selectRows(
        env,
        "personal",
        "personal_items",
        { select: "id,status,category", id: `eq.${itemId}`, owner_telegram_id: `eq.${ownerId}`, limit: "1" },
        4000
      );
      if (existing?.[0]) {
        const nextStatus = existing[0].status === "done" ? "active" : "done";
        await updateRows(
          env,
          "personal",
          "personal_items",
          { id: `eq.${itemId}`, owner_telegram_id: `eq.${ownerId}` },
          { status: nextStatus, updated_at: new Date().toISOString() },
          4000
        );
        return { ok: true, category: existing[0].category, status: nextStatus };
      }
    } catch {
      // Check memory store below
    }
  }

  const found = getSystemState().personalFallbackItems.find(
    (it) => it.id === itemId && it.owner_telegram_id === ownerId
  );
  if (found) {
    found.status = found.status === "done" ? "active" : "done";
    found.updated_at = new Date().toISOString();
    return { ok: true, category: found.category, status: found.status };
  }
  return { ok: false };
}

export async function removePersonalItem(userId, env = {}, itemId) {
  requireOwnerStrict(userId, env);
  const ownerId = String(userId);

  if (await checkProjectConfigured(env, "personal")) {
    try {
      const deleted = await deleteRows(
        env,
        "personal",
        "personal_items",
        { id: `eq.${itemId}`, owner_telegram_id: `eq.${ownerId}` },
        4000
      );
      if (Array.isArray(deleted) && deleted.length > 0) {
        return { ok: true, category: deleted[0].category || "tasks" };
      }
    } catch {
      // Check memory store below
    }
  }

  const list = getSystemState().personalFallbackItems;
  const idx = list.findIndex((it) => it.id === itemId && it.owner_telegram_id === ownerId);
  if (idx >= 0) {
    const [removed] = list.splice(idx, 1);
    return { ok: true, category: removed.category };
  }
  return { ok: false, category: "tasks" };
}

// Register owner-only context builder for AI Assistant
registerPersonalContextBuilder(async (_query, userId, env) => {
  if (!isOwner(userId, env)) return "";
  const { items } = await listPersonalItems(userId, env);
  if (items.length === 0) return "";
  const lines = items.slice(0, 15).map((it) => {
    const catTitle = PERSONAL_CATEGORIES[it.category]?.title || it.category;
    return `- [${catTitle}] ${sanitizeForPrompt(it.title, 120)} (${it.status === "done" ? "выполнено" : "в работе"})`;
  });
  return wrapUntrustedData("personal_db_owner_only", lines.join("\n"));
});

export async function buildPersonalHomeView(userId, env = {}) {
  requireOwnerStrict(userId, env);
  const { storage, items } = await listPersonalItems(userId, env);

  const activeTasks = items.filter((i) => i.category === "tasks" && i.status !== "done").length;
  const projects = items.filter((i) => i.category === "projects").length;
  const notesAndIdeas = items.filter((i) => i.category === "notes" || i.category === "ideas").length;
  const plansAndRem = items.filter((i) => i.category === "plans" || i.category === "reminders").length;

  return {
    text: [
      renderHeader("Personal Workspace", "Изолированное рабочее пространство владельца"),
      renderCard([
        renderKeyValues([
          ["Хранилище", storage === "supabase" ? "🟢 Personal Supabase DB" : "🟡 Сессионная память (БД не подключена / не мигрирована)"],
          ["Активные задачи", String(activeTasks)],
          ["Личные проекты", String(projects)],
          ["Заметки и идеи", String(notesAndIdeas)],
          ["Планы и напоминания", String(plansAndRem)]
        ])
      ]),
      "Данные этого раздела полностью изолированы от базы лейбла и доступны только ID <code>881379104</code>."
    ].join("\n"),
    replyMarkup: personalWorkspaceKeyboard()
  };
}

export async function buildPersonalCategoryView(userId, env = {}, category) {
  requireOwnerStrict(userId, env);
  const meta = PERSONAL_CATEGORIES[category] || PERSONAL_CATEGORIES.tasks;
  const { items } = await listPersonalItems(userId, env, category);
  const visible = items.slice(0, 8);

  const lines =
    visible.length > 0
      ? visible.map(
          (it, i) =>
            `${it.status === "done" ? "✅" : "🟣"} <b>${i + 1}. ${esc(it.title)}</b>${it.details ? `\n   <i>${esc(truncate(it.details, 90))}</i>` : ""}`
        )
      : [`В разделе «${meta.title}» пока пусто. Нажми «Добавить» ниже.`];

  const actionRows = [];
  for (const it of visible.slice(0, 4)) {
    actionRows.push([
      btn(
        `${it.status === "done" ? "↩️" : "☑️"} ${truncate(it.title, 18)}`,
        `pw:tog:${it.id}`
      ),
      btn("🗑 Удалить", `pw:del:${it.id}`)
    ]);
  }

  actionRows.push([btn(`➕ Добавить в «${meta.title}»`, `pw:add:${category}`)]);
  actionRows.push(navRow("pw:home"));

  return {
    text: [
      renderHeader(`${meta.icon} ${meta.title}`, `Personal Workspace · Записей: ${items.length}`),
      renderCard(lines)
    ].join("\n"),
    replyMarkup: inlineKeyboard(actionRows)
  };
}

export async function handlePersonalCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (!isOwner(userId, env)) {
    await answerCallbackQuery(env, queryId, "⛔ Доступ к личной базе только у владельца.", true);
    return;
  }

  if (data === "pw:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "pw:home");
    await answerCallbackQuery(env, queryId);
    const view = await buildPersonalHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("pw:cat:")) {
    const category = data.slice("pw:cat:".length);
    clearActiveFlow(userId);
    navigateTo(userId, `pw:cat:${category}`);
    await answerCallbackQuery(env, queryId);
    const view = await buildPersonalCategoryView(userId, env, category);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("pw:add:")) {
    const category = data.slice("pw:add:".length);
    const meta = PERSONAL_CATEGORIES[category] || PERSONAL_CATEGORIES.tasks;
    setActiveFlow(userId, { type: "personal_add", category });
    await answerCallbackQuery(env, queryId, "Введи текст записи");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(`Новая запись · ${meta.title}`, "Personal Workspace"),
        "Отправь заголовок (а со второй строки — детали при необходимости):",
        "",
        "<i>Пример:</i>\n<code>Закрыть квартальный отчёт Q4\nСверить выплаты 70/30 по топ-5 резидентам</code>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow(`pw:cat:${category}`)]) }
    );
    return;
  }

  if (data.startsWith("pw:tog:")) {
    const id = data.slice("pw:tog:".length);
    const res = await togglePersonalItemStatus(userId, env, id);
    await answerCallbackQuery(env, queryId, res.ok ? "Статус обновлён" : "Запись не найдена");
    const view = await buildPersonalCategoryView(userId, env, res.category || "tasks");
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("pw:del:")) {
    const id = data.slice("pw:del:".length);
    const res = await removePersonalItem(userId, env, id);
    await answerCallbackQuery(env, queryId, res.ok ? "🗑 Удалено" : "Не найдено");
    const view = await buildPersonalCategoryView(userId, env, res.category || "tasks");
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "pw:aiplan") {
    await answerCallbackQuery(env, queryId, "Формирую личный план…");
    const { items } = await listPersonalItems(userId, env);
    if (items.length === 0) {
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("AI-планировщик", "Personal Workspace"),
          "В твоём личном пространстве пока нет записей. Добавь пару задач или проектов, и я расставлю приоритеты!"
        ].join("\n"),
        { replyMarkup: inlineKeyboard([[btn("➕ Добавить задачу", "pw:add:tasks")], navRow("pw:home")]) }
      );
      return;
    }

    await editMessageText(env, chatId, messageId, "⚡ <b>AI-планировщик</b> · Анализирую твои личные задачи и проекты…");
    await sendChatAction(env, chatId, "typing");

    const answer = await generateReply(
      "На основе моих личных задач, проектов, идей и планов из Personal Workspace составь чёткий сфокусированный план действий: топ-3 главных приоритета, быстрые победы и что делегировать/отложить.",
      env,
      { userId, skipHistory: true }
    );

    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader("AI-планировщик", "Приоритизация личных задач"), esc(answer)].join("\n\n"),
      { replyMarkup: inlineKeyboard([[btn("🔄 Пересобрать план", "pw:aiplan")], navRow("pw:home")]) }
    );
  }
}

handlePersonalCallback.renderScreen = async (screenName, userId, env) => {
  if (screenName.startsWith("pw:cat:")) {
    return buildPersonalCategoryView(userId, env, screenName.slice("pw:cat:".length));
  }
  return buildPersonalHomeView(userId, env);
};

export async function handlePersonalAddFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  if (!isOwner(userId, env)) return;
  const lines = text.split("\n");
  const title = lines[0].trim();
  const details = lines.slice(1).join("\n").trim();

  if (!title) {
    await sendMessageFn(env, chatId, "⚠️ Заголовок не может быть пустым.");
    return;
  }

  const category = flow?.category || "tasks";
  await addPersonalItem(userId, env, { category, title, details });
  clearActiveFlow(userId);
  recordEvent("personal_add", `Added ${category}`, userId);

  const view = await buildPersonalCategoryView(userId, env, category);
  await sendMessageFn(env, chatId, `✅ Запись сохранена.\n\n${view.text}`, {
    replyMarkup: view.replyMarkup
  });
}
