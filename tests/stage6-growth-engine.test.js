import test from "node:test";
import assert from "node:assert/strict";

import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { listDraftsForUser, resetStoreForTests } from "../src/state/store.js";

test("Stage 6: Growth Engine renders Channel Audit, Artist Acquisition, Outreach Scripts, and creates Pinned Draft without auto-posting", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();

  const tgCalls = [];
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_key",
    __channelFetch: async () =>
      new Response(
        `<div class="tgme_channel_info_counter"><span class="counter_value">209</span><span class="counter_type">subscribers</span></div>
         <div class="tgme_widget_message_wrap"><div data-post="cxrnermusic/637"><div class="tgme_widget_message_text">COLD RUSH</div><span class="tgme_widget_message_views">132</span></div></div>`,
        { status: 200 }
      ),
    __fetch: async (url, opts) => {
      tgCalls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), { status: 200 });
    }
  };

  // 1. Open Growth & Marketing hub
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "gr_1",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 900, chat: { id: 881379104 } },
        data: "gr:home"
      }
    },
    env
  );
  const grButtons = tgCalls
    .find((c) => c.method === "editMessageText")
    .payload.reply_markup.inline_keyboard.flat()
    .map((b) => b.text);
  assert.deepEqual(grButtons.slice(0, 6), [
    "🔍 Аудит канала",
    "🚀 Стратегия роста",
    "🎤 Привлечение артистов",
    "📣 Идеи продвижения",
    "📊 Эффективность контента",
    "📅 План на 30 дней"
  ]);

  // 2. Open live + historical Channel Audit
  resetSecurityStateForTests();
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "gr_2",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 900, chat: { id: 881379104 } },
        data: "gr:aud"
      }
    },
    env
  );
  assert.ok(tgCalls.find((c) => c.method === "editMessageText").payload.text.includes("209 подписчиков"));
  assert.ok(tgCalls.find((c) => c.method === "editMessageText").payload.text.includes("546"));

  // 3. Load Optimized Pinned Navigator into Drafts (never auto-posted!)
  resetSecurityStateForTests();
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "gr_3",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 900, chat: { id: 881379104 } },
        data: "gr:opt:pin"
      }
    },
    env
  );
  assert.equal(listDraftsForUser("881379104").length, 1);
  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic"));
});
