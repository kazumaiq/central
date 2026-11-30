import { recordError } from "../state/store.js";
import { IsolatedPostgrestClient } from "./base-client.js";

/**
 * Complete inventory of existing CXRNER MUSIC Ecosystem tables discovered across
 * kazumaiq/cxrnermusic (migrations 001–006) and kazumaiq/cxner-music-bot (@moder_cxrner_bot).
 *
 * Strictly Read-Only by default so @moder_cxrner_bot and cxrnermusic.com are never disrupted.
 */
export const CXRNER_ECOSYSTEM_TABLES = [
  // Distribution, Releases & Submissions (shared with @moder_cxrner_bot & website)
  "cxrner_forms",
  "cxrner_public_releases",
  "cxrner_releases",
  "cxrner_cold_rush_submissions",
  "releases_config",
  "featured_release",

  // Artists, Profiles & Verifications
  "artists_config",
  "cxrner_profiles",
  "cxrner_artist_profiles",
  "cxrner_telegram_profiles",
  "cxrner_cabinet_users",
  "cxrner_users",
  "cxrner_artist_verifications",
  "cxrner_artist_follows",

  // Smart Links (Dual-contour: Web Platform v1 + Bot/MiniApp v2)
  "smart_links",
  "smart_link_platforms",
  "smart_link_analytics",
  "slug_history",
  "presave_subscribers",
  "cxrner_links",
  "cxrner_link_events",

  // Royalties, Payouts & Listening Telemetry
  "cxrner_payouts",
  "cxrner_revenue_events",
  "cxrner_royalties",
  "cxrner_listen_events",

  // Gamification (CXRNER DROP & CXP) & Referrals
  "cxrner_cxp_wallet",
  "cxrner_cxp_transactions",
  "cxrner_drop_cases",
  "cxrner_drop_catalog_items",
  "cxrner_drop_inventory",
  "cxrner_drop_history",
  "special_reward_claims",
  "cxrner_achievements",
  "cxrner_referrals",
  "cxrner_referral_rewards",
  "cxrner_referral_events",

  // Community, Notifications, News & System Logs
  "cxrner_notifications",
  "cxrner_release_engagements",
  "cxrner_interactions",
  "cxrner_comments",
  "cxrner_comment_likes",
  "cxrner_news",
  "cxrner_platform_settings",
  "cxrner_admin_audit_log",
  "system_logs"
];

function mergeAllowlist(extraCsv = "") {
  const extra = String(extraCsv || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...CXRNER_ECOSYSTEM_TABLES, ...extra]));
}

export class CxrnerDatabaseAdapter {
  constructor(env = {}) {
    // CXRNER DB is strictly Read-Only unless owner explicitly sets CXRNER_DB_WRITES_APPROVED="true"
    const writesApproved = String(env.CXRNER_DB_WRITES_APPROVED || "").toLowerCase() === "true";
    this.lastError = "";
    this.client = new IsolatedPostgrestClient({
      projectCode: "cxrner",
      label: "CXRNER DB (Label Ecosystem)",
      url: env.CXRNER_SUPABASE_URL || env.SUPABASE_URL,
      key:
        env.CXRNER_SUPABASE_SERVICE_ROLE_KEY ||
        env.CXRNER_SUPABASE_KEY ||
        env.SUPABASE_SERVICE_ROLE_KEY ||
        env.SUPABASE_ANON_KEY,
      allowedTables: mergeAllowlist(env.CXRNER_ALLOWED_TABLES),
      writesApproved,
      fetchImpl: env.__supabaseFetch || null
    });
  }

  isConfigured() {
    return this.client.isConfigured();
  }

  getAllowedTables() {
    return this.client.allowedTables;
  }

  async selectRows(table, query = {}, timeoutMs = 8000) {
    return this.client.select(table, query, timeoutMs);
  }

  async safeSelect(table, query = {}, timeoutMs = 5500) {
    if (!this.isConfigured()) return null;
    try {
      const rows = await this.client.select(table, query, timeoutMs);
      return Array.isArray(rows) ? rows : [];
    } catch (err) {
      const msg = String(err?.message || err || "");
      // Retry without order/narrow column projection if schema column name differs (HTTP 400)
      if (msg.includes("HTTP 400") && (query.order || (query.select && query.select !== "*"))) {
        try {
          const rows = await this.client.select(
            table,
            { select: "*", limit: query.limit || "250" },
            timeoutMs
          );
          return Array.isArray(rows) ? rows : [];
        } catch (err2) {
          this.lastError = String(err2?.message || err2 || msg);
          recordError("cxrner_db", `${table}: ${this.lastError}`);
          return null;
        }
      }
      if (!msg.includes("HTTP 404")) {
        this.lastError = msg;
        recordError("cxrner_db", `${table}: ${msg}`);
      }
      return null;
    }
  }

  async countRows(table, query = {}, timeoutMs = 6000) {
    return this.client.count(table, query, timeoutMs);
  }

  async ping(probeTables = [
    "cxrner_forms",
    "cxrner_public_releases",
    "cxrner_artist_profiles",
    "cxrner_telegram_profiles",
    "smart_links",
    "cxrner_links",
    "cxrner_cold_rush_submissions",
    "cxrner_payouts"
  ]) {
    return this.client.pingAndInspect(probeTables);
  }

  // Write methods remain guarded by client.writesApproved (locked in Audit Stage)
  async insertRow(table, payload, timeoutMs = 8000) {
    return this.client.insert(table, payload, timeoutMs);
  }

  async upsertRow(table, payload, onConflict = "id", timeoutMs = 8000) {
    return this.client.upsert(table, payload, onConflict, timeoutMs);
  }

  async updateRows(table, filters = {}, patch = {}, timeoutMs = 8000) {
    return this.client.update(table, filters, patch, timeoutMs);
  }

  async deleteRows(table, filters = {}, timeoutMs = 8000) {
    return this.client.delete(table, filters, timeoutMs);
  }
}

export function createCxrnerAdapter(env = {}) {
  return new CxrnerDatabaseAdapter(env);
}
