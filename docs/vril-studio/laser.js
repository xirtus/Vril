/* VRIL Studio — Laser visual engine (WebGL2)
   Iridescent rainbow / CMYK 3D laser waterfall, hex-oscilloscope ribbon bundle
   and spectral spark particles. Additive-blended 1-device-pixel lines with a
   blurred bloom pass for a "laser sharp" core + glow. Reads its own
   AnalyserNode tapped off the worklet output. */
(() => {
  'use strict';

  // ---------- palette: iridescent cosine rainbow with a CMYK bias ----------
  const TAU = Math.PI * 2;
  function rainbow(t, out, o) {
    // cyan → blue → magenta → red → yellow → green → cyan
    out[o] = 0.55 + 0.45 * Math.cos(TAU * (t + 0.0));
    out[o + 1] = 0.55 + 0.45 * Math.cos(TAU * (t + 0.33));
    out[o + 2] = 0.55 + 0.45 * Math.cos(TAU * (t + 0.67));
  }

  // ---------- tiny mat4 helpers ----------
  function persp(fovy, aspect, n, f) {
    const t = 1 / Math.tan(fovy / 2);
    return new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]);
  }
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }
  function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); }
  function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); }
  function trans(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); }

  const VS_LINE = `#version 300 es
    in vec3 p; in vec4 c; uniform mat4 m; out vec4 vc;
    void main(){ gl_Position = m * vec4(p,1.0); vc = c; }`;
  const FS_LINE = `#version 300 es
    precision mediump float; in vec4 vc; out vec4 o;
    void main(){ o = vec4(vc.rgb * vc.a, vc.a); }`;
  const VS_PT = `#version 300 es
    in vec3 p; in vec4 c; uniform mat4 m; uniform float dpr; out vec4 vc;
    void main(){ gl_Position = m * vec4(p,1.0); gl_PointSize = c.a * 9.0 * dpr / max(gl_Position.w, 0.4); vc = c; }`;
  const FS_PT = `#version 300 es
    precision mediump float; in vec4 vc; out vec4 o;
    void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d,d);
      float core = exp(-r * 60.0); float halo = exp(-r * 9.0) * 0.35;
      float a = (core + halo) * min(vc.a * 1.6, 1.0);
      o = vec4(mix(vc.rgb, vec3(1.0), core * 0.6) * a, a); }`;

  class LaserView {
    constructor(host, opts = {}) {
      this.host = host;
      this.opts = opts;
      host.classList.add('lz-host');
      this.bloom = document.createElement('canvas');
      this.bloom.className = 'lz-bloom';
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'lz-canvas';
      host.append(this.bloom, this.canvas);
      const gl = this.canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: true });
      if (!gl) throw new Error('webgl2');
      this.gl = gl;
      this.b2d = this.bloom.getContext('2d');
      this.line = this.prog(VS_LINE, FS_LINE);
      this.pt = this.prog(VS_PT, FS_PT);
      this.buf = gl.createBuffer();
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
      this.w = this.h = 0;
      this.dpr = 1;
      new ResizeObserver(() => this.resize()).observe(host);
      this.resize();
    }
    prog(vs, fs) {
      const gl = this.gl;
      const p = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(t);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'p');
      gl.bindAttribLocation(p, 1, 'c');
      gl.linkProgram(p);
      return { p, m: gl.getUniformLocation(p, 'm'), dpr: gl.getUniformLocation(p, 'dpr') };
    }
    resize() {
      const r = this.host.getBoundingClientRect();
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = Math.max(1, Math.round(r.width * this.dpr));
      this.h = Math.max(1, Math.round(r.height * this.dpr));
      this.canvas.width = this.w; this.canvas.height = this.h;
      this.bloom.width = Math.max(1, this.w >> 1); this.bloom.height = Math.max(1, this.h >> 1);
    }
    visible() { return this.host.offsetParent !== null && this.w > 2; }
    begin() {
      const gl = this.gl;
      gl.viewport(0, 0, this.w, this.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    }
    draw(kind, data, count, mode, mvp) {
      const gl = this.gl;
      const pr = kind === 'pt' ? this.pt : this.line;
      gl.useProgram(pr.p);
      gl.uniformMatrix4fv(pr.m, false, mvp);
      if (pr.dpr) gl.uniform1f(pr.dpr, this.dpr);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * 7), gl.STREAM_DRAW);
      gl.drawArrays(mode, 0, count);
    }
    end() {
      const b = this.b2d;
      b.globalCompositeOperation = 'source-over';
      b.clearRect(0, 0, this.bloom.width, this.bloom.height);
      b.filter = `blur(${Math.round(5 * this.dpr)}px)`;
      b.drawImage(this.canvas, 0, 0, this.bloom.width, this.bloom.height);
      b.filter = 'none';
      b.globalCompositeOperation = 'lighter';
      b.globalAlpha = 0.6;
      b.drawImage(this.bloom, 0, 0);
      b.globalAlpha = 1;
    }
  }

  // ---------- audio tap ----------
  let analyser = null, freq = null, timeL = null, sr = 48000;
  function ensureAnalyser() {
    const API = window.VRIL_API;
    if (analyser || !API) return !!analyser;
    const { ctx, node } = API.getAudio();
    if (!ctx || !node) return false;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.55;
    analyser.minDecibels = -96;
    analyser.maxDecibels = -6;
    node.connect(analyser);
    freq = new Float32Array(analyser.frequencyBinCount);
    timeL = new Float32Array(analyser.fftSize);
    sr = ctx.sampleRate;
    return true;
  }

  // log-spaced spectrum, 0..1
  function logSpectrum(nBins, out, t) {
    const live = ensureAnalyser() && window.VRIL_API.STATE.playing;
    if (live) analyser.getFloatFrequencyData(freq);
    const fMin = 30, fMax = 18000, binHz = sr / (analyser ? analyser.fftSize : 4096);
    for (let i = 0; i < nBins; i++) {
      let v = 0;
      if (live) {
        const f0 = fMin * Math.pow(fMax / fMin, i / nBins);
        const f1 = fMin * Math.pow(fMax / fMin, (i + 1) / nBins);
        const b0 = Math.max(1, Math.floor(f0 / binHz)), b1 = Math.max(b0 + 1, Math.ceil(f1 / binHz));
        let m = -200;
        for (let b = b0; b < b1 && b < freq.length; b++) if (freq[b] > m) m = freq[b];
        // pink-ish tilt so highs read
        m += 4.5 * Math.log2(Math.max(f0, 1) / 1000);
        v = Math.max(0, Math.min(1, (m + 92) / 66));
      } else {
        // idle: a slow standing-wave shimmer so the surface never looks dead
        const x = i / nBins;
        v = 0.08 + 0.06 * Math.sin(x * 18 + t * 1.3) * Math.sin(x * 5 - t * 0.7) + 0.04 * Math.sin(x * 41 + t * 2.1);
      }
      out[i] = v;
    }
    // smooth into flowing ridges (two 5-tap passes)
    if (live) {
      const tmp = logSpectrum._t || (logSpectrum._t = new Float32Array(1024));
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < nBins; i++) {
          let a = 0, w = 0;
          for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < nBins) { const ww = 3 - Math.abs(k); a += out[j] * ww; w += ww; } }
          tmp[i] = a / w;
        }
        out.set(tmp.subarray(0, nBins));
      }
    }
  }

  // ---------- particles ----------
  class Sparks {
    constructor(n) { this.n = n; this.d = new Float32Array(n * 8); this.i = 0; }
    emit(x, y, z, vx, vy, vz, hue, life) {
      const k = (this.i++ % this.n) * 8, d = this.d;
      d[k] = x; d[k + 1] = y; d[k + 2] = z; d[k + 3] = vx; d[k + 4] = vy; d[k + 5] = vz; d[k + 6] = hue; d[k + 7] = life;
    }
    step(dt, grav, out) {
      const d = this.d; let c = 0;
      for (let k = 0; k < this.n * 8; k += 8) {
        if (d[k + 7] <= 0) continue;
        d[k + 7] -= dt;
        d[k] += d[k + 3] * dt; d[k + 1] += d[k + 4] * dt; d[k + 2] += d[k + 5] * dt;
        d[k + 4] -= grav * dt;
        const o = c * 7;
        out[o] = d[k]; out[o + 1] = d[k + 1]; out[o + 2] = d[k + 2];
        rainbow(d[k + 6], out, o + 3);
        out[o + 6] = Math.max(0, Math.min(1, d[k + 7]));
        c++;
      }
      return c;
    }
  }

  // ---------- 3D laser waterfall ----------
  function makeWaterfall(host) {
    const v = new LaserView(host);
    const ROWS = 72, BINS = 220;
    const hist = Array.from({ length: ROWS }, () => new Float32Array(BINS));
    let head = 0;
    const buf = new Float32Array((ROWS * BINS + 4000) * 7);
    const sparks = new Sparks(1400);
    const pbuf = new Float32Array(1400 * 7);
    const cur = new Float32Array(BINS);
    let last = performance.now(), acc = 0;
    return (now) => {
      if (!v.visible()) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const t = now / 1000;
      acc += dt;
      if (acc > 1 / 40) {
        acc = 0;
        logSpectrum(BINS, cur, t);
        head = (head + 1) % ROWS;
        hist[head].set(cur);
        // sparks fly off spectral peaks
        for (let i = 2; i < BINS - 2; i++) {
          const a = cur[i];
          if (a > 0.42 && a > cur[i - 1] && a >= cur[i + 1] && Math.random() < a * 0.55) {
            const x = (i / (BINS - 1)) * 2 - 1;
            sparks.emit(x, a * 0.9, 1, (Math.random() - 0.5) * 0.15, 0.25 + Math.random() * 0.5, -0.4 - Math.random() * 0.6, i / BINS + t * 0.05, 0.9 + Math.random() * 0.8);
          }
        }
      }
      v.begin();
      const aspect = v.w / v.h;
      const proj = persp(0.62, aspect, 0.1, 30);
      const view = mul(trans(0, -0.28, -3.7), mul(rotX(0.40), rotY(-0.36 + Math.sin(t * 0.12) * 0.06)));
      const mvp = mul(proj, view);
      let n = 0;
      // wire floor / back grid
      const g = (x0, y0, z0, x1, y1, z1, a) => {
        for (const [x, y, z] of [[x0, y0, z0], [x1, y1, z1]]) {
          const o = n * 7; buf[o] = x; buf[o + 1] = y; buf[o + 2] = z; buf[o + 3] = 0.55; buf[o + 4] = 0.65; buf[o + 5] = 0.85; buf[o + 6] = a; n++;
        }
      };
      for (let i = 0; i <= 10; i++) { const x = -1 + i * 0.2; g(x, 0, 1, x, 0, -1, 0.07); g(x, 0, -1, x, 0.9, -1, 0.05); }
      for (let i = 0; i <= 8; i++) { const z = 1 - i * 0.25; g(-1, 0, z, 1, 0, z, 0.07); }
      for (let i = 0; i <= 4; i++) { const y = i * 0.225; g(-1, y, -1, 1, y, -1, 0.05); g(-1, y, -1, -1, y, 1, 0.05); }
      v.draw('line', buf, n, v.gl.LINES, mvp);
      // spectral rows: oldest at back
      n = 0;
      const rowStarts = [];
      for (let r = 0; r < ROWS; r++) {
        const idx = (head - r + ROWS) % ROWS;
        const row = hist[idx];
        const z = 1 - (r / (ROWS - 1)) * 2;
        const fade = Math.pow(1 - r / ROWS, 1.6);
        rowStarts.push(n);
        for (let i = 0; i < BINS; i++) {
          const o = n * 7;
          const x = (i / (BINS - 1)) * 2 - 1;
          const a = row[i];
          buf[o] = x; buf[o + 1] = a * 0.9; buf[o + 2] = z;
          rainbow(i / BINS * 0.9 + r * 0.004 - t * 0.04, buf, o + 3);
          buf[o + 6] = (0.28 + a * 1.4) * fade * (r === 0 ? 2.4 : 1);
          n++;
        }
      }
      const gl = v.gl;
      gl.useProgram(v.line.p);
      gl.uniformMatrix4fv(v.line.m, false, mvp);
      gl.bufferData(gl.ARRAY_BUFFER, buf.subarray(0, n * 7), gl.STREAM_DRAW);
      for (const s of rowStarts) gl.drawArrays(gl.LINE_STRIP, s, BINS);
      // particles
      const pc = sparks.step(dt, 0.35, pbuf);
      if (pc) v.draw('pt', pbuf, pc, gl.POINTS, mvp);
      v.end();
    };
  }

  // ---------- hex oscilloscope: rainbow ribbon bundle ----------
  function makeHexScope(host) {
    const v = new LaserView(host);
    const PTS = 360, STRANDS = 14;
    const buf = new Float32Array((PTS * STRANDS * 2 + 64) * 7);
    const sparks = new Sparks(900);
    const pbuf = new Float32Array(900 * 7);
    const wave = new Float32Array(PTS);
    const prevWave = new Float32Array(PTS);
    let last = performance.now(), gain = 1;
    return (now) => {
      if (!v.visible()) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const t = now / 1000;
      const live = ensureAnalyser() && window.VRIL_API.STATE.playing;
      if (live) {
        analyser.getFloatTimeDomainData(timeL);
        // rising zero-cross trigger
        let s0 = 0;
        for (let i = 1; i < timeL.length / 2; i++) if (timeL[i - 1] < 0 && timeL[i] >= 0) { s0 = i; break; }
        const span = Math.min(timeL.length - s0 - 1, 1400);
        let pk = 0.02;
        for (let i = 0; i < PTS; i++) {
          const a0 = s0 + Math.floor((i / PTS) * span), a1 = s0 + Math.floor(((i + 1) / PTS) * span);
          let acc = 0; for (let j = a0; j <= a1; j++) acc += timeL[j];
          wave[i] = acc / (a1 - a0 + 1);
        }
        for (let pass = 0; pass < 10; pass++) for (let i = 1; i < PTS - 1; i++) wave[i] = (wave[i - 1] + 2 * wave[i] + wave[i + 1]) * 0.25;
        for (let i = 0; i < PTS; i++) { prevWave[i] = prevWave[i] * 0.72 + wave[i] * 0.28; wave[i] = prevWave[i]; }
        for (let i = 0; i < PTS; i++) pk = Math.max(pk, Math.abs(wave[i]));
        gain += (0.7 / pk - gain) * 0.05;
        for (let i = 0; i < PTS; i++) wave[i] *= gain;
      } else {
        for (let i = 0; i < PTS; i++) { const x = i / PTS; wave[i] = 0.75 * Math.sin(x * TAU * 2.5 + t * 1.6) * (0.85 + 0.15 * Math.sin(t * 0.9)); }
      }
      v.begin();
      const aspect = v.w / v.h;
      const proj = persp(0.7, aspect, 0.1, 20);
      const view = mul(trans(0, 0, -2.45), mul(rotX(Math.sin(t * 0.21) * 0.18), rotY(Math.sin(t * 0.17) * 0.32)));
      const mvp = mul(proj, view);
      let n = 0;
      const starts = [];
      for (let s = 0; s < STRANDS; s++) {
        for (const sign of [1, -1]) {
          starts.push(n);
          const k = s / (STRANDS - 1);
          const amp = (1 - k * 0.5) * 0.85;
          const ph = k * 0.35 * sign;
          const z = (k - 0.5) * 0.5 * sign;
          for (let i = 0; i < PTS; i++) {
            const x = i / (PTS - 1);
            const env = Math.sin(Math.PI * x);
            const wi = Math.min(PTS - 1, Math.max(0, Math.round(i + ph * 30)));
            const o = n * 7;
            buf[o] = (x * 2 - 1) * 1.55;
            buf[o + 1] = sign * wave[wi] * amp * env;
            buf[o + 2] = z + Math.sin(x * TAU + t + k * 3) * 0.06;
            rainbow(x * 0.85 + k * 0.25 + (sign > 0 ? 0 : 0.5) - t * 0.06, buf, o + 3);
            buf[o + 6] = (0.32 + 0.5 * (1 - k)) * (0.35 + env * 0.65);
            n++;
          }
        }
      }
      const gl = v.gl;
      gl.useProgram(v.line.p);
      gl.uniformMatrix4fv(v.line.m, false, mvp);
      gl.bufferData(gl.ARRAY_BUFFER, buf.subarray(0, n * 7), gl.STREAM_DRAW);
      for (const st of starts) gl.drawArrays(gl.LINE_STRIP, st, PTS);
      // sparks shed from the outer strand crests
      for (let j = 0; j < 6; j++) {
        const i = Math.floor(Math.random() * PTS);
        const x = i / (PTS - 1), env = Math.sin(Math.PI * x);
        const y = wave[i] * 0.62 * env * (Math.random() < 0.5 ? 1 : -1);
        if (Math.abs(y) > 0.12) sparks.emit((x * 2 - 1) * 1.55, y, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.2, y * 0.6, (Math.random() - 0.5) * 0.3, x * 0.85 - t * 0.06, 0.5 + Math.random() * 0.9);
      }
      const pc = sparks.step(dt, 0, pbuf);
      if (pc) v.draw('pt', pbuf, pc, gl.POINTS, mvp);
      v.end();
    };
  }

  // ---------- spectral spark overlay for the EQ ----------
  function makeEqSparks(host) {
    const v = new LaserView(host);
    const BINS = 160;
    const cur = new Float32Array(BINS);
    const sparks = new Sparks(700);
    const pbuf = new Float32Array(700 * 7);
    const lbuf = new Float32Array(BINS * 3 * 7);
    const mvp = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    let last = performance.now();
    return (now) => {
      if (!v.visible()) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const t = now / 1000;
      logSpectrum(BINS, cur, t);
      v.begin();
      // three thin iridescent spectrum strands (laser core of the analyser)
      let n = 0;
      const starts = [];
      for (let s = 0; s < 3; s++) {
        starts.push(n);
        for (let i = 0; i < BINS; i++) {
          const o = n * 7;
          lbuf[o] = (i / (BINS - 1)) * 2 - 1;
          lbuf[o + 1] = -0.92 + cur[i] * 1.5 + s * 0.012;
          lbuf[o + 2] = 0;
          rainbow(i / BINS + s * 0.08 - t * 0.05, lbuf, o + 3);
          lbuf[o + 6] = 0.35 - s * 0.09;
          n++;
        }
      }
      const gl = v.gl;
      gl.useProgram(v.line.p);
      gl.uniformMatrix4fv(v.line.m, false, mvp);
      gl.bufferData(gl.ARRAY_BUFFER, lbuf.subarray(0, n * 7), gl.STREAM_DRAW);
      for (const st of starts) gl.drawArrays(gl.LINE_STRIP, st, BINS);
      for (let i = 1; i < BINS - 1; i++) {
        const a = cur[i];
        if (a > 0.38 && a > cur[i - 1] && a >= cur[i + 1] && Math.random() < a * 0.3) {
          sparks.emit((i / (BINS - 1)) * 2 - 1, -0.92 + a * 1.5, 0, (Math.random() - 0.5) * 0.08, 0.15 + Math.random() * 0.35, 0, i / BINS - t * 0.05, 0.6 + Math.random() * 0.8);
        }
      }
      const pc = sparks.step(dt, 0.1, pbuf);
      if (pc) v.draw('pt', pbuf, pc, gl.POINTS, mvp);
      v.end();
    };
  }

  // ---------- live soundwave rules above / below every knob row ----------
  const strips = [];
  function mountStrips() {
    const rows = new Set();
    document.querySelectorAll('.v-knob').forEach((k) => {
      const p = k.parentElement;
      if (p && !rows.has(p) && p.querySelectorAll(':scope > .v-knob').length >= 3) rows.add(p);
    });
    rows.forEach((row) => {
      row.classList.add('kw-host');
      for (const pos of ['top', 'bot']) {
        const c = document.createElement('canvas');
        c.className = `kw-strip ${pos}`;
        row.appendChild(c);
        strips.push({ c, pos, ctx: c.getContext('2d'), seed: Math.random() * 10 });
      }
    });
  }
  const stripWave = new Float32Array(96);
  function drawStrips(now) {
    const t = now / 1000;
    const live = ensureAnalyser() && window.VRIL_API.STATE.playing;
    let lvl = 0.25;
    if (live) {
      analyser.getFloatTimeDomainData(timeL);
      let pk = 0.001;
      for (let i = 0; i < 96; i++) {
        let a = 0; for (let j = 0; j < 8; j++) a += timeL[i * 8 + j];
        stripWave[i] = a / 8; pk = Math.max(pk, Math.abs(stripWave[i]));
      }
      lvl = Math.min(1, pk * 3);
      for (let i = 0; i < 96; i++) stripWave[i] /= pk;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const s of strips) {
      const c = s.c;
      if (!c.offsetParent) continue;
      const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
      if (!w) continue;
      if (c.width !== w) { c.width = w; c.height = h; }
      const g = s.ctx;
      g.clearRect(0, 0, w, h);
      const grad = g.createLinearGradient(0, 0, w, 0);
      for (let k = 0; k <= 6; k++) {
        const col = [0, 0, 0]; rainbow(k / 6 - t * 0.05 + s.seed * 0.1, col, 0);
        grad.addColorStop(k / 6, `rgb(${col.map((x) => Math.round(x * 255)).join(',')})`);
      }
      g.globalCompositeOperation = 'lighter';
      for (let layer = 0; layer < 3; layer++) {
        g.beginPath();
        const N = 96;
        for (let i = 0; i < N; i++) {
          const x = (i / (N - 1)) * w;
          const env = Math.sin(Math.PI * (i / (N - 1)));
          const src = live ? stripWave[(i + layer * 7) % N] : Math.sin(i * 0.33 + t * 2.2 + s.seed + layer * 0.9);
          const y = h / 2 + src * env * (h * 0.42) * (0.35 + lvl * 0.65) * (s.pos === 'bot' ? -1 : 1) * (1 - layer * 0.25);
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.strokeStyle = grad;
        g.globalAlpha = layer === 0 ? 0.85 : 0.35;
        g.lineWidth = (layer === 0 ? 1.1 : 0.8) * dpr;
        g.shadowColor = 'rgba(167,139,250,0.8)';
        g.shadowBlur = layer === 0 ? 4 * dpr : 0;
        g.stroke();
      }
      g.globalAlpha = 1;
    }
  }

  const views = [];
  function mount(id, factory, hostClass) {
    const c = document.getElementById(id);
    if (!c) return;
    const host = document.createElement('div');
    host.className = `lz-layer ${hostClass}`;
    c.parentElement.appendChild(host);
    try { views.push(factory(host)); } catch (e) { host.remove(); console.warn('laser view disabled:', e.message); }
  }

  function loop(now) {
    for (const f of views) f(now);
    drawStrips(now);
    requestAnimationFrame(loop);
  }

  function init() {
    mount('waterfallCanvas', makeWaterfall, 'lz-waterfall');
    mount('hiveScopeCanvas', makeHexScope, 'lz-hex');
    mount('proqCanvas', makeEqSparks, 'lz-eq');
    if (views.length) document.body.classList.add('laser-on');
    setTimeout(mountStrips, 400);
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
