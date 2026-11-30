import test from "node:test";
import assert from "node:assert/strict";

import { createMigratedLocalD1 } from "./helpers/local-d1.js";
import {
  createPersonalD1Service,
  PERSONAL_D1_TABLES
} from "../src/db/personal-d1-service.js";
import { createDataGateway } from "../src/db/gateway.js";
import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import { getSession, getSettings, resetStoreForTests } from "../src/state/store.js";

test("Stage 10 D1 Migrations: All 3 SQL migrations apply cleanly with 11 tables, 11 indexes, FK constraints, and owner seed", async () => {
  const { d1, appliedMigrations } = createMigratedLocalD1("migrations");
  try {
    assert.deepEqual(appliedMigrations, [
      "0001_init_personal_core_tables.sql",
      "0002_init_personal_ai_and_system_tables.sql",
      "0003_personal_indexes_and_owner_seed.sql",
      "0004_publishing_channels_and_history.sql"
    ]);

    const env = { OWNER_TELEGRAM_ID: "881379104", PERSONAL_DB: d1 };
    const svc = createPersonalD1Service(env, "881379104");

    const health = await svc.inspectHealth();
    assert.equal(health.bound, true);
    assert.equal(health.reachable, true);
    assert.equal(health.schemaReady, true);
    assert.deepEqual(health.missingTables, []);
    assert.equal(health.tableStats.length, 13);
    assert.equal(PERSONAL_D1_TABLES.length, 13);

    // Verify all 12 composite/FK indexes exist in sqlite_master
    const idxRes = await d1
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_personal_%' ORDER BY name ASC`)
      .all();
    assert.equal(idxRes.results.length, 14);

    // Verify default owner profile seed from 0003 migration
    const seededProfile = await svc.getProfile();
    assert.ok(seededProfile);
    assert.equal(seededProfile.owner_id, "881379104");
    assert.equal(seededProfile.username, "kazumaiq");
  } finally {
    d1.close();
  }
});

