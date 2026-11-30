# NODERA — Phased Implementation Roadmap

Each phase follows the strict 10-step discipline (inspect → design → implement → phase tests → 64 regression tests → docs → review). No phase is marked complete until all automated tests pass.

---

## Phase 0 — Audit & Architecture *(Completed)*
- Complete repository, ENV, DB, routing, and test audit.
- Created `docs/architecture/{current-state,target-state,data-model,security-model,migration-plan}.md`, `docs/NODERA_MASTER_ARCHITECTURE.md`, and `docs/NODERA_IMPLEMENTATION_ROADMAP.md`.
- **Gate:** Architectural review and approval of `NODERA_DB` binding & billing provider choice.

---

## Phase 1 — NODERA Core (First Implementation Milestone)
**Goal:** Working multi-tenant foundation with verified workspace isolation.
- Create `migrations_nodera/0001..0004` (all 23 tables, foreign keys, composite `(workspace_id, ...)` indexes, role seeds).
- Implement `src/core/auth.js`, `src/core/workspaces.js`, `src/core/rbac.js`, `src/core/context.js`, `src/core/crypto.js` (AES-256-GCM), `src/core/audit.js`.
- Implement `src/db/nodera-d1.js` with mandatory `workspace_id` scoping on every query.
- Seed `ws_cxrner` workspace with private CXRNER integration gate.
- **Tests:** Independent registration of 2 users, isolated workspaces, cross-workspace access denial, AES-256-GCM encryption/rotation/revocation, secret redaction.

## Phase 2 — Universal AI Engine & Persistent Memory
**Goal:** Per-workspace personalized AI with isolated memory and metering.
- Implement `src/ai/orchestrator.js` (Gemini + OpenRouter, fallback, timeout, retries), `src/ai/profiles.js`, `src/ai/memory.js` (7 categories, CRUD + search), `src/core/metering.js`.
- Migrate `CXRNER_BRAND_VOICE_PROFILE` and `CXRNER_KNOWLEDGE` into `ws_cxrner` `ai_profiles` & `knowledge_sources`.
- **Tests:** Independent AI profiles and memories between 2 workspaces, zero cross-tenant prompt leakage, token/request metering.

## Phase 3 — Multi-Tenant Telegram Channel Manager & Publisher
**Goal:** Every workspace connects and manages its own production and test channels safely.
- Refactor `src/services/channels.js` to store channels in `connected_channels` and publications in `publications` / `publication_history` (D1).
- Preserve pre-flight `verifyBotChannelAccess`, test/production separation, explicit approval gate, and duplicate prevention.
- **Tests:** Two workspaces connect separate channels, permission failure blocks send, test/prod mismatch blocked, duplicate blocked.

## Phase 4 — Universal Content Studio, Editorial Engine & Inline Editor
**Goal:** D1-persisted drafts, versions, and workspace-aware content generation.
- Refactor `src/services/content.js` to persist `content_drafts` and `content_versions` in `NODERA_DB` (`DRAFT → EDITING → PREVIEW → APPROVED → PUBLISHED`).
- Generalize `editorial.js` (per-workspace formatting profiles) and `smart-editor.js` (`PATCH, NOT REWRITE` with D1 version rollback).
- **Tests:** Full draft lifecycle in D1, cold-start survival, inline patch preserves unaffected blocks & protected facts, rollback works.

## Phase 5 — Workspace Modules & Automation Engine
**Goal:** Multi-tenant Analytics, Growth Engine, Personal Workspace, Design Studio, Integrations, and Automation Engine.
- Refactor `analytics.js`, `growth.js`, `calendar.js`, `personal.js`, `design.js`, `autopilot.js` onto `WorkspaceContext` + `NODERA_DB`.
- Implement `src/services/integrations.js` (encrypted customer secrets) and `automation_rules` scheduler in `scheduled()`.
- **Tests:** Workspace-scoped tasks/notes/projects, scheduled drafts respect `requires_approval = 1`, CXRNER Supabase remains exclusive to `ws_cxrner`.

## Phase 6 — Monetization, Subscriptions & Quotas
**Goal:** Commercial 3-day free pilot and 999 RUB / 90-day PRO subscription lifecycle.
- Implement `src/core/subscriptions.js` (`TRIAL`, `ACTIVE`, `EXPIRED`, `CANCELLED`, `SUSPENDED`), one-trial-per-account enforcement, quota enforcement, and data-preserving expiration screen.
- Implement `src/core/billing.js` + verified webhook route `/billing/webhook` (and Telegram Stars `pre_checkout_query` / `successful_payment`).
- **Tests:** 3-day trial expiration, webhook signature verification, idempotent payment activation of exact workspace, expired user retains read-only data.

## Phase 7 — NODERA UX, Onboarding & Super Admin Panel
**Goal:** Commercial SaaS onboarding, 8-item NODERA main menu, and Platform Super Admin panel.
- Implement `src/services/onboarding.js` (welcome message, 3-day pilot, 6-step setup wizard, AI profile init, guided tour).
- Refactor `src/ui/keyboards.js`, `src/ui/screens.js`, `src/ui/hints.js` to NODERA branding and 8-section progressive-disclosure UI.
- Implement `src/services/super-admin.js` (users, subscriptions, revenue, AI usage/costs, logs, feature flags, audited support actions).
- **Tests:** End-to-end onboarding for new user without a Telegram channel, Super Admin RBAC isolation.

## Phase 8 — Security Audit, CXRNER Migration & Production Readiness
**Goal:** Full verification of all 20 mandatory acceptance criteria + 64 legacy CXRNER tests.
- Run `scripts/migrate-cxrner-to-nodera.mjs` on local D1 backup copy and verify row-level integrity.
- Execute security penetration tests (forged callbacks, cross-tenant IDs, secret leaks, billing replay attacks) and load/idempotency tests.
- Deliver final Production Readiness Report before enabling public SaaS mode.
