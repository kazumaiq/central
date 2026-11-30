import test from "node:test";
import assert from "node:assert/strict";

import { CONTENT_FORMATS } from "../src/ai/brand-voice.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { FORMAT_CATEGORIES, searchFormatsByQuery } from "../src/services/content.js";
import { getDraft, resetStoreForTests, saveDraft } from "../src/state/store.js";
import { HELP_TOPICS } from "../src/ui/hints.js";
import {
  aiAssistantKeyboard,
  analyticsKeyboard,
  contentPreviewKeyboard,
  contentStudioKeyboard,
  cxrnerHubKeyboard,
  designStudioKeyboard,
  growthHubKeyboard,
  helpKeyboard,
  mainMenuKeyboard,
  ownerPanelKeyboard,
  personalWorkspaceKeyboard,
  projectsHubKeyboard,
  settingsKeyboard
} from "../src/ui/keyboards.js";

const OWNER = 881379104;
const from = { id: OWNER, username: "kazumaiq" };

function mkEnv(calls) {
  return {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: String(OWNER),
    OWNER_TELEGRAM_ID: String(OWNER),
    GEMINI_API_KEY: "test_key",
    GEMINI_MODEL: "gemini-3.8-flash",
    __channelFetch: async () => new Response("<html></html>", { status: 200 }),
    __fetch: async (url, opts) => {
      calls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 10, chat: { id: OWNER } } }), { status: 200 });
    }
  };
}

async function cb(env, data, user = from) {
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    { callback_query: { id: "q", from: user, message: { message_id: 1, chat: { id: user.id } }, data } },
    env
  );
}

test("Stage 14: all keyboards follow <=2 buttons/row, <=64 bytes callback_data, no duplicate nav", () => {
  const kbs = [
    mainMenuKeyboard({ isOwnerUser: true, isAdminUser: true }),
    mainMenuKeyboard({ isOwnerUser: false, isAdminUser: true }),
    mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false }),
    cxrnerHubKeyboard(),
    analyticsKeyboard(),
    contentStudioKeyboard(),
    contentPreviewKeyboard("dr_123456", { isOwnerUser: true, canUndo: true }),
    designStudioKeyboard(),
    personalWorkspaceKeyboard(),
    projectsHubKeyboard({ isOwnerUser: true }),
    aiAssistantKeyboard({ hasHistory: true }),
    settingsKeyboard({ enableHistory: true, enableDbContext: true, enableHints: true }, { isOwnerUser: true }),
    ownerPanelKeyboard(),
    growthHubKeyboard(),
    helpKeyboard({ isOwnerUser: true, isAdminUser: true })
  ];
  for (const kb of kbs) {
    let backCount = 0;
    let homeCount = 0;
    for (const row of kb.inline_keyboard) {
      assert.ok(row.length >= 1 && row.length <= 2, `Row has ${row.length} buttons: ${row.map((b) => b.text).join(" | ")}`);
      for (const b of row) {
        if (b.callback_data) {
          assert.ok(Buffer.byteLength(b.callback_data) <= 64, `Too long: ${b.callback_data}`);
        }
        if (b.text === "⬅️ Назад") backCount++;
        if (b.text === "🏠 Главное меню") homeCount++;
      }
    }
    assert.ok(backCount <= 1, `Duplicate back buttons: ${backCount}`);
    assert.ok(homeCount <= 1, `Duplicate home buttons: ${homeCount}`);
  }
});

test("Stage 14: home screen & regular user screens hide technical overload (model names, D1/Supabase internals)", async () => {
  resetStoreForTests();
  const calls = [];
  const env = mkEnv(calls);

  await handleTelegramUpdate({ message: { chat: { id: OWNER }, from, text: "/start" } }, env);
  const homeText = calls.find((c) => c.method === "sendMessage").payload.text;
  assert.ok(homeText.includes("AI-помощник"));
  assert.ok(homeText.includes("Личное хранилище"));
  assert.ok(homeText.includes("База лейбла"));
  assert.ok(!homeText.includes("gemini-3.8-flash"));
  assert.ok(!homeText.includes("Cloudflare D1"));
  assert.ok(!homeText.includes("AI Core"));

  calls.length = 0;
  await cb(env, "ai:home");
  const aiText = calls.find((c) => c.method === "editMessageText").payload.text;
  assert.ok(!aiText.includes("gemini-3.8-flash"));
  assert.ok(aiText.includes("работает"));
});