test("Stage 10 PersonalDatabaseService: Full real CRUD across all 11 tables + Foreign Key integrity + Owner isolation", async () => {
  const { d1 } = createMigratedLocalD1("migrations");
  try {
    const env = {
      OWNER_TELEGRAM_ID: "881379104",
      ADMIN_TELEGRAM_IDS: "881379104,777888999",
      PERSONAL_DB: d1
    };

    // 0. Strict Owner Isolation: non-owner admin & anonymous callers rejected
    const intruderSvc = createPersonalD1Service(env, "777888999");
    await assert.rejects(() => intruderSvc.getProfile(), /PERSONAL_DB_ACCESS_DENIED/);
    await assert.rejects(() => intruderSvc.createTask({ title: "Intrude" }), /PERSONAL_DB_ACCESS_DENIED/);

    const svc = createPersonalD1Service(env, "881379104");

    // 1. personal_profile
    const updatedProfile = await svc.updateProfile({
      bio: "Founder of CXRNER MUSIC · Executive Producer",
      timezone: "Europe/Moscow",
      preferences: { focus: "growth" }
    });
    assert.equal(updatedProfile.timezone, "Europe/Moscow");
    assert.deepEqual(updatedProfile.preferences, { focus: "growth" });

    // 2. personal_projects
    const prj = await svc.createProject({
      title: "CXRNER CENTRAL 2.0 Launch",
      description: "Запуск D1 и AI Content Studio",
      priority: "high",
      tags: ["d1", "label"]
    });
    assert.ok(prj.id.startsWith("prj_"));
    assert.deepEqual(prj.tags, ["d1", "label"]);
    const prjUpdated = await svc.updateProject(prj.id, { status: "active", targetDate: "2026-12-15" });
    assert.equal(prjUpdated.target_date, "2026-12-15");

    // 3. personal_tasks (with FK project_id -> personal_projects.id)
    const tsk = await svc.createTask({
      title: "Проверить выплаты резидентов 70/30",
      details: "Сверить отчёт дистрибьютора",
      projectId: prj.id,
      priority: "critical"
    });
    assert.equal(tsk.project_id, prj.id);
    assert.equal(tsk.status, "todo");
    const tskToggled = await svc.toggleTask(tsk.id);
    assert.equal(tskToggled.status, "done");
    assert.ok(tskToggled.completed_at);

    // Verify FK enforcement: invalid projectId must fail SQLite FK constraint!
    await assert.rejects(
      () => svc.createTask({ title: "Broken FK", projectId: "prj_nonexistent_999" }),
      /FOREIGN KEY constraint failed/i
    );

    // 4. personal_notes
    const note = await svc.createNote({
      title: "Референсы по звуку",
      content: "Neimeks, STAROX — плотный саб-бас",
      projectId: prj.id,
      tags: ["a&r"],
      isPinned: true
    });
    assert.equal(note.isPinned, true);
    const notesList = await svc.listNotes();
    assert.equal(notesList.length, 1);

    // 5. personal_ideas
    const idea = await svc.createIdea({
      title: "Пятничный шоукейс резидентов в Telegram",
      summary: "Голосование подписчиков за лучший дроп недели",
      projectId: prj.id,
      impactScore: 5
    });
    assert.equal(idea.impact_score, 5);
    const ideaUpd = await svc.updateIdea(idea.id, { status: "approved" });
    assert.equal(ideaUpd.status, "approved");

    // 6. personal_plans
    const plan = await svc.createPlan({
      title: "План роста канала декабрь",
      content: "3 поста в неделю + Shorts/Reels посевы",
      horizon: "monthly",
      goals: ["+500 подписчиков", "10 новых демо"],
      projectId: prj.id
    });
    assert.deepEqual(plan.goals, ["+500 подписчиков", "10 новых демо"]);

    // 7. personal_reminders (with dual FK: project_id + task_id)
    const rem = await svc.createReminder({
      title: "Отправить промо-пак в Яндекс Музыку",
      note: "За 14 дней до релиза",
      remindAt: "2026-12-05T12:00:00Z",
      projectId: prj.id,
      taskId: tsk.id
    });
    assert.equal(rem.project_id, prj.id);
    assert.equal(rem.task_id, tsk.id);

    // Test ON DELETE SET NULL foreign key cascade when task & project are deleted
    assert.equal(await svc.deleteTask(tsk.id), true);
    const remAfterTaskDel = await svc.getReminder(rem.id);
    assert.equal(remAfterTaskDel.task_id, null, "Deleting task must SET NULL on reminder.task_id");
    assert.equal(remAfterTaskDel.project_id, prj.id);

    assert.equal(await svc.deleteProject(prj.id), true);
    const remAfterPrjDel = await svc.getReminder(rem.id);
    assert.equal(remAfterPrjDel.project_id, null, "Deleting project must SET NULL on reminder.project_id");
    const noteAfterPrjDel = await svc.getNote(note.id);
    assert.equal(noteAfterPrjDel.project_id, null, "Deleting project must SET NULL on note.project_id");

    // 8. personal_chat_history
    await svc.appendChatMessage({ role: "user", content: "Какие у меня планы?", modelUsed: "gemini-3.8-flash" });
    await svc.appendChatMessage({ role: "model", content: "Фокус на декабрьском росте!", modelUsed: "gemini-3.8-flash" });
    const history = await svc.listChatHistory({ limit: 10 });
    assert.equal(history.length, 2);
    assert.equal(history[0].role, "user");
    assert.equal(history[1].role, "model");

    // 9. personal_ai_memory (upsert deduplication on owner_id + memory_key)
    const mem1 = await svc.upsertAiMemory({
      memoryKey: "royalty_rule",
      content: "Стандартный сплит 70/30 в пользу артиста",
      category: "workflow",
      importance: 5
    });
    const mem1Updated = await svc.upsertAiMemory({
      memoryKey: "royalty_rule",
      content: "Сплит 70% артист / 30% лейбл, отчёты ежеквартально",
      category: "workflow",
      importance: 5
    });
    assert.equal(mem1.id, mem1Updated.id, "Upsert on same memory_key must update existing record");
    assert.ok(mem1Updated.content.includes("ежеквартально"));

    // 10. personal_settings
    await svc.setSetting("channelId", "@cxrnermusic");
    await svc.setSetting("temperature", "0.3");
    assert.equal(await svc.getSetting("channelId"), "@cxrnermusic");
    const allSettings = await svc.getAllSettings();
    assert.equal(allSettings.temperature, "0.3");

    // 11. personal_activity_log & batch overview
    const logs = await svc.listActivityLog({ limit: 20 });
    assert.ok(logs.length >= 5, "CRUD operations must record entries in personal_activity_log");

    const overview = await svc.getWorkspaceOverview();
    assert.equal(overview.notesCount, 1);
    assert.equal(overview.ideasCount, 1);
    assert.equal(overview.activePlans, 1);
    assert.equal(overview.pendingReminders, 1);
    assert.equal(overview.aiMemoriesCount, 1);
    assert.equal(overview.chatTurnsCount, 2);

    // Clean delete verification on remaining entities
    assert.equal(await svc.deleteNote(note.id), true);
    assert.equal(await svc.deleteIdea(idea.id), true);
    assert.equal(await svc.deletePlan(plan.id), true);
    assert.equal(await svc.deleteReminder(rem.id), true);
    assert.equal(await svc.deleteAiMemory(mem1.id), true);
    assert.equal(await svc.deleteSetting("temperature"), true);
    assert.equal(await svc.clearChatHistory("default"), true);
  } finally {
    d1.close();
  }
});

