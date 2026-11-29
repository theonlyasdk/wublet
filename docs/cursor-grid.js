(() => {
  const canvas = document.getElementById("cursor-grid");
  const gl = canvas?.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!canvas || !gl) return;

  const S = {
    cellSize: 32,
    color: [0.604, 0.894, 0.800],     // #9ae4cc
    gridColor: [1.0, 1.0, 1.0],
    radius: 95,
    holdTime: 0.35,
    fadeDuration: 0.75,
    lineWidth: 1,
    maxOpacity: 0.24,
    fillOpacity: 0.032,
    gridOpacity: 0.028,
    spotlight: 0.18,
    pulseSpeed: 650,
    edgeFade: 0.18,
  };

  const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uResolution;
uniform vec2 uOffset;
uniform float uCellSize;
uniform sampler2D uState;
uniform ivec2 uCells;
uniform vec3 uColor;
uniform vec3 uGridColor;
uniform float uLineWidth;
uniform float uMaxOpacity;
uniform float uFillOpacity;
uniform float uGridOpacity;
uniform vec2 uMouse;
uniform float uRadius;
uniform float uSpotlight;
uniform float uPresence;
uniform float uEdgeFade;
uniform float uReveal;

out vec4 outColor;

float level(vec2 cell) {
  if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= float(uCells.x) || cell.y >= float(uCells.y)) return 0.0;
  float v = texelFetch(uState, ivec2(cell), 0).r;
  return v * v * (3.0 - 2.0 * v);
}

float line(float d, float width) {
  float w = max(width, 1.0);
  return clamp(w * 0.5 + 0.5 - d, 0.0, 1.0) * (width / w);
}

