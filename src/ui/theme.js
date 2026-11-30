import { tgEmoji } from "./premium-emoji.js";
import { esc, formatLatency, formatTimestamp } from "../utils/format.js";

export const DIVIDER = "────────────────────";

export function renderHeader(title, subtitle = "") {
  const top = `${tgEmoji("brand", "🟣")} <b>CXRNER CENTRAL</b> · <b>${esc(title)}</b>`;
  if (!subtitle) return top;
  return `${top}\n<i>${esc(subtitle)}</i>`;
}

export function renderHint(text = "") {
  if (!text) return "";
  return `💡 <i>${esc(text)}</i>`;
}

export function renderErrorCard({ what, fix } = {}) {
  const lines = ["⚠️ <b>Не удалось выполнить действие.</b>"];
  if (what) lines.push(`<b>Что произошло:</b> ${esc(what)}`);
  if (fix) lines.push(`<b>Что можно сделать:</b> ${esc(fix)}`);
  return `<blockquote>${lines.join("\n")}</blockquote>`;
}

export function renderSuccessBanner(text = "") {
  return `✅ <b>${esc(text)}</b>`;
}

/**
 * Unified screen builder:
 * 1. Header (+ concise subtitle)
 * 2. Optional one-time hint
 * 3. Main state / result blocks
 * 4. Short action prompt
 */
export function renderScreen({ title, subtitle = "", hint = "", sections = [], action = "" } = {}) {
  const parts = [renderHeader(title, subtitle)];
  if (hint) parts.push("", renderHint(hint));
  for (const sec of sections) {
    if (sec) parts.push("", sec);
  }
  if (action) parts.push("", action);
  return parts.join("\n");
}

export function statusDot(ok, warn = false) {
  if (ok) return "🟢";
  if (warn) return "🟡";
  return "⚪";
}

export function renderKeyValues(items = []) {
  return items
    .filter(Boolean)
    .map(([label, value]) => `▫️ <b>${esc(label)}:</b> ${value}`)
    .join("\n");
}

export function renderCard(lines = []) {
  const body = lines.filter(Boolean).join("\n");
  return `<blockquote>${body}</blockquote>`;
}

export function renderStatusBadge(configured, labelOk = "Активен", labelOff = "Не настроен") {
  return configured ? `🟢 ${esc(labelOk)}` : `⚪ ${esc(labelOff)}`;
}

export { esc, formatLatency, formatTimestamp };