test("Stage 10 End-to-End Integration: Personal Workspace UI, Owner DB Panel, and Cold-Start Hydration against real D1", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const { d1 } = createMigratedLocalD1("migrations");

  try {
    const tgCalls = [];
    const supabaseHits = [];
    const geminiBodies = [];

    const env = {
      APP_ENV: "production",
      TELEGRAM_BOT_TOKEN: "123456:MOCK_TOKEN_VALUE_999999",
      TELEGRAM_WEBHOOK_SECRET: "wh_sec",
      ADMIN_TELEGRAM_IDS: "881379104",
      OWNER_TELEGRAM_ID: "881379104",
      GEMINI_API_KEY: "mock_gemini_key",
      CXRNER_SUPABASE_URL: "https://wjhqtrfsuudiogpwwzgx.supabase.co",
      CXRNER_SUPABASE_SERVICE_ROLE_KEY: "mock_cx_key",
      PERSONAL_DB: d1,
      __supabaseFetch: async (url, opts) => {
        supabaseHits.push({ url: String(url), method: opts?.method || "GET" });
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-range": "0-0/12" }
        });
      },
      __geminiFetch: async (_url, opts) => {
        geminiBodies.push(JSON.parse(opts.body));
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "План синхронизирован с Cloudflare D1." }] } }]
          }),
          { status: 200 }
        );
      },
      __fetch: async (url, opts) => {
        const method = url.split("/").pop();
        const payload = opts?.body ? JSON.parse(opts.body) : {};
        tgCalls.push({ method, payload });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 700 } }), { status: 200 });
      }
    };

    // 1. Add a personal task through Telegram Personal Workspace flow
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "cb_pw_add",
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 700, chat: { id: 881379104 } },
          data: "pw:add:tasks"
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
          text: "Подписать дистрибуцию нового EP\nПроверить обложку 3000x3000 и WAV 24-bit"
        }
      },
      env
    );
    const savedMsg = tgCalls.find((c) => c.method === "sendMessage");
    assert.ok(savedMsg.payload.text.includes("cxrner_personal"));
    assert.ok(savedMsg.payload.text.includes("Подписать дистрибуцию нового EP"));

    // 2. Open Personal Workspace Home & Activity Log — verify D1 data rendered
    resetSecurityStateForTests();
    tgCalls.length = 0;
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "cb_pw_home",
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 700, chat: { id: 881379104 } },
          data: "pw:home"
        }
      },
      env
    );
    const pwHomeEdit = tgCalls.find((c) => c.method === "editMessageText");
    assert.ok(pwHomeEdit.payload.text.includes("Cloudflare D1"));
    assert.ok(pwHomeEdit.payload.text.includes("1 / 0"));

    // 3. Run Owner DB Read Inspection + D1 R/W Probe — verify ZERO Supabase writes ever occur!
    resetSecurityStateForTests();
    tgCalls.length = 0;
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "cb_own_db_rw",
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 700, chat: { id: 881379104 } },
          data: "own:do:dbwrite"
        }
      },
      env
    );
    const rwEdit = tgCalls.find((c) => c.method === "editMessageText");
    assert.ok(rwEdit.payload.text.includes("реальная запись + чтение прошли успешно"));
    assert.ok(
      supabaseHits.every((h) => h.method === "GET" || h.method === "HEAD"),
      "Supabase must NEVER receive write requests"
    );

    // 4. Change temperature setting & send AI message -> verify D1 context injection + persistence across Cold Start!
    resetSecurityStateForTests();
    await handleTelegramUpdate(
      {
        callback_query: {
          id: "cb_temp",
          from: { id: 881379104, username: "kazumaiq" },
          message: { message_id: 700, chat: { id: 881379104 } },
          data: "set:temp:0.3"
        }
      },
      env
    );

    await handleTelegramUpdate(
      {
        message: {
          chat: { id: 881379104 },
          from: { id: 881379104, username: "kazumaiq" },
          text: "Что у меня сейчас в личных задачах?"
        }
      },
      env
    );

    // Verify AI received the D1 task inside personal_d1_owner_only context!
    const sentPromptText = JSON.stringify(geminiBodies[geminiBodies.length - 1]);
    assert.ok(sentPromptText.includes("Подписать дистрибуцию нового EP"));

    // 5. Simulate Cloudflare Worker isolate Cold Start (wipe all in-memory state!)
    resetStoreForTests();
    resetSecurityStateForTests();
    assert.equal(getSession("881379104").chatHistory.length, 0);
    assert.equal(getSettings(env).temperature, 0.68);

    // Trigger any Owner update -> hydrateOwnerStateFromD1 restores settings & chatHistory from D1!
    await handleTelegramUpdate(
      {
        message: {
          chat: { id: 881379104 },
          from: { id: 881379104, username: "kazumaiq" },
          text: "/status"
        }
      },
      env
    );
    assert.equal(getSettings(env).temperature, 0.3, "Temperature must be restored from D1 personal_settings");
    assert.equal(getSession("881379104").chatHistory.length, 2, "Chat history must be restored from D1 personal_chat_history");

    // Gateway health audit check
    const gateway = createDataGateway(env, { userId: "881379104" });
    const audit = await gateway.auditAllDatabases();
    assert.equal(audit.personalD1.bound, true);
    assert.equal(audit.personalD1.schemaReady, true);
  } finally {
    d1.close();
  }
});
