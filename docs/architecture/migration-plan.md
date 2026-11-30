# NODERA — Safe Migration Plan (CXRNER CENTRAL 2.0 → NODERA SaaS)

## 1. Non-Destructive Strangler-Fig Strategy

The existing `CXRNER CENTRAL 2.0` production bot continues operating uninterrupted while **NODERA** is built incrementally behind feature/tenant boundaries.

1. **Zero Downtime / Zero Data Loss:** Never drop or rename tables in `cxrner_personal` (D1) or `CXRNER_SUPABASE` (Supabase).
2. **Parallel Database Creation:** Provision a new Cloudflare D1 database `nodera_platform` (binding `NODERA_DB`) alongside the existing `PERSONAL_DB` binding.
3. **Dedicated Flagship Workspace (`ws_cxrner`):** Seed the CXRNER MUSIC workspace for owner Telegram ID `881379104` with:
   - `ai_profiles` populated from `CXRNER_BRAND_VOICE_PROFILE`
   - `knowledge_sources` populated from `CXRNER_KNOWLEDGE` (`https://cxrnermusic.vercel.app/`, `https://music.yandex.ru/label/5978511`)
   - `integrations` linking private `cxrner_ecosystem` (Supabase Read-Only) exclusively to `ws_cxrner`
   - `subscriptions` set to `ACTIVE` (platform founder workspace)
4. **Idempotent Data Migration Script (`scripts/migrate-cxrner-to-nodera.mjs`):**
   - Copies `personal_projects` → `projects`, `personal_tasks` → `tasks`, `personal_notes`/`ideas`/`plans`/`reminders` → `notes`, `personal_ai_memory` → `ai_memories`, `personal_channels` → `connected_channels`, `personal_publish_history` → `publication_history`, and `autopilot_config` → `automation_rules`, all tagged with `workspace_id = 'ws_cxrner'`.
   - Uses `INSERT OR IGNORE` / deterministic IDs so re-running never duplicates records.
   - Verifies row counts before and after migration and writes a migration audit log.
   - **Never** sends any Telegram message or channel post during migration.

---

## 2. Backup & Rollback Strategy

| Step | Action | Rollback |
| :--- | :--- | :--- |
| Before DB Migration | `wrangler d1 export cxrner_personal --remote --output=backups/cxrner_personal.sql` | Keep `PERSONAL_DB` intact and untouched |
| Before Schema Apply | Test all `migrations_nodera/*.sql` against local SQLite runner (`npm test`) | Drop/recreate local `.wrangler/state/v3/d1` |
| Worker Cutover | Deploy with `NODERA_MULTI_TENANT_ENABLED="false"` first (shadow mode for `ws_cxrner`), then `"true"` | Flip env var back to `"false"` or `wrangler rollback` in 1 command |
| Emergency DB Recovery | Cloudflare D1 Time Travel (`wrangler d1 time-travel restore`) | Instant point-in-time restore |

---

## 3. Migration Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| Global in-memory `store.js` leaking state across concurrent tenants | **Critical** (cross-tenant leak) | Replace global `state.settings`, `state.drafts`, `state.channels`, `state.autopilot` with D1-backed workspace-scoped repositories in Phase 1 before enabling public signups |
| Hardcoded `@cxrnermusic` / `881379104` leaking into customer workspaces | **High** (brand/data leak) | Remove all hardcoded tenant defaults from shared services; resolve exclusively from `ctx.workspace` + `ai_profiles` |
| Telegram callback collisions during UI transition | **Medium** (broken buttons) | Keep legacy `cs:`, `ai:`, `cx:`, `pw:`, `own:`, `ap:` routes working for `ws_cxrner` while introducing clean NODERA namespaces (`onb:`, `ws:`, `sub:`, `int:`, `sa:`) |
| Payment webhook spoofing or double-activation | **High** (billing fraud) | Enforce cryptographic webhook signature verification + `UNIQUE(provider_payment_id)` idempotency constraint |
| Unapplied remote D1 migrations causing runtime errors | **Medium** (500s on deploy) | Automated migration check in `/health` and Super Admin panel + explicit pre-deploy checklist |

---

## 4. Cutover Acceptance Gate

Public multi-tenant registration is enabled **only after**:
- All **64 existing CXRNER tests** pass (preserving every CXRNER workflow).
- All **20 mandatory NODERA acceptance tests** (Section 29 of spec) pass — including adversarial cross-workspace isolation tests, trial expiration, payment webhook verification, and secret encryption tests.
