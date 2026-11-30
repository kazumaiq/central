import { isOwner } from "../security/access.js";
import { createCxrnerAdapter } from "./cxrner-adapter.js";
import { createPersonalAdapter } from "./personal-adapter.js";
import { createPersonalD1Service, isD1Bound } from "./personal-d1-service.js";

/**
 * Unified Data Access Gateway for CXRNER CENTRAL.
 * Provides a clean, single entrypoint for bot modules while strictly preserving:
 * 1) Physical database isolation (zero cross-DB joins or shared clients);
 * 2) Owner-only access control on Personal DB (Cloudflare D1 cxrner_personal & legacy adapter);
 * 3) Stage 1 Read-Only Audit Mode on Supabase unless writes are explicitly unlocked via ENV.
 */
export function createDataGateway(env = {}, context = {}) {
  const cxrner = createCxrnerAdapter(env);
  const personalInternal = createPersonalAdapter(env);
  const actorId = context.userId || null;
  const personalD1 = createPersonalD1Service(env, actorId);

  const personalGuard = () => {
    if (!isOwner(actorId, env)) {
      throw new Error("OWNER_ACCESS_REQUIRED: Личная база доступна исключительно владельцу (881379104).");
    }
    personalInternal.assertNoCollision();
    return personalInternal;
  };

  return {
    cxrner,
    personalD1,

    personal: {
      isConfigured: () => isD1Bound(env) || personalInternal.isConfigured(),
      isD1Bound: () => isD1Bound(env),
      isSupabaseConfigured: () => personalInternal.isConfigured(),
      isWritesApproved: () => isD1Bound(env) || personalInternal.isWritesApproved(),
      hasCollision: () => personalInternal.isolationViolation,
      selectRows: async (table, query, timeoutMs) => personalGuard().selectRows(table, query, timeoutMs),
      countRows: async (table, query, timeoutMs) => personalGuard().countRows(table, query, timeoutMs),
      insertRow: async (table, payload, timeoutMs) => personalGuard().insertRow(table, payload, timeoutMs),
      upsertRow: async (table, payload, onConflict, timeoutMs) =>
        personalGuard().upsertRow(table, payload, onConflict, timeoutMs),
      updateRows: async (table, filters, patch, timeoutMs) =>
        personalGuard().updateRows(table, filters, patch, timeoutMs),
      deleteRows: async (table, filters, timeoutMs) => personalGuard().deleteRows(table, filters, timeoutMs),
      ping: async (probeTables) => personalGuard().ping(probeTables)
    },

    async auditAllDatabases() {
      const [cxReport, pwReport, d1Report] = await Promise.all([
        cxrner.ping(),
        personalInternal.ping(),
        isD1Bound(env) && isOwner(actorId, env)
          ? personalD1.inspectHealth()
          : Promise.resolve({ bound: isD1Bound(env), reachable: false })
      ]);
      return {
        auditModeReadOnly: !cxrner.client.writesApproved && !personalInternal.isWritesApproved(),
        isolationIntact: !personalInternal.isolationViolation,
        cxrner: cxReport,
        personal: pwReport,
        personalD1: d1Report
      };
    }
  };
}
