import test from "node:test";
import assert from "node:assert/strict";

import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { listChannels, upsertChannelConfig } from "../src/services/channels.js";
import { listDraftsForUser, resetStoreForTests } from "../src/state/store.js";

const OWNER = 881379104;

function makeEnv(tgCalls, { failGetChat = false } = {}) {
  return {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: String(OWNER),
    OWNER_TELEGRAM_ID: String(OWNER),
    GEMINI_API_KEY: "test_gemini_key",
    __channelFetch: async () => new Response("<html></html>", { status: 200 }),
    __linkFetch: async (url) =>
      String(url).includes("itunes.apple.com")
        ? new Response(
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
          )
        : new Response("<html></html>", { status: 200 }),
    __geminiFetch: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "===HEADLINES===\n1. A\n2. B\n3. C\n===POST===\n<b>PANDEMXNIUM — TUBA HARDTEKK</b>\n\nТекст."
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
      if (failGetChat && method === "getChat") {
        return new Response(
          JSON.stringify({ ok: false, error_code: 403, description: "Forbidden: bot was kicked from the channel chat" }),
          { status: 403 }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 777, chat: { username: "cxrner_test" } } }),
        { status: 200 }
      );
    }
  };
}

const from = { id: OWNER, username: "kazumaiq" };
async function cb(env, data) {
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    { callback_query: { id: "q", from, message: { message_id: 1, chat: { id: OWNER } }, data } },
    env
  );
}
async function makeDraft(env) {
  await handleTelegramUpdate(
    {
      message: {
        chat: { id: OWNER },
        from,
        text: "https://music.apple.com/ru/album/tuba/12345678?i=87654321"
      }
    },
    env
  );
  return listDraftsForUser(String(OWNER))[0];
}
const sends = (calls, chat) =>
  calls.filter((c) => c.payload?.chat_id === chat && /^send(Message|Photo)$/.test(c.method));

test("Stage 11: default channel config has main + test with all required fields", async () => {
  resetStoreForTests();
  const env = makeEnv([]);
  const list = await listChannels(env, String(OWNER));
  const main = list.find((c) => c.id === "main");
  const tst = list.find((c) => c.id === "test");
  assert.equal(main.title, "CXRNER MUSIC");
  assert.equal(main.chatId, "@cxrnermusic");
  assert.equal(tst.title, "CXRNER TEST");
  assert.equal(tst.connectionStatus, "unconfigured");
  for (const c of [main, tst]) {
    for (const k of ["id", "title", "chatId", "type", "connectionStatus", "enabled", "addedAt"]) {
      assert.ok(k in c, `missing ${k}`);
    }
  }
});

test("Stage 11: duplicate chat_id between main and test is rejected; non-owner cannot mutate", async () => {
  resetStoreForTests();
  const env = makeEnv([]);
  await assert.rejects(() => upsertChannelConfig(env, String(OWNER), { id: "test", chatId: "@cxrnermusic" }));
  await assert.rejects(() => upsertChannelConfig(env, "1", { id: "test", chatId: "@cxrner_test" }));
  await upsertChannelConfig(env, String(OWNER), { id: "test", chatId: "@cxrner_test" });
  const tst = (await listChannels(env, String(OWNER))).find((c) => c.id === "test");
  assert.equal(tst.chatId, "@cxrner_test");
});

test("Stage 11: publishing to unconfigured test channel is blocked without any send", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = makeEnv(calls);
  const draft = await makeDraft(env);
  calls.length = 0;
  await cb(env, `cs:pub:ask:test:${draft.id}`);
  await cb(env, `cs:pub:ok:test:${draft.id}`);
  assert.equal(calls.filter((c) => /^send(Message|Photo)$/.test(c.method) && c.payload.chat_id === "@cxrner_test").length, 0);
  assert.equal(listDraftsForUser(String(OWNER))[0].status === "published", false);
});

test("Stage 11: full workflow test -> duplicate blocked -> mismatch guard -> main", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = makeEnv(calls);
  await upsertChannelConfig(env, String(OWNER), { id: "test", chatId: "@cxrner_test" });
  const draft = await makeDraft(env);

  await cb(env, `cs:ch:pick:test:${draft.id}`);
  // Mismatch guard: test is locked, main button must not publish
  calls.length = 0;
  await cb(env, `cs:pub:ask:main:${draft.id}`);
  await cb(env, `cs:pub:ok:main:${draft.id}`);
  assert.equal(sends(calls, "@cxrnermusic").length, 0, "main must not receive post while test is locked");

  // Confirm without ask must not publish
  await cb(env, `cs:pub:ok:test:${draft.id}`);
  assert.equal(sends(calls, "@cxrner_test").length, 0, "no publish without explicit confirmation step");

  await cb(env, `cs:pub:ask:test:${draft.id}`);
  await cb(env, `cs:pub:ok:test:${draft.id}`);
  assert.equal(sends(calls, "@cxrner_test").length, 1);

  // Duplicate to the same channel is blocked
  await cb(env, `cs:pub:ask:test:${draft.id}`);
  await cb(env, `cs:pub:ok:test:${draft.id}`);
  assert.equal(sends(calls, "@cxrner_test").length, 1, "duplicate send must be blocked");
  assert.equal(sends(calls, "@cxrnermusic").length, 0);
});

test("Stage 11: bot lacking access stops publication before send with diagnostic", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = makeEnv(calls, { failGetChat: true });
  await upsertChannelConfig(env, String(OWNER), { id: "test", chatId: "@cxrner_test" });
  const draft = await makeDraft(env);
  await cb(env, `cs:ch:pick:test:${draft.id}`);
  await cb(env, `cs:pub:ask:test:${draft.id}`);
  await cb(env, `cs:pub:ok:test:${draft.id}`);
  assert.equal(sends(calls, "@cxrner_test").length, 0);
});

test("Stage 11: Owner Panel channel management screens render for owner and are denied for others", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = makeEnv(calls);
  await cb(env, "own:ch");
  const edit = calls.filter((c) => c.method === "editMessageText").pop();
  assert.ok(edit, "own:ch must render");
  assert.match(edit.payload.text, /CXRNER TEST/);

  calls.length = 0;
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    { callback_query: { id: "x", from: { id: 5, username: "guest" }, message: { message_id: 1, chat: { id: 5 } }, data: "own:ch" } },
    env
  );
  assert.equal(calls.filter((c) => c.method === "editMessageText").length, 0);
});
