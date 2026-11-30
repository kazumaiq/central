import test from "node:test";
import assert from "node:assert/strict";

import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import {
  QUICK_COMMANDS,
  analyzeInstruction,
  collectProtectedElements,
  patchPost,
  splitBlocks
} from "../src/services/smart-editor.js";
import { getDraft, resetStoreForTests, saveDraft } from "../src/state/store.js";

const OWNER = 881379104;
const from = { id: OWNER, username: "kazumaiq" };
const TEXT = [
  "<b>🎧 PANDEMXNIUM — TUBA HARDTEKK</b>",
  "Очень важный релиз, который невероятно мощно и по-настоящему уникально звучит для всех слушателей.",
  "Бас давит, ритм держит. Релиз вышел 16.11 и идёт 150 BPM.",
  'Пишите в @moder_cxrner_bot.\n🔗 <a href="https://music.apple.com/x">Слушать</a>'
].join("\n\n");

const J = (o) => JSON.stringify(o);

function mkEnv(calls, ai) {
  return {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: String(OWNER),
    OWNER_TELEGRAM_ID: String(OWNER),
    GEMINI_API_KEY: "k",
    __geminiFetch: async (...a) => {
      const text = typeof ai === "function" ? ai(...a) : ai;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
    },
    __fetch: async (url, opts) => {
      calls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 9, chat: { username: "x" } } }), { status: 200 });
    }
  };
}
const seed = (extra = {}) =>
  saveDraft({
    id: "dr_se1",
    ownerId: String(OWNER),
    templateKey: "release",
    brief: "Pandemxnium — Tuba Hardtekk",
    text: TEXT,
    coverUrl: "https://i.scdn.co/image/c.jpg",
    status: "draft",
    ...extra
  });
async function cb(env, data) {
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    { callback_query: { id: "q", from, message: { message_id: 1, chat: { id: OWNER } }, data } },
    env
  );
}
async function say(env, text) {
  resetSecurityStateForTests();
  await handleTelegramUpdate({ message: { chat: { id: OWNER }, from, text } }, env);
}

test("Stage 13: instruction analysis detects mode and scope", () => {
  const blocks = splitBlocks(TEXT);
  const a = analyzeInstruction("Сократи второй абзац", blocks);
  assert.equal(a.mode, "local");
  assert.deepEqual(a.scope.bodyIndexes, [2]);
  assert.equal(a.lockHeadline, true);
  assert.deepEqual(analyzeInstruction("Сделай вступление более живым", blocks).scope.bodyIndexes, [1]);
  assert.deepEqual(analyzeInstruction("Сделай последний абзац сильнее", blocks).scope.bodyIndexes, [3]);
  assert.equal(analyzeInstruction("Сделай текст более уверенным", blocks).mode, "style");
  assert.equal(analyzeInstruction("Перепиши текст полностью", blocks).mode, "full");
  assert.equal(analyzeInstruction("Убери повторения", blocks).mode, "local");
  assert.equal(analyzeInstruction("Улучши заголовок", blocks).scope.type, "headline");
  assert.equal(analyzeInstruction("Сделай живее, не трогай заголовок", blocks).lockHeadline, true);
  assert.equal(Object.keys(QUICK_COMMANDS).length, 9);
});

test("Stage 13: protected elements include links, mentions, numbers, dates and names", () => {
  const p = collectProtectedElements(TEXT, "");
  assert.ok(p.links.includes("https://music.apple.com/x"));
  assert.ok(p.mentions.includes("@moder_cxrner_bot"));
  assert.ok(p.numbers.includes("150"));
  assert.ok(p.dates.includes("16.11"));
  assert.ok(p.names.some((n) => /PANDEMXNIUM/.test(n)));
});

