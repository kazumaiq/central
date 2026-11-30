import { IsolatedPostgrestClient, normalizeSupabaseOrigin } from "./base-client.js";

export const PERSONAL_WORKSPACE_TABLES = [
  "personal_items",
  "personal_projects",
  "personal_tasks",
  "personal_notes",
  "central_kv",
  "central_audit_log"
];

function mergeAllowlist(extraCsv = "") {
  const extra = String(extraCsv || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...PERSONAL_WORKSPACE_TABLES, ...extra]));
}

/**
 * Physically isolated database adapter exclusively for the Owner's Personal DB.
 * Rejects configuration if PERSONAL_SUPABASE_URL points to the same Supabase project as CXRNER_SUPABASE_URL.
 */
export class PersonalDatabaseAdapter {
  constructor(env = {}) {
    const cxOrigin = normalizeSupabaseOrigin(env.CXRNER_SUPABASE_URL);
    const pwOrigin = normalizeSupabaseOrigin(env.PERSONAL_SUPABASE_URL);

    this.isolationViolation = Boolean(cxOrigin && pwOrigin && cxOrigin === pwOrigin);

    // Locked during Stage 1 Audit unless PERSONAL_DB_WRITES_APPROVED="true" is explicitly set
    const writesApproved =
      !this.isolationViolation &&
      String(env.PERSONAL_DB_WRITES_APPROVED || "").toLowerCase() === "true";

    this.client = new IsolatedPostgrestClient({
      projectCode: "personal",
      label: "Personal DB (Owner Isolated)",
      url: this.isolationViolation ? "" : env.PERSONAL_SUPABASE_URL,
      key: this.isolationViolation ? "" : env.PERSONAL_SUPABASE_SERVICE_ROLE_KEY,
      allowedTables: mergeAllowlist(env.PERSONAL_ALLOWED_TABLES),
      writesApproved,
      fetchImpl: env.__supabaseFetch || null
    });
  }

  assertNoCollision() {
    if (this.isolationViolation) {
      throw new Error(
        "PHYSICAL_ISOLATION_VIOLATION: PERSONAL_SUPABASE_URL совпадает с CXRNER_SUPABASE_URL. Физическое объединение личной базы и базы лейбла запрещено."
      );
    }
  }

  isConfigured() {
    if (this.isolationViolation) return false;
    return this.client.isConfigured();
  }

  isWritesApproved() {
    return this.client.writesApproved;
  }

  getAllowedTables() {
    return this.client.allowedTables;
  }

  async selectRows(table, query = {}, timeoutMs = 8000) {
    this.assertNoCollision();
    return this.client.select(table, query, timeoutMs);
  }

  async countRows(table, query = {}, timeoutMs = 6000) {
    this.assertNoCollision();
    return this.client.count(table, query, timeoutMs);
  }

  async ping(probeTables = ["personal_items", "central_kv", "central_audit_log"]) {
    if (this.isolationViolation) {
      return {
        project: "personal",
        label: "Personal DB (Owner Isolated)",
        configured: false,
        reachable: false,
        writesApproved: false,
        latencyMs: null,
        error: "Конфликт изоляции: PERSONAL_SUPABASE_URL совпадает с CXRNER_SUPABASE_URL"
      };
    }
    return this.client.pingAndInspect(probeTables);
  }

  async insertRow(table, payload, timeoutMs = 8000) {
    this.assertNoCollision();
    return this.client.insert(table, payload, timeoutMs);
  }

  async upsertRow(table, payload, onConflict = "id", timeoutMs = 8000) {
    this.assertNoCollision();
    return this.client.upsert(table, payload, onConflict, timeoutMs);
  }

  async updateRows(table, filters = {}, patch = {}, timeoutMs = 8000) {
    this.assertNoCollision();
    return this.client.update(table, filters, patch, timeoutMs);
  }

  async deleteRows(table, filters = {}, timeoutMs = 8000) {
    this.assertNoCollision();
    return this.client.delete(table, filters, timeoutMs);
  }
}

export function createPersonalAdapter(env = {}) {
  return new PersonalDatabaseAdapter(env);
}
