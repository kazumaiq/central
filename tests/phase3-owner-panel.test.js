import test from "node:test";
import assert from "node:assert/strict";

import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { getSettings, resetStoreForTests } from "../src/state/store.js";

function createOwnerEnv() {
  const calls = [];
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_BOT_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104,222333444",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_gemini_key",
    __fetch: async (url, opts) => {
      if (url.includes("generativelanguage.googleapis.com")) {
        if (url.includes(":generateContent")) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "READY" }] } }]
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            models: [
              { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }
            ]
          }),
          { status: 200 }
        );
      }

      const method = url.split("/").pop();
      const payload = opts?.body ? JSON.parse(opts.body) : {};
      calls.push({ method, payload });
      if (method === "getWebhookInfo") {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              url: "https://central.kazumaiq-music.workers.dev/telegram/webhook",
              pending_update_count: 0,
              allowed_updates: ["message", "callback_query", "edited_message"]
            }
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), { status: 200 });
    }
  };
  return { env, calls };
}

test("Phase 3: Non-owner admin and guests are strictly blocked from OWNER PANEL", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const { env, calls } = createOwnerEnv();

  // Secondary admin (222333444) tries /owner
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 222333444 },
        from: { id: 222333444, username: "mod_user" },
        text: "/owner"
      }
    },
    env
  );
  assert.ok(calls.find((c) => c.method === "sendMessage").payload.text.includes("только владельцу"));

  // Secondary admin tries tampering callback own:sys
  calls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_tamper",
        from: { id: 222333444, username: "mod_user" },
        message: { message_id: 10, chat: { id: 222333444 } },
        data: "own:sys"
      }
    },
    env
  );
  const alertCall = calls.find((c) => c.method === "answerCallbackQuery");
  assert.equal(alertCall.payload.show_alert, true);
  assert.ok(!calls.some((c) => c.method === "editMessageText"));
});

test("Phase 3: Owner 881379104 can access System Overview, AI Management, Model Picker, Ping, and Confirmation Modals", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const { env, calls } = createOwnerEnv();

  // Open Owner Panel
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_own_1",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 50, chat: { id: 881379104 } },
        data: "own:home"
      }
    },
    env
  );
  assert.ok(calls.find((c) => c.method === "editMessageText").payload.text.includes("Администрирование"));

  // AI Ping test
  calls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_own_2",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 50, chat: { id: 881379104 } },
        data: "own:ai:ping"
      }
    },
    env
  );
  assert.ok(calls.find((c) => c.method === "editMessageText").payload.text.includes("Gemini ответил успешно"));

  // Switch model
  calls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_own_3",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 50, chat: { id: 881379104 } },
        data: "own:ai:setm:gemini-2.5-flash"
      }
    },
    env
  );
  assert.equal(getSettings(env).activeModel, "gemini-2.5-flash");

  // Sensitive action requires confirmation before execution
  calls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_own_4",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 50, chat: { id: 881379104 } },
        data: "own:cfm:whsync"
      }
    },
    env
  );
  const confirmEdit = calls.find((c) => c.method === "editMessageText");
  assert.ok(confirmEdit.payload.text.includes("Подтверждение действия"));
  assert.ok(!calls.some((c) => c.method === "setWebhook"));
});