test("Stage 14: 5 content format categories cover all 16 formats without loss + format search works", async () => {
  const allFormatIds = Object.keys(CONTENT_FORMATS).sort();
  const categorizedIds = Object.values(FORMAT_CATEGORIES)
    .flatMap((c) => c.formats)
    .sort();
  assert.equal(Object.keys(FORMAT_CATEGORIES).length, 5);
  assert.deepEqual(categorizedIds, allFormatIds);

  assert.ok(searchFormatsByQuery("дроп").some((f) => f.id === "friday_drop"));
  assert.ok(searchFormatsByQuery("demo").some((f) => f.id === "demo_battle"));
  assert.ok(searchFormatsByQuery("гайд").some((f) => f.id === "edu"));

  resetStoreForTests();
  const calls = [];
  const env = mkEnv(calls);
  await cb(env, "cs:cats");
  const catsEdit = calls.find((c) => c.method === "editMessageText").payload;
  assert.ok(catsEdit.text.includes("5 категорий"));

  calls.length = 0;
  await cb(env, "cs:cat:activities");
  const actEdit = calls.find((c) => c.method === "editMessageText").payload;
  assert.ok(actEdit.text.includes("DEMO BATTLE"));
  assert.ok(actEdit.text.includes("Sample Battle"));

  calls.length = 0;
  await cb(env, "cs:fmtsearch");
  await handleTelegramUpdate({ message: { chat: { id: OWNER }, from, text: "конкурс" } }, env);
  const resMsg = calls.find((c) => c.method === "sendMessage").payload;
  assert.ok(resMsg.text.includes("Конкурсы"));
});

test("Stage 14: one-time section hints appear once per section and respect set:toggle:hints", async () => {
  resetStoreForTests();
  const calls = [];
  const env = mkEnv(calls);

  await cb(env, "cs:home");
  const first = calls.find((c) => c.method === "editMessageText").payload.text;
  assert.ok(first.includes("💡"), "Hint should appear on first visit");

  calls.length = 0;
  await cb(env, "cs:home");
  const second = calls.find((c) => c.method === "editMessageText").payload.text;
  assert.ok(!second.includes("💡"), "Hint must not repeat on second visit");

  // Disable hints globally before visiting design
  await cb(env, "set:toggle:hints");
  calls.length = 0;
  await cb(env, "ds:home");
  const dsText = calls.find((c) => c.method === "editMessageText").payload.text;
  assert.ok(!dsText.includes("💡"), "Disabled hints must not appear");
});

test("Stage 14: interactive guide has all 7 topics; delete draft requires confirmation; own:usage is owner-only", async () => {
  resetStoreForTests();
  const calls = [];
  const env = mkEnv(calls);

  assert.equal(Object.keys(HELP_TOPICS).length, 7);
  await cb(env, "nav:help");
  const helpEdit = calls.find((c) => c.method === "editMessageText").payload;
  assert.ok(helpEdit.text.includes("Как пользоваться ботом"));

  for (const key of Object.keys(HELP_TOPICS)) {
    calls.length = 0;
    await cb(env, `help:${key}`);
    const topicEdit = calls.find((c) => c.method === "editMessageText").payload;
    assert.ok(topicEdit.text.includes(HELP_TOPICS[key].title));
  }

  // Delete confirmation gate
  const d = saveDraft({ id: "dr_deltest", ownerId: String(OWNER), templateKey: "release", text: "<b>Тест</b>", status: "draft" });
  calls.length = 0;
  await cb(env, `cs:del:ask:${d.id}`);
  assert.ok(getDraft(d.id), "Draft must NOT be deleted on ask");
  const askEdit = calls.find((c) => c.method === "editMessageText").payload;
  assert.ok(askEdit.text.includes("Удалить черновик?"));

  await cb(env, `cs:del:${d.id}`);
  assert.equal(getDraft(d.id), null, "Draft must be deleted after confirmation");

  // own:usage works for owner and is denied for non-owner
  calls.length = 0;
  await cb(env, "own:usage");
  assert.ok(calls.find((c) => c.method === "editMessageText").payload.text.includes("Статистика использования"));

  calls.length = 0;
  await cb(env, "own:usage", { id: 999, username: "guest" });
  assert.equal(calls.filter((c) => c.method === "editMessageText").length, 0);
});


