import test from "node:test";
import assert from "node:assert/strict";

import { calculateRoyaltySplit, fetchLabelStatsSummary, searchCxrnerCatalog } from "../src/services/cxrner.js";
import { addPersonalItem, listPersonalItems } from "../src/services/personal.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { resetStoreForTests } from "../src/state/store.js";

test("Phase 5: Deterministic 70/30 royalty split math & CXRNER DB real schema normalization", async () => {
  const split = calculateRoyaltySplit("100 000 ₽");
  assert.ok(split);
  assert.equal(split.artistShare, 70000);
  assert.equal(split.labelShare, 30000);

  // Mock Supabase REST endpoints matching real kazumaiq/cxrnermusic schema
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/rest/v1/artists_config")) {
      return new Response(
        JSON.stringify([
          {
            items: [
              { name: "Neimeks", listeners: "312 400", genres: ["Phonk", "Electronic"] },
              { name: "Cerrera D'Ark", listeners: "77 254", genres: ["Dark", "Electronic"] }
            ]
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes("/rest/v1/cxrner_forms")) {
      return new Response(
        JSON.stringify([
          {
            id: "f1",
            artist_name: "Neimeks",
            track_name: "The Sadness of Reality",
            genre: "Phonk",
            status: "approved",
            upc: "5063123456789",
            created_at: new Date().toISOString()
          },
          {
            id: "f2",
            artists: "STAROX",
            title: "Night Pulse",
            genre: "Drift Phonk",
            status: "pending",
            upc: "",
            created_at: new Date().toISOString()
          }
        ]),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  try {
    const env = {
      CXRNER_SUPABASE_URL: "https://mock-cxrner.supabase.co",
      CXRNER_SUPABASE_SERVICE_ROLE_KEY: "service_key_cxrner"
    };

    const stats = await fetchLabelStatsSummary(env);
    assert.equal(stats.configured, true);
    assert.equal(stats.artistsCount, 2);
    assert.equal(stats.totalItems, 2);
    assert.equal(stats.approvedCount, 1);
    assert.equal(stats.pendingCount, 1);
    assert.equal(stats.withUpcCount, 1);

    // Search by UPC and Cyrillic/apostrophe artist name
    const upcSearch = await searchCxrnerCatalog("5063123456789", env);
    assert.equal(upcSearch.releases.length, 1);
    assert.equal(upcSearch.releases[0].title, "The Sadness of Reality");

    const artistSearch = await searchCxrnerCatalog("Cerrera D'Ark", env);
    assert.equal(artistSearch.artists.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Phase 5: Strict data isolation — Personal Workspace allows Owner 881379104 and rejects non-owners", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();

  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: "881379104,777888999",
    OWNER_TELEGRAM_ID: "881379104",
    __fetch: async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 200 } }), { status: 200 })
  };

  // Service-level defense in depth: non-owner admin throws OWNER_ONLY
  await assert.rejects(() => addPersonalItem("777888999", env, { category: "tasks", title: "Hack" }));
  await assert.rejects(() => listPersonalItems("777888999", env));

  // Owner succeeds
  await addPersonalItem("881379104", env, {
    category: "projects",
    title: "CXRNER Q4 Label Showcase",
    details: "Подготовить лайнап резидентов"
  });
  const ownerList = await listPersonalItems("881379104", env, "projects");
  assert.equal(ownerList.items.length, 1);
  assert.equal(ownerList.items[0].title, "CXRNER Q4 Label Showcase");

  // Callback route tampering check for non-owner admin
  const tgCalls = [];
  env.__fetch = async (url, opts) => {
    tgCalls.push({ method: url.split("/").pop(), payload: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 201 } }), { status: 200 });
  };

  await handleTelegramUpdate(
    {
      callback_query: {
        id: "cb_pw_block",
        from: { id: 777888999, username: "other_admin" },
        message: { message_id: 12, chat: { id: 777888999 } },
        data: "pw:home"
      }
    },
    env
  );
  assert.equal(tgCalls[0].method, "answerCallbackQuery");
  assert.equal(tgCalls[0].payload.show_alert, true);
});
