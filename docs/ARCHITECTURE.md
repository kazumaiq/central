# Architecture

## Runtime

Cloudflare Workers receives Telegram webhook updates. There is no always-on Node.js process, polling loop, or laptop dependency.

## Request flow

1. Telegram sends an update to `POST /telegram/webhook`.
2. Worker validates `X-Telegram-Bot-Api-Secret-Token`.
3. Telegram user ID is checked against `ADMIN_TELEGRAM_IDS`.
4. The command router selects a handler.
5. AI requests go through `src/ai/gemini.js`.
6. Data access goes through isolated adapters in `src/db/supabase.js`.
7. The bot replies through Telegram Bot API.

## Data isolation

CXRNER and personal Supabase projects use separate URLs, keys, and table allowlists. No cross-project joins are performed by default. Database schemas must be inspected before enabling business tools.

## AI tool policy

The model is a language/reasoning layer, not an authority over business data. Backend functions perform validated reads and deterministic calculations. Never expose service-role keys, raw SQL, or unrestricted database access to the model.

## Side effects

Posting to channels, changing release statuses, changing artist records, and financial operations are disabled in the initial scaffold. Each future side effect must have:
- permission checks;
- a preview;
- explicit owner confirmation;
- an audit record;
- idempotency protection where applicable.

## Reliability

Webhook handlers should stay short. Long-running generation, image rendering, bulk reports, and scheduled jobs should later move to a queue or durable workflow with retries and idempotency. The first release does not promise background processing.
