/**
 * CXRNER CENTRAL — First-visit section hints & "Как пользоваться ботом" guide.
 */

import { getSettings, markSectionVisited } from "../state/store.js";
import { btn, inlineKeyboard, navRow } from "./keyboards.js";
import { esc, renderCard, renderHeader } from "./theme.js";

export const SECTION_HINTS = {
  releases:
    "Здесь собраны артисты, релизы, заявки на модерацию, поиск по каталогу и расчёт роялти.",
  analytics:
    "Здесь отображаются показатели аудитории, динамика релизов, статистика публикаций и отчёты.",
  content:
    "Здесь можно создавать публикации для Telegram, редактировать их с помощью AI и проверять перед отправкой.",
  design:
    "Здесь создаются концепции обложек 3000×3000, идеи визуалов и готовые промпты для генерации.",
  projects:
    "Личное пространство для проектов, задач, заметок, идей, планов и напоминаний.",
  ai: "Напишите вопрос обычным сообщением в чат или выберите готовый сценарий ниже.",
  settings:
    "Здесь настраиваются поведение AI, память диалога, каналы публикации и подсказки интерфейса.",
  admin:
    "Административный контур владельца: диагностика, модели AI, базы данных, каналы и журнал ошибок."
};

/**
 * Returns a one-time hint text on the user's first visit to a section,
 * or empty string if already seen or hints are disabled.
 */
export function consumeSectionHint(userId, sectionKey, env = {}) {
  const settings = getSettings(env);
  if (settings.enableHints === false) return "";
  const text = SECTION_HINTS[sectionKey];
  if (!text) return "";
  const isFirst = markSectionVisited(userId, sectionKey);
  return isFirst ? text : "";
}

export const HELP_TOPICS = {
  post: {
    icon: "✍️",
    title: "Как создать публикацию",
    steps: [
      "1. Откройте раздел <b>✍️ Контент</b>.",
      "2. Нажмите <b>✨ Создать публикацию</b> и выберите категорию и формат.",
      "3. Опишите тему поста обычным сообщением — бот подготовит черновик.",
      "4. Проверьте предпросмотр, при необходимости отредактируйте и сохраните."
    ],
    cta: { text: "✍️ Открыть Контент", data: "cs:home" }
  },
  link: {
    icon: "🔗",
    title: "Как добавить ссылку на релиз",
    steps: [
      "1. Просто отправьте ссылку на трек или альбом прямо в чат (Spotify, Яндекс Музыка, VK, Apple Music, SoundCloud, YouTube, Deezer).",
      "2. Или нажмите <b>✍️ Контент → 🔗 Пост по ссылке</b>.",
      "3. Бот автоматически определит артиста, название, обложку и соберёт готовый черновик.",
      "4. Если площадка скрыла данные, бот попросит уточнить их — ничего не выдумывается."
    ],
    cta: { text: "🔗 Создать пост по ссылке", data: "cs:link" }
  },
  edit: {
    icon: "✏️",
    title: "Как отредактировать текст",
    steps: [
      "1. На экране предпросмотра нажмите <b>✏️ Редактировать</b>.",
      "2. Напишите инструкцию обычным сообщением (например: <i>«сократи второй абзац»</i> или <i>«убери пафос, не трогай заголовок»</i>).",
      "3. Бот покажет сравнение <b>Было / Стало</b> — черновик не изменится до нажатия <b>✅ Принять правки</b>.",
      "4. Для вставки своего готового текста начните сообщение со знака <code>=</code>."
    ],
    cta: { text: "📝 Открыть черновики", data: "cs:drafts" }
  },
  publish: {
    icon: "🚀",
    title: "Как опубликовать пост",
    steps: [
      "1. Откройте черновик и нажмите <b>👁 Предпросмотр</b>, чтобы увидеть пост как в канале.",
      "2. Выберите <b>🧪 Отправить в тестовый канал</b> для проверки или <b>🚀 Опубликовать в основной канал</b>.",
      "3. На экране подтверждения нажмите кнопку подтверждения — без него ничего не отправляется.",
      "4. Перед отправкой бот проверит разметку, лимит символов и права доступа в канале."
    ],
    cta: { text: "📝 Открыть черновики", data: "cs:drafts" }
  },
  channel: {
    icon: "📡",
    title: "Как выбрать канал",
    steps: [
      "1. Внутри черновика нажмите <b>📡 Выбрать канал</b> — выберите основной или тестовый канал.",
      "2. Чтобы подключить или изменить ID канала, откройте <b>⚙️ Настройки → 📡 Каналы публикации</b>.",
      "3. Можно указать <code>@username</code>, числовой ID <code>-100...</code> или переслать любой пост из канала.",
      "4. Убедитесь, что бот добавлен администратором канала с правом публикации."
    ],
    cta: { text: "📡 Каналы публикации", data: "cs:channels" }
  },
  stats: {
    icon: "📊",
    title: "Как посмотреть статистику",
    steps: [
      "1. Откройте раздел <b>📊 Аналитика</b> в главном меню.",
      "2. Здесь собраны аудитория канала, динамика релизов, результаты артистов и сводка публикаций.",
      "3. Нажмите <b>📑 Отчёт за неделю</b> для готового разбора или <b>🔄 Обновить данные</b> для свежего среза."
    ],
    cta: { text: "📊 Открыть Аналитику", data: "an:home" }
  },
  releases: {
    icon: "🎵",
    title: "Как управлять релизами",
    steps: [
      "1. Откройте раздел <b>🎵 Релизы</b> в главном меню.",
      "2. Доступны списки артистов, релизов, очередь заявок на модерацию и быстрый поиск.",
      "3. В разделе <b>💰 Финансы и роялти</b> можно рассчитать распределение 70/30."
    ],
    cta: { text: "🎵 Открыть Релизы", data: "cx:home" }
  }
};

