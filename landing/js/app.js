import { NODERA_CONFIG } from "./config.js";
import { getWinterEnabled, initAuroraEngine, setWinterEnabled } from "./aurora-engine.js";
import {
  CORE_MODULES,
  FEATURE_SCENES,
  AI_DEMO_PROFILES,
  INLINE_EDITOR_DEMO,
  HOW_IT_WORKS_STEPS,
  FAQ_ITEMS
} from "./content.js";
import { mountLiquidChrome } from "./liquid-chrome.js";

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

let toastTimer = 0;
function showToast(message) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("is-visible"), 2200);
}

function hydrateLinks() {
  document.querySelectorAll("[data-cta]").forEach((el) => {
    el.setAttribute("href", NODERA_CONFIG.telegramBotUrl);
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener noreferrer");
    el.addEventListener("click", () => {
      NODERA_CONFIG.trackCta(
        el.dataset.ctaLabel || el.textContent.trim(),
        el.dataset.ctaLocation || "page"
      );
    });
  });

  document.querySelectorAll("[data-owner-link]").forEach((el) => {
    el.setAttribute("href", NODERA_CONFIG.ownerContactUrl);
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener noreferrer");
  });
}

function initScrollProgress() {
  const bar = document.getElementById("scroll-progress");
  if (!bar) return;
  const update = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    bar.style.transform = `scaleX(${ratio})`;
  };
  update();
  window.addEventListener("scroll", update, { passive: true });
}

