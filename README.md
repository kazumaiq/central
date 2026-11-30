# CXRNER CENTRAL 2.0 — AI Marketing Director & Content Studio

Интеллектуальный центр управления контентом, маркетингом, ростом аудитории и каталогом музыкального лейбла **CXRNER MUSIC** (`https://t.me/cxrnermusic`, владелец `@kazumaiq`).

## Ключевые модули

- **📝 Контент и публикации (`src/services/content.js`, `src/services/link-parser.js`)**:
  - Автоматический разбор ссылок **Spotify, Яндекс Музыка, VK Music, SoundCloud, YouTube, YouTube Music, Apple Music, Deezer, CXRNER LINK** без выдумывания метаданных.
  - **16 форматов публикаций** в фирменном **Brand Voice CXRNER MUSIC** (`src/ai/brand-voice.js`), изученном на 546 реальных постах `@cxrnermusic`.
  - Конструктор **Пятничного дропа** со сбором нескольких ссылок подряд в единую подборку.
  - 3 варианта заголовка, управление обложкой (`sendPhoto`), проверка ссылок, обязательный предпросмотр и публикация строго после подтверждения владельца с выдачей прямой ссылки на пост `https://t.me/cxrnermusic/<id>`.
- **📈 Рост и маркетинг (`src/services/growth.js`, `src/services/channel-audit.js`)**:
  - Полный исторический (546 постов) + live-аудит канала `@cxrnermusic` и пакет оптимизации (Bio, Закреп-навигатор, пост перезапуска).
  - Система **Artist Acquisition** (скаутинг, воронка в `@moder_cxrner_bot`, A&R DM-скрипты без спама, реферальная программа резидентов).
  - Белые органические механики **Audience Growth**.
- **📅 Контент-календарь на 30 дней (`src/services/calendar.js`)**:
  - Готовый пошаговый план на 30 дней (дата, формат, тема, цель, ЦА, готовый текст, CTA, ожидаемый результат) с переносом любого дня в черновик в 1 клик.
- **📊 Аналитика (`src/services/analytics.js`)**:
  - Live-метрики `@cxrnermusic` (подписчики, просмотры, реакции), разделение открытых данных Telegram и БД, еженедельный AI-отчёт директора по 5 ключевым вопросам.
- **🎧 Артисты и релизы (`src/services/cxrner.js`, `src/services/catalog-fallback.js`)**:
  - Готовая интеграция с Supabase + временный каталог-адаптер реальных резидентов лейбла, роялти-калькулятор **70/30**.
- **🧠 AI Core (`src/ai/gemini.js`, `src/ai/openrouter.js`)**:
  - Основной провайдер **Google Gemini API** с возможностью мгновенного переключения на **OpenRouter** в `👑 Панели владельца`.

## Проверка и запуск

```bash
npm install
cp .dev.vars.example .dev.vars
npm test
npm run dev
```

Все секреты передаются исключительно через переменные окружения Cloudflare Workers Secrets.
