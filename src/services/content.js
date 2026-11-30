import { generateReply } from "../ai/gemini.js";
import { fetchUnifiedReleases } from "./cxrner.js";
import {
  checkRateLimit,
  consumeIdempotencyKey,
  isOwner
} from "../security/access.js";
import {
  clearActiveFlow,
  deleteDraft,
  getDraft,
  getSettings,
  getSystemState,
  listDraftsForUser,
  navigateTo,
  recordEvent,
  saveDraft,
  setActiveFlow
} from "../state/store.js";
import {
  answerCallbackQuery,
  editMessageText,
  sendChatAction,
  sendMessage
} from "../telegram/api.js";
import {
  btn,
  contentPreviewKeyboard,
  contentPublishConfirmKeyboard,
  contentStudioKeyboard,
  inlineKeyboard,
  navRow
} from "../ui/keyboards.js";
import { esc, renderCard, renderHeader } from "../ui/theme.js";
import { generateShortId, truncate } from "../utils/format.js";

export const CONTENT_SYSTEM_INSTRUCTION = [
  "Ты — шеф-редактор и креативный копирайтер официального Telegram-канала музыкального лейбла CXRNER MUSIC.",
  "Пиши живым, плотным, современным музыкальным языком (дарк-электроника, фонк, трэп, инди-сцена, андеграунд и большие стриминговые релизы).",
  "КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНЫ шаблонные GPT-клише и вода: не пиши фразы «В мире музыки», «Рады представить вашему вниманию», «Погрузитесь в уникальную атмосферу», «Не упустите шанс», «Настоящий шедевр».",
  "Структура поста: цепляющий заголовок в первой строке, короткие читаемые абзацы с воздухом, точные акценты эмодзи (1–4 на пост, без мусора), список артистов/треков при необходимости, чёткий призыв к действию (CTA) и уместные хэштеги в конце (не более 3).",
  "Возвращай ТОЛЬКО готовый текст поста для публикации в Telegram без вводных комментариев от себя."
].join("\n");

export const POST_TEMPLATES = {
  release: {
    icon: "🚀",
    title: "Анонс релиза",
    hint: "Укажи артиста, название трека/альбома, жанр, дату или смарт-ссылку (например: Neimeks — The Sadness of Reality, дарк-фонк, уже в сети, link.cxrnermusic.com/sadness).",
    blueprint: "Сделай мощный пост релиза (OUT NOW или Pre-save): цепкий заголовок ARIST — TITLE, коротко про саунд и вайб без клише, блок ссылки на прослушивание и призыв поддержать артиста реакцией."
  },
  friday: {
    icon: "🔥",
    title: "Пятничный дроп",
    hint: "Перечисли релизы этой пятницы (артист — трек) и главную тему дропа.",
    blueprint: "Оформи фирменный пост «ПЯТНИЧНЫЙ ДРОП CXRNER MUSIC»: энергичное вступление, чёткий нумерованный/маркированный список свежих треков недели (Артист — Название), призыв написать в комментариях фаворита недели."
  },
  congrats: {
    icon: "🏆",
    title: "Поздравление артиста",
    hint: "Кого поздравляем и с каким достижением (например: UNXPLXYA пробил 400 000 слушателей в месяц на Яндекс Музыке / попадание в редакционный плейлист).",
    blueprint: "Напиши искренний, уважительный пост-поздравление резидента лейбла с конкретной цифрой или достижением. Подчеркни труд артиста и поддержку комьюнити CXRNER MUSIC."
  },
  weekly: {
    icon: "📊",
    title: "Результаты недели",
    hint: "Напиши ключевые итоги недели: сколько релизов вышло, рекорды по стримам, плейлисты, новости экосистемы.",
    blueprint: "Собери динамичный дайджест итогов недели CXRNER MUSIC: короткие буллиты с фактами и цифрами, выделение главных хайлайтов и заряд на следующую неделю."
  },
  news: {
    icon: "📰",
    title: "Новости лейбла",
    hint: "Опиши новость: обновление CXRNER LINK / личного кабинета / новые условия промо / партнёрство.",
    blueprint: "Оформи новостной пост лейбла: информативный заголовок, суть обновления по пунктам (что изменилось и какая польза для артистов), ссылка или инструкция куда зайти."
  },
  promo: {
    icon: "🎤",
    title: "Промо артиста",
    hint: "Имя артиста, его жанр, слушатели/топовые треки и фишка звучания.",
    blueprint: "Создай пост-профайл резидента CXRNER MUSIC (Artist Spotlight): кто это, чем цепляет его звук, какие треки включить первыми и ссылки на площадки."
  },
  announce: {
    icon: "📢",
    title: "Объявления",
    hint: "Суть важного объявления (дедлайны отгрузки перед праздниками, график модерации, приём демо в @moder_cxrner_bot).",
    blueprint: "Напиши чёткое, структурное организационное объявление для артистов лейбла: сразу главное, сроки/правила списком и куда обращаться (@moder_cxrner_bot / @kazumaiq)."
  },
  contest: {
    icon: "🎁",
    title: "Конкурсы",
    hint: "Призы (например: бесплатная обложка, спец-промо, CXP в CXRNER DROP), условия участия и дата итогов.",
    blueprint: "Создай драйвовый конкурсный пост: что разыгрываем, прозрачные правила участия в 2–3 шага, дедлайн подведения итогов и призыв включаться прямо сейчас."
  },
  sample_battle: {
    icon: "🎹",
    title: "Sample Battle",
    hint: "Укажи тему/сэмпл-пак, BPM/жанровые рамки (если есть), дедлайн сдачи битов и награду победителю.",
    blueprint: "Оформи анонс «CXRNER SAMPLE BATTLE»: жёсткая продюсерская подача, правила работы с сэмплом, дедлайн приёма работ, как оцениваем и что забирает победитель (релиз на лейбле / промо / приз)."
  },
  demo_battle: {
    icon: "🎧",
    title: "DEMO BATTLE",
    hint: "Дата/время проведения, куда кидать треки на разбор, кто в жюри и главный приз лучшего демо.",
    blueprint: "Оформи анонс «CXRNER DEMO BATTLE»: живой вызов для артистов и битмейкеров, формат отбора, куда отправлять демо, критерии оценки звука и награда победителю баттла."
  }
};

