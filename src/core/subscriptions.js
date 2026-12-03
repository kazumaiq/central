/**
 * NODERA Subscription & Manual Owner Billing Engine.
 *
 * Pricing: 999 RUB / 90 days · Free Pilot: 3 days (1 per eligible account).
 * Payments & PRO activation flow through platform owner (@kazumaiq) via Admin Panel,
 * with full audit trail and zero data deletion upon expiration.
 */

import { generateShortId } from "../utils/format.js";
import { assertPlatformSuperAdmin } from "./rbac.js";

export const TRIAL_DAYS = 3;
export const PRO_DURATION_DAYS = 90;
export const PRO_PRICE_RUB = 999;
export const PRO_PRICE_MINOR = PRO_PRICE_RUB * 100;

export const NEW_YEAR_PROMO = {
  code: "NY2027",
  title: "Новогодняя скидка −20%",
  discountPercent: 20,
  discountedPriceRub: 799,
  startsAt: "2026-12-03T00:00:00+03:00",
  endsAt: "2026-12-10T23:59:59+03:00",
  endsLabel: "до 10 декабря"
};

export function getProPricing(now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const startMs = new Date(NEW_YEAR_PROMO.startsAt).getTime();
  const endMs = new Date(NEW_YEAR_PROMO.endsAt).getTime();
  const promoActive = !Number.isNaN(nowMs) && nowMs >= startMs && nowMs <= endMs;
  const priceRub = promoActive ? NEW_YEAR_PROMO.discountedPriceRub : PRO_PRICE_RUB;
  const daysLeft = promoActive ? Math.max(1, Math.ceil((endMs - nowMs) / (24 * 60 * 60 * 1000))) : 0;

  return {
    basePriceRub: PRO_PRICE_RUB,
    priceRub,
    priceMinor: priceRub * 100,
    durationDays: PRO_DURATION_DAYS,
    promoActive,
    discountPercent: promoActive ? NEW_YEAR_PROMO.discountPercent : 0,
    savingsRub: promoActive ? PRO_PRICE_RUB - priceRub : 0,
    daysLeft,
    promo: promoActive ? NEW_YEAR_PROMO : null
  };
}

