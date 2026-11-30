import { registerPersonalContextBuilder } from "../ai/context.js";
import { generateReply } from "../ai/gemini.js";
import { createPersonalD1Service, isD1Bound } from "../db/personal-d1-service.js";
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
  workflows: { icon: "⚙️", title: "Рабочие процессы" },
  memory: { icon: "🧠", title: "Память AI" }
};

function requireOwnerStrict(userId, env) {
  if (!isOwner(userId, env)) {
    throw new Error("PERSONAL_WORKSPACE_OWNER_ONLY");
  }
}

function normalizeD1Rows(category, rows = []) {
  return rows.map((r) => {
    switch (category) {
      case "projects":
        return {
          id: r.id,
          category: "projects",
          title: r.title,
          details: r.description || "",
          status: r.status === "completed" ? "done" : r.status,
          priority: r.priority || "normal",
          created_at: r.created_at,
          updated_at: r.updated_at
        };
      case "tasks":
        return {
          id: r.id,
          category: "tasks",
          title: r.title,
          details: r.details || "",
          status: r.status === "done" ? "done" : r.status,
          priority: r.priority || "normal",
          project_id: r.project_id || null,
          created_at: r.created_at,
          updated_at: r.updated_at
        };
      case "notes":
        return {
          id: r.id,
          category: "notes",
          title: r.title,
          details: r.content || "",
          status: r.isPinned || r.is_pinned ? "done" : "active",
          priority: r.isPinned || r.is_pinned ? "pinned" : "normal",
          created_at: r.created_at,
          updated_at: r.updated_at
        };
      case "ideas":
        return {
          id: r.id,
          category: "ideas",
          title: r.title,
          details: r.summary || "",
          status: r.status === "approved" ? "done" : r.status,
          priority: `impact:${r.impact_score ?? 3}`,
          created_at: r.created_at,
          updated_at: r.updated_at
        };
      case "plans":
        return {
          id: r.id,
          category: "plans",
          title: r.title,
          details: r.content || "",
          status: r.status === "completed" ? "done" : r.status,
          priority: r.horizon || "weekly",
          created_at: r.created_at,
          updated_at: r.updated_at
        };
      case "reminders":
        return {
          id: r.id,
          category: "reminders",
          title: r.title,
          details: [r.remind_at ? `⏰ ${r.remind_at}` : "", r.note || ""].filter(Boolean).join(" · "),
          status: r.status === "done" ? "done" : r.status,
          priority: "normal",
          created_at: r.created_at,
          updated_at: r.updated_at
        };
      case "workflows":
      case "memory":
        return {
          id: r.id,
          category,
          title: r.memory_key,
          details: r.content || "",
          status: Number(r.importance) >= 5 ? "done" : "active",
          priority: `imp:${r.importance ?? 3}`,
          created_at: r.created_at,
          updated_at: r.updated_at
        };
      default:
        return r;
    }
  });
}

async function listD1CategoryItems(svc, category) {
  switch (category) {
    case "projects":
      return normalizeD1Rows("projects", await svc.listProjects({ limit: 30 }));
    case "tasks":
      return normalizeD1Rows("tasks", await svc.listTasks({ limit: 40 }));
    case "notes":
      return normalizeD1Rows("notes", await svc.listNotes({ limit: 30 }));
    case "ideas":
      return normalizeD1Rows("ideas", await svc.listIdeas({ limit: 30 }));
    case "plans":
      return normalizeD1Rows("plans", await svc.listPlans({ limit: 30 }));
    case "reminders":
      return normalizeD1Rows("reminders", await svc.listReminders({ limit: 30 }));
    case "workflows":
      return normalizeD1Rows("workflows", await svc.listAiMemories({ category: "workflow", limit: 30 }));
    case "memory": {
      const allMem = await svc.listAiMemories({ limit: 30 });
      return normalizeD1Rows(
        "memory",
        allMem.filter((m) => m.category !== "workflow")
      );
    }
    default:
      return [];
  }
}

