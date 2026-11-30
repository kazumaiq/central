import { NODERA_CONFIG } from "./config.js";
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
      <article class="scene-row" data-reveal style="--reveal-delay: ${Math.min(idx * 50, 200)}ms">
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

  const renderBoard = (profile) => {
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
          <span>ДЕМО-ЧЕРНОВИК · TELEGRAM HTML</span>
          <strong>${escapeHtml(profile.label)}</strong>
        </div>
        <div class="demo-preview__title">${escapeHtml(profile.postTitle)}</div>
        <div class="demo-preview__text">${escapeHtml(profile.postBody.join("\n\n"))}</div>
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

  renderBoard(AI_DEMO_PROFILES[activeKey]);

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
      renderBoard(AI_DEMO_PROFILES[activeKey]);
      return;
    }

    boardEl.classList.add("is-switching");
    window.setTimeout(() => {
      renderBoard(AI_DEMO_PROFILES[activeKey]);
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

  const renderPatch = (patch) => {
    const blocks = INLINE_EDITOR_DEMO.baseBlocks;
    const idx = patch.changedIndex;

    stageEl.innerHTML = `
      <div class="patch-meta">
        <span>${escapeHtml(patch.mode)}</span>
        <span>${escapeHtml(patch.scope)}</span>
      </div>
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
      <p class="demo-disclaimer">${escapeHtml(patch.summary)}</p>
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

  renderPatch(INLINE_EDITOR_DEMO.patches[activeKey]);

  controlsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-patch-key]");
    if (!btn) return;
    const key = btn.dataset.patchKey;
    if (!key || key === activeKey || !INLINE_EDITOR_DEMO.patches[key]) return;

    activeKey = key;
    controlsEl.querySelectorAll("[data-patch-key]").forEach((cmd) => {
      cmd.setAttribute("aria-pressed", String(cmd.dataset.patchKey === activeKey));
    });
    renderPatch(INLINE_EDITOR_DEMO.patches[activeKey]);
  });
}

function renderSteps() {
  const grid = document.getElementById("steps-grid");
  if (!grid) return;

  grid.innerHTML = HOW_IT_WORKS_STEPS.map(
    (item, idx) => `
      <article class="step-card" data-reveal style="--reveal-delay: ${idx * 70}ms">
        <span class="step-card__num">STEP ${escapeHtml(item.step)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.text)}</p>
      </article>
    `
  ).join("");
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
    { threshold: 0.12, rootMargin: "0px 0px -36px 0px" }
  );

  targets.forEach((el) => io.observe(el));
}

function initChromeStages() {
  const mount = () => {
    const heroCanvas = document.getElementById("hero-chrome-canvas");
    const ctaCanvas = document.getElementById("cta-chrome-canvas");
    if (heroCanvas) mountLiquidChrome(heroCanvas, { seed: 0.4 });
    if (ctaCanvas) mountLiquidChrome(ctaCanvas, { seed: 3.1 });
  };

  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(mount, { timeout: 600 });
  } else {
    window.setTimeout(mount, 120);
  }
}

function bootstrap() {
  hydrateLinks();
  initMobileMenu();
  initArchitectureHub();
  renderFeatureScenes();
  initAiDemo();
  initInlineEditorDemo();
  renderSteps();
  initFaq();
  initScrollReveal();
  initChromeStages();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
