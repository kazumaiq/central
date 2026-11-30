import {
  createCxrnerAdapter,
  CXRNER_ECOSYSTEM_TABLES
} from "./cxrner-adapter.js";
import {
  createPersonalAdapter,
  PERSONAL_WORKSPACE_TABLES
} from "./personal-adapter.js";
import { createDataGateway } from "./gateway.js";

export const DEFAULT_CXRNER_TABLES = CXRNER_ECOSYSTEM_TABLES;
export const DEFAULT_PERSONAL_TABLES = PERSONAL_WORKSPACE_TABLES;
export { createCxrnerAdapter, createPersonalAdapter, createDataGateway };

function resolveAdapter(env = {}, project) {
  if (project === "cxrner") return createCxrnerAdapter(env);
  if (project === "personal") return createPersonalAdapter(env);
  throw new Error("Unknown database project");
}

export function getProjectConfig(env = {}, project) {
  const adapter = resolveAdapter(env, project);
  return {
    project,
    label: adapter.client.label,
    url: adapter.client.rawUrl,
    key: adapter.client.key,
    writesApproved: adapter.client.writesApproved,
    tables: adapter.getAllowedTables()
  };
}

export async function selectRows(env, project, table, query = {}, timeoutMs = 8000) {
  return resolveAdapter(env, project).selectRows(table, query, timeoutMs);
}

export async function countRows(env, project, table, query = {}, timeoutMs = 6000) {
  return resolveAdapter(env, project).countRows(table, query, timeoutMs);
}

export async function insertRow(env, project, table, payload, timeoutMs = 8000) {
  return resolveAdapter(env, project).insertRow(table, payload, timeoutMs);
}

export async function upsertRow(env, project, table, payload, onConflict = "id", timeoutMs = 8000) {
  return resolveAdapter(env, project).upsertRow(table, payload, onConflict, timeoutMs);
}

export async function updateRows(env, project, table, filters = {}, patch = {}, timeoutMs = 8000) {
  return resolveAdapter(env, project).updateRows(table, filters, patch, timeoutMs);
}

export async function deleteRows(env, project, table, filters = {}, timeoutMs = 8000) {
  return resolveAdapter(env, project).deleteRows(table, filters, timeoutMs);
}

export async function checkProjectConfigured(env, project) {
  return resolveAdapter(env, project).isConfigured();
}

export async function pingDatabase(env, project, probeTables = []) {
  const adapter = resolveAdapter(env, project);
  return probeTables.length > 0 ? adapter.ping(probeTables) : adapter.ping();
}
