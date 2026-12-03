/**
 * NODERA OS — Interactive Workspace Application
 * Cleanly separates workspace state from UI rendering.
 */
import { NODERA_CONFIG } from "./config.js";
import {
  getMotionReducedPref,
  getWinterEnabled,
  initAuroraEngine,
  mountAuroraOrb,
  setMotionReducedPref,
  setWinterEnabled
} from "./aurora-engine.js";
import { animateNumber, openModal, renderAreaChart, showToast } from "./ds.js";

const STORAGE_KEY = "nodera_os_workspace_v1";

const ROUTE_ACCENTS = {
  overview: "emerald",
  channels: "cyan",
  studio: "violet",
  analytics: "blue",
  automation: "pink",
  workspace: "emerald"
};

const DEFAULT_STATE = {
  activeRoute: "overview",
  analyticsPeriod: "30d",
  activeWorkspaceId: "ws_main",
  workspaces: [
    { id: "ws_main", name: "NODERA Media", role: "Owner", plan: "PRO · Новогодняя акция" },
    { id: "ws_brand", name: "Personal Brand Lab", role: "Editor", plan: "3-дневный пилот" }
  ],
  user: { name: "Kazuma", initials: "KZ", handle: "@kazumaiq" },
  channels: [
    { id: "ch1", title: "NODERA Official", handle: "@n0d3ra", subs: 12480, er: "18.4%", status: "connected", type: "production" },
    { id: "ch2", title: "NODERA Lab · Test", handle: "@nodera_lab_test", subs: 42, er: "—", status: "connected", type: "test" },
    { id: "ch3", title: "Digital Pulse", handle: "@digital_pulse_ru", subs: 5890, er: "14.2%", status: "connected", type: "production" }
  ],
  posts: [
    {
      id: "p1",
      title: "Зимнее обновление NODERA OS 2.0",
      channel: "@n0d3ra",
      status: "published",
      when: "Сегодня, 14:20",
      views: 4210,
      text: "<b>NODERA Winter Edition</b>\n\n<blockquote>• Новый Aurora Visual Engine\n• Скидка −20% на 7 дней (799 ₽)\n• Мгновенный AI-аудит канала</blockquote>\n\nЗапускайте систему прямо сейчас."
    },
    {
      id: "p2",
      title: "Как поднять ER в Telegram на 24%",
      channel: "@digital_pulse_ru",
      status: "scheduled",
      when: "Завтра, 18:00",
      views: 0,
      text: "<b>3 механики вовлечения без бюджета</b>\n\n<blockquote>• Короткие карточки-цитаты\n• Вопрос к аудитории в финале\n• Точечные правки через Inline Patch</blockquote>"
    }
  ],
  automations: [
    { id: "a1", name: "Утренний дайджест черновиков", schedule: "Ежедневно · 12:00 MSK", enabled: true, lastRun: "Успешно · 12:00", runs: 48 },
    { id: "a2", name: "Вечерний авто-анализ охватов", schedule: "Ежедневно · 18:00 MSK", enabled: true, lastRun: "Успешно · 18:00", runs: 47 },
    { id: "a3", name: "Контроль ссылок перед публикацией", schedule: "При каждом черновике", enabled: true, lastRun: "0 ошибок", runs: 192 }
  ],
  notifications: [
    { id: "n1", text: "❄️ Новогодняя акция −20% активна ещё 7 дней (до 10 декабря)", time: "Сейчас", unread: true },
    { id: "n2", text: "✅ Пост «Зимнее обновление NODERA OS 2.0» опубликован в @n0d3ra", time: "2 ч назад", unread: true },
    { id: "n3", text: "⚡ Автоматизация «Утренний дайджест» выполнена без ошибок", time: "Сегодня", unread: false }
  ],
  studioDraft: {
    title: "Анонс новогоднего обновления",
    channel: "@n0d3ra",
    coverUrl: "",
    scheduleAt: "",
    text: "<b>Новогоднее предложение NODERA · −20%</b>\n\n<blockquote>• 7 дней действует цена 799 ₽ вместо 999 ₽ за 90 дней\n• Изолированный воркспейс + AI-ассистент с памятью\n• Без скрытых автосписаний</blockquote>\n\nОткройте <a href=\"https://t.me/cxrner_central_bot\">@cxrner_central_bot</a> и активируйте доступ."
  }
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    return { ...structuredClone(DEFAULT_STATE), ...JSON.parse(raw) };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

let state = loadState();
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

function activeWorkspace() {
  return state.workspaces.find((w) => w.id === state.activeWorkspaceId) || state.workspaces[0];
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getPromoInfo() {
  const promo = NODERA_CONFIG.pricing?.promo;
  if (!promo) return { active: false, priceRub: NODERA_CONFIG.pricing.priceRub };
  const now = Date.now();
  const active = now >= new Date(promo.startsAt).getTime() && now <= new Date(promo.endsAt).getTime();
  return {
    active,
    priceRub: active ? promo.promoPriceRub : NODERA_CONFIG.pricing.priceRub,
    basePriceRub: NODERA_CONFIG.pricing.priceRub,
    endsLabel: promo.endsLabel
  };
}

function setRoute(route) {
  state.activeRoute = route;
  saveState();
  document.documentElement.setAttribute("data-accent", ROUTE_ACCENTS[route] || "emerald");

  document.querySelectorAll(".side-link[data-route]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.route === route);
  });
  document.querySelectorAll(".mob-tab[data-route]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.route === route);
  });
  renderCurrentRoute();
}

