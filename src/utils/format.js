const SECRET_PATTERNS = [
  /bot\d{6,12}:[A-Za-z0-9_-]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /sb_secret_[A-Za-z0-9_-]+/g,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi
];

export function esc(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function stripHtml(value) {
  if (!value) return "";
  return String(value)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

export function truncate(value, maxLen = 300, suffix = "…") {
  const str = String(value ?? "").trim();
  if (str.length <= maxLen) return str;
  return str.slice(0, Math.max(0, maxLen - suffix.length)).trimEnd() + suffix;
}

export function redactSecrets(input, env = {}) {
  let text = String(input ?? "");
  const envSecrets = [
    env?.TELEGRAM_BOT_TOKEN,
    env?.TELEGRAM_WEBHOOK_SECRET,
    env?.SETUP_SECRET,
    env?.GEMINI_API_KEY,
    env?.CXRNER_SUPABASE_SERVICE_ROLE_KEY,
    env?.PERSONAL_SUPABASE_SERVICE_ROLE_KEY
  ].filter((v) => typeof v === "string" && v.length >= 6);

  for (const secret of envSecrets) {
    text = text.split(secret).join("[REDACTED]");
  }

  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (match, prefix) => (prefix ? `${prefix}[REDACTED]` : "[REDACTED]"));
  }

  return text;
}

export function formatTimestamp(isoOrMs) {
  if (!isoOrMs) return "Нет данных";
  try {
    const d = new Date(isoOrMs);
    if (Number.isNaN(d.getTime())) return "Нет данных";
    return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
  } catch {
    return "Нет данных";
  }
}

export function formatLatency(ms) {
  if (typeof ms !== "number" || Number.isNaN(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} мс`;
  return `${(ms / 1000).toFixed(2)} с`;
}

export function formatNumber(num) {
  if (num === null || num === undefined || Number.isNaN(Number(num))) return "Нет данных";
  return new Intl.NumberFormat("ru-RU").format(Number(num));
}

export function generateShortId(prefix = "id") {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  return `${prefix}_${ts}${rand}`;
}
