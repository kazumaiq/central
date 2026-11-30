# Architecture — CXRNER CENTRAL 2.0

## Runtime

Cloudflare Workers (Free Tier compatible, pure Web Standards) receives Telegram webhook updates (`message`, `callback_query`, `edited_message`). Updates are acknowledged immediately (`200 OK`) while processing executes asynchronously in `ctx.waitUntil(...)`.

## Module layout

- `src/index.js` — Worker HTTP router (`/health`, `/setup`, `/admin/register-webhook`, `/telegram/webhook`).
- `src/telegram.js` & `src/telegram/` — Command/flow dispatcher (`telegram.js`), centralized callback router (`callbacks.js`), and resilient Bot API client (`api.js`).
- `src/ui/` — Dark Premium visual primitives (`theme.js`), centralized 64-byte-validated inline keyboard builder (`keyboards.js`), and core screens (`screens.js`).
- `src/security/access.js` — Owner (`881379104`) vs Admin vs Guest RBAC, sliding-window rate limiting, anti-double-tap locks, idempotency tokens, secret redaction, and prompt-injection sanitization.
- `src/state/store.js` — Session navigation stack, bounded conversation memory, post drafts, and runtime telemetry.
- `src/ai/` — Multi-turn Gemini adapter with model fallback (`gemini.js`), selective context layers (`context.js`), and live diagnostics (`diagnostics.js`).
- `src/db/supabase.js` — Isolated PostgREST adapters for `cxrner` and `personal` Supabase projects.
- `src/services/` — Domain modules: `owner.js`, `ai-assistant.js`, `cxrner.js`, `personal.js`, `content.js`, `design.js`, `analytics.js`.

## Data isolation & AI tool policy

CXRNER and Personal Supabase projects use strictly separate credentials and table allowlists. Personal Workspace is accessible exclusively to Owner ID `881379104`.

The language model is a reasoning and copywriting layer, not an authority over business data:
- Selective, sanitized DB slices are wrapped in `<untrusted_data>` delimiters to prevent prompt injection.
- Royalty splits (`70% Artist / 30% Label`) are calculated deterministically in backend code.
- Service-role keys and raw SQL are never exposed to the model or logs.

## Side effects & Publishing

Channel publishing in Content Studio enforces:
1. Mandatory draft preview (`Предпросмотр`, `Редактировать`, `Перегенерировать`, `Копировать`);
2. Strict Owner-only permission check (`881379104`);
3. Two-step explicit Owner confirmation screen;
4. Idempotency protection and audit event recording.
