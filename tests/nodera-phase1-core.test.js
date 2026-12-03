import test from "node:test";
import assert from "node:assert/strict";

import { createMigratedLocalD1 } from "./helpers/local-d1.js";
import { resolveWorkspaceContext } from "../src/core/context.js";
import { decryptWorkspaceSecret, encryptWorkspaceSecret } from "../src/core/crypto.js";
import { NODERA_PLATFORM_TABLES, NoderaPlatformRepository } from "../src/core/nodera-db.js";
import { assertWorkspacePermission, hasWorkspacePermission } from "../src/core/rbac.js";
import {
  approveManualPaymentByOwner,
  createManualPaymentRequest,
  evaluateWorkspaceSubscription,
  startFreeTrial,
  suspendSubscriptionByOwner
} from "../src/core/subscriptions.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";

const OWNER_ID = "881379104";

test("NODERA Phase 1: all 3 D1 migrations apply cleanly with 23 tables, indexes, and private ws_cxrner seed", async () => {
  const { d1, appliedMigrations } = createMigratedLocalD1("migrations_nodera");
  try {
    assert.equal(appliedMigrations.length, 3);
    assert.equal(NODERA_PLATFORM_TABLES.length, 23);

    for (const tbl of NODERA_PLATFORM_TABLES) {
      const row = await d1
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .bind(tbl)
        .first();
      assert.ok(row, `Table ${tbl} must exist`);
    }

    const wsCxrner = await d1.prepare("SELECT * FROM workspaces WHERE id = 'ws_cxrner'").first();
    assert.equal(wsCxrner.name, "CXRNER MUSIC");
    const cxInteg = await d1
      .prepare("SELECT * FROM integrations WHERE workspace_id = 'ws_cxrner' AND provider = 'cxrner_ecosystem'")
      .first();
    assert.equal(cxInteg.status, "connected");
  } finally {
    d1.close?.();
  }
});

test("NODERA Phase 1: two independent users get isolated workspaces — cross-tenant access & CXRNER leakage blocked", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const env = {
      NODERA_DB: d1,
      OWNER_TELEGRAM_ID: OWNER_ID,
      NODERA_ENCRYPTION_KEY: "super-strong-master-key-v1-for-tests"
    };
    const platform = new NoderaPlatformRepository(d1, env);

    // User A & User B register independently
    const userA = await platform.upsertUser({ telegramId: "100001", username: "alice", firstName: "Alice" });
    const wsA = await platform.createWorkspace({
      ownerUserId: userA.id,
      name: "Alice Media",
      projectType: "media",
      description: "Tech news channel"
    });

    const userB = await platform.upsertUser({ telegramId: "200002", username: "bob", firstName: "Bob" });
    const wsB = await platform.createWorkspace({
      ownerUserId: userB.id,
      name: "Bob Store",
      projectType: "online_store",
      description: "Sneakers shop"
    });

    assert.notEqual(wsA.id, wsB.id);

    const ctxA = await resolveWorkspaceContext(env, { id: "100001", username: "alice" });
    const ctxB = await resolveWorkspaceContext(env, { id: "200002", username: "bob" });
    assert.equal(ctxA.workspace.id, wsA.id);
    assert.equal(ctxB.workspace.id, wsB.id);
    assert.equal(ctxA.role, "owner");
    assert.equal(ctxB.role, "owner");

    // Workspace A creates private data: task, memory, draft, channel
    const taskA = await ctxA.repo.createTask({ title: "Alice Secret Launch" });
    const memA = await ctxA.repo.addMemory({ category: "business_knowledge", title: "Pricing", content: "Secret margin 40%" });
    const draftA = await ctxA.repo.createDraft({ authorUserId: userA.id, currentText: "<b>Alice Exclusive</b>" });
    await ctxA.repo.upsertChannel({ channelKey: "main", title: "Alice Channel", chatId: "@alice_ch", channelType: "production" });

    // Workspace B CANNOT read or delete any of Workspace A's records even when knowing exact IDs
    assert.equal(await ctxB.repo.getTaskById(taskA.id), null);
    assert.equal(await ctxB.repo.deleteTask(taskA.id), false);
    assert.equal(await ctxB.repo.getMemoryById(memA.id), null);
    assert.equal(await ctxB.repo.deleteMemory(memA.id), false);
    assert.equal(await ctxB.repo.getDraftById(draftA.id), null);
    assert.equal((await ctxB.repo.listChannels()).length, 0);

    // Neither Alice nor Bob has access to private CXRNER ecosystem connector
    assert.equal(await ctxA.repo.hasIntegrationProvider("cxrner_ecosystem"), false);
    assert.equal(await ctxB.repo.hasIntegrationProvider("cxrner_ecosystem"), false);
    const ctxOwner = await resolveWorkspaceContext(env, { id: OWNER_ID, username: "kazumaiq" });
    assert.equal(await ctxOwner.repo.hasIntegrationProvider("cxrner_ecosystem"), true);

    // RBAC checks
    assert.equal(hasWorkspacePermission("viewer", "content:publish_prod"), false);
    assert.equal(hasWorkspacePermission("editor", "content:publish_prod"), false);
    assert.equal(hasWorkspacePermission("editor", "content:publish_test"), true);
    assert.throws(() => assertWorkspacePermission({ workspace: wsA, role: "viewer" }, "content:edit"));
  } finally {
    d1.close?.();
  }
});

