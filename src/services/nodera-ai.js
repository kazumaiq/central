/**
 * Shared NODERA tenant AI answering pipeline (used by direct chat and AI quick scenarios).
 *
 * - resolves the user's isolated workspace context
 * - passes the short conversation history so follow-up messages keep their context
 * - never throws: every failure becomes a clean, friendly Russian message
 * - renders the answer as safe Telegram HTML (no raw Markdown, never over the 4096 limit)
 */

import { generateReply } from "../ai/gemini.js";
import { generateWorkspaceAiReply } from "../ai/workspace-ai.js";
import { resolveWorkspaceContext } from "../core/context.js";
import { getSession } from "../state/store.js";
import { formatAiAnswerHtml } from "./editorial.js";

const TECHNICAL_ERROR_RE = /^(⚠️|⏳|⏱|AI пока не подключён|Gemini отклонил)/;

/**
 * @returns {{ text: string, ok: boolean, plain: string }} text — ready Telegram HTML body
 */
export async function answerNoderaPrompt({ userId, from, prompt, env }) {
  const history = (getSession(userId).chatHistory || []).slice(-10);
  getSession(userId).lastPrompt = prompt;

  try {
    const ctx = await resolveWorkspaceContext(env, from || { id: userId });
    let plain;
    if (ctx?.workspace) {
      const res = await generateWorkspaceAiReply(ctx, prompt, env, { history });
      plain = res.reply;
    } else {
      plain = await generateReply(prompt, env, { userId, rawPromptOnly: true, skipDbContext: true });
    }
    const ok = Boolean(plain) && !TECHNICAL_ERROR_RE.test(plain);
    if (!ok) {
      return {
        ok: false,
        plain: "",
        text: "⏳ <b>AI сейчас перегружен.</b>\n\nЭто временно — подождите полминуты и нажмите «Уточнить» (или отправьте запрос ещё раз)."
      };
    }
    return { text: formatAiAnswerHtml(plain), ok: true, plain };
  } catch (error) {
    const msg = String(error?.message || "");
    if (msg.includes("SUBSCRIPTION_EXPIRED")) {
      return {
        ok: false,
        plain: "",
        text:
          "🔒 <b>Доступ к AI приостановлен</b>\n\nПробный период или подписка закончились. Оформите <b>NODERA PRO</b> в разделе «Подписка» — и всё продолжит работать."
      };
    }
    console.error("NODERA AI failure", msg);
    return {
      ok: false,
      plain: "",
      text: "⚠️ <b>Не получилось сформировать ответ.</b>\n\nЭто временный сбой — нажмите «Уточнить» или отправьте запрос ещё раз."
    };
  }
}
