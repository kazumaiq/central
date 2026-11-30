# CXRNER CENTRAL 2.0

AI-центр управления независимым музыкальным лейблом **CXRNER MUSIC** на базе Cloudflare Workers, Telegram Bot API, Gemini API и двух изолированных баз Supabase.

## Архитектура и модули

- **Runtime:** Cloudflare Workers Free (`POST /telegram/webhook` с мгновенным ACK и фоновой обработкой через `ctx.waitUntil`)
- **Telegram UX/UI:** Dark Premium интерфейс с централизованным конструктором inline-клавиатур, навигационным стеком (`Назад` / `Главное меню`), защитой от повторных нажатий и `editMessageText`
- **Модули системы:**
  - `👑 OWNER PANEL` (`src/services/owner.js`) — доступ строго для владельца (`881379104`): System Overview, AI Management, Database Management, Bot Management и подтверждение чувствительных операций
  - `🧠 AI Assistant` (`src/ai/gemini.js`, `src/ai/context.js`, `src/services/ai-assistant.js`) — память диалога, разделение системных инструкций и контекстов, выборочное чтение БД, защита от prompt injection и авто-fallback моделей
  - `✍️ Content Studio` (`src/services/content.js`) — 10 форматов постов для канала CXRNER MUSIC + обязательный **Preview Workflow** и двухэтапное подтверждение публикации владельцем
  - `🎵 CXRNER MUSIC DB` (`src/services/cxrner.js`) — артисты, релизы, коды UPC, очередь модерации, смарт-ссылки и расчёт роялти **70/30**
  - `👤 Personal Workspace` (`src/services/personal.js`) — изолированная база владельца (проекты, задачи, заметки, идеи, планы, напоминания, процессы)
  - `🎨 Design Studio` (`src/services/design.js`) — концепты обложек 3000×3000, видеошотов, брендинга и готовые EN-промпты без платных API
  - `📊 Analytics` (`src/services/analytics.js`) — честная сводка по реальным данным подключённых сервисов

## Локальная разработка и проверка

Требования: Node.js 22+ и npm.

```bash
npm install
cp .dev.vars.example .dev.vars
npm test
npm run dev
```

Никогда не добавляйте реальные токены и ключи в Git.

## Production Deployment

Деплой выполняется автоматически через **Cloudflare Workers Builds** при обновлении ветки `main` (либо вручную через `npm run deploy`).

Для личной базы владельца выполните миграцию `supabase/migrations/001_personal_workspace.sql` в SQL Editor проекта **Personal Supabase**.

Подробности: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md) и [docs/SETUP.md](docs/SETUP.md).
