import { recordDbOperation } from "../state/store.js";

export const KNOWN_DEAD_SUPABASE_HOSTS = new Set([
  "zjwlprncjmtbcdlypdwx.supabase.co"
]);

export const KNOWN_ACTIVE_CXRNER_HOST = "wjhqtrfsuudiogpwwzgx.supabase.co";

const SAFE_KEY_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const SAFE_SYSTEM_PARAMS = new Set(["select", "order", "limit", "offset", "or", "and", "on_conflict"]);
const SAFE_FILTER_PREFIX = /^(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs|cd|ov)\./;

export function normalizeSupabaseOrigin(rawUrl = "") {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

export function diagnoseSupabaseUrl(rawUrl = "") {
  const origin = normalizeSupabaseOrigin(rawUrl);
  if (!origin) {
    return { valid: false, host: "", reason: "URL не задан или некорректен" };
  }
  const host = new URL(origin).hostname.toLowerCase();
  if (KNOWN_DEAD_SUPABASE_HOSTS.has(host)) {
    return {
      valid: false,
      host,
      isDeadLegacyProject: true,
      reason: `Обнаружен устаревший неактивный проект ${host} (DNS ENOTFOUND). Актуальный проект лейбла: ${KNOWN_ACTIVE_CXRNER_HOST}`
    };
  }
  return { valid: true, host, origin };
}

export function applyValidatedPostgrestQuery(url, query = {}) {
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

/**
 * Independent PostgREST HTTP client instance bound to a single physical Supabase project.
 * Never shares credentials, headers, or table allowlists with any other project.
 */
export class IsolatedPostgrestClient {
  constructor({ projectCode, label, url, key, allowedTables = [], writesApproved = false, fetchImpl = null }) {
    this.projectCode = projectCode;
    this.label = label;
    this.rawUrl = String(url || "").trim();
    this.origin = normalizeSupabaseOrigin(url);
    this.key = String(key || "").trim();
    this.allowedTables = new Set(allowedTables);
    this.writesApproved = Boolean(writesApproved);
    this.fetchImpl = fetchImpl || fetch;
  }

  isConfigured() {
    const diag = diagnoseSupabaseUrl(this.rawUrl);
    return Boolean(diag.valid && this.key);
  }

  getUrlDiagnostics() {
    return diagnoseSupabaseUrl(this.rawUrl);
  }

  assertReadAllowed(table) {
    const diag = this.getUrlDiagnostics();
    if (!diag.valid) {
      throw new Error(`${this.label}: ${diag.reason}`);
    }
    if (!this.key) {
      throw new Error(`${this.projectCode} database is not configured`);
    }
    if (!SAFE_KEY_PATTERN.test(String(table || "")) || !this.allowedTables.has(table)) {
      throw new Error(`Table "${table}" is not allowlisted in ${this.label}`);
    }
  }

  assertWriteAllowed(table) {
    this.assertReadAllowed(table);
    if (!this.writesApproved) {
      throw new Error(
        `WRITE_LOCKED_AUDIT_MODE: Запись в ${this.label} (${table}) заблокирована на этапе аудита до отдельного согласования владельца.`
      );
    }
  }

  isJwtKey() {
    return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(this.key);
  }

  buildHeaders(extra = {}) {
    const headers = {
      apikey: this.key,
      accept: "application/json",
      ...extra
    };
    // Legacy Supabase keys are JWTs (eyJ...); modern sb_secret_/sb_publishable_ keys must ONLY use apikey header
    if (this.isJwtKey()) {
      headers.authorization = `Bearer ${this.key}`;
    }
    return headers;
  }

  async select(table, query = {}, timeoutMs = 8000) {
    this.assertReadAllowed(table);
    const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, this.origin);
    applyValidatedPostgrestQuery(url, query);

    const response = await this.fetchImpl(url, {
      method: "GET",
      headers: this.buildHeaders(),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      throw new Error(`Supabase read failed (${this.projectCode}.${table}): HTTP ${response.status}`);
    }
    recordDbOperation("read");
    return response.json();
  }

  async count(table, query = {}, timeoutMs = 6000) {
    this.assertReadAllowed(table);
    const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, this.origin);
    applyValidatedPostgrestQuery(url, { select: "*", ...query });

    const response = await this.fetchImpl(url, {
      method: "HEAD",
      headers: this.buildHeaders({ Prefer: "count=exact" }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      throw new Error(`Supabase count failed (${this.projectCode}.${table}): HTTP ${response.status}`);
    }
    recordDbOperation("read");
    const contentRange = response.headers.get("content-range") || "";
    const match = contentRange.match(/\/(\d+|\*)$/);
    if (!match || match[1] === "*") return 0;
    return Number(match[1]);
  }

  async insert(table, payload, timeoutMs = 8000) {
    this.assertWriteAllowed(table);
    const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, this.origin);
    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: this.buildHeaders({
        "content-type": "application/json",
        Prefer: "return=representation"
      }),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      throw new Error(`Supabase insert failed (${this.projectCode}.${table}): HTTP ${response.status}`);
    }
    recordDbOperation("write");
    const rows = await response.json().catch(() => []);
    return Array.isArray(rows) ? rows[0] || null : rows;
  }

  async upsert(table, payload, onConflict = "id", timeoutMs = 8000) {
    this.assertWriteAllowed(table);
    const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, this.origin);
    if (onConflict && SAFE_KEY_PATTERN.test(onConflict)) {
      url.searchParams.set("on_conflict", onConflict);
    }

    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: this.buildHeaders({
        "content-type": "application/json",
        Prefer: "resolution=merge-duplicates,return=representation"
      }),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      throw new Error(`Supabase upsert failed (${this.projectCode}.${table}): HTTP ${response.status}`);
    }
    recordDbOperation("write");
    const rows = await response.json().catch(() => []);
    return Array.isArray(rows) ? rows[0] || null : rows;
  }

  async update(table, filters = {}, patch = {}, timeoutMs = 8000) {
    this.assertWriteAllowed(table);
    if (Object.keys(filters).length === 0) {
      throw new Error("Refusing unfiltered UPDATE");
    }

    const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, this.origin);
    applyValidatedPostgrestQuery(url, filters);

    const response = await this.fetchImpl(url, {
      method: "PATCH",
      headers: this.buildHeaders({
        "content-type": "application/json",
        Prefer: "return=representation"
      }),
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      throw new Error(`Supabase update failed (${this.projectCode}.${table}): HTTP ${response.status}`);
    }
    recordDbOperation("write");
    return response.json().catch(() => []);
  }

  async delete(table, filters = {}, timeoutMs = 8000) {
    this.assertWriteAllowed(table);
    if (Object.keys(filters).length === 0) {
      throw new Error("Refusing unfiltered DELETE");
    }

    const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, this.origin);
    applyValidatedPostgrestQuery(url, filters);

    const response = await this.fetchImpl(url, {
      method: "DELETE",
      headers: this.buildHeaders({ Prefer: "return=representation" }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      throw new Error(`Supabase delete failed (${this.projectCode}.${table}): HTTP ${response.status}`);
    }
    recordDbOperation("write");
    return response.json().catch(() => []);
  }

  async pingAndInspect(probeTables = []) {
    const diag = this.getUrlDiagnostics();
    if (!this.rawUrl || !this.key) {
      return {
        project: this.projectCode,
        label: this.label,
        configured: false,
        reachable: false,
        writesApproved: this.writesApproved,
        latencyMs: null,
        error: "Не настроены URL или ключ в Cloudflare Secrets"
      };
    }

    if (!diag.valid) {
      return {
        project: this.projectCode,
        label: this.label,
        configured: false,
        reachable: false,
        writesApproved: this.writesApproved,
        latencyMs: null,
        error: diag.reason
      };
    }

    const started = Date.now();
    try {
      const rootUrl = new URL("/rest/v1/", this.origin);
      const response = await this.fetchImpl(rootUrl, {
        method: "GET",
        headers: this.buildHeaders({
          accept: "application/openapi+json, application/json"
        }),
        signal: AbortSignal.timeout(6000)
      });

      const latencyMs = Date.now() - started;
      if (!response.ok) {
        return {
          project: this.projectCode,
          label: this.label,
          host: diag.host,
          configured: true,
          reachable: false,
          writesApproved: this.writesApproved,
          latencyMs,
          error: `HTTP ${response.status}`
        };
      }

      const tableStats = [];
      for (const tbl of probeTables) {
        if (!this.allowedTables.has(tbl)) continue;
        try {
          const cnt = await this.count(tbl, {}, 4000);
          tableStats.push({ table: tbl, ok: true, count: cnt });
        } catch (err) {
          tableStats.push({ table: tbl, ok: false, count: null, error: err?.message || "недоступна" });
        }
      }

      return {
        project: this.projectCode,
        label: this.label,
        host: diag.host,
        configured: true,
        reachable: true,
        writesApproved: this.writesApproved,
        latencyMs,
        tableStats
      };
    } catch (error) {
      return {
        project: this.projectCode,
        label: this.label,
        host: diag.host,
        configured: true,
        reachable: false,
        writesApproved: this.writesApproved,
        latencyMs: Date.now() - started,
        error: error?.name === "TimeoutError" ? "Тайм-аут соединения" : "Ошибка сети / DNS"
      };
    }
  }
}
