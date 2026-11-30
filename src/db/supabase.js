import { recordDbOperation } from "../state/store.js";

/**
 * Default reviewed table allowlists derived from the actual CXRNER MUSIC Supabase migrations
 * and the isolated Personal Workspace schema. Additional tables can be appended via env vars.
 */
export const DEFAULT_CXRNER_TABLES = [
  "cxrner_public_releases",
  "cxrner_forms",
  "artists_config",
  "releases_config",
  "featured_release",
  "cxrner_artist_profiles",
  "cxrner_telegram_profiles",
  "cxrner_profiles",
  "cxrner_artist_verifications",
  "smart_links",
  "cxrner_links",
  "smart_link_analytics",
  "cxrner_link_events",
  "cxrner_news",
  "cxrner_admin_audit_log",
  "system_logs",
  "cxrner_royalties",
  "cxrner_payouts"
];

export const DEFAULT_PERSONAL_TABLES = [
  "personal_items",
  "personal_projects",
  "personal_tasks",
  "personal_notes",
  "central_kv",
  "central_audit_log"
];

const SAFE_KEY_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const SAFE_SYSTEM_PARAMS = new Set(["select", "order", "limit", "offset", "or", "and", "on_conflict"]);
const SAFE_FILTER_PREFIX = /^(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs|cd|ov)\./;

function parseAllowlist(value = "", defaults = []) {
  const extra = String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return new Set([...defaults, ...extra]);
}

export function getProjectConfig(env = {}, project) {
  if (project === "cxrner") {
    return {
      project: "cxrner",
      label: "CXRNER DB",
      url: env.CXRNER_SUPABASE_URL,
      key: env.CXRNER_SUPABASE_SERVICE_ROLE_KEY,
      tables: parseAllowlist(env.CXRNER_ALLOWED_TABLES, DEFAULT_CXRNER_TABLES)
    };
  }

  if (project === "personal") {
    return {
      project: "personal",
      label: "Personal DB",
      url: env.PERSONAL_SUPABASE_URL,
      key: env.PERSONAL_SUPABASE_SERVICE_ROLE_KEY,
      tables: parseAllowlist(env.PERSONAL_ALLOWED_TABLES, DEFAULT_PERSONAL_TABLES)
    };
  }

  throw new Error("Unknown database project");
}

function validateTableAccess(config, table) {
  if (!config.url || !config.key) {
    throw new Error(`${config.project} database is not configured`);
  }
  if (!SAFE_KEY_PATTERN.test(String(table || "")) || !config.tables.has(table)) {
    throw new Error(`Table "${table}" is not allowlisted`);
  }
}

function applyPostgrestQuery(url, query = {}) {
  for (const [key, rawVal] of Object.entries(query)) {
    if (rawVal === undefined || rawVal === null) continue;
    const value = String(rawVal);

    if (!SAFE_SYSTEM_PARAMS.has(key) && !SAFE_KEY_PATTERN.test(key)) {
      throw new Error(`Unsupported query key: ${key}`);
    }
    if (value.length > 500 || /[\x00-\x1F\x7F]/.test(value)) {
      throw new Error("Invalid query parameter value");
    }
    if (!SAFE_SYSTEM_PARAMS.has(key) && !SAFE_FILTER_PREFIX.test(value)) {
      throw new Error(`Invalid PostgREST filter operator for ${key}`);
    }

    url.searchParams.set(key, value);
  }
}

function buildHeaders(config, extra = {}) {
  return {
    apikey: config.key,
    authorization: `Bearer ${config.key}`,
    accept: "application/json",
    ...extra
  };
}

/**
 * Validated table read via Supabase PostgREST.
 * Never pass credentials or raw SQL to the language model.
 */
export async function selectRows(env, project, table, query = {}, timeoutMs = 8000) {
  const config = getProjectConfig(env, project);
  validateTableAccess(config, table);

  const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, config.url);
  applyPostgrestQuery(url, query);

  const response = await fetch(url, {
    method: "GET",
    headers: buildHeaders(config),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    throw new Error(`Supabase read failed (${table}): HTTP ${response.status}`);
  }
  recordDbOperation("read");
  return response.json();
}

/**
 * Exact row count via HEAD + Prefer: count=exact without downloading full table payload.
 */
