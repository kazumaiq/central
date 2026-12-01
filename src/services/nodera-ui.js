/**
 * NODERA Multi-Tenant Customer Workspace UI (Phases 5–7).
 *
 * Provides the clean 8-section NODERA main menu, workspace-scoped Telegram channels,
 * tasks, AI memory, analytics, integrations, billing (via @kazumaiq), and settings.
 */

import { resolveWorkspaceContext } from "../core/context.js";
import { isNoderaDbBound } from "../core/nodera-db.js";
import { connectWorkspaceChannel } from "../core/publishing.js";
import { PRO_DURATION_DAYS, PRO_PRICE_RUB } from "../core/subscriptions.js";
import { clearActiveFlow, setActiveFlow } from "../state/store.js";
import { answerCallbackQuery, editMessageText } from "../telegram/api.js";
import { btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { PREMIUM_EMOJI } from "../ui/premium-emoji.js";
import { esc, renderCard, renderErrorCard, renderKeyValues, renderScreen } from "../ui/theme.js";
import { buildNoderaWelcomeView } from "./onboarding.js";

export function isMultiTenantActive(env = {}) {
  return String(env.NODERA_MULTI_TENANT_ENABLED || "").toLowerCase() === "true" && isNoderaDbBound(env);
}

export function noderaMainMenuKeyboard({ isSuperAdmin = false, hasCxrner = false } = {}) {
  const rows = [
    [
      btn("🤖 AI-ассистент", "ai:home", { style: "primary", icon: PREMIUM_EMOJI.brand.id }),
      btn("✍️ Контент", "cs:home", { style: "success", icon: PREMIUM_EMOJI.fire.id })
    ],
    [btn("📡 Каналы", "ws:channels"), btn("📊 Аналитика", "ws:analytics")],
    [btn("🚀 Рост и аудит", "ws:growth"), btn("🗂️ Пространство", "ws:tasks")],
    [btn("🔌 Интеграции", "ws:integrations"), btn("⚙️ Настройки", "ws:settings")],
    [btn("💎 Подписка", "ws:billing", { style: "primary" }), btn("❓ Помощь", "nav:help")],
    [{ text: "📢 Канал NODERA (@n0d3ra)", url: "https://t.me/n0d3ra" }]
  ];

  if (hasCxrner) {
    rows.push([btn("🎵 CXRNER MUSIC", "cx:home", { style: "primary" })]);
  }
  if (isSuperAdmin) {
    rows.push([btn("👑 Администрирование", "own:home", { style: "primary" })]);
  }
  return inlineKeyboard(rows);
}

const ROLE_LABELS = {
  owner: "Владелец",
  admin: "Администратор",
  editor: "Редактор",
  member: "Участник"
};

const SUB_STATUS_LABELS = {
  TRIAL: "🎁 Пробный период (3 дня)",
  ACTIVE: "💎 Активна",
  EXPIRED: "⏸ Истекла",
  NONE: "⚪ Не активна"
};

export async function buildNoderaHomeScreen(userId, env = {}, from = {}) {
  const ctx = await resolveWorkspaceContext(env, { id: userId, ...from });
  if (!ctx || !ctx.workspace) {
    return buildNoderaWelcomeView();
  }

  // Expired subscription: preserve data, show renewal screen via @kazumaiq
  if (!ctx.subscription.active && !ctx.isSuperAdmin) {
    return {
      text: renderScreen({
        title: `NODERA · ${ctx.workspace.name}`,
        subtitle: "Срок действия подписки истёк",
        sections: [
          renderCard([
            "⏸ <b>Доступ к AI-функциям временно приостановлен.</b>",
            "🔒 Все ваши черновики, каналы, задачи и память AI полностью сохранены.",
            `💎 Продлите тариф <b>PRO (${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дней)</b> через <b>@kazumaiq</b> — доступ восстановится сразу после подтверждения.`
          ])
        ],
        action: "Нажмите кнопку ниже для продления:"
      }),
      replyMarkup: inlineKeyboard([
        [btn(`💎 Продлить PRO (${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дн.)`, "onb:pro:req", { style: "success" })],
        [btn("💎 Статус подписки", "ws:billing"), btn("❓ Помощь", "nav:help")]
      ])
    };
  }

  const [channels, tasks, memories, hasCxrner] = await Promise.all([
    ctx.repo.listChannels(),
    ctx.repo.listTasks(),
    ctx.repo.listMemories(),
    ctx.repo.hasIntegrationProvider("cxrner_ecosystem")
  ]);

  const subBadge =
    ctx.subscription.status === "TRIAL"
      ? "🎁 3-дневный пилот"
      : ctx.subscription.subscription?.plan_code === "founder"
        ? "👑 Founder PRO"
        : "💎 PRO активен";

  const roleLabel = ROLE_LABELS[ctx.role] || ctx.role;

  return {
    text: renderScreen({
      title: `NODERA · ${ctx.workspace.name}`,
      subtitle: `${subBadge} · Роль: ${roleLabel}`,
      sections: [
        renderCard([
          renderKeyValues([
            ["Каналов подключено", String(channels.length)],
            ["Активных задач", String(tasks.filter((t) => t.status !== "done").length)],
            ["Записей в памяти AI", String(memories.length)]
          ])
        ]),
        '📢 Новости и обновления NODERA: <a href="https://t.me/n0d3ra"><b>@n0d3ra</b></a>'
      ],
      action: "Выберите раздел или напишите задачу прямо в чат:"
    }),
    replyMarkup: noderaMainMenuKeyboard({ isSuperAdmin: ctx.isSuperAdmin, hasCxrner })
  };
}

export async function handleWorkspaceCallback({ callbackQuery, queryId, userId, chatId, messageId, data, env }) {
  const from = callbackQuery?.from || { id: userId };
  const ctx = await resolveWorkspaceContext(env, from);
  if (!ctx || !ctx.workspace) {
    await answerCallbackQuery(env, queryId);
    const view = buildNoderaWelcomeView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ws:billing") {
    await answerCallbackQuery(env, queryId);
    const sub = ctx.subscription.subscription;
    const exp = sub?.expires_at ? String(sub.expires_at).slice(0, 10) : "—";
    const statusText = SUB_STATUS_LABELS[ctx.subscription.status] || ctx.subscription.status;
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Подписка NODERA",
        subtitle: ctx.workspace.name,
        sections: [
          renderCard([
            renderKeyValues([
              ["Статус", esc(statusText)],
              ["Тариф", esc(sub?.plan_code || "нет")],
              ["Действует до", esc(exp)],
              ["Продление PRO", `${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дней (через @kazumaiq)`]
            ])
          ])
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn(`💎 Оформить / продлить PRO (${PRO_PRICE_RUB} ₽)`, "onb:pro:req", { style: "success" })],
          navRow("nav:home", false)
        ])
      }
    );
    return;
  }

  // Block paid modules if subscription expired
  if (!ctx.subscription.active && !ctx.isSuperAdmin) {
    await answerCallbackQuery(env, queryId, "⏸ Подписка истекла — продлите PRO", true);
    const view = await buildNoderaHomeScreen(userId, env, from);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "ws:channels") {
    await answerCallbackQuery(env, queryId);
    const channels = await ctx.repo.listChannels();
    const lines =
      channels.length > 0
        ? channels.map(
            (c) =>
              `${c.channel_type === "test" ? "🧪" : "📡"} <b>${esc(c.title)}</b> (<code>${esc(c.chat_id || "—")}</code>) · ${esc(c.connection_status)}`
          )
        : ["Каналы пока не подключены. Добавьте основной или тестовый канал ниже — либо работайте с черновиками без канала."];
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Telegram-каналы",
        subtitle: ctx.workspace.name,
        sections: [renderCard(lines)],
        action: "Добавьте канал (бот должен быть администратором с правом публикации):"
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("➕ Основной канал", "ws:ch:add:production", { style: "primary" }), btn("🧪 Тестовый канал", "ws:ch:add:test")],
          navRow("nav:home", false)
        ])
      }
    );
    return;
  }

  if (data.startsWith("ws:ch:add:")) {
    const channelType = data.endsWith(":test") ? "test" : "production";
    setActiveFlow(userId, { type: "ws_channel_add", channelType });
    await ctx.platform
      .writeAuditLog({
        workspaceId: ctx.workspace.id,
        actorUserId: ctx.user.id,
        actorRole: ctx.role || "owner",
        action: "ui.flow.ws_channel_add",
        targetType: "channel",
        targetId: channelType,
        metadata: { channelType }
      })
      .catch(() => {});
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: channelType === "test" ? "Добавить тестовый канал" : "Добавить основной канал",
        sections: [
          "Отправьте <code>@username</code>, ссылку <code>https://t.me/...</code>, ID <code>-100...</code> или просто <b>перешлите любой пост</b> из канала.",
          "<i>Убедитесь, что бот добавлен администратором с правом публикации сообщений.</i>"
        ]
      }),
      { replyMarkup: inlineKeyboard([navRow("ws:channels")]) }
    );
    return;
  }

  if (data === "ws:tasks") {
    await answerCallbackQuery(env, queryId);
    const tasks = await ctx.repo.listTasks();
    const lines =
      tasks.length > 0
        ? tasks.slice(0, 10).map((t, i) => `${t.status === "done" ? "✅" : "🟣"} <b>${i + 1}. ${esc(t.title)}</b>`)
        : ["Задач пока нет. Нажмите «➕ Новая задача», чтобы добавить первую."];
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Задачи и память AI",
        subtitle: ctx.workspace.name,
        sections: [renderCard(lines)]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("➕ Новая задача", "ws:task:add", { style: "success" }), btn("🧠 Память AI", "ws:memory", { style: "primary" })],
          navRow("nav:home", false)
        ])
      }
    );
    return;
  }

  if (data === "ws:task:add") {
    setActiveFlow(userId, { type: "ws_task_add" });
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Новая задача",
        sections: ["Напишите текст задачи одним сообщением:"]
      }),
      { replyMarkup: inlineKeyboard([navRow("ws:tasks")]) }
    );
    return;
  }

  if (data === "ws:memory") {
    await answerCallbackQuery(env, queryId);
    const memories = await ctx.repo.listMemories();
    const lines =
      memories.length > 0
        ? memories.slice(0, 8).map((m) => `🧠 <b>[${esc(m.category)}]</b> ${esc(m.content.slice(0, 100))}`)
        : ["Память AI пока пуста. Добавьте важные факты, правила стиля или ссылки вашего проекта."];
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Постоянная память AI",
        subtitle: `Изолирована для «${ctx.workspace.name}»`,
        sections: [renderCard(lines)]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("➕ Запомнить факт", "ws:mem:add", { style: "success" })],
          navRow("ws:tasks")
        ])
      }
    );
    return;
  }

  if (data === "ws:mem:add") {
    setActiveFlow(userId, { type: "ws_mem_add" });
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Добавить в память AI",
        sections: ["Напишите факт, правило стиля или ссылку, которую AI должен всегда учитывать в этом воркспейсе:"]
      }),
      { replyMarkup: inlineKeyboard([navRow("ws:memory")]) }
    );
    return;
  }

  if (data === "ws:analytics") {
    await answerCallbackQuery(env, queryId);
    const [history, aiUsage] = await Promise.all([
      ctx.repo.listPublicationHistory(10),
      ctx.repo.db
        .prepare("SELECT COALESCE(SUM(quantity), 0) AS c FROM usage_records WHERE workspace_id = ? AND metric = 'ai_request'")
        .bind(ctx.workspace.id)
        .first()
    ]);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Аналитика воркспейса",
        subtitle: ctx.workspace.name,
        sections: [
          renderCard([
            renderKeyValues([
              ["Публикаций в истории", String(history.length)],
              ["Запросов к AI", String(Number(aiUsage?.c || 0))]
            ])
          ])
        ]
      }),
      { replyMarkup: inlineKeyboard([navRow("nav:home", false)]) }
    );
    return;
  }

  if (data === "ws:integrations") {
    await answerCallbackQuery(env, queryId);
    const res = await ctx.repo.db
      .prepare("SELECT provider, label, status FROM integrations WHERE workspace_id = ? ORDER BY created_at DESC")
      .bind(ctx.workspace.id)
      .all();
    const list = res?.results || [];
    const lines =
      list.length > 0
        ? list.map((it) => `🔌 <b>${esc(it.label)}</b> · ${esc(it.status)}`)
        : ["Внешние интеграции не подключены. Все ключи клиентов шифруются AES-256-GCM."];
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Интеграции",
        subtitle: ctx.workspace.name,
        sections: [renderCard(lines)]
      }),
      { replyMarkup: inlineKeyboard([navRow("nav:home", false)]) }
    );
    return;
  }

  if (data === "ws:growth" || data === "ws:settings") {
    await answerCallbackQuery(env, queryId);
    const profile = await ctx.repo.getAiProfile();
    const isGrowth = data === "ws:growth";
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: isGrowth ? "Рост и аудит" : "Настройки",
        subtitle: ctx.workspace.name,
        sections: [
          renderCard([
            renderKeyValues([
              ["Ниша проекта", esc(profile?.industry || ctx.workspace.project_type)],
              ["Язык", esc(ctx.workspace.language || "ru")],
              ["AI-движок", esc(profile?.provider || "gemini")]
            ])
          ])
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          ...(isGrowth ? [[btn("🔍 AI-аудит канала", "onb:audit", { style: "success" }), btn("📣 План роста", "ai:quick:promo")]] : []),
          [btn("🧠 Память AI", "ws:memory", { style: "primary" }), btn("💎 Подписка", "ws:billing")],
          navRow("nav:home", false)
        ])
      }
    );
    return;
  }

  await answerCallbackQuery(env, queryId);
}

