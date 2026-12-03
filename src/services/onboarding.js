/**
 * NODERA Commercial Onboarding, Instant Channel AI Audit ("Aha-moment") & Owner PRO Flow.
 *
 * - 100% NODERA branding (zero CXRNER mentions for customers)
 * - First screen offers instant free AI audit of the user's Telegram channel
 * - 1-click workspace creation pre-loaded with the channel's real audit & style
 * - 1-click sample post generation tailored to the audited channel
 * - 999 RUB / 90d PRO requests routed directly to @kazumaiq with Approve/Reject buttons
 */

import { generateReply } from "../ai/gemini.js";
import { resolveWorkspaceContext } from "../core/context.js";
import { isNoderaDbBound, NoderaPlatformRepository } from "../core/nodera-db.js";
import { connectWorkspaceChannel } from "../core/publishing.js";
import {
  createManualPaymentRequest,
  getProPricing,
  PRO_DURATION_DAYS,
  PRO_PRICE_RUB,
  startFreeTrial
} from "../core/subscriptions.js";
import { checkRateLimit, DEFAULT_OWNER_ID } from "../security/access.js";
import { clearActiveFlow, getSession, setActiveFlow } from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendChatAction, sendMessage } from "../telegram/api.js";
import { btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { PREMIUM_EMOJI, tgEmoji } from "../ui/premium-emoji.js";
import { esc, renderCard, renderErrorCard, renderKeyValues, renderScreen } from "../ui/theme.js";
import { formatNumber, truncate } from "../utils/format.js";
import { fetchLiveChannelSnapshot } from "./channel-audit.js";
import { sanitizeTelegramHtml } from "./editorial.js";

export const PROJECT_TYPES = {
  telegram_channel: { icon: "📡", title: "Telegram-канал" },
  media: { icon: "📰", title: "Медиа / новости" },
  music_label: { icon: "🎵", title: "Музыка / креатив" },
  online_store: { icon: "🛍", title: "Интернет-магазин" },
  education: { icon: "🎓", title: "Образование" },
  personal_brand: { icon: "✨", title: "Личный бренд" },
  business: { icon: "💼", title: "Бизнес" },
  agency: { icon: "🚀", title: "Агентство" },
  other: { icon: "🧩", title: "Другой проект" }
};

export function extractChannelHandle(raw = "", forwardedChat = null) {
  if (forwardedChat?.username) return String(forwardedChat.username).replace(/^@/, "").trim();
  const text = String(raw || "").trim();
  const urlMatch = text.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,})/i);
  if (urlMatch) return urlMatch[1];
  const atMatch = text.match(/@([a-zA-Z0-9_]{4,})/);
  if (atMatch) return atMatch[1];
  if (/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(text)) return text;
  return "";
}

export const NODERA_CHANNEL_URL = "https://t.me/n0d3ra";

