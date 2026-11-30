# Setup

## 1. Create Telegram bot

Create a bot with BotFather and keep its token private. Add your numeric Telegram user ID to the admin allowlist.

## 2. Create Gemini API key

Create a key in Google AI Studio. Review the current free-tier model availability, rate limits, and data-use terms before sending any confidential information.

## 3. Cloudflare

Install dependencies and authenticate:

```bash
npm install
npx wrangler login
```

Set secrets:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ADMIN_TELEGRAM_IDS
npx wrangler secret put GEMINI_API_KEY
```

For each Supabase project, add its URL and service-role key as secrets only after confirming that the key is intended for server-side use:

```bash
npx wrangler secret put CXRNER_SUPABASE_URL
npx wrangler secret put CXRNER_SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put PERSONAL_SUPABASE_URL
npx wrangler secret put PERSONAL_SUPABASE_SERVICE_ROLE_KEY
```

Set table allowlists as Worker variables only after schema review:

- `CXRNER_ALLOWED_TABLES`
- `PERSONAL_ALLOWED_TABLES`

Deploy:

```bash
npm run deploy
```

## 4. Register Telegram webhook

Generate a random webhook secret (1-256 characters, using Telegram's allowed characters). Save the same value as `TELEGRAM_WEBHOOK_SECRET`.

After deployment, call Telegram's `setWebhook` method with:
- `url=https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/telegram/webhook`
- `secret_token=YOUR_WEBHOOK_SECRET`

Do not put the real token or secret into GitHub, chat messages, screenshots, or source files.

## 5. Verify

Open `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/health`. Then send `/start` and `/status` to the bot as an allowlisted administrator.

## Local development

Copy `.dev.vars.example` to `.dev.vars`, fill in test values, then run `npm run dev`. Never commit `.dev.vars`.
