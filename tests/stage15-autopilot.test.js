import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { buildBrandVoiceSystemPrompt } from "../src/ai/brand-voice.js";
import { buildLayeredContext } from "../src/ai/context.js";
import { CXRNER_KNOWLEDGE } from "../src/ai/label-knowledge.js";
import {
  AUTOPILOT_PLAYBOOK,
  pickNextAutopilotSlot,
  runAutopilotTick,
  shouldRunAutopilotAt
} from "../src/services/autopilot.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { getAutopilotConfig, listDraftsForUser, resetStoreForTests } from "../src/state/store.js";
import { handleTelegramUpdate } from "../src/telegram.js";

const OWNER = 881379104;
const from = { id: OWNER, username: "kazumaiq" };

function mkEnv(calls) {
  return {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: String(OWNER),
    OWNER_TELEGRAM_ID: String(OWNER),
    GEMINI_API_KEY: "test_key",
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
                      "1. 🚀 ВЫПУСТИ РЕЛИЗ НА 150+ ПЛОЩАДОК С CXRNER MUSIC",
                      "2. 🎵 РОЯЛТИ 70/30 БЕЗ ЭКСКЛЮЗИВА",
                      "3. ⚡ CXRNER MUSIC ОТКРЫТ ДЛЯ НОВЫХ АРТИСТОВ",
                      "===POST===",
                      "<b>🚀 ВЫПУСТИ РЕЛИЗ НА 150+ ПЛОЩАДОК С CXRNER MUSIC</b>",
                      "",
                      "280+ независимых артистов, 350+ релизов и честные условия 70/30 без эксклюзива.",
                      "",
                      '🌐 <a href="https://cxrnermusic.vercel.app/">Сайт и личный кабинет</a> · 📥 @moder_cxrner_bot'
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
      calls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 321, chat: { id: OWNER } } }),
        { status: 200 }
      );
    }
  };
}

test("Stage 15: verified CXRNER MUSIC knowledge (cxrnermusic.vercel.app) is embedded in AI prompts", async () => {
  assert.equal(CXRNER_KNOWLEDGE.websiteUrl, "https://cxrnermusic.vercel.app/");
  assert.equal(CXRNER_KNOWLEDGE.yandexLabelUrl, "https://music.yandex.ru/label/5978511");

  const brandPrompt = buildBrandVoiceSystemPrompt();
  assert.ok(brandPrompt.includes("https://cxrnermusic.vercel.app/"));
  assert.ok(brandPrompt.includes("900K+"));
  assert.ok(brandPrompt.includes("CXRNER LINK"));
  assert.ok(brandPrompt.includes("CXRNER DROP"));

  const sysPrompt = await buildLayeredContext("расскажи про наш лейбл", {}, { userId: String(OWNER) });
  assert.ok(sysPrompt.includes("https://cxrnermusic.vercel.app/"));
  assert.ok(sysPrompt.includes("@moder_cxrner_bot"));
});

test("Stage 15: autopilot scheduling and smart slot rotation respect day, frequency, focus, and anti-repeat", () => {
  const fridayNoonMsk = new Date("2026-12-04T09:00:00Z"); // Friday 09:00 UTC
  const wednesdayEveningMsk = new Date("2026-12-02T15:00:00Z"); // Wednesday 15:00 UTC

  assert.equal(shouldRunAutopilotAt({ enabled: false, frequency: "daily" }, fridayNoonMsk), false);
  assert.equal(shouldRunAutopilotAt({ enabled: true, frequency: "daily" }, fridayNoonMsk), true);
  assert.equal(shouldRunAutopilotAt({ enabled: true, frequency: "daily" }, wednesdayEveningMsk), false);
  assert.equal(shouldRunAutopilotAt({ enabled: true, frequency: "twice_daily" }, wednesdayEveningMsk), true);
  assert.equal(shouldRunAutopilotAt({ enabled: true, frequency: "3x_week" }, fridayNoonMsk), true);

  // On Friday picks Friday Drop spotlight
  const friSlot = pickNextAutopilotSlot({ focus: "balanced", recentSlotIds: [] }, fridayNoonMsk);
  assert.equal(friSlot.id, "friday_catalog_spotlight");

  // Respects focus=artists and avoids recently used slots
  const artSlot = pickNextAutopilotSlot({ focus: "artists", recentSlotIds: ["invite_7030"] }, wednesdayEveningMsk);
  assert.equal(artSlot.goal, "artists");
  assert.notEqual(artSlot.id, "invite_7030");
  assert.ok(AUTOPILOT_PLAYBOOK.length >= 10);
});