export function buildNoderaWelcomeView() {
  const brandIcon = tgEmoji("brand", "⚡");
  const fireIcon = tgEmoji("fire", "🔥");
  const sparkIcon = tgEmoji("like", "✨");
  const pricing = getProPricing();

  const proLine = pricing.promoActive
    ? `❄️ <b>Новогодняя скидка −${pricing.discountPercent}% (${pricing.promo.endsLabel}):</b> PRO за <s>${pricing.basePriceRub} ₽</s> → <b>${pricing.priceRub} ₽ / ${pricing.durationDays} дн.</b>`
    : `💎 <b>PRO · ${pricing.priceRub} ₽ / ${pricing.durationDays} дней</b> — всё в одном пространстве`;

  const proBtnLabel = pricing.promoActive
    ? `❄️ PRO −${pricing.discountPercent}% · ${pricing.priceRub} ₽ (вместо ${pricing.basePriceRub} ₽)`
    : `💎 Активировать PRO · ${pricing.priceRub} ₽ / ${pricing.durationDays} дн.`;

  return {
    text: [
      `${brandIcon} <b>NODERA</b> — AI-система, которая реально ведёт ваш Telegram-канал.`,
      ...(pricing.promoActive
        ? ["", `🎄 <b>Новогодняя акция 7 дней: −${pricing.discountPercent}% на доступ PRO (${pricing.promo.endsLabel})!</b>`]
        : []),
      "",
      renderCard([
        `${fireIcon} <b>AI-аудит канала за 15 сек</b> — посты, охваты, стиль и точки роста`,
        `${sparkIcon} <b>Контент и редактор</b> — готовые посты и точечные правки без воды`,
        `🎁 <b>3 дня бесплатно</b> — полный пилот без карты и автосписаний`,
        proLine
      ]),
      "",
      `📢 Апдейты, кейсы и разборы: <a href="${NODERA_CHANNEL_URL}"><b>@n0d3ra</b></a>`
    ].join("\n"),
    replyMarkup: inlineKeyboard([
      [
        btn("🔍 Аудит канала", "onb:audit", { style: "success", icon: PREMIUM_EMOJI.fire.id }),
        btn("🚀 3 дня бесплатно", "onb:trial", { style: "primary", icon: PREMIUM_EMOJI.brand.id })
      ],
      [btn(proBtnLabel, "onb:pro", pricing.promoActive ? { style: "success" } : {})],
      [
        { text: "📢 Канал @n0d3ra", url: NODERA_CHANNEL_URL },
        { text: "🌐 Сайт NODERA", url: "https://central-sage-xi.vercel.app" }
      ],
      [btn("📖 Как работает", "onb:how")]
    ])
  };
}

export function buildProjectTypePickerView() {
  const entries = Object.entries(PROJECT_TYPES);
  const rows = [];
  for (let i = 0; i < entries.length; i += 2) {
    rows.push(
      entries.slice(i, i + 2).map(([key, pt]) => btn(`${pt.icon} ${pt.title}`, `onb:type:${key}`))
    );
  }
  rows.push([btn("⬅️ Назад", "onb:welcome")]);
  return {
    text: renderScreen({
      title: "Шаг 1 · Тип проекта",
      subtitle: "NODERA подстроится под вашу задачу",
      sections: ["Выберите направление, для которого создаёте рабочее пространство:"]
    }),
    replyMarkup: inlineKeyboard(rows)
  };
}

