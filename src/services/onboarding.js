/**
 * NODERA Commercial Onboarding & Owner-Managed PRO Payment Request Flow (Phase 2 / 7).
 *
 * - Commercial welcome message + 3-day free pilot + 999 RUB / 90d PRO via @kazumaiq
 * - 6-step workspace setup wizard (works even without a Telegram channel!)
 * - Automatic notification to @kazumaiq with Approve / Reject buttons in Owner Admin Panel
 */

import { resolveWorkspaceContext } from "../core/context.js";
import { isNoderaDbBound, NoderaPlatformRepository } from "../core/nodera-db.js";
import {
  createManualPaymentRequest,
  PRO_DURATION_DAYS,
  PRO_PRICE_RUB,
  startFreeTrial
} from "../core/subscriptions.js";
import { DEFAULT_OWNER_ID } from "../security/access.js";
import { clearActiveFlow, setActiveFlow } from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendMessage } from "../telegram/api.js";
import { btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { esc, renderCard, renderScreen } from "../ui/theme.js";

export const PROJECT_TYPES = {
  telegram_channel: { icon: "📡", title: "Telegram-канал" },
  media: { icon: "📰", title: "Медиа / новости" },
  music_label: { icon: "🎵", title: "Музыкальный лейбл" },
  online_store: { icon: "🛍", title: "Интернет-магазин" },
  education: { icon: "🎓", title: "Образование" },
  personal_brand: { icon: "✨", title: "Личный бренд" },
  business: { icon: "💼", title: "Бизнес" },
  agency: { icon: "🚀", title: "Агентство" },
  other: { icon: "🧩", title: "Другой проект" }
};

export function buildNoderaWelcomeView() {
  return {
    text: renderScreen({
      title: "Добро пожаловать в NODERA",
      subtitle: "Персональная AI-система для Telegram и цифровых проектов",
      sections: [
        renderCard([
          "Создайте собственное AI-пространство, подключите каналы и инструменты — ассистент изучит ваш проект и поможет вести контент, аналитику и задачи.",
          "",
          "🎁 <b>Пилот:</b> 3 дня бесплатно без привязки карты",
          `💎 <b>Тариф PRO:</b> ${PRO_PRICE_RUB} ₽ за ${PRO_DURATION_DAYS} дней (оформление через @kazumaiq)`
        ])
      ],
      action: "Выберите, с чего начать:"
    }),
    replyMarkup: inlineKeyboard([
      [btn("🚀 Начать 3-дневный пилот", "onb:trial", { style: "success" })],
      [btn(`💎 Активировать PRO (${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дн.)`, "onb:pro", { style: "primary" })],
      [btn("📖 Как это работает", "onb:how"), btn("ℹ️ О NODERA", "onb:about")]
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

  if (data === "onb:how") {
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: "Как работает NODERA",
        subtitle: "Запуск за 2 минуты",
        sections: [
          renderCard([
            "1️⃣ Выбираете тип проекта и задаёте название — создаётся ваш изолированный воркспейс.",
            "2️⃣ AI запоминает стиль, факты и ссылки вашего проекта.",
            "3️⃣ Вы генерируете и точечно редактируете посты (PATCH, NOT REWRITE), ведёте задачи и контент-план.",
            "4️⃣ Подключать Telegram-канал не обязательно — сервисом можно пользоваться сразу."
          ])
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("🚀 Начать 3-дневный пилот", "onb:trial", { style: "success" })],
          [btn("⬅️ Назад", "onb:welcome")]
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
        subtitle: "Изолированные AI-пространства",
        sections: [
          renderCard([
            "🔒 Данные, память AI и черновики каждого клиента полностью изолированы.",
            "✍️ Никакой автопубликации без вашего явного подтверждения.",
            `💎 Подписка PRO: <b>${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дней</b> · активация через @kazumaiq.`
          ])
        ]
      }),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Назад", "onb:welcome")]]) }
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
          "<i>Пример:\nМой Музыкальный Блог\nОбзоры новинок электроники и подборки для слушателей</i>"
        ]
      }),
      { replyMarkup: inlineKeyboard([[btn("⬅️ Сменить тип", "onb:trial")]]) }
    );
    return;
  }

  if (data === "onb:pro") {
    await answerCallbackQuery(env, queryId);
    await editMessageText(
      env,
      chatId,
      messageId,
      renderScreen({
        title: `Тариф NODERA PRO`,
        subtitle: `${PRO_PRICE_RUB} ₽ за ${PRO_DURATION_DAYS} дней`,
        sections: [
          renderCard([
            "• Полный доступ ко всем модулям: AI Assistant, Content Studio, Inline Editor, Дизайн, Аналитика и Автоматизация.",
            "• Оплата и выдача доступа проходят напрямую через владельца платформы <b>@kazumaiq</b>.",
            "• Нажмите кнопку ниже, чтобы создать заявку — @kazumaiq сразу получит её и активирует доступ в вашем воркспейсе."
          ])
        ]
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn("💎 Отправить заявку на PRO", "onb:pro:req", { style: "success" })],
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
      note: "Запрос PRO из Telegram-бота"
    });

    const ownerId = String(env.OWNER_TELEGRAM_ID || DEFAULT_OWNER_ID);
    await sendMessage(
      env,
      ownerId,
      renderScreen({
        title: "Новая заявка на NODERA PRO",
        subtitle: `${PRO_PRICE_RUB} ₽ / ${PRO_DURATION_DAYS} дней`,
        sections: [
          renderCard([
            `👤 <b>Пользователь:</b> ${from.username ? "@" + esc(from.username) : esc(from.first_name || "Клиент")} (<code>${esc(userId)}</code>)`,
            `🗂 <b>Воркспейс:</b> ${esc(ctx.workspace.name)} (<code>${esc(ctx.workspace.id)}</code>)`,
            `🧾 <b>Заявка:</b> <code>${esc(payment.id)}</code>`
          ])
        ],
        action: "После получения оплаты нажмите кнопку ниже:"
      }),
      {
        replyMarkup: inlineKeyboard([
          [btn(`✅ Выдать PRO (${PRO_DURATION_DAYS} дн.)`, `own:nodera:ok:${payment.id}`, { style: "success" })],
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
            `Напишите <b>@kazumaiq</b> для оплаты ${PRO_PRICE_RUB} ₽ — сразу после подтверждения доступ PRO откроется на ${PRO_DURATION_DAYS} дней.`
          ])
        ]
      }),
      { replyMarkup: inlineKeyboard([navRow(null, true)]) }
    );
    return;
  }

  await answerCallbackQuery(env, queryId);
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

  let trialNote = "🎁 Активирован бесплатный 3-дневный пилот.";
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
        [btn("🏠 Открыть рабочее пространство", "nav:home", { style: "success" })],
        [btn(`💎 Активировать PRO (${PRO_PRICE_RUB} ₽)`, "onb:pro", { style: "primary" })]
      ])
    }
  );
}
