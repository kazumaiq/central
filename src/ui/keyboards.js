import { PREMIUM_EMOJI, VALID_BUTTON_STYLES } from "./premium-emoji.js";

const utf8Encoder = new TextEncoder();

export function btn(text, callbackData, options = {}) {
  const data = String(callbackData);
  if (utf8Encoder.encode(data).length > 64) {
    throw new Error(`Callback data exceeds 64 bytes: ${data}`);
  }
  const button = { text, callback_data: data };
  if (options?.style && VALID_BUTTON_STYLES.has(options.style)) {
    button.style = options.style;
  }
  if (options?.icon && /^\d{10,25}$/.test(String(options.icon))) {
    button.icon_custom_emoji_id = String(options.icon);
  }
  return button;
}

export function urlBtn(text, url, options = {}) {
  const button = { text, url };
  if (options?.style && VALID_BUTTON_STYLES.has(options.style)) {
    button.style = options.style;
  }
  if (options?.icon && /^\d{10,25}$/.test(String(options.icon))) {
    button.icon_custom_emoji_id = String(options.icon);
  }
  return button;
}

export function inlineKeyboard(rows = []) {
  return {
    inline_keyboard: rows.filter((row) => Array.isArray(row) && row.length > 0)
  };
}

export function navRow(backTarget = "nav:back", includeHome = true) {
  const row = [];
  if (backTarget) row.push(btn("⬅️ Назад", backTarget));
  if (includeHome) row.push(btn("🏠 Главное меню", "nav:home"));
  return row;
}

export function mainMenuKeyboard({ isOwnerUser = false, isAdminUser = false } = {}) {
  if (!isAdminUser && !isOwnerUser) {
    return inlineKeyboard([
      [btn("🔍 Бесплатный аудит моего канала", "onb:audit", { style: "success", icon: PREMIUM_EMOJI.fire.id })],
      [
        btn("🚀 Начать 3-дневный пилот", "onb:trial", { style: "primary", icon: PREMIUM_EMOJI.brand.id }),
        btn("💎 NODERA PRO", "onb:pro")
      ],
      [btn("🤖 AI Assistant", "ai:home"), btn("✍️ Создать пост", "cs:home")],
      [btn("📖 Как это работает", "onb:how"), btn("ℹ️ О NODERA", "onb:about")]
    ]);
  }

  const projectsTarget = isOwnerUser ? "pw:home" : "prj:home";
  const rows = [
    [btn("🎵 Релизы", "cx:home", { style: "primary" }), btn("📊 Аналитика", "an:home")],
    [
      btn("✍️ Контент", "cs:home", { style: "primary", icon: PREMIUM_EMOJI.fire.id }),
      btn("🎨 Дизайн", "ds:home")
    ],
    [
      btn("🗂️ Мои проекты", projectsTarget),
      btn("🤖 AI Assistant", "ai:home", { style: "primary", icon: PREMIUM_EMOJI.brand.id })
    ],
    [btn("⚙️ Настройки", "set:home"), btn("❓ Как пользоваться", "nav:help")]
  ];

  if (isOwnerUser) {
    rows.push([btn("👑 Администрирование", "own:home", { style: "primary" })]);
  }

  return inlineKeyboard(rows);
}

export function growthHubKeyboard() {
  return inlineKeyboard([
    [btn("🔍 Аудит канала", "gr:aud", { style: "primary" }), btn("🚀 Стратегия роста", "gr:strat", { style: "success" })],
    [btn("🎤 Привлечение артистов", "gr:acq"), btn("📣 Идеи продвижения", "gr:ideas")],
    [btn("📊 Эффективность контента", "gr:eff"), btn("📅 План на 30 дней", "cal:home")],
    navRow("an:home")
  ]);
}

