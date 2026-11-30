import test from "node:test";
import assert from "node:assert/strict";

import { generateReply } from "../src/ai/gemini.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { growthHubKeyboard } from "../src/ui/keyboards.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import {
  listDraftsForUser,
  listPublishedPosts,
  resetStoreForTests,
  updateSettings
} from "../src/state/store.js";

test("Stage 8 Readiness Criteria E2E: Link -> Post -> Edit -> Preview -> Confirm -> Publish to @cxrnermusic -> Post URL Report -> Artist Acquisition -> 30-Day Plan", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();

  const tgCalls = [];
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104",
    OWNER_TELEGRAM_ID: "881379104",
    GEMINI_API_KEY: "test_gemini_key",
    __channelFetch: async () =>
      new Response(
        `<div class="tgme_channel_info_counter"><span class="counter_value">209</span><span class="counter_type">subscribers</span></div>`,
        { status: 200 }
      ),
    __linkFetch: async (url) => {
      if (String(url).includes("itunes.apple.com")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                wrapperType: "track",
                artistName: "Pandemxnium",
                trackName: "Tuba Hardtekk",
                primaryGenreName: "Hardtekk",
                releaseDate: "2026-11-16T00:00:00Z",
                artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg"
              }
            ]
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
                      "1. ⚡ PANDEMXNIUM — TUBA HARDTEKK",
                      "2. 🔥 НОВЫЙ ХАРДТЕКК ДРОП НА CXRNER MUSIC",
                      "3. 🎧 TUBA HARDTEKK УЖЕ В СЕТИ",
                      "===POST===",
                      "<b>⚡ PANDEMXNIUM — TUBA HARDTEKK</b>",
                      "",
                      "Жёсткий андеграунд-рейв с пробивной бочкой.",
                      "",
                      "🔗 <a href=\"https://music.apple.com/ru/album/tuba/12345678?i=87654321\">Слушать релиз</a>"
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
            message_id: 645,
            chat: { username: "cxrnermusic" }
          }
        }),
        { status: 200 }
      );
    }
  };

  // Criteria 1 & 2: Send Apple Music link -> receive formatted post with high-res cover & 3 headlines
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "https://music.apple.com/ru/album/tuba/12345678?i=87654321"
      }
    },
    env
  );

  let draft = listDraftsForUser("881379104")[0];
  assert.ok(draft);
  assert.equal(draft.coverUrl, "https://is1-ssl.mzstatic.com/image/thumb/1000x1000bb.jpg");

  // Criterion 3: Edit text + change link + switch headline design
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "r_edt",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 645, chat: { id: 881379104 } },
        data: `cs:edt:${draft.id}`
      }
    },
    env
  );
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: 881379104 },
        from: { id: 881379104, username: "kazumaiq" },
        text: "=<b>⚡ PANDEMXNIUM — TUBA HARDTEKK</b>\n\nОбновлённый авторский текст владельца.\n\n🔗 <a href=\"https://cxrnermusic.com/link/tuba\">CXRNER LINK</a>"
      }
    },
    env
  );
  draft = listDraftsForUser("881379104")[0];
  assert.ok(draft.text.includes("Обновлённый авторский текст владельца"));

  // Criterion 4: Preview with cover image (sends sendPhoto preview to owner chat)
  resetSecurityStateForTests();
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "r_prv",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 645, chat: { id: 881379104 } },
        data: `cs:prv:${draft.id}`
      }
    },
    env
  );
  assert.ok(tgCalls.some((c) => c.method === "sendPhoto" && c.payload.chat_id === 881379104));

  // Criteria 5, 6, 7: Confirm -> Publish to @cxrnermusic -> Receive direct post URL report
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "r_ask",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 645, chat: { id: 881379104 } },
        data: `cs:pub:ask:${draft.id}`
      }
    },
    env
  );

  resetSecurityStateForTests();
  tgCalls.length = 0;
  await handleTelegramUpdate(
    {
      callback_query: {
        id: "r_ok",
        from: { id: 881379104, username: "kazumaiq" },
        message: { message_id: 645, chat: { id: 881379104 } },
        data: `cs:pub:ok:${draft.id}`
      }
    },
    env
  );
  assert.ok(tgCalls.some((c) => c.method === "sendPhoto" && c.payload.chat_id === "@cxrnermusic"));
  assert.equal(listPublishedPosts()[0].postUrl, "https://t.me/cxrnermusic/645");

  // Criteria 8 & 9: Artist Acquisition recommendations & 30-day Content Calendar navigation
  const growthKb = growthHubKeyboard();
  for (const row of growthKb.inline_keyboard) {
    for (const b of row) {
      assert.ok(new TextEncoder().encode(b.callback_data).length <= 64);
    }
  }

  for (const route of ["gr:acq", "gr:acq:scripts", "gr:acq:ref", "gr:strat", "gr:eff", "cal:home", "cal:wk:2", "cal:day:17", "cs:formats:0", "cs:formats:1", "cs:history"]) {
    resetSecurityStateForTests();
    tgCalls.length = 0;
    await handleTelegramUpdate(
      {
        callback_query: {
          id: `r_${route}`,
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 645, chat: { id: 881379104 } },
          data: route
        }
      },
      env
    );
    assert.ok(tgCalls.some((c) => c.method === "editMessageText"), `Failed route ${route}`);
  }
});

test("Stage 8: Switchable OpenRouter provider works cleanly when selected", async () => {
  resetStoreForTests();
  updateSettings({ aiProvider: "openrouter" });

  const reply = await generateReply(
    "Дай идею для Sample Battle",
    {
      OPENROUTER_API_KEY: "or_test_key",
      __openRouterFetch: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "Ответ через OpenRouter: 1 сэмпл — 48 часов." } }]
          }),
          { status: 200 }
        )
    },
    { userId: "881379104" }
  );

  assert.equal(reply, "Ответ через OpenRouter: 1 сэмпл — 48 часов.");
});