async function runPostGeneration({ templateKey, brief, extraInstruction = "", env, userId }) {
  const tpl = POST_TEMPLATES[templateKey] || POST_TEMPLATES.release;
  const prompt = [
    `Формат публикации: ${tpl.title}.`,
    `Редакционная задача: ${tpl.blueprint}`,
    `Вводные данные от владельца:\n${brief}`,
    ...(extraInstruction ? [`Правки / пожелания к этой версии:\n${extraInstruction}`] : [])
  ].join("\n\n");

  return generateReply(prompt, env, {
    userId,
    systemInstructionOverride: CONTENT_SYSTEM_INSTRUCTION,
    temperature: 0.78,
    maxOutputTokens: 1100,
    skipHistory: true,
    isInternalTask: true
  });
}

export function buildContentHomeView(userId) {
  const drafts = listDraftsForUser(userId);
  return {
    text: [
      renderHeader("Content Studio", "Редакция и генератор постов Telegram-канала CXRNER MUSIC"),
      renderCard([
        "▫️ <b>10 форматов:</b> от пятничных дропов до Sample Battle и DEMO BATTLE",
        "▫️ <b>Фирменный голос:</b> современная музыкальная подача без шаблонного GPT-текста",
        "▫️ <b>Безопасная публикация:</b> обязательный предпросмотр и двухэтапное подтверждение владельца",
        `▫️ <b>Активных черновиков:</b> ${drafts.length}`
      ]),
      "Выбери формат поста:"
    ].join("\n"),
    replyMarkup: contentStudioKeyboard({ hasDrafts: drafts.length > 0 })
  };
}

export function buildDraftPreviewScreen(draft, userId, env = {}) {
  const tpl = POST_TEMPLATES[draft.templateKey] || POST_TEMPLATES.release;
  const owner = isOwner(userId, env);
  const statusLine =
    draft.status === "published"
      ? "🟢 Статус: Опубликовано в канал"
      : "🟡 Статус: Черновик (ожидает проверки)";

  return {
    text: [
      renderHeader(`Предпросмотр · ${tpl.title}`, statusLine),
      renderCard([esc(draft.text)]),
      "Проверь текст перед публикацией или скопируй его в один клик:"
    ].join("\n"),
    replyMarkup: contentPreviewKeyboard(draft.id, { isOwnerUser: owner })
  };
}

