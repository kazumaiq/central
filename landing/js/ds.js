/**
 * NODERA Design System Helpers (Toast, Modal, Animated SVG Charts, Number Tweening)
 */

let toastTimer = null;

export function showToast(message) {
  const el = document.getElementById("toast") || document.getElementById("ds-toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove("is-visible");
  }, 2400);
}

export function openModal({ title, bodyHtml, onMount }) {
  const backdrop = document.getElementById("ds-modal-backdrop");
  const modal = document.getElementById("ds-modal");
  if (!backdrop || !modal) return;

  modal.innerHTML = `
    <div class="ds-modal__head">
      <h3 class="ds-modal__title">${title}</h3>
      <button type="button" class="ds-icon-btn" id="ds-modal-close" aria-label="Закрыть">✕</button>
    </div>
    <div class="ds-modal__body">${bodyHtml}</div>
  `;
  backdrop.classList.add("is-open");
  backdrop.setAttribute("aria-hidden", "false");

  const close = () => {
    backdrop.classList.remove("is-open");
    backdrop.setAttribute("aria-hidden", "true");
  };

  modal.querySelector("#ds-modal-close")?.addEventListener("click", close);
  backdrop.onclick = (e) => {
    if (e.target === backdrop) close();
  };
  const onEsc = (e) => {
    if (e.key === "Escape") {
      close();
      window.removeEventListener("keydown", onEsc);
    }
  };
  window.addEventListener("keydown", onEsc);

  if (typeof onMount === "function") {
    onMount({ modal, close });
  }
}

export function animateNumber(el, target, { suffix = "", duration = 420 } = {}) {
  if (!el) return;
  const endVal = Number(target) || 0;
  const startVal = Number(String(el.dataset.num ?? "0").replace(/\D/g, "")) || 0;
  el.dataset.num = String(endVal);
  if (startVal === endVal) {
    el.textContent = `${endVal.toLocaleString("ru-RU")}${suffix}`;
    return;
  }
  const t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    const cur = Math.round(startVal + (endVal - startVal) * eased);
    el.textContent = `${cur.toLocaleString("ru-RU")}${suffix}`;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Renders a crisp, animated SVG area chart with interactive point hover.
 */
export function renderAreaChart(values = [], labels = [], { stroke = "var(--accent)", height = 190 } = {}) {
  if (!values.length) return "";
  const w = 640;
  const h = height;
  const padX = 16;
  const padY = 20;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(1, max - min);

  const pts = values.map((v, i) => {
    const x = padX + (i / Math.max(1, values.length - 1)) * (w - padX * 2);
    const y = h - padY - ((v - min) / span) * (h - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), v, label: labels[i] || "" };
  });

  const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  const areaD = `${lineD} L ${pts[pts.length - 1].x} ${h - padY} L ${pts[0].x} ${h - padY} Z`;
  const gradId = `cg_${Math.random().toString(36).slice(2, 7)}`;

  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;overflow:visible" role="img" aria-label="График динамики">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.32" />
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0" />
        </linearGradient>
      </defs>
      <path d="${areaD}" fill="url(#${gradId})" />
      <path d="${lineD}" fill="none" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class="ds-chart-line" />
      ${pts
        .map(
          (p) => `
          <g class="chart-dot">
            <circle cx="${p.x}" cy="${p.y}" r="4.2" fill="#08090b" stroke="${stroke}" stroke-width="2" />
            <title>${p.label}: ${p.v.toLocaleString("ru-RU")}</title>
          </g>`
        )
        .join("")}
    </svg>
  `;
}
