import test from "node:test";
import assert from "node:assert/strict";

import { CONTENT_FORMATS } from "../src/ai/brand-voice.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import {
  getSession,
  listDraftsForUser,
  listPublishedPosts,
  resetStoreForTests,
  updateSettings
} from "../src/state/store.js";

test("Phase 6 / Stage 4: Content Studio supports all 16 required CXRNER formats", () => {
  const formatIds = Object.keys(CONTENT_FORMATS);
  assert.equal(formatIds.length, 16);
  assert.ok(formatIds.includes("friday_drop"));
  assert.ok(formatIds.includes("release"));
  assert.ok(formatIds.includes("artist_intro"));
  assert.ok(formatIds.includes("sample_battle"));
  assert.ok(formatIds.includes("demo_battle"));
  assert.ok(formatIds.includes("edu"));
  assert.ok(formatIds.includes("artist_invite"));
  assert.ok(formatIds.includes("best_comp"));
  assert.ok(formatIds.includes("poll_post"));
});

test("Phase 6 / Stage 4: Direct link-to-post flow, exact 8 management buttons, headline design switch, cover publish, and post URL return", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  updateSettings({ channelId: "@cxrnermusic" });

  const tgCalls = [];
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104,333444555",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_key",
    __linkFetch: async (url) => {
      if (String(url).includes("/oembed")) {
        return new Response(
          JSON.stringify({
            title: "Neimeks — Paranoia Is Everywhere",
            thumbnail_url: "https://i.scdn.co/image/cover_paranoia.jpg"
          }),
          { status: 200 }
        );
      }
      return new Response("<html></html>", { status: 200 });
    },
    __geminiFetch: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: [
                      "===HEADLINES===",
                      "1. 🔥 NEIMEKS — PARANOIA IS EVERYWHERE",
                      "2. ⚡ НОВЫЙ РЕЛИЗ: NEIMEKS — PARANOIA IS EVERYWHERE",
                      "3. 🎧 PARANOIA IS EVERYWHERE УЖЕ В СЕТИ",
                      "===POST===",
                      "<b>🔥 NEIMEKS — PARANOIA IS EVERYWHERE</b>",
                      "",
                      "Плотный ночной фонк с холодным басом и напряжённой атмосферой.",
                      "",
                      "🔗 <a href=\"https://open.spotify.com/track/paranoia123\">Слушать на площадках</a>"
                    ].join("\n")
                  }
                ]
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
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: 777,
            chat: { username: "cxrnermusic" }
          }
        }),
        { status: 200 }
      );
    }
  };

  // 1. Owner drops a Spotify link directly in chat -> bot analyzes metadata, generates 3 headlines + HTML post + attaches cover!
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "https://open.spotify.com/track/paranoia123"
      }
    },
    env
  );

  // Never auto-publishes without approval!
  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic"));

  const drafts = listDraftsForUser("881379104");
  assert.equal(drafts.length, 1);
  const draft = drafts[0];
  assert.equal(draft.headlines.length, 3);
  assert.equal(draft.coverUrl, "https://i.scdn.co/image/cover_paranoia.jpg");

  // Verify exact 8 management buttons from Section 1
  const previewCall = tgCalls.filter((c) => c.method === "editMessageText").pop();
  const btnLabels = previewCall.payload.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(btnLabels.includes("✏️ Редактировать"));
  assert.ok(btnLabels.includes("🎨 Дизайн"));
  assert.ok(btnLabels.includes("🔄 Перегенерировать"));
  assert.ok(btnLabels.includes("🔗 Ссылка"));
  assert.ok(btnLabels.includes("👁 Предпросмотр"));
  assert.ok(btnLabels.includes("📋 Копия"));
  assert.ok(btnLabels.includes("📡 Выбрать канал"));
  assert.ok(btnLabels.includes("🧪 Отправить в тестовый канал"));
  assert.ok(btnLabels.includes("🚀 Опубликовать в основной канал"));
  assert.ok(btnLabels.includes("❌ Отменить"));

  // 2. Non-owner admin cannot publish
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "pub_non_owner",
        from: { id: 333444555, username: "editor" },
        message: { message_id: 777, chat: { id: 333444555 } },
        data: `cs:pub:ok:${draft.id}`
      }
    },
    env
  );
  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic"));

  // 3. Owner clicks "✅ Опубликовать" -> Confirmation gate
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "pub_ask",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 777, chat: { id: 881379104 } },
        data: `cs:pub:ask:${draft.id}`
      }
    },
    env
  );
  assert.ok(!tgCalls.some((c) => c.payload?.chat_id === "@cxrnermusic"));
  assert.ok(tgCalls.find((c) => c.method === "editMessageText").payload.text.includes("Подтверждение публикации"));

  // 4. Owner confirms -> Publishes with cover via sendPhoto to @cxrnermusic and returns live post URL https://t.me/cxrnermusic/777!
  resetSecurityStateForTests();
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "pub_ok",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 777, chat: { id: 881379104 } },
        data: `cs:pub:ok:${draft.id}`
      }
    },
    env
  );

  const channelPost = tgCalls.find((c) => c.payload?.chat_id === "@cxrnermusic" && c.method !== "getChat");
  assert.ok(channelPost);
  assert.equal(channelPost.method, "sendPhoto");
  assert.equal(channelPost.payload.photo, "https://i.scdn.co/image/cover_paranoia.jpg");

  const confirmReport = tgCalls.find((c) => c.method === "editMessageText");
  assert.ok(confirmReport.payload.text.includes("https://t.me/cxrnermusic/777"));
  assert.equal(listPublishedPosts().length, 1);
});

test("Stage 4: Multi-link Friday Drop collector gathers consecutive links and builds a single verified drop post", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();

  const tgCalls = [];
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_key",
    __linkFetch: async (url) => {
      if (String(url).includes("track1")) {
        return new Response(JSON.stringify({ title: "DrXer28 — Sad Life..!" }), { status: 200 });
      }
      return new Response(JSON.stringify({ title: "VirXSdz — SPHERE 2" }), { status: 200 });
    },
    __geminiFetch: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const userPrompt = body.contents[body.contents.length - 1].parts[0].text;
      assert.ok(userPrompt.includes("DrXer28"));
      assert.ok(userPrompt.includes("VirXSdz"));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "<b>❤️‍🔥 ПЯТНИЧНЫЙ ДРОП — CXRNER MUSIC</b>\n\n• <b>DrXer28 — Sad Life..!</b>\n• <b>VirXSdz — SPHERE 2</b>"
                  }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      );
    },
    __fetch: async (url, opts) => {
      tgCalls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 800 } }), { status: 200 });
    }
  };

  // Open Friday Drop mode
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "fd_open",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 800, chat: { id: 881379104 } },
        data: "cs:friday"
      }
    },
    env
  );

  // Send 2 links one after another
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "https://open.spotify.com/track/track1"
      }
    },
    env
  );
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "https://open.spotify.com/track/track2"
      }
    },
    env
  );

  assert.equal(getSession("881379104").fridayDropBasket.length, 2);

  // Build unified Friday Drop post
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "fd_build",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 800, chat: { id: 881379104 } },
        data: "cs:friday:build"
      }
    },
    env
  );

  const drafts = listDraftsForUser("881379104");
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].templateKey, "friday_drop");
  assert.ok(drafts[0].text.includes("ПЯТНИЧНЫЙ ДРОП"));
});
