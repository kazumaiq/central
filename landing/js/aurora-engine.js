/**
 * NODERA Aurora Visual Engine + Winter Edition
 *
 * - Lightweight 2D Canvas aurora orb + subtle snow particles (max 26 flakes)
 * - Respects `prefers-reduced-motion` and manual `nodera_motion=reduced`
 * - Pauses automatically when tab is hidden or element is offscreen
 * - Zero heavy 3D / WebGL dependencies; runs smoothly on budget smartphones
 */

const WINTER_STORAGE_KEY = "nodera_winter_edition";
const MOTION_STORAGE_KEY = "nodera_motion_mode";

export function isReducedMotion() {
  if (typeof window === "undefined") return true;
  if (document.documentElement.getAttribute("data-motion") === "reduced") return true;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;
}

export function getWinterEnabled() {
  try {
    const saved = localStorage.getItem(WINTER_STORAGE_KEY);
    return saved === null ? true : saved === "on";
  } catch {
    return true;
  }
}

export function setWinterEnabled(enabled) {
  const val = enabled ? "on" : "off";
  document.documentElement.setAttribute("data-winter", val);
  try {
    localStorage.setItem(WINTER_STORAGE_KEY, val);
  } catch {
    // ignore storage restrictions
  }
  window.dispatchEvent(new CustomEvent("nodera:winter_change", { detail: { enabled } }));
  return enabled;
}

export function getMotionReducedPref() {
  try {
    return localStorage.getItem(MOTION_STORAGE_KEY) === "reduced";
  } catch {
    return false;
  }
}

export function setMotionReducedPref(reduced) {
  const val = reduced ? "reduced" : "full";
  document.documentElement.setAttribute("data-motion", val);
  try {
    localStorage.setItem(MOTION_STORAGE_KEY, val);
  } catch {
    // ignore
  }
  return reduced;
}

/**
 * Mounts subtle Winter Edition snow particles on `#winter-canvas`.
 */
export function initAuroraEngine() {
  if (getMotionReducedPref()) {
    document.documentElement.setAttribute("data-motion", "reduced");
  }
  setWinterEnabled(getWinterEnabled());

  const canvas = document.getElementById("winter-canvas");
  if (!canvas || isReducedMotion()) return;

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;

  const flakes = Array.from({ length: 34 }, (_, i) => ({
    x: Math.random(),
    y: Math.random(),
    r: i % 5 === 0 ? 3.2 + (i % 3) * 1.4 : 1.1 + (i % 3) * 0.7,
    bokeh: i % 5 === 0,
    speedY: i % 5 === 0 ? 0.00018 : 0.00026 + (i % 4) * 0.00012,
    drift: (Math.random() - 0.5) * 0.0002,
    alpha: i % 5 === 0 ? 0.22 : 0.24 + (i % 4) * 0.09,
    tint:
      i % 6 === 0
        ? "250, 204, 21" // Warm champagne gold
        : i % 3 === 0
          ? "56, 189, 248" // Ice cyan
          : i % 4 === 0
            ? "0, 229, 163" // Aurora emerald
            : "245, 245, 240" // Snow white
  }));

  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize, { passive: true });

  let lastFrame = 0;
  const draw = (ts) => {
    if (document.hidden || !getWinterEnabled() || isReducedMotion()) {
      rafId = null;
      ctx.clearRect(0, 0, width, height);
      return;
    }
    if (ts - lastFrame >= 32) {
      lastFrame = ts;
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        f.y += f.speedY;
        f.x += f.drift + Math.sin(ts * 0.0007 + f.y * 9) * 0.0001;
        if (f.y > 1.03) {
          f.y = -0.03;
          f.x = Math.random();
        }
        if (f.x > 1.03) f.x = -0.03;
        if (f.x < -0.03) f.x = 1.03;

        const px = f.x * width;
        const py = f.y * height;

        if (f.bokeh) {
          const g = ctx.createRadialGradient(px, py, 0, px, py, f.r * 3.2);
          g.addColorStop(0, `rgba(${f.tint}, ${f.alpha})`);
          g.addColorStop(1, `rgba(${f.tint}, 0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, f.r * 3.2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, f.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${f.tint}, ${f.alpha})`;
          ctx.fill();
        }
      }
    }
    rafId = requestAnimationFrame(draw);
  };

  const ensureRunning = () => {
    if (!rafId && getWinterEnabled() && !isReducedMotion() && !document.hidden) {
      rafId = requestAnimationFrame(draw);
    }
  };

  ensureRunning();
  document.addEventListener("visibilitychange", ensureRunning);
  window.addEventListener("nodera:winter_change", ensureRunning);
}

/**
 * Interactive Aurora Energy Orb (used on Workspace Overview & Hero).
 */
export function mountAuroraOrb(canvasEl, stageEl) {
  if (!canvasEl || !stageEl) return;
  const ctx = canvasEl.getContext("2d", { alpha: true });
  if (!ctx) return;

  let w = 0;
  let h = 0;
  let pointerX = 0.5;
  let pointerY = 0.5;
  let pulse = 0;
  let visible = true;
  let raf = null;

  const resize = () => {
    const rect = stageEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = Math.max(240, Math.floor(rect.width));
    h = Math.max(220, Math.floor(rect.height));
    canvasEl.width = Math.floor(w * dpr);
    canvasEl.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize, { passive: true });

  stageEl.addEventListener("pointermove", (e) => {
    const rect = stageEl.getBoundingClientRect();
    pointerX = (e.clientX - rect.left) / Math.max(1, rect.width);
    pointerY = (e.clientY - rect.top) / Math.max(1, rect.height);
  });

  stageEl.addEventListener("click", () => {
    pulse = 1;
  });

  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      visible = Boolean(entries[0]?.isIntersecting);
      if (visible && !raf && !isReducedMotion()) {
        raf = requestAnimationFrame(render);
      }
    });
    io.observe(stageEl);
  }

  const render = (ts) => {
    if (!visible || document.hidden) {
      raf = null;
      return;
    }
    const t = ts * 0.001;
    pulse *= 0.93;

    ctx.clearRect(0, 0, w, h);

    const cx = w * (0.5 + (pointerX - 0.5) * 0.18);
    const cy = h * (0.48 + (pointerY - 0.5) * 0.18);
    const baseR = Math.min(w, h) * (0.32 + pulse * 0.07);

    // 3 soft overlapping aurora energy lobes
    const lobes = [
      { dx: Math.cos(t * 0.7) * 26, dy: Math.sin(t * 0.9) * 18, r: baseR * 1.15, color: "0, 229, 163", a: 0.34 },
      { dx: Math.sin(t * 0.6) * 32, dy: Math.cos(t * 0.8) * 22, r: baseR * 0.95, color: "139, 92, 246", a: 0.28 },
      { dx: Math.cos(t * 1.1) * 18, dy: Math.sin(t * 0.5) * 24, r: baseR * 0.82, color: "56, 189, 248", a: 0.26 }
    ];

    for (const l of lobes) {
      const grad = ctx.createRadialGradient(cx + l.dx, cy + l.dy, 4, cx + l.dx, cy + l.dy, l.r);
      grad.addColorStop(0, `rgba(${l.color}, ${l.a + pulse * 0.18})`);
      grad.addColorStop(0.55, `rgba(${l.color}, ${l.a * 0.35})`);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx + l.dx, cy + l.dy, l.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp harmonic ring
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * (0.72 + Math.sin(t * 1.4) * 0.03 + pulse * 0.12), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(245, 245, 240, ${0.14 + pulse * 0.25})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (!isReducedMotion()) {
      raf = requestAnimationFrame(render);
    }
  };

  render(0);
}