/* -------------------------------------------------------------------------- */
/* Section Renderers                                                          */
/* -------------------------------------------------------------------------- */

function renderOverview(main) {
  const ws = activeWorkspace();
  const totalSubs = state.channels.reduce((acc, c) => acc + (Number(c.subs) || 0), 0);
  const activeAutos = state.automations.filter((a) => a.enabled).length;
  const promo = getPromoInfo();

  main.innerHTML = `
    <div class="app-view">
      <div class="page-head">
        <div>
          <p class="page-eyebrow">NODERA OS · OVERVIEW</p>
          <h1 class="page-title">Добро пожаловать, ${escapeHtml(state.user.name)}</h1>
          <p class="page-sub">Пространство <strong>${escapeHtml(ws.name)}</strong> · ${state.channels.length} канала в контуре · все системы работают штатно.</p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button type="button" class="ds-btn ds-btn--primary" id="ov-new-post">✍️ Создать пост</button>
          <button type="button" class="ds-btn" id="ov-add-ch">📡 Подключить канал</button>
        </div>
      </div>

      <div class="overview-hero">
        <div class="ds-surface ds-surface--accent" style="display:flex;flex-direction:column;justify-content:space-between">
          <div>
            <span class="ds-badge ds-badge--accent">${promo.active ? `❄️ Winter Edition · PRO −20% (${promo.priceRub} ₽)` : "✦ Система активна"}</span>
            <h2 style="font-family:var(--font-display);font-size:1.5rem;margin:14px 0 8px">Пульс вашей аудитории</h2>
            <p style="margin:0;color:var(--text-secondary);font-size:14px">Суммарный охват подключённых каналов, регулярность выхода постов и статус автопилота в реальном времени.</p>
          </div>
          <div class="overview-metrics">
            <div class="metric-chip"><span>Подписчики</span><strong id="ov-subs">0</strong></div>
            <div class="metric-chip"><span>Публикации</span><strong id="ov-posts">0</strong></div>
            <div class="metric-chip"><span>Автоматизации</span><strong id="ov-auto">0</strong></div>
          </div>
        </div>

        <div class="aurora-orb-stage" id="ov-orb-stage" role="button" tabindex="0" aria-label="Интерактивное ядро Aurora">
          <canvas class="aurora-orb-stage__canvas" id="ov-orb-canvas"></canvas>
          <div class="aurora-orb-stage__hud">
            <div class="aurora-orb-stage__metric">99.9%</div>
            <div class="aurora-orb-stage__label">Aurora Energy Core · нажмите для импульса</div>
          </div>
        </div>
      </div>

      <div class="split-grid">
        <section class="ds-surface">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
            <h3 style="margin:0;font-family:var(--font-display);font-size:16px">Подключённые каналы</h3>
            <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-jump="channels">Все каналы →</button>
          </div>
          <div class="row-list">
            ${state.channels
              .slice(0, 4)
              .map(
                (c) => `
              <div class="row-item">
                <div class="row-item__main">
                  <div class="ch-avatar">${escapeHtml(c.title.slice(0, 2).toUpperCase())}</div>
                  <div style="min-width:0">
                    <div class="row-item__title">${escapeHtml(c.title)}</div>
                    <div class="row-item__meta">${escapeHtml(c.handle)} · ${c.subs.toLocaleString("ru-RU")} подп.</div>
                  </div>
                </div>
                <span class="ds-badge ds-badge--accent">${c.type === "test" ? "Тест" : "Готов"}</span>
              </div>`
              )
              .join("")}
          </div>
        </section>

        <section class="ds-surface ds-surface--subtle">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
            <h3 style="margin:0;font-family:var(--font-display);font-size:16px">Последние активности</h3>
            <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-jump="automation">Процессы →</button>
          </div>
          <div class="row-list">
            ${state.posts
              .slice(0, 3)
              .map(
                (p) => `
              <div class="row-item">
                <div style="min-width:0">
                  <div class="row-item__title">${escapeHtml(p.title)}</div>
                  <div class="row-item__meta">${escapeHtml(p.channel)} · ${escapeHtml(p.when)}</div>
                </div>
                <span class="ds-badge">${p.status === "published" ? "Опубликован" : "Запланирован"}</span>
              </div>`
              )
              .join("")}
          </div>
        </section>
      </div>
    </div>
  `;

  animateNumber(main.querySelector("#ov-subs"), totalSubs);
  animateNumber(main.querySelector("#ov-posts"), state.posts.length);
  animateNumber(main.querySelector("#ov-auto"), activeAutos);
  mountAuroraOrb(main.querySelector("#ov-orb-canvas"), main.querySelector("#ov-orb-stage"));

  main.querySelector("#ov-new-post")?.addEventListener("click", () => setRoute("studio"));
  main.querySelector("#ov-add-ch")?.addEventListener("click", openAddChannelModal);
  main.querySelectorAll("[data-jump]").forEach((b) =>
    b.addEventListener("click", () => setRoute(b.dataset.jump))
  );
}

