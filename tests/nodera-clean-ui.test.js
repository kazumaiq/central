import test from "node:test";
import assert from "node:assert/strict";
import { buildAiHomeView } from "../src/services/ai-assistant.js";
import { buildContentHomeView, buildFormatCategoriesView } from "../src/services/content.js";
import { buildDesignHomeView } from "../src/services/design.js";
import { buildHelpScreen } from "../src/ui/screens.js";
import { buildGuideHomeView } from "../src/ui/hints.js";

function createMinimalNoderaDb() {
  return {
    prepare(sql) {
      const q = String(sql || "");
      const stmt = {
        bind() {
          return stmt;
        },
        async first() {
          if (q.includes("FROM users")) {
            return { id: "u_1", telegram_id: "123456789", active_workspace_id: "ws_1" };
          }
          if (q.includes("FROM workspaces")) {
            return { id: "ws_1", name: "Мой Проект", project_type: "telegram_channel", language: "ru" };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { success: true };
        }
      };
      return stmt;
    }
  };
}

function serializeView(view) {
  const btnTexts = (view?.replyMarkup?.inline_keyboard || [])
    .flat()
    .map((b) => b?.text || "")
    .join(" ");
  return `${view?.text || ""}\n${btnTexts}`;
}

test("NODERA clean UI: new non-owner users see zero CXRNER / music label references across all modules", async () => {
  const env = {
    OWNER_ID: "999999999",
    NODERA_MULTI_TENANT_ENABLED: "true",
    NODERA_DB: createMinimalNoderaDb(),
    GEMINI_API_KEY: "test-key"
  };
  const newUserId = 123456789;

  const views = [
    ["AI Assistant", buildAiHomeView(newUserId, env)],
    ["Content Studio", await buildContentHomeView(newUserId, env)],
    ["Format Categories", buildFormatCategoriesView({ isNoderaTenant: true })],
    ["Design Studio", buildDesignHomeView(newUserId, env)],
    ["Help Screen", buildHelpScreen(newUserId, env)],
    ["Guide Home", buildGuideHomeView({ isNoderaTenant: true })]
  ];

  const forbidden = /(cxrner|лейбл|70\/30|артист|пятничный дроп|релиз|фонк|3000×3000|3000x3000)/i;

  for (const [name, view] of views) {
    const combined = serializeView(view);
    assert.doesNotMatch(
      combined,
      forbidden,
      `Screen "${name}" leaked music label text for new NODERA user:\n${combined}`
    );
  }
});
