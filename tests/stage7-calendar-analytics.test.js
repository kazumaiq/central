import test from "node:test";
import assert from "node:assert/strict";

import { getCalendarDayEntry, THIRTY_DAY_PLAN } from "../src/services/calendar.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { listDraftsForUser, resetStoreForTests } from "../src/state/store.js";

test("Stage 7: 30-Day Content Calendar contains all 30 days with required fields and sends day to draft for approval", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();

  assert.equal(THIRTY_DAY_PLAN.length, 30);
  for (let d = 1; d <= 30; d++) {
    const entry = getCalendarDayEntry(d);
    assert.equal(entry.day, d);
    assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(entry.formatTitle);
    assert.ok(entry.theme);
    assert.ok(entry.goal);
    assert.ok(entry.audience);
    assert.ok(entry.readyText);
    assert.ok(entry.cta);
    assert.ok(entry.expectedResult);
  }

  const tgCalls = [];
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_key",
    __channelFetch: async () =>
      new Response(
        `<div class="tgme_channel_info_counter"><span class="counter_value">209</span><span class="counter_type">subscribers</span></div>`,
        { status: 200 }
      ),
    __geminiFetch: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "<b>1. Что сработало:</b> Пятничные дропы.\n<b>5. Следующий шаг:</b> Закрепить навигатор."
                  }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      ),
    __fetch: async (url, opts) => {
      tgCalls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 950 } }), { status: 200 });
    }
  };

  // Send Day 5 (Пятничный дроп) from Calendar to Drafts -> never auto-posts!
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cal_dr_5",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 950, chat: { id: 881379104 } },
        data: "cal:draft:5"
      }
    },
    env
  );

  assert.equal(listDraftsForUser("881379104").length, 1);
  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic"));

  // Generate Weekly Marketing Director AI Report
  resetSecurityStateForTests();
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "an_wk",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 950, chat: { id: 881379104 } },
        data: "an:weekly"
      }
    },
    env
  );

  const reportCall = tgCalls.filter((c) => c.method === "editMessageText").pop();
  assert.ok(reportCall.payload.text.includes("Еженедельный отчёт директора"));
  assert.ok(reportCall.payload.text.includes("Что сработало"));
});
