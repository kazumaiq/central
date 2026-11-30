# NODERA — Current State Audit (`CXRNER CENTRAL 2.0`)

**Audit Date:** 2026-11-30  
**Repository:** `kazumaiq/central` (`main`, commit `4decf43`)  
**Codebase Size:** 15,320 LOC across 43 JS modules (`src/`), 4 D1 SQL migrations (`migrations/`), 19 test files (`tests/`, **64 passing automated tests**).

---

## 1. Runtime & Infrastructure Stack

| Layer | Current Implementation | Config / Entrypoint |
| :--- | :--- | :--- |
| Runtime | Cloudflare Workers (ES Modules, `node >= 22`, zero npm runtime deps) | `wrangler.toml`, `src/index.js` |
| HTTP Endpoints | `GET /`, `GET /health`, `GET /setup`, `POST /admin/register-webhook`, `POST /telegram/webhook` | `src/index.js` |
| Scheduled Jobs | Cron Triggers `0 9 * * *` and `0 15 * * *` → `scheduled()` → `runAutopilotTick()` | `wrangler.toml`, `src/index.js`, `src/services/autopilot.js` |
| Primary Relational DB | Cloudflare D1 (`cxrner_personal`, binding `PERSONAL_DB`) — 13 owner-isolated tables | `migrations/0001..0004`, `src/db/personal-d1-service.js` |
| External Label DB | Supabase PostgREST (Read-Only by default, 46 allowlisted tables) | `src/db/base-client.js`, `src/db/cxrner-adapter.js`, `src/db/gateway.js` |
| AI Orchestration | Gemini REST API (primary + fallback model) & OpenRouter (switchable) | `src/ai/gemini.js`, `src/ai/openrouter.js`, `src/ai/context.js` |
| Ephemeral State | In-memory `Map` store inside Worker isolate (sessions, drafts, rate limits, action locks, fallback items) | `src/state/store.js`, `src/security/access.js` |

---

## 2. Environment Variables & Secrets Inventory (Names Only)