function addDaysIso(baseDate, days) {
  return new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export async function getLatestSubscription(db, workspaceId) {
  return db
    .prepare("SELECT * FROM subscriptions WHERE workspace_id = ? ORDER BY rowid DESC LIMIT 1")
    .bind(workspaceId)
    .first();
}

/**
 * Evaluates subscription state against `now` and transitions expired TRIAL/ACTIVE -> EXPIRED
 * WITHOUT deleting any workspace data.
 */
export async function evaluateWorkspaceSubscription(db, workspaceId, now = new Date()) {
  const sub = await getLatestSubscription(db, workspaceId);
  if (!sub) {
    return { status: "EXPIRED", active: false, subscription: null };
  }

  if (sub.status === "SUSPENDED" || sub.status === "CANCELLED" || sub.status === "EXPIRED") {
    return { status: sub.status, active: false, subscription: sub };
  }

  const expiresMs = new Date(sub.expires_at).getTime();
  if (!Number.isNaN(expiresMs) && expiresMs <= now.getTime()) {
    await db
      .prepare("UPDATE subscriptions SET status = 'EXPIRED', updated_at = ? WHERE id = ?")
      .bind(now.toISOString(), sub.id)
      .run();
    const updated = { ...sub, status: "EXPIRED" };
    return { status: "EXPIRED", active: false, subscription: updated };
  }

  return { status: sub.status, active: true, subscription: sub };
}

/**
 * Starts a one-time 3-day free pilot for an eligible user account.
 */
export async function startFreeTrial(platformRepo, { userId, workspaceId, now = new Date() }) {
  const user = await platformRepo.db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
  if (!user) throw new Error("USER_NOT_FOUND");
  if (Number(user.trial_used) === 1) {
    throw new Error("TRIAL_ALREADY_USED");
  }

  const subId = generateShortId("sub");
  const startIso = now.toISOString();
  const expIso = addDaysIso(now, TRIAL_DAYS);

  await platformRepo.db
    .prepare(
      `INSERT INTO subscriptions (id, workspace_id, plan_code, status, provider, started_at, expires_at, created_at, updated_at)
       VALUES (?, ?, 'trial', 'TRIAL', 'trial', ?, ?, ?, ?)`
    )
    .bind(subId, workspaceId, startIso, expIso, startIso, startIso)
    .run();

  await platformRepo.db
    .prepare("UPDATE users SET trial_used = 1, updated_at = ? WHERE id = ?")
    .bind(startIso, userId)
    .run();

  await platformRepo.writeAuditLog({
    workspaceId,
    actorUserId: userId,
    actorRole: "owner",
    action: "subscription.trial_started",
    targetType: "subscription",
    targetId: subId,
    metadata: { expiresAt: expIso }
  });

  return getLatestSubscription(platformRepo.db, workspaceId);
}

/**
 * Creates a pending manual payment request (999 RUB / 90 days) for @kazumaiq review.
 */
export async function createManualPaymentRequest(platformRepo, { userId, workspaceId, note = "", now = new Date() }) {
  const payId = generateShortId("pay");
  const ts = now.toISOString();
  const pricing = getProPricing(now);
  await platformRepo.db
    .prepare(
      `INSERT INTO payments (id, workspace_id, user_id, provider, provider_payment_id, amount_minor, currency, status, note, created_at)
       VALUES (?, ?, ?, 'manual_owner', ?, ?, 'RUB', 'pending', ?, ?)`
    )
    .bind(payId, workspaceId, userId, `manual_${payId}`, pricing.priceMinor, note, ts)
    .run();

  await platformRepo.writeAuditLog({
    workspaceId,
    actorUserId: userId,
    actorRole: "owner",
    action: "billing.manual_request_created",
    targetType: "payment",
    targetId: payId,
    metadata: {
      amountRub: pricing.priceRub,
      durationDays: PRO_DURATION_DAYS,
      ...(pricing.promoActive ? { promoCode: pricing.promo.code, discountPercent: pricing.discountPercent } : {})
    }
  });

  return platformRepo.db.prepare("SELECT * FROM payments WHERE id = ?").bind(payId).first();
}

/**
 * Platform Super Admin (@kazumaiq) approves a payment request and activates PRO (90 days)
 * exclusively for the payment's target workspace.
 */
export async function approveManualPaymentByOwner(
  platformRepo,
  { actorTelegramId, paymentId, durationDays = PRO_DURATION_DAYS, env = {}, now = new Date() }
) {
  assertPlatformSuperAdmin(actorTelegramId, env);

  const payment = await platformRepo.db
    .prepare("SELECT * FROM payments WHERE id = ?")
    .bind(paymentId)
    .first();
  if (!payment) throw new Error("PAYMENT_NOT_FOUND");
  if (payment.status === "paid") {
    const existingSub = await getLatestSubscription(platformRepo.db, payment.workspace_id);
    return { payment, subscription: existingSub, idempotent: true };
  }

  const ts = now.toISOString();
  const currentSub = await getLatestSubscription(platformRepo.db, payment.workspace_id);
  const currentExpMs = currentSub?.expires_at ? new Date(currentSub.expires_at).getTime() : 0;
  const baseDate =
    currentSub?.status === "ACTIVE" && currentExpMs > now.getTime() ? new Date(currentExpMs) : now;
  const newExpiresIso = addDaysIso(baseDate, durationDays);

  const subId = generateShortId("sub");
  // Supersede previous TRIAL/ACTIVE rows for this workspace so stats and status stay 100% accurate
  await platformRepo.db
    .prepare(
      `UPDATE subscriptions
       SET status = 'CANCELLED', cancelled_at = ?, updated_at = ?
       WHERE workspace_id = ? AND status IN ('TRIAL', 'ACTIVE')`
    )
    .bind(ts, ts, payment.workspace_id)
    .run();

  await platformRepo.db
    .prepare(
      `INSERT INTO subscriptions (id, workspace_id, plan_code, status, provider, payment_id, transaction_ref, started_at, expires_at, created_at, updated_at)
       VALUES (?, ?, 'pro_90d', 'ACTIVE', 'manual_owner', ?, ?, ?, ?, ?, ?)`
    )
    .bind(subId, payment.workspace_id, payment.id, payment.provider_payment_id || payment.id, ts, newExpiresIso, ts, ts)
    .run();

  await platformRepo.db
    .prepare(
      `UPDATE payments SET status = 'paid', subscription_id = ?, approved_by_user_id = ?, paid_at = ? WHERE id = ?`
    )
    .bind(subId, String(actorTelegramId), ts, payment.id)
    .run();

  await platformRepo.writeAuditLog({
    workspaceId: payment.workspace_id,
    actorUserId: String(actorTelegramId),
    actorRole: "platform_super_admin",
    action: "billing.manual_payment_approved",
    targetType: "subscription",
    targetId: subId,
    metadata: { paymentId: payment.id, durationDays, expiresAt: newExpiresIso }
  });

  const updatedPayment = await platformRepo.db.prepare("SELECT * FROM payments WHERE id = ?").bind(payment.id).first();
  const updatedSub = await getLatestSubscription(platformRepo.db, payment.workspace_id);
  return { payment: updatedPayment, subscription: updatedSub, idempotent: false };
}

/**
 * Platform Super Admin (@kazumaiq) can also grant/extend PRO directly by target Telegram ID or workspaceId.
 */
export async function grantProByOwner(
  platformRepo,
  { actorTelegramId, workspaceId, durationDays = PRO_DURATION_DAYS, note = "Выдано владельцем", env = {}, now = new Date() }
) {
  assertPlatformSuperAdmin(actorTelegramId, env);
  const ws = await platformRepo.db.prepare("SELECT * FROM workspaces WHERE id = ?").bind(workspaceId).first();
  if (!ws) throw new Error("WORKSPACE_NOT_FOUND");

  const pay = await createManualPaymentRequest(platformRepo, {
    userId: ws.owner_user_id,
    workspaceId: ws.id,
    note
  });
  return approveManualPaymentByOwner(platformRepo, {
    actorTelegramId,
    paymentId: pay.id,
    durationDays,
    env,
    now
  });
}

export async function suspendSubscriptionByOwner(
  platformRepo,
  { actorTelegramId, workspaceId, env = {}, now = new Date() }
) {
  assertPlatformSuperAdmin(actorTelegramId, env);
  const sub = await getLatestSubscription(platformRepo.db, workspaceId);
  if (!sub) return null;
  await platformRepo.db
    .prepare("UPDATE subscriptions SET status = 'SUSPENDED', updated_at = ? WHERE id = ?")
    .bind(now.toISOString(), sub.id)
    .run();
  await platformRepo.writeAuditLog({
    workspaceId,
    actorUserId: String(actorTelegramId),
    actorRole: "platform_super_admin",
    action: "subscription.suspended",
    targetType: "subscription",
    targetId: sub.id
  });
  return getLatestSubscription(platformRepo.db, workspaceId);
}

export async function listPendingPayments(db, limit = 15) {
  const res = await db
    .prepare(
      `SELECT p.*, u.telegram_id, u.username, u.first_name, w.name AS workspace_name
       FROM payments p
       JOIN users u ON u.id = p.user_id
       JOIN workspaces w ON w.id = p.workspace_id
       WHERE p.status = 'pending'
       ORDER BY p.created_at DESC
       LIMIT ?`
    )
    .bind(limit)
    .all();
  return res.results || [];
}