test("NODERA Phase 1: AES-256-GCM secret vault supports encryption, rotation, revocation, and rejects cross-workspace AAD transplant", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const envV1 = { NODERA_DB: d1, NODERA_ENCRYPTION_KEY: "master-key-version-1" };
    const platform = new NoderaPlatformRepository(d1, envV1);
    const u1 = await platform.upsertUser({ telegramId: "300003", username: "u1" });
    const ws1 = await platform.createWorkspace({ ownerUserId: u1.id, name: "Shop 1" });
    const repo1 = platform.forWorkspace(ws1.id);

    const integ = await repo1.createIntegration({ provider: "openrouter", label: "Customer OpenRouter", status: "connected" });
    await repo1.saveEncryptedSecret({ integrationId: integ.id, secretName: "api_key", plaintext: "sk-or-secret-999" });

    // Stored value must NEVER be plaintext
    const rawRow = await d1.prepare("SELECT * FROM integration_secrets WHERE integration_id = ?").bind(integ.id).first();
    assert.ok(!rawRow.ciphertext_b64.includes("sk-or-secret-999"));

    // Decrypt works with v1 key
    const plain1 = await repo1.readDecryptedSecret({ integrationId: integ.id, secretName: "api_key" });
    assert.equal(plain1, "sk-or-secret-999");

    // Key rotation: new primary key + old key in NODERA_ENCRYPTION_KEY_PREV still decrypts smoothly
    const envRotated = {
      NODERA_DB: d1,
      NODERA_ENCRYPTION_KEY: "master-key-version-2",
      NODERA_ENCRYPTION_KEY_PREV: "master-key-version-1"
    };
    const repoRotated = new NoderaPlatformRepository(d1, envRotated).forWorkspace(ws1.id);
    assert.equal(await repoRotated.readDecryptedSecret({ integrationId: integ.id, secretName: "api_key" }), "sk-or-secret-999");

    // Cross-workspace AAD transplant MUST fail cryptographically
    await assert.rejects(() =>
      decryptWorkspaceSecret(envV1, {
        workspaceId: "ws_attacker",
        integrationId: integ.id,
        secretName: "api_key",
        ciphertextB64: rawRow.ciphertext_b64,
        ivB64: rawRow.iv_b64
      })
    );

    // Revocation immediately blocks decryption
    await repo1.revokeSecret({ integrationId: integ.id, secretName: "api_key" });
    assert.equal(await repo1.readDecryptedSecret({ integrationId: integ.id, secretName: "api_key" }), null);

    // Direct helper sanity check
    const encRes = await encryptWorkspaceSecret(envV1, { workspaceId: ws1.id, integrationId: "i1", secretName: "k", plaintext: "abc" });
    assert.ok(encRes.ciphertextB64 && encRes.ivB64);
  } finally {
    d1.close?.();
  }
});

