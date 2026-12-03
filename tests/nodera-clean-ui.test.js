import test from "node:test";
import assert from "node:assert/strict";
import { createMigratedLocalD1 } from "./helpers/local-d1.js";
import { compileWorkspaceSystemPrompt } from "../src/ai/workspace-ai.js";
import { resolveWorkspaceContext } from "../src/core/context.js";
import { NoderaPlatformRepository } from "../src/core/nodera-db.js";
import { connectWorkspaceChannel } from "../src/core/publishing.js";
import { startFreeTrial } from "../src/core/subscriptions.js";
import { buildAiHomeView } from "../src/services/ai-assistant.js";
import { buildContentHomeView, buildDraftPreviewScreen, buildFormatCategoriesView } from "../src/services/content.js";
import { buildDesignHomeView, handleDesignCallback } from "../src/services/design.js";
import { formatAiAnswerHtml, visibleLength } from "../src/services/editorial.js";
import { saveDraft, deleteDraft, clearChatHistory } from "../src/state/store.js";
import { loadDraftDurable, persistDraftDurable } from "../src/db/draft-persistence.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { buildHelpScreen } from "../src/ui/screens.js";
import { buildGuideHomeView } from "../src/ui/hints.js";

function createMinimalNoderaDb() {
  return {
    prepare(sql) {
      const q = String(sql || "");
      const stmt = {
        bind() {
          return stmt;
        },
        async first() {
          if (q.includes("FROM users")) {
            return { id: "u_1", telegram_id: "123456789", active_workspace_id: "ws_1" };
          }
          if (q.includes("FROM workspaces")) {
            return { id: "ws_1", name: "Мой Проект", project_type: "telegram_channel", language: "ru" };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { success: true };
        }
      };
      return stmt;
    }
  };
}

function serializeView(view) {
  const btnTexts = (view?.replyMarkup?.inline_keyboard || [])
    .flat()
    .map((b) => b?.text || "")
    .join(" ");
  return `${view?.text || ""}\n${btnTexts}`;
}

test("NODERA clean UI: new non-owner users see zero CXRNER / music label references across all modules", async () => {
  const env = {
    OWNER_ID: "999999999",
    NODERA_MULTI_TENANT_ENABLED: "true",
    NODERA_DB: createMinimalNoderaDb(),
    GEMINI_API_KEY: "test-key"
  };
  const newUserId = 123456789;

  const views = [
    ["AI Assistant", buildAiHomeView(newUserId, env)],
    ["Content Studio", await buildContentHomeView(newUserId, env)],
    ["Format Categories", buildFormatCategoriesView({ isNoderaTenant: true })],
    ["Design Studio", buildDesignHomeView(newUserId, env)],
    ["Design renderScreen", await handleDesignCallback.renderScreen("ds:home", newUserId, env)],
    ["Help Screen", buildHelpScreen(newUserId, env)],
    ["Guide Home", buildGuideHomeView({ isNoderaTenant: true })]
  ];

  const forbidden = /(cxrner|лейбл|70\/30|артист|пятничный дроп|релиз|фонк|3000×3000|3000x3000)/i;

  for (const [name, view] of views) {
    const combined = serializeView(view);
    assert.doesNotMatch(
      combined,
      forbidden,
      `Screen "${name}" leaked music label text for new NODERA user:\n${combined}`
    );
  }
});

test("NODERA AI: hides placeholder 'Проект j'/'other', converts Markdown to HTML, keeps multi-turn history, and safely truncates long replies", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  const userId = 777101;
  clearChatHistory(userId);
  try {
    const geminiBodies = [];
    const tgCalls = [];
    const env = {
      NODERA_DB: d1,
      NODERA_MULTI_TENANT_ENABLED: "true",
      OWNER_TELEGRAM_ID: "881379104",
      TELEGRAM_BOT_TOKEN: "123:TEST",
      GEMINI_API_KEY: "test-key",
      __geminiFetch: async (_url, opts) => {
        geminiBodies.push(JSON.parse(opts.body));
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: "### 5 идей для канала\n1. **Кейс запуска** — покажите *реальный процесс*.\n- Формат: разбор"
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200 }
        );
      },
      __fetch: async (url, opts) => {
        tgCalls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 501 } }), { status: 200 });
      }
    };

    const platform = new NoderaPlatformRepository(d1, env);
    const user = await platform.upsertUser({ telegramId: String(userId), username: "j_user", firstName: "j" });
    const ws = await platform.createWorkspace({ ownerUserId: user.id, name: "Проект j", projectType: "other" });
    await startFreeTrial(platform, { userId: user.id, workspaceId: ws.id });

    // 1. System prompt must NOT expose placeholder "Проект j" or raw "other"
    const ctx = await resolveWorkspaceContext(env, { id: userId });
    const sysPrompt = await compileWorkspaceSystemPrompt(ctx);
    assert.ok(!sysPrompt.includes("Проект j"));
    assert.ok(!/\bother\b/i.test(sysPrompt));
    assert.ok(sysPrompt.includes("РЕЗУЛЬТАТ СРАЗУ"));

    // 2. Click "💡 Идеи постов" (ai:quick:ideas) -> response must be clean Telegram HTML without raw ** or ###
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "q1",
          from: { id: userId, first_name: "j" },
          message: { message_id: 400, chat: { id: userId } },
          data: "ai:quick:ideas"
        }
      },
      env
    );

    const finalEdit = tgCalls.filter((c) => c.method === "editMessageText").pop();
    assert.ok(finalEdit, "Expected edited AI reply message");
    assert.ok(finalEdit.payload.text.includes("<b>5 идей для канала</b>"));
    assert.ok(finalEdit.payload.text.includes("<b>Кейс запуска</b>"));
    assert.ok(finalEdit.payload.text.includes("<i>реальный процесс</i>"));
    assert.ok(!finalEdit.payload.text.includes("**"));
    assert.ok(!finalEdit.payload.text.includes("###"));

    // 3. Follow-up user message must receive the previous conversation history in Gemini contents
    await handleTelegramUpdate(
      {
        message: {
          message_id: 401,
          chat: { id: userId },
          from: { id: userId, first_name: "j" },
          text: "Продажа сервиса в Telegram"
        }
      },
      env
    );

    assert.equal(geminiBodies.length, 2);
    assert.ok(
      geminiBodies[1].contents.length >= 3,
      `Expected multi-turn history (user->model->user), got ${geminiBodies[1].contents.length}`
    );

    // 4. Long answer truncation stays under limit and balances tags
    const huge = `<b>Заголовок</b>\n\n${"Очень важный абзац текста для Telegram-канала. ".repeat(140)}`;
    const clipped = formatAiAnswerHtml(huge, { limit: 1000 });
    assert.ok(visibleLength(clipped) <= 1120);
    assert.ok(clipped.includes("ответ сокращён"));
  } finally {
    clearChatHistory(userId);
    d1.close?.();
  }
});

