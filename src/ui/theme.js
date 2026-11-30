import { esc, formatLatency, formatTimestamp } from "../utils/format.js";

export const DIVIDER = "━━━━━━━━━━━━━━━━━━━━";

export function renderHeader(title, subtitle = "") {
  const top = `🟣 <b>CXRNER CENTRAL</b> · <b>${esc(title)}</b>`;
  if (!subtitle) return `${top}\n${DIVIDER}`;
  return `${top}\n<i>${esc(subtitle)}</i>\n${DIVIDER}`;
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