test("NODERA Phase 1: 3-day trial expires cleanly without data loss; manual 999 RUB / 90d PRO approval works ONLY via Owner Admin Panel", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const calls = [];
    const env = {
      NODERA_DB: d1,
      OWNER_TELEGRAM_ID: OWNER_ID,
      ADMIN_TELEGRAM_IDS: OWNER_ID,
      TELEGRAM_BOT_TOKEN: "123:TEST",
      __fetch: async (url, opts) => {
        calls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), { status: 200 });
      }
    };
    const platform = new NoderaPlatformRepository(d1, env);

    const user = await platform.upsertUser({ telegramId: "400004", username: "client_pro", firstName: "Client" });
    const ws = await platform.createWorkspace({ ownerUserId: user.id, name: "Client Brand" });
    const repo = platform.forWorkspace(ws.id);
    const savedTask = await repo.createTask({ title: "Important Campaign" });

    // Start 3-day free pilot
    const day0 = new Date("2026-12-01T10:00:00Z");
    const trial = await startFreeTrial(platform, { userId: user.id, workspaceId: ws.id, now: day0 });
    assert.equal(trial.status, "TRIAL");

    // Second trial on same account MUST be rejected
    await assert.rejects(() => startFreeTrial(platform, { userId: user.id, workspaceId: ws.id, now: day0 }), /TRIAL_ALREADY_USED/);

    // Active on day 2
    const day2 = new Date("2026-12-03T10:00:00Z");
    assert.equal((await evaluateWorkspaceSubscription(d1, ws.id, day2)).active, true);

    // Expired on day 4 — data MUST remain intact!
    const day4 = new Date("2026-12-05T10:00:00Z");
    const expState = await evaluateWorkspaceSubscription(d1, ws.id, day4);
    assert.equal(expState.status, "EXPIRED");
    assert.equal(expState.active, false);
    assert.ok(await repo.getTaskById(savedTask.id), "Customer data must NEVER be deleted on expiration");

    // Client submits manual payment request (999 RUB / 90 days) to @kazumaiq
    const { getProPricing } = await import("../src/core/subscriptions.js");
    const payment = await createManualPaymentRequest(platform, { userId: user.id, workspaceId: ws.id, note: "Оплатил @kazumaiq" });
    assert.equal(payment.status, "pending");
    assert.equal(payment.amount_minor, getProPricing().priceMinor);

    // Non-owner CANNOT approve payment
    await assert.rejects(
      () => approveManualPaymentByOwner(platform, { actorTelegramId: "400004", paymentId: payment.id, env, now: day4 }),
      /FORBIDDEN_PLATFORM_SUPER_ADMIN_ONLY/
    );

    // Owner (@kazumaiq) approves via Admin Panel callback `own:nodera:ok:<paymentId>`
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "q_ok",
          from: { id: Number(OWNER_ID), username: "kazumaiq" },
          message: { message_id: 5, chat: { id: Number(OWNER_ID) } },
          data: `own:nodera:ok:${payment.id}`
        }
      },
      env
    );

    const activeState = await evaluateWorkspaceSubscription(d1, ws.id, day4);
    assert.equal(activeState.status, "ACTIVE");
    assert.equal(activeState.active, true);
    assert.equal(activeState.subscription.plan_code, "pro_90d");

    // Verify platform revenue & audit log recorded
    const kpi = await platform.getPlatformStats();
    assert.equal(kpi.revenueRub, getProPricing().priceRub);
    const audit = await d1
      .prepare("SELECT * FROM audit_logs WHERE workspace_id = ? AND action = 'billing.manual_payment_approved'")
      .bind(ws.id)
      .first();
    assert.ok(audit);

    // Owner can suspend subscription
    await suspendSubscriptionByOwner(platform, { actorTelegramId: OWNER_ID, workspaceId: ws.id, env });
    assert.equal((await evaluateWorkspaceSubscription(d1, ws.id, day4)).status, "SUSPENDED");
  } finally {
    d1.close?.();
  }
});