export function parseChannelInput(rawText = "", forwardedChat = null) {
  if (forwardedChat?.id) {
    const chatId = forwardedChat.username
      ? `@${String(forwardedChat.username).replace(/^@/, "").trim()}`
      : String(forwardedChat.id).trim();
    return {
      chatId,
      title: String(forwardedChat.title || chatId).trim()
    };
  }
  const text = String(rawText || "").trim();
  const urlMatch = text.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,})/i);
  if (urlMatch) {
    const handle = `@${urlMatch[1]}`;
    return { chatId: handle, title: handle };
  }
  const atMatch = text.match(/@([a-zA-Z0-9_]{4,})/);
  if (atMatch) {
    const handle = `@${atMatch[1]}`;
    return { chatId: handle, title: handle };
  }
  const idMatch = text.match(/-100\d{5,}/);
  if (idMatch) {
    return { chatId: idMatch[0], title: idMatch[0] };
  }
  if (/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(text)) {
    const handle = `@${text}`;
    return { chatId: handle, title: handle };
  }
  return { chatId: text, title: text };
}

export async function recoverPendingWorkspaceChannelFlow(userId, env = {}) {
  if (!isMultiTenantActive(env)) return null;
  try {
    const ctx = await resolveWorkspaceContext(env, { id: userId });
    if (!ctx?.workspace || !ctx?.user) return null;
    const row = await env.NODERA_DB
      .prepare(
        `SELECT action, target_id, created_at FROM audit_logs
         WHERE workspace_id = ? AND actor_user_id = ?
           AND action IN ('ui.flow.ws_channel_add', 'ui.flow.ws_channel_add_done')
         ORDER BY created_at DESC LIMIT 1`
      )
      .bind(ctx.workspace.id, ctx.user.id)
      .first();
    if (!row || row.action !== "ui.flow.ws_channel_add") return null;
    const ageMs = Date.now() - new Date(row.created_at).getTime();
    if (!Number.isNaN(ageMs) && ageMs > 15 * 60 * 1000) return null;
    return {
      type: "ws_channel_add",
      channelType: row.target_id === "test" ? "test" : "production"
    };
  } catch {
    return null;
  }
}

