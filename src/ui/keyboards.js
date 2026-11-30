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
      [urlBtn("🌐 Сайт CXRNER MUSIC", "https://cxrnermusic.vercel.app/")],
      [urlBtn("📥 Отправить релиз", "https://t.me/moder_cxrner_bot")],
      [btn("ℹ️ О лейбле и 70/30", "guest:faq"), btn("❓ Помощь", "nav:help")]
    ]);
  }

  const projectsTarget = isOwnerUser ? "pw:home" : "prj:home";
  const rows = [
    [btn("🎵 Релизы", "cx:home"), btn("📊 Аналитика", "an:home")],
    [btn("✍️ Контент", "cs:home"), btn("🎨 Дизайн", "ds:home")],
    [btn("🗂️ Мои проекты", projectsTarget), btn("🤖 AI Assistant", "ai:home")],
    [btn("⚙️ Настройки", "set:home"), btn("❓ Как пользоваться", "nav:help")]
  ];

  if (isOwnerUser) {
    rows.push([btn("👑 Администрирование", "own:home")]);
  }

  return inlineKeyboard(rows);
}

export function growthHubKeyboard() {
  return inlineKeyboard([
    [btn("🔍 Аудит канала", "gr:aud"), btn("🚀 Стратегия роста", "gr:strat")],
    [btn("🎤 Привлечение артистов", "gr:acq"), btn("📣 Идеи продвижения", "gr:ideas")],
    [btn("📊 Эффективность контента", "gr:eff"), btn("📅 План на 30 дней", "cal:home")],
    navRow("an:home")
  ]);
}

export function aiAssistantKeyboard({ hasHistory = false } = {}) {
  const rows = [
    [btn("💬 Спросить AI", "ai:prompt"), btn("📋 Сводка по лейблу", "ai:quick:summary")],
    [btn("📥 Анализ заявок", "ai:quick:forms"), btn("📣 Идеи продвижения", "ai:quick:promo")],
    [btn("🎵 Помощь с релизами", "ai:quick:releases"), btn("📊 Анализ лейбла", "ai:quick:audit")]
  ];
  if (hasHistory) {
    rows.push([btn("🧹 Очистить диалог", "ai:clear")]);
  }
  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function aiReplyKeyboard() {
  return inlineKeyboard([
    [btn("🔄 Уточнить", "ai:retry"), btn("🧹 Очистить диалог", "ai:clear")],
    navRow("ai:home")
  ]);
}

export function cxrnerHubKeyboard() {
  return inlineKeyboard([
    [btn("🎤 Артисты", "cx:art:0"), btn("💿 Релизы", "cx:rel:0")],
    [btn("📥 Заявки и модерация", "cx:sub:all:0"), btn("🔎 Поиск", "cx:search")],
    [btn("📈 Статистика релизов", "cx:stats"), btn("💰 Финансы и роялти", "cx:fin")],
    navRow("nav:back")
  ]);
}

export function contentStudioKeyboard() {
  return inlineKeyboard([
    [btn("🔗 Пост по ссылке", "cs:link"), btn("✨ Создать публикацию", "cs:cats")],
    [btn("📂 Выбрать формат", "cs:cats"), btn("🔥 Пятничный дроп", "cs:friday")],
    [btn("📝 Черновики", "cs:drafts"), btn("📅 Контент-календарь", "cal:home")],
    [btn("🤖 Автопилот контента", "ap:home"), btn("📡 Каналы", "cs:channels")],
    [btn("📢 История публикаций", "cs:history")],
    navRow("nav:back")
  ]);
}

export function contentPreviewKeyboard(
  draftId,
  { isOwnerUser = false, targetChannel = null, canUndo = false } = {}
) {
  const rows = [
    [btn("✏️ Редактировать", `cs:edt:${draftId}`), btn("👁 Предпросмотр", `cs:prv:${draftId}`)],
    [btn("🔄 Перегенерировать", `cs:reg:${draftId}`), btn("🖼 Изображение", `cs:img:${draftId}`)],
    [btn("🎨 Дизайн", `cs:dsn:${draftId}`), btn("🔗 Ссылка", `cs:lnk:${draftId}`)],
    [btn("📋 Копия", `cs:cpy:${draftId}`), btn("📡 Выбрать канал", `cs:ch:sel:${draftId}`)],
    [btn("✨ Улучшить оформление", `cs:ed:do:fmt:${draftId}`), btn("📝 Сделать текст живее", `cs:ed:do:live:${draftId}`)],
    [btn("🎨 Изменить стиль", `cs:ed:sty:${draftId}`), btn("🔥 Сделать заголовок сильнее", `cs:ed:do:hl:${draftId}`)],
    [btn("✂️ Сократить", `cs:ed:do:short:${draftId}`), btn("📖 Добавить подробностей", `cs:ed:do:more:${draftId}`)]
  ];

  if (canUndo) {
    rows.push([btn("↩️ Вернуть прежний текст", `cs:ed:undo:${draftId}`)]);
  }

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

  rows.push([btn("❌ Отменить", `cs:del:ask:${draftId}`)]);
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
    [btn(confirmLabel, `cs:pub:ok:${channelKey}:${draftId}`)],
    [btn("📡 Выбрать другой канал", `cs:ch:sel:${draftId}`)],
    [btn("⬅️ Назад к превью", `cs:prv:${draftId}`), btn("❌ Отменить", `cs:del:ask:${draftId}`)]
  ]);
}

