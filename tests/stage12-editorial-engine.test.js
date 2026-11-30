import test from "node:test";
import assert from "node:assert/strict";

import { handleTelegramUpdate } from "../src/telegram.js";
import { resetSecurityStateForTests } from "../src/security/access.js";
import {
  compareFacts,
  sanitizeTelegramHtml,
  validatePostHtml,
  visibleLength,
  autoFormatPost
} from "../src/services/editorial.js";
import { getDraft, listDraftsForUser, resetStoreForTests, saveDraft } from "../src/state/store.js";

const OWNER = 881379104;
const from = { id: OWNER, username: "kazumaiq" };

test("Stage 12: sanitizer converts Markdown, escapes symbols, balances tags, drops unsupported tags", () => {
  const out = sanitizeTelegramHtml(
    "## Заголовок\n**жирный** и *курсив* A & B <p>текст</p> 1 < 2 <b>не закрыт [ссылка](https://example.com/x) <script>x</script>"
  );
  assert.ok(out.includes("<b>Заголовок</b>"));
  assert.ok(out.includes("<b>жирный</b>"));
  assert.ok(out.includes("<i>курсив</i>"));
  assert.ok(out.includes("A &amp; B"));
  assert.ok(out.includes("1 &lt; 2"));
  assert.ok(!/<p>|<script>/.test(out));
  assert.ok(out.endsWith("</b>") || out.includes("</b>"));
  assert.ok(out.includes('<a href="https://example.com/x">ссылка</a>'));
  assert.equal(validatePostHtml(out).ok, true);
});

test("Stage 12: sanitizer drops javascript: links but keeps text", () => {
  const out = sanitizeTelegramHtml('<a href="javascript:alert(1)">клик</a> и <a href="https://t.me/cxrnermusic">канал</a>');
  assert.ok(!out.includes("javascript"));
  assert.ok(out.includes("клик"));
  assert.ok(out.includes("https://t.me/cxrnermusic"));
});

test("Stage 12: validator enforces 4096 text / 1024 caption limits and flags broken markup", () => {
  const long = "а".repeat(1100);
  assert.equal(validatePostHtml(long, { hasMedia: false }).ok, true);
  const cap = validatePostHtml(long, { hasMedia: true });
  assert.equal(cap.ok, false);
  assert.match(cap.errors[0], /1024/);
  assert.equal(validatePostHtml("а".repeat(4097)).ok, false);
  assert.equal(validatePostHtml("<b>сломано").ok, false);
  assert.equal(validatePostHtml("   ").ok, false);
  assert.equal(visibleLength("<b>a&amp;b</b>"), 3);
  const many = validatePostHtml("🔥🔥🔥 Привет 🎧🎧🎧🎧🎧🎧");
  assert.ok(many.warnings.length >= 1);
});

test("Stage 12: fact guard detects lost links/mentions and invented numbers", () => {
  const orig = '<b>Релиз</b>\n<a href="https://x.com/a">Слушать</a> @moder_cxrner_bot 70% артисту';
  const f = compareFacts(orig, "<b>Релиз</b> 99% артисту");
  assert.deepEqual(f.missingLinks, ["https://x.com/a"]);
  assert.deepEqual(f.missingMentions, ["@moder_cxrner_bot"]);
  assert.deepEqual(f.inventedNumbers, ["99"]);
  assert.equal(compareFacts(orig, orig).inventedNumbers.length, 0);
});

test("Stage 12: autoFormatPost bolds headline without altering wording", () => {
  const out = autoFormatPost("PANDEMXNIUM — TUBA\n\nТекст про звук.");
  assert.ok(out.startsWith("<b>PANDEMXNIUM — TUBA</b>"));
  assert.ok(out.includes("Текст про звук."));
});

function mkEnv(calls, aiText) {
  return {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_VALUE_123456",
    TELEGRAM_WEBHOOK_SECRET: "wh_secret",
    ADMIN_TELEGRAM_IDS: String(OWNER),
    OWNER_TELEGRAM_ID: String(OWNER),
    GEMINI_API_KEY: "k",
    __geminiFetch: async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: aiText() }] } }] }), { status: 200 }),
    __fetch: async (url, opts) => {
      calls.push({ method: url.split("/").pop(), payload: opts?.body ? JSON.parse(opts.body) : {} });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 5, chat: { username: "x" } } }), { status: 200 });
    }
  };
}
async function cb(env, data) {
  resetSecurityStateForTests();
  await handleTelegramUpdate(
    { callback_query: { id: "q", from, message: { message_id: 1, chat: { id: OWNER } }, data } },
    env
  );
}
const SRC = '<b>PANDEMXNIUM — TUBA</b>\n\nЖёсткий хардтекк, 150 BPM.\n\n🔗 <a href="https://music.apple.com/x">Слушать</a>';
function seedDraft() {
  return saveDraft({
    id: "dr_ed1",
    userId: String(OWNER),
    templateKey: "release",
    brief: "Pandemxnium — Tuba, hardtekk 150 BPM",
    primaryUrl: "https://music.apple.com/x",
    headlines: [],
    text: SRC,
    status: "draft"
  });
}

