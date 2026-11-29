(() => {
  const RATE = 48000;
  const WIDTH = 900;
  const HEIGHT = 300;
  const INSET = 36;
  const PLOT_W = WIDTH - INSET * 2;
  const TOP = 20;
  const BOTTOM = HEIGHT - 28;
  const MID_Y = (TOP + BOTTOM) / 2;
  const RANGE = 18;
  const COLORS = ["#73e0c2", "#83aaff", "#f398ad", "#eabe72", "#bca4ff", "#8cd5ef"];
  const FREQ_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  const DB_TICKS = [-18, -12, -6, 0, 6, 12, 18];
  const SPECTRUM_POINTS = 72;

  const PRESETS = {
    "Warm & Musical": [
      { id: 1, shape: "bell", hz: 250, gain: 2.5, q: 0.8 },
      { id: 2, shape: "bell", hz: 3200, gain: -2.0, q: 1.4 },
      { id: 3, shape: "highShelf", hz: 10000, gain: 1.5, q: 0.707 },
    ],
    "Bass Boost": [
      { id: 1, shape: "lowShelf", hz: 100, gain: 6.5, q: 0.707 },
      { id: 2, shape: "bell", hz: 60, gain: 3.0, q: 0.9 },
      { id: 3, shape: "bell", hz: 240, gain: -2.0, q: 1.2 },
    ],
    "Vocal Clarity": [
      { id: 1, shape: "lowCut", hz: 90, gain: 0, q: 0.707 },
      { id: 2, shape: "bell", hz: 240, gain: -3.0, q: 1.1 },
      { id: 3, shape: "bell", hz: 2800, gain: 4.5, q: 1.0 },
      { id: 4, shape: "bell", hz: 6500, gain: 2.0, q: 1.2 },
    ],
    "Electronic & Pop": [
      { id: 1, shape: "lowShelf", hz: 95, gain: 5.5, q: 0.707 },
      { id: 2, shape: "bell", hz: 550, gain: -2.5, q: 0.9 },
      { id: 3, shape: "bell", hz: 3500, gain: 3.5, q: 1.0 },
      { id: 4, shape: "highShelf", hz: 10000, gain: 3.0, q: 0.707 },
    ],
    "Flat": [
      { id: 1, shape: "bell", hz: 1000, gain: 0, q: 1.0 },
    ],
  };

  const SHAPE_MAP = {
    bell: "peaking",
    lowShelf: "lowshelf",
    highShelf: "highshelf",
    lowCut: "highpass",
  };

  let activePreset = "Warm & Musical";
  let bands = PRESETS[activePreset].map((b) => ({ ...b }));
  let selectedId = bands[0].id;
  let nextBandId = 10;
  let bass = 0;
  let treble = 0;
  let bypassed = false;
  let draggingId = null;

  const svg = document.getElementById("eq-svg");
  const readout = document.getElementById("node-readout");
  const bypassBtn = document.getElementById("bypass-btn");
  const playBtn = document.getElementById("play-btn");
  const playIcon = document.getElementById("play-icon");
  const playLabel = document.getElementById("play-label");
  const previewDot = document.getElementById("preview-dot");
  const previewStatus = document.getElementById("preview-status");
  const presetTabs = document.getElementById("preset-tabs");
  const meterL = document.getElementById("meter-l");
  const meterR = document.getElementById("meter-r");
  const knobsHost = document.getElementById("eq-knobs");
  const addBandBtn = document.getElementById("add-band-btn");

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const xFromHz = (hz) => INSET + (Math.log10(hz / 20) / 3) * PLOT_W;
  const hzFromX = (x) => 20 * 1000 ** clamp((x - INSET) / PLOT_W, 0, 1);
  const yFromDb = (db) => MID_Y - clamp(db / RANGE, -1, 1) * (MID_Y - TOP);
  const dbFromY = (y) => clamp(((MID_Y - y) / (MID_Y - TOP)) * RANGE, -RANGE, RANGE);
  const fmtHz = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)} kHz` : `${Math.round(hz)} Hz`);
  const fmtDb = (db) => `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;

  // Web Audio live synth loop routed through active BiquadFilterNodes
  let audioCtx = null;
  let masterGain = null;
  let filterNodes = [];
  let bassNode = null;
  let trebleNode = null;
  let analyser = null;
  let airGain = null;
  let loopTimer = null;
  let meterRaf = null;
  let playing = false;
  let stepIndex = 0;
  const smoothBins = new Float32Array(SPECTRUM_POINTS + 1);

  function allAudioBands() {
    const list = [...bands];
    if (bass !== 0) list.push({ shape: "lowShelf", hz: 110, gain: bass, q: 0.707 });
    if (treble !== 0) list.push({ shape: "highShelf", hz: 4500, gain: treble, q: 0.707 });
    return list;
  }

  function syncAudioFilters() {
    if (!audioCtx || !analyser) return;
    filterNodes.forEach((n) => n.disconnect());
    filterNodes = [];
    bassNode = null;
    trebleNode = null;
    if (bypassed) return;

    const specs = bands.map((b) => ({
      type: SHAPE_MAP[b.shape] || "peaking",
      hz: b.hz,
      q: b.q,
      gain: b.shape === "lowCut" ? 0 : b.gain,
    }));
    bassNode = audioCtx.createBiquadFilter();
    bassNode.type = "lowshelf";
    bassNode.frequency.setValueAtTime(110, audioCtx.currentTime);
    bassNode.gain.setValueAtTime(bass, audioCtx.currentTime);

    trebleNode = audioCtx.createBiquadFilter();
    trebleNode.type = "highshelf";
    trebleNode.frequency.setValueAtTime(4500, audioCtx.currentTime);
    trebleNode.gain.setValueAtTime(treble, audioCtx.currentTime);

    filterNodes = [
      ...specs.map((s) => {
        const f = audioCtx.createBiquadFilter();
        f.type = s.type;
        f.frequency.setValueAtTime(clamp(s.hz, 20, 20000), audioCtx.currentTime);
        f.Q.setValueAtTime(s.q, audioCtx.currentTime);
        f.gain.setValueAtTime(s.gain, audioCtx.currentTime);
        return f;
      }),
      bassNode,
      trebleNode,
    ];
    for (let i = 0; i < filterNodes.length - 1; i++) {
      filterNodes[i].connect(filterNodes[i + 1]);
    }
    filterNodes[filterNodes.length - 1].connect(analyser);
  }

  function connectSource(node) {
    if (filterNodes.length > 0) node.connect(filterNodes[0]);
    else node.connect(analyser);
  }

  function triggerStep() {
    if (!audioCtx || !playing) return;
    const now = audioCtx.currentTime;
    const step = stepIndex++ % 16;

    const bassNotes = [55, 55, 65.41, 49, 43.65, 55];
    if ([0, 3, 6, 8, 11, 14].includes(step)) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      const freq = bassNotes[step % bassNotes.length];
      osc.frequency.setValueAtTime(freq * 1.4, now);
      osc.frequency.exponentialRampToValueAtTime(freq, now + 0.045);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.32, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc.connect(gain);
      connectSource(gain);
      osc.start(now);
      osc.stop(now + 0.38);
    }

    if (step % 4 === 0) {
      const chords = [
        [220, 261.63, 329.63, 440, 659.25],
        [196, 246.94, 293.66, 392, 587.33],
        [174.61, 220, 261.63, 349.23, 523.25],
        [164.81, 196, 246.94, 329.63, 493.88],
      ];
      const chord = chords[Math.floor(step / 4) % chords.length];
      for (const f of chord) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(f, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.038, now + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
        osc.connect(gain);
        connectSource(gain);
        osc.start(now);
        osc.stop(now + 0.7);
      }
    }

    if (step % 2 === 1) {
      const len = Math.floor(audioCtx.sampleRate * 0.08);
      const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
      const src = audioCtx.createBufferSource();
      const hp = audioCtx.createBiquadFilter();
      const g = audioCtx.createGain();
      src.buffer = buf;
      hp.type = "highpass";
      hp.frequency.value = 3500;
      g.gain.value = 0.085;
      src.connect(hp);
      hp.connect(g);
      connectSource(g);
      src.start(now);
    }
  }

  function catmullRomPath(points) {
    if (points.length < 2) return "";
    let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(points.length - 1, i + 2)];
      const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
      const cp1y = clamp(p1[1] + (p2[1] - p0[1]) / 6, TOP, BOTTOM);
      const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
      const cp2y = clamp(p2[1] - (p3[1] - p1[1]) / 6, TOP, BOTTOM);
      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  }

  function updateMeters() {
    if (!playing || !analyser) {
      meterL.style.clipPath = "inset(100% 0 0)";
      meterR.style.clipPath = "inset(100% 0 0)";
      smoothBins.fill(0);
      if (spectrumFill && spectrumLine) {
        spectrumFill.setAttribute("d", "");
        spectrumLine.setAttribute("d", "");
      }
      return;
    }
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = Math.abs(buf[i]);
      if (v > peak) peak = v;
    }
    const db = peak > 0 ? 20 * Math.log10(peak) : -60;
    const pct = clamp(((db + 48) / 48) * 100, 4, 96);
    meterL.style.clipPath = `inset(${100 - pct}% 0 0)`;
    meterR.style.clipPath = `inset(${100 - Math.max(4, pct - 3)}% 0 0)`;

    if (spectrumFill && spectrumLine) {
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      const nyquist = audioCtx.sampleRate / 2;
      const raw = new Float32Array(SPECTRUM_POINTS + 1);
      for (let i = 0; i <= SPECTRUM_POINTS; i++) {
        const hz = 20 * 1000 ** (i / SPECTRUM_POINTS);
        const exactBin = (hz / nyquist) * (bins.length - 1);
        const lo = Math.floor(exactBin);
        const hi = Math.min(bins.length - 1, lo + 1);
        const frac = exactBin - lo;
        const binDb = bins[lo] + (bins[hi] - bins[lo]) * frac;
        raw[i] = clamp((binDb + 92) / 72, 0, 1);
      }
      // Spatial + temporal smoothing so the curve flows like Wublet's analyzer
      const pts = [];
      for (let i = 0; i <= SPECTRUM_POINTS; i++) {
        const prev = raw[Math.max(0, i - 1)];
        const next = raw[Math.min(SPECTRUM_POINTS, i + 1)];
        const spatial = prev * 0.25 + raw[i] * 0.5 + next * 0.25;
        smoothBins[i] += (spatial - smoothBins[i]) * 0.28;
        const hz = 20 * 1000 ** (i / SPECTRUM_POINTS);
        const y = BOTTOM - smoothBins[i] * (BOTTOM - TOP);
        pts.push([xFromHz(hz), y]);
      }
      const lineD = catmullRomPath(pts);
      spectrumLine.setAttribute("d", lineD);
      spectrumFill.setAttribute("d", `${lineD} L ${(INSET + PLOT_W).toFixed(1)} ${BOTTOM} L ${INSET} ${BOTTOM} Z`);
    }
    meterRaf = requestAnimationFrame(updateMeters);
  }

  function startAirBed() {
    if (!audioCtx || airGain) return;
    // Very soft continuous pink-like ambient sheen so 2k-20k spectrum stays alive smoothly
    const len = audioCtx.sampleRate * 2;
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const ch = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.950 * b2 + w * 0.048;
      ch[i] = (b0 + b1 + b2 + w * 0.12) * 0.15;
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const lp = audioCtx.createBiquadFilter();
    lp.type = "bandpass";
    lp.frequency.value = 3200;
    lp.Q.value = 0.4;
    airGain = audioCtx.createGain();
    airGain.gain.value = 0.045;
    src.connect(lp);
    lp.connect(airGain);
    connectSource(airGain);
    src.start();
  }

  function togglePlay() {
    if (!playing) {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        audioCtx = new Ctx();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.85;
        masterGain = audioCtx.createGain();
        masterGain.gain.value = 0.72;
        analyser.connect(masterGain);
        masterGain.connect(audioCtx.destination);
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      playing = true;
      syncAudioFilters();
      startAirBed();
      if (airGain) airGain.gain.setTargetAtTime(0.045, audioCtx.currentTime, 0.04);
      stepIndex = 0;
      triggerStep();
      loopTimer = setInterval(triggerStep, 175);
      updateMeters();
    } else {
      playing = false;
      clearInterval(loopTimer);
      cancelAnimationFrame(meterRaf);
      if (airGain && audioCtx) airGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.04);
      updateMeters();
    }
    playBtn.setAttribute("aria-pressed", String(playing));
    playLabel.textContent = playing ? "Stop sample" : "Play sample";
    playIcon.innerHTML = playing
      ? '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>'
      : '<polygon points="6 3 20 12 6 21 6 3"/>';
    previewStatus.textContent = bypassed
      ? "Bypassed"
      : playing
      ? "Playing sample · Drag nodes or knobs"
      : "Active · 48 kHz · Drag nodes or play sample";
  }

  function coeffs(band) {
    const w = (2 * Math.PI * band.hz) / RATE;
    const s = Math.sin(w);
    const c = Math.cos(w);
    const alpha = s / (2 * band.q);
    const A = 10 ** (band.gain / 40);
    let b0, b1, b2, a0, a1, a2;
    if (band.shape === "bell") {
      b0 = 1 + alpha * A; b1 = -2 * c; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * c; a2 = 1 - alpha / A;
    } else if (band.shape === "lowCut") {
      b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2;
      a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else if (band.shape === "lowShelf") {
      const plus = A + 1, minus = A - 1, edge = 2 * Math.sqrt(A) * alpha;
      b0 = A * (plus - minus * c + edge); b1 = 2 * A * (minus - plus * c); b2 = A * (plus - minus * c - edge);
      a0 = plus + minus * c + edge; a1 = -2 * (minus + plus * c); a2 = plus + minus * c - edge;
    } else {
      const plus = A + 1, minus = A - 1, edge = 2 * Math.sqrt(A) * alpha;
      b0 = A * (plus + minus * c + edge); b1 = -2 * A * (minus + plus * c); b2 = A * (plus + minus * c - edge);
      a0 = plus - minus * c + edge; a1 = 2 * (minus - plus * c); a2 = plus - minus * c - edge;
    }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }

  function magDb(list, hz) {
    const w = (2 * Math.PI * hz) / RATE;
    const c = Math.cos(w), s = Math.sin(w);
    const c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    let total = 0;
    for (const [b0, b1, b2, a1, a2] of list) {
      const num = Math.hypot(b0 + b1 * c + b2 * c2, b1 * s + b2 * s2);
      const den = Math.hypot(1 + a1 * c + a2 * c2, a1 * s + a2 * s2);
      total += 20 * Math.log10(Math.max(num / den, 1e-6));
    }
    return total;
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }

  function arcPath(cx, cy, r, a0, a1) {
    const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
    const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
    const sweep = a1 >= a0 ? 1 : 0;
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }

  function buildKnob({ label, value, min, max, step, logarithmic = false, reset = min, format, onChange }) {
    const wrap = document.createElement("div");
    wrap.className = "knob-control";
    const title = document.createElement("span");
    title.textContent = label;
    const knob = document.createElement("div");
    knob.className = "knob";
    knob.tabIndex = 0;
    knob.setAttribute("role", "slider");
    knob.setAttribute("aria-label", label);
    knob.setAttribute("aria-valuemin", String(min));
    knob.setAttribute("aria-valuemax", String(max));

    const valEl = document.createElement("span");
    valEl.className = "knob-value";

    const kSvg = svgEl("svg", { viewBox: "0 0 44 44" });
    const startA = (135 * Math.PI) / 180;
    const endA = (405 * Math.PI) / 180;
    kSvg.appendChild(svgEl("path", { d: arcPath(22, 22, 18, startA, endA), class: "knob-track" }));
    const fillPath = svgEl("path", { class: "knob-fill" });
    kSvg.appendChild(fillPath);
    kSvg.appendChild(svgEl("circle", { cx: 22, cy: 22, r: 12.5 }));
    const tick = svgEl("line", { class: "knob-tick" });
    kSvg.appendChild(tick);
    knob.appendChild(kSvg);

    let currentVal = value;
    function syncVisual(v) {
      currentVal = v;
      const frac = logarithmic
        ? Math.log(v / min) / Math.log(max / min)
        : (v - min) / (max - min);
      const f = clamp(frac, 0, 1);
      const angle = startA + f * (endA - startA);
      const resetFrac = clamp(logarithmic ? Math.log(reset / min) / Math.log(max / min) : (reset - min) / (max - min), 0, 1);
      const anchorA = startA + resetFrac * (endA - startA);
      fillPath.setAttribute("d", Math.abs(angle - anchorA) > 0.01 ? arcPath(22, 22, 18, anchorA, angle) : "");
      tick.setAttribute("x1", (22 + 5 * Math.cos(angle)).toFixed(2));
      tick.setAttribute("y1", (22 + 5 * Math.sin(angle)).toFixed(2));
      tick.setAttribute("x2", (22 + 11 * Math.cos(angle)).toFixed(2));
      tick.setAttribute("y2", (22 + 11 * Math.sin(angle)).toFixed(2));
      knob.setAttribute("aria-valuenow", String(v));
      knob.setAttribute("aria-valuetext", format(v));
      valEl.textContent = format(v);
    }
    syncVisual(value);

    let dragState = null;
    knob.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      knob.focus();
      knob.setPointerCapture(e.pointerId);
      const frac = logarithmic ? Math.log(currentVal / min) / Math.log(max / min) : (currentVal - min) / (max - min);
      dragState = { y: e.clientY, frac: clamp(frac, 0, 1) };
    });
    knob.addEventListener("pointermove", (e) => {
      if (!dragState) return;
      const f = clamp(dragState.frac + (dragState.y - e.clientY) / 140, 0, 1);
      const raw = logarithmic ? min * (max / min) ** f : min + f * (max - min);
      const stepped = clamp(Number((Math.round(raw / step) * step).toFixed(4)), min, max);
      syncVisual(stepped);
      onChange(stepped);
    });
    knob.addEventListener("pointerup", () => { dragState = null; });
    knob.addEventListener("dblclick", () => { syncVisual(reset); onChange(reset); });

    wrap.append(title, knob, valEl);
    return wrap;
  }

  function renderKnobs() {
    knobsHost.replaceChildren();
    const sel = bands.find((b) => b.id === selectedId) || bands[0];
    if (sel) {
      knobsHost.appendChild(buildKnob({
        label: `Band ${sel.id} Freq`,
        value: sel.hz,
        min: 20,
        max: 20000,
        step: 1,
        logarithmic: true,
        reset: 1000,
        format: fmtHz,
        onChange: (v) => {
          sel.hz = v;
          const idx = bands.indexOf(sel);
          if (filterNodes[idx] && audioCtx) filterNodes[idx].frequency.setTargetAtTime(v, audioCtx.currentTime, 0.015);
          renderGraph();
        },
      }));
      if (sel.shape !== "lowCut") {
        knobsHost.appendChild(buildKnob({
          label: "Gain",
          value: sel.gain,
          min: -18,
          max: 18,
          step: 0.1,
          reset: 0,
          format: fmtDb,
          onChange: (v) => {
            sel.gain = v;
            const idx = bands.indexOf(sel);
            if (filterNodes[idx] && audioCtx) filterNodes[idx].gain.setTargetAtTime(v, audioCtx.currentTime, 0.015);
            renderGraph();
          },
        }));
      }
      knobsHost.appendChild(buildKnob({
        label: "Q",
        value: sel.q,
        min: 0.25,
        max: 12,
        step: 0.01,
        logarithmic: true,
        reset: 0.707,
        format: (q) => q.toFixed(2),
        onChange: (v) => {
          sel.q = v;
          const idx = bands.indexOf(sel);
          if (filterNodes[idx] && audioCtx) filterNodes[idx].Q.setTargetAtTime(v, audioCtx.currentTime, 0.015);
          renderGraph();
        },
      }));
    }

    const sep = document.createElement("div");
    sep.className = "eq-knob-sep";
    knobsHost.appendChild(sep);

    knobsHost.appendChild(buildKnob({
      label: "Bass",
      value: bass,
      min: 0,
      max: 18,
      step: 0.1,
      reset: 0,
      format: fmtDb,
      onChange: (v) => {
        bass = v;
        if (bassNode && audioCtx) bassNode.gain.setTargetAtTime(v, audioCtx.currentTime, 0.015);
        renderGraph();
      },
    }));
    knobsHost.appendChild(buildKnob({
      label: "Treble",
      value: treble,
      min: -12,
      max: 12,
      step: 0.1,
      reset: 0,
      format: fmtDb,
      onChange: (v) => {
        treble = v;
        if (trebleNode && audioCtx) trebleNode.gain.setTargetAtTime(v, audioCtx.currentTime, 0.015);
        renderGraph();
      },
    }));

    addBandBtn.disabled = bands.length >= 8;
  }

  let spectrumFill = null;
  let spectrumLine = null;

  function renderGraph() {
    svg.replaceChildren();
    for (const hz of FREQ_TICKS) {
      const x = xFromHz(hz);
      svg.appendChild(svgEl("line", { x1: x, y1: TOP, x2: x, y2: BOTTOM, class: "grid-line" }));
      const label = svgEl("text", { x, y: HEIGHT - 9, "text-anchor": "middle", class: "grid-label" });
      label.textContent = hz >= 1000 ? `${hz / 1000}k` : String(hz);
      svg.appendChild(label);
    }
    for (const db of DB_TICKS) {
      const y = yFromDb(db);
      svg.appendChild(svgEl("line", { x1: INSET, y1: y, x2: INSET + PLOT_W, y2: y, class: db === 0 ? "grid-zero" : "grid-line" }));
      const label = svgEl("text", { x: INSET + PLOT_W + 8, y: y + 3, class: "grid-label" });
      label.textContent = db > 0 ? `+${db}` : String(db);
      svg.appendChild(label);
    }

    spectrumFill = svgEl("path", { class: "spectrum-fill", d: "" });
    spectrumLine = svgEl("path", { class: "spectrum-line", d: "" });
    svg.appendChild(spectrumFill);
    svg.appendChild(spectrumLine);

    const activeCoeffs = bypassed ? [] : allAudioBands().map(coeffs);
    const pts = [];
    for (let i = 0; i <= 240; i++) {
      const hz = 20 * 1000 ** (i / 240);
      const db = bypassed ? 0 : magDb(activeCoeffs, hz);
      pts.push(`${xFromHz(hz).toFixed(1)},${yFromDb(db).toFixed(1)}`);
    }

    svg.appendChild(svgEl("polygon", {
      points: `${INSET},${MID_Y} ${pts.join(" ")} ${INSET + PLOT_W},${MID_Y}`,
      fill: bypassed ? "rgba(90,99,108,0.08)" : "rgba(154,228,204,0.10)",
    }));
    svg.appendChild(svgEl("polyline", { points: pts.join(" "), class: `eq-curve-sum${bypassed ? " bypassed" : ""}` }));

    for (const band of bands) {
      const color = COLORS[(band.id - 1) % COLORS.length];
      const cx = xFromHz(band.hz);
      const cy = yFromDb(band.shape === "lowCut" ? 0 : band.gain);
      const g = svgEl("g", {
        class: `eq-band-node${band.id === selectedId ? " selected" : ""}`,
        style: `color:${color}`,
        transform: `translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`,
        tabindex: "0",
      });
      g.appendChild(svgEl("circle", { r: 15, fill: "transparent" }));
      g.appendChild(svgEl("circle", { r: 9.5, class: "dot", stroke: color }));
      const txt = svgEl("text");
      txt.textContent = String(band.id);
      g.appendChild(txt);
      g.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        selectedId = band.id;
        draggingId = band.id;
        svg.setPointerCapture(e.pointerId);
        render();
      });
      svg.appendChild(g);
    }

    const sel = bands.find((b) => b.id === selectedId) || bands[0];
    if (sel) {
      readout.textContent = `Band ${sel.id} · ${sel.shape} · ${fmtHz(sel.hz)}${sel.shape === "lowCut" ? "" : ` · ${fmtDb(sel.gain)}`}`;
    }
  }

  function render() {
    renderGraph();
    renderKnobs();
  }

  svg.addEventListener("pointermove", (e) => {
    if (draggingId === null) return;
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const y = ((e.clientY - rect.top) / rect.height) * HEIGHT;
    const idx = bands.findIndex((b) => b.id === draggingId);
    if (idx < 0) return;
    const band = bands[idx];
    band.hz = Math.round(hzFromX(x));
    if (band.shape !== "lowCut") band.gain = Math.round(dbFromY(y) * 10) / 10;
    if (filterNodes[idx] && audioCtx) {
      filterNodes[idx].frequency.setTargetAtTime(clamp(band.hz, 20, 20000), audioCtx.currentTime, 0.015);
      if (band.shape !== "lowCut") filterNodes[idx].gain.setTargetAtTime(band.gain, audioCtx.currentTime, 0.015);
    }
    render();
  });

  const endDrag = () => { draggingId = null; };
  svg.addEventListener("pointerup", endDrag);
  svg.addEventListener("pointercancel", endDrag);

  presetTabs.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-preset]");
    if (!btn) return;
    activePreset = btn.dataset.preset;
    bands = PRESETS[activePreset].map((b) => ({ ...b }));
    selectedId = bands[0].id;
    for (const child of presetTabs.querySelectorAll("button")) {
      child.setAttribute("aria-pressed", String(child === btn));
    }
    syncAudioFilters();
    render();
  });

  addBandBtn.addEventListener("click", () => {
    if (bands.length >= 8) return;
    const id = nextBandId++;
    bands.push({ id, shape: "bell", hz: 1000, gain: 0, q: 1.0 });
    selectedId = id;
    syncAudioFilters();
    render();
  });

  bypassBtn.addEventListener("click", () => {
    bypassed = !bypassed;
    bypassBtn.setAttribute("aria-pressed", String(bypassed));
    previewDot.classList.toggle("live", !bypassed);
    previewStatus.textContent = bypassed
      ? "Bypassed"
      : playing
      ? "Playing sample · Drag nodes or knobs"
      : "Active · 48 kHz · Drag nodes or play sample";
    syncAudioFilters();
    renderGraph();
  });

  playBtn.addEventListener("click", togglePlay);

  const heroWindow = document.querySelector(".hero-window");
  const heroDemo = heroWindow?.querySelector(".hero-demo");
  if (heroWindow && heroDemo) {
    heroWindow.addEventListener("pointerenter", () => { void heroDemo.play().catch(() => {}); });
    heroWindow.addEventListener("pointerleave", () => { heroDemo.pause(); });
  }

  render();
})();
