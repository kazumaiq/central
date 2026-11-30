# NODERA — Master Architecture Specification

> **Status:** Phase 0 Technical Audit Complete — Ready for Architectural Review  
> **Source System:** CXRNER CENTRAL 2.0 (`kazumaiq/central`, 15,320 LOC, 64 passing tests)  
> **Target System:** NODERA Multi-Tenant AI SaaS Platform (999 RUB / 90 days · 3-day free pilot)

---

## 1. Architecture Documentation Index

Detailed specifications created during Phase 0:
- [current-state.md](./architecture/current-state.md) — Complete inventory of existing code, ENV variables (names only), Telegram routing, D1/Supabase schemas, and single-tenant debt.
- [target-state.md](./architecture/target-state.md) — Target modular SaaS architecture (`NODERA CORE` + `NODERA MODULES`), directory layout, and Cloudflare infrastructure bindings.
- [data-model.md](./architecture/data-model.md) — 23-table multi-tenant D1 schema (`NODERA_DB`), ER diagram, physical environment separation, and backup/recovery procedures.
- [security-model.md](./architecture/security-model.md) — RBAC matrix (5 roles), repository-level `workspace_id` enforcement, WebCrypto AES-256-GCM secret vault, and payment/webhook security.
- [migration-plan.md](./architecture/migration-plan.md) — Strangler-Fig migration of CXRNER CENTRAL into the private `ws_cxrner` workspace with rollback and cutover gates.
- [NODERA_IMPLEMENTATION_ROADMAP.md](./NODERA_IMPLEMENTATION_ROADMAP.md) — Phased execution plan (Phases 1–8) with concrete deliverables and acceptance tests.

---

## 2. Executive Audit Summary: Reuse vs. Refactor vs. Build

### ✅ What Already Works & Can Be Reused Directly
- **Cloudflare Workers Runtime & Webhook Pipeline** (`src/index.js`, `src/telegram/api.js`): fast edge execution, webhook secret validation, pre-flight channel permission checks (`getChat` + `getChatMember`), Russian Telegram error translation.
- **Editorial Formatting Engine** (`src/services/editorial.js`): Telegram HTML sanitizer, tag/URL/limit validator (4096/1024), emoji discipline.
- **Smart Inline Text Editor** (`src/services/smart-editor.js`): `PATCH, NOT REWRITE` block-level diffing, protected elements guard, `LOCAL` / `STYLE` / `FULL` modes, Before/After comparison.
- **Music & URL Link Parser** (`src/services/link-parser.js`): oEmbed/API metadata extraction with anti-hallucination guard.
- **AI Provider Clients** (`src/ai/gemini.js`, `src/ai/openrouter.js`): primary + fallback model switching, retry handling.
- **Isolated PostgREST Client** (`src/db/base-client.js`, `src/db/cxrner-adapter.js`): Read-Only enforcement, modern `sb_secret_` + legacy JWT support, HTTP 400 fallback.
- **UI Primitives & Hint System** (`src/ui/theme.js`, `src/ui/hints.js`): minimalist screen builder, error cards, one-time hints, 64-byte callback validation.
- **Local D1 Test Harness** (`tests/helpers/local-d1.js`): real SQLite execution of D1 migrations in Node 22 tests.

### 🔧 What Needs Refactoring (Single-Tenant → Multi-Tenant)
- **`src/state/store.js`:** Eliminate global mutable `settings`, `drafts`, `channels`, `autopilot`; move persistent workspace state to `NODERA_DB`, keep only request/ephemeral cache keyed by `(workspace_id, user_id)`.
- **`src/security/access.js`:** Replace binary `isOwner`/`isAdmin` with `WorkspaceContext` + 5-role RBAC (`Super Admin`, `Owner`, `Admin`, `Editor`, `Viewer`).
- **`src/ai/brand-voice.js` & `src/ai/context.js`:** Decouple hardcoded CXRNER prompts; compile prompts dynamically from workspace `ai_profiles` + `knowledge_sources` + `ai_memories`. Move `label-knowledge.js` exclusively into the `ws_cxrner` workspace seed.
- **`src/services/content.js`, `channels.js`, `autopilot.js`, `personal.js`, `analytics.js`, `growth.js`, `design.js`:** Accept verified `ctx` (`workspace_id`, `role`, `subscription`), scope every DB read/write to `workspace_id`, store drafts/versions/channels in `NODERA_DB`.
- **`src/ui/keyboards.js` & `src/ui/screens.js`:** Rebrand to NODERA 8-item main menu (`AI Assistant`, `Content Studio`, `Telegram Channels`, `Analytics`, `Growth Engine`, `Workspace`, `Integrations`, `Settings`) with progressive disclosure; keep CXRNER ecosystem tools as an optional workspace integration module inside `ws_cxrner`.

### 🆕 What Must Be Built From Scratch
1. **Multi-Tenant Core (`src/core/`):** `users`, `workspaces`, `workspace_members`, `workspace_roles`, `WorkspaceContext` middleware, workspace switcher.
2. **Commercial Onboarding (`src/services/onboarding.js`):** Welcome screen, 3-day free pilot activation, 6-step workspace setup wizard, automatic AI profile initialization, guided tour.
3. **Subscription & Billing Engine (`src/core/subscriptions.js`, `src/core/billing.js`):** `TRIAL` (3 days, 1 per eligible account), `ACTIVE` (999 RUB / 90 days), `EXPIRED` (read-only data preservation + renewal flow), configurable provider adapter (Telegram Stars + external RU checkout e.g. YooKassa via verified webhook).
4. **Usage Metering (`src/core/metering.js`):** Per-workspace AI requests, tokens, cost estimation, and plan quota enforcement.
5. **Encrypted Secrets Vault (`src/core/crypto.js`, `src/services/integrations.js`):** WebCrypto AES-256-GCM encryption/rotation/revocation for customer integration secrets.
6. **Platform Super Admin Panel (`src/services/super-admin.js`):** SaaS KPIs (users, trials, active/expired subs, revenue, AI usage/costs, channel/post volume, feature flags, audited subscription controls).

---

## 3. Architectural Decisions Requiring Approval Before Phase 1

1. **New D1 Database Binding:** Create a dedicated Cloudflare D1 database `nodera_platform` (`binding = "NODERA_DB"`) while keeping `PERSONAL_DB` (`cxrner_personal`) untouched until migration verification completes. *(Recommended)*
2. **Primary Payment Provider for 999 RUB / 90 days:**
   - **Option A (Recommended):** Configurable billing abstraction supporting **Telegram Stars** (for instant in-Telegram digital checkout) + **YooKassa** webhook adapter (for direct 999 RUB card/SBP payments).
   - **Option B:** YooKassa only (external web checkout link + verified webhook).
3. **Bot Branding & Deployment Mode:**
   - **Option A (Recommended):** Run NODERA in the same repository/Worker behind `NODERA_MULTI_TENANT_ENABLED` feature flag so `ws_cxrner` works identically from day 1 and flips cleanly to public SaaS when Phase 8 passes.
   - **Option B:** Separate staging Worker (`nodera-staging`) during Phases 1–7, then cut over production webhook.
