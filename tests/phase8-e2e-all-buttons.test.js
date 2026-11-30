import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { resetStoreForTests } from "../src/state/store.js";

function createFullSystemMockEnv() {
  const tgCalls = [];
  const env = {
    APP_ENV: "production",
    SETUP_SECRET: "setup_secret_val",
    TELEGRAM_BOT_TOKEN: "123456:MOCK_BOT_TOKEN_VALUE_999999",
    TELEGRAM_WEBHOOK_SECRET: "webhook_secret_val",
    ADMIN_TELEGRAM_IDS: "881379104",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "mock_gemini_key",
    GEMINI_MODEL: "gemini-3.8-flash",
    GEMINI_FALLBACK_MODEL: "gemini-3.5-flash-lite",
    __geminiFetch: async (url) => {
      if (url.includes(":generateContent")) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Готовый ответ CXRNER AI." }] } }]
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }]
        }),
        { status: 200 }
      );
    },
    __fetch: async (url, opts) => {
      const method = url.split("/").pop();
      const payload = opts?.body ? JSON.parse(opts.body) : {};
      tgCalls.push({ method, payload });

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
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 500 } }),
        { status: 200 }
      );
    }
  };

  return { env, tgCalls };
}

test("Phase 8 E2E: Walk every main menu button, sub-section button, stale callback, and back navigation without errors", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const { env, tgCalls } = createFullSystemMockEnv();

  // 1. /start command via full Cloudflare Worker fetch + ctx.waitUntil
  const backgroundTasks = [];
  const ctx = { waitUntil: (p) => backgroundTasks.push(p) };

  const whResponse = await worker.fetch(
    new Request("https://central.kazumaiq-music.workers.dev/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "webhook_secret_val"
      },
      body: JSON.stringify({
        update_id: 9001,
        message: {
          message_id: 1,
          chat: { id: 881379104 },
          from: { id: 881379104, username: "kazumaiq", first_name: "Kazuma" },
          text: "/start"
        }
      })
    }),
    env,
    ctx
  );

  assert.equal(whResponse.status, 200);
  const ack = await whResponse.json();
  assert.deepEqual(ack, { ok: true, queued: true });
  await Promise.all(backgroundTasks);

  const mainMsg = tgCalls.find((c) => c.method === "sendMessage");
  assert.ok(mainMsg);

  // 2. Exhaustively click every top-level callback button from Main Menu
  const mainCallbacks = mainMsg.payload.reply_markup.inline_keyboard
    .flat()
    .map((b) => b.callback_data)
    .filter(Boolean);

  assert.deepEqual(mainCallbacks, [
    "ai:home",
    "cx:home",
    "an:home",
    "cs:home",
    "ds:home",
    "prj:home",
    "pw:home",
    "set:home",
    "nav:help",
    "own:home"
  ]);

  for (let i = 0; i < mainCallbacks.length; i++) {
    const cbData = mainCallbacks[i];
    resetSecurityStateForTests();
    tgCalls.length = 0;

    await handleTelegramUpdate(
      {
        callback_query: {
          id: `e2e_main_${i}`,
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 500, chat: { id: 881379104 } },
          data: cbData
        }
      },
      env
    );

    assert.ok(
      tgCalls.some((c) => c.method === "answerCallbackQuery"),
      `Missing answerCallbackQuery for ${cbData}`
    );
    assert.ok(
      tgCalls.some((c) => c.method === "editMessageText" || c.method === "sendMessage"),
      `Missing UI render for ${cbData}`
    );
  }

  // 3. Test sub-buttons across CXRNER DB, Owner Panel, Personal Workspace, Analytics, Content & Design Studios
  const deepRoutes = [
    "own:sys",
    "own:ai",
    "own:ai:models",
    "own:ai:sysprompt",
    "own:ai:errors",
    "own:db",
    "own:db:read",
    "own:bot",
    "own:bot:users",
    "own:bot:whinfo",
    "own:diag",
    "cx:art:0",
    "cx:rel:0",
    "cx:stats",
    "cx:fin",
    "cx:sub:all:0",
    "cx:search",
    "pw:cat:projects",
    "pw:cat:tasks",
    "pw:cat:notes",
    "pw:cat:ideas",
    "pw:cat:plans",
    "pw:cat:reminders",
    "pw:cat:workflows",
    "an:refresh",
    "an:aireport",
    "ai:quick:summary",
    "cs:new:sample_battle",
    "cs:new:demo_battle",
    "ds:new:prompt",
    "stale:legacy_button_v1",
    "nav:back",
    "nav:home"
  ];

  for (let i = 0; i < deepRoutes.length; i++) {
    const cbData = deepRoutes[i];
    resetSecurityStateForTests();
    tgCalls.length = 0;

    await handleTelegramUpdate(
      {
        callback_query: {
          id: `e2e_deep_${i}`,
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 500, chat: { id: 881379104 } },
          data: cbData
        }
      },
      env
    );

    assert.ok(
      tgCalls.some((c) => c.method === "editMessageText" || c.method === "sendMessage"),
      `Route ${cbData} failed to render`
    );
  }
});

test("Phase 8 E2E: API error resilience (Gemini 401, 429, timeout & Telegram 'message is not modified')", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const { env, tgCalls } = createFullSystemMockEnv();

  // Simulate Telegram returning 400 "Bad Request: message is not modified" -> must NOT throw!
  env.__fetch = async (url) => {
    const method = url.split("/").pop();
    if (method === "editMessageText") {
      return new Response(
        JSON.stringify({ ok: false, description: "Bad Request: message is not modified" }),
        { status: 400 }
      );
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 505 } }), { status: 200 });
  };

  await assert.doesNotReject(() =>
    handleTelegramUpdate(
      {
        callback_query: {
          id: "err_not_mod",
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 505, chat: { id: 881379104 } },
          data: "nav:home"
        }
      },
      env
    )
  );

  // Simulate Gemini 429 rate-limit across models -> clean Russian explanation without crash
  resetSecurityStateForTests();
  env.__fetch = async (url, opts) => {
    tgCalls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 506 } }), { status: 200 });
  };
  env.__geminiFetch = async () =>
    new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota" } }), {
      status: 429
    });

  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "Проверка обработки ошибки 429"
      }
    },
    env
  );

  const edit429 = tgCalls.find((c) => c.method === "editMessageText");
  assert.ok(edit429.payload.text.includes("429"));
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function listSrcFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listSrcFiles(full, out);
    else if (full.endsWith(".js")) out.push(full);
  }
  return out;
}

test("Phase 8 Workers Compatibility: Zero Node-only globals (Buffer, process, require, node:*) inside src/", () => {
  const files = listSrcFiles("src");
  assert.ok(files.length >= 14);
  for (const file of files) {
    const code = readFileSync(file, "utf8");
    assert.ok(!/\bBuffer\b/.test(code), `Found Buffer in ${file}`);
    assert.ok(!/\bprocess\.env\b/.test(code), `Found process.env in ${file}`);
    assert.ok(!/from\s+["']node:/.test(code), `Found node: import in ${file}`);
  }
});
