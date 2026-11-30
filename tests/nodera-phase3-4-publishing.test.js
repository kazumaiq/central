import test from "node:test";
import assert from "node:assert/strict";

import { createMigratedLocalD1 } from "./helpers/local-d1.js";
import { resolveWorkspaceContext } from "../src/core/context.js";
import { NoderaPlatformRepository } from "../src/core/nodera-db.js";
import {
  applyDraftEditVersion,
  approveWorkspacePublication,
  connectWorkspaceChannel,
  createWorkspaceDraft,
  executeApprovedPublication,
  rollbackDraftVersion
} from "../src/core/publishing.js";
import { startFreeTrial } from "../src/core/subscriptions.js";

function makeTgEnv(d1, calls, { denyChat = false } = {}) {
  return {
    NODERA_DB: d1,
    OWNER_TELEGRAM_ID: "881379104",
    TELEGRAM_BOT_TOKEN: "123:TEST",
    __fetch: async (url, opts) => {
      const method = url.split("/").pop();
      const payload = opts?.body ? JSON.parse(opts.body) : {};
      calls.push({ method, payload });
      if (denyChat && method === "getChat") {
        return new Response(
          JSON.stringify({ ok: false, description: "Forbidden: bot was kicked from the channel chat" }),
          { status: 403 }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 505, chat: { username: String(payload.chat_id || "").replace(/^@/, "") } } }),
        { status: 200 }
      );
    }
  };
}

test("NODERA Phase 3-4: separate channels per workspace, test/prod collision guard, D1 draft versions & rollback", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const calls = [];
    const env = makeTgEnv(d1, calls);
    const platform = new NoderaPlatformRepository(d1, env);

    const uA = await platform.upsertUser({ telegramId: "701", username: "a_owner" });
    const wsA = await platform.createWorkspace({ ownerUserId: uA.id, name: "Studio A" });
    await startFreeTrial(platform, { userId: uA.id, workspaceId: wsA.id });

    const uB = await platform.upsertUser({ telegramId: "702", username: "b_owner" });
    const wsB = await platform.createWorkspace({ ownerUserId: uB.id, name: "Studio B" });
    await startFreeTrial(platform, { userId: uB.id, workspaceId: wsB.id });

    const ctxA = await resolveWorkspaceContext(env, { id: "701" });
    const ctxB = await resolveWorkspaceContext(env, { id: "702" });

    // Workspace A connects production + test channels
    const prodA = await connectWorkspaceChannel(ctxA, {
      channelKey: "main",
      title: "Studio A Main",
      chatId: "@studio_a_main",
      channelType: "production",
      isDefault: true,
      verify: true,
      env
    });
    const testA = await connectWorkspaceChannel(ctxA, {
      channelKey: "test",
      title: "Studio A Test",
      chatId: "@studio_a_test",
      channelType: "test",
      verify: true,
      env
    });
    assert.equal(prodA.connection_status, "connected");
    assert.equal(testA.channel_type, "test");

    // Duplicate chat_id between test and prod in same workspace MUST fail
    await assert.rejects(
      () =>
        connectWorkspaceChannel(ctxA, {
          channelKey: "test2",
          title: "Bad Duplicate",
          chatId: "@studio_a_main",
          channelType: "test",
          env
        }),
      /DUPLICATE_CHAT_ID_IN_WORKSPACE/
    );

    // D1 draft creation + version history + rollback (survives fresh repo instance / cold start)
    const draft = await createWorkspaceDraft(ctxA, {
      text: "<b>Заголовок v1</b>\n\nПервый вариант текста."
    });
    const ed2 = await applyDraftEditVersion(ctxA, {
      draftId: draft.id,
      newText: "<b>Заголовок v2</b>\n\nУлучшенный вариант текста.",
      editMode: "local",
      instruction: "Улучши текст"
    });
    assert.equal(ed2.version.version_num, 2);

    const rolled = await rollbackDraftVersion(ctxA, { draftId: draft.id, versionNum: 1 });
    assert.equal(rolled.version.version_num, 3);
    assert.ok(rolled.draft.current_text.includes("Первый вариант текста."));

    // Fresh cold-start context sees all 3 D1 versions; Workspace B sees NONE
    const freshCtxA = await resolveWorkspaceContext(env, { id: "701" });
    assert.equal((await freshCtxA.repo.listDraftVersions(draft.id)).length, 3);
    assert.equal((await ctxB.repo.listDraftVersions(draft.id)).length, 0);
    await assert.rejects(() => approveWorkspacePublication(ctxB, { draftId: draft.id, channelId: prodA.id }), /DRAFT_NOT_FOUND_IN_WORKSPACE/);
  } finally {
    d1.close?.();
  }
});