export function designStudioKeyboard() {
  return inlineKeyboard([
    [btn("🖼 Обложки 3000×3000", "ds:new:cover"), btn("🎬 Идеи визуалов", "ds:new:visual")],
    [btn("✨ Промпты генерации", "ds:new:prompt"), btn("🧬 Брендинг артиста", "ds:new:brand")],
    [btn("📣 Рекламные креативы", "ds:new:ads"), btn("🎨 Референсы", "ds:new:refs")],
    navRow("nav:back")
  ]);
}

export function personalWorkspaceKeyboard() {
  return inlineKeyboard([
    [btn("🗂 Проекты", "pw:cat:projects"), btn("✅ Задачи", "pw:cat:tasks")],
    [btn("📝 Заметки", "pw:cat:notes"), btn("💡 Идеи", "pw:cat:ideas")],
    [btn("📅 Планы", "pw:cat:plans"), btn("⏰ Напоминания", "pw:cat:reminders")],
    [btn("➕ Быстрая запись", "pw:add:tasks"), btn("🎯 AI-планировщик", "pw:aiplan")],
    [btn("⚙️ Процессы", "pw:cat:workflows"), btn("🧠 Память AI", "pw:cat:memory")],
    [btn("📜 Активность", "pw:log")],
    navRow("nav:back")
  ]);
}

export function projectsHubKeyboard({ isOwnerUser = false } = {}) {
  const rows = [];
  if (isOwnerUser) {
    rows.push([btn("🗂 Личные проекты", "pw:cat:projects"), btn("✅ Мои задачи", "pw:cat:tasks")]);
    rows.push([btn("📝 Заметки", "pw:cat:notes"), btn("💡 Идеи", "pw:cat:ideas")]);
    rows.push([btn("📅 Планы", "pw:cat:plans"), btn("⏰ Напоминания", "pw:cat:reminders")]);
    rows.push([btn("➕ Быстрая запись", "pw:add:tasks"), btn("🎯 AI-планировщик", "pw:aiplan")]);
  } else {
    rows.push([btn("🎨 Дизайн", "ds:home"), btn("💿 Релизы в работе", "cx:sub:pending:0")]);
  }
  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function analyticsKeyboard() {
  return inlineKeyboard([
    [btn("📑 Отчёт за неделю", "an:weekly"), btn("🔄 Обновить данные", "an:refresh")],
    [btn("💿 Динамика релизов", "cx:stats"), btn("💰 Финансы", "cx:fin")],
    [btn("🔍 Аудит канала", "gr:aud"), btn("🚀 Рост и продвижение", "gr:home")],
    [btn("📢 История публикаций", "cs:history")],
    navRow("nav:back")
  ]);
}

export function settingsKeyboard(settings = {}, { isOwnerUser = false } = {}) {
  const rows = [
    [
      btn(
        settings.enableHistory ? "🧠 Память диалога: ВКЛ" : "🧠 Память диалога: ВЫКЛ",
        "set:toggle:history"
      ),
      btn(
        settings.enableDbContext ? "🗄 Контекст БД: ВКЛ" : "🗄 Контекст БД: ВЫКЛ",
        "set:toggle:db"
      )
    ],
    [
      btn("🎨 Стиль генерации", "set:style"),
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
      btn("🧹 Очистить диалог", "ai:clear")
    ]
  ];

  if (isOwnerUser) {
    rows.push([btn("🤖 Модель AI", "own:ai:models"), btn("📡 Каналы публикации", "own:ch")]);
  }

  rows.push(navRow("nav:back"));
  return inlineKeyboard(rows);
}

export function helpKeyboard({ isOwnerUser = false, isAdminUser = false } = {}) {
  if (!isOwnerUser && !isAdminUser) {
    return inlineKeyboard([
      [btn("ℹ️ О лейбле и роялти 70/30", "guest:faq")],
      [btn("🏠 Главное меню", "nav:home")]
    ]);
  }
  return inlineKeyboard([
    [btn("✍️ Создать публикацию", "help:post"), btn("🔗 Ссылка на релиз", "help:link")],
    [btn("✏️ Редактировать текст", "help:edit"), btn("🚀 Опубликовать пост", "help:publish")],
    [btn("📡 Выбрать канал", "help:channel"), btn("📊 Посмотреть статистику", "help:stats")],
    [btn("🎵 Управлять релизами", "help:releases")],
    navRow("nav:back")
  ]);
}

export function ownerPanelKeyboard() {
  return inlineKeyboard([
    [btn("🖥 Обзор системы", "own:sys"), btn("🤖 Управление AI", "own:ai")],
    [btn("🗄 Базы данных", "own:db"), btn("⚙️ Управление ботом", "own:bot")],
    [btn("📡 Каналы публикации", "own:ch"), btn("⚠️ Логи и ошибки", "own:ai:errors")],
    [btn("📊 Статистика использования", "own:usage")],
    navRow("nav:back")
  ]);
}