test("Stage 15: Worker scheduled() sends proposal ONLY to Owner for approval — NEVER publishes to channel directly", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = mkEnv(calls);

  // Trigger Worker scheduled() at 09:00 UTC (12:00 MSK)
  await worker.scheduled({ scheduledTime: new Date("2026-12-02T09:00:00Z").getTime() }, env, null);

  // Must send ONLY to Owner DM, NEVER to @cxrnermusic or any channel
  const channelSends = calls.filter(
    (c) => /^send(Message|Photo)$/.test(c.method) && String(c.payload?.chat_id) !== String(OWNER)
  );
  assert.equal(channelSends.length, 0, "Autopilot must NEVER publish directly to a channel");

  const ownerMsg = calls.find((c) => c.method === "sendMessage" && String(c.payload?.chat_id) === String(OWNER));
  assert.ok(ownerMsg, "Owner must receive the draft proposal");
  assert.ok(ownerMsg.payload.text.includes("cxrnermusic.vercel.app"));

  const btns = ownerMsg.payload.reply_markup.inline_keyboard.flat();
  assert.ok(btns.some((b) => b.callback_data.startsWith("cs:pub:ask:main:")));
  assert.ok(btns.some((b) => b.callback_data.startsWith("cs:pub:ask:test:")));
  assert.ok(btns.some((b) => b.callback_data.startsWith("ap:skip:")));

  const drafts = listDraftsForUser(String(OWNER));
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].source, "autopilot");

  // Second tick within 5 hours is skipped by anti-spam guard
  const second = await runAutopilotTick(env, { scheduledTime: new Date("2026-12-02T09:30:00Z").getTime() });
  assert.equal(second.skipped, true);
});

test("Stage 15: Owner can control autopilot (toggle, frequency, focus, trigger now); non-owners are blocked", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = mkEnv(calls);

  const cb = async (data, user = from) => {
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      { callback_query: { id: "q", from: user, message: { message_id: 1, chat: { id: user.id } }, data } },
      env
    );
  };

  await cb("ap:home");
  assert.ok(calls.find((c) => c.method === "editMessageText").payload.text.includes("Автопилот контента"));

  await cb("ap:toggle");
  assert.equal(getAutopilotConfig().enabled, false);
  await cb("ap:toggle");
  assert.equal(getAutopilotConfig().enabled, true);

  await cb("ap:freq");
  assert.equal(getAutopilotConfig().frequency, "twice_daily");

  await cb("ap:focus");
  assert.equal(getAutopilotConfig().focus, "artists");

  calls.length = 0;
  await cb("ap:now");
  assert.ok(calls.some((c) => c.method === "sendMessage" && String(c.payload.chat_id) === String(OWNER)));

  // Non-owner cannot access ap:home
  calls.length = 0;
  await cb("ap:home", { id: 999, username: "guest" });
  assert.equal(calls.filter((c) => c.method === "editMessageText").length, 0);
});


import { IsolatedPostgrestClient } from "../src/db/base-client.js";
import { CxrnerDatabaseAdapter } from "../src/db/cxrner-adapter.js";

test("Stage 15: Supabase client supports modern sb_secret_ keys (no Bearer) and legacy JWT keys (with Bearer) + HTTP 400 fallback", async () => {
  const seenHeaders = [];
  const modern = new IsolatedPostgrestClient({
    projectCode: "cxrner",
    label: "CXRNER",
    url: "https://example.supabase.co",
    key: "sb_secret_test_key_12345",
    allowedTables: ["cxrner_forms"],
    fetchImpl: async (_url, opts) => {
      seenHeaders.push(opts.headers);
      return new Response(JSON.stringify([{ id: "1" }]), { status: 200 });
    }
  });
  await modern.select("cxrner_forms", { select: "*", limit: "5" });
  assert.equal(seenHeaders[0].apikey, "sb_secret_test_key_12345");
  assert.equal(seenHeaders[0].authorization, undefined, "sb_secret_ key must NOT send Authorization: Bearer");

  const legacy = new IsolatedPostgrestClient({
    projectCode: "cxrner",
    label: "CXRNER",
    url: "https://example.supabase.co",
    key: "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig123",
    allowedTables: ["cxrner_forms"],
    fetchImpl: async (_url, opts) => {
      seenHeaders.push(opts.headers);
      return new Response(JSON.stringify([{ id: "1" }]), { status: 200 });
    }
  });
  await legacy.select("cxrner_forms", { select: "*", limit: "5" });
  assert.ok(seenHeaders[1].authorization?.startsWith("Bearer eyJ"));

  // HTTP 400 fallback when order column does not exist
  let attempts = 0;
  const adapter = new CxrnerDatabaseAdapter({
    CXRNER_SUPABASE_URL: "https://example.supabase.co",
    CXRNER_SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_key_12345",
    __supabaseFetch: async (url) => {
      attempts++;
      if (String(url).includes("order=")) {
        return new Response(JSON.stringify({ message: "column created_at does not exist" }), { status: 400 });
      }
      return new Response(JSON.stringify([{ id: "r1", artist: "Neimeks", title: "Track" }]), { status: 200 });
    }
  });
  const rows = await adapter.safeSelect("cxrner_forms", { select: "*", order: "created_at.desc", limit: "10" });
  assert.equal(attempts, 2);
  assert.equal(rows.length, 1);
});
