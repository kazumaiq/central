# Security policy

## Secrets

Store all tokens and Supabase service-role keys as Cloudflare Worker secrets. Never commit them, paste them into source files, or expose them to the AI model.

## Telegram access

Only numeric IDs listed in `ADMIN_TELEGRAM_IDS` are allowed to use the private management bot. Keep this list minimal.

## Database isolation

CXRNER and personal Supabase projects have separate credentials and table allowlists. Do not combine records unless a specific workflow requires it and the owner approves it.

The service-role key bypasses Row Level Security. Use it only in this trusted server-side Worker. Prefer a dedicated least-privilege database role or narrowly scoped RPC functions when available.

## Gemini free tier and confidential data

Google's Gemini API pricing page states that free-tier content may be used to improve Google products. Therefore, do not send artist personal data, contracts, private messages, unreleased masters, payout details, credentials, or other confidential information to the free-tier model.

Until a privacy-reviewed provider is selected, use Gemini only for non-confidential copywriting and generic assistance. Business calculations must be performed deterministically in backend code; sensitive records should not be included in model prompts.

## Actions

AI-generated text is untrusted input. Never execute model-generated SQL, shell commands, arbitrary URLs, or code.

Publishing, changing release or artist records, and financial operations remain disabled until explicit permission checks, previews, confirmation, idempotency, and audit logging are implemented.
