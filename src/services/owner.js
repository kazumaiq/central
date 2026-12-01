import { isNoderaDbBound, NoderaPlatformRepository } from "../core/nodera-db.js";
import { approveManualPaymentByOwner, listPendingPayments } from "../core/subscriptions.js";
import {
  getEffectiveSystemInstruction,
  listAvailableGeminiModels,
  testGeminiPing
} from "../ai/diagnostics.js";
import {
  createPersonalD1Service,
  isD1Bound,
  syncOwnerSettingsToD1
} from "../db/personal-d1-service.js";
import {
  checkProjectConfigured,
  createDataGateway,
  insertRow,
  pingDatabase
} from "../db/supabase.js";
import { isOwner } from "../security/access.js";
import {
  buildOwnerChannelDetailView,
  buildOwnerChannelsHomeView,
  handleOwnerChannelCallback
} from "./channels.js";
import {
  clearActiveFlow,
  getSettings,
  getSystemState,
  navigateTo,
  recordEvent,
  setActiveFlow,
  updateSettings
} from "../state/store.js";
import {
  answerCallbackQuery,
  editMessageText,
  sendMessage,
  getWebhookInfo,
  registerWebhook
} from "../telegram/api.js";
import { btn, inlineKeyboard, navRow, ownerPanelKeyboard } from "../ui/keyboards.js";
import { consumeSectionHint } from "../ui/hints.js";
import {
  esc,
  renderScreen,
  formatLatency,
  formatTimestamp,
  renderCard,
  renderHeader,
  renderKeyValues,
  statusDot
} from "../ui/theme.js";
import { truncate } from "../utils/format.js";

function assertOwner(userId, env) {
  if (!isOwner(userId, env)) {
    throw new Error("OWNER_ACCESS_DENIED");
  }
}

export async function buildOwnerHomeView(userId, env = {}) {
  assertOwner(userId, env);
  const sys = getSystemState();
  const settings = getSettings(env);
  const aiOk = Boolean(env.GEMINI_API_KEY);
  const cxOk = await checkProjectConfigured(env, "cxrner");
  const d1Bound = isD1Bound(env);
  const pwOk = d1Bound || (await checkProjectConfigured(env, "personal"));

  const text = [
    renderHeader("Администрирование", "Панель владельца · системный контур"),
    renderCard([
      `${statusDot(true)} <b>Cloudflare Worker:</b> Online (${esc(env.APP_ENV || "production")})`,
      `${statusDot(Boolean(env.TELEGRAM_BOT_TOKEN))} <b>Telegram API:</b> Активен`,
      `${statusDot(aiOk)} <b>Gemini Core:</b> <code>${esc(settings.activeModel)}</code>`,
      `${statusDot(cxOk)} <b>CXRNER DB:</b> ${cxOk ? "Supabase (Read-Only)" : "Не подключена"}`,
      `${statusDot(pwOk)} <b>Personal DB:</b> ${d1Bound ? "Cloudflare D1 (cxrner_personal)" : pwOk ? "Настроена" : "Сессионный режим"}`
    ]),
    renderCard([
      renderKeyValues([
        ["Всего апдейтов", String(sys.metrics.totalUpdates)],
        ["AI-запросов", `${sys.metrics.aiRequests} (ошибок: ${sys.metrics.aiErrors})`],
        ["Последний успех AI", formatTimestamp(sys.metrics.lastSuccessAt)],
        ["Задержка AI", formatLatency(sys.metrics.lastAiLatencyMs)]
      ])
    ]),
    "Выбери контур управления:"
  ].join("\n");

  return {
    text,
    replyMarkup: ownerPanelKeyboard()
  };
}

export async function buildSystemOverviewView(userId, env = {}) {
  assertOwner(userId, env);
  const sys = getSystemState();
  const settings = getSettings(env);
  const cxOk = await checkProjectConfigured(env, "cxrner");
  const d1Bound = isD1Bound(env);
  const pwOk = d1Bound || (await checkProjectConfigured(env, "personal"));

  const text = [
    renderHeader("System Overview", "Состояние инфраструктуры и телеметрия"),
    renderCard([
      renderKeyValues([
        ["Telegram Bot", Boolean(env.TELEGRAM_BOT_TOKEN) ? "🟢 Подключён" : "🔴 Нет токена"],
        ["Webhook Secret", Boolean(env.TELEGRAM_WEBHOOK_SECRET) ? "🟢 Защищён" : "🔴 Не задан"],
        ["Gemini API", Boolean(env.GEMINI_API_KEY) ? `🟢 Настроен (<code>${esc(settings.activeModel)}</code>)` : "⚪ Не настроен"],
        ["CXRNER DB", cxOk ? "🟢 Supabase подключён" : "⚪ Не настроена"],
        ["Personal DB", d1Bound ? "🟢 Cloudflare D1 (<code>PERSONAL_DB</code>)" : pwOk ? "🟢 Ключи загружены" : "⚪ Не настроена"],
        ["Cloudflare Edge", `🟢 Active · Запущен ${esc(formatTimestamp(sys.startedAt))}`]
      ])
    ]),
    renderCard([
      renderKeyValues([
        ["Последний успешный запрос AI", esc(formatTimestamp(sys.metrics.lastSuccessAt))],
        ["Последняя задержка AI", esc(formatLatency(sys.metrics.lastAiLatencyMs))],
        ["Количество AI-запросов", String(sys.metrics.aiRequests)],
        ["Количество ошибок AI", String(sys.metrics.aiErrors)],
        ["Чтений / Записей БД", `${sys.metrics.dbReads} / ${sys.metrics.dbWrites}`],
        ["Опубликовано постов", String(sys.metrics.publishedPosts)]
      ])
    ])
  ].join("\n");

  return {
    text,
    replyMarkup: inlineKeyboard([
      [btn("🔄 Обновить сводку", "own:sys"), btn("🩺 Полная диагностика", "own:diag")],
      navRow("own:home")
    ])
  };
}

