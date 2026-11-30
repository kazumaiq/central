const utf8Encoder = new TextEncoder();

export function btn(text, callbackData) {
  const data = String(callbackData);
  if (utf8Encoder.encode(data).length > 64) {
    throw new Error(`Callback data exceeds 64 bytes: ${data}`);
  }
  return { text, callback_data: data };
}

export function urlBtn(text, url) {
  return { text, url };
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
      [urlBtn("🌐 Сайт CXRNER MUSIC", "https://cxrnermusic.com")],
      [urlBtn("📥 Отправить релиз", "https://t.me/moder_cxrner_bot")],
      [btn("ℹ️ О лейбле и 70/30", "guest:faq"), btn("❓ Помощь", "nav:help")]
    ]);
  }

  const rows = [
    [btn("🧠 AI Assistant", "ai:home")],
    [btn("📝 Контент и публикации", "cs:home"), btn("📈 Рост и маркетинг", "gr:home")],
    [btn("🎧 Артисты и релизы", "cx:home"), btn("📊 Аналитика", "an:home")],
    [btn("📁 Мои проекты", "prj:home"), btn("⚙️ Настройки", "set:home")]
  ];

  if (isOwnerUser) {
    rows.push([btn("👑 Панель владельца", "own:home")]);
  }

  return inlineKeyboard(rows);
}

export function growthHubKeyboard() {
  return inlineKeyboard([
    [btn("🔍 Аудит канала", "gr:aud"), btn("🚀 Стратегия роста", "gr:strat")],
    [btn("🎤 Привлечение артистов", "gr:acq"), btn("📣 Идеи продвижения", "gr:ideas")],
    [btn("📊 Эффективность контента", "gr:eff"), btn("📅 План на 30 дней", "cal:home")],
    navRow("nav:back")
  ]);
}

export function aiAssistantKeyboard({ hasHistory = false, dbContextOn = true } = {}) {
  return inlineKeyboard([
    [btn("💬 Новый диалог", "ai:prompt"), btn("📋 Сводка по лейблу", "ai:quick:summary")],
    [btn("🎯 Идеи промо релиза", "ai:quick:promo"), btn("📊 Анализ заявок", "ai:quick:forms")],
    [
      btn(dbContextOn ? "🗄 Контекст БД: ВКЛ" : "🗄 Контекст БД: ВЫКЛ", "ai:toggle:db"),
      ...(hasHistory ? [btn("🧹 Очистить память", "ai:clear")] : [btn("ℹ️ Режим работы", "ai:info")])
    ],
    navRow("nav:back")
  ]);
}

export function aiReplyKeyboard() {
  return inlineKeyboard([
    [btn("🔄 Повторить / Уточнить", "ai:retry"), btn("🧹 Очистить диалог", "ai:clear")],
    [btn("🧠 AI Меню", "ai:home"), btn("🏠 Главное меню", "nav:home")]
  ]);
}

export function cxrnerHubKeyboard() {
  return inlineKeyboard([
    [btn("🎤 Артисты", "cx:art:0"), btn("💿 Релизы", "cx:rel:0")],
    [btn("📈 Статистика", "cx:stats"), btn("💰 Финансы", "cx:fin")],
    [btn("📥 Заявки", "cx:sub:all:0"), btn("🔎 Поиск", "cx:search")],
    navRow("nav:back")
  ]);
}

export function contentStudioKeyboard() {
  return inlineKeyboard([
    [btn("🔗 Создать пост по ссылке", "cs:link")],
    [btn("🔥 Пятничный дроп", "cs:friday"), btn("🎤 Промо артиста", "cs:new:artist_intro")],
    [btn("📅 Контент-календарь", "cal:home"), btn("📚 Все 16 форматов", "cs:formats:0")],
    [btn("📡 Каналы публикации", "cs:channels"), btn("📝 Черновики", "cs:drafts")],
    [btn("📢 История публикаций", "cs:history")],
    navRow("nav:back")
  ]);
}

export function contentPreviewKeyboard(
  draftId,
  { isOwnerUser = false, targetChannel = null, canUndo = false } = {}
) {
  const rows = [
    [btn("✏️ Редактировать", `cs:edt:${draftId}`), btn("🔄 Перегенерировать", `cs:reg:${draftId}`)],
    [btn("👁 Предпросмотр", `cs:prv:${draftId}`), btn("🖼 Изображение", `cs:img:${draftId}`)],
    [btn("🎨 Дизайн", `cs:dsn:${draftId}`), btn("🔗 Ссылка", `cs:lnk:${draftId}`), btn("📋 Копия", `cs:cpy:${draftId}`)],
    [btn("✨ Улучшить оформление", `cs:ed:do:fmt:${draftId}`), btn("📝 Сделать текст живее", `cs:ed:do:live:${draftId}`)],
    [btn("🎨 Изменить стиль", `cs:ed:sty:${draftId}`), btn("🔥 Сделать заголовок сильнее", `cs:ed:do:hl:${draftId}`)],
    [btn("✂️ Сократить", `cs:ed:do:short:${draftId}`), btn("📖 Добавить подробностей", `cs:ed:do:more:${draftId}`)],
    ...(canUndo ? [[btn("↩️ Вернуть прежний текст", `cs:ed:undo:${draftId}`)]] : []),
    [btn("📡 Выбрать канал", `cs:ch:sel:${draftId}`)]
  ];

  if (isOwnerUser) {
    rows.push([btn("🧪 Отправить в тестовый канал", `cs:pub:ask:test:${draftId}`)]);
    rows.push([btn("🚀 Опубликовать в основной канал", `cs:pub:ask:main:${draftId}`)]);
    if (targetChannel && targetChannel.id !== "main" && targetChannel.id !== "test") {
      rows.push([
        btn(
          `${targetChannel.type === "test" ? "🧪" : "📣"} Опубликовать: ${targetChannel.title.slice(0, 18)}`,
          `cs:pub:ask:${targetChannel.id}:${draftId}`
        )
      ]);
    }
  }

  rows.push([btn("❌ Отменить", `cs:del:${draftId}`)]);
  rows.push([btn("📝 Контент и публикации", "cs:home"), btn("🏠 Главное меню", "nav:home")]);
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
    [btn(confirmLabel, `cs:pub:ok:${channelKey}:${draftId}`)],
    [btn("📡 Выбрать другой канал", `cs:ch:sel:${draftId}`)],
    [btn("⬅️ Назад к превью", `cs:prv:${draftId}`), btn("❌ Отменить", `cs:del:${draftId}`)]
  ]);
}