function openAddChannelModal() {
  openModal({
    title: "Подключить Telegram-канал",
    bodyHtml: `
      <form id="add-ch-form" style="display:grid;gap:14px">
        <div class="ds-field">
          <label class="ds-label" for="ch-title">Название канала</label>
          <input class="ds-input" id="ch-title" required placeholder="Например: Мой проект" />
        </div>
        <div class="ds-field">
          <label class="ds-label" for="ch-handle">@username или ID</label>
          <input class="ds-input" id="ch-handle" required placeholder="@my_channel" />
        </div>
        <div class="ds-field">
          <label class="ds-label" for="ch-type">Контур</label>
          <select class="ds-select" id="ch-type">
            <option value="production">Основной канал</option>
            <option value="test">Тестовый канал</option>
          </select>
        </div>
        <button type="submit" class="ds-btn ds-btn--primary">Подключить канал</button>
      </form>
    `,
    onMount({ modal, close }) {
      modal.querySelector("#add-ch-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const title = modal.querySelector("#ch-title").value.trim();
        let handle = modal.querySelector("#ch-handle").value.trim();
        if (!handle.startsWith("@") && !handle.startsWith("-100")) handle = `@${handle}`;
        const type = modal.querySelector("#ch-type").value;
        state.channels.unshift({
          id: `ch_${Date.now().toString(36)}`,
          title,
          handle,
          subs: 0,
          er: "—",
          status: "connected",
          type
        });
        saveState();
        close();
        showToast(`Канал ${handle} подключён`);
        renderCurrentRoute();
      });
    }
  });
}

function renderChannels(main) {
  main.innerHTML = `
    <div class="app-view">
      <div class="page-head">
        <div>
          <p class="page-eyebrow">CHANNELS · TELEGRAM</p>
          <h1 class="page-title">Подключённые каналы</h1>
          <p class="page-sub">Управляйте основным и тестовым контуром, проверяйте права бота и переходите к каналам.</p>
        </div>
        <button type="button" class="ds-btn ds-btn--primary" id="ch-add-btn">+ Подключить канал</button>
      </div>

      ${
        state.channels.length === 0
          ? `<div class="ds-empty"><p>Каналы ещё не подключены.</p><button type="button" class="ds-btn ds-btn--primary" id="ch-empty-add">Добавить первый канал</button></div>`
          : `<div class="channels-grid">
              ${state.channels
                .map(
                  (c) => `
                <article class="ds-surface channel-card" data-ch-id="${escapeHtml(c.id)}" tabindex="0">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
                    <div style="display:flex;align-items:center;gap:12px;min-width:0">
                      <div class="ch-avatar">${escapeHtml(c.title.slice(0, 2).toUpperCase())}</div>
                      <div style="min-width:0">
                        <div class="row-item__title">${escapeHtml(c.title)}</div>
                        <div class="row-item__meta">${escapeHtml(c.handle)}</div>
                      </div>
                    </div>
                    <span class="ds-badge ds-badge--accent">${c.type === "test" ? "Тест" : "Основной"}</span>
                  </div>
                  <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--text-secondary);padding-top:10px;border-top:1px solid var(--border-subtle)">
                    <span>Подписчики: <strong style="color:var(--text-primary)">${c.subs.toLocaleString("ru-RU")}</strong></span>
                    <span>ER: <strong style="color:var(--accent)">${escapeHtml(c.er)}</strong></span>
                  </div>
                </article>`
                )
                .join("")}
            </div>`
      }
    </div>
  `;

  main.querySelector("#ch-add-btn")?.addEventListener("click", openAddChannelModal);
  main.querySelector("#ch-empty-add")?.addEventListener("click", openAddChannelModal);
  main.querySelectorAll("[data-ch-id]").forEach((card) => {
    card.addEventListener("click", () => {
      const ch = state.channels.find((x) => x.id === card.dataset.chId);
      if (!ch) return;
      const tgUrl = ch.handle.startsWith("@") ? `https://t.me/${ch.handle.slice(1)}` : "https://t.me/cxrner_central_bot";
      openModal({
        title: escapeHtml(ch.title),
        bodyHtml: `
          <div style="display:grid;gap:14px">
            <div class="ds-surface ds-surface--subtle" style="display:grid;gap:8px;font-size:14px">
              <div>Адрес: <strong>${escapeHtml(ch.handle)}</strong></div>
              <div>Подписчики: <strong>${ch.subs.toLocaleString("ru-RU")}</strong></div>
              <div>Статус: <span class="ds-badge ds-badge--accent">Подключён</span></div>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <a class="ds-btn ds-btn--primary" href="${tgUrl}" target="_blank" rel="noopener noreferrer">Открыть канал в Telegram →</a>
              <button type="button" class="ds-btn ds-btn--danger" id="ch-del-btn">Отключить</button>
            </div>
          </div>
        `,
        onMount({ modal, close }) {
          modal.querySelector("#ch-del-btn")?.addEventListener("click", () => {
            state.channels = state.channels.filter((x) => x.id !== ch.id);
            saveState();
            close();
            showToast("Канал отключён");
            renderCurrentRoute();
          });
        }
      });
    });
  });
}