export async function buildAiManagementView(userId, env = {}, extraBanner = "") {
  assertOwner(userId, env);
  const sys = getSystemState();
  const settings = getSettings(env);
  const orConfigured = Boolean(env.OPENROUTER_API_KEY);

  const lines = [
    renderHeader("AI Management", "Управление Gemini / OpenRouter и инструкциями"),
    ...(extraBanner ? [extraBanner, ""] : []),
    renderCard([
      renderKeyValues([
        ["Активный провайдер", settings.aiProvider === "openrouter" ? "🟣 OpenRouter" : "🟢 Google Gemini (Primary)"],
        ["Основная модель Gemini", `<code>${esc(settings.activeModel)}</code>`],
        ["Резервная модель", `<code>${esc(settings.fallbackModel)}</code>`],
        ["OpenRouter резерв", orConfigured ? `🟢 <code>${esc(settings.openRouterModel)}</code>` : "⚪ Ключ не задан"],
        ["Температура", String(settings.temperature)],
        ["Память диалога", settings.enableHistory ? "🟢 Вкл (до 12 реплик)" : "⚪ Выкл"],
        ["Последняя задержка", esc(formatLatency(sys.metrics.lastAiLatencyMs))]
      ])
    ])
  ];

  return {
    text: lines.join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("🎛 Выбор модели", "own:ai:models"), btn("⚡ Тест задержки", "own:ai:ping")],
      [btn("🔀 Провайдер: Gemini / OpenRouter", "own:ai:prov")],
      [btn("📜 Системная инструкция", "own:ai:sysprompt"), btn("✏️ Контекст", "own:ai:ctx")],
      [btn("⚠️ История ошибок", "own:ai:errors"), btn("⚙️ Настройки", "set:home")],
      navRow("own:home")
    ])
  };
}

export async function buildModelPickerView(userId, env = {}) {
  assertOwner(userId, env);
  const settings = getSettings(env);
  const discovery = await listAvailableGeminiModels(env);
  const models = discovery.models;

  const modelRows = [];
  for (let i = 0; i < models.length; i += 2) {
    const pair = models.slice(i, i + 2).map((m) => {
      const active = m === settings.activeModel ? "✅ " : "";
      const safeName = m.slice(0, 42);
      return btn(`${active}${safeName}`, `own:ai:setm:${safeName}`);
    });
    modelRows.push(pair);
  }
  modelRows.push(navRow("own:ai"));

  const text = [
    renderHeader("Выбор модели Gemini", discovery.live ? "Доступные модели API-ключа" : "Рекомендуемые бесплатные модели"),
    `Текущая модель: <code>${esc(settings.activeModel)}</code>`,
    `Резервная модель: <code>${esc(settings.fallbackModel)}</code>`,
    discovery.error ? `\n<i>Примечание проверки списка: ${esc(discovery.error)}</i>` : "",
    "\nВыбери активную модель для AI Assistant и студий:"
  ].join("\n");

  return { text, replyMarkup: inlineKeyboard(modelRows) };
}

export async function buildDatabaseManagementView(userId, env = {}, liveReport = null) {
  assertOwner(userId, env);
  const sys = getSystemState();
  const gateway = createDataGateway(env, { userId });
  const cxConfigured = gateway.cxrner.isConfigured();
  const d1Bound = gateway.personal.isD1Bound();
  const pwConfigured = gateway.personal.isConfigured();
  const hasCollision = !d1Bound && gateway.personal.hasCollision();
  const cxWrites = gateway.cxrner.client.writesApproved;

  const lines = [
    renderHeader("Database Management", "Физически изолированные базы: Supabase (Лейбл) + Cloudflare D1 (Личная)"),
    renderCard([
      renderKeyValues([
        ["CXRNER DB (Supabase)", cxConfigured ? `🟢 Подключена (${cxWrites ? "R/W" : "Read-Only"})` : "⚪ Не настроена"],
        [
          "Personal DB",
          d1Bound
            ? "🟢 Cloudflare D1 (<code>cxrner_personal</code> · R/W)"
            : hasCollision
              ? "🔴 Ошибка изоляции (URL совпадает с CXRNER DB!)"
              : pwConfigured
                ? "🟢 Legacy Supabase"
                : "⚪ Не привязана"
        ],
        ["Физическая изоляция", hasCollision ? "🔴 Нарушена" : "🟢 100% разделены (D1 ≠ Supabase)"],
        ["Защита CXRNER DB", cxWrites ? "🟡 Запись открыта" : "🔒 Заблокирована (Supabase не изменяется)"],
        ["Последняя синхронизация", esc(formatTimestamp(sys.metrics.lastDbSyncAt))],
        ["Операций чтения / записи", `${sys.metrics.dbReads} / ${sys.metrics.dbWrites}`]
      ])
    ])
  ];

  if (liveReport) {
    lines.push(liveReport);
  }

  return {
    text: lines.join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("🔍 Инспекция таблиц", "own:db:read"), btn("🧪 Тест D1 R/W", "own:cfm:dbwrite")],
      [btn("🎧 Артисты и релизы", "cx:home"), btn("👤 Personal Workspace", "pw:home")],
      navRow("own:home")
    ])
  };
}