void main() {
  vec2 pos = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
  vec2 g = (pos - uOffset) / uCellSize;
  vec2 cell = floor(g);
  vec2 f = g - cell;
  vec2 edge = min(f, 1.0 - f) * uCellSize;

  float vx = line(edge.x, uLineWidth);
  float vy = line(edge.y, uLineWidth);
  float mark = max(vx, vy);

  vec2 toMouse = pos - uMouse;
  float spot = exp(-dot(toMouse, toMouse) / max(uRadius * uRadius, 1.0) * 1.6) * uSpotlight * uPresence;

  vec2 center = uResolution * 0.5;
  float reach = length(center);
  float shown = uReveal >= 1.0 ? 1.0 : smoothstep(uReveal * (reach + uCellSize * 2.0), uReveal * (reach + uCellSize * 2.0) - uCellSize * 2.0, length(pos - center));

  vec2 norm = pos / uResolution;
  vec2 a = clamp(norm / uEdgeFade, 0.0, 1.0);
  vec2 b = clamp((1.0 - norm) / uEdgeFade, 0.0, 1.0);
  vec2 sa = a * a * a * (a * (a * 6.0 - 15.0) + 10.0);
  vec2 sb = b * b * b * (b * (b * 6.0 - 15.0) + 10.0);
  float fade = sa.x * sa.y * sb.x * sb.y;

  float own = level(cell);
  float gridAlpha = mark * min(uGridOpacity + spot * 0.45, 1.0) * fade * shown;

  vec2 side = step(0.5, f) * 2.0 - 1.0;
  float nx = level(cell + vec2(side.x, 0.0));
  float ny = level(cell + vec2(0.0, side.y));
  float nc = level(cell + side);
  float ex = max(own, nx);
  float ey = max(own, ny);
  float joint = max(max(ex, ey), nc);
  float lit = max(vx * (edge.y < uLineWidth ? joint : ex), vy * (edge.x < uLineWidth ? joint : ey));

  float litAlpha = lit * uMaxOpacity * fade;
  float fillAlpha = own * uFillOpacity * fade;
  float cellAlpha = clamp(max(litAlpha, fillAlpha), 0.0, 1.0);
  float alpha = cellAlpha + gridAlpha * (1.0 - cellAlpha);
  vec3 premul = uColor * cellAlpha + uGridColor * gridAlpha * (1.0 - cellAlpha);
  outColor = vec4(premul, alpha);
}`;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return sh;
    gl.deleteShader(sh);
    return null;
  };

  const vs = compile(gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vs || !fs || !program) return;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

  const u = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (info) u[info.name] = gl.getUniformLocation(program, info.name);
  }

  const vao = gl.createVertexArray();
  const stateTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, stateTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const view = { width: 1, height: 1, ratio: 1 };
  const grid = { cols: 0, rows: 0, offX: 0, offY: 0 };
  const pointer = { x: 0, y: 0, inside: false };
  const mouse = { x: 0, y: 0 };
  const pulses = [];
  let levels = new Float32Array(0);
  let waves = new Float32Array(0);
  let targets = new Float32Array(0);
  let touched = new Float32Array(0);
  let pixels = new Uint8Array(0);
  let presence = 0;
  let clock = 0;
  let introClock = reduce ? 1 : 0;
  let raf = 0;
  let last = 0;
  let dirty = true;

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  function rebuild() {
    view.width = Math.max(1, window.innerWidth);
    view.height = Math.max(1, window.innerHeight);
    view.ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(view.width * view.ratio));
    canvas.height = Math.max(1, Math.round(view.height * view.ratio));
    const cols = Math.ceil(view.width / S.cellSize) + 1;
    const rows = Math.ceil(view.height / S.cellSize) + 1;
    const resized = cols !== grid.cols || rows !== grid.rows;
    grid.cols = cols;
    grid.rows = rows;
    grid.offX = (view.width - cols * S.cellSize) / 2;
    grid.offY = (view.height - rows * S.cellSize) / 2;
    if (resized) {
      levels = new Float32Array(cols * rows);
      waves = new Float32Array(cols * rows);
      targets = new Float32Array(cols * rows);
      touched = new Float32Array(cols * rows).fill(-1e9);
      pixels = new Uint8Array(cols * rows);
      gl.bindTexture(gl.TEXTURE_2D, stateTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, cols, rows, 0, gl.RED, gl.UNSIGNED_BYTE, pixels);
    }
    dirty = true;
  }

  function light(index, value) {
    if (value > targets[index]) targets[index] = value;
    touched[index] = clock;
  }

  function energize(x, y) {
    const r = S.radius;
    const size = S.cellSize;
    const minCol = Math.max(0, Math.floor((x - r - grid.offX) / size));
    const maxCol = Math.min(grid.cols - 1, Math.floor((x + r - grid.offX) / size));
    const minRow = Math.max(0, Math.floor((y - r - grid.offY) / size));
    const maxRow = Math.min(grid.rows - 1, Math.floor((y + r - grid.offY) / size));
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const cx = grid.offX + col * size + size / 2;
        const cy = grid.offY + row * size + size / 2;
        const dist = Math.hypot(cx - x, cy - y);
        if (dist > r) continue;
        const t = 1 - dist / r;
        const val = t * t * (3 - 2 * t);
        if (val > 0) light(row * grid.cols + col, val);
      }
    }
  }

  function sweepPulses() {
    const size = S.cellSize;
    const ahead = size * 0.6;
    const behind = size * 1.4;
    const far = Math.hypot(view.width, view.height);
    waves.fill(0);
    for (let k = pulses.length - 1; k >= 0; k--) {
      const p = pulses[k];
      const ringR = (clock - p.t0) * S.pulseSpeed;
      if (ringR - behind * 2 > far) { pulses.splice(k, 1); continue; }
      if (ringR < 0) continue;
      const env = p.strength * Math.pow(Math.max(0, 1 - ringR / (far + behind)), 0.6);
      const outer = ringR + ahead * 2;
      const minCol = Math.max(0, Math.floor((p.x - outer - grid.offX) / size));
      const maxCol = Math.min(grid.cols - 1, Math.floor((p.x + outer - grid.offX) / size));
      const minRow = Math.max(0, Math.floor((p.y - outer - grid.offY) / size));
      const maxRow = Math.min(grid.rows - 1, Math.floor((p.y + outer - grid.offY) / size));
      for (let row = minRow; row <= maxRow; row++) {
        for (let col = minCol; col <= maxCol; col++) {
          const cx = grid.offX + col * size + size / 2;
          const cy = grid.offY + row * size + size / 2;
          const off = Math.hypot(cx - p.x, cy - p.y) - ringR;
          if (off > ahead * 2 || off < -behind * 2) continue;
          const t = off > 0 ? off / ahead : off / behind;
          const v = env * Math.exp(-t * t);
          const idx = row * grid.cols + col;
          if (v > waves[idx]) waves[idx] = v;
        }
      }
    }
    dirty = true;
  }

  function draw() {
    const ratio = view.ratio;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, stateTexture);
    if (dirty) {
      for (let i = 0; i < levels.length; i++) {
        pixels[i] = Math.round(clamp(Math.max(levels[i], waves[i]), 0, 1) * 255);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, grid.cols, grid.rows, gl.RED, gl.UNSIGNED_BYTE, pixels);
      dirty = false;
    }
    const lineDevice = S.lineWidth * ratio;
    const snap = Math.round(lineDevice) % 2 === 1 ? 0.5 : 0;
    gl.uniform1i(u.uState, 0);
    gl.uniform2f(u.uResolution, canvas.width, canvas.height);
    gl.uniform2f(u.uOffset, Math.round(grid.offX * ratio) + snap, Math.round(grid.offY * ratio) + snap);
    gl.uniform1f(u.uCellSize, S.cellSize * ratio);
    gl.uniform2i(u.uCells, grid.cols, grid.rows);
    gl.uniform3fv(u.uColor, S.color);
    gl.uniform3fv(u.uGridColor, S.gridColor);
    gl.uniform1f(u.uLineWidth, lineDevice);
    gl.uniform1f(u.uMaxOpacity, S.maxOpacity);
    gl.uniform1f(u.uFillOpacity, S.fillOpacity);
    gl.uniform1f(u.uGridOpacity, S.gridOpacity);
    gl.uniform2f(u.uMouse, mouse.x * ratio, mouse.y * ratio);
    gl.uniform1f(u.uRadius, S.radius * ratio);
    gl.uniform1f(u.uSpotlight, S.spotlight);
    gl.uniform1f(u.uPresence, presence);
    gl.uniform1f(u.uEdgeFade, S.edgeFade);
    gl.uniform1f(u.uReveal, introClock >= 1 ? 1 : 1 - Math.pow(1 - introClock, 2.2));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  function frame(now) {
    raf = 0;
    if (document.hidden) return;
    const dt = last ? clamp((now - last) / 1000, 0, 1 / 20) : 1 / 60;
    last = now;
    clock += dt;
    if (introClock < 1) introClock = Math.min(1, introClock + dt / 1.4);

    const follow = 1 - Math.exp(-dt / 0.07);
    mouse.x += (pointer.x - mouse.x) * follow;
    mouse.y += (pointer.y - mouse.y) * follow;
    const presenceGoal = pointer.inside ? 1 : 0;
    presence += (presenceGoal - presence) * (1 - Math.exp(-dt / 0.25));

    if (pulses.length) sweepPulses();
    else if (waves.length && waves.some((v) => v > 0)) { waves.fill(0); dirty = true; }

    const fadeStep = dt / S.fadeDuration;
    const attack = 1 - Math.exp(-dt / 0.045);
    let active = pulses.length > 0 || introClock < 1 || Math.abs(presence - presenceGoal) > 0.002;
    for (let i = 0; i < levels.length; i++) {
      let target = targets[i];
      if (target <= 0 && levels[i] <= 0) continue;
      if (clock - touched[i] > S.holdTime) target = Math.max(0, target - fadeStep);
      targets[i] = target;
      const before = levels[i];
      const next = target > before ? before + (target - before) * attack : target;
      levels[i] = next < 0.002 ? 0 : next;
      if (levels[i] !== before) dirty = true;
      if (levels[i] > 0 || targets[i] > 0) active = true;
    }
    if (Math.abs(mouse.x - pointer.x) + Math.abs(mouse.y - pointer.y) > 0.05 && presence > 0.002) active = true;

    draw();
    if (active) raf = requestAnimationFrame(frame);
  }

  function wake() {
    if (!raf && !document.hidden) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  window.addEventListener("pointermove", (e) => {
    const was = pointer.inside;
    pointer.inside = true;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    if (!was) { mouse.x = e.clientX; mouse.y = e.clientY; }
    energize(e.clientX, e.clientY);
    wake();
  }, { passive: true });

  window.addEventListener("pointerdown", (e) => {
    if (reduce) return;
    pulses.push({ x: e.clientX, y: e.clientY, t0: clock, strength: 1 });
    wake();
  }, { passive: true });

  const playground = document.getElementById("playground");
  const topbar = document.querySelector(".topbar");
  function updateScrollFade() {
    if (topbar) topbar.classList.toggle("scrolled", window.scrollY > 8);
    if (!playground) {
      canvas.style.opacity = "1";
      return;
    }
    const top = playground.getBoundingClientRect().top;
    const start = window.innerHeight * 0.78;
    const end = window.innerHeight * 0.28;
    const opacity = clamp((top - end) / Math.max(1, start - end), 0, 1);
    canvas.style.opacity = opacity.toFixed(3);
  }

  document.documentElement.addEventListener("pointerleave", () => { pointer.inside = false; wake(); });
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("scroll", updateScrollFade, { passive: true });
  window.addEventListener("resize", () => { rebuild(); draw(); wake(); updateScrollFade(); });

  rebuild();
  updateScrollFade();
  if (introClock < 1) pulses.push({ x: view.width / 2, y: view.height / 2, t0: 0.15, strength: 0.6 });
  draw();
  wake();
})();