function renderStudio(main) {
  const d = state.studioDraft;
  main.innerHTML = `
    <div class="app-view">
      <div class="page-head">
        <div>
          <p class="page-eyebrow">CONTENT STUDIO · TELEGRAM HTML</p>
          <h1 class="page-title">Студия публикаций</h1>
          <p class="page-sub">Создавайте посты, применяйте точечные патчи, прикрепляйте медиа и планируйте выход.</p>
        </div>
      </div>

      <div class="split-grid split-grid--equal">
        <section class="ds-surface" style="display:grid;gap:14px">
          <div class="ds-field">
            <label class="ds-label" for="st-title">Заголовок / тема черновика</label>
            <input class="ds-input" id="st-title" value="${escapeHtml(d.title)}" />
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div class="ds-field">
              <label class="ds-label" for="st-ch">Канал</label>
              <select class="ds-select" id="st-ch">
                ${state.channels.map((c) => `<option value="${escapeHtml(c.handle)}" ${c.handle === d.channel ? "selected" : ""}>${escapeHtml(c.handle)}</option>`).join("")}
              </select>
            </div>
            <div class="ds-field">
              <label class="ds-label" for="st-sched">Запланировать (необяз.)</label>
              <input class="ds-input" id="st-sched" type="datetime-local" value="${escapeHtml(d.scheduleAt || "")}" />
            </div>
          </div>
          <div class="ds-field">
            <label class="ds-label" for="st-cover">URL обложки (опционально)</label>
            <input class="ds-input" id="st-cover" placeholder="https://..." value="${escapeHtml(d.coverUrl || "")}" />
          </div>
          <div class="ds-field">
            <label class="ds-label" for="st-text">Текст поста (Telegram HTML)</label>
            <textarea class="ds-textarea" id="st-text">${escapeHtml(d.text)}</textarea>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="ds-btn ds-btn--sm" data-patch="quote">✨ Добавить цитату</button>
            <button type="button" class="ds-btn ds-btn--sm" data-patch="cta">🎯 Усилить CTA</button>
            <button type="button" class="ds-btn ds-btn--sm" data-patch="short">✂️ Сделать короче</button>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;padding-top:6px">
            <button type="button" class="ds-btn ds-btn--primary" id="st-publish">🚀 Сохранить / Запланировать</button>
            <button type="button" class="ds-btn" id="st-copy">📋 Копировать HTML</button>
          </div>
        </section>

        <section class="ds-surface ds-surface--subtle" style="display:grid;gap:14px;align-content:start">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span class="ds-badge ds-badge--accent">Live Telegram Preview</span>
            <span style="font-size:12px;color:var(--text-secondary)" id="st-char-count">0 симв.</span>
          </div>
          <div class="tg-preview-box" id="st-preview"></div>
        </section>
      </div>
    </div>
  `;

  const titleEl = main.querySelector("#st-title");
  const chEl = main.querySelector("#st-ch");
  const schedEl = main.querySelector("#st-sched");
  const coverEl = main.querySelector("#st-cover");
  const textEl = main.querySelector("#st-text");
  const previewEl = main.querySelector("#st-preview");
  const countEl = main.querySelector("#st-char-count");

  const syncPreview = () => {
    state.studioDraft = {
      title: titleEl.value,
      channel: chEl.value,
      scheduleAt: schedEl.value,
      coverUrl: coverEl.value.trim(),
      text: textEl.value
    };
    saveState();
    const imgHtml = state.studioDraft.coverUrl ? `<img src="${escapeHtml(state.studioDraft.coverUrl)}" alt="Обложка" />` : "";
    const formatted = state.studioDraft.text.replace(/\n/g, "<br>");
    previewEl.innerHTML = `${imgHtml}${formatted}`;
    countEl.textContent = `${textEl.value.length} / 4096 симв.`;
  };

  [titleEl, chEl, schedEl, coverEl, textEl].forEach((el) => el.addEventListener("input", syncPreview));
  syncPreview();

  main.querySelectorAll("[data-patch]").forEach((b) => {
    b.addEventListener("click", () => {
      const mode = b.dataset.patch;
      if (mode === "quote" && !textEl.value.includes("<blockquote>")) {
        textEl.value += "\n\n<blockquote>• Ключевой инсайт поста</blockquote>";
      } else if (mode === "cta") {
        textEl.value += "\n\n👉 <b>Попробовать бесплатно в @cxrner_central_bot</b>";
      } else if (mode === "short") {
        textEl.value = textEl.value.split("\n\n").slice(0, 2).join("\n\n");
      }
      syncPreview();
      showToast("Патч применён");
    });
  });

  main.querySelector("#st-copy")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(textEl.value);
      showToast("HTML скопирован");
    } catch {
      showToast("Скопируйте текст вручную");
    }
  });

  main.querySelector("#st-publish")?.addEventListener("click", () => {
    const isSched = Boolean(schedEl.value);
    state.posts.unshift({
      id: `p_${Date.now().toString(36)}`,
      title: titleEl.value.trim() || "Без названия",
      channel: chEl.value,
      status: isSched ? "scheduled" : "published",
      when: isSched ? schedEl.value.replace("T", ", ") : "Только что",
      views: isSched ? 0 : 120,
      text: textEl.value
    });
    saveState();
    showToast(isSched ? "Публикация запланирована" : "Публикация сохранена в ленту");
  });
}