export async function countRows(env, project, table, query = {}, timeoutMs = 6000) {
  const config = getProjectConfig(env, project);
  validateTableAccess(config, table);

  const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, config.url);
  applyPostgrestQuery(url, { select: "*", ...query });

  const response = await fetch(url, {
    method: "HEAD",
    headers: buildHeaders(config, { Prefer: "count=exact" }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    throw new Error(`Supabase count failed (${table}): HTTP ${response.status}`);
  }

  recordDbOperation("read");
  const contentRange = response.headers.get("content-range") || "";
  const match = contentRange.match(/\/(\d+|\*)$/);
  if (!match || match[1] === "*") return 0;
  return Number(match[1]);
}

export async function insertRow(env, project, table, payload, timeoutMs = 8000) {
  const config = getProjectConfig(env, project);
  validateTableAccess(config, table);

  const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, config.url);
  const response = await fetch(url, {
    method: "POST",
    headers: buildHeaders(config, {
      "content-type": "application/json",
      Prefer: "return=representation"
    }),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    throw new Error(`Supabase insert failed (${table}): HTTP ${response.status}`);
  }
  recordDbOperation("write");
  const rows = await response.json().catch(() => []);
  return Array.isArray(rows) ? rows[0] || null : rows;
}

export async function upsertRow(env, project, table, payload, onConflict = "id", timeoutMs = 8000) {
  const config = getProjectConfig(env, project);
  validateTableAccess(config, table);

  const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, config.url);
  if (onConflict && SAFE_KEY_PATTERN.test(onConflict)) {
    url.searchParams.set("on_conflict", onConflict);
  }

  const response = await fetch(url, {
    method: "POST",
    headers: buildHeaders(config, {
      "content-type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation"
    }),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    throw new Error(`Supabase upsert failed (${table}): HTTP ${response.status}`);
  }
  recordDbOperation("write");
  const rows = await response.json().catch(() => []);
  return Array.isArray(rows) ? rows[0] || null : rows;
}

export async function updateRows(env, project, table, filters = {}, patch = {}, timeoutMs = 8000) {
  const config = getProjectConfig(env, project);
  validateTableAccess(config, table);

  if (Object.keys(filters).length === 0) {
    throw new Error("Refusing unfiltered UPDATE");
  }

  const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, config.url);
  applyPostgrestQuery(url, filters);

  const response = await fetch(url, {
    method: "PATCH",
    headers: buildHeaders(config, {
      "content-type": "application/json",
      Prefer: "return=representation"
    }),
    body: JSON.stringify(patch),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    throw new Error(`Supabase update failed (${table}): HTTP ${response.status}`);
  }
  recordDbOperation("write");
  return response.json().catch(() => []);
}

export async function deleteRows(env, project, table, filters = {}, timeoutMs = 8000) {
  const config = getProjectConfig(env, project);
  validateTableAccess(config, table);

  if (Object.keys(filters).length === 0) {
    throw new Error("Refusing unfiltered DELETE");
  }

  const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, config.url);
  applyPostgrestQuery(url, filters);

  const response = await fetch(url, {
    method: "DELETE",
    headers: buildHeaders(config, { Prefer: "return=representation" }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    throw new Error(`Supabase delete failed (${table}): HTTP ${response.status}`);
  }
  recordDbOperation("write");
  return response.json().catch(() => []);
}

export async function checkProjectConfigured(env, project) {
  const config = getProjectConfig(env, project);
  return Boolean(config.url && config.key);
}

/**
 * Live connectivity & read check against PostgREST root / probe tables.
 */
export async function pingDatabase(env, project, probeTables = []) {
  const config = getProjectConfig(env, project);
  if (!config.url || !config.key) {
    return {
      configured: false,
      reachable: false,
      latencyMs: null,
      error: "Не настроены URL или ключ в Cloudflare Secrets"
    };
  }

  const started = Date.now();
  try {
    const rootUrl = new URL("/rest/v1/", config.url);
    const response = await fetch(rootUrl, {
      method: "GET",
      headers: {
        apikey: config.key,
        authorization: `Bearer ${config.key}`,
        accept: "application/openapi+json, application/json"
      },
      signal: AbortSignal.timeout(6000)
    });

    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        configured: true,
        reachable: false,
        latencyMs,
        error: `HTTP ${response.status}`
      };
    }

    const tableStats = [];
    for (const tbl of probeTables) {
      if (!config.tables.has(tbl)) continue;
      try {
        const count = await countRows(env, project, tbl, {}, 4000);
        tableStats.push({ table: tbl, ok: true, count });
      } catch (err) {
        tableStats.push({ table: tbl, ok: false, count: null, error: err?.message || "недоступна" });
      }
    }

    return {
      configured: true,
      reachable: true,
      latencyMs,
      tableStats
    };
  } catch (error) {
    return {
      configured: true,
      reachable: false,
      latencyMs: Date.now() - started,
      error: error?.name === "TimeoutError" ? "Тайм-аут соединения" : "Ошибка сети"
    };
  }
}
