import test from "node:test";
import assert from "node:assert/strict";

import { buildGeminiContents } from "../src/ai/context.js";
import { generateReply } from "../src/ai/gemini.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { appendChatTurn, getSession, resetStoreForTests } from "../src/state/store.js";

test("Phase 4: Multi-turn history normalizes consecutive roles and bounds context size", () => {
  resetStoreForTests();

  // Add 16 turns -> store must cap at 12 messages
  for (let i = 1; i <= 16; i++) {
    appendChatTurn("881379104", i % 2 === 1 ? "user" : "model", `Сообщение номер ${i}`);
  }
  const session = getSession("881379104");
  assert.ok(session.chatHistory.length <= 12);

  // Consecutive identical roles are merged so Gemini never throws 400
  const contents = buildGeminiContents(
    [
      { role: "model", text: "Orphan model message" },
      { role: "user", text: "First user turn" },
      { role: "user", text: "Second consecutive user turn" },
      { role: "model", text: "Model reply" }
    ],
    "Latest user question"
  );

  assert.equal(contents[0].role, "user");
  for (let i = 1; i < contents.length; i++) {
    assert.notEqual(contents[i].role, contents[i - 1].role);
  }
  assert.equal(contents[contents.length - 1].role, "user");
});

test("Phase 4: Gemini client falls back cleanly when primary model returns 404 or 503", async () => {
  resetStoreForTests();
  const attemptedModels = [];

  const env = {
    GEMINI_API_KEY: "test_key",
    GEMINI_MODEL: "gemini-unavailable-preview",
    GEMINI_FALLBACK_MODEL: "gemini-2.5-flash",
    __geminiFetch: async (url, opts) => {
      const match = url.match(/models\/([^:]+):generateContent/);
      const model = decodeURIComponent(match[1]);
      attemptedModels.push(model);

      // Verify system instruction is separated from contents
      const body = JSON.parse(opts.body);
      assert.ok(body.systemInstruction?.parts?.[0]?.text.includes("CXRNER CENTRAL"));

      if (model === "gemini-unavailable-preview") {
        return new Response(
          JSON.stringify({ error: { status: "NOT_FOUND", message: "Model not found" } }),
          { status: 404 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Ответ от резервной модели CXRNER AI." }] } }]
        }),
        { status: 200 }
      );
    }
  };

  const reply = await generateReply("Привет! Какие условия роялти?", env, { userId: "881379104" });
  assert.equal(reply, "Ответ от резервной модели CXRNER AI.");
  assert.deepEqual(attemptedModels, ["gemini-unavailable-preview", "gemini-2.5-flash"]);
});

test("Phase 4: AI Assistant Telegram UI edits status message in-place and saves conversation memory", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const tgCalls = [];

  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_key",
    __geminiFetch: async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Роялти 70/30 в пользу артиста." }] } }]
        }),
        { status: 200 }
      ),
    __fetch: async (url, opts) => {
      const method = url.split("/").pop();
      const payload = opts?.body ? JSON.parse(opts.body) : {};
      tgCalls.push({ method, payload });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 105 } }), { status: 200 });
    }
  };

  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "Напомни процент роялти"
      }
    },
    env
  );

  assert.ok(tgCalls.some((c) => c.method === "sendMessage" && c.payload.text.includes("Обрабатываю запрос")));
  const finalEdit = tgCalls.find((c) => c.method === "editMessageText");
  assert.ok(finalEdit);
  assert.ok(finalEdit.payload.text.includes("70/30"));
  assert.equal(getSession("881379104").chatHistory.length, 2);
});
