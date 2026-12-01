/**
 * NODERA Liquid Emerald Chrome — Lightweight WebGL GLSL Shader Engine.
 *
 * Features:
 * - Sculptural raymarched / warped liquid emerald chrome with sharp specular highlights
 * - Smooth cursor reactivity & slow organic flow
 * - IntersectionObserver auto-pause when offscreen (0 GPU waste)
 * - Automatic lite mode / static high-res artwork fallback on reduced-motion or low-end devices
 */

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform vec2 u_res;
uniform vec2 u_mouse;
uniform float u_seed;
uniform float u_pulse;
uniform float u_mode;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.04;
    a *= 0.5;
  }
  return v;
}

float liquidField(vec2 p, float t) {
  float speed = u_mode > 0.5 && u_mode < 1.5 ? 1.45 : 1.0;
  float mt = t * speed;
  vec2 q = vec2(
    fbm(p * 1.35 + vec2(mt * 0.19, -mt * 0.14) + u_seed),
    fbm(p * 1.45 + vec2(-mt * 0.15, mt * 0.21) + 4.2 + u_seed)
  );
  vec2 r = vec2(
    fbm(p * 1.95 + 2.35 * q + vec2(1.7, 9.2) + mt * 0.12),
    fbm(p * 1.95 + 2.35 * q + vec2(8.3, 2.8) - mt * 0.10)
  );
  float d = length(p - u_mouse * 0.22);
  float ripple = sin(d * 18.0 - u_time * 7.5) * u_pulse * 0.11 * exp(-d * 1.8);
  float blob = smoothstep(1.22, 0.16, d + (r.x - 0.5) * 0.68 - ripple);
  return blob * (0.55 + 0.78 * fbm(p * 2.25 + 2.65 * r) + ripple * 1.4);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  uv *= 1.32;
  float t = u_time * 0.88;

  float h = liquidField(uv, t);
  float eps = 0.015;
  float hx = liquidField(uv + vec2(eps, 0.0), t);
  float hy = liquidField(uv + vec2(0.0, eps), t);

  vec3 n = normalize(vec3((h - hx) * 8.2, (h - hy) * 8.2, 1.0));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 light1 = normalize(vec3(0.55 + u_mouse.x * 0.5, 0.75 - u_mouse.y * 0.5, 0.85));
  vec3 light2 = normalize(vec3(-0.78, -0.42, 0.58));

  float diff1 = max(dot(n, light1), 0.0);
  float diff2 = max(dot(n, light2), 0.0);

  vec3 half1 = normalize(light1 + viewDir);
  vec3 half2 = normalize(light2 + viewDir);
  float shininess = u_mode > 1.5 ? 64.0 : 44.0;
  float spec1 = pow(max(dot(n, half1), 0.0), shininess);
  float spec2 = pow(max(dot(n, half2), 0.0), 18.0);
  float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 2.8);

  vec3 obsidian = vec3(0.031, 0.039, 0.035);
  vec3 deepEmerald = vec3(0.0, 0.298, 0.247);
  vec3 midEmerald = u_mode > 1.5 ? vec3(0.18, 0.72, 0.62) : vec3(0.0, 0.561, 0.459);
  vec3 brightEmerald = u_mode > 0.5 && u_mode < 1.5 ? vec3(0.12, 0.96, 0.78) : vec3(0.0, 0.839, 0.690);
  vec3 chromeWhite = vec3(0.94, 1.0, 0.98);

  vec3 metal = mix(obsidian, deepEmerald, smoothstep(0.09, 0.44, h));
  metal = mix(metal, midEmerald, diff1 * 0.88);
  metal += brightEmerald * (diff2 * 0.38 + fresnel * (0.68 + u_pulse * 0.35));
  metal += chromeWhite * (spec1 * (u_mode > 1.5 ? 1.45 : 1.18) + spec2 * 0.32);

  float alpha = smoothstep(0.07, 0.33, h);
  vec3 col = mix(obsidian, metal, alpha);

  float edge = smoothstep(1.24, 0.40, length(uv));
  col = mix(obsidian, col, edge);

  gl_FragColor = vec4(col, 1.0);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

const MODE_MAP = { flow: 0, pulse: 1, chrome: 2 };

export function mountLiquidChrome(canvas, { seed = 0 } = {}) {
  const noop = { destroy: () => {}, setMode: () => {}, triggerPulse: () => {} };
  if (!canvas) return noop;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const lowCores = typeof navigator.hardwareConcurrency === "number" && navigator.hardwareConcurrency <= 2;
  if (reduced || lowCores) {
    canvas.dataset.fallback = "static";
    return noop;
  }

  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl) {
    canvas.dataset.fallback = "static";
    return noop;
  }

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    canvas.dataset.fallback = "static";
    return noop;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    canvas.dataset.fallback = "static";
    return noop;
  }

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(prog, "a_pos");
  const uTime = gl.getUniformLocation(prog, "u_time");
  const uRes = gl.getUniformLocation(prog, "u_res");
  const uMouse = gl.getUniformLocation(prog, "u_mouse");
  const uSeed = gl.getUniformLocation(prog, "u_seed");
  const uPulse = gl.getUniformLocation(prog, "u_pulse");
  const uMode = gl.getUniformLocation(prog, "u_mode");

  let targetX = 0;
  let targetY = 0;
  let curX = 0;
  let curY = 0;
  let pulse = 0;
  let modeVal = 0;
  let visible = true;
  let rafId = 0;
  const start = performance.now();
  const isMobile = window.innerWidth < 768;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1 : 1.5);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  };

  const onPointerMove = (e) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    targetX = Math.max(-1.4, Math.min(1.4, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
    targetY = Math.max(-1.4, Math.min(1.4, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
  };

  const triggerPulse = () => {
    pulse = 1.0;
  };

  const setMode = (name) => {
    modeVal = MODE_MAP[name] ?? 0;
    pulse = Math.max(pulse, 0.75);
  };

  const io = new IntersectionObserver(
    (entries) => {
      visible = entries[0]?.isIntersecting ?? true;
      if (visible && !rafId) rafId = requestAnimationFrame(render);
    },
    { threshold: 0.02 }
  );
  io.observe(canvas);

  resize();
  window.addEventListener("resize", resize, { passive: true });
  if (!isMobile) window.addEventListener("pointermove", onPointerMove, { passive: true });
  canvas.addEventListener("pointerdown", triggerPulse, { passive: true });

  canvas.classList.add("is-webgl-ready");

  function render(now) {
    if (!visible) {
      rafId = 0;
      return;
    }
    curX += (targetX - curX) * 0.06;
    curY += (targetY - curY) * 0.06;
    pulse *= 0.94;
    if (pulse < 0.002) pulse = 0;

    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.uniform1f(uTime, (now - start) * 0.001);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform2f(uMouse, curX, curY);
    gl.uniform1f(uSeed, seed);
    gl.uniform1f(uPulse, pulse);
    gl.uniform1f(uMode, modeVal);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    rafId = requestAnimationFrame(render);
  }

  rafId = requestAnimationFrame(render);

  return {
    setMode,
    triggerPulse,
    destroy: () => {
      cancelAnimationFrame(rafId);
      io.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", triggerPulse);
    }
  };
}
