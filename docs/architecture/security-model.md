# NODERA — Security & Multi-Tenant Isolation Model

## 1. Threat Model & Core Invariants

1. **No Cross-Tenant Data Leakage:** A user in Workspace A must never read, edit, or publish drafts, memories, channels, tasks, or integrations belonging to Workspace B — even by forging callback data (`cs:prv:dr_other`), commands, or API parameters.
2. **No Unauthorized Publication:** Publishing requires `publish_content` permission + explicit confirmation bound to `(workspace_id, draft_id, channel_id, chat_id)` + pre-flight bot admin verification + idempotency key.
3. **No Secret Exposure:** Customer API keys and platform secrets never appear in Telegram messages, AI prompts, audit logs, or error stacks.
4. **Private CXRNER Protection:** `CXRNER_SUPABASE_URL` and `CXRNER_SUPABASE_SERVICE_ROLE_KEY` are only accessible when `workspace.id === env.CXRNER_WORKSPACE_ID` (verified in DB), never exposed to other tenants.

---

## 2. Role-Based Access Control (RBAC)

| Permission | Platform Super Admin | Workspace Owner | Workspace Admin | Editor | Viewer |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Platform metrics, flags, billing ops | Yes | No | No | No | No |
| Private customer content (by default) | **No** (audited break-glass only) | Yes | Yes | Yes | Read |
| Manage workspace billing & delete workspace | Support override (logged) | Yes | No | No | No |
| Manage members & roles | No | Yes | Yes (non-owner) | No | No |
| Connect/disconnect Telegram channels | No | Yes | Yes | No | No |
| Manage encrypted integrations & secrets | No | Yes | Yes | No | No |
| Create/edit drafts, AI chat, memory | No | Yes | Yes | Yes | No |
| Approve & publish to Production channel | No | Yes | Optional | No | No |
| Publish to Test channel | No | Yes | Yes | Yes | No |
| View analytics & history | Aggregated only | Yes | Yes | Yes | Yes |

---

## 3. Repository-Level Tenant Scoping

- Every D1 data-access method in `src/db/nodera-d1.js` is instantiated via `createWorkspaceRepository(env.NODERA_DB, ctx.workspace.id)` — raw unscoped queries are forbidden in feature modules.
- Every `SELECT`, `UPDATE`, and `DELETE` includes `WHERE workspace_id = ?` as a parameterized bind variable (SQL injection impossible).
- Callback data carries only opaque short IDs (e.g., `cs:prv:dr_a1b2c3`), never `workspace_id`; the handler always queries `WHERE id = ? AND workspace_id = ?`. If not found, it returns a generic "Not found" without revealing existence in another workspace.

---

## 4. Encryption at Rest for Customer Secrets

- **Algorithm:** AES-256-GCM using native Cloudflare Workers `crypto.subtle` (WebCrypto, zero external dependencies).
- **Master Key:** `NODERA_ENCRYPTION_KEY` (32-byte base64 key stored exclusively in Cloudflare Worker Secrets, with `NODERA_ENCRYPTION_KEY_PREV` for zero-downtime key rotation).
- **Per-Record IV & AAD:** Unique 96-bit random IV per secret; Additional Authenticated Data (AAD) binds `workspace_id + ":" + integration_id + ":" + secret_name` so ciphertext cannot be transplanted across workspaces.
- **Revocation:** Setting `revoked_at` immediately invalidates decryption and records an `audit_logs` event.
- **Redaction:** `redactSecrets()` strips both platform secrets and any decrypted workspace secret before logging or replying to Telegram.

---

## 5. Webhook, Billing & Abuse Protections

- **Telegram Webhook Verification:** Constant-time comparison of `x-telegram-bot-api-secret-token` against `TELEGRAM_WEBHOOK_SECRET` + `update_id` idempotency guard.
- **Payment Verification:** Subscriptions transition to `ACTIVE` only after cryptographic signature verification of a payment provider webhook (or Telegram `successful_payment` update from Telegram Bot API). User screenshots are never accepted as proof of payment.
- **Rate Limiting & Quotas:** Per-user UI/AI rate limits + per-workspace daily/monthly AI request & token quotas stored in `usage_records`.
- **Prompt Injection Defense:** External URLs, Telegram forwards, and external DB rows are wrapped in untrusted-data containers (`wrapUntrustedData`) and sanitized before entering AI prompts.