export function aiAssistantKeyboard({ hasHistory = false, isAdminUser = true, isNoderaTenant = false } = {}) {
  const rows = isNoderaTenant
    ? [
        [btn("💬 Спросить AI", "ai:prompt", { style: "primary" }), btn("💡 Идеи постов", "ai:quick:ideas")],
        [btn("📣 План продвижения", "ai:quick:promo"), btn("🔍 Аудит канала", "onb:audit", { style: "success" })]
      ]
    : isAdminUser
      ? [
          [btn("💬 Спросить AI", "ai:prompt", { style: "primary" }), btn("📋 Сводка по лейблу", "ai:quick:summary")],
          [btn("📥 Анализ заявок", "ai:quick:forms"), btn("📣 Идеи продвижения", "ai:quick:promo")],
          [btn("🎵 Помощь с релизами", "ai:quick:releases"), btn("📊 Анализ лейбла", "ai:quick:audit")]
        ]
      : [
          [btn("💬 Спросить AI", "ai:prompt", { style: "primary" }), btn("📣 Идеи продвижения", "ai:quick:promo")],
          [btn("🎵 Помощь с релизами", "ai:quick:releases"), btn("ℹ️ О лейбле и 70/30", "guest:faq")]
        ];
  if (hasHistory) {
    rows.push([btn("🧹 Очистить диалог", "ai:clear", { style: "danger" })]);
  }
  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function aiReplyKeyboard() {
  return inlineKeyboard([
    [btn("🔄 Уточнить", "ai:retry", { style: "primary" }), btn("🧹 Очистить диалог", "ai:clear", { style: "danger" })],
    navRow("ai:home")
  ]);
}

export function cxrnerHubKeyboard() {
  return inlineKeyboard([
    [btn("🎤 Артисты", "cx:art:0", { style: "primary" }), btn("💿 Релизы", "cx:rel:0", { style: "primary" })],
    [btn("📥 Заявки и модерация", "cx:sub:all:0"), btn("🔎 Поиск", "cx:search")],
    [btn("📈 Статистика релизов", "cx:stats"), btn("💰 Финансы и роялти", "cx:fin")],
    navRow("nav:back")
  ]);
}

export function contentStudioKeyboard({ isOwnerUser = true, isAdminUser = true, isNoderaTenant = false } = {}) {
  if (isNoderaTenant) {
    return inlineKeyboard([
      [
        btn("✨ Создать публикацию", "cs:cats", { style: "success" }),
        btn("📝 Черновики", "cs:drafts", { style: "primary" })
      ],
      [btn("📡 Мои каналы", "ws:channels"), btn("📢 История", "cs:th")],
      [btn("🎨 Дизайн-студия", "ds:home")],
      navRow("nav:back")
    ]);
  }

  const rows = [
    [
      btn("🔗 Пост по ссылке", "cs:link", { style: "primary" }),
      btn("✨ Создать публикацию", "cs:cats", { style: "success" })
    ],
    [btn("📂 Выбрать формат", "cs:cats"), btn("🔥 Пятничный дроп", "cs:friday")],
    [
      btn("📝 Черновики", "cs:drafts"),
      ...(isAdminUser ? [btn("📅 Контент-календарь", "cal:home")] : [btn("🎨 Дизайн-студия", "ds:home")])
    ]
  ];
  if (isOwnerUser) {
    rows.push([
      btn("🤖 Автопилот контента", "ap:home", { style: "primary", icon: PREMIUM_EMOJI.brand.id }),
      btn("📡 Каналы", "cs:channels")
    ]);
    rows.push([btn("📢 История публикаций", "cs:history")]);
  }
  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function contentPreviewKeyboard(
  draftId,
  { isOwnerUser = false, isNoderaTenant = false, targetChannel = null, canUndo = false } = {}
) {
  const rows = [
    [btn("✏️ Редактировать", `cs:edt:${draftId}`, { style: "primary" }), btn("👁 Предпросмотр", `cs:prv:${draftId}`, { style: "primary" })],
    [btn("🔄 Перегенерировать", `cs:reg:${draftId}`), btn("🖼 Изображение", `cs:img:${draftId}`)],
    [btn("🎨 Дизайн", `cs:dsn:${draftId}`), btn("🔗 Ссылка", `cs:lnk:${draftId}`)],
    [
      btn("📋 Копия", `cs:cpy:${draftId}`),
      ...(isOwnerUser ? [btn("📡 Выбрать канал", `cs:ch:sel:${draftId}`)] : [])
    ],
    [btn("✨ Улучшить оформление", `cs:ed:do:fmt:${draftId}`), btn("📝 Сделать текст живее", `cs:ed:do:live:${draftId}`)],
    [btn("🎨 Изменить стиль", `cs:ed:sty:${draftId}`), btn("🔥 Сделать заголовок сильнее", `cs:ed:do:hl:${draftId}`)],
    [btn("✂️ Сократить", `cs:ed:do:short:${draftId}`), btn("📖 Добавить подробностей", `cs:ed:do:more:${draftId}`)]
  ];

  if (canUndo) {
    rows.push([btn("↩️ Вернуть прежний текст", `cs:ed:undo:${draftId}`)]);
  }

  if (isOwnerUser) {
    rows.push([btn("🧪 Отправить в тестовый канал", `cs:pub:ask:test:${draftId}`, { style: "primary" })]);
    rows.push([btn("🚀 Опубликовать в основной канал", `cs:pub:ask:main:${draftId}`, { style: "success", icon: PREMIUM_EMOJI.fire.id })]);
    if (targetChannel && targetChannel.id !== "main" && targetChannel.id !== "test") {
      rows.push([
        btn(
          `${targetChannel.type === "test" ? "🧪" : "📣"} Опубликовать: ${targetChannel.title.slice(0, 18)}`,
          `cs:pub:ask:${targetChannel.id}:${draftId}`,
          { style: targetChannel.type === "test" ? "primary" : "success" }
        )
      ]);
    }
  } else if (isNoderaTenant) {
    rows.push([
      btn("🚀 Опубликовать в канал", `cs:tp:go:${draftId}`, { style: "success", icon: PREMIUM_EMOJI.fire.id })
    ]);
  }

  rows.push([btn("❌ Отменить", `cs:del:ask:${draftId}`, { style: "danger" })]);
  rows.push(navRow("cs:home"));
  return inlineKeyboard(rows);
}

export function contentPublishConfirmKeyboard(
  draftId,
  channelKey = "main",
  { channelType = "main" } = {}
) {
  const confirmLabel =
    channelType === "test"
      ? "🧪 Подтвердить отправку в ТЕСТОВЫЙ канал"
      : "🚀 Подтвердить публикацию в ОСНОВНОЙ канал";

  return inlineKeyboard([
    [btn(confirmLabel, `cs:pub:ok:${channelKey}:${draftId}`, { style: "success" })],
    [btn("📡 Выбрать другой канал", `cs:ch:sel:${draftId}`, { style: "primary" })],
    [btn("⬅️ Назад к превью", `cs:prv:${draftId}`), btn("❌ Отменить", `cs:del:ask:${draftId}`, { style: "danger" })]
  ]);
}

export function designStudioKeyboard({ isNoderaTenant = false } = {}) {
  if (isNoderaTenant) {
    return inlineKeyboard([
      [btn("🖼 Обложки и баннеры", "ds:new:cover", { style: "primary" }), btn("🎬 Идеи визуалов", "ds:new:visual", { style: "primary" })],
      [btn("✨ Промпты генерации", "ds:new:prompt"), btn("🧬 Брендинг проекта", "ds:new:brand")],
      [btn("📣 Рекламные креативы", "ds:new:ads"), btn("🎨 Референсы", "ds:new:refs")],
      navRow("nav:back")
    ]);
  }
  return inlineKeyboard([
    [btn("🖼 Обложки 3000×3000", "ds:new:cover", { style: "primary" }), btn("🎬 Идеи визуалов", "ds:new:visual", { style: "primary" })],
    [btn("✨ Промпты генерации", "ds:new:prompt"), btn("🧬 Брендинг артиста", "ds:new:brand")],
    [btn("📣 Рекламные креативы", "ds:new:ads"), btn("🎨 Референсы", "ds:new:refs")],
    navRow("nav:back")
  ]);
}

export function personalWorkspaceKeyboard() {
  return inlineKeyboard([
    [btn("🗂 Проекты", "pw:cat:projects", { style: "primary" }), btn("✅ Задачи", "pw:cat:tasks", { style: "primary" })],
    [btn("📝 Заметки", "pw:cat:notes"), btn("💡 Идеи", "pw:cat:ideas")],
    [btn("📅 Планы", "pw:cat:plans"), btn("⏰ Напоминания", "pw:cat:reminders")],
    [btn("➕ Быстрая запись", "pw:add:tasks", { style: "success" }), btn("🎯 AI-планировщик", "pw:aiplan", { style: "primary" })],
    [btn("⚙️ Процессы", "pw:cat:workflows"), btn("🧠 Память AI", "pw:cat:memory")],
    [btn("📜 Активность", "pw:log")],
    navRow("nav:back")
  ]);
}

export function projectsHubKeyboard({ isOwnerUser = false } = {}) {
  const rows = [];
  if (isOwnerUser) {
    rows.push([btn("🗂 Личные проекты", "pw:cat:projects", { style: "primary" }), btn("✅ Мои задачи", "pw:cat:tasks", { style: "primary" })]);
    rows.push([btn("📝 Заметки", "pw:cat:notes"), btn("💡 Идеи", "pw:cat:ideas")]);
    rows.push([btn("📅 Планы", "pw:cat:plans"), btn("⏰ Напоминания", "pw:cat:reminders")]);
    rows.push([btn("➕ Быстрая запись", "pw:add:tasks", { style: "success" }), btn("🎯 AI-планировщик", "pw:aiplan", { style: "primary" })]);
  } else {
    rows.push([btn("🎨 Дизайн", "ds:home", { style: "primary" }), btn("💿 Релизы в работе", "cx:sub:pending:0")]);
  }
  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function analyticsKeyboard() {
  return inlineKeyboard([
    [btn("📑 Отчёт за неделю", "an:weekly", { style: "primary" }), btn("🔄 Обновить данные", "an:refresh")],
    [btn("💿 Динамика релизов", "cx:stats"), btn("💰 Финансы", "cx:fin")],
    [btn("🔍 Аудит канала", "gr:aud"), btn("🚀 Рост и продвижение", "gr:home", { style: "success" })],
    [btn("📢 История публикаций", "cs:history")],
    navRow("nav:back")
  ]);
}

export function settingsKeyboard(settings = {}, { isOwnerUser = false } = {}) {
  const rows = [
    [
      btn(
        settings.enableHistory ? "🧠 Память диалога: ВКЛ" : "🧠 Память диалога: ВЫКЛ",
        "set:toggle:history",
        { style: settings.enableHistory ? "success" : undefined }
      ),
      btn(
        settings.enableDbContext ? "🗄 Контекст БД: ВКЛ" : "🗄 Контекст БД: ВЫКЛ",
        "set:toggle:db",
        { style: settings.enableDbContext ? "success" : undefined }
      )
    ],
    [
      btn("🎨 Стиль генерации", "set:style", { style: "primary" }),
      btn(
        settings.enableHints !== false ? "💡 Подсказки: ВКЛ" : "💡 Подсказки: ВЫКЛ",
        "set:toggle:hints"
      )
    ],
    [
      btn(
        settings.enableNotifications !== false ? "🔔 Уведомления: ВКЛ" : "🔔 Уведомления: ВЫКЛ",
        "set:toggle:notif"
      ),
      btn("🧹 Очистить диалог", "ai:clear", { style: "danger" })
    ]
  ];

  if (isOwnerUser) {
    rows.push([btn("🤖 Модель AI", "own:ai:models", { style: "primary" }), btn("📡 Каналы публикации", "own:ch", { style: "primary" })]);
  }

  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function helpKeyboard({ isOwnerUser = false, isAdminUser = false } = {}) {
  if (!isOwnerUser && !isAdminUser) {
    return inlineKeyboard([
      [btn("✍️ Создать публикацию", "help:post", { style: "primary" }), btn("🔗 Ссылка на релиз", "help:link")],
      [btn("✏️ Редактировать текст", "help:edit"), btn("ℹ️ О лейбле и 70/30", "guest:faq")],
      [btn("🏠 Главное меню", "nav:home")]
    ]);
  }
  return inlineKeyboard([
    [btn("✍️ Создать публикацию", "help:post", { style: "primary" }), btn("🔗 Ссылка на релиз", "help:link")],
    [btn("✏️ Редактировать текст", "help:edit"), btn("🚀 Опубликовать пост", "help:publish")],
    [btn("📡 Выбрать канал", "help:channel"), btn("📊 Посмотреть статистику", "help:stats")],
    [btn("🎵 Управлять релизами", "help:releases")],
    navRow("nav:back")
  ]);
}

export function ownerPanelKeyboard() {
  return inlineKeyboard([
    [btn("👥 Все пользователи", "own:bot:users", { style: "primary" }), btn("💎 NODERA · Подписки", "own:nodera", { style: "success" })],
    [btn("🖥 Обзор системы", "own:sys", { style: "primary" }), btn("🤖 Управление AI", "own:ai", { style: "primary" })],
    [btn("🗄 Базы данных", "own:db"), btn("⚙️ Управление ботом", "own:bot")],
    [btn("📡 Каналы публикации", "own:ch", { style: "success" }), btn("⚠️ Логи и ошибки", "own:ai:errors", { style: "danger" })],
    [btn("📊 Статистика использования", "own:usage")],
    navRow("nav:back")
  ]);
}
