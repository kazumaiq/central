/**
 * NODERA Verified Workspace Context Resolver.
 *
 * Guarantees that every multi-tenant request resolves:
 *   Telegram User -> Authenticated User -> Verified Workspace Membership -> Role -> Subscription State -> Scoped Repository.
 */

import { isNoderaDbBound, NoderaPlatformRepository } from "./nodera-db.js";
import { isPlatformSuperAdmin } from "./rbac.js";
import { evaluateWorkspaceSubscription } from "./subscriptions.js";

export async function resolveWorkspaceContext(env = {}, telegramUser = {}, { now = new Date() } = {}) {
  if (!isNoderaDbBound(env)) {
    return null;
  }

  const telegramId = String(telegramUser?.id || "").trim();
  if (!telegramId) return null;

  const platform = new NoderaPlatformRepository(env.NODERA_DB, env);
  const superAdmin = isPlatformSuperAdmin(telegramId, env);

  const user = await platform.upsertUser({
    telegramId,
    username: telegramUser.username || "",
    firstName: telegramUser.first_name || "",
    languageCode: telegramUser.language_code || "ru",
    isPlatformAdmin: superAdmin
  });

  let workspace = null;
  let member = null;

  if (user.active_workspace_id) {
    member = await platform.getMembership(user.active_workspace_id, user.id);
    if (member) {
      workspace = await env.NODERA_DB
        .prepare("SELECT * FROM workspaces WHERE id = ? AND status = 'active'")
        .bind(user.active_workspace_id)
        .first();
    }
  }

  if (!workspace) {
    const list = await platform.listUserWorkspaces(user.id);
    if (list.length > 0) {
      workspace = list[0];
      member = { role_code: list[0].role_code };
    }
  }

  const subscriptionState = workspace
    ? await evaluateWorkspaceSubscription(env.NODERA_DB, workspace.id, now)
    : { status: "NONE", active: false, subscription: null };

  return {
    user,
    workspace,
    role: member?.role_code || null,
    isSuperAdmin: superAdmin,
    subscription: subscriptionState,
    platform,
    repo: workspace ? platform.forWorkspace(workspace.id) : null
  };
}