export function buildGuideHomeView({ isNoderaTenant = false } = {}) {
  if (isNoderaTenant) {
    const rows = [
      [btn("✍️ Создать публикацию", "help:post", { style: "primary" }), btn("✏️ Редактировать текст", "help:edit")],
      [btn("📡 Подключить канал", "help:channel"), btn("🔍 Аудит канала", "onb:audit", { style: "success" })],
      [{ text: "📢 Канал NODERA (@n0d3ra)", url: "https://t.me/n0d3ra" }],
      navRow("nav:home", false)
    ];

    return {
      text: [
        renderHeader("Справка NODERA", "Короткие пошаговые инструкции"),
        'Выберите нужный сценарий — внутри 3–4 понятных шага. Новости и кейсы: <a href="https://t.me/n0d3ra"><b>@n0d3ra</b></a> · Поддержка: <b>@kazumaiq</b>.'
      ].join("\n"),
      replyMarkup: inlineKeyboard(rows)
    };
  }

  const rows = [
    [btn("✍️ Создать публикацию", "help:post"), btn("🔗 Ссылка на релиз", "help:link")],
    [btn("✏️ Редактировать текст", "help:edit"), btn("🚀 Опубликовать пост", "help:publish")],
    [btn("📡 Выбрать канал", "help:channel"), btn("📊 Посмотреть статистику", "help:stats")],
    [btn("🎵 Управлять релизами", "help:releases")],
    navRow("nav:back")
  ];

  return {
    text: [
      renderHeader("Как пользоваться ботом", "Короткие пошаговые инструкции"),
      "Выберите нужный сценарий — внутри 3–4 понятных шага без лишней теории."
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}

export function buildGuideTopicView(topicKey, { isNoderaTenant = false } = {}) {
  const topic = HELP_TOPICS[topicKey];
  if (!topic) return buildGuideHomeView({ isNoderaTenant });

  const cta =
    isNoderaTenant && topicKey === "channel"
      ? { text: "📡 Каналы", data: "ws:channels" }
      : topic.cta;

  const rows = [];
  if (cta) {
    rows.push([btn(cta.text, cta.data)]);
  }
  rows.push(navRow("nav:help"));

  return {
    text: [
      renderHeader(`${topic.icon} ${topic.title}`, "Справка"),
      renderCard(topic.steps.map((s) => s))
    ].join("\n"),
    replyMarkup: inlineKeyboard(rows)
  };
}
