# NODERA — Multi-Tenant Data Model (`NODERA_DB` on Cloudflare D1)

## 1. Physical Database Isolation

Four strictly separated data environments:
1. **`NODERA_DB` (New Cloudflare D1):** All multi-tenant SaaS entities (`users`, `workspaces`, `subscriptions`, `ai_profiles`, `connected_channels`, `content_drafts`, etc.).
2. **`CXRNER_SUPABASE` (Existing Supabase, Read-Only):** Private to the authorized `ws_cxrner` workspace via an explicit `integrations` record; inaccessible to any other workspace.
3. **`PERSONAL_DB` (`cxrner_personal` D1):** Preserved untouched during migration; migrated into `ws_cxrner` records with verified checksums before optional retirement.
4. **Customer External DBs (Future):** Stored as AES-256-GCM encrypted rows in `integration_secrets`, scoped strictly to their owning `workspace_id`.

---

## 2. Entity-Relationship Overview

```mermaid
erDiagram
    users ||--o{ workspace_members : joins
    workspaces ||--o{ workspace_members : has
    workspaces ||--o{ subscriptions : billed_by
    subscriptions ||--o{ payments : settled_by
    workspaces ||--|| ai_profiles : configures
    workspaces ||--o{ ai_memories : stores
    workspaces ||--o{ knowledge_sources : grounds
    workspaces ||--o{ integrations : connects
    integrations ||--o{ integration_secrets : encrypts
    workspaces ||--o{ connected_channels : manages
    workspaces ||--o{ content_drafts : authors
    content_drafts ||--o{ content_versions : versions
    workspaces ||--o{ publications : schedules
    publications ||--o{ publication_history : logs
    workspaces ||--o{ projects : tracks
    projects ||--o{ tasks : contains
    workspaces ||--o{ notes : saves
    workspaces ||--o{ automation_rules : runs
    workspaces ||--o{ usage_records : meters
    workspaces ||--o{ audit_logs : audits
```

---

## 3. Core Tables Specification (23 Tables, SQLite / D1)

All workspace-owned tables enforce `workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE` and composite `(workspace_id, ...)` indexes.

### Identity & Multi-Tenancy
1. **`users`**: `id`, `telegram_id UNIQUE NOT NULL`, `username`, `first_name`, `language_code`, `is_platform_admin INTEGER DEFAULT 0`, `trial_used INTEGER DEFAULT 0`, `active_workspace_id`, `created_at`, `updated_at`.
2. **`workspaces`**: `id`, `slug UNIQUE`, `name`, `project_type`, `description`, `target_audience`, `primary_goals`, `language DEFAULT 'ru'`, `owner_user_id NOT NULL REFERENCES users(id)`, `status CHECK(status IN ('active','suspended','archived'))`, `onboarding_completed INTEGER DEFAULT 0`, `created_at`, `updated_at`.
3. **`workspace_roles`**: `code PRIMARY KEY` (`owner`, `admin`, `editor`, `viewer`), `permissions_json NOT NULL`.
4. **`workspace_members`**: `id`, `workspace_id NOT NULL`, `user_id NOT NULL`, `role_code NOT NULL REFERENCES workspace_roles(code)`, `invited_by`, `created_at`, `UNIQUE(workspace_id, user_id)`.

### Subscriptions, Payments & Metering
5. **`subscriptions`**: `id`, `workspace_id NOT NULL`, `plan_code` (`trial`, `pro_90d`), `status CHECK(status IN ('TRIAL','ACTIVE','EXPIRED','CANCELLED','SUSPENDED'))`, `provider` (`trial`, `telegram_stars`, `yookassa`, `manual_admin`), `payment_id`, `transaction_ref`, `started_at`, `expires_at NOT NULL`, `cancelled_at`, `created_at`, `updated_at`.
6. **`payments`**: `id`, `workspace_id NOT NULL`, `user_id NOT NULL`, `subscription_id`, `provider NOT NULL`, `provider_payment_id UNIQUE`, `amount_minor NOT NULL`, `currency NOT NULL` (`RUB`, `XTR`), `status CHECK(status IN ('pending','paid','failed','refunded'))`, `raw_verified_payload_json`, `paid_at`, `created_at`.
7. **`usage_records`**: `id`, `workspace_id NOT NULL`, `user_id`, `metric` (`ai_request`, `ai_tokens_in`, `ai_tokens_out`, `post_published`, `link_parsed`), `quantity INTEGER NOT NULL`, `provider`, `model`, `estimated_cost_usd REAL DEFAULT 0`, `created_at`.

### AI Profile, Memory & Knowledge
8. **`ai_profiles`**: `workspace_id PRIMARY KEY`, `provider DEFAULT 'gemini'`, `model`, `fallback_model`, `temperature REAL DEFAULT 0.65`, `industry`, `project_description`, `target_audience`, `communication_style`, `brand_voice`, `forbidden_expressions_json`, `formatting_profile_json`, `known_facts_json`, `relevant_links_json`, `custom_instructions`, `updated_at`.
9. **`ai_memories`**: `id`, `workspace_id NOT NULL`, `category CHECK(category IN ('project_identity','user_preferences','brand_voice','important_decisions','recurring_processes','business_knowledge','conversation_summaries'))`, `title`, `content NOT NULL`, `version INTEGER DEFAULT 1`, `created_by`, `created_at`, `updated_at`.
10. **`knowledge_sources`**: `id`, `workspace_id NOT NULL`, `source_type` (`website`, `document`, `faq`, `catalog`, `custom`), `title`, `url`, `content NOT NULL`, `verified INTEGER DEFAULT 1`, `updated_at`.

