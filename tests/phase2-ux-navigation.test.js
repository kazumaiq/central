import test from "node:test";
import assert from "node:assert/strict";

import { handleTelegramUpdate } from "../src/telegram.js";
import {
  aiAssistantKeyboard,
  analyticsKeyboard,
  contentPreviewKeyboard,
  contentPublishConfirmKeyboard,
  contentStudioKeyboard,
  cxrnerHubKeyboard,
  designStudioKeyboard,
  helpKeyboard,
  mainMenuKeyboard,
  ownerPanelKeyboard,
  personalWorkspaceKeyboard,
  projectsHubKeyboard,
  settingsKeyboard
} from "../src/ui/keyboards.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { resetStoreForTests } from "../src/state/store.js";

function createMockTelegramEnv(overrides = {}) {
  const calls = [];
  return {
    calls,
    env: {
      TELEGRAM_BOT_TOKEN: "123456:TEST_BOT_TOKEN_VALUE_123456",
      TELEGRAM_WEBHOOK_SECRET: "wh_secret",
      ADMIN_TELEGRAM_IDS: "881379104",
      OWNER_TELEGRAM_ID: "881379104",
      GEMINI_API_KEY: "test_gemini_key",
      __fetch: async (url, opts) => {
        const method = url.split("/").pop();
        const payload = opts?.body ? JSON.parse(opts.body) : {};
        calls.push({ method, payload });
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 42, url: "" } }),
          { status: 200 }
        );
      },
      ...overrides
    }
  };
}

test("Phase 2: All inline keyboards strictly obey Telegram 64-byte callback_data limit", () => {
  const keyboards = [
    mainMenuKeyboard({ isOwnerUser: true, isAdminUser: true }),
    mainMenuKeyboard({ isOwnerUser: false, isAdminUser: false }),
    aiAssistantKeyboard({ hasHistory: true, dbContextOn: true }),
    cxrnerHubKeyboard(),
    contentStudioKeyboard({ hasDrafts: true }),
    contentPreviewKeyboard("dr_abcd1234", { isOwnerUser: true }),
    contentPublishConfirmKeyboard("dr_abcd1234"),
    designStudioKeyboard(),
    personalWorkspaceKeyboard(),
    projectsHubKeyboard({ isOwnerUser: true }),
    analyticsKeyboard(),
    settingsKeyboard({ enableHistory: true, enableDbContext: true, temperature: 0.65 }, { isOwnerUser: true }),
    helpKeyboard({ isOwnerUser: true, isAdminUser: true }),
    ownerPanelKeyboard()
  ];

  for (const kb of keyboards) {
    assert.ok(Array.isArray(kb.inline_keyboard));
    for (const row of kb.inline_keyboard) {
      for (const button of row) {
        if (button.callback_data) {
          const byteLen = Buffer.byteLength(button.callback_data, "utf8");
          assert.ok(byteLen <= 64, `Callback "${button.callback_data}" is ${byteLen} bytes`);
        }
      }
    }
  }
});

test("Phase 2: /start renders branded main menu with OWNER PANEL for 881379104 and hides it for guests", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const { env, calls } = createMockTelegramEnv();

  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq", first_name: "Kazuma" },
        text: "/start"
      }
    },
    env
  );

  const sendCall = calls.find((c) => c.method === "sendMessage");
  assert.ok(sendCall);
  assert.ok(sendCall.payload.text.includes("CXRNER CENTRAL"));
  assert.ok(sendCall.payload.text.includes("AI Management System"));
  const flatButtons = sendCall.payload.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(flatButtons.includes("🧠 AI Assistant"));
  assert.ok(flatButtons.includes("🎵 CXRNER MUSIC"));
  assert.ok(flatButtons.includes("📊 Analytics"));
  assert.ok(flatButtons.includes("✍️ Content Studio"));
  assert.ok(flatButtons.includes("🎨 Design Studio"));
  assert.ok(flatButtons.includes("🗂 Projects"));
  assert.ok(flatButtons.includes("👤 Personal Workspace"));
  assert.ok(flatButtons.includes("⚙️ Settings"));
  assert.ok(flatButtons.includes("❓ Help"));
  assert.ok(flatButtons.includes("👑 OWNER PANEL"));

  // Guest user check
  calls.length = 0;
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 555000111 },
        from: { id: 555000111, username: "guest_user" },
        text: "/start"
      }
    },
    env
  );
  const guestSend = calls.find((c) => c.method === "sendMessage");
  const guestButtons = guestSend.payload.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(!guestButtons.includes("👑 OWNER PANEL"));
  assert.ok(!guestButtons.includes("👤 Personal Workspace"));
});

test("Phase 2: Callback navigation (Settings -> Back -> Home) uses editMessageText cleanly", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const { env, calls } = createMockTelegramEnv();

  // Navigate to Settings
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_1",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 99, chat: { id: 881379104 } },
        data: "set:home"
      }
    },
    env
  );

  let editCall = calls.find((c) => c.method === "editMessageText");
  assert.ok(editCall);
  assert.ok(editCall.payload.text.includes("Settings"));

  // Navigate to Help, then Back -> returns to Settings
  calls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_2",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 99, chat: { id: 881379104 } },
        data: "nav:help"
      }
    },
    env
  );
  assert.ok(calls.find((c) => c.method === "editMessageText").payload.text.includes("Help &amp; Navigation"));

  calls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_3",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 99, chat: { id: 881379104 } },
        data: "nav:back"
      }
    },
    env
  );
  assert.ok(calls.find((c) => c.method === "editMessageText").payload.text.includes("Settings"));
});
