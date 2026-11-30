# NODERA — Target Multi-Tenant SaaS Architecture

## 1. Architectural Strategy

Transform `CXRNER CENTRAL 2.0` into **NODERA** on the existing **Cloudflare Workers + D1 + Telegram Bot API** stack (zero framework rewrite, ESM JavaScript, zero heavy runtime dependencies). Every customer operates inside an isolated **Workspace**; CXRNER MUSIC becomes the first flagship tenant workspace with exclusive access to its private Supabase & Personal D1 connectors.

```mermaid
flowchart TB
    TG["Telegram Bot API\n(Webhook + Inline UI)"] --> Edge["Cloudflare Worker (NODERA Edge)"]
    Cron["Cloudflare Cron Triggers"] --> Edge
    PayWH["Payment Provider Webhook\n(Telegram Stars / External)"] --> Edge

    subgraph Core["NODERA CORE"]
        Auth["Identity & Auth\n(Telegram ID -> User)"]
        Tenant["Workspace Resolver & RBAC\n(Super Admin / Owner / Admin / Editor / Viewer)"]
        Sub["Subscription & Quota Gate\n(TRIAL / ACTIVE / EXPIRED)"]
        AIOrch["AI Orchestrator\n(Gemini / OpenRouter + Metering)"]
        Secrets["Secrets Vault\n(WebCrypto AES-256-GCM)"]
        Audit["Audit Logger & Redactor"]
    end

    Edge --> Auth --> Tenant --> Sub
    Sub --> Modules

    subgraph Modules["NODERA MODULES (Workspace-Scoped)"]
        M1["AI Assistant + Memory"]
        M2["Content Studio + Editorial + Inline Editor"]
        M3["Telegram Channel Manager + Publisher"]
        M4["Analytics & Growth Engine"]
        M5["Personal Workspace (Projects/Tasks/Notes)"]
        M6["Design Studio"]
        M7["Automation Engine"]
        M8["Settings & Integrations"]
        M9["Super Admin Panel (Platform Owner)"]
    end

    Modules --> AIOrch
    Modules --> CoreDB["Cloudflare D1: NODERA_DB\n(Multi-Tenant Platform DB)"]
    Modules --> KV["Cloudflare KV (Optional)\nSessions / Rate Limits / Cache"]
    Modules -. "Authorized CXRNER Workspace Only" .-> CXSupa["CXRNER Supabase (Private Read-Only)"]
    Modules -. "Authorized CXRNER Workspace Only" .-> CXD1["CXRNER Personal D1 (Private)"]
```

---

## 2. Proposed Directory Layout (`src/`)

Keep existing modules operational while introducing clean `core/` boundaries and refactoring services to accept a verified `WorkspaceContext`:

```text
src/
├── index.js                     # Worker fetch() + scheduled() + payment webhook route
├── core/
│   ├── context.js               # Verified RequestContext { user, workspace, member, role, subscription }
│   ├── auth.js                  # Telegram identity resolution & account creation
│   ├── workspaces.js            # Workspace CRUD, membership, active workspace switching
│   ├── rbac.js                  # Permission matrix (Super Admin, Owner, Admin, Editor, Viewer)
│   ├── subscriptions.js         # 3-day Trial, 999 RUB / 90d PRO, lifecycle & expiration gate
│   ├── billing.js               # Configurable payment provider adapter (Telegram Stars / External)
│   ├── metering.js              # Token, request, channel & draft quota tracking
│   ├── crypto.js                # AES-256-GCM envelope encryption via WebCrypto (NODERA_ENCRYPTION_KEY)
│   └── audit.js                 # Structured D1 audit_logs writer with secret redaction
├── db/
│   ├── nodera-d1.js             # Scoped D1 repository (enforces workspace_id on every query)
│   ├── base-client.js           # Reused PostgREST client (modern sb_secret + legacy JWT)
│   ├── cxrner-adapter.js        # Private CXRNER connector (gated by workspace integration flag)
│   └── personal-d1-service.js   # Preserved CXRNER personal D1 adapter
├── ai/
│   ├── orchestrator.js          # Unified provider abstraction (Gemini / OpenRouter + fallback + metering)
│   ├── profiles.js              # Per-workspace AI profile builder & prompt compiler
│   ├── memory.js                # Per-workspace persistent memory (CRUD + search)
│   ├── gemini.js                # Reused Gemini adapter
│   ├── openrouter.js            # Reused OpenRouter adapter
│   └── label-knowledge.js       # Scoped ONLY to CXRNER workspace knowledge_sources
├── services/
│   ├── onboarding.js            # Commercial welcome, 3-day pilot, 6-step wizard
│   ├── content.js               # Universal Content Studio (workspace-scoped drafts in D1)
│   ├── editorial.js             # Reused Editorial Formatting Engine (with per-workspace profiles)
│   ├── smart-editor.js          # Reused PATCH-NOT-REWRITE Inline Editor (D1 content_versions)
│   ├── channels.js              # Multi-tenant Telegram channel manager (test/prod separation)
│   ├── autopilot.js             # Generalized Automation Engine (per-workspace rules)
│   ├── analytics.js             # Workspace-scoped analytics
│   ├── growth.js                # Workspace-scoped growth engine + calendar
│   ├── personal.js              # Workspace-scoped projects, tasks, notes, ideas, reminders
│   ├── design.js                # Workspace-scoped design studio
│   ├── integrations.js          # Encrypted external integrations manager
│   └── super-admin.js           # Platform Super Admin panel (metrics, revenue, flags, logs)
└── ui/
    ├── theme.js                 # NODERA minimalist UI primitives
    ├── keyboards.js             # 8-item NODERA main menu + progressive disclosure
    ├── screens.js               # Workspace-aware screens
    └── hints.js                 # Contextual first-visit hints + "How to use NODERA"
```

---

## 3. Core Design Decisions

1. **Zero-Trust `WorkspaceContext`:** Every Telegram update and callback resolves `user_id` → active `workspace_id` → verifies `workspace_members` row + `subscriptions.status` **before** reaching any module handler. Callbacks never carry an unchecked `workspace_id`.
2. **D1-Backed Drafts & Versions:** Move `content_drafts` and `content_versions` out of volatile Worker memory into `NODERA_DB` so drafts, inline-edit history, and pending approvals survive cold starts.
3. **Universal AI Engine + Workspace Profiles:** Replace global `CXRNER_BRAND_VOICE_PROFILE` injection with `ai_profiles` + `knowledge_sources` rows per workspace. CXRNER's verified profile and `cxrnermusic.vercel.app` knowledge are seeded exclusively into the CXRNER workspace.
4. **Optional Cloudflare Bindings:** Start with **Workers + D1 + Cron** (100% Free-tier friendly); add **KV** (distributed rate limiting / short-lived flow state), **R2** (uploaded media archive), and **Queues** (high-volume scheduled automation fan-out) cleanly behind interfaces when tenant count grows.
5. **Reusing Proven Engines:** `editorial.js`, `smart-editor.js`, `link-parser.js`, `telegram/api.js` (pre-flight channel verification + error translation), `gemini.js`, and `openrouter.js` are preserved and generalized rather than rewritten.
