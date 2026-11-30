/**
 * NODERA Role-Based Access Control (5 Roles).
 * Platform Super Admin does NOT automatically receive unrestricted private content access;
 * workspace permissions are always checked against verified membership.
 */

import { DEFAULT_OWNER_ID } from "../security/access.js";

export const ROLE_PERMISSIONS = {
  owner: new Set([
    "workspace:manage",
    "billing:manage",
    "members:manage",
    "channels:manage",
    "integrations:manage",
    "content:create",
    "content:edit",
    "content:publish_prod",
    "content:publish_test",
    "ai:use",
    "memory:manage",
    "analytics:view",
    "automation:manage"
  ]),
  admin: new Set([
    "members:manage",
    "channels:manage",
    "integrations:manage",
    "content:create",
    "content:edit",
    "content:publish_prod",
    "content:publish_test",
    "ai:use",
    "memory:manage",
    "analytics:view",
    "automation:manage"
  ]),
  editor: new Set([
    "content:create",
    "content:edit",
    "content:publish_test",
    "ai:use",
    "memory:manage",
    "analytics:view"
  ]),
  viewer: new Set(["analytics:view"])
};

export function isPlatformSuperAdmin(telegramId, env = {}) {
  const expected = String(env.OWNER_TELEGRAM_ID || DEFAULT_OWNER_ID).trim();
  return String(telegramId || "").trim() === expected;
}

export function hasWorkspacePermission(roleCode, permission) {
  const perms = ROLE_PERMISSIONS[String(roleCode || "").toLowerCase()];
  return Boolean(perms && perms.has(permission));
}

export function assertWorkspacePermission(ctx, permission) {
  if (!ctx?.workspace?.id || !ctx?.role) {
    throw new Error("UNAUTHORIZED_WORKSPACE_CONTEXT");
  }
  if (!hasWorkspacePermission(ctx.role, permission)) {
    throw new Error(`FORBIDDEN_PERMISSION:${permission}`);
  }
}

export function assertPlatformSuperAdmin(telegramId, env = {}) {
  if (!isPlatformSuperAdmin(telegramId, env)) {
    throw new Error("FORBIDDEN_PLATFORM_SUPER_ADMIN_ONLY");
  }
}