export async function handleContentCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "cs:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "cs:home");
    await answerCallbackQuery(env, queryId);
    const view = buildContentHomeView(userId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "cs:drafts") {
    const drafts = listDraftsForUser(userId).slice(0, 6);
    const rows = drafts.map((d) => {
      const tpl = POST_TEMPLATES[d.templateKey] || POST_TEMPLATES.release;
      return [btn(`${tpl.icon} ${truncate(d.text.replace(/\s+/g, " "), 28)}`, `cs:prv:${d.id}`)];
    });
    rows.push(navRow("cs:home"));

    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Мои черновики", `Сохранено в сессии: ${drafts.length}`),
        drafts.length > 0 ? "Выбери черновик для просмотра и публикации:" : "Черновиков пока нет."
      ].join("\n"),
      { replyMarkup: inlineKeyboard(rows) }
    );
    return;
  }

  if (data.startsWith("cs:new:")) {
    const templateKey = data.slice("cs:new:".length);
    const tpl = POST_TEMPLATES[templateKey];
    if (!tpl) {
      await answerCallbackQuery(env, queryId, "Шаблон не найден");
      return;
    }

    setActiveFlow(userId, { type: "content_brief", templateKey });
    const extraButtons = [];
    if (templateKey === "release" || templateKey === "friday") {
      extraButtons.push([btn("⚡ Взять свежие релизы из CXRNER DB", `cs:auto:${templateKey}`)]);
    }
    extraButtons.push(navRow("cs:home"));

    await answerCallbackQuery(env, queryId, tpl.title);
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(`${tpl.icon} ${tpl.title}`, "Content Studio · Ввод фактуры"),
        esc(tpl.hint),
        "",
        "<i>Отправь детали обычным сообщением в чат:</i>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard(extraButtons) }
    );
    return;
  }

  if (data.startsWith("cs:auto:")) {
    const templateKey = data.slice("cs:auto:".length);
    await answerCallbackQuery(env, queryId, "Подтягиваю релизы из базы…");
    const { configured, items } = await fetchUnifiedReleases(env);
    const approved = items.filter((r) => r.status === "approved").slice(0, templateKey === "friday" ? 5 : 1);

    if (!configured || approved.length === 0) {
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Нет данных для автоподстановки", "Content Studio"),
          "В подключённой базе CXRNER DB пока не найдено одобренных релизов (или база не подключена). Отправь данные релиза текстом в чат."
        ].join("\n"),
        { replyMarkup: inlineKeyboard([navRow(`cs:new:${templateKey}`)]) }
      );
      return;
    }

    const autoBrief = approved
      .map((r) => `${r.artist} — ${r.title} (жанр: ${r.genre}${r.upc ? `, UPC: ${r.upc}` : ""})`)
      .join("\n");

    clearActiveFlow(userId);
    await editMessageText(env, chatId, messageId, "⚡ <b>Content Studio</b> · Генерирую пост по данным CXRNER DB…");
    await sendChatAction(env, chatId, "typing");

    const generatedText = await runPostGeneration({ templateKey, brief: autoBrief, env, userId });
    const draft = saveDraft({
      id: generateShortId("dr"),
      ownerId: String(userId),
      templateKey,
      brief: autoBrief,
      text: generatedText,
      status: "draft"
    });

    const view = buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:prv:")) {
    const draftId = data.slice("cs:prv:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик устарел или удалён", true);
      const view = buildContentHomeView(userId);
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }
    clearActiveFlow(userId);
    await answerCallbackQuery(env, queryId, "Предпросмотр");
    const view = buildDraftPreviewScreen(draft, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:edt:")) {
    const draftId = data.slice("cs:edt:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    setActiveFlow(userId, { type: "content_edit", draftId });
    await answerCallbackQuery(env, queryId, "Режим редактирования");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Редактирование поста", "Content Studio"),
        "Выбери удобный способ:",
        "1️⃣ <b>Правка через AI:</b> напиши, что изменить (например: <i>«сделай короче, добавь ссылку на Яндекс Музыку»</i>).",
        "2️⃣ <b>Свой готовый текст:</b> начни сообщение со знака <code>=</code> и вставь полный отредактированный текст поста."
      ].join("\n"),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Назад к превью", `cs:prv:${draft.id}`)]]) }
    );
    return;
  }

  if (data.startsWith("cs:reg:")) {
    const draftId = data.slice("cs:reg:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Создаю новый вариант…");
    await editMessageText(env, chatId, messageId, "🔄 <b>Content Studio</b> · Перегенерирую публикацию с новой подачей…");
    await sendChatAction(env, chatId, "typing");

    const nextText = await runPostGeneration({
      templateKey: draft.templateKey,
      brief: draft.brief,
      extraInstruction: "Предложи свежую альтернативную версию с другим заходом в заголовке и структуре.",
      env,
      userId
    });

    const updated = saveDraft({ ...draft, text: nextText, status: "draft" });
    const view = buildDraftPreviewScreen(updated, userId, env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cs:cpy:")) {
    const draftId = data.slice("cs:cpy:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }
    await answerCallbackQuery(env, queryId, "📋 Готово для копирования");
    await sendMessage(
      env,
      chatId,
      `📋 <b>Нажми на блок ниже, чтобы скопировать текст поста:</b>\n\n<pre>${esc(draft.text)}</pre>`,
      { replyMarkup: inlineKeyboard([[btn("👁 Вернуться к превью", `cs:prv:${draft.id}`)]]) }
    );
    return;
  }

  if (data.startsWith("cs:del:")) {
    const draftId = data.slice("cs:del:".length);
    deleteDraft(draftId);
    clearActiveFlow(userId);
    await answerCallbackQuery(env, queryId, "❌ Черновик отменён");
    const view = buildContentHomeView(userId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // Step 1 of Publish: Explicit Owner Confirmation Gate (NEVER auto-publishes!)
  if (data.startsWith("cs:pub:ask:")) {
    if (!isOwner(userId, env)) {
      await answerCallbackQuery(env, queryId, "⛔ Публикация разрешена только владельцу.", true);
      return;
    }
    const draftId = data.slice("cs:pub:ask:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    const channelId = getSettings(env).channelId;
    if (!channelId) {
      await answerCallbackQuery(env, queryId, "Сначала укажи канал", true);
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Канал не подключён", "Требуется настройка перед публикацией"),
          "Для отправки постов укажи <code>@username</code> или <code>-100...</code> ID канала CXRNER MUSIC (и убедись, что бот добавлен в админы канала).",
          "",
          "Черновик сохранён и не пропадёт."
        ].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            [btn("📡 Указать канал", "set:mut:channel")],
            [btn("⬅️ Назад к черновику", `cs:prv:${draft.id}`)]
          ])
        }
      );
      return;
    }

    await answerCallbackQuery(env, queryId, "Подтверди публикацию");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Подтверждение публикации", `Канал: ${channelId}`),
        "⚠️ <b>Проверь финальный текст перед отправкой подписчикам:</b>",
        renderCard([esc(truncate(draft.text, 2500))]),
        "Опубликовать этот пост в канал прямо сейчас?"
      ].join("\n"),
      { replyMarkup: contentPublishConfirmKeyboard(draft.id) }
    );
    return;
  }

  // Step 2 of Publish: Confirmed Owner Execution with Idempotency Guard
  if (data.startsWith("cs:pub:ok:")) {
    if (!isOwner(userId, env)) {
      await answerCallbackQuery(env, queryId, "⛔ Только владелец может публиковать посты.", true);
      return;
    }

    const draftId = data.slice("cs:pub:ok:".length);
    const draft = getDraft(draftId);
    if (!draft) {
      await answerCallbackQuery(env, queryId, "Черновик не найден", true);
      return;
    }

    if (draft.status === "published" || !consumeIdempotencyKey(`publish:${draft.id}`)) {
      await answerCallbackQuery(env, queryId, "✅ Этот пост уже был опубликован", true);
      return;
    }

    const pubRl = checkRateLimit(userId, "publish");
    if (!pubRl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${pubRl.retryAfterSec} сек.`, true);
      return;
    }

    const channelId = getSettings(env).channelId;
    if (!channelId) {
      await answerCallbackQuery(env, queryId, "Канал не задан", true);
      return;
    }

    try {
      await sendMessage(env, channelId, draft.text, {
        parseMode: null,
        disablePreview: false
      });

      saveDraft({ ...draft, status: "published", publishedAt: new Date().toISOString() });
      getSystemState().metrics.publishedPosts += 1;
      recordEvent("channel_publish", `Published ${draft.templateKey} to ${channelId}`, userId);

      await answerCallbackQuery(env, queryId, "🚀 Опубликовано!");
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Пост опубликован!", `Отправлено в ${channelId}`),
          renderCard([esc(truncate(draft.text, 2000))])
        ].join("\n"),
        {
          replyMarkup: inlineKeyboard([
            [btn("✍️ Новый пост", "cs:home"), btn("🏠 Главное меню", "nav:home")]
          ])
        }
      );
    } catch (err) {
      await answerCallbackQuery(env, queryId, "Ошибка отправки в канал", true);
      await editMessageText(
        env,
        chatId,
        messageId,
        [
          renderHeader("Ошибка публикации", `Канал: ${channelId}`),
          `🔴 Не удалось отправить пост: <code>${esc(truncate(err?.message, 160))}</code>`,
          "",
          "Проверь, что бот назначен администратором канала с правом публикации сообщений."
        ].join("\n"),
        { replyMarkup: inlineKeyboard([[btn("⬅️ Вернуться к превью", `cs:prv:${draft.id}`)]]) }
      );
    }
  }
}

handleContentCallback.renderScreen = async (_screenName, userId) => buildContentHomeView(userId);

export async function handleContentBriefFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await sendMessageFn(env, chatId, `⏳ Лимит запросов к AI. Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  clearActiveFlow(userId);
  const templateKey = flow?.templateKey || "release";
  const tpl = POST_TEMPLATES[templateKey] || POST_TEMPLATES.release;
  recordEvent("content_generate", tpl.title, userId);

  const waitMsg = await sendMessageFn(
    env,
    chatId,
    `⚡ <b>Content Studio</b> · Создаю пост «${esc(tpl.title)}» в фирменном стиле CXRNER MUSIC…`
  );
  await sendChatAction(env, chatId, "typing");

  const generatedText = await runPostGeneration({ templateKey, brief: text, env, userId });
  const draft = saveDraft({
    id: generateShortId("dr"),
    ownerId: String(userId),
    templateKey,
    brief: text,
    text: generatedText,
    status: "draft"
  });

  const view = buildDraftPreviewScreen(draft, userId, env);
  await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text, {
    replyMarkup: view.replyMarkup
  });
}