test("NODERA tenant Content Studio: isolated preview, direct publish to own channel, and workspace profile/CRUD controls", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  const userId = 777202;
  try {
    const tgCalls = [];
    const env = {
      NODERA_DB: d1,
      NODERA_MULTI_TENANT_ENABLED: "true",
      OWNER_TELEGRAM_ID: "881379104",
      TELEGRAM_BOT_TOKEN: "123:TEST",
      __fetch: async (url, opts) => {
        const method = url.split("/").pop();
        const payload = opts?.body ? JSON.parse(opts.body) : {};
        tgCalls.push({ method, payload });
        if (method === "getMe") {
          return new Response(JSON.stringify({ ok: true, result: { id: 999, username: "nodera_bot" } }), { status: 200 });
        }
        if (method === "getChat") {
          return new Response(JSON.stringify({ ok: true, result: { id: -100987654, title: "My Brand", username: "mybrand_tg" } }), { status: 200 });
        }
        if (method === "getChatMember") {
          return new Response(
            JSON.stringify({ ok: true, result: { status: "administrator", can_post_messages: true } }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 77, chat: { username: "mybrand_tg" } } }),
          { status: 200 }
        );
      }
    };

    const platform = new NoderaPlatformRepository(d1, env);
    const user = await platform.upsertUser({ telegramId: String(userId), username: "brand_owner", firstName: "Elena" });
    const ws = await platform.createWorkspace({ ownerUserId: user.id, name: "My Brand", projectType: "business" });
    await startFreeTrial(platform, { userId: user.id, workspaceId: ws.id });
    const ctx = await resolveWorkspaceContext(env, { id: userId });

    const ch = await connectWorkspaceChannel(ctx, {
      channelKey: "main",
      title: "My Brand Channel",
      chatId: "@mybrand_tg",
      channelType: "production",
      isDefault: true,
      verify: false,
      env
    });

    // Draft preview must show tenant's own channel (zero CXRNER leak) and tenant publish button
    const draft = saveDraft({
      id: "dr_tenant_1",
      ownerId: String(userId),
      templateKey: "news",
      text: "<b>Запуск обновления</b>\n\n<blockquote>• Быстрее в 2 раза\n• Чистый интерфейс</blockquote>"
    });
    const preview = await buildDraftPreviewScreen(draft, userId, env);
    const previewStr = serializeView(preview);
    assert.ok(previewStr.includes("My Brand Channel"));
    assert.ok(previewStr.includes("Опубликовать в канал"));
    assert.ok(!/cxrner/i.test(previewStr));

    // Tenant clicks "Опубликовать в канал" -> confirms -> publishes to @mybrand_tg
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "q_pub_go",
          from: { id: userId, first_name: "Elena" },
          message: { message_id: 10, chat: { id: userId } },
          data: "cs:tp:go:dr_tenant_1"
        }
      },
      env
    );
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "q_pub_ok",
          from: { id: userId, first_name: "Elena" },
          message: { message_id: 10, chat: { id: userId } },
          data: `cs:tp:ok:${ch.id}:dr_tenant_1`
        }
      },
      env
    );

    const channelSend = tgCalls.find((c) => c.method === "sendMessage" && c.payload.chat_id === "@mybrand_tg");
    assert.ok(channelSend, "Expected post to be published to tenant's own channel @mybrand_tg");

    // Profile edit flow updates workspace name & description in NODERA_DB
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "q_prof",
          from: { id: userId, first_name: "Elena" },
          message: { message_id: 11, chat: { id: userId } },
          data: "ws:profile:edit"
        }
      },
      env
    );
    await handleTelegramUpdate(
      {
        message: {
          message_id: 12,
          chat: { id: userId },
          from: { id: userId, first_name: "Elena" },
          text: "Brand Studio\nДизайн и маркетинг для малого бизнеса\nПредприниматели"
        }
      },
      env
    );
    const updatedCtx = await resolveWorkspaceContext(env, { id: userId });
    assert.equal(updatedCtx.workspace.name, "Brand Studio");
    assert.ok(updatedCtx.workspace.description.includes("Дизайн и маркетинг"));
  } finally {
    d1.close?.();
  }
});