test("Stage 13: LOCAL PATCH changes only the targeted paragraph; changes outside scope are discarded", async () => {
  const calls = [];
  const env = mkEnv(
    calls,
    J({
      changes: [
        { index: 2, html: "Бас давит, ритм держит. Релиз вышел 16.11, 150 BPM." },
        { index: 1, html: "Этот абзац AI менять не имел права." }
      ],
      remove: []
    })
  );
  const res = await patchPost({ draft: { text: TEXT, brief: "" }, instruction: "Сократи второй абзац", env });
  assert.equal(res.ok, true);
  const after = splitBlocks(res.html);
  const before = splitBlocks(TEXT);
  assert.equal(after[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.equal(after[3], before[3]);
  assert.notEqual(after[2], before[2]);
  assert.equal(res.changes.length, 1);
  assert.equal(res.unchanged, 3);
});

test("Stage 13: protected facts guard rejects lost number, lost name, lost mention and invented facts", async () => {
  const run = (changes, instruction = "Убери воду") =>
    patchPost({ draft: { text: TEXT, brief: "" }, instruction, env: mkEnv([], J({ changes, remove: [] })) });
  assert.equal((await run([{ index: 2, html: "Бас давит, ритм держит." }])).ok, false);
  assert.equal((await run([{ index: 0, html: "<b>🎧 НОВЫЙ РЕЛИЗ</b>" }], "Улучши заголовок")).ok, false);
  assert.equal((await run([{ index: 3, html: '🔗 <a href="https://music.apple.com/x">Слушать</a>' }])).ok, false);
  assert.equal((await run([{ index: 1, html: "Релиз набрал 5000 прослушиваний." }])).ok, false);
});

test("Stage 13: protected paragraphs cannot be deleted; empty-scope text yields no-op", async () => {
  const env = mkEnv([], J({ changes: [], remove: [3] }));
  const res = await patchPost({ draft: { text: TEXT, brief: "" }, instruction: "Убери последний абзац", env });
  assert.equal(res.ok, true);
  assert.equal(res.changes.length, 0);
  assert.equal(res.html, splitBlocks(TEXT).join("\n\n"));
});

test("Stage 13: chat instruction -> comparison -> draft untouched until accept; image kept; history + undo; re-run + append", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  let n = 0;
  const env = mkEnv(calls, () => {
    n++;
    return J({
      changes: [{ index: 1, html: n === 1 ? "Бас давит, звучит мощно." : "Мощный бас и чёткий ритм." }],
      remove: [],
      summary: "Убрана вода"
    });
  });
  const d = seed();
  await cb(env, `cs:edt:${d.id}`);
  const home = calls.filter((c) => c.method === "editMessageText").pop().payload;
  const labels = home.reply_markup.inline_keyboard.flat().map((b) => b.text);
  for (const q of Object.values(QUICK_COMMANDS)) assert.ok(labels.includes(q.title), q.title);

  calls.length = 0;
  await say(env, "Убери бессмысленные предложения во вступлении");
  assert.equal(getDraft(d.id).text, splitBlocks(TEXT).join("\n\n") === TEXT ? TEXT : getDraft(d.id).text);
  assert.equal(getDraft(d.id).history?.length || 0, 0);
  const proposal = calls.filter((c) => c.method === "editMessageText").pop().payload;
  const plabels = proposal.reply_markup.inline_keyboard.flat().map((b) => b.text);
  for (const l of ["✅ Принять правки", "↩️ Отменить", "🔄 Ещё раз", "✏️ Дополнить инструкцию", "👁 Полный предпросмотр"]) {
    assert.ok(plabels.includes(l), l);
  }
  assert.match(proposal.text, /Было/);
  assert.match(proposal.text, /Стало/);
  assert.match(proposal.text, /Без изменений/);
  assert.ok(getDraft(d.id).pendingEdit);
  assert.ok(!getDraft(d.id).text.includes("звучит мощно"));

  await cb(env, `cs:ed:rep:${d.id}`);
  assert.ok(getDraft(d.id).pendingEdit.newText.includes("Мощный бас"));

  calls.length = 0;
  await cb(env, `cs:ed:full:${d.id}`);
  assert.ok(calls.some((c) => c.method === "sendPhoto" && c.payload.caption?.includes("Мощный бас")));
  assert.ok(!getDraft(d.id).text.includes("Мощный бас"));

  await cb(env, `cs:ed:add:${d.id}`);
  await say(env, "и не трогай заголовок");
  assert.match(getDraft(d.id).pendingEdit.instruction, /не трогай заголовок/);

  await cb(env, `cs:ed:acc:${d.id}`);
  const acc = getDraft(d.id);
  assert.ok(acc.text.includes("Мощный бас"));
  assert.equal(acc.history.length, 1);
  assert.equal(acc.coverUrl, "https://i.scdn.co/image/c.jpg");
  assert.equal(acc.pendingEdit, null);
  assert.ok(acc.originalText.includes("невероятно мощно"));

  await cb(env, `cs:ed:undo:${d.id}`);
  assert.ok(getDraft(d.id).text.includes("невероятно мощно"));
});

test("Stage 13: cancel keeps draft; FULL mode applies once and resets to auto", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = mkEnv(calls, J({ changes: [{ index: 1, html: "Мощный бас и чёткий ритм." }], remove: [] }));
  const d = seed();
  await cb(env, `cs:ed:q:water:${d.id}`);
  assert.ok(getDraft(d.id).pendingEdit);
  await cb(env, `cs:ed:can:${d.id}`);
  assert.equal(getDraft(d.id).pendingEdit, null);
  assert.ok(getDraft(d.id).text.includes("невероятно мощно"));

  await cb(env, `cs:ed:mode:full:${d.id}`);
  assert.equal(getDraft(d.id).editMode, "full");
  const env2 = mkEnv(calls, J({ full_html: TEXT.replace("Очень важный релиз, который невероятно мощно и по-настоящему уникально звучит для всех слушателей.", "Мощный релиз."), summary: "full" }));
  await cb(env2, `cs:ed:q:live:${d.id}`);
  assert.equal(getDraft(d.id).pendingEdit.mode, "full");
  assert.equal(getDraft(d.id).editMode, "auto");
});