export async function handleContentEditFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  const draft = getDraft(flow?.draftId);
  if (!draft) {
    clearActiveFlow(userId);
    await sendMessageFn(env, chatId, "⚠️ Черновик не найден или устарел.");
    return;
  }

  clearActiveFlow(userId);

  // Direct manual replacement starting with "="
  if (text.startsWith("=")) {
    const manualText = text.slice(1).trim();
    if (!manualText) {
      await sendMessageFn(env, chatId, "⚠️ Текст после знака = пустой.");
      return;
    }
    const updated = saveDraft({ ...draft, text: manualText, status: "draft" });
    const view = buildDraftPreviewScreen(updated, userId, env);
    await sendMessageFn(env, chatId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  // AI-assisted editorial refinement
  const rl = checkRateLimit(userId, "ai");
  if (!rl.allowed) {
    await sendMessageFn(env, chatId, `⏳ Подожди ${rl.retryAfterSec} сек.`);
    return;
  }

  const waitMsg = await sendMessageFn(env, chatId, "✏️ <b>Content Studio</b> · Вношу правки в текст поста…");
  await sendChatAction(env, chatId, "typing");

  const editedText = await runPostGeneration({
    templateKey: draft.templateKey,
    brief: `Текущий черновик поста:\n${draft.text}\n\nИсходная фактура:\n${draft.brief}`,
    extraInstruction: text,
    env,
    userId
  });

  const updated = saveDraft({ ...draft, text: editedText, status: "draft" });
  const view = buildDraftPreviewScreen(updated, userId, env);
  await editMessageText(env, chatId, waitMsg?.result?.message_id, view.text, {
    replyMarkup: view.replyMarkup
  });
}