export async function listPersonalItems(userId, env = {}, category = null) {
  requireOwnerStrict(userId, env);
  const ownerId = String(userId);

  // Primary: Cloudflare D1 (cxrner_personal)
  if (isD1Bound(env)) {
    const svc = createPersonalD1Service(env, ownerId);
    if (category && PERSONAL_CATEGORIES[category]) {
      const items = await listD1CategoryItems(svc, category);
      return { storage: "d1", items };
    }
    const categories = Object.keys(PERSONAL_CATEGORIES);
    const batches = await Promise.all(categories.map((cat) => listD1CategoryItems(svc, cat)));
    return { storage: "d1", items: batches.flat() };
  }

  // Secondary legacy adapter check (only when D1 is not bound)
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
      // Fallback if legacy table is unavailable
    }
  }

  const mem = getSystemState().personalFallbackItems.filter(
    (it) =>
      it.owner_telegram_id === ownerId &&
      (!category || it.category === category)
  );
  return { storage: "memory", items: mem };
}

export async function addPersonalItem(
  userId,
  env = {},
  { category, title, details = "", projectId = null, taskId = null, remindAt = "" }
) {
  requireOwnerStrict(userId, env);
  const cat = PERSONAL_CATEGORIES[category] ? category : "tasks";
  const ownerId = String(userId);

  // Primary: Cloudflare D1 (cxrner_personal)
  if (isD1Bound(env)) {
    const svc = createPersonalD1Service(env, ownerId);
    let created = null;
    if (cat === "projects") {
      created = await svc.createProject({ title, description: details });
    } else if (cat === "tasks") {
      created = await svc.createTask({ title, details, projectId });
    } else if (cat === "notes") {
      created = await svc.createNote({ title, content: details, projectId });
    } else if (cat === "ideas") {
      created = await svc.createIdea({ title, summary: details, projectId });
    } else if (cat === "plans") {
      created = await svc.createPlan({ title, content: details, projectId });
    } else if (cat === "reminders") {
      created = await svc.createReminder({ title, note: details, remindAt, projectId, taskId });
    } else if (cat === "workflows") {
      created = await svc.upsertAiMemory({
        memoryKey: title,
        content: details || title,
        category: "workflow",
        importance: 4
      });
    } else if (cat === "memory") {
      created = await svc.upsertAiMemory({
        memoryKey: title,
        content: details || title,
        category: "context",
        importance: 4
      });
    }

    const [normalized] = normalizeD1Rows(cat, created ? [created] : []);
    return { storage: "d1", item: normalized || created };
  }

  const item = {
    id: generateShortId("pw"),
    owner_telegram_id: ownerId,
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
  const id = String(itemId || "");

  if (isD1Bound(env)) {
    const svc = createPersonalD1Service(env, ownerId);
    if (id.startsWith("tsk_")) {
      const updated = await svc.toggleTask(id);
      if (updated) return { ok: true, category: "tasks", status: updated.status };
    } else if (id.startsWith("prj_")) {
      const existing = await svc.getProject(id);
      if (existing) {
        const next = existing.status === "completed" ? "active" : "completed";
        await svc.updateProject(id, { status: next });
        return { ok: true, category: "projects", status: next === "completed" ? "done" : "active" };
      }
    } else if (id.startsWith("not_")) {
      const existing = await svc.getNote(id);
      if (existing) {
        const nextPinned = !existing.isPinned;
        await svc.updateNote(id, { isPinned: nextPinned });
        return { ok: true, category: "notes", status: nextPinned ? "done" : "active" };
      }
    } else if (id.startsWith("ida_")) {
      const existing = await svc.getIdea(id);
      if (existing) {
        const next = existing.status === "approved" ? "new" : "approved";
        await svc.updateIdea(id, { status: next });
        return { ok: true, category: "ideas", status: next === "approved" ? "done" : "active" };
      }
    } else if (id.startsWith("pln_")) {
      const existing = await svc.getPlan(id);
      if (existing) {
        const next = existing.status === "completed" ? "active" : "completed";
        await svc.updatePlan(id, { status: next });
        return { ok: true, category: "plans", status: next === "completed" ? "done" : "active" };
      }
    } else if (id.startsWith("rem_")) {
      const existing = await svc.getReminder(id);
      if (existing) {
        const next = existing.status === "done" ? "pending" : "done";
        await svc.updateReminder(id, { status: next });
        return { ok: true, category: "reminders", status: next };
      }
    } else if (id.startsWith("mem_")) {
      const existing = await svc.getAiMemoryById(id);
      if (existing) {
        const nextImp = Number(existing.importance) >= 5 ? 3 : 5;
        await svc.upsertAiMemory({
          memoryKey: existing.memory_key,
          content: existing.content,
          category: existing.category,
          importance: nextImp
        });
        return {
          ok: true,
          category: existing.category === "workflow" ? "workflows" : "memory",
          status: nextImp >= 5 ? "done" : "active"
        };
      }
    }
    return { ok: false, category: "tasks" };
  }

  if (await checkProjectConfigured(env, "personal")) {
    try {
      const existing = await selectRows(
        env,
        "personal",
        "personal_items",
        { select: "id,status,category", id: `eq.${id}`, owner_telegram_id: `eq.${ownerId}`, limit: "1" },
        4000
      );
      if (existing?.[0]) {
        const nextStatus = existing[0].status === "done" ? "active" : "done";
        await updateRows(
          env,
          "personal",
          "personal_items",
          { id: `eq.${id}`, owner_telegram_id: `eq.${ownerId}` },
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
    (it) => it.id === id && it.owner_telegram_id === ownerId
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
  const id = String(itemId || "");

  if (isD1Bound(env)) {
    const svc = createPersonalD1Service(env, ownerId);
    if (id.startsWith("tsk_")) return { ok: await svc.deleteTask(id), category: "tasks" };
    if (id.startsWith("prj_")) return { ok: await svc.deleteProject(id), category: "projects" };
    if (id.startsWith("not_")) return { ok: await svc.deleteNote(id), category: "notes" };
    if (id.startsWith("ida_")) return { ok: await svc.deleteIdea(id), category: "ideas" };
    if (id.startsWith("pln_")) return { ok: await svc.deletePlan(id), category: "plans" };
    if (id.startsWith("rem_")) return { ok: await svc.deleteReminder(id), category: "reminders" };
    if (id.startsWith("mem_")) {
      const existing = await svc.getAiMemoryById(id);
      const cat = existing?.category === "workflow" ? "workflows" : "memory";
      return { ok: await svc.deleteAiMemory(id), category: cat };
    }
    return { ok: false, category: "tasks" };
  }

  if (await checkProjectConfigured(env, "personal")) {
    try {
      const deleted = await deleteRows(
        env,
        "personal",
        "personal_items",
        { id: `eq.${id}`, owner_telegram_id: `eq.${ownerId}` },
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
  const idx = list.findIndex((it) => it.id === id && it.owner_telegram_id === ownerId);
  if (idx >= 0) {
    const [removed] = list.splice(idx, 1);
    return { ok: true, category: removed.category };
  }
  return { ok: false, category: "tasks" };
}

// Register owner-only context builder for AI Assistant
registerPersonalContextBuilder(async (_query, userId, env) => {
  if (!isOwner(userId, env)) return "";

  if (isD1Bound(env)) {
    try {
      const svc = createPersonalD1Service(env, userId);
      const [projects, tasks, reminders, memories] = await Promise.all([
        svc.listProjects({ status: "active", limit: 6 }),
        svc.listTasks({ limit: 8 }),
        svc.listReminders({ limit: 5 }),
        svc.listAiMemories({ limit: 8 })
      ]);

      const lines = [];
      for (const p of projects) {
        lines.push(`- [Проект] ${sanitizeForPrompt(p.title, 110)} (${p.priority})`);
      }
      for (const t of tasks.filter((x) => x.status !== "done").slice(0, 6)) {
        lines.push(`- [Задача] ${sanitizeForPrompt(t.title, 110)} (${t.priority})`);
      }
      for (const r of reminders.filter((x) => x.status === "pending").slice(0, 4)) {
        lines.push(`- [Напоминание] ${sanitizeForPrompt(r.title, 100)}${r.remind_at ? ` @ ${sanitizeForPrompt(r.remind_at, 40)}` : ""}`);
      }
      for (const m of memories) {
        lines.push(`- [Память/${m.category}] ${sanitizeForPrompt(m.memory_key, 60)}: ${sanitizeForPrompt(m.content, 140)}`);
      }
      if (lines.length === 0) return "";
      return wrapUntrustedData("personal_d1_owner_only", lines.join("\n"));
    } catch {
      return "";
    }
  }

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

  if (isD1Bound(env)) {
    const svc = createPersonalD1Service(env, userId);
    const overview = await svc.getWorkspaceOverview();
    return {
      text: [
        renderHeader("Personal Workspace", "Изолированная база владельца · Cloudflare D1"),
        renderCard([
          renderKeyValues([
            ["Хранилище", "🟢 Cloudflare D1 (<code>cxrner_personal</code>)"],
            ["Активные проекты", String(overview.activeProjects)],
            ["Задачи (в работе / готово)", `${overview.openTasks} / ${overview.doneTasks}`],
            ["Заметки и идеи", `${overview.notesCount} / ${overview.ideasCount}`],
            ["Планы и напоминания", `${overview.activePlans} / ${overview.pendingReminders}`],
            ["Память AI / Реплик чата", `${overview.aiMemoriesCount} / ${overview.chatTurnsCount}`]
          ])
        ]),
        "Физическая изоляция: привязка <code>PERSONAL_DB</code> отделена от Supabase лейбла и доступна только ID <code>881379104</code>."
      ].join("\n"),
      replyMarkup: personalWorkspaceKeyboard()
    };
  }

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
          [
            "Хранилище",
            storage === "supabase"
              ? "🟢 Personal Supabase DB"
              : "🟡 Сессионная память (привязка PERSONAL_DB не обнаружена)"
          ],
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
  const safeCat = PERSONAL_CATEGORIES[category] ? category : "tasks";
  const meta = PERSONAL_CATEGORIES[safeCat];
  const { storage, items } = await listPersonalItems(userId, env, safeCat);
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

  actionRows.push([btn(`➕ Добавить в «${meta.title}»`, `pw:add:${safeCat}`)]);
  actionRows.push(navRow("pw:home"));

  return {
    text: [
      renderHeader(
        `${meta.icon} ${meta.title}`,
        `Personal Workspace (${storage === "d1" ? "D1" : "Session"}) · Записей: ${items.length}`
      ),
      renderCard(lines)
    ].join("\n"),
    replyMarkup: inlineKeyboard(actionRows)
  };
}

export async function buildPersonalActivityView(userId, env = {}) {
  requireOwnerStrict(userId, env);
  if (!isD1Bound(env)) {
    return {
      text: [
        renderHeader("📜 Журнал активности", "Personal Workspace"),
        renderCard(["Подключи D1-привязку <code>PERSONAL_DB</code> для хранения постоянного журнала действий."])
      ].join("\n"),
      replyMarkup: inlineKeyboard([navRow("pw:home")])
    };
  }

  const svc = createPersonalD1Service(env, userId);
  const logs = await svc.listActivityLog({ limit: 12 });
  const lines =
    logs.length > 0
      ? logs.map(
          (l) =>
            `• <code>${esc(String(l.created_at || "").slice(11, 19))}</code> [${esc(l.entity_type)}:${esc(l.action_type)}] ${esc(l.summary)}`
        )
      : ["Записей активности пока нет."];

  return {
    text: [
      renderHeader("📜 Журнал активности", "Последние операции в cxrner_personal"),
      renderCard(lines)
    ].join("\n"),
    replyMarkup: inlineKeyboard([[btn("🔄 Обновить журнал", "pw:log")], navRow("pw:home")])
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

  if (data === "pw:log") {
    clearActiveFlow(userId);
    navigateTo(userId, "pw:log");
    await answerCallbackQuery(env, queryId);
    const view = await buildPersonalActivityView(userId, env);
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

    if (isD1Bound(env)) {
      try {
        const svc = createPersonalD1Service(env, userId);
        await svc.createPlan({
          title: `AI-план (${new Date().toISOString().slice(0, 10)})`,
          content: answer,
          horizon: "weekly"
        });
      } catch {
        // Non-fatal if D1 write fails
      }
    }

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
  if (screenName === "pw:log") {
    return buildPersonalActivityView(userId, env);
  }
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
  const { storage } = await addPersonalItem(userId, env, { category, title, details });
  clearActiveFlow(userId);
  recordEvent("personal_add", `Added ${category} (${storage})`, userId);

  const view = await buildPersonalCategoryView(userId, env, category);
  await sendMessageFn(env, chatId, `✅ Запись сохранена${storage === "d1" ? " в D1 (<code>cxrner_personal</code>)" : ""}.\n\n${view.text}`, {
    replyMarkup: view.replyMarkup
  });
}