export async function handleWorkspaceTextFlow({ userId, chatId, text, forwardedChat = null, flow, env, sendMessageFn }) {
  clearActiveFlow(userId);
  const ctx = await resolveWorkspaceContext(env, { id: userId });
  if (!ctx?.workspace) return;

  if (flow.type === "ws_task_add") {
    const task = await ctx.repo.createTask({ title: String(text || "").trim().slice(0, 200) });
    await sendMessageFn(
      env,
      chatId,
      renderScreen({
        title: "Задача сохранена",
        sections: [renderCard([`✅ <b>${esc(task.title)}</b>`])]
      }),
      { replyMarkup: inlineKeyboard([[btn("🗂️ К задачам", "ws:tasks", { style: "primary" })]]) }
    );
    return;
  }

  if (flow.type === "ws_mem_add") {
    await ctx.repo.addMemory({
      category: "business_knowledge",
      title: "Факт проекта",
      content: String(text || "").trim().slice(0, 600),
      createdBy: ctx.user.id
    });
    await sendMessageFn(
      env,
      chatId,
      renderScreen({
        title: "Сохранено в память AI",
        sections: [renderCard(["🧠 AI будет учитывать этот факт во всех будущих постах и ответах этого воркспейса."])]
      }),
      { replyMarkup: inlineKeyboard([[btn("🧠 Память AI", "ws:memory", { style: "primary" })]]) }
    );
    return;
  }

  if (flow.type === "ws_channel_add") {
    try {
      const parsed = parseChannelInput(text, forwardedChat);
      const chKey = flow.channelType === "test" ? "test" : "main";
      const ch = await connectWorkspaceChannel(ctx, {
        channelKey: chKey,
        title: parsed.title || (flow.channelType === "test" ? `${ctx.workspace.name} TEST` : ctx.workspace.name),
        chatId: parsed.chatId,
        channelType: flow.channelType,
        isDefault: flow.channelType !== "test",
        verify: true,
        env
      });
      await ctx.platform
        .writeAuditLog({
          workspaceId: ctx.workspace.id,
          actorUserId: ctx.user.id,
          actorRole: ctx.role || "owner",
          action: "ui.flow.ws_channel_add_done",
          targetType: "channel",
          targetId: ch.id
        })
        .catch(() => {});

      const statusNote =
        ch.connection_status === "connected"
          ? "🟢 Бот имеет права публикации в канале."
          : "🟡 Канал сохранён, но добавьте бота администратором с правом публикации сообщений.";

      await sendMessageFn(
        env,
        chatId,
        renderScreen({
          title: "Канал сохранён",
          sections: [
            renderCard([
              `✅ <b>${esc(ch.title)}</b> (<code>${esc(ch.chat_id)}</code>)`,
              statusNote
            ])
          ]
        }),
        {
          replyMarkup: inlineKeyboard([
            [btn("📡 Мои каналы", "ws:channels", { style: "primary" }), btn("🏠 Главное меню", "nav:home")]
          ])
        }
      );
    } catch (err) {
      await sendMessageFn(
        env,
        chatId,
        renderScreen({
          title: "Канал не добавлен",
          sections: [
            renderErrorCard({
              what: err?.message || "Некорректный ID",
              fix: "отправьте @username, ссылку t.me/..., ID -100... или перешлите любой пост из канала."
            })
          ]
        }),
        { replyMarkup: inlineKeyboard([[btn("📡 К каналам", "ws:channels")]]) }
      );
    }
  }
}