export async function buildBotManagementView(userId, env = {}, extraCard = "") {
  assertOwner(userId, env);
  const sys = getSystemState();
  const settings = getSettings(env);
  const usersArr = Array.from(sys.users.values());
  let d1TotalUsers = null;
  if (env.NODERA_DB && typeof env.NODERA_DB.prepare === "function") {
    try {
      const platform = new NoderaPlatformRepository(env.NODERA_DB, env);
      const st = await platform.getPlatformStats();
      d1TotalUsers = st.totalUsers;
    } catch {
      // Non-fatal
    }
  }

  const recentLines =
    sys.recentEvents.length > 0
      ? sys.recentEvents
          .slice(0, 6)
          .map((e) => `• <code>${esc(e.at.slice(11, 19))}</code> [${esc(e.type)}] ${esc(e.summary)}`)
      : ["• Событий пока нет"];

  const lines = [
    renderHeader("Bot Management", "Пользователи, события, Webhook и безопасность"),
    ...(extraCard ? [extraCard] : []),
    renderCard([
      renderKeyValues([
        ["Всего пользователей в боте", d1TotalUsers !== null ? `${d1TotalUsers} (D1)` : String(usersArr.length)],
        ["Активных сессий в памяти", String(sys.sessions.size)],
        ["Гостевой режим", settings.guestMode === "info" ? "🟢 Визитка лейбла" : "🔒 Строгий закрытый"],
        ["Всего обработано апдейтов", String(sys.metrics.totalUpdates)]
      ])
    ]),
    "<b>Последние системные события:</b>",
    renderCard(recentLines)
  ];

  return {
    text: lines.join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("📡 Проверить Webhook", "own:bot:whinfo"), btn("🔄 Перепривязать Webhook", "own:cfm:whsync")],
      [btn("👥 Пользователи", "own:bot:users"), btn("🛡 Гостевой режим", "own:bot:guest")],
      [btn("🩺 Диагностика", "own:diag"), btn("🧹 Сброс кэша/логов", "own:cfm:reset")],
      navRow("own:home")
    ])
  };
}

function buildConfirmationModal(actionKey, title, warningText, backTarget) {
  return {
    text: [
      renderHeader("Подтверждение действия", title),
      `⚠️ <b>Внимание:</b> ${warningText}`,
      "",
      "Подтверди выполнение операции:"
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [btn("✅ Подтверждаю выполнение", `own:do:${actionKey}`)],
      [btn("❌ Отмена", backTarget)]
    ])
  };
}

