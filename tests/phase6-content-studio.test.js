import test from "node:test";
import assert from "node:assert/strict";

import { POST_TEMPLATES } from "../src/services/content.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { listDraftsForUser, resetStoreForTests, updateSettings } from "../src/state/store.js";

test("Phase 6: Content Studio includes all 10 required CXRNER post formats", () => {
  const keys = Object.keys(POST_TEMPLATES);
  assert.deepEqual(keys, [
    "release",
    "friday",
    "congrats",
    "weekly",
    "news",
    "promo",
    "announce",
    "contest",
    "sample_battle",
    "demo_battle"
  ]);
});

test("Phase 6: Content Studio enforces Preview Workflow and NEVER publishes without explicit Owner confirmation", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  updateSettings({ channelId: "@cxrnermusic_test_channel" });

  const tgCalls = [];
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104,333444555",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_key",
    __geminiFetch: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: "🔥 NEIMEKS — THE SADNESS OF REALITY\n\nУже на всех площадках!\n\n#CXRNERMUSIC" }]
              }
            }
          ]
        }),
        { status: 200 }
      ),
    __fetch: async (url, opts) => {
      const method = url.split("/").pop();
      const payload = opts?.body ? JSON.parse(opts.body) : {};
      tgCalls.push({ method, payload });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 301 } }), { status: 200 });
    }
  };

  // Step 1: Select "Анонс релиза"
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cs_1",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 300, chat: { id: 881379104 } },
        data: "cs:new:release"
      }
    },
    env
  );

  // Step 2: Send release brief -> generates draft and displays Preview buttons, does NOT post to channel!
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "Neimeks — The Sadness of Reality, дарк-фонк, вышел сегодня"
      }
    },
    env
  );

  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic_test_channel"));
  const drafts = listDraftsForUser("881379104");
  assert.equal(drafts.length, 1);
  const draftId = drafts[0].id;

  const previewEdit = tgCalls.find((c) => c.method === "editMessageText");
  const btnLabels = previewEdit.payload.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(btnLabels.includes("👁 Предпросмотр"));
  assert.ok(btnLabels.includes("✏️ Редактировать"));
  assert.ok(btnLabels.includes("🔄 Перегенерировать"));
  assert.ok(btnLabels.includes("📋 Копировать"));
  assert.ok(btnLabels.includes("📤 Опубликовать"));
  assert.ok(btnLabels.includes("❌ Отменить"));

  // Step 3: Non-owner admin tries to publish -> BLOCKED!
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cs_non_owner",
        from: { id: 333444555, username: "editor" },
        message: { message_id: 301, chat: { id: 333444555 } },
        data: `cs:pub:ok:${draftId}`
      }
    },
    env
  );
  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic_test_channel"));

  // Step 4: Owner clicks "📤 Опубликовать" -> shows Confirmation Screen, STILL does not post yet!
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cs_ask_pub",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 301, chat: { id: 881379104 } },
        data: `cs:pub:ask:${draftId}`
      }
    },
    env
  );
  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic_test_channel"));
  assert.ok(tgCalls.find((c) => c.method === "editMessageText").payload.text.includes("Подтверждение публикации"));

  // Step 5: Owner explicitly clicks "✅ Подтвердить публикацию" -> publishes ONCE; second click is idempotent!
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cs_ok_pub_1",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 301, chat: { id: 881379104 } },
        data: `cs:pub:ok:${draftId}`
      }
    },
    env
  );
  const channelPosts = tgCalls.filter((c) => c.payload?.chat_id === "@cxrnermusic_test_channel");
  assert.equal(channelPosts.length, 1);

  // Duplicate tap after lock window should still be blocked by idempotency + draft.status === "published"
  resetSecurityStateForTests();
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cs_ok_pub_2",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 301, chat: { id: 881379104 } },
        data: `cs:pub:ok:${draftId}`
      }
    },
    env
  );
  assert.equal(tgCalls.filter((c) => c.payload?.chat_id === "@cxrnermusic_test_channel").length, 0);
});