test("Durable drafts: survive Worker isolate restarts via D1 AND recover legacy pre-deploy autopilot messages from callback_query.message", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const env = { NODERA_DB: d1, OWNER_TELEGRAM_ID: "881379104" };

    // 1. Save draft durably, wipe RAM (simulate Worker isolate restart), then reload from D1
    await persistDraftDurable(env, {
      id: "dr_survive_1",
      ownerId: "881379104",
      templateKey: "artist_invite",
      text: "<b>ОТКРЫВАЕМ НАБОР</b>\n\n<blockquote>• 70% роялти</blockquote>",
      status: "draft"
    });
    deleteDraft("dr_survive_1");

    const reloaded = await loadDraftDurable(env, "dr_survive_1", { userId: "881379104" });
    assert.ok(reloaded, "Draft must be reloaded from D1 after RAM wipe");
    assert.ok(reloaded.text.includes("ОТКРЫВАЕМ НАБОР"));
    assert.ok(reloaded.text.includes("<blockquote>"));

    // 2. Legacy message not in RAM and not in D1 -> recovered from callback_query.message with entities preserved
    const rawMsgText = [
      "🤖 AI-автопилот · Новое предложение для канала",
      "Набор артистов · Условия 70/30",
      "────────────────────",
      "ОТКРЫВАЕМ НАБОР",
      "Подавай заявку через сайт лейбла.",
      "────────────────────",
      "Публикация отправится только после подтверждения."
    ].join("\n");
    const boldOffset = rawMsgText.indexOf("ОТКРЫВАЕМ НАБОР");
    const linkOffset = rawMsgText.indexOf("сайт лейбла");

    const rescued = await loadDraftDurable(env, "dr_legacy_99", {
      userId: "881379104",
      fallbackMessage: {
        text: rawMsgText,
        entities: [
          { type: "bold", offset: boldOffset, length: "ОТКРЫВАЕМ НАБОР".length },
          { type: "text_link", offset: linkOffset, length: "сайт лейбла".length, url: "https://cxrnermusic.vercel.app" }
        ]
      }
    });
    assert.ok(rescued, "Legacy autopilot message should be recovered");
    assert.ok(rescued.text.includes("<b>ОТКРЫВАЕМ НАБОР</b>"));
    assert.match(rescued.text, /<a href="https:\/\/cxrnermusic\.vercel\.app\/?">сайт лейбла<\/a>/);
    assert.ok(!rescued.text.includes("AI-автопилот"));
  } finally {
    deleteDraft("dr_survive_1");
    deleteDraft("dr_legacy_99");
    d1.close?.();
  }
});

