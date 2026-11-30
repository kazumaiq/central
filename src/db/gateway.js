import { isOwner } from "../security/access.js";
import { createCxrnerAdapter } from "./cxrner-adapter.js";
import { createPersonalAdapter } from "./personal-adapter.js";

/**
 * Unified Data Access Gateway for CXRNER CENTRAL.
 * Provides a clean, single entrypoint for bot modules while strictly preserving:
 * 1) Physical database isolation (zero cross-DB joins or shared clients);
 * 2) Owner-only access control on Personal DB;
 * 3) Stage 1 Read-Only Audit Mode unless writes are explicitly unlocked via ENV.
 */
export function createDataGateway(env = {}, context = {}) {
  const cxrner = createCxrnerAdapter(env);
  const personalInternal = createPersonalAdapter(env);
  const actorId = context.userId || null;

  const personalGuard = () => {
    if (!isOwner(actorId, env)) {
      throw new Error("OWNER_ACCESS_REQUIRED: Личная база доступна исключительно владельцу (881379104).");
    }
    personalInternal.assertNoCollision();
    return personalInternal;
  };

  return {
    cxrner,

    personal: {
      isConfigured: () => personalInternal.isConfigured(),
      isWritesApproved: () => personalInternal.isWritesApproved(),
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
      const [cxReport, pwReport] = await Promise.all([
        cxrner.ping(),
        personalInternal.ping()
      ]);
      return {
        auditModeReadOnly: !cxrner.client.writesApproved && !personalInternal.isWritesApproved(),
        isolationIntact: !personalInternal.isolationViolation,
        cxrner: cxReport,
        personal: pwReport
      };
    }
  };
}