function initSpotlightAndMotion() {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const isTouch = window.matchMedia?.("(pointer: coarse)")?.matches;
  if (reduced || isTouch) return;

  document.addEventListener(
    "pointermove",
    (e) => {
      const card = e.target.closest?.("[data-spotlight]");
      if (card) {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - rect.left}px`);
        card.style.setProperty("--my", `${e.clientY - rect.top}px`);
      }
    },
    { passive: true }
  );

  // Subtle 3D tilt on hero liquid chrome stage
  const stage = document.getElementById("hero-tilt");
  if (stage) {
    stage.addEventListener("pointermove", (e) => {
      const r = stage.getBoundingClientRect();
      const dx = (e.clientX - r.left) / r.width - 0.5;
      const dy = (e.clientY - r.top) / r.height - 0.5;
      stage.style.transform = `perspective(900px) rotateX(${(-dy * 6).toFixed(2)}deg) rotateY(${(dx * 6).toFixed(2)}deg)`;
    });
    stage.addEventListener("pointerleave", () => {
      stage.style.transform = "";
    });
  }

  // Magnetic primary buttons
  document.querySelectorAll("[data-magnetic]").forEach((btn) => {
    btn.addEventListener("pointermove", (e) => {
      const r = btn.getBoundingClientRect();
      const x = (e.clientX - r.left - r.width / 2) * 0.18;
      const y = (e.clientY - r.top - r.height / 2) * 0.18;
      btn.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    });
    btn.addEventListener("pointerleave", () => {
      btn.style.transform = "";
    });
  });
}

function initMobileMenu() {
  const toggle = document.getElementById("menu-toggle");
  const drawer = document.getElementById("mobile-drawer");
  if (!toggle || !drawer) return;

  const setOpen = (open) => {
    drawer.classList.toggle("is-open", open);
    drawer.setAttribute("aria-hidden", String(!open));
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Закрыть меню" : "Открыть меню");
    document.body.style.overflow = open ? "hidden" : "";
  };

  toggle.addEventListener("click", () => {
    setOpen(!drawer.classList.contains("is-open"));
  });

  drawer.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => setOpen(false));
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drawer.classList.contains("is-open")) {
      setOpen(false);
      toggle.focus();
    }
  });
}

const AUDIT_PRESETS = {
  "@tech_digest": {
    score: "7.8 / 10",
    er: "24%",
    cadence: "5 постов / нед",
    findings: [
      "Сильные экспертные разборы, но первые 2 строки часто перегружены вводными словами.",
      "Добавление компактных карточек-цитат <blockquote> и опросов повышает реакции на 18–30%.",
      "Рекомендуем подключить тестовый канал и 30-дневный контент-календарь в NODERA."
    ]
  },
  "@kroma_brand": {
    score: "8.2 / 10",
    er: "31%",
    cadence: "3 поста / нед",
    findings: [
      "Чистый визуальный стиль бренда, но не хватает регулярного ритма и закулисья создания.",
      "Посты с коротким сторителлингом и вопросом в финале дают максимум комментариев.",
      "Подходит связка: AI Memory для бренд-голоса + Design Studio + автопилот черновиков."
    ]
  },
  "@creator_notes": {
    score: "7.4 / 10",
    er: "28%",
    cadence: "4 поста / нед",
    findings: [
      "Живой авторский голос, но часть длинных постов теряет дочитывания на середине.",
      "Точечная редактура через Inline Editor (PATCH) уберёт воду без потери личного стиля.",
      "Добавьте еженедельную рубрику разборов и закреп-навигацию по лучшим постам."
    ]
  }
};

function initAuditSimulator() {
  const form = document.getElementById("audit-form");
  const input = document.getElementById("audit-input");
  const resultEl = document.getElementById("audit-result");
  if (!form || !input || !resultEl) return;

  const normalizeHandle = (raw) => {
    const clean = String(raw || "")
      .trim()
      .replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "")
      .replace(/^@+/, "")
      .replace(/[^a-zA-Z0-9_]/g, "");
    return clean ? `@${clean}` : "@your_channel";
  };

  const renderReport = (handle) => {
    const key = handle.toLowerCase();
    const preset = AUDIT_PRESETS[key] || {
      score: "7.9 / 10",
      er: "26%",
      cadence: "4 поста / нед",
      findings: [
        `Канал ${handle} имеет сильную базу тем, но первые 2 строки постов можно сделать острее.`,
        "Добавление карточек-цитат и 1 интерактива в неделю усиливает удержание и пересылки.",
        "Запустите реальный AI-аудит в боте NODERA — за 15 секунд получите разбор реальных постов и готовый черновик."
      ]
    };

    resultEl.innerHTML = `
      <div class="demo-preview__bar">
        <span><span class="live-dot"></span> ОТЧЁТ СИМУЛЯЦИИ · ${escapeHtml(handle)}</span>
        <strong>ГОТОВО</strong>
      </div>
      <div class="audit-kpis">
        <div class="audit-kpi"><span>Индекс контента</span><strong>${escapeHtml(preset.score)}</strong></div>
        <div class="audit-kpi"><span>Потенциал ER</span><strong>${escapeHtml(preset.er)}</strong></div>
        <div class="audit-kpi"><span>Оптимальный ритм</span><strong>${escapeHtml(preset.cadence)}</strong></div>
      </div>
      <ul class="scene-panel__list">
        ${preset.findings.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}
      </ul>
      <div class="tg-actions-row">
        <span class="demo-disclaimer" style="margin:0">Интерактивный пример на сайте · Реальный разбор вашего канала выполняется в Telegram-боте за 15 сек.</span>
        <a class="btn btn--primary btn--sm" href="${escapeHtml(NODERA_CONFIG.telegramBotUrl)}" target="_blank" rel="noopener noreferrer">
          Проверить ${escapeHtml(handle)} в боте
        </a>
      </div>
    `;
  };

  let scanTimer = 0;
  const runScan = (raw) => {
    const handle = normalizeHandle(raw);
    input.value = handle;
    window.clearTimeout(scanTimer);

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) {
      renderReport(handle);
      return;
    }

    resultEl.innerHTML = `
      <div class="demo-preview__bar">
        <span><span class="live-dot"></span> АНАЛИЗИРУЮ ${escapeHtml(handle)}…</span>
        <strong id="audit-step-label">Чтение последних постов</strong>
      </div>
      <div class="audit-progress"><div class="audit-progress__bar" id="audit-progress-bar"></div></div>
    `;

    const bar = document.getElementById("audit-progress-bar");
    const step = document.getElementById("audit-step-label");
    window.requestAnimationFrame(() => {
      if (bar) bar.style.width = "38%";
    });

    scanTimer = window.setTimeout(() => {
      if (bar) bar.style.width = "76%";
      if (step) step.textContent = "Оценка стиля и точек роста";
      scanTimer = window.setTimeout(() => {
        if (bar) bar.style.width = "100%";
        renderReport(handle);
      }, 360);
    }, 340);
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    runScan(input.value);
  });

  document.querySelectorAll("[data-audit-preset]").forEach((btn) => {
    btn.addEventListener("click", () => runScan(btn.dataset.auditPreset));
  });

  renderReport("@tech_digest");
}

function initArchitectureHub() {
  const nodesEl = document.getElementById("arch-nodes");
  const codeEl = document.getElementById("arch-core-code");
  const titleEl = document.getElementById("arch-core-title");
  const descEl = document.getElementById("arch-core-desc");
  const roleEl = document.getElementById("arch-core-role");
  if (!nodesEl || !codeEl || !titleEl || !descEl || !roleEl) return;

  let activeId = CORE_MODULES[0].id;

  const updateCore = (mod) => {
    codeEl.textContent = `MODULE ${mod.code} · NODERA CORE`;
    titleEl.textContent = mod.name;
    descEl.textContent = mod.summary;
    roleEl.textContent = mod.role;
  };

  nodesEl.innerHTML = CORE_MODULES.map(
    (mod) => `
      <button
        type="button"
        class="arch-node"
        role="tab"
        aria-selected="${mod.id === activeId ? "true" : "false"}"
        data-mod-id="${escapeHtml(mod.id)}"
      >
        <div>
          <span class="arch-node__num">${escapeHtml(mod.code)}</span>
          <span class="arch-node__name">${escapeHtml(mod.name)}</span>
        </div>
        <span class="arch-node__role">${escapeHtml(mod.role)}</span>
      </button>
    `
  ).join("");

  updateCore(CORE_MODULES[0]);

  nodesEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mod-id]");
    if (!btn) return;
    const mod = CORE_MODULES.find((m) => m.id === btn.dataset.modId);
    if (!mod || mod.id === activeId) return;
    activeId = mod.id;
    nodesEl.querySelectorAll("[data-mod-id]").forEach((item) => {
      item.setAttribute("aria-selected", String(item.dataset.modId === activeId));
    });
    updateCore(mod);
  });
}

function renderFeatureScenes() {
  const container = document.getElementById("feature-scenes");
  if (!container) return;

  container.innerHTML = FEATURE_SCENES.map(
    (scene, idx) => `
      <article class="scene-row" data-spotlight data-reveal style="--reveal-delay: ${Math.min(idx * 50, 200)}ms">
        <div class="scene-row__copy">
          <div class="scene-row__meta">
            <span>${escapeHtml(scene.num)}</span>
            <span>/</span>
            <span>${escapeHtml(scene.tag)}</span>
          </div>
          <h3>${escapeHtml(scene.title)}</h3>
          <p>${escapeHtml(scene.text)}</p>
          <div class="scene-row__stat">
            <span>${escapeHtml(scene.metricLabel)}</span>
            <strong>${escapeHtml(scene.metricValue)}</strong>
          </div>
        </div>
        <div class="scene-panel" aria-label="${escapeHtml(scene.previewTitle)}">
          <div class="scene-panel__title">${escapeHtml(scene.previewTitle)}</div>
          <ul class="scene-panel__list">
            ${scene.previewLines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}
          </ul>
        </div>
      </article>
    `
  ).join("");
}

function initAiDemo() {
  const tabsEl = document.getElementById("ai-demo-tabs");
  const boardEl = document.getElementById("ai-demo-board");
  if (!tabsEl || !boardEl) return;

  const entries = Object.entries(AI_DEMO_PROFILES);
  let activeKey = entries[0][0];
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const reactionCounts = {};

  const renderBoard = (key, profile) => {
    if (!reactionCounts[key]) {
      reactionCounts[key] = [
        { icon: "🔥", count: 42, liked: false },
        { icon: "⚡", count: 19, liked: false },
        { icon: "👍", count: 27, liked: false }
      ];
    }
    const reacts = reactionCounts[key];
    const [lead, quote, outro] = profile.postBody;

    boardEl.innerHTML = `
      <div class="demo-spec">
        <div class="demo-kv">
          <div class="demo-kv__label">Пример профиля сообщества</div>
          <div class="demo-kv__val"><strong>${escapeHtml(profile.profileName)}</strong></div>
        </div>
        <div class="demo-kv">
          <div class="demo-kv__label">Целевая аудитория</div>
          <div class="demo-kv__val">${escapeHtml(profile.audience)}</div>
        </div>
        <div class="demo-kv">
          <div class="demo-kv__label">Тон и подача AI</div>
          <div class="demo-kv__val">${escapeHtml(profile.style)}</div>
        </div>
        <div>
          <div class="demo-kv__label">Рекомендуемые модули NODERA</div>
          <div class="arch-core__meta">
            ${profile.tools.map((t) => `<span class="meta-tag">${escapeHtml(t)}</span>`).join("")}
          </div>
        </div>
      </div>
      <div class="demo-preview">
        <div class="demo-preview__bar">
          <span>TELEGRAM HTML · ПРЕВЬЮ ПОСТА</span>
          <strong>${escapeHtml(profile.label)}</strong>
        </div>
        <div class="demo-preview__title">${escapeHtml(profile.postTitle)}</div>
        <div class="demo-preview__text">${escapeHtml(lead)}</div>
        ${quote ? `<blockquote class="tg-quote">${escapeHtml(quote)}</blockquote>` : ""}
        ${outro ? `<div class="demo-preview__text">${escapeHtml(outro)}</div>` : ""}
        <div class="tg-actions-row">
          <div class="tg-reactions">
            ${reacts
              .map(
                (r, idx) => `
                  <button type="button" class="tg-react-btn ${r.liked ? "is-liked" : ""}" data-react-idx="${idx}">
                    <span>${r.icon}</span>
                    <span>${r.count}</span>
                  </button>
                `
              )
              .join("")}
          </div>
          <button type="button" class="tg-copy-btn" data-copy-post>Скопировать пост</button>
        </div>
        <p class="demo-disclaimer">Демонстрационный пример адаптации AI. Реальный профиль строится на ваших данных и аудите канала.</p>
      </div>
    `;
  };

  tabsEl.innerHTML = entries
    .map(
      ([key, prof]) => `
        <button
          type="button"
          class="pill-tab"
          role="tab"
          aria-selected="${key === activeKey ? "true" : "false"}"
          data-demo-key="${escapeHtml(key)}"
        >
          ${escapeHtml(prof.label)}
        </button>
      `
    )
    .join("");

  renderBoard(activeKey, AI_DEMO_PROFILES[activeKey]);

  boardEl.addEventListener("click", (e) => {
    const reactBtn = e.target.closest("[data-react-idx]");
    if (reactBtn) {
      const idx = Number(reactBtn.dataset.reactIdx);
      const item = reactionCounts[activeKey]?.[idx];
      if (!item) return;
      item.liked = !item.liked;
      item.count += item.liked ? 1 : -1;
      renderBoard(activeKey, AI_DEMO_PROFILES[activeKey]);
      return;
    }

    if (e.target.closest("[data-copy-post]")) {
      const prof = AI_DEMO_PROFILES[activeKey];
      const fullText = `${prof.postTitle}\n\n${prof.postBody.join("\n\n")}`;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(fullText).catch(() => {});
      }
      showToast("Пост скопирован в буфер обмена");
    }
  });

  tabsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-demo-key]");
    if (!btn) return;
    const key = btn.dataset.demoKey;
    if (!key || key === activeKey || !AI_DEMO_PROFILES[key]) return;

    activeKey = key;
    tabsEl.querySelectorAll("[data-demo-key]").forEach((tab) => {
      tab.setAttribute("aria-selected", String(tab.dataset.demoKey === activeKey));
    });

    if (reducedMotion) {
      renderBoard(activeKey, AI_DEMO_PROFILES[activeKey]);
      return;
    }

    boardEl.classList.add("is-switching");
    window.setTimeout(() => {
      renderBoard(activeKey, AI_DEMO_PROFILES[activeKey]);
      boardEl.classList.remove("is-switching");
    }, 110);
  });
}

function initInlineEditorDemo() {
  const controlsEl = document.getElementById("patch-controls");
  const stageEl = document.getElementById("patch-stage");
  if (!controlsEl || !stageEl) return;

  const patches = Object.entries(INLINE_EDITOR_DEMO.patches);
  let activeKey = patches[0][0];
  let viewMode = "diff"; // "diff" | "result"
  let appliedVersion = 1;

  const renderPatch = () => {
    const patch = INLINE_EDITOR_DEMO.patches[activeKey];
    const blocks = INLINE_EDITOR_DEMO.baseBlocks;
    const idx = patch.changedIndex;
    const isApplied = appliedVersion > 1;

    const bodyHtml =
      viewMode === "result" || isApplied
        ? `
          <div class="patch-block patch-block--unchanged">
            <span class="patch-block__tag">Блок 1 · Заголовок и дата</span>
            <div>${escapeHtml(blocks[0])}</div>
          </div>
          <div class="patch-block patch-block--added">
            <span class="patch-block__tag">Блок 2 · ${isApplied ? `Принято (v${appliedVersion})` : "Обновлённый абзац"}</span>
            <div>${escapeHtml(patch.nextBlock)}</div>
          </div>
          <div class="patch-block patch-block--unchanged">
            <span class="patch-block__tag">Блок 3 · Ссылка и время защищены</span>
            <div>${escapeHtml(blocks[2])}</div>
          </div>
        `
        : `
          <div class="patch-block patch-block--unchanged">
            <span class="patch-block__tag">Блок 1 · Без изменений</span>
            <div>${escapeHtml(blocks[0])}</div>
          </div>
          <div class="patch-block patch-block--removed">
            <span class="patch-block__tag">Блок 2 · Было</span>
            <div>${escapeHtml(blocks[idx])}</div>
          </div>
          <div class="patch-block patch-block--added">
            <span class="patch-block__tag">Блок 2 · Стало (Patch)</span>
            <div>${escapeHtml(patch.nextBlock)}</div>
          </div>
          <div class="patch-block patch-block--unchanged">
            <span class="patch-block__tag">Блок 3 · Ссылка и время защищены</span>
            <div>${escapeHtml(blocks[2])}</div>
          </div>
        `;

    stageEl.innerHTML = `
      <div class="patch-meta">
        <span>${escapeHtml(patch.mode)} · v${appliedVersion}</span>
        <span>${escapeHtml(patch.scope)}</span>
      </div>
      ${bodyHtml}
      <div class="patch-toolbar">
        <div class="patch-view-switch" role="group" aria-label="Режим просмотра патча">
          <button type="button" class="patch-view-btn ${viewMode === "diff" ? "is-active" : ""}" data-view="diff">Было / Стало</button>
          <button type="button" class="patch-view-btn ${viewMode === "result" ? "is-active" : ""}" data-view="result">Итоговый пост</button>
        </div>
        <div class="patch-version-actions">
          ${
            isApplied
              ? `<button type="button" class="tg-copy-btn" data-patch-undo>↩️ Откатить до v1</button>`
              : `<button type="button" class="btn btn--primary btn--sm" data-patch-apply>Принять патч</button>`
          }
        </div>
      </div>
      <p class="demo-disclaimer" style="margin:0">${escapeHtml(patch.summary)}</p>
    `;
  };

  controlsEl.innerHTML = patches
    .map(
      ([key, patch]) => `
        <button
          type="button"
          class="patch-cmd"
          aria-pressed="${key === activeKey ? "true" : "false"}"
          data-patch-key="${escapeHtml(key)}"
        >
          ${escapeHtml(patch.label)}
          <span>PATCH</span>
        </button>
      `
    )
    .join("");

  renderPatch();

  controlsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-patch-key]");
    if (!btn) return;
    const key = btn.dataset.patchKey;
    if (!key || key === activeKey || !INLINE_EDITOR_DEMO.patches[key]) return;

    activeKey = key;
    appliedVersion = 1;
    viewMode = "diff";
    controlsEl.querySelectorAll("[data-patch-key]").forEach((cmd) => {
      cmd.setAttribute("aria-pressed", String(cmd.dataset.patchKey === activeKey));
    });
    renderPatch();
  });

  stageEl.addEventListener("click", (e) => {
    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      viewMode = viewBtn.dataset.view;
      renderPatch();
      return;
    }
    if (e.target.closest("[data-patch-apply]")) {
      appliedVersion = 2;
      viewMode = "result";
      renderPatch();
      showToast("Патч применён · Черновик обновлён до v2");
      return;
    }
    if (e.target.closest("[data-patch-undo]")) {
      appliedVersion = 1;
      viewMode = "diff";
      renderPatch();
      showToast("Версия v1 восстановлена");
    }
  });
}

function renderSteps() {
  const grid = document.getElementById("steps-grid");
  if (!grid) return;

  grid.innerHTML = HOW_IT_WORKS_STEPS.map(
    (item, idx) => `
      <article class="step-card" data-spotlight data-reveal style="--reveal-delay: ${idx * 70}ms">
        <span class="step-card__num">STEP ${escapeHtml(item.step)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.text)}</p>
      </article>
    `
  ).join("");
}

function initRoiCalculator() {
  const postsInput = document.getElementById("roi-posts");
  const minsInput = document.getElementById("roi-mins");
  const postsVal = document.getElementById("roi-posts-val");
  const minsVal = document.getElementById("roi-mins-val");
  const hoursEl = document.getElementById("roi-hours");
  const quarterEl = document.getElementById("roi-quarter");
  if (!postsInput || !minsInput || !postsVal || !minsVal || !hoursEl || !quarterEl) return;

  const recalc = () => {
    const posts = Number(postsInput.value) || 7;
    const mins = Number(minsInput.value) || 40;
    // Assume ~65% time saved on drafting, formatting & inline patching
    const savedHoursPerMonth = Math.max(2, Math.round((posts * 4.3 * mins * 0.65) / 60));
    const postsInQuarter = Math.round(posts * 12.85);

    postsVal.textContent = `${posts} постов`;
    minsVal.textContent = `${mins} мин`;
    hoursEl.textContent = String(savedHoursPerMonth);
    quarterEl.textContent = String(postsInQuarter);
  };

  postsInput.addEventListener("input", recalc);
  minsInput.addEventListener("input", recalc);
  recalc();
}

function initFaq() {
  const list = document.getElementById("faq-list");
  if (!list) return;

  list.innerHTML = FAQ_ITEMS.map(
    (item, idx) => `
      <div class="faq-item">
        <button
          type="button"
          class="faq-trigger"
          aria-expanded="${idx === 0 ? "true" : "false"}"
          aria-controls="faq-panel-${idx}"
        >
          <span>${escapeHtml(item.q)}</span>
          <span class="faq-icon" aria-hidden="true">+</span>
        </button>
        <div class="faq-panel" id="faq-panel-${idx}" ${idx === 0 ? "" : "hidden"}>
          ${escapeHtml(item.a)}
        </div>
      </div>
    `
  ).join("");

  list.addEventListener("click", (e) => {
    const trigger = e.target.closest(".faq-trigger");
    if (!trigger) return;
    const panelId = trigger.getAttribute("aria-controls");
    const panel = panelId ? document.getElementById(panelId) : null;
    if (!panel) return;
    const isExpanded = trigger.getAttribute("aria-expanded") === "true";
    trigger.setAttribute("aria-expanded", String(!isExpanded));
    panel.hidden = isExpanded;
  });
}

function initScrollReveal() {
  const targets = document.querySelectorAll("[data-reveal]");
  if (!targets.length) return;

  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (reduced || !("IntersectionObserver" in window)) {
    targets.forEach((el) => el.classList.add("is-visible"));
    return;
  }

  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.1, rootMargin: "0px 0px -32px 0px" }
  );

  targets.forEach((el) => io.observe(el));
}

function initChromeStages() {
  const mount = () => {
    const heroCanvas = document.getElementById("hero-chrome-canvas");
    const ctaCanvas = document.getElementById("cta-chrome-canvas");
    const heroCtrl = heroCanvas ? mountLiquidChrome(heroCanvas, { seed: 0.4 }) : null;
    if (ctaCanvas) mountLiquidChrome(ctaCanvas, { seed: 3.1 });

    const modesWrap = document.getElementById("chrome-modes");
    if (modesWrap && heroCtrl) {
      modesWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-chrome-mode]");
        if (!btn) return;
        e.stopPropagation();
        modesWrap.querySelectorAll("[data-chrome-mode]").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        heroCtrl.setMode(btn.dataset.chromeMode);
      });
    }
  };

  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(mount, { timeout: 600 });
  } else {
    window.setTimeout(mount, 120);
  }
}

function initNewYearPromo() {
  const promo = NODERA_CONFIG.pricing?.promo;
  const onlyEls = document.querySelectorAll("[data-ny-only]");
  const currentPriceEl = document.getElementById("pricing-current-price");
  const dailyPriceEl = document.getElementById("roi-daily-price");
  const topCountdownEl = document.getElementById("ny-countdown");
  const cardCountdownEl = document.getElementById("pricing-countdown");

  if (!promo) {
    onlyEls.forEach((el) => {
      el.hidden = true;
    });
    return;
  }

  const startMs = new Date(promo.startsAt).getTime();
  const endMs = new Date(promo.endsAt).getTime();

  const update = () => {
    const nowMs = Date.now();
    const active = nowMs >= startMs && nowMs <= endMs;

    onlyEls.forEach((el) => {
      el.hidden = !active;
    });

    if (currentPriceEl) {
      currentPriceEl.textContent = `${active ? promo.promoPriceRub : NODERA_CONFIG.pricing.priceRub} ₽`;
    }
    if (dailyPriceEl) {
      const daily = Math.round((active ? promo.promoPriceRub : NODERA_CONFIG.pricing.priceRub) / 90);
      dailyPriceEl.textContent = `${daily} ₽`;
    }

    if (!active) return;

    const diff = Math.max(0, endMs - nowMs);
    const days = Math.floor(diff / (24 * 60 * 60 * 1000));
    const hours = Math.floor((diff % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    const mins = Math.floor((diff % (60 * 60 * 1000)) / (60 * 1000));
    const label = `${days} дн. ${String(hours).padStart(2, "0")} ч. ${String(mins).padStart(2, "0")} мин. (${promo.endsLabel})`;

    if (topCountdownEl) topCountdownEl.textContent = `Осталось ${label}`;
    if (cardCountdownEl) cardCountdownEl.textContent = label;
  };

  update();
  window.setInterval(update, 30000);
}

function initWrappedDeck() {
  const deck = document.getElementById("wrapped-deck");
  const body = document.getElementById("wrapped-body");
  if (!deck || !body) return;

  const slides = [
    {
      kicker: "NODERA WRAPPED 2026 · МОМЕНТАЛЬНЫЙ АУДИТ",
      big: "15 секунд",
      desc: "Вместо часов ручного разбора: NODERA читает последние посты канала и выдаёт честный отчёт с точками роста.",
      statTitle: "Что находит аудит",
      statItems: ["Сильные темы и просадки охватов", "Плотность текста и CTA", "Готовый пример сильного поста"]
    },
    {
      kicker: "ТОЧЕЧНЫЙ РЕДАКТОР · PATCH NOT REWRITE",
      big: "+34% ER",
      desc: "Меняйте только заголовок, цитату или концовку — ссылки, факты и ваш живой голос остаются нетронутыми.",
      statTitle: "Режимы редактуры",
      statItems: ["Усилить первый абзац", "Упаковать факты в <blockquote>", "Откат к любой версии в 1 клик"]
    },
    {
      kicker: "АВТОПИЛОТ И КОНТУРЫ",
      big: "0 срывов",
      desc: "Тестовый и основной каналы строго разделены. Черновики готовятся по расписанию и выходят только после вашего «Ок».",
      statTitle: "Защита от ошибок",
      statItems: ["Разделение Test / Production", "Проверка прав бота до отправки", "Память фактов проекта на D1"]
    },
    {
      kicker: "❄️ WINTER EDITION · 7 ДНЕЙ",
      big: "799 ₽",
      desc: "Новогоднее окно −20% (вместо 999 ₽) за 90 дней полного доступа ко всем модулям NODERA OS без скрытых автосписаний.",
      statTitle: "Успейте до 10 декабря",
      statItems: ["3 дня бесплатного пилота на старте", "Экономия 200 ₽ на квартал", "Активация через @kazumaiq"]
    }
  ];

  let idx = 0;
  let timer = null;

  const render = (nextIdx) => {
    idx = (nextIdx + slides.length) % slides.length;
    const s = slides[idx];
    deck.setAttribute("data-slide", String(idx));
    body.innerHTML = `
      <div>
        <p class="wrapped-kicker">${s.kicker}</p>
        <h2 class="wrapped-big">${s.big}</h2>
        <p class="wrapped-desc">${s.desc}</p>
      </div>
      <div class="wrapped-card-art">
        <span class="ds-badge ds-badge--accent">${s.statTitle}</span>
        ${s.statItems.map((it) => `<div style="font-size:14px;color:var(--text-primary);display:flex;gap:8px"><span style="color:var(--aurora-green)">✦</span><span>${it}</span></div>`).join("")}
      </div>
    `;
    deck.querySelectorAll(".wrapped-progress__bar").forEach((bar, i) => {
      bar.classList.toggle("is-done", i < idx);
      bar.classList.toggle("is-active", i === idx);
    });
    deck.querySelectorAll(".wrapped-pill").forEach((pill, i) => {
      pill.classList.toggle("is-active", i === idx);
    });
  };

  const restartTimer = () => {
    window.clearInterval(timer);
    timer = window.setInterval(() => render(idx + 1), 6500);
  };

  deck.querySelectorAll("[data-wslide]").forEach((btn) => {
    btn.addEventListener("click", () => {
      render(Number(btn.dataset.wslide));
      restartTimer();
    });
  });

  render(0);
  restartTimer();
}

if (!window.location.hash && "scrollRestoration" in history) {
  history.scrollRestoration = "manual";
  window.scrollTo(0, 0);
}

function bootstrap() {
  if (!window.location.hash) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  initAuroraEngine();
  initWrappedDeck();
  const winterBtn = document.getElementById("landing-winter-toggle");
  if (winterBtn) {
    winterBtn.setAttribute("data-active", String(getWinterEnabled()));
    winterBtn.addEventListener("click", () => {
      const next = !getWinterEnabled();
      setWinterEnabled(next);
      winterBtn.setAttribute("data-active", String(next));
      showToast(next ? "❄️ Winter Edition включена" : "Winter Edition отключена");
    });
  }
  initNewYearPromo();
  hydrateLinks();
  initScrollProgress();
  initMobileMenu();
  initAuditSimulator();
  initArchitectureHub();
  renderFeatureScenes();
  initAiDemo();
  initInlineEditorDemo();
  renderSteps();
  initRoiCalculator();
  initFaq();
  initScrollReveal();
  initSpotlightAndMotion();
  initChromeStages();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
