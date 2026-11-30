import test from "node:test";
import assert from "node:assert/strict";

import { collectAnalyticsSnapshot } from "../src/services/analytics.js";
import { DESIGN_TOOLS } from "../src/services/design.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { resetStoreForTests } from "../src/state/store.js";

test("Phase 7: Analytics honestly reports 'Нет данных' when DB is unconfigured instead of inventing numbers", async () => {
  resetStoreForTests();
  const snap = await collectAnalyticsSnapshot({});
  assert.equal(snap.dbConfigured, false);
  assert.equal(snap.totalArtists, "Нет данных");
  assert.equal(snap.totalReleases, "Нет данных");
  assert.equal(snap.newReleases, "Нет данных");
  assert.equal(snap.submissions, "Нет данных");
  assert.equal(snap.publishedPosts, "0");
});

test("Phase 7: Design Studio supports all 6 creative tools and generates prompts without paid image APIs", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();

  assert.deepEqual(Object.keys(DESIGN_TOOLS), [
    "cover",
    "visual",
    "prompt",
    "brand",
    "ads",
    "refs"
  ]);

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
          candidates: [
            {
              content: {
                parts: [{ text: "Concept 1: Dark Chrome Emblem\nPrompt: futuristic dark purple chrome emblem --ar 1:1" }]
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
      return new Response(JSON.stringify({ ok: true, result: { message_id: 401 } }), { status: 200 });
    }
  };

  await handleTelegramUpdate(
    {
      callback_query: {
        id: "ds_1",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 400, chat: { id: 881379104 } },
        data: "ds:new:cover"
      }
    },
    env
  );

  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "STAROX — Night Pulse, дрифт-фонк"
      }
    },
    env
  );

  const editCall = tgCalls.find((c) => c.method === "editMessageText");
  assert.ok(editCall);
  assert.ok(editCall.payload.text.includes("Dark Chrome Emblem"));
});
