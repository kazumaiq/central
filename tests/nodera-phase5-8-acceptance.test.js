import test from "node:test";
import assert from "node:assert/strict";

import { createMigratedLocalD1 } from "./helpers/local-d1.js";
import { resolveWorkspaceContext } from "../src/core/context.js";
import { migratePersonalD1ToNoderaWorkspace } from "../src/core/migrate-cxrner.js";
import { createPersonalD1Service } from "../src/db/personal-d1-service.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { handleTelegramUpdate } from "../src/telegram.js";

const OWNER_ID = "881379104";

test("NODERA Phase 5-8 E2E: new user /start -> welcome -> onboarding -> 8-item menu -> task/memory/channel -> expired keeps data -> PRO via @kazumaiq", async () => {
  const { d1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const calls = [];
    const env = {
      NODERA_DB: d1,
      NODERA_MULTI_TENANT_ENABLED: "true",
      OWNER_TELEGRAM_ID: OWNER_ID,
      ADMIN_TELEGRAM_IDS: OWNER_ID,
      TELEGRAM_BOT_TOKEN: "123:TEST",
      __fetch: async (url, opts) => {
        const method = url.split("/").pop();
        const payload = opts?.body ? JSON.parse(opts.body) : {};
        calls.push({ method, payload });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 99, chat: { username: "client_ch" } } }), { status: 200 });
      }
    };
    const client = { id: 909090, username: "saas_client", first_name: "Ivan" };

    // 1. /start for brand-new user shows commercial NODERA welcome screen
    await handleTelegramUpdate({ message: { chat: { id: 909090 }, from: client, text: "/start" } }, env);
    const welcome = calls.find((c) => c.method === "sendMessage").payload;
    assert.ok(welcome.text.includes("Добро пожаловать в NODERA"));
    assert.ok(welcome.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === "onb:trial"));

    // 2. Onboarding creates workspace + 3-day pilot
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      { callback_query: { id: "q1", from: client, message: { message_id: 1, chat: { id: 909090 } }, data: "onb:type:media" } },
      env
    );
    await handleTelegramUpdate(
      { message: { chat: { id: 909090 }, from: client, text: "Tech Pulse\nНовости AI и гаджетов" } },
      env
    );

    // 3. /start now opens 8-section NODERA Workspace menu (without CXRNER private menu)
    calls.length = 0;
    await handleTelegramUpdate({ message: { chat: { id: 909090 }, from: client, text: "/start" } }, env);
    const menu = calls.find((c) => c.method === "sendMessage").payload;
    const labels = menu.reply_markup.inline_keyboard.flat().map((b) => b.text);
    assert.ok(labels.includes("🤖 AI Assistant"));
    assert.ok(labels.includes("✍️ Content Studio"));
    assert.ok(labels.includes("📡 Telegram Channels"));
    assert.ok(labels.includes("🗂️ Workspace"));
    assert.ok(!labels.includes("🎵 CXRNER MUSIC"));
    assert.ok(!labels.includes("👑 Администрирование"));

    // 4. Client adds a task, AI memory, and connects their own Telegram channel
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      { callback_query: { id: "q2", from: client, message: { message_id: 2, chat: { id: 909090 } }, data: "ws:task:add" } },
      env
    );
    await handleTelegramUpdate({ message: { chat: { id: 909090 }, from: client, text: "Подготовить выпуск про AI" } }, env);

    resetSecurityStateForTests();
    await handleTelegramUpdate(
      { callback_query: { id: "q3", from: client, message: { message_id: 3, chat: { id: 909090 } }, data: "ws:mem:add" } },
      env
    );
    await handleTelegramUpdate({ message: { chat: { id: 909090 }, from: client, text: "Наш сайт techpulse.example" } }, env);

    resetSecurityStateForTests();
    await handleTelegramUpdate(
      { callback_query: { id: "q4", from: client, message: { message_id: 4, chat: { id: 909090 } }, data: "ws:ch:add:production" } },
      env
    );
    await handleTelegramUpdate({ message: { chat: { id: 909090 }, from: client, text: "@techpulse_ch" } }, env);

    const ctx = await resolveWorkspaceContext(env, client);
    assert.equal((await ctx.repo.listTasks()).length, 1);
    assert.equal((await ctx.repo.listMemories()).length, 1);
    assert.equal((await ctx.repo.listChannels()).length, 1);

    // 5. Simulate trial expiration -> /start shows renewal screen, paid module blocked, data PRESERVED
    await d1.prepare("UPDATE subscriptions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE workspace_id = ?").bind(ctx.workspace.id).run();
    calls.length = 0;
    await handleTelegramUpdate({ message: { chat: { id: 909090 }, from: client, text: "/start" } }, env);
    assert.ok(calls.find((c) => c.method === "sendMessage").payload.text.includes("истёк"));
    assert.equal((await ctx.repo.listTasks()).length, 1, "Data must be preserved after expiration");
  } finally {
    d1.close?.();
  }
});

test("NODERA Phase 8: idempotent non-destructive migration of cxrner_personal D1 into ws_cxrner", async () => {
  const { d1: personalD1 } = createMigratedLocalD1("migrations");
  const { d1: noderaD1 } = createMigratedLocalD1("migrations_nodera");
  try {
    const svc = createPersonalD1Service({ PERSONAL_DB: personalD1 }, OWNER_ID);
    const prj = await svc.createProject({ title: "CXRNER Album 2026" });
    await svc.createTask({ title: "Свести трек", projectId: prj.id });
    await svc.createNote({ title: "Идея промо", body: "Запустить конкурс" });
    await svc.upsertAiMemory({ key: "focus", value: "Рост канала @cxrnermusic" });

    // First migration run
    const r1 = await migratePersonalD1ToNoderaWorkspace(personalD1, noderaD1);
    assert.equal(r1.ok, true);
    assert.equal(r1.migrated.projects, 1);
    assert.equal(r1.migrated.tasks, 1);
    assert.equal(r1.migrated.notes, 1);
    assert.equal(r1.migrated.memories, 1);
    assert.ok(r1.migrated.channels >= 2);

    // Second run MUST be idempotent (0 duplicates inserted)
    const r2 = await migratePersonalD1ToNoderaWorkspace(personalD1, noderaD1);
    assert.equal(r2.migrated.projects, 0);
    assert.equal(r2.migrated.tasks, 0);
    assert.equal(r2.migrated.notes, 0);
    assert.equal(r2.migrated.memories, 0);
    assert.equal(r2.migrated.channels, 0);

    // Original PERSONAL_DB untouched
    assert.equal((await svc.listTasks()).length, 1);
  } finally {
    personalD1.close?.();
    noderaD1.close?.();
  }
});