export async function handleOnboardingCallback({ callbackQuery, queryId, userId, chatId, messageId, data, env }) {
  const from = callbackQuery?.from || { id: userId };

  if (data === "onb:welcome") {
    clearActiveFlow(userId);
    await answerCallbackQuery(env, queryId);
    const view = buildNoderaWelcomeView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "onb:audit") {
    setActiveFlow(userId, { type: "onboarding_audit" });
    await answerCallbackQuery(env, queryId, "Отправь канал для аудита");
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Бесплатный AI-аудит канала",
        subtitle: "Мгновенный разбор за 15 секунд",
        sections: [
          renderCard([
            "Отправьте любым удобным способом:",
            "• <code>@username</code> канала (например, <code>@mychannel</code>)",
            "• Ссылку <code>https://t.me/mychannel</code>",
            "• Или просто <b>перешлите сюда любой пост</b> из канала"
          ]),
          "<i>NODERA изучит последние публикации, охваты и подачу, покажет сильные стороны, точки потерь и план роста на 7 дней.</i>"
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("🚀 У меня нет канала — начать пилот", "onb:trial", { style: "primary" })],
          [btn("⬅️ Назад", "onb:welcome")]
        ])
      }
    );
    return;
  }

  if (data === "onb:fromaudit") {
    const audit = getSession(userId).lastOnboardingAudit;
    if (!audit) {
      await answerCallbackQuery(env, queryId, "Сначала проведите аудит канала", true);
      const view = buildNoderaWelcomeView();
      await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
      return;
    }

    if (!isNoderaDbBound(env)) {
      await answerCallbackQuery(env, queryId, "Пространство активировано!");
      await editMessageText(
        env,
        chatId,
        messageId,
        renderScreen({
          title: `Пространство «${audit.title}» готово`,
          subtitle: "Настроено по результатам аудита",
          sections: [renderCard(["✅ NODERA запомнила ваш канал. Можно сразу создавать посты и работать с AI."])]
        }),
        { replyMarkup: inlineKeyboard([[btn("🏠 Главное меню", "nav:home", { style: "success" })]]) }
      );
      return;
    }

    const platform = new NoderaPlatformRepository(env.NODERA_DB, env);
    const user = await platform.upsertUser({
      telegramId: String(userId),
      username: from.username || "",
      firstName: from.first_name || ""
    });

    const ws = await platform.createWorkspace({
      ownerUserId: user.id,
      name: truncate(audit.title || audit.handle, 60),
      projectType: "telegram_channel",
      description: truncate(audit.description || `Telegram-канал ${audit.handle}`, 350),
      primaryGoals: "Рост подписчиков, охватов и регулярный качественный контент"
    });
    await env.NODERA_DB.prepare("UPDATE workspaces SET onboarding_completed = 1 WHERE id = ?").bind(ws.id).run();

    const repo = platform.forWorkspace(ws.id);
    await repo.addMemory({
      category: "project_identity",
      title: `Первичный аудит ${audit.handle}`,
      content: truncate(audit.summaryText || `Канал ${audit.handle}: ${audit.description || ""}`, 1200),
      createdBy: user.id
    });

    let trialLine = "🎁 Активирован бесплатный <b>3-дневный пилот</b>.";
    try {
      await startFreeTrial(platform, { userId: user.id, workspaceId: ws.id });
    } catch (err) {
      if (String(err?.message).includes("TRIAL_ALREADY_USED")) {
        trialLine = "ℹ️ Пилот уже использовался ранее — оформите PRO через @kazumaiq.";
      }
    }

    const ctx = await resolveWorkspaceContext(env, from);
    try {
      await connectWorkspaceChannel(ctx, {
        channelKey: "main",
        title: truncate(audit.title || audit.handle, 50),
        chatId: audit.handle,
        channelType: "production",
        isDefault: true,
        verify: false,
        env
      });
    } catch {
      // Non-fatal if channel handle was unusual
    }

    await answerCallbackQuery(env, queryId, "🚀 Воркспейс создан!");
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: `Пространство «${ws.name}» запущено`,
        subtitle: "Канал изучен и подключён к памяти AI",
        sections: [
          renderCard([
            trialLine,
            `📡 <b>Канал:</b> <code>${esc(audit.handle)}</code> добавлен в ваш воркспейс.`,
            "🧠 <b>Память AI:</b> результаты аудита и стиль канала уже загружены в ваш персональный AI-профиль."
          ])
        ],
        action: "Откройте рабочее пространство:"
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("🏠 Открыть NODERA", "nav:home", { style: "success" })],
          [btn(getProPricing().promoActive ? `❄️ PRO −20% (${getProPricing().priceRub} ₽)` : `💎 Активировать PRO (${PRO_PRICE_RUB} ₽)`, "onb:pro", { style: "primary" })]
        ])
      }
    );
    return;
  }

  if (data === "onb:auditpost") {
    const audit = getSession(userId).lastOnboardingAudit;
    if (!audit) {
      await answerCallbackQuery(env, queryId, "Сначала проведите аудит канала", true);
      return;
    }
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `⏳ Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "✍️ Пишу первый пост для вашего канала…");
    await sendChatAction(env, chatId, "typing");

    const prompt = [
      `Напиши 1 сильный, живой, готовый к публикации пост для Telegram-канала ${audit.handle} (${audit.title}).`,
      audit.description ? `Описание канала: ${audit.description}` : "",
      audit.samplePosts?.length ? `Примеры недавних постов канала (почувствуй тон и тематику):\n${audit.samplePosts.join("\n")}` : "",
      "Оформи в чистом Telegram HTML (<b>, <i>, короткие абзацы, 2–3 уместных эмодзи, понятный призыв к действию в конце). Не выдумывай несуществующих фактов, цифр и ссылок. Верни только готовый пост."
    ]
      .filter(Boolean)
      .join("\n\n");

    const rawPost = await generateReply(prompt, env, {
      userId,
      systemInstructionOverride:
        "Ты — сильный редактор Telegram-каналов на платформе NODERA. Пиши живо, без клише и канцелярита, строго в Telegram HTML.",
      temperature: 0.72,
      maxOutputTokens: 1000,
      skipHistory: true,
      isInternalTask: true
    });

    const postHtml = sanitizeTelegramHtml(rawPost);
    await sendMessage(
      env,
      chatId,
      [
        renderScreen({
          title: `Готовый пост для ${audit.handle}`,
          subtitle: "Пример работы AI-редактора NODERA"
        }),
        "",
        postHtml,
        "",
        "<i>Понравился результат? Запустите 3-дневный пилот — внутри доступен умный точечный редактор, контент-план и автопилот.</i>"
      ]
        .join("\n")
        .slice(0, 4096),
      {
        parseMode: "HTML",
        replyMarkup: inlineKeyboard([
          [btn("🚀 Запустить 3-дневный пилот", "onb:fromaudit", { style: "success" })],
          [btn(getProPricing().promoActive ? `❄️ PRO −20% (${getProPricing().priceRub} ₽ / ${PRO_DURATION_DAYS} дн.)` : `💎 Активировать PRO (${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дн.)`, "onb:pro", { style: "primary" })]
        ])
      }
    );
    return;
  }

  if (data === "onb:how") {
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Как работает NODERA",
        subtitle: "Результат за первые 60 секунд",
        sections: [
          renderCard([
            "1️⃣ <b>Аудит сходу:</b> присылаете канал — NODERA изучает посты и выдаёт конкретный план роста.",
            "2️⃣ <b>Персональный AI:</b> ваш воркспейс получает собственную память и стиль — данные ни с кем не смешиваются.",
            "3️⃣ <b>Умный редактор:</b> правите посты обычными фразами («сократи второй абзац», «убери пафос») с откатом версий.",
            "4️⃣ <b>Безопасная публикация:</b> в канал ничего не уходит без вашего подтверждения."
          ])
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("🔍 Бесплатный аудит моего канала", "onb:audit", { style: "success" })],
          [btn("🚀 Начать 3-дневный пилот", "onb:trial", { style: "primary" }), btn("⬅️ Назад", "onb:welcome")]
        ])
      }
    );
    return;
  }

  if (data === "onb:about") {
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "О платформе NODERA",
        subtitle: "Изолированные AI-пространства для Telegram",
        sections: [
          renderCard([
            "🔒 Данные, память AI, каналы и черновики каждого пользователя полностью изолированы.",
            "✍️ Подходит для медиа, блогов, магазинов, онлайн-школ, агентств, брендов и лейблов.",
            getProPricing().promoActive ? `❄️ Новогодняя скидка −20%: PRO за <b>${getProPricing().priceRub} ₽</b> вместо <s>${PRO_PRICE_RUB} ₽</s> / ${PRO_DURATION_DAYS} дн.` : `💎 Тариф PRO: <b>${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дней</b> · активация через @kazumaiq.`
          ])
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("🔍 Бесплатный аудит моего канала", "onb:audit", { style: "success" })],
          [btn("⬅️ Назад", "onb:welcome")]
        ])
      }
    );
    return;
  }

  if (data === "onb:trial") {
    await answerCallbackQuery(env, queryId);
    const view = buildProjectTypePickerView();
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("onb:type:")) {
    const projectType = data.slice("onb:type:".length);
    const meta = PROJECT_TYPES[projectType] || PROJECT_TYPES.other;
    setActiveFlow(userId, { type: "onboarding_setup", projectType });
    await answerCallbackQuery(env, queryId, meta.title);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: `Шаг 2 · ${meta.icon} ${meta.title}`,
        subtitle: "Настройка рабочего пространства",
        sections: [
          "Отправьте одним сообщением:",
          renderCard([
            "<b>1-я строка:</b> Название проекта",
            "<b>2-я строка:</b> Короткое описание и аудитория (по желанию)"
          ]),
          "<i>Пример:\nTech Pulse\nНовости AI и гаджетов для предпринимателей</i>"
        ]
      }),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Сменить тип", "onb:trial")]]) }
    );
    return;
  }

  if (data === "onb:pro") {
    const pricing = getProPricing();
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: pricing.promoActive ? "❄️ Тариф NODERA PRO · Новогодняя скидка −20%" : "Тариф NODERA PRO",
        subtitle: pricing.promoActive
          ? `${pricing.priceRub} ₽ (вместо ${pricing.basePriceRub} ₽) за ${pricing.durationDays} дней · ${pricing.promo.endsLabel}`
          : `${pricing.priceRub} ₽ за ${pricing.durationDays} дней`,
        sections: [
          renderCard([
            ...(pricing.promoActive
              ? [
                  `🎄 <b>Новогоднее предложение (7 дней, ${pricing.promo.endsLabel}):</b> <s>${pricing.basePriceRub} ₽</s> → <b>${pricing.priceRub} ₽</b> (экономия ${pricing.savingsRub} ₽).`
                ]
              : []),
            "• Полный доступ ко всем модулям: AI Assistant, Content Studio, Inline Editor, Дизайн, Аналитика и Автоматизация.",
            "• Оплата и выдача доступа проходят напрямую через владельца платформы <b>@kazumaiq</b>.",
            "• Нажмите кнопку ниже, чтобы создать заявку — @kazumaiq сразу получит её и активирует доступ в вашем воркспейсе."
          ])
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [
            btn(
              pricing.promoActive
                ? `❄️ Оформить PRO за ${pricing.priceRub} ₽ (−20%)`
                : "💎 Отправить заявку на PRO",
              "onb:pro:req",
              { style: "success" }
            )
          ],
          [btn("⬅️ Назад", "onb:welcome")]
        ])
      }
    );
    return;
  }

  if (data === "onb:pro:req") {
    if (!isNoderaDbBound(env)) {
      await answerCallbackQuery(env, queryId, "Напишите @kazumaiq для активации PRO", true);
      return;
    }
    const pricing = getProPricing();
    let ctx = await resolveWorkspaceContext(env, from);
    if (!ctx.workspace) {
      await ctx.platform.createWorkspace({
        ownerUserId: ctx.user.id,
        name: from.first_name ? `Проект ${from.first_name}` : "Мой проект",
        projectType: "other"
      });
      ctx = await resolveWorkspaceContext(env, from);
    }

    const payment = await createManualPaymentRequest(ctx.platform, {
      userId: ctx.user.id,
      workspaceId: ctx.workspace.id,
      note: pricing.promoActive
        ? `Запрос PRO из Telegram-бота NODERA (${pricing.promo.code} −${pricing.discountPercent}%)`
        : "Запрос PRO из Telegram-бота NODERA"
    });

    const ownerId = String(env.OWNER_TELEGRAM_ID || DEFAULT_OWNER_ID);
    await sendMessage(
      env,
      ownerId,
      renderScreen({
        title: pricing.promoActive ? "❄️ Новая заявка на PRO (Новогодняя −20%)" : "Новая заявка на NODERA PRO",
        subtitle: `${pricing.priceRub} ₽ / ${pricing.durationDays} дней`,
        sections: [
          renderCard([
            `👤 <b>Пользователь:</b> ${from.username ? "@" + esc(from.username) : esc(from.first_name || "Клиент")} (<code>${esc(userId)}</code>)`,
            `🗂 <b>Воркспейс:</b> ${esc(ctx.workspace.name)} (<code>${esc(ctx.workspace.id)}</code>)`,
            `🧾 <b>Заявка:</b> <code>${esc(payment.id)}</code>`,
            ...(pricing.promoActive ? [`🎄 <b>Акция:</b> −${pricing.discountPercent}% (${pricing.priceRub} ₽ вместо ${pricing.basePriceRub} ₽)`] : [])
          ])
        ],
        action: "После получения оплаты нажмите кнопку ниже:"
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn(`✅ Выдать PRO (${pricing.durationDays} дн.)`, `own:nodera:ok:${payment.id}`, { style: "success" })],
          [btn("❌ Отклонить", `own:nodera:rej:${payment.id}`, { style: "danger" })]
        ])
      }
    );

    await answerCallbackQuery(env, queryId, "✅ Заявка отправлена @kazumaiq");
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Заявка на PRO создана",
        subtitle: `Номер заявки: ${payment.id}`,
        sections: [
          renderCard([
            `✅ Заявка <code>${esc(payment.id)}</code> отправлена владельцу <b>@kazumaiq</b>.`,
            pricing.promoActive
              ? `🎄 Ваша цена по новогодней акции (−${pricing.discountPercent}%): <b>${pricing.priceRub} ₽</b> вместо <s>${pricing.basePriceRub} ₽</s>. Напишите <b>@kazumaiq</b> для оплаты — сразу после подтверждения доступ PRO откроется на ${pricing.durationDays} дней.`
              : `Напишите <b>@kazumaiq</b> для оплаты ${pricing.priceRub} ₽ — сразу после подтверждения доступ PRO откроется на ${pricing.durationDays} дней.`
          ])
        ]
      }),
      { replyMarkup: inlineKeyboard([navRow(null, true)]) }
    );
    return;
  }

  await answerCallbackQuery(env, queryId);
}

export async function handleOnboardingAuditFlow({
  userId,
  chatId,
  text = "",
  forwardedChat = null,
  env,
  sendMessageFn
}) {
  clearActiveFlow(userId);
  const handle = extractChannelHandle(text, forwardedChat);
  if (!handle) {
    setActiveFlow(userId, { type: "onboarding_audit" });
    await sendMessageFn(
      env,
      chatId,
      renderScreen({
        title: "Не удалось распознать канал",
        sections: [
          renderErrorCard({
            what: "в сообщении не найден публичный @username или ссылка t.me/...",
            fix: "отправьте @username (например @durov), ссылку https://t.me/channel или перешлите пост из публичного канала."
          })
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("🚀 Начать пилот без канала", "onb:trial", { style: "primary" })],
          [btn("⬅️ Назад", "onb:welcome")]
        ])
      }
    );
    return;
  }

  const waitMsg = await sendMessageFn(
    env,
    chatId,
    `🔍 <b>NODERA изучает канал <code>@${esc(handle)}</code>…</b>\n<i>Сканирую публикации, охваты, реакции и стиль подачи…</i>`
  );
  await sendChatAction(env, chatId, "typing");

  const snap = await fetchLiveChannelSnapshot(env, handle, { skipStore: true });
  if (!snap.ok) {
    await editMessageText(
      env,
      chatId,
      waitMsg?.result?.message_id,
      renderScreen({
        title: `Канал @${handle} недоступен`,
        sections: [
          renderErrorCard({
            what: "канал приватный, не существует или закрыт для веб-просмотра.",
            fix: "отправьте другой публичный @username или запустите 3-дневный пилот и подключите приватный канал внутри воркспейса."
          })
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("🔍 Проверить другой канал", "onb:audit", { style: "primary" })],
          [btn("🚀 Начать 3-дневный пилот", "onb:trial", { style: "success" })]
        ])
      }
    );
    return;
  }

  const erPct =
    typeof snap.subscribers === "number" && snap.subscribers > 0 && typeof snap.recentAvgViews === "number"
      ? `${((snap.recentAvgViews / snap.subscribers) * 100).toFixed(1)}%`
      : "—";

  const samplePosts = (snap.recentPosts || [])
    .slice(-8)
    .map((p) => `- [просмотров: ${p.views ?? "?"}, реакций: ${p.reactions ?? 0}] ${p.text || "(медиа-пост)"}`);

  const auditPrompt = [
    `Проведи короткий, мощный и предметный аудит Telegram-канала ${snap.handle} («${snap.title}»).`,
    `Реальные данные канала:`,
    `- Подписчики: ${snap.subscribers ?? "скрыты"}`,
    `- Средние просмотры последних постов: ${snap.recentAvgViews ?? "н/д"} (ER: ${erPct})`,
    `- Реакции на последних постах: ${snap.recentReactionsSum ?? 0}`,
    `- Описание канала: ${snap.description || "(пустое описание!)"}`,
    samplePosts.length ? `Последние публикации:\n${samplePosts.join("\n")}` : "Публикации не найдены или состоят только из медиа.",
    "",
    "Формат ответа (строго Telegram HTML, без Markdown, до 1600 символов):",
    "1. <b>✅ Сильные стороны</b> (2–3 конкретных пункта по этому каналу)",
    "2. <b>⚠️ Где теряются подписчики и охваты</b> (2–3 конкретные проблемы)",
    "3. <b>🎯 План роста на 7 дней</b> (3 чётких действия)",
    "4. <b>💡 Идея сильного поста</b> (1 конкретный заголовок и угол подачи именно для этого канала)",
    "НЕ выдумывай цифры, которых нет выше. Пиши как сильный Telegram-маркетолог."
  ].join("\n");

  let aiAuditHtml = "";
  try {
    const raw = await generateReply(auditPrompt, env, {
      userId,
      systemInstructionOverride:
        "Ты — ведущий AI-аналитик и директор по росту Telegram-каналов на платформе NODERA. Пиши конкретно, полезно и живо, строго в Telegram HTML.",
      temperature: 0.65,
      maxOutputTokens: 1200,
      skipHistory: true,
      isInternalTask: true
    });
    if (raw && !String(raw).trim().startsWith("⚠️")) {
      aiAuditHtml = sanitizeTelegramHtml(raw);
    }
  } catch {
    aiAuditHtml = "";
  }

  if (!aiAuditHtml) {
    aiAuditHtml = [
      "<b>✅ Что уже есть:</b> канал активен и индексируется в публичном поиске Telegram.",
      "<b>⚠️ Точки роста:</b> усилить описание канала с понятным оффером, выстроить регулярную сетку постов и добавить вовлекающие CTA.",
      "<b>🎯 Следующий шаг:</b> запустите 3-дневный пилот NODERA, чтобы автоматизировать контент-план и редактуру."
    ].join("\n\n");
  }

  // Save in session so 1-click "Launch 3-day pilot" & "Write first post" use real audit data!
  const session = getSession(userId);
  session.lastOnboardingAudit = {
    handle: snap.handle,
    title: snap.title || snap.handle,
    description: snap.description || "",
    subscribers: snap.subscribers,
    recentAvgViews: snap.recentAvgViews,
    erPct,
    samplePosts,
    summaryText: `${snap.title} (${snap.handle}), подп.: ${snap.subscribers ?? "?"}, ср. просм.: ${snap.recentAvgViews ?? "?"}, ER: ${erPct}. ${snap.description || ""}`
  };

  const metricsCard = renderCard([
    renderKeyValues([
      ["Канал", `${esc(snap.title || snap.handle)} (<code>${esc(snap.handle)}</code>)`],
      ["Подписчики", snap.subscribers !== null ? formatNumber(snap.subscribers) : "скрыты"],
      ["Ср. просмотры / ER", `${snap.recentAvgViews !== null ? formatNumber(snap.recentAvgViews) : "—"} · ${erPct}`],
      ["Изучено постов", String(snap.recentPostsCount || 0)]
    ])
  ]);

  const fullText = [
    renderScreen({
      title: `AI-аудит ${snap.handle}`,
      subtitle: "Реальные данные канала · NODERA Growth AI",
      sections: [
        metricsCard,
        aiAuditHtml,
        `📢 Больше разборов и апдейтов NODERA: <a href="${NODERA_CHANNEL_URL}"><b>@n0d3ra</b></a>`
      ]
    })
  ]
    .join("\n")
    .slice(0, 4050);

  await editMessageText(env, chatId, waitMsg?.result?.message_id, fullText, {
    replyMarkup: inlineKeyboard([
      [btn("🚀 Запустить 3-дневный пилот для канала", "onb:fromaudit", { style: "success", icon: PREMIUM_EMOJI.brand.id })],
      [btn("✍️ Написать первый пост для канала", "onb:auditpost", { style: "primary", icon: PREMIUM_EMOJI.fire.id })],
      [btn(getProPricing().promoActive ? `❄️ PRO −20% (${getProPricing().priceRub} ₽)` : `💎 Активировать PRO (${PRO_PRICE_RUB} ₽)`, "onb:pro"), btn("🔍 Другой канал", "onb:audit")],
      [{ text: "📢 Канал NODERA (@n0d3ra)", url: NODERA_CHANNEL_URL }]
    ])
  });
}

export async function handleOnboardingSetupFlow({ userId, chatId, text, flow, env, sendMessageFn }) {
  clearActiveFlow(userId);
  const lines = String(text || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const name = (lines[0] || "Мой проект").slice(0, 80);
  const description = lines.slice(1).join(" ").slice(0, 400);
  const projectType = flow?.projectType || "telegram_channel";

  if (!isNoderaDbBound(env)) {
    await sendMessageFn(
      env,
      chatId,
      renderScreen({
        title: "Пространство готово",
        subtitle: name,
        sections: [renderCard(["✅ Настройки сохранены. Можно сразу пользоваться AI Assistant и Контент-студией."])]
      }),
      { replyMarkup: inlineKeyboard([[btn("🏠 Главное меню", "nav:home", { style: "primary" })]]) }
    );
    return;
  }

  const platform = new NoderaPlatformRepository(env.NODERA_DB, env);
  const user = await platform.upsertUser({ telegramId: String(userId) });
  const ws = await platform.createWorkspace({
    ownerUserId: user.id,
    name,
    projectType,
    description
  });

  await env.NODERA_DB.prepare("UPDATE workspaces SET onboarding_completed = 1 WHERE id = ?").bind(ws.id).run();

  let trialNote = "🎁 Активирован бесплатный <b>3-дневный пилот</b>.";
  try {
    await startFreeTrial(platform, { userId: user.id, workspaceId: ws.id });
  } catch (err) {
    if (String(err?.message).includes("TRIAL_ALREADY_USED")) {
      trialNote = "ℹ️ Пилот уже использовался ранее — оформите PRO через @kazumaiq.";
    }
  }

  await sendMessageFn(
    env,
    chatId,
    renderScreen({
      title: `Пространство «${name}» создано`,
      subtitle: "AI-профиль инициализирован",
      sections: [
        renderCard([
          trialNote,
          "🤖 AI уже настроен под описание вашего проекта.",
          "📡 Подключать Telegram-канал не обязательно — вы можете сразу создавать и редактировать посты."
        ])
      ],
      action: "Откройте главное меню или оформите PRO:"
    }),
    {
      replyMarkup: inlineKeyboard([
        [btn("🏠 Открыть NODERA", "nav:home", { style: "success" })],
        [btn(getProPricing().promoActive ? `❄️ PRO −20% (${getProPricing().priceRub} ₽)` : `💎 Активировать PRO (${PRO_PRICE_RUB} ₽)`, "onb:pro", { style: "primary" })]
      ])
    }
  );
}