export async function handleOwnerCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (!isOwner(userId, env)) {
    await answerCallbackQuery(env, queryId, "⛔ Доступ только для владельца.", true);
    return;
  }

  if (data === "own:ch" || data.startsWith("own:ch:")) {
    return handleOwnerChannelCallback({ queryId, userId, chatId, messageId, data, env });
  }

  if (data === "own:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "own:home");
    const view = await buildOwnerHomeView(userId, env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:sys") {
    navigateTo(userId, "own:sys");
    const view = await buildSystemOverviewView(userId, env);
    await answerCallbackQuery(env, queryId, "Сводка обновлена");
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:ai") {
    clearActiveFlow(userId);
    navigateTo(userId, "own:ai");
    const view = await buildAiManagementView(userId, env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:ai:prov") {
    const current = getSettings(env).aiProvider;
    if (current === "gemini" && !env.OPENROUTER_API_KEY) {
      await answerCallbackQuery(
        env,
        queryId,
        "Добавь OPENROUTER_API_KEY в Cloudflare Secrets для включения OpenRouter",
        true
      );
      return;
    }
    const next = current === "gemini" ? "openrouter" : "gemini";
    updateSettings({ aiProvider: next });
    await syncOwnerSettingsToD1(userId, env, { aiProvider: next });
    recordEvent("owner_ai_provider", `Switched provider to ${next}`, userId);
    await answerCallbackQuery(env, queryId, `Провайдер: ${next}`);
    const view = await buildAiManagementView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:ai:models") {
    await answerCallbackQuery(env, queryId, "Запрашиваю список моделей…");
    const view = await buildModelPickerView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("own:ai:setm:")) {
    const chosen = data.slice("own:ai:setm:".length).trim();
    if (chosen) {
      updateSettings({ activeModel: chosen });
      await syncOwnerSettingsToD1(userId, env, { activeModel: chosen });
      recordEvent("owner_ai_model", `Модель -> ${chosen}`, userId);
    }
    await answerCallbackQuery(env, queryId, `Модель: ${chosen}`);
    const view = await buildAiManagementView(
      userId,
      env,
      `✅ Активная модель переключена на <code>${esc(chosen)}</code>.`
    );
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:ai:ping") {
    await answerCallbackQuery(env, queryId, "Тестирую Gemini API…");
    const res = await testGeminiPing(env);
    const banner = res.ok
      ? renderCard([
          `🟢 <b>Gemini ответил успешно!</b>`,
          `▫️ Модель: <code>${esc(res.model)}</code>`,
          `▫️ Задержка: <b>${esc(formatLatency(res.latencyMs))}</b>`,
          `▫️ Ответ: <code>${esc(truncate(res.reply, 60))}</code>`
        ])
      : renderCard([
          `🔴 <b>Ошибка проверки Gemini</b>`,
          `▫️ Модель: <code>${esc(res.model)}</code>`,
          `▫️ Задержка: ${esc(formatLatency(res.latencyMs))}`,
          `▫️ Причина: ${esc(truncate(res.error, 140))}`
        ]);
    const view = await buildAiManagementView(userId, env, banner);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:ai:sysprompt") {
    const sysPrompt = getEffectiveSystemInstruction(env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Системная инструкция AI", "Текущие правила модели CXRNER CENTRAL"),
        renderCard([esc(truncate(sysPrompt, 2800))])
      ].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("✏️ Изменить доп. контекст", "own:ai:ctx")],
          navRow("own:ai")
        ])
      }
    );
    return;
  }

  if (data === "own:ai:ctx") {
    setActiveFlow(userId, { type: "owner_ai_context" });
    await answerCallbackQuery(env, queryId, "Введи контекст");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Настройка контекста AI", "Дополнительные указания для ассистента"),
        "Отправь следующим сообщением актуальный фокус лейбла (например: приоритетные релизы недели, тон ответов, текущие задачи).",
        "",
        "Отправь <code>-</code>, чтобы очистить дополнительный контекст."
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("own:ai")]) }
    );
    return;
  }

  if (data === "own:ai:errors") {
    const errs = getSystemState().recentErrors;
    const errLines =
      errs.length > 0
        ? errs
            .slice(0, 8)
            .map(
              (e) =>
                `• <code>${esc(e.at.slice(11, 19))}</code> [${esc(e.source)}] ${e.model ? `(${esc(e.model)}) ` : ""}${esc(e.message)}`
            )
        : ["🟢 Ошибок за текущую сессию не зафиксировано."];

    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader("История ошибок", "Последние сбои API (без секретов)"), renderCard(errLines)].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("own:ai")]) }
    );
    return;
  }

  // Database Management
  if (data === "own:db") {
    navigateTo(userId, "own:db");
    const view = await buildDatabaseManagementView(userId, env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:db:read") {
    await answerCallbackQuery(env, queryId, "Проверяю базы данных…");
    const [cxPing, pwPing] = await Promise.all([
      pingDatabase(env, "cxrner", [
        "cxrner_forms",
        "cxrner_public_releases",
        "cxrner_releases",
        "releases_config",
        "artists_config",
        "cxrner_artist_profiles",
        "cxrner_telegram_profiles",
        "cxrner_profiles",
        "smart_links",
        "cxrner_links"
      ]),
      pingDatabase(env, "personal", ["personal_items", "central_audit_log"])
    ]);

    const formatDbBlock = (title, res) => {
      if (!res.configured) return `⚪ <b>${title}:</b> не привязана`;
      if (!res.reachable) return `🔴 <b>${title}:</b> недоступна (${esc(res.error)})`;
      const tblLines = (res.tableStats || []).map((t) =>
        t.ok ? `  ▫️ <code>${esc(t.table)}</code>: <b>${t.count}</b> зап.` : `  ▫️ <code>${esc(t.table)}</code>: ${esc(t.error || "нет таблицы")}`
      );
      return [
        `🟢 <b>${title}:</b> чтение OK (${esc(formatLatency(res.latencyMs))})`,
        ...tblLines
      ].join("\n");
    };

    const report = renderCard([
      formatDbBlock("CXRNER DB (Supabase)", cxPing),
      "",
      formatDbBlock(
        isD1Bound(env) ? "Personal DB (Cloudflare D1 · cxrner_personal)" : "Personal DB",
        pwPing
      )
    ]);

    const view = await buildDatabaseManagementView(userId, env, report);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Bot Management
  if (data === "own:bot") {
    navigateTo(userId, "own:bot");
    const view = await buildBotManagementView(userId, env);
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:bot:guest") {
    const current = getSettings(env).guestMode;
    const next = current === "info" ? "strict" : "info";
    updateSettings({ guestMode: next });
    await syncOwnerSettingsToD1(userId, env, { guestMode: next });
    await answerCallbackQuery(env, queryId, `Гостевой режим: ${next}`);
    const view = await buildBotManagementView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:bot:users" || data.startsWith("own:bot:users:")) {
    const page = data.startsWith("own:bot:users:") ? Math.max(0, Number(data.slice("own:bot:users:".length)) || 0) : 0;
    const perPage = 15;

    if (env.NODERA_DB && typeof env.NODERA_DB.prepare === "function") {
      const platform = new NoderaPlatformRepository(env.NODERA_DB, env);
      const [stats, list] = await Promise.all([
        platform.getPlatformStats(),
        platform.listAllUsers(perPage, page * perPage)
      ]);
      const totalPages = Math.max(1, Math.ceil(stats.totalUsers / perPage));
      const safePage = Math.min(page, totalPages - 1);

      const uLines =
        list.length > 0
          ? list.map((u, idx) => {
              const num = safePage * perPage + idx + 1;
              const who = u.username ? `@${esc(u.username)}` : esc(u.first_name || "Без имени");
              const date = u.created_at ? String(u.created_at).slice(0, 10) : "—";
              const badge =
                u.sub_status === "ACTIVE"
                  ? "💎 PRO"
                  : u.sub_status === "TRIAL"
                    ? "🎁 Пилот"
                    : u.sub_status === "EXPIRED"
                      ? "⏸ Истекла"
                      : "⚪ Без сабки";
              return `<b>${num}.</b> ${who} (<code>${esc(u.telegram_id)}</code>) · ${badge} · <i>${esc(date)}</i>`;
            })
          : ["• Пользователей пока нет"];

      const pagRow = [];
      if (safePage > 0) pagRow.push(btn("⬅️ Пред.", `own:bot:users:${safePage - 1}`));
      if (safePage + 1 < totalPages) pagRow.push(btn("След. ➡️", `own:bot:users:${safePage + 1}`));

      await answerCallbackQuery(env, queryId);
      await editMessageText(
        env,
        chatId,
        messageId,
        renderScreen({
          title: "Все пользователи бота",
          subtitle: `База NODERA D1 · Страница ${safePage + 1}/${totalPages}`,
          sections: [
            renderCard([
              renderKeyValues([
                ["Всего в боте", `<b>${stats.totalUsers}</b>`],
                ["С активным PRO", String(stats.activeSubscriptions)],
                ["На 3-дневном пилоте", String(stats.trialAccounts)],
                ["Без подписки / истекла", String(stats.usersWithoutActiveSub)],
                ["Новые за 24 ч / 7 дн.", `+${stats.newUsers24h} / +${stats.newUsers7d}`]
              ])
            ]),
            `<b>Список пользователей (${list.length} из ${stats.totalUsers}):</b>`,
            renderCard(uLines)
          ]
        }),
        {
          replyMarkup: inlineKeyboard([
            ...(pagRow.length > 0 ? [pagRow] : []),
            [btn("🔄 Обновить", `own:bot:users:${safePage}`, { style: "primary" }), btn("💎 Подписки", "own:nodera")],
            navRow("own:home")
          ])
        }
      );
      return;
    }

    const users = Array.from(getSystemState().users.values()).slice(0, 15);
    const uLines =
      users.length > 0
        ? users.map(
            (u) =>
              `• <code>${esc(u.id)}</code> ${u.username ? `@${esc(u.username)}` : esc(u.firstName)} — ${u.interactions} действ.`
          )
        : ["• Пока нет записей"];

    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader("Статистика пользователей", "Активность в текущей сессии Worker"), renderCard(uLines)].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("own:bot")]) }
    );
    return;
  }

  if (data === "own:bot:whinfo") {
    await answerCallbackQuery(env, queryId, "Запрашиваю getWebhookInfo…");
    try {
      const info = await getWebhookInfo(env);
      const allowed = Array.isArray(info.allowed_updates) && info.allowed_updates.length
        ? info.allowed_updates.join(", ")
        : "по умолчанию (все основные)";
      const card = renderCard([
        `🟢 <b>Webhook статус получен</b>`,
        `▫️ URL: <code>${esc(info.url || "не установлен")}</code>`,
        `▫️ Очередь апдейтов: <b>${info.pending_update_count ?? 0}</b>`,
        `▫️ Типы апдейтов: <code>${esc(allowed)}</code>`,
        ...(info.last_error_message
          ? [`▫️ Последняя ошибка Telegram: ${esc(truncate(info.last_error_message, 120))}`]
          : ["▫️ Ошибок доставки Telegram: нет"])
      ]);
      const view = await buildBotManagementView(userId, env, card);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    } catch (err) {
      const view = await buildBotManagementView(
        userId,
        env,
        renderCard([`🔴 Не удалось получить статус Webhook: ${esc(truncate(err?.message, 120))}`])
      );
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    }
    return;
  }

  // Full Live Diagnostics
  if (data === "own:nodera" || data.startsWith("own:nodera:")) {
    if (!isNoderaDbBound(env)) {
      await answerCallbackQuery(env, queryId);
      await editMessageText(
        env,
        chatId,
        messageId,
        renderScreen({
          title: "NODERA · Подписки и клиенты",
          subtitle: "Платёжный контур владельца (@kazumaiq)",
          sections: [
            renderCard([
              "⚪ <b>База NODERA_DB ещё не привязана.</b>",
              "1. Создай D1 <code>nodera_platform</code> в Cloudflare Dashboard.",
              "2. Примени миграции из <code>migrations_nodera/</code>.",
              "3. Привяжи binding <code>NODERA_DB</code> к Worker <code>central</code>."
            ])
          ]
        }),
        { replyMarkup: inlineKeyboard([navRow("own:home")]) }
      );
      return;
    }

    const platform = new NoderaPlatformRepository(env.NODERA_DB, env);
    let banner = "";

    if (data.startsWith("own:nodera:ok:")) {
      const paymentId = data.slice("own:nodera:ok:".length);
      try {
        const res = await approveManualPaymentByOwner(platform, {
          actorTelegramId: userId,
          paymentId,
          env
        });
        const expDate = res.subscription?.expires_at ? String(res.subscription.expires_at).slice(0, 10) : "—";
        const targetUser = await env.NODERA_DB
          .prepare("SELECT telegram_id, username, first_name FROM users WHERE id = ?")
          .bind(res.payment.user_id)
          .first();

        if (targetUser?.telegram_id) {
          await sendMessage(
            env,
            targetUser.telegram_id,
            renderScreen({
              title: "Подписка NODERA PRO активирована",
              subtitle: `Доступ открыт на 90 дней (до ${expDate})`,
              sections: [
                renderCard([
                  "💎 <b>Оплата подтверждена!</b>",
                  `📅 <b>Действует до:</b> ${esc(expDate)}`,
                  "🚀 Все модули NODERA (AI-ассистент, Контент, Редактор, Каналы, Аналитика, Пространство) уже открыты."
                ])
              ],
              action: "Нажмите кнопку ниже, чтобы открыть главное меню:"
            }),
            {
              replyMarkup: inlineKeyboard([
                [btn("🏠 Открыть главное меню", "nav:home", { style: "success" })],
                [btn("💎 Статус подписки", "ws:billing")]
              ])
            }
          ).catch(() => {});
        }

        const label = targetUser?.username ? `@${targetUser.username}` : targetUser?.telegram_id || res.payment.workspace_id;
        banner = `✅ PRO (до ${expDate}) выдан ${label} — уведомление отправлено клиенту`;
        await answerCallbackQuery(env, queryId, "✅ Подписка PRO выдана");
      } catch (err) {
        banner = `⚠️ Ошибка выдачи: ${err?.message || "неизвестная ошибка"}`;
        await answerCallbackQuery(env, queryId, "⚠️ Не удалось выдать", true);
      }
    } else if (data.startsWith("own:nodera:rej:")) {
      const paymentId = data.slice("own:nodera:rej:".length);
      const payRow = await env.NODERA_DB.prepare("SELECT user_id FROM payments WHERE id = ?").bind(paymentId).first();
      await env.NODERA_DB.prepare("UPDATE payments SET status = 'rejected' WHERE id = ? AND status = 'pending'")
        .bind(paymentId)
        .run();
      await platform.writeAuditLog({
        actorUserId: String(userId),
        actorRole: "platform_super_admin",
        action: "billing.manual_payment_rejected",
        targetType: "payment",
        targetId: paymentId
      });
      if (payRow?.user_id) {
        const targetUser = await env.NODERA_DB.prepare("SELECT telegram_id FROM users WHERE id = ?").bind(payRow.user_id).first();
        if (targetUser?.telegram_id) {
          await sendMessage(
            env,
            targetUser.telegram_id,
            `❌ Заявка <code>${esc(paymentId)}</code> на NODERA PRO отклонена. Если есть вопросы — напишите <b>@kazumaiq</b>.`,
            { replyMarkup: inlineKeyboard([[btn("🏠 Главное меню", "nav:home")]]) }
          ).catch(() => {});
        }
      }
      banner = `❌ Заявка ${paymentId} отклонена`;
      await answerCallbackQuery(env, queryId, "Заявка отклонена");
    } else {
      await answerCallbackQuery(env, queryId);
    }

    const [stats, pending, clients] = await Promise.all([
      platform.getPlatformStats(),
      listPendingPayments(env.NODERA_DB, 5),
      platform.listClientSubscriptions(12)
    ]);

    const rows = [];
    for (const p of pending) {
      rows.push([
        btn(`✅ PRO: ${p.username ? "@" + p.username : p.telegram_id}`.slice(0, 28), `own:nodera:ok:${p.id}`, { style: "success" }),
        btn("❌ Отклонить", `own:nodera:rej:${p.id}`, { style: "danger" })
      ]);
    }
    rows.push([btn("👥 Все пользователи", "own:bot:users", { style: "primary" }), btn("🔄 Обновить", "own:nodera")]);
    rows.push(navRow("own:home"));

    const clientLines = clients.map((c) => {
      const who = c.username ? `@${esc(c.username)}` : esc(c.first_name || c.telegram_id);
      const exp = c.expires_at ? String(c.expires_at).slice(0, 10) : "—";
      const badge =
        c.sub_status === "ACTIVE"
          ? `💎 PRO до ${exp}`
          : c.sub_status === "TRIAL"
            ? `🎁 Пилот до ${exp}`
            : c.sub_status === "EXPIRED"
              ? `⏸ Истекла (${exp})`
              : "⚪ Нет подписки";
      return `▫️ <b>${who}</b> · ${esc(c.workspace_name)} — ${badge}`;
    });

    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Подписки и клиенты",
        subtitle: "Тариф: 999 ₽ / 90 дн. · Оплата через @kazumaiq",
        sections: [
          ...(banner ? [`<b>${esc(banner)}</b>`] : []),
          renderCard([
            renderKeyValues([
              ["Всего пользователей в боте", `<b>${stats.totalUsers}</b> (воркспейсов: ${stats.totalWorkspaces})`],
              ["Активные PRO", String(stats.activeSubscriptions)],
              ["На 3-дневном пилоте", String(stats.trialAccounts)],
              ["Без подписки / истекла", String(stats.usersWithoutActiveSub)],
              ["Ожидают подтверждения", String(stats.pendingPayments)],
              ["Выручка (подтверждённая)", `${stats.revenueRub} ₽`]
            ])
          ]),
          ...(clientLines.length > 0 ? [`<b>Клиенты (${clientLines.length}):</b>\n${clientLines.join("\n")}`] : []),
          pending.length > 0
            ? `<b>Заявки на оплату (${pending.length}):</b>\n` +
              pending
                .map((p) => `▫️ <code>${esc(p.id)}</code> · ${esc(p.workspace_name)} (${p.username ? "@" + esc(p.username) : esc(p.telegram_id)}) — ${Math.round(p.amount_minor / 100)} ₽`)
                .join("\n")
            : "<i>Ожидающих заявок на оплату сейчас нет.</i>"
        ]
      }),
      { replyMarkup: inlineKeyboard(rows) }
    );
    return;
  }

  if (data === "own:usage") {
    const sys = getSystemState();
    const users = Array.from(sys.users.values());
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Статистика использования",
        subtitle: "Активность системы с момента запуска",
        sections: [
          renderCard([
            renderKeyValues([
              ["Всего событий", String(sys.metrics.totalUpdates)],
              ["Запросов к AI", `${sys.metrics.aiRequests} (ошибок: ${sys.metrics.aiErrors})`],
              ["Чтений / записей БД", `${sys.metrics.dbReads} / ${sys.metrics.dbWrites}`],
              ["Опубликовано постов", String(sys.metrics.publishedPosts)],
              ["Пользователей в сессии", String(users.length)],
              ["Последняя задержка AI", formatLatency(sys.metrics.lastAiLatencyMs)]
            ])
          ])
        ]
      }),
      { replyMarkup: inlineKeyboard([navRow("own:home")]) }
    );
    return;
  }

  if (data === "own:diag") {
    await answerCallbackQuery(env, queryId, "Запускаю полную диагностику…");
    const [aiPing, cxPing, pwPing, wh] = await Promise.all([
      testGeminiPing(env),
      pingDatabase(env, "cxrner", ["cxrner_forms"]),
      pingDatabase(env, "personal", ["personal_items"]),
      getWebhookInfo(env).catch((e) => ({ error: e?.message || "ошибка" }))
    ]);

    const diagText = [
      renderHeader("Полная диагностика", "Реальная проверка отклика всех интеграций"),
      renderCard([
        `🟢 <b>Telegram API:</b> OK ${wh?.url ? `(очередь: ${wh.pending_update_count ?? 0})` : ""}`,
        aiPing.ok
          ? `🟢 <b>Gemini (${esc(aiPing.model)}):</b> OK за ${esc(formatLatency(aiPing.latencyMs))}`
          : `🔴 <b>Gemini:</b> ${esc(truncate(aiPing.error, 90))}`,
        cxPing.reachable
          ? `🟢 <b>CXRNER DB (Supabase):</b> OK за ${esc(formatLatency(cxPing.latencyMs))}`
          : `${cxPing.configured ? "🔴" : "⚪"} <b>CXRNER DB:</b> ${esc(cxPing.error)}`,
        pwPing.reachable
          ? `🟢 <b>Personal DB (${isD1Bound(env) ? "D1" : "Supabase"}):</b> OK за ${esc(formatLatency(pwPing.latencyMs))}`
          : `${pwPing.configured ? "🔴" : "⚪"} <b>Personal DB:</b> ${esc(pwPing.error)}`
      ])
    ].join("\n");

    await editMessageText(env, chatId, messageId, diagText, {
      replyMarkup: inlineKeyboard([[btn("🔄 Повторить тест", "own:diag")], navRow("own:home")])
    });
    return;
  }

  // Confirmation modals for sensitive actions
  if (data === "own:cfm:whsync") {
    const modal = buildConfirmationModal(
      "whsync",
      "Обновление Telegram Webhook",
      "Webhook будет перепривязан с поддержкой message, callback_query и edited_message без удаления очереди.",
      "own:bot"
    );
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, modal.text, { replyMarkup: modal.replyMarkup });
    return;
  }

  if (data === "own:cfm:dbwrite") {
    const modal = buildConfirmationModal(
      "dbwrite",
      "Проверка записи и чтения Personal DB (D1)",
      "Будет выполнена реальная запись и чтение диагностического маркера в Cloudflare D1 (cxrner_personal). База Supabase CXRNER DB затронута НЕ будет.",
      "own:db"
    );
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, modal.text, { replyMarkup: modal.replyMarkup });
    return;
  }

  if (data === "own:cfm:reset") {
    const modal = buildConfirmationModal(
      "reset",
      "Очистка оперативных логов и истории ошибок",
      "Журнал ошибок, системных событий и дополнительная инструкция AI в памяти Worker будут сброшены.",
      "own:bot"
    );
    await answerCallbackQuery(env, queryId);
    await editMessageText(env, chatId, messageId, modal.text, { replyMarkup: modal.replyMarkup });
    return;
  }

  // Confirmed executions
  if (data === "own:do:whsync") {
    try {
      const info = await getWebhookInfo(env);
      const targetUrl =
        info?.url || "https://central.kazumaiq-music.workers.dev/telegram/webhook";
      await registerWebhook(env, targetUrl);
      recordEvent("owner_webhook_sync", "Webhook re-registered with callback_query", userId);
      await answerCallbackQuery(env, queryId, "✅ Webhook обновлён");
      const view = await buildBotManagementView(
        userId,
        env,
        renderCard([`🟢 <b>Webhook успешно обновлён!</b>\nURL: <code>${esc(targetUrl)}</code>`])
      );
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    } catch (err) {
      await answerCallbackQuery(env, queryId, "Ошибка обновления", true);
      const view = await buildBotManagementView(
        userId,
        env,
        renderCard([`🔴 Ошибка обновления Webhook: ${esc(truncate(err?.message, 120))}`])
      );
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    }
    return;
  }

  if (data === "own:do:dbwrite") {
    const results = [
      "🔒 <b>CXRNER DB (Supabase):</b> остаётся в защищённом Read-Only режиме (без изменений)"
    ];

    if (isD1Bound(env)) {
      try {
        const d1 = createPersonalD1Service(env, userId);
        const marker = `rw_probe_${Date.now()}`;
        await d1.setSetting("last_rw_probe", marker);
        const readBack = await d1.getSetting("last_rw_probe");
        await d1.logActivity("diagnostics", "d1_rw_probe", marker, "Проверка записи и чтения D1");
        if (readBack === marker) {
          results.push(
            "🟢 <b>Personal DB (Cloudflare D1 · cxrner_personal):</b> реальная запись + чтение прошли успешно"
          );
        } else {
          results.push("🔴 <b>Personal DB (D1):</b> расхождение при контрольном чтении");
        }
      } catch (err) {
        results.push(`🔴 <b>Personal DB (D1):</b> ${esc(truncate(err?.message, 120))}`);
      }
    } else if (await checkProjectConfigured(env, "personal")) {
      try {
        await insertRow(env, "personal", "central_audit_log", {
          actor_id: String(userId),
          event_type: "central_write_check",
          payload: { ok: true }
        });
        results.push("🟢 <b>Personal DB:</b> запись в <code>central_audit_log</code> успешна");
      } catch (err) {
        results.push(`🟡 <b>Personal DB:</b> ${esc(truncate(err?.message, 100))}`);
      }
    } else {
      results.push("⚪ <b>Personal DB:</b> привязка PERSONAL_DB не обнаружена");
    }

    recordEvent("owner_db_write_test", "Checked Personal DB write/read access", userId);
    await answerCallbackQuery(env, queryId, "Проверка завершена");
    const view = await buildDatabaseManagementView(userId, env, renderCard(results));
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "own:do:reset") {
    const sys = getSystemState();
    sys.recentErrors = [];
    sys.recentEvents = [];
    updateSettings({ customContextNote: "" });
    await syncOwnerSettingsToD1(userId, env, { customContextNote: "" });
    recordEvent("owner_reset", "Cleared logs & custom AI context", userId);
    await answerCallbackQuery(env, queryId, "✅ Очищено");
    const view = await buildBotManagementView(
      userId,
      env,
      renderCard(["🟢 <b>Журналы ошибок и пользовательский контекст очищены.</b>"])
    );
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
  }
}