### Integrations & Encrypted Secrets
11. **`integrations`**: `id`, `workspace_id NOT NULL`, `provider` (`telegram`, `supabase_readonly`, `cxrner_ecosystem`, `openrouter`, `image_gen`), `label`, `config_json`, `status CHECK(status IN ('connected','unconfigured','error','revoked'))`, `last_checked_at`, `last_error`, `created_at`, `updated_at`.
12. **`integration_secrets`**: `id`, `workspace_id NOT NULL`, `integration_id NOT NULL REFERENCES integrations(id) ON DELETE CASCADE`, `secret_name NOT NULL`, `ciphertext_b64 NOT NULL`, `iv_b64 NOT NULL`, `key_version INTEGER DEFAULT 1`, `rotated_at`, `revoked_at`, `UNIQUE(integration_id, secret_name)`.

### Telegram Channels & Content Publishing
13. **`connected_channels`**: `id`, `workspace_id NOT NULL`, `channel_key NOT NULL`, `title NOT NULL`, `chat_id NOT NULL`, `channel_type CHECK(channel_type IN ('production','test'))`, `connection_status`, `last_error`, `enabled INTEGER DEFAULT 1`, `is_default INTEGER DEFAULT 0`, `settings_json`, `added_at`, `updated_at`, `UNIQUE(workspace_id, channel_key)`, `UNIQUE(workspace_id, chat_id)`.
14. **`content_drafts`**: `id`, `workspace_id NOT NULL`, `author_user_id`, `format_key`, `source` (`manual`, `link`, `autopilot`, `calendar`), `brief`, `primary_url`, `cover_url`, `photo_file_id`, `original_text`, `current_text NOT NULL`, `pending_patch_json`, `target_channel_id`, `channel_locked INTEGER DEFAULT 0`, `status CHECK(status IN ('DRAFT','EDITING','PREVIEW','APPROVED','PUBLISHED','REJECTED','FAILED','CANCELLED'))`, `created_at`, `updated_at`.
15. **`content_versions`**: `id`, `workspace_id NOT NULL`, `draft_id NOT NULL REFERENCES content_drafts(id) ON DELETE CASCADE`, `version_num INTEGER NOT NULL`, `text NOT NULL`, `edit_mode`, `instruction`, `created_by`, `created_at`.
16. **`publications`**: `id`, `workspace_id NOT NULL`, `draft_id NOT NULL REFERENCES content_drafts(id)`, `channel_id NOT NULL REFERENCES connected_channels(id)`, `approved_by_user_id NOT NULL`, `approved_at NOT NULL`, `status CHECK(status IN ('APPROVED','PUBLISHED','FAILED','CANCELLED'))`, `telegram_message_id`, `post_url`, `error_message`, `published_at`, `UNIQUE(workspace_id, draft_id, channel_id)`.
17. **`publication_history`**: `id`, `workspace_id NOT NULL`, `publication_id`, `draft_id`, `channel_id`, `channel_type`, `telegram_message_id`, `post_url`, `status`, `error_message`, `created_at`.

### Workspace Productivity, Automation & Platform Ops
18. **`projects`**: `id`, `workspace_id NOT NULL`, `title`, `description`, `status`, `priority`, `target_date`, `created_at`, `updated_at`.
19. **`tasks`**: `id`, `workspace_id NOT NULL`, `project_id REFERENCES projects(id) ON DELETE SET NULL`, `title`, `details`, `status`, `priority`, `due_at`, `created_at`, `updated_at`.
20. **`notes`**: `id`, `workspace_id NOT NULL`, `kind CHECK(kind IN ('note','idea','plan','reminder'))`, `title`, `content`, `remind_at`, `status`, `created_at`, `updated_at`.
21. **`automation_rules`**: `id`, `workspace_id NOT NULL`, `rule_type` (`autopilot_draft`, `reminder`, `weekly_summary`, `recurring_task`), `schedule_json`, `config_json`, `requires_approval INTEGER DEFAULT 1`, `enabled INTEGER DEFAULT 1`, `last_run_at`, `created_at`, `updated_at`.
22. **`audit_logs`**: `id`, `workspace_id`, `actor_user_id`, `actor_role`, `action NOT NULL`, `target_type`, `target_id`, `metadata_json`, `created_at`.
23. **`system_settings`**: `key PRIMARY KEY`, `value_json NOT NULL`, `updated_by`, `updated_at`.

---

## 4. Backup & Recovery Procedure

- **Pre-migration snapshot:** Export D1 before every remote migration using `npx wrangler d1 export <db_name> --remote --output=backups/<date>.sql`.
- **Cloudflare D1 Time Travel:** Built-in point-in-time recovery (`wrangler d1 time-travel restore`) for emergency rollback up to 30 days.
- **Migration discipline:** Append-only numbered migrations (`migrations_nodera/0001..NNNN`), no manual `BEGIN`/`COMMIT` statements, verified against local SQLite D1 runner in CI before `--remote`.