test("NODERA Phase 3-4: explicit approval required, channel lock & duplicate guards, editor RBAC, and pre-flight failure handling", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const calls = [];
    const env = makeTgEnv(d1, calls);
    const platform = new NoderaPlatformRepository(d1, env);

    const uOwner = await platform.upsertUser({ telegramId: "801", username: "owner801" });
    const ws = await platform.createWorkspace({ ownerUserId: uOwner.id, name: "Media 801" });
    await startFreeTrial(platform, { userId: uOwner.id, workspaceId: ws.id });

    // Add an Editor member to the same workspace
    const uEditor = await platform.upsertUser({ telegramId: "802", username: "editor802" });
    await d1
      .prepare("INSERT INTO workspace_members (id, workspace_id, user_id, role_code) VALUES ('wm_ed802', ?, ?, 'editor')")
      .bind(ws.id, uEditor.id)
      .run();
    await d1.prepare("UPDATE users SET active_workspace_id = ? WHERE id = ?").bind(ws.id, uEditor.id).run();

    const ctxOwner = await resolveWorkspaceContext(env, { id: "801" });
    const ctxEditor = await resolveWorkspaceContext(env, { id: "802" });

    const prodCh = await connectWorkspaceChannel(ctxOwner, { channelKey: "main", title: "Prod", chatId: "@m801_prod", channelType: "production" });
    const testCh = await connectWorkspaceChannel(ctxOwner, { channelKey: "test", title: "Test", chatId: "@m801_test", channelType: "test" });

    const draft = await createWorkspaceDraft(ctxOwner, { text: "<b>Релиз</b>\n\nГотовый текст для проверки." });

    // Cannot execute without prior approval
    await assert.rejects(() => executeApprovedPublication(ctxOwner, { publicationId: "pub_fake", env }), /APPROVAL_REQUIRED/);

    // Editor CANNOT approve production channel, CAN approve test channel
    await assert.rejects(() => approveWorkspacePublication(ctxEditor, { draftId: draft.id, channelId: prodCh.id }), /FORBIDDEN_PERMISSION:content:publish_prod/);
    const testPub = await approveWorkspacePublication(ctxEditor, { draftId: draft.id, channelId: testCh.id });
    const testRes = await executeApprovedPublication(ctxEditor, { publicationId: testPub.id, env });
    assert.equal(testRes.ok, true);
    assert.equal(testRes.postUrl, "https://t.me/m801_test/505");

    // Duplicate send to test channel is blocked
    await assert.rejects(() => approveWorkspacePublication(ctxOwner, { draftId: draft.id, channelId: testCh.id }), /DUPLICATE_PUBLICATION_BLOCKED/);

    // Cross-channel lock guard: lock draft to testCh -> prodCh approval MUST fail
    await ctxOwner.repo.updateDraft(draft.id, { targetChannelId: testCh.id, channelLocked: true });
    await assert.rejects(() => approveWorkspacePublication(ctxOwner, { draftId: draft.id, channelId: prodCh.id }), /CHANNEL_LOCK_MISMATCH/);

    // Unlock -> Owner publishes to production
    await ctxOwner.repo.updateDraft(draft.id, { channelLocked: false });
    const prodPub = await approveWorkspacePublication(ctxOwner, { draftId: draft.id, channelId: prodCh.id });
    const prodRes = await executeApprovedPublication(ctxOwner, { publicationId: prodPub.id, env });
    assert.equal(prodRes.ok, true);
    assert.equal(prodRes.postUrl, "https://t.me/m801_prod/505");

    // Pre-flight failure blocks sending and logs FAILED in publication_history
    const draft2 = await createWorkspaceDraft(ctxOwner, { text: "<b>Пост 2</b>\n\nПроверка ошибки прав." });
    const badEnv = makeTgEnv(d1, calls, { denyChat: true });
    const pub2 = await approveWorkspacePublication(ctxOwner, { draftId: draft2.id, channelId: prodCh.id });
    calls.length = 0;
    const failRes = await executeApprovedPublication(ctxOwner, { publicationId: pub2.id, env: badEnv });
    assert.equal(failRes.ok, false);
    assert.equal(calls.filter((c) => c.method === "sendMessage").length, 0);

    const history = await ctxOwner.repo.listPublicationHistory(10);
    assert.equal(history.length, 3);
    assert.equal(history[0].status, "FAILED");
  } finally {
    d1.close?.();
  }
});