test("Owner Panel: tracks every bot visitor (even without subscription/workspace) and displays total count in own:bot:users", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const tgCalls = [];
    const env = {
      NODERA_DB: d1,
      NODERA_MULTI_TENANT_ENABLED: "true",
      OWNER_TELEGRAM_ID: "881379104",
      ADMIN_TELEGRAM_IDS: "881379104",
      TELEGRAM_BOT_TOKEN: "123:TEST",
      __fetch: async (url, opts) => {
        tgCalls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), { status: 200 });
      }
    };

    // Visitor ONLY presses /start — no workspace, no trial, no PRO
    await handleTelegramUpdate(
      {
        message: {
          message_id: 1,
          chat: { id: 9123456 },
          from: { id: 9123456, username: "just_looking", first_name: "Igor" },
          text: "/start"
        }
      },
      env
    );

    // Owner opens "👥 Все пользователи" (own:bot:users)
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "q_users",
          from: { id: 881379104, username: "kazumaiq", first_name: "Kazuma" },
          message: { message_id: 2, chat: { id: 881379104 } },
          data: "own:bot:users"
        }
      },
      env
    );

    const edit = tgCalls.filter((c) => c.method === "editMessageText").pop();
    assert.ok(edit, "Expected editMessageText for own:bot:users");
    assert.ok(edit.payload.text.includes("Все пользователи бота"));
    assert.ok(edit.payload.text.includes("@just_looking"));
    assert.ok(edit.payload.text.includes("⚪ Без сабки"));
    assert.ok(edit.payload.text.includes("Без подписки / истекла"));
  } finally {
    d1.close?.();
  }
});

test("New Year 7-day 20% promo: 799 RUB during Dec 3-10, 999 RUB afterwards, advertised on welcome screen", async () => {
  const { getProPricing, createManualPaymentRequest } = await import("../src/core/subscriptions.js");
  const { buildNoderaWelcomeView } = await import("../src/services/onboarding.js");

  const during = getProPricing(new Date("2026-12-05T12:00:00+03:00"));
  assert.equal(during.promoActive, true);
  assert.equal(during.discountPercent, 20);
  assert.equal(during.priceRub, 799);
  assert.equal(during.priceMinor, 79900);

  const after = getProPricing(new Date("2026-12-11T00:01:00+03:00"));
  assert.equal(after.promoActive, false);
  assert.equal(after.priceRub, 999);

  const welcome = buildNoderaWelcomeView();
  const serialized = `${welcome.text}\n${(welcome.replyMarkup?.inline_keyboard || []).flat().map((b) => b.text).join(" ")}`;
  assert.ok(serialized.includes("799 ₽"));
  assert.ok(serialized.includes("−20%"));

  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const platform = new NoderaPlatformRepository(d1, {});
    const u = await platform.upsertUser({ telegramId: "888001", username: "ny_buyer" });
    const ws = await platform.createWorkspace({ ownerUserId: u.id, name: "NY Project" });
    const pay = await createManualPaymentRequest(platform, {
      userId: u.id,
      workspaceId: ws.id,
      now: new Date("2026-12-05T12:00:00+03:00")
    });
    assert.equal(pay.amount_minor, 79900);
  } finally {
    d1.close?.();
  }
});