const J = (o) => JSON.stringify(o);

test("Stage 12: preview keyboard shows all 6 editing controls; edit goes through proposal -> accept -> undo", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const ai = J({
    changes: [{ index: 1, html: "Хардтекк на 150 BPM: жёстко и плотно." }],
    remove: [],
    summary: "Живее"
  });
  const env = mkEnv(calls, () => ai);
  const d = seedDraft();

  await cb(env, `cs:prv:${d.id}`);
  const kb = calls.filter((c) => c.method === "editMessageText").pop().payload.reply_markup.inline_keyboard.flat();
  const labels = kb.map((b) => b.text);
  for (const l of ["✨ Улучшить оформление", "📝 Сделать текст живее", "🎨 Изменить стиль", "🔥 Сделать заголовок сильнее", "✂️ Сократить", "📖 Добавить подробностей"]) {
    assert.ok(labels.includes(l), l);
  }
  assert.ok(kb.every((b) => Buffer.byteLength(b.callback_data || "") <= 64));

  await cb(env, `cs:ed:do:live:${d.id}`);
  assert.equal(getDraft(d.id).text, SRC, "draft must not change before acceptance");
  assert.ok(getDraft(d.id).pendingEdit);

  await cb(env, `cs:ed:acc:${d.id}`);
  const after = getDraft(d.id);
  assert.ok(after.text.includes("жёстко и плотно"));
  assert.ok(after.text.includes("https://music.apple.com/x"));
  assert.equal(after.history.at(-1).text, SRC);

  await cb(env, `cs:ed:undo:${d.id}`);
  assert.equal(getDraft(d.id).text, SRC);
});

test("Stage 12: rewrite that invents numbers or loses a link is rejected; AI failure keeps text", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  let ai = J({ changes: [{ index: 1, html: "10 000 прослушиваний за неделю!" }], remove: [] });
  const env = mkEnv(calls, () => ai);
  const d = seedDraft();

  await cb(env, `cs:ed:do:live:${d.id}`);
  assert.equal(getDraft(d.id).text, SRC);
  assert.equal(getDraft(d.id).pendingEdit, null, "invented numbers must be rejected");

  ai = J({ changes: [{ index: 2, html: "Без ссылки" }], remove: [] });
  await cb(env, `cs:ed:do:short:${d.id}`);
  assert.equal(getDraft(d.id).pendingEdit, null, "lost link must reject the edit");
  assert.equal(getDraft(d.id).text, SRC);

  const env2 = mkEnv(calls, () => "");
  env2.__geminiFetch = async () => new Response("err", { status: 500 });
  const d2 = saveDraft({ ...seedDraft(), id: "dr_ed2" });
  await cb(env2, `cs:ed:do:live:${d2.id}`);
  assert.equal(getDraft(d2.id).text, SRC);
});

test("Stage 12: style menu lists presets; headline mode edits only the headline", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = mkEnv(calls, () =>
    J({
      changes: [
        { index: 0, html: "<b>⚡ PANDEMXNIUM — TUBA ЛОМАЕТ БАСС</b>" },
        { index: 1, html: "Другой текст, который AI не должен менять." }
      ],
      remove: []
    })
  );
  const d = seedDraft();
  await cb(env, `cs:ed:sty:${d.id}`);
  const menu = calls.filter((c) => c.method === "editMessageText").pop().payload.reply_markup.inline_keyboard.flat();
  assert.ok(menu.some((b) => b.callback_data === `cs:ed:do:st_club:${d.id}`));

  await cb(env, `cs:ed:do:hl:${d.id}`);
  await cb(env, `cs:ed:acc:${d.id}`);
  const t = getDraft(d.id).text;
  assert.ok(t.startsWith("<b>⚡ PANDEMXNIUM — TUBA ЛОМАЕТ БАСС</b>"));
  assert.ok(t.includes("Жёсткий хардтекк, 150 BPM."));
  assert.ok(!t.includes("Другой текст"));
});

test("Stage 12: publishing is blocked by validation when caption exceeds 1024 (no send)", async () => {
  resetStoreForTests();
  resetSecurityStateForTests();
  const calls = [];
  const env = mkEnv(calls, () => "");
  const d = saveDraft({
    ...seedDraft(),
    id: "dr_ed3",
    coverUrl: "https://i.scdn.co/image/c.jpg",
    text: `<b>Заголовок</b>\n\n${"текст ".repeat(300)}`
  });
  await cb(env, `cs:pub:ask:main:${d.id}`);
  await cb(env, `cs:pub:ok:main:${d.id}`);
  assert.equal(
    calls.filter((c) => /^send(Photo|Message)$/.test(c.method) && c.payload.chat_id === "@cxrnermusic").length,
    0
  );
});