import { telegramRequest } from "../src/telegram/api.js";
import { contentPublishConfirmKeyboard } from "../src/ui/keyboards.js";

test("Stage 14: Bot API 9.4 colored buttons (primary/success/danger), custom emoji fallback, and open public AI tools", async () => {
  const pubKb = contentPublishConfirmKeyboard("dr_1", "main", { channelType: "main" }).inline_keyboard.flat();
  assert.equal(pubKb.find((b) => b.callback_data === "cs:pub:ok:main:dr_1").style, "success");
  assert.equal(pubKb.find((b) => b.callback_data === "cs:del:ask:dr_1").style, "danger");

  const guestKb = mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false }).inline_keyboard.flat();
  assert.equal(guestKb.find((b) => b.callback_data === "onb:audit").style, "success");
  assert.equal(guestKb.find((b) => b.callback_data === "onb:trial").style, "primary");
  assert.ok(!guestKb.some((b) => String(b.text || "").includes("CXRNER")), "Guest menu must be 100% NODERA without CXRNER mentions");

  // Auto-fallback when Telegram rejects custom emoji (preserves colored styles!)
  const payloads = [];
  const res = await telegramRequest(
    {
      TELEGRAM_BOT_TOKEN: "123:ABC",
      __fetch: async (_url, opts) => {
        const body = JSON.parse(opts.body);
        payloads.push(body);
        if (payloads.length === 1) {
          return new Response(JSON.stringify({ ok: false, description: "Bad Request: CUSTOM_EMOJI_INVALID" }), { status: 400 });
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 });
      }
    },
    "sendMessage",
    {
      chat_id: 1,
      text: '<tg-emoji emoji-id="5310169226856644648">⚡</tg-emoji> <b>Hello</b>',
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "AI", callback_data: "ai:home", style: "primary", icon_custom_emoji_id: "5310169226856644648" }]] }
    }
  );
  assert.equal(res.ok, true);
  assert.equal(payloads.length, 2);
  assert.equal(payloads[1].text, "⚡ <b>Hello</b>");
  assert.equal(payloads[1].reply_markup.inline_keyboard[0][0].icon_custom_emoji_id, undefined);
  assert.equal(payloads[1].reply_markup.inline_keyboard[0][0].style, "primary", "Colored button style must survive custom emoji fallback");

  // Regular user can open AI, Content, Design — but NEVER Owner/Personal/Autopilot/Publish
  resetStoreForTests();
  const calls = [];
  const env = mkEnv(calls);
  const guest = { id: 777111222, username: "new_user" };

  for (const allowed of ["ai:home", "cs:home", "ds:home"]) {
    calls.length = 0;
    await cb(env, allowed, guest);
    assert.ok(calls.some((c) => c.method === "editMessageText"), `Public user should access ${allowed}`);
  }
  for (const blocked of ["own:home", "pw:home", "ap:home", "cs:channels", "cs:pub:ok:main:dr_1"]) {
    calls.length = 0;
    await cb(env, blocked, guest);
    assert.equal(calls.filter((c) => c.method === "editMessageText").length, 0, `Public user must be blocked from ${blocked}`);
  }
});