handleOwnerCallback.renderScreen = async (screenName, userId, env) => {
  if (screenName === "own:sys") return buildSystemOverviewView(userId, env);
  if (screenName === "own:ai") return buildAiManagementView(userId, env);
  if (screenName === "own:db") return buildDatabaseManagementView(userId, env);
  if (screenName === "own:bot") return buildBotManagementView(userId, env);
  if (screenName === "own:ch") return buildOwnerChannelsHomeView(userId, env);
  if (screenName.startsWith("own:ch:v:")) {
    return buildOwnerChannelDetailView(userId, env, screenName.slice("own:ch:v:".length));
  }
  return buildOwnerHomeView(userId, env);
};

export async function handleOwnerContextFlow({ userId, chatId, text, env, sendMessageFn }) {
  if (!isOwner(userId, env)) return;
  const trimmed = text.trim();
  if (trimmed === "-") {
    updateSettings({ customContextNote: "" });
    await syncOwnerSettingsToD1(userId, env, { customContextNote: "" });
    clearActiveFlow(userId);
    await sendMessageFn(env, chatId, "⚪ Дополнительный контекст AI очищен.", {
      replyMarkup: inlineKeyboard([navRow("own:ai")])
    });
    return;
  }

  const cleanCtx = truncate(trimmed, 1200);
  updateSettings({ customContextNote: cleanCtx });
  await syncOwnerSettingsToD1(userId, env, { customContextNote: cleanCtx });
  clearActiveFlow(userId);
  recordEvent("owner_ai_ctx_set", `Updated custom context (${trimmed.length} chars)`, userId);
  await sendMessageFn(
    env,
    chatId,
    "✅ <b>Дополнительный контекст AI сохранён.</b>\nОн будет автоматически учитываться во всех диалогах и генерациях.",
    { replyMarkup: inlineKeyboard([navRow("own:ai")]) }
  );
}
