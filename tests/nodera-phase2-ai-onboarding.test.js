import test from "node:test";
import assert from "node:assert/strict";

import { createMigratedLocalD1 } from "./helpers/local-d1.js";
import { compileWorkspaceSystemPrompt, generateWorkspaceAiReply } from "../src/ai/workspace-ai.js";
import { resolveWorkspaceContext } from "../src/core/context.js";
import { NoderaPlatformRepository } from "../src/core/nodera-db.js";
import { evaluateWorkspaceSubscription, startFreeTrial } from "../src/core/subscriptions.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { handleTelegramUpdate } from "../src/telegram.js";

const OWNER_ID = "881379104";

test("NODERA Phase 2: per-workspace AI profiles & memories are strictly isolated and usage is metered", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const env = {
      NODERA_DB: d1,
      OWNER_TELEGRAM_ID: OWNER_ID,
      GEMINI_API_KEY: "test_key",
      __geminiFetch: async () =>
        new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: "Готовый ответ AI для проекта." }] } }] }),
          { status: 200 }
        )
    };
    const platform = new NoderaPlatformRepository(d1, env);

    const uA = await platform.upsertUser({ telegramId: "501", username: "bakery" });
    const wsA = await platform.createWorkspace({ ownerUserId: uA.id, name: "Craft Bakery", projectType: "business", description: "Ремесленная пекарня в Казани" });
    await startFreeTrial(platform, { userId: uA.id, workspaceId: wsA.id });
    const repoA = platform.forWorkspace(wsA.id);
    await repoA.addMemory({ category: "brand_voice", title: "Тон", content: "Тёплый и домашний, без сленга" });

    const uB = await platform.upsertUser({ telegramId: "502", username: "crypto_news" });
    const wsB = await platform.createWorkspace({ ownerUserId: uB.id, name: "Signal Daily", projectType: "media", description: "Ежедневные IT-дайджесты" });
    await startFreeTrial(platform, { userId: uB.id, workspaceId: wsB.id });

    const ctxA = await resolveWorkspaceContext(env, { id: "501" });
    const ctxB = await resolveWorkspaceContext(env, { id: "502" });
    const ctxCxrner = await resolveWorkspaceContext(env, { id: OWNER_ID });

    const promptA = await compileWorkspaceSystemPrompt(ctxA);
    const promptB = await compileWorkspaceSystemPrompt(ctxB);
    const promptCxrner = await compileWorkspaceSystemPrompt(ctxCxrner);

    // Zero cross-tenant profile/memory/knowledge leakage
    assert.ok(promptA.includes("Craft Bakery"));
    assert.ok(promptA.includes("Тёплый и домашний"));
    assert.ok(!promptA.includes("Signal Daily"));
    assert.ok(!promptA.includes("cxrnermusic.vercel.app"));

    assert.ok(promptB.includes("Signal Daily"));
    assert.ok(!promptB.includes("Craft Bakery"));
    assert.ok(!promptB.includes("Тёплый и домашний"));

    assert.ok(promptCxrner.includes("CXRNER MUSIC"));
    assert.ok(promptCxrner.includes("cxrnermusic.vercel.app"));

    // Generate AI reply + check usage_records metering
    const res = await generateWorkspaceAiReply(ctxA, "Напиши короткий анонс круассанов", env);
    assert.equal(res.reply, "Готовый ответ AI для проекта.");
    const usage = await d1
      .prepare("SELECT metric, quantity FROM usage_records WHERE workspace_id = ?")
      .bind(wsA.id)
      .all();
    assert.ok(usage.results.some((r) => r.metric === "ai_request" && r.quantity === 1));
    assert.ok(usage.results.some((r) => r.metric === "ai_tokens_in" && r.quantity > 0));
  } finally {
    d1.close?.();
  }
});

test("NODERA Phase 2: full onboarding without Telegram channel -> 3-day pilot -> PRO payment request to @kazumaiq -> Owner approval", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const calls = [];
    const env = {
      NODERA_DB: d1,
      OWNER_TELEGRAM_ID: OWNER_ID,
      ADMIN_TELEGRAM_IDS: OWNER_ID,
      TELEGRAM_BOT_TOKEN: "123:TEST",
      __fetch: async (url, opts) => {
        calls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 88 } }), { status: 200 });
      }
    };
    const newUser = { id: 600006, username: "founder_x", first_name: "Alex" };

    // 1. User picks project type and submits project name + description (no channel needed)
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      { callback_query: { id: "c1", from: newUser, message: { message_id: 1, chat: { id: 600006 } }, data: "onb:type:education" } },
      env
    );
    await handleTelegramUpdate(
      { message: { chat: { id: 600006 }, from: newUser, text: "Школа Битмейкинга\nКурсы по сведению и аранжировке" } },
      env
    );

    const ctxAfterOnb = await resolveWorkspaceContext(env, newUser);
    assert.equal(ctxAfterOnb.workspace.name, "Школа Битмейкинга");
    assert.equal(ctxAfterOnb.subscription.status, "TRIAL");
    assert.equal(ctxAfterOnb.subscription.active, true);

    // 2. User requests PRO (999 RUB / 90d) -> Owner @kazumaiq receives notification with Approve button
    calls.length = 0;
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      { callback_query: { id: "c2", from: newUser, message: { message_id: 2, chat: { id: 600006 } }, data: "onb:pro:req" } },
      env
    );

    const ownerNotif = calls.find((c) => c.method === "sendMessage" && String(c.payload.chat_id) === OWNER_ID);
    assert.ok(ownerNotif, "Owner @kazumaiq must receive payment request notification");
    const approveBtn = ownerNotif.payload.reply_markup.inline_keyboard
      .flat()
      .find((b) => b.callback_data?.startsWith("own:nodera:ok:"));
    assert.ok(approveBtn);
    assert.equal(approveBtn.style, "success");

    // 3. Owner clicks Approve -> PRO activated for 90 days on exact workspace!
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "c3",
          from: { id: Number(OWNER_ID), username: "kazumaiq" },
          message: { message_id: 88, chat: { id: Number(OWNER_ID) } },
          data: approveBtn.callback_data
        }
      },
      env
    );

    const sub = await evaluateWorkspaceSubscription(d1, ctxAfterOnb.workspace.id);
    assert.equal(sub.status, "ACTIVE");
    assert.equal(sub.subscription.plan_code, "pro_90d");
  } finally {
    d1.close?.();
  }
});