export function designStudioKeyboard() {
  return inlineKeyboard([
    [btn("🖼 Идеи обложек", "ds:new:cover"), btn("🎬 Концепции визуалов", "ds:new:visual")],
    [btn("✨ Промпты генерации", "ds:new:prompt"), btn("🧬 Брендинг артиста", "ds:new:brand")],
    [btn("📣 Рекламные концепции", "ds:new:ads"), btn("🎨 Визуальные референсы", "ds:new:refs")],
    navRow("nav:back")
  ]);
}

export function personalWorkspaceKeyboard() {
  return inlineKeyboard([
    [btn("🗂 Проекты", "pw:cat:projects"), btn("✅ Задачи", "pw:cat:tasks")],
    [btn("📝 Заметки", "pw:cat:notes"), btn("💡 Идеи", "pw:cat:ideas")],
    [btn("📅 Планы", "pw:cat:plans"), btn("⏰ Напоминания", "pw:cat:reminders")],
    [btn("⚙️ Процессы", "pw:cat:workflows"), btn("🧠 Память AI", "pw:cat:memory")],
    [btn("➕ Быстрая задача", "pw:add:tasks"), btn("📜 Активность", "pw:log")],
    [btn("🎯 AI-планировщик", "pw:aiplan")],
    navRow("nav:back")
  ]);
}

export function projectsHubKeyboard({ isOwnerUser = false } = {}) {
  const rows = [];
  if (isOwnerUser) {
    rows.push([btn("👤 Личное пространство", "pw:home"), btn("✅ Мои задачи", "pw:cat:tasks")]);
    rows.push([btn("🗂 Личные проекты", "pw:cat:projects"), btn("➕ Новая задача", "pw:add:tasks")]);
  }
  rows.push([btn("🎨 Дизайн и обложки", "ds:home"), btn("💿 Релизы в работе", "cx:sub:pending:0")]);
  rows.push([btn("❓ Справка по боту", "nav:help")]);
  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function analyticsKeyboard() {
  return inlineKeyboard([
    [btn("📑 Еженедельный AI-отчёт", "an:weekly")],
    [btn("🔄 Обновить live-срез", "an:refresh"), btn("🔍 Аудит канала", "gr:aud")],
    [btn("📅 Контент-календарь", "cal:home")],
    navRow("nav:back")
  ]);
}

export function settingsKeyboard(settings = {}, { isOwnerUser = false } = {}) {
  const rows = [
    [
      btn(
        settings.enableHistory ? "🧠 Память диалога: ВКЛ" : "🧠 Память диалога: ВЫКЛ",
        "set:toggle:history"
      )
    ],
    [
      btn(
        settings.enableDbContext ? "🗄 Данные БД в AI: ВКЛ" : "🗄 Данные БД в AI: ВЫКЛ",
        "set:toggle:db"
      )
    ],
    [
      btn("🎯 Точный", "set:temp:0.3"),
      btn("⚖️ Баланс", "set:temp:0.65"),
      btn("🔥 Креатив", "set:temp:0.9")
    ],
    [btn("🧹 Сбросить историю чата", "ai:clear")]
  ];

  if (isOwnerUser) {
    rows.push([
      btn("📡 Управление каналами", "own:ch"),
      btn("👑 Owner Panel", "own:home")
    ]);
  }

  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function helpKeyboard({ isOwnerUser = false, isAdminUser = false } = {}) {
  if (!isOwnerUser && !isAdminUser) {
    return inlineKeyboard([
      [btn("ℹ️ О лейбле и роялти 70/30", "guest:faq")],
      [btn("🏠 На главную", "nav:home")]
    ]);
  }
  const rows = [
    [btn("🧠 AI Assistant", "ai:home"), btn("✍️ Content Studio", "cs:home")],
    [btn("🎵 CXRNER MUSIC", "cx:home"), btn("⚙️ Settings", "set:home")]
  ];
  if (isOwnerUser) {
    rows.push([btn("👑 OWNER PANEL", "own:home")]);
  }
  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function ownerPanelKeyboard() {
  return inlineKeyboard([
    [btn("🖥 System Overview", "own:sys"), btn("🧠 AI Management", "own:ai")],
    [btn("🗄 Database Management", "own:db"), btn("🤖 Bot Management", "own:bot")],
    [btn("📡 Управление каналами", "own:ch")],
    navRow("nav:back")
  ]);
}