function renderAnalytics(main) {
  const period = state.analyticsPeriod || "30d";
  const series = {
    "7d": { views: [1800, 2240, 2100, 2950, 3420, 3890, 4210], labels: ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"], subs: "+410", er: "17.8%" },
    "30d": { views: [9200, 11400, 10800, 14200, 16900, 19400, 22800], labels: ["Н1", "Н2", "Н3", "Н4", "Н5", "Н6", "Н7"], subs: "+1 840", er: "16.9%" },
    "90d": { views: [24000, 31000, 38500, 44200, 51800, 62400, 74900], labels: ["Окт 1", "Окт 15", "Ноя 1", "Ноя 15", "Дек 1", "Дек 2", "Дек 3"], subs: "+5 210", er: "18.4%" }
  }[period];

  const totalViews = series.views.reduce((a, b) => a + b, 0);

  main.innerHTML = `
    <div class="app-view">
      <div class="page-head">
        <div>
          <p class="page-eyebrow">ANALYTICS · PERFORMANCE</p>
          <h1 class="page-title">Аналитика и охваты</h1>
          <p class="page-sub">Динамика просмотров, прирост подписчиков и вовлечённость по периодам.</p>
        </div>
        <div class="seg-tabs" role="group" aria-label="Период аналитики">
          <button type="button" class="seg-tab ${period === "7d" ? "is-active" : ""}" data-period="7d">7 дней</button>
          <button type="button" class="seg-tab ${period === "30d" ? "is-active" : ""}" data-period="30d">30 дней</button>
          <button type="button" class="seg-tab ${period === "90d" ? "is-active" : ""}" data-period="90d">90 дней</button>
        </div>
      </div>

      <div class="overview-metrics" style="margin-bottom:20px">
        <div class="metric-chip"><span>Просмотры</span><strong id="an-views">0</strong></div>
        <div class="metric-chip"><span>Прирост подписчиков</span><strong style="color:var(--aurora-green)">${series.subs}</strong></div>
        <div class="metric-chip"><span>Средний ER</span><strong style="color:var(--neon-blue)">${series.er}</strong></div>
        <div class="metric-chip"><span>Публикаций</span><strong>${state.posts.length}</strong></div>
      </div>

      <section class="ds-surface ds-surface--accent">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
          <h3 style="margin:0;font-family:var(--font-display);font-size:16px">Динамика просмотров</h3>
          <span class="ds-badge ds-badge--accent">${period.toUpperCase()}</span>
        </div>
        ${renderAreaChart(series.views, series.labels, { stroke: "#38BDF8", height: 210 })}
      </section>
    </div>
  `;

  animateNumber(main.querySelector("#an-views"), totalViews);
  main.querySelectorAll("[data-period]").forEach((b) => {
    b.addEventListener("click", () => {
      state.analyticsPeriod = b.dataset.period;
      saveState();
      renderAnalytics(main);
    });
  });
}

function renderAutomation(main) {
  main.innerHTML = `
    <div class="app-view">
      <div class="page-head">
        <div>
          <p class="page-eyebrow">AUTOMATION · PIPELINES</p>
          <h1 class="page-title">Автоматизации</h1>
          <p class="page-sub">Управляйте правилами автопилота, расписанием и историей выполнения.</p>
        </div>
        <button type="button" class="ds-btn ds-btn--primary" id="auto-add-btn">+ Новое правило</button>
      </div>

      <div class="split-grid">
        <section class="ds-surface">
          <h3 style="margin:0 0 12px;font-family:var(--font-display);font-size:16px">Активные процессы</h3>
          <div class="row-list">
            ${state.automations
              .map(
                (a) => `
              <div class="row-item">
                <div style="min-width:0">
                  <div class="row-item__title">${escapeHtml(a.name)}</div>
                  <div class="row-item__meta">${escapeHtml(a.schedule)} · Запусков: ${a.runs}</div>
                </div>
                <button type="button" class="ds-switch" role="switch" aria-checked="${a.enabled}" data-auto-toggle="${escapeHtml(a.id)}" aria-label="${escapeHtml(a.name)}"></button>
              </div>`
              )
              .join("")}
          </div>
        </section>

        <section class="ds-surface ds-surface--subtle">
          <h3 style="margin:0 0 12px;font-family:var(--font-display);font-size:16px">Журнал и уведомления</h3>
          <div class="row-list">
            ${state.automations
              .map(
                (a) => `
              <div class="row-item">
                <div>
                  <div class="row-item__title">${escapeHtml(a.name)}</div>
                  <div class="row-item__meta">${escapeHtml(a.lastRun)}</div>
                </div>
                <span class="ds-badge ${a.enabled ? "ds-badge--accent" : "ds-badge--warn"}">${a.enabled ? "Активно" : "Пауза"}</span>
              </div>`
              )
              .join("")}
          </div>
        </section>
      </div>
    </div>
  `;

  main.querySelectorAll("[data-auto-toggle]").forEach((sw) => {
    sw.addEventListener("click", () => {
      const rule = state.automations.find((x) => x.id === sw.dataset.autoToggle);
      if (!rule) return;
      rule.enabled = !rule.enabled;
      saveState();
      renderAutomation(main);
      showToast(rule.enabled ? "Правило включено" : "Правило поставлено на паузу");
    });
  });

  main.querySelector("#auto-add-btn")?.addEventListener("click", () => {
    openModal({
      title: "Новое правило автоматизации",
      bodyHtml: `
        <form id="auto-form" style="display:grid;gap:14px">
          <div class="ds-field">
            <label class="ds-label" for="au-name">Название процесса</label>
            <input class="ds-input" id="au-name" required placeholder="Например: Еженедельный отчёт" />
          </div>
          <div class="ds-field">
            <label class="ds-label" for="au-sched">Расписание</label>
            <input class="ds-input" id="au-sched" required value="По пятницам · 16:00 MSK" />
          </div>
          <button type="submit" class="ds-btn ds-btn--primary">Создать правило</button>
        </form>
      `,
      onMount({ modal, close }) {
        modal.querySelector("#auto-form")?.addEventListener("submit", (e) => {
          e.preventDefault();
          state.automations.unshift({
            id: `a_${Date.now().toString(36)}`,
            name: modal.querySelector("#au-name").value.trim(),
            schedule: modal.querySelector("#au-sched").value.trim(),
            enabled: true,
            lastRun: "Ожидает запуска",
            runs: 0
          });
          saveState();
          close();
          showToast("Правило создано");
          renderAutomation(main);
        });
      }
    });
  });
}

function renderWorkspace(main) {
  const ws = activeWorkspace();
  const promo = getPromoInfo();
  const winter = getWinterEnabled();
  const reduced = getMotionReducedPref();

  main.innerHTML = `
    <div class="app-view">
      <div class="page-head">
        <div>
          <p class="page-eyebrow">WORKSPACE · SETTINGS & BILLING</p>
          <h1 class="page-title">${escapeHtml(ws.name)}</h1>
          <p class="page-sub">Профиль, участники, сезонная тема и управление тарифом NODERA.</p>
        </div>
      </div>

      <div class="split-grid split-grid--equal">
        <section class="ds-surface" style="display:grid;gap:16px">
          <h3 style="margin:0;font-family:var(--font-display);font-size:16px">Настройки и атмосфера</h3>
          <div class="ds-field">
            <label class="ds-label" for="ws-name-input">Название рабочего пространства</label>
            <input class="ds-input" id="ws-name-input" value="${escapeHtml(ws.name)}" />
          </div>
          <div class="row-item">
            <div>
              <div class="row-item__title">❄️ NODERA Winter Edition</div>
              <div class="row-item__meta">Снежинки, изумрудно-ледяное свечение и золотые акценты</div>
            </div>
            <button type="button" class="ds-switch" id="ws-winter-sw" role="switch" aria-checked="${winter}"></button>
          </div>
          <div class="row-item">
            <div>
              <div class="row-item__title">⚡ Режим пониженной нагрузки</div>
              <div class="row-item__meta">Отключает фоновые анимации Aurora для экономии батареи</div>
            </div>
            <button type="button" class="ds-switch" id="ws-motion-sw" role="switch" aria-checked="${reduced}"></button>
          </div>
          <button type="button" class="ds-btn ds-btn--primary" id="ws-save-btn">Сохранить настройки</button>
        </section>

        <section class="ds-surface ds-surface--accent" style="display:grid;gap:14px;align-content:start">
          <span class="ds-badge ds-badge--accent">${promo.active ? `❄️ Новогодняя акция −20% (${promo.endsLabel})` : "💎 Тариф NODERA"}</span>
          <h3 style="margin:0;font-family:var(--font-display);font-size:20px">${escapeHtml(ws.plan)}</h3>
          <p style="margin:0;color:var(--text-secondary);font-size:14px">
            ${
              promo.active
                ? `Специальная новогодняя цена на 7 дней: <s>${promo.basePriceRub} ₽</s> → <strong style="color:var(--accent)">${promo.priceRub} ₽</strong> за 90 дней.`
                : `Полный доступ ко всем модулям за ${promo.priceRub} ₽ / 90 дней.`
            }
          </p>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <a class="ds-btn ds-btn--primary" href="https://t.me/cxrner_central_bot?start=nodera_web" target="_blank" rel="noopener noreferrer">Оформить в боте →</a>
            <a class="ds-btn" href="https://t.me/kazumaiq" target="_blank" rel="noopener noreferrer">Написать @kazumaiq</a>
          </div>
          <div style="padding-top:12px;border-top:1px solid var(--border-subtle)">
            <div class="ds-label" style="margin-bottom:8px">Участники пространства</div>
            <div class="row-item" style="padding:6px 0">
              <span>${escapeHtml(state.user.name)} (${escapeHtml(state.user.handle)})</span>
              <span class="ds-badge">Owner</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;

  main.querySelector("#ws-winter-sw")?.addEventListener("click", (e) => {
    const next = !getWinterEnabled();
    setWinterEnabled(next);
    e.currentTarget.setAttribute("aria-checked", String(next));
    syncTopbarButtons();
    showToast(next ? "❄️ Winter Edition включена" : "Winter Edition отключена");
  });

  main.querySelector("#ws-motion-sw")?.addEventListener("click", (e) => {
    const next = !getMotionReducedPref();
    setMotionReducedPref(next);
    e.currentTarget.setAttribute("aria-checked", String(next));
    showToast(next ? "Пониженная нагрузка включена" : "Полные анимации включены");
  });

  main.querySelector("#ws-save-btn")?.addEventListener("click", () => {
    const nextName = main.querySelector("#ws-name-input").value.trim();
    if (nextName) {
      ws.name = nextName;
      saveState();
      document.getElementById("topbar-ws-name").textContent = nextName;
      showToast("Настройки сохранены");
    }
  });
}

function renderCurrentRoute() {
  const main = document.getElementById("app-main");
  if (!main) return;
  const r = state.activeRoute || "overview";
  if (r === "channels") return renderChannels(main);
  if (r === "studio") return renderStudio(main);
  if (r === "analytics") return renderAnalytics(main);
  if (r === "automation") return renderAutomation(main);
  if (r === "workspace") return renderWorkspace(main);
  return renderOverview(main);
}

/* -------------------------------------------------------------------------- */
/* Topbar, Popovers, Sidebar & Mobile Nav                                     */
/* -------------------------------------------------------------------------- */

function syncTopbarButtons() {
  const winterBtn = document.getElementById("winter-toggle-btn");
  if (winterBtn) winterBtn.setAttribute("data-active", String(getWinterEnabled()));
  const unread = state.notifications.some((n) => n.unread);
  const dot = document.getElementById("notif-dot");
  if (dot) dot.style.display = unread ? "block" : "none";
}

function initChromeControls() {
  const shell = document.getElementById("app-shell");
  document.getElementById("topbar-ws-name").textContent = activeWorkspace().name;
  document.getElementById("topbar-avatar").textContent = state.user.initials;

  document.getElementById("sidebar-collapse-btn")?.addEventListener("click", () => {
    shell?.classList.toggle("is-collapsed");
  });

  document.querySelectorAll(".side-link[data-route], .mob-tab[data-route]").forEach((btn) => {
    btn.addEventListener("click", () => setRoute(btn.dataset.route));
  });

  document.getElementById("topbar-settings-btn")?.addEventListener("click", () => setRoute("workspace"));
  document.getElementById("topbar-avatar")?.addEventListener("click", () => setRoute("workspace"));

  document.getElementById("winter-toggle-btn")?.addEventListener("click", () => {
    const next = !getWinterEnabled();
    setWinterEnabled(next);
    syncTopbarButtons();
    showToast(next ? "❄️ Winter Edition включена" : "Winter Edition отключена");
  });

  // Workspace switcher popover
  const wsBtn = document.getElementById("ws-switcher-btn");
  const wsPop = document.getElementById("ws-switcher-popover");
  wsBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    wsPop.innerHTML = state.workspaces
      .map(
        (w) => `
      <button type="button" class="ds-btn ds-btn--sm ${w.id === state.activeWorkspaceId ? "ds-btn--primary" : "ds-btn--ghost"}" data-pick-ws="${escapeHtml(w.id)}" style="justify-content:flex-start;width:100%">
        ${escapeHtml(w.name)}
      </button>`
      )
      .join("");
    wsPop.classList.toggle("is-open");
    wsPop.querySelectorAll("[data-pick-ws]").forEach((b) => {
      b.addEventListener("click", () => {
        state.activeWorkspaceId = b.dataset.pickWs;
        saveState();
        document.getElementById("topbar-ws-name").textContent = activeWorkspace().name;
        wsPop.classList.remove("is-open");
        renderCurrentRoute();
        showToast(`Пространство: ${activeWorkspace().name}`);
      });
    });
  });

  // Notifications popover
  const nBtn = document.getElementById("notif-btn");
  const nPop = document.getElementById("notif-popover");
  nBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    nPop.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <strong style="font-size:13px">Уведомления</strong>
        <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" id="notif-read-all">Прочитать</button>
      </div>
      ${state.notifications.map((n) => `<div style="font-size:13px;padding:8px;border-radius:10px;background:var(--bg)">${escapeHtml(n.text)}<div style="font-size:11px;color:var(--text-muted);margin-top:3px">${escapeHtml(n.time)}</div></div>`).join("")}
    `;
    nPop.classList.toggle("is-open");
    nPop.querySelector("#notif-read-all")?.addEventListener("click", () => {
      state.notifications.forEach((n) => {
        n.unread = false;
      });
      saveState();
      syncTopbarButtons();
      nPop.classList.remove("is-open");
    });
  });

  // Mobile "More" modal for Automation & Workspace
  document.getElementById("mob-more-btn")?.addEventListener("click", () => {
    openModal({
      title: "Разделы NODERA",
      bodyHtml: `
        <div style="display:grid;gap:10px">
          <button type="button" class="ds-btn" data-mob-jump="automation">⚡ Automation</button>
          <button type="button" class="ds-btn" data-mob-jump="workspace">❖ Workspace и настройки</button>
          <a class="ds-btn ds-btn--primary" href="https://t.me/cxrner_central_bot" target="_blank" rel="noopener noreferrer">🤖 Открыть Telegram-бота</a>
        </div>
      `,
      onMount({ modal, close }) {
        modal.querySelectorAll("[data-mob-jump]").forEach((b) => {
          b.addEventListener("click", () => {
            close();
            setRoute(b.dataset.mobJump);
          });
        });
      }
    });
  });

  document.addEventListener("click", () => {
    wsPop?.classList.remove("is-open");
    nPop?.classList.remove("is-open");
  });
}

function bootstrap() {
  initAuroraEngine();
  initChromeControls();
  syncTopbarButtons();
  setRoute(state.activeRoute || "overview");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
