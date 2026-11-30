import { generateReply } from "../ai/gemini.js";
import { checkRateLimit } from "../security/access.js";
import {
  clearActiveFlow,
  getSession,
  navigateTo,
  recordEvent,
  setActiveFlow
} from "../state/store.js";
import {
  answerCallbackQuery,
  editMessageText,
  sendChatAction,
  sendMessage
} from "../telegram/api.js";
import { btn, designStudioKeyboard, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { consumeSectionHint } from "../ui/hints.js";
import { esc, renderCard, renderHeader, renderScreen } from "../ui/theme.js";

export const DESIGN_SYSTEM_INSTRUCTION = [
  "Ты — арт-директор и визуальный продюсер музыкального лейбла CXRNER MUSIC.",
  "Визуальный код лейбла: Dark Premium, глубокий чёрный и фиолетовый (#0D081D, #8B5CF6), электрический синий/циан акценты, кинематографичный контраст, чистая современная типографика, хромированные/стеклянные/плёночные текстуры.",
  "Учитывай технические стандарты дистрибуции (обложки строго 3000x3000 px, без сторонних логотипов, водяных знаков и мелкого нечитаемого текста).",
  "Всегда давай конкретные, применимые на практике концепты и готовые к копированию англоязычные промпты (для бесплатного использования в генераторах Midjourney / Flux / Ideogram / Leonardo) без воды."
].join("\n");

export const DESIGN_TOOLS = {
  cover: {
    icon: "🖼",
    title: "Идеи обложек",
    hint: "Опиши трек: артист, название, жанр, настроение, темп и ключевой образ (например: STAROX — Night Pulse, дрифт-фонк, ночная трасса, холодный неон).",
    task: "Предложи 3 сильных концепта обложки релиза (3000x3000): 1) Минимализм/символ, 2) Кинематографичная сцена, 3) Абстрактный 3D/типографика. Для каждого укажи палитру, композицию, размещение названия и 1 готовый EN-промпт (--ar 1:1)."
  },
  visual: {
    icon: "🎬",
    title: "Концепции визуалов",
    hint: "Укажи трек, тайминг дропа и площадки (Spotify Canvas, Яндекс Видеошот, Reels/TikTok).",
    task: "Разработай 3 концепции зацикленного видео-визуала (8–15 секунд, 9:16): что в кадре на первых 2 секундах (хук), движение камеры на дропе, цветокоррекция и как снять/собрать без бюджета."
  },
  prompt: {
    icon: "✨",
    title: "Промпты генерации",
    hint: "Опиши желаемую сцену, объект или вайб на русском языке — я соберу точные профессиональные EN-промпты.",
    task: "Создай 4 детальных англоязычных промпта (с указанием освещения, камеры/оптики, материалов и соотношения сторон --ar 1:1 / --ar 9:16) в разных стилистиках: Dark Cyber, Brutalist Chrome, Analog Film Grain и Minimal Editorial. Добавь краткое пояснение на русском к каждому."
  },
  brand: {
    icon: "🧬",
    title: "Брендинг артиста",
    hint: "Расскажи про артиста: никнейм, жанр, характер музыки и целевую аудиторию.",
    task: "Собери компактный бренд-гайд артиста: визуальный архетип, основная и акцентная цветовая палитра (HEX), стиль аватара и шапки для Яндекс Музыки / VK / Spotify, шрифтовое направление и правила ведения визуала."
  },
  ads: {
    icon: "📣",
    title: "Рекламные концепции",
    hint: "Какой релиз продвигаем, кто аудитория и на какую площадку ведём (VK Музыка, Яндекс пресейв, Telegram).",
    task: "Предложи 3 конверсионных рекламных креатива: визуальный хук первых 2 секунд, текст на экране, подача звука и призыв к действию (CTA), которые пробивают баннерную слепоту."
  },
  refs: {
    icon: "🎨",
    title: "Визуальные референсы",
    hint: "Опиши жанр или референсных артистов, под которых нужен визуальный разбор.",
    task: "Составь структурный мудборд-разбор: референсные визуальные стили, схемы света, текстуры (зерно, хром, стекло, дисторшн), ракурсы съёмки и чего избегать, чтобы не выглядеть дёшево."
  }
};

export function buildDesignHomeView(userId = null, env = {}) {
  const hint = userId ? consumeSectionHint(userId, "design", env) : "";
  return {
    text: renderScreen({
      title: "Дизайн",
      subtitle: "Обложки, визуалы, брендинг и промпты",
      hint,
      sections: [
        renderCard([
          "▫️ <b>Обложки 3000×3000:</b> концепции под требования площадок",
          "▫️ <b>Визуалы:</b> идеи для Canvas, Видеошотов и Reels",
          "▫️ <b>Промпты:</b> готовые описания для генерации изображений",
          "▫️ <b>Брендинг и реклама:</b> стиль артиста и креативы"
        ])
      ],
      action: "Выберите инструмент:"
    }),
    replyMarkup: designStudioKeyboard()
  };
}

async function generateDesignOutput({ toolKey, brief, env, userId }) {
  const tool = DESIGN_TOOLS[toolKey] || DESIGN_TOOLS.cover;
  const prompt = `Инструмент Design Studio: ${tool.title}\nЗадача: ${tool.task}\n\nБриф пользователя:\n${brief}`;

  const result = await generateReply(prompt, env, {
    userId,
    systemInstructionOverride: DESIGN_SYSTEM_INSTRUCTION,
    temperature: 0.8,
    maxOutputTokens: 1300,
    skipHistory: true,
    isInternalTask: true
  });

  const session = getSession(userId);
  session.lastDesignJob = { toolKey, brief, result };
  return result;
}

export async function handleDesignCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "ds:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "ds:home");
    await answerCallbackQuery(env, queryId);
    const view = buildDesignHomeView(userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("ds:new:")) {
    const toolKey = data.slice("ds:new:".length);
    const tool = DESIGN_TOOLS[toolKey];
    if (!tool) {
      await answerCallbackQuery(env, queryId, "Инструмент не найден");
      return;
    }

    setActiveFlow(userId, { type: "design_brief", toolKey });
    await answerCallbackQuery(env, queryId, tool.title);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(`${tool.icon} ${tool.title}`, "Design Studio · Творческий бриф"),
        esc(tool.hint),
        "",
        "<i>Отправь описание следующим сообщением:</i>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("ds:home")]) }
    );
    return;
  }

  if (data === "ds:regen") {
    const job = getSession(userId).lastDesignJob;
    if (!job) {
      await answerCallbackQuery(env, queryId, "Сначала выбери задачу и отправь бриф", true);
      return;
    }
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Генерирую новые концепты…");
    await editMessageText(env, chatId, messageId, "🎨 <b>Design Studio</b> · Разрабатываю альтернативные визуальные решения…");
    await sendChatAction(env, chatId, "typing");

    const output = await generateDesignOutput({
      toolKey: job.toolKey,
      brief: `${job.brief}\n(Предложи совершенно другие визуальные метафоры и композицию)`,
      env,
      userId
    });

    const tool = DESIGN_TOOLS[job.toolKey] || DESIGN_TOOLS.cover;
    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader(`${tool.icon} ${tool.title}`, "Design Studio · Новый вариант"), esc(output)].join("\n\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("🔄 Ещё варианты", "ds:regen"), btn("📋 Для копирования", "ds:copy")],
          navRow("ds:home")
        ])
      }
    );
    return;
  }

  if (data === "ds:copy") {
    const job = getSession(userId).lastDesignJob;
    if (!job?.result) {
      await answerCallbackQuery(env, queryId, "Нет результата для копирования", true);
      return;
    }
    await answerCallbackQuery(env, queryId, "📋 Отправлено блоком");
    await sendMessage(
      env,
      chatId,
      `📋 <b>Концепт и промпты для копирования:</b>\n\n<pre>${esc(job.result)}</pre>`,
      { replyMarkup: inlineKeyboard([navRow("ds:home")]) }
    );
  }
}

handleDesignCallback.renderScreen = async () => buildDesignHomeView(userId, env);

export async function handleDesignBriefFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await sendMessageFn(env, chatId, `⏳ Лимит запросов к AI. Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  clearActiveFlow(userId);
  const toolKey = flow?.toolKey || "cover";
  const tool = DESIGN_TOOLS[toolKey] || DESIGN_TOOLS.cover;
  recordEvent("design_generate", tool.title, userId);

  const waitMsg = await sendMessageFn(
    env,
    chatId,
    `🎨 <b>Design Studio</b> · Разрабатываю «${esc(tool.title)}»…`
  );
  await sendChatAction(env, chatId, "typing");

  const output = await generateDesignOutput({ toolKey, brief: text, env, userId });
  await editMessageText(
    env,
    chatId,
    waitMsg?.result?.message_id,
    [renderHeader(`${tool.icon} ${tool.title}`, "Design Studio"), esc(output)].join("\n\n"),
    {
      replyMarkup: inlineKeyboard([
        [btn("🔄 Ещё варианты", "ds:regen"), btn("📋 Для копирования", "ds:copy")],
        navRow("ds:home")
      ])
    }
  );
}
