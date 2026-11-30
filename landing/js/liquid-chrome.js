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
  vec2 q = vec2(
    fbm(p * 1.35 + vec2(t * 0.18, -t * 0.14) + u_seed),
    fbm(p * 1.45 + vec2(-t * 0.15, t * 0.19) + 4.2 + u_seed)
  );
  vec2 r = vec2(
    fbm(p * 1.9 + 2.3 * q + vec2(1.7, 9.2) + t * 0.11),
    fbm(p * 1.9 + 2.3 * q + vec2(8.3, 2.8) - t * 0.09)
  );
  float d = length(p - u_mouse * 0.18);
  float blob = smoothstep(1.18, 0.18, d + (r.x - 0.5) * 0.68);
  return blob * (0.55 + 0.75 * fbm(p * 2.2 + 2.6 * r));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  uv *= 1.35;
  float t = u_time * 0.85;

  float h = liquidField(uv, t);
  float eps = 0.016;
  float hx = liquidField(uv + vec2(eps, 0.0), t);
  float hy = liquidField(uv + vec2(0.0, eps), t);

  vec3 n = normalize(vec3((h - hx) * 7.5, (h - hy) * 7.5, 1.0));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 light1 = normalize(vec3(0.55 + u_mouse.x * 0.45, 0.75 - u_mouse.y * 0.45, 0.85));
  vec3 light2 = normalize(vec3(-0.75, -0.45, 0.55));

  float diff1 = max(dot(n, light1), 0.0);
  float diff2 = max(dot(n, light2), 0.0);

  vec3 half1 = normalize(light1 + viewDir);
  vec3 half2 = normalize(light2 + viewDir);
  float spec1 = pow(max(dot(n, half1), 0.0), 42.0);
  float spec2 = pow(max(dot(n, half2), 0.0), 18.0);
  float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);

  vec3 obsidian = vec3(0.031, 0.039, 0.035);
  vec3 deepEmerald = vec3(0.0, 0.298, 0.247);
  vec3 midEmerald = vec3(0.0, 0.561, 0.459);
  vec3 brightEmerald = vec3(0.0, 0.839, 0.690);
  vec3 chromeWhite = vec3(0.92, 0.99, 0.97);

  vec3 metal = mix(obsidian, deepEmerald, smoothstep(0.10, 0.45, h));
  metal = mix(metal, midEmerald, diff1 * 0.85);
  metal += brightEmerald * (diff2 * 0.35 + fresnel * 0.65);
  metal += chromeWhite * (spec1 * 1.15 + spec2 * 0.28);

  float alpha = smoothstep(0.08, 0.34, h);
  vec3 col = mix(obsidian, metal, alpha);

  // Subtle vignette fade into page background #080A09
  float edge = smoothstep(1.22, 0.42, length(uv));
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

export function mountLiquidChrome(canvas, { seed = 0 } = {}) {
  if (!canvas) return () => {};
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const lowCores = typeof navigator.hardwareConcurrency === "number" && navigator.hardwareConcurrency <= 2;
  if (reduced || lowCores) {
    canvas.dataset.fallback = "static";
    return () => {};
  }

  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl) {
    canvas.dataset.fallback = "static";
    return () => {};
  }

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    canvas.dataset.fallback = "static";
    return () => {};
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    canvas.dataset.fallback = "static";
    return () => {};
  }

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(prog, "a_pos");
  const uTime = gl.getUniformLocation(prog, "u_time");
  const uRes = gl.getUniformLocation(prog, "u_res");
  const uMouse = gl.getUniformLocation(prog, "u_mouse");
  const uSeed = gl.getUniformLocation(prog, "u_seed");

  let targetX = 0;
  let targetY = 0;
  let curX = 0;
  let curY = 0;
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
    targetX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    targetY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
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

  canvas.classList.add("is-webgl-ready");

  function render(now) {
    if (!visible) {
      rafId = 0;
      return;
    }
    curX += (targetX - curX) * 0.06;
    curY += (targetY - curY) * 0.06;

    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.uniform1f(uTime, (now - start) * 0.001);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform2f(uMouse, curX, curY);
    gl.uniform1f(uSeed, seed);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    rafId = requestAnimationFrame(render);
  }

  rafId = requestAnimationFrame(render);

  return () => {
    cancelAnimationFrame(rafId);
    io.disconnect();
    window.removeEventListener("resize", resize);
    window.removeEventListener("pointermove", onPointerMove);
  };
}