| Category | Variable Names | Purpose |
| :--- | :--- | :--- |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `SETUP_SECRET`, `TELEGRAM_CHANNEL_ID`, `TELEGRAM_TEST_CHANNEL_ID` | Bot API auth, webhook verification, setup endpoint, default channel IDs |
| Access Control | `OWNER_TELEGRAM_ID`, `ADMIN_TELEGRAM_IDS`, `APP_ENV` | Single-owner + admin allowlist, environment mode |
| AI Providers | `AI_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Model selection, fallback, API keys |
| Cloudflare D1 | `PERSONAL_DB` (binding) | Owner Personal DB (`cxrner_personal`) |
| Supabase (CXRNER) | `CXRNER_SUPABASE_URL`, `CXRNER_SUPABASE_SERVICE_ROLE_KEY`, `CXRNER_SUPABASE_KEY`, `CXRNER_ALLOWED_TABLES`, `CXRNER_DB_WRITES_APPROVED`, fallback `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` | Label ecosystem Read-Only PostgREST access |
| Supabase (Personal legacy) | `PERSONAL_SUPABASE_URL`, `PERSONAL_SUPABASE_SERVICE_ROLE_KEY`, `PERSONAL_ALLOWED_TABLES`, `PERSONAL_DB_WRITES_APPROVED` | Legacy optional personal Supabase adapter |

---

## 3. Telegram Routing & Navigation Map

### Commands (`src/telegram.js`)
`/start`, `/help`, `/cancel`, `/settings`, `/owner`, `/studio`, `/cxrner`, `/status`, `/ai <prompt>` + direct music link auto-detection + direct natural-language AI chat.

### Registered Callback Prefixes (`src/telegram.js` + `src/telegram/callbacks.js`)
| Prefix | Module | Scope |
| :--- | :--- | :--- |
| `nav:`, `help:`, `guest:`, `prj:`, `set:` | `src/telegram/callbacks.js` | Core navigation, 7-topic guide, guest FAQ, settings |
| `own:` | `src/services/owner.js` + `src/services/channels.js` | Owner Panel (system, AI, DB, bot, channels, usage) |
| `ai:` | `src/services/ai-assistant.js` | AI Assistant & quick prompts |
| `cx:` | `src/services/cxrner.js` | CXRNER artists, releases, moderation queue, search, royalties |
| `pw:` | `src/services/personal.js` | Owner Personal Workspace (D1-backed) |
| `cs:` | `src/services/content.js` | Content Studio, 16 formats (5 categories + search), Smart Inline Editor, preview, publish |
| `ap:` | `src/services/autopilot.js` | Autonomous AI Content Autopilot (owner-only) |
| `ds:` | `src/services/design.js` | Design Studio (6 visual tools) |
| `an:` | `src/services/analytics.js` | Channel & label analytics + weekly report |
| `gr:` | `src/services/growth.js` | Channel audit, growth strategy, artist acquisition |
| `cal:` | `src/services/calendar.js` | 30-day content calendar |

### Registered Text Flows (16 active flows in `src/telegram.js`)
`growth_custom`, `owner_channel_setid`, `owner_channel_add`, `owner_ai_context`, `cxrner_search`, `royalty_calc`, `personal_add`, `content_brief`, `content_link`, `friday_collector`, `content_missing_meta`, `content_format_search`, `content_edit`, `content_link_edit`, `content_image`, `design_brief`, plus inline `set_channel`.

---

## 4. Database Schemas Audit

### Cloudflare D1 (`cxrner_personal`, 4 migrations, 13 tables, 14 indexes)
- `0001_init_personal_core_tables.sql`: `personal_profile`, `personal_projects`, `personal_tasks`, `personal_notes`, `personal_ideas`, `personal_plans`, `personal_reminders`.
- `0002_init_personal_ai_and_system_tables.sql`: `personal_chat_history`, `personal_ai_memory`, `personal_settings`, `personal_activity_log`.
- `0003_personal_indexes_and_owner_seed.sql`: 12 composite owner-scoped indexes + owner profile seed (`881379104`).
- `0004_publishing_channels_and_history.sql`: `personal_channels`, `personal_publish_history` + `main`/`test` seeds.

### Supabase (`CXRNER DB`, Read-Only)
- 46 allowlisted tables across releases, artists, smart links, royalties, CXRNER DROP, and logs.
- Modern `sb_secret_` and legacy JWT `eyJ...` headers supported; HTTP 400 fallback to `select=*` implemented.

---

## 5. Key Single-Tenant Limitations & Technical Debt

1. **Hardcoded Single-Owner Model:** `DEFAULT_OWNER_ID = "881379104"` appears in 7 places (`access.js`, `gateway.js`, `autopilot.js`, `personal-d1-service.js`); `@cxrnermusic` appears 37 times across prompts, templates, and defaults.
2. **Global Mutable In-Memory State:** `src/state/store.js` stores `settings`, `channels`, `drafts`, `autopilot`, and `metrics` in a single global object shared across the Worker isolate (not partitioned by `workspace_id`), and drafts are lost on Worker cold starts.
3. **Hardwired CXRNER Brand Voice:** `src/ai/brand-voice.js` and `src/ai/label-knowledge.js` inject CXRNER MUSIC facts into every AI prompt unconditionally.
4. **No Multi-Tenant Identity, Billing, or Secret Encryption:** No `users`, `workspaces`, `subscriptions`, `payments`, `usage_records`, or AES-GCM encrypted `integration_secrets` tables exist yet.
5. **No Global Rate/Quota Metering:** Rate limits in `src/security/access.js` are isolate-local memory maps and do not track per-workspace AI tokens/costs or subscription quotas.

---

## 6. Automated Test Suite Status

All **64 automated tests** across 19 files (`tests/phase1..phase8`, `tests/stage3..stage15`) pass via `npm test` (including syntax check + local SQLite D1 runner `tests/helpers/local-d1.js`).
