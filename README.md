# CXRNER CENTRAL

Independent AI management bot for CXRNER MUSIC.

## Architecture

- **Runtime:** Cloudflare Workers (webhook-based, no always-on server)
- **Interface:** Telegram Bot API
- **AI:** Gemini API through a provider adapter
- **Data:** Two isolated Supabase projects (CXRNER and personal)
- **Source control:** GitHub

## Current status

Phase 0 scaffold. The bot supports health checks and a minimal Telegram command flow. Database schemas and business workflows are intentionally not assumed; integrations remain read-only until the actual schemas and permissions are reviewed.

## Local development

Requirements: Node.js 22+ and npm.

```bash
npm install
cp .dev.vars.example .dev.vars
npm run dev
```

Fill `.dev.vars` with test credentials. Never commit secrets.

## Cloud deployment

1. Create a Cloudflare account and install Wrangler: `npm install`.
2. Authenticate: `npx wrangler login`.
3. Set secrets with `npx wrangler secret put SECRET_NAME`.
4. Deploy: `npm run deploy`.
5. Set the Telegram webhook to `https://<worker-domain>/telegram/webhook` using the Telegram Bot API and the same webhook secret configured in Cloudflare.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SETUP.md](docs/SETUP.md).

## Security

- Telegram webhook secret is verified.
- Admin IDs are allowlisted.
- Supabase service keys stay server-side and are never sent to the model.
- AI does not receive arbitrary SQL access.
- Database tools are read-only in this initial scaffold.
- Publishing and write operations must require explicit human confirmation.

## Free-tier caveats

Cloudflare Workers, Gemini API and Supabase have quotas, model availability rules, and service-specific restrictions. Free access is not unlimited or guaranteed. Check provider dashboards before production use.
