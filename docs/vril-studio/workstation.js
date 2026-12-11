/**
 * VRIL Workstation layer: hero visualizer, Voice & Repair rack UI, BS.1770 master
 * loudness section, stereo-field scope, preset library sidebar, audio-file player
 * and offline WAV export. Talks to studio.js through window.VRIL_API.
 */
(() => {
  'use strict';

  const RACK = 12;
  const P = {
    HPF_ON: 0, HPF_FREQ: 1, HUM_ON: 2, HUM_FREQ: 3, HUM_AMT: 4, CLICK_ON: 5, CLICK_SENS: 6,
    CLIP_ON: 7, CLIP_THR: 8, NR_ON: 9, NR_AMT: 10, NR_SENS: 11, PLO_ON: 12, PLO_AMT: 13,
    ESS_ON: 14, ESS_FREQ: 15, ESS_AMT: 16, RIDER_ON: 17, RIDER_TGT: 18, RIDER_RNG: 19,
    CLAR_ON: 20, CLAR_AMT: 21, VFX_MODE: 22, VFX_MIX: 23, LOUD_ON: 24, LOUD_TGT: 25, LOUD_CEIL: 26,
  };
  const VFX = ['Off', 'Telephone', 'AM Radio', 'Walkie-Talkie', 'Megaphone', 'Gramophone', 'Through Wall'];
  const TARGETS = [
    { lufs: -14, tp: -1, label: '-14', hint: 'Spotify · YouTube · Apple Music' },
    { lufs: -16, tp: -1, label: '-16', hint: 'Apple Podcasts · Amazon' },
    { lufs: -19, tp: -1, label: '-19', hint: 'Mono podcast (AES TD1004)' },
    { lufs: -23, tp: -1, label: '-23', hint: 'EBU R128 broadcast' },
    { lufs: -24, tp: -2, label: '-24', hint: 'ATSC A/85 · Netflix dialogue' },
  ];

  let API = null;
  const WS = {
    heroMode: 'aurora',
    analyser: null,
    analyserL: null,
    analyserR: null,
    freq: null,
    timeL: null,
    timeR: null,
    specHist: null,
    specCanvas: null,
    lufsHist: new Float32Array(240).fill(-70),
    lufsTick: 0,
    file: null, // { name, buffer, l, r, peaks }
    hue: 0,
    smoothBins: new Float32Array(160).fill(-100),
    peakBins: new Float32Array(160).fill(-100),
    lastText: 0,
    rackToggles: new Map(),
  };

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rp = () => API.STATE.params[RACK] || (API.STATE.params[RACK] = { ...API.RACK_DEFAULTS });
  const rget = (i) => (rp()[i] ?? API.RACK_DEFAULTS[i] ?? 0);
  const rset = (i, v) => API.setParam(RACK, i, v);
  const lufsToNorm = (l) => (l + 31) / 22;
  const normToLufs = (v) => -31 + 22 * v;

  // ===================================================================
  // Analyser taps (real 4096-pt spectrum + stereo time domain)
  // ===================================================================
  function ensureAnalysers() {
    const { ctx, node } = API.getAudio();
    if (!ctx || !node || WS.analyser) return !!WS.analyser;
    const a = ctx.createAnalyser();
    a.fftSize = 4096;
    a.smoothingTimeConstant = 0.72;
    a.minDecibels = -110;
    a.maxDecibels = 0;
    const split = ctx.createChannelSplitter(2);
    const al = ctx.createAnalyser();
    const ar = ctx.createAnalyser();
    al.fftSize = 2048;
    ar.fftSize = 2048;
    node.connect(a);
    node.connect(split);
    split.connect(al, 0);
    split.connect(ar, 1);
    WS.analyser = a;
    WS.analyserL = al;
    WS.analyserR = ar;
    WS.freq = new Float32Array(a.frequencyBinCount);
    WS.timeL = new Float32Array(al.fftSize);
    WS.timeR = new Float32Array(ar.fftSize);
    WS.sr = ctx.sampleRate;
    return true;
  }

  /** Fill WS.smoothBins (160 log bins, dB) from analyser or telemetry fallback. */
  function updateBins() {
    const n = WS.smoothBins.length;
    const live = ensureAnalysers() && API.STATE.playing;
    if (live) {
      WS.analyser.getFloatFrequencyData(WS.freq);
      const binHz = WS.sr / WS.analyser.fftSize;
      for (let i = 0; i < n; i++) {
        const f0 = 25 * Math.pow(20000 / 25, i / n);
        const f1 = 25 * Math.pow(20000 / 25, (i + 1) / n);
        const a = Math.max(1, Math.floor(f0 / binHz));
        const b = Math.max(a, Math.floor(f1 / binHz));
        let m = -140;
        for (let k = a; k <= b && k < WS.freq.length; k++) m = Math.max(m, WS.freq[k]);
        // pink-ish tilt so the display reads like a mixing analyser (+3 dB/oct)
        const tilt = 3 * Math.log2(Math.max(f0, 25) / 1000);
        const db = m + tilt;
        WS.smoothBins[i] += (db - WS.smoothBins[i]) * (db > WS.smoothBins[i] ? 0.55 : 0.18);
      }
    } else {
      const src = API.TELEM.fftInstant;
      for (let i = 0; i < n; i++) {
        const v = src[Math.min(127, Math.floor((i / n) * 128))];
        WS.smoothBins[i] += (v - WS.smoothBins[i]) * 0.2;
      }
    }
    for (let i = 0; i < n; i++) {
      WS.peakBins[i] = Math.max(WS.smoothBins[i], WS.peakBins[i] - 0.35);
    }
  }

  function getWave(out, ch) {
    const live = WS.analyserL && API.STATE.playing;
    if (live) {
      (ch ? WS.analyserR : WS.analyserL).getFloatTimeDomainData(ch ? WS.timeR : WS.timeL);
      return ch ? WS.timeR : WS.timeL;
    }
    const raw = API.TELEM.raw;
    for (let i = 0; i < out.length; i++) out[i] = raw[522 + Math.floor((i / out.length) * 256)] || 0;
    return out;
  }

  // ===================================================================
  // HERO VISUALIZER
  // ===================================================================
  const tmpWave = new Float32Array(512);
  const tmpWave2 = new Float32Array(512);

  function drawHero(now) {
    const canvas = $('heroCanvas');
    if (!canvas) return;
    const { ctx, w, h } = API.prepCanvas(canvas);
    const t = now * 0.001;
    WS.hue = (WS.hue + 0.12) % 360;
    updateBins();

    // Background: deep gradient with slow colour drift
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, `hsl(${(230 + WS.hue * 0.1) % 360} 45% 6%)`);
    bg.addColorStop(1, `hsl(${(280 + WS.hue * 0.1) % 360} 50% 5%)`);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const mode = WS.heroMode;
    if (mode === 'spectrogram') drawSpectrogram(ctx, w, h);
    else if (mode === 'wave') drawWaveHero(ctx, w, h, t);
    else if (mode === 'orbit') drawOrbit(ctx, w, h, t);
    else drawAurora(ctx, w, h, t);

    // subtle grid & vignette
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }

  const dbToY = (db, h, top = 0.08, floor = -96) => {
    const n = clamp((db - floor) / (0 - floor), 0, 1);
    return h - n * h * (1 - top);
  };

  function drawAurora(ctx, w, h, t) {
    const bins = WS.smoothBins;
    const n = bins.length;
    // Frequency grid
    ctx.strokeStyle = 'rgba(148,163,184,0.06)';
    ctx.lineWidth = 1;
    ctx.font = '10px "SF Mono", Geist, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(148,163,184,0.35)';
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const x = (Math.log(f / 25) / Math.log(20000 / 25)) * w;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x + 3, h - 6);
    }

    // Three layered glowing ribbons with offset hues (aurora curtains)
    ctx.globalCompositeOperation = 'lighter';
    for (let layer = 2; layer >= 0; layer--) {
      const off = layer * 7;
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      const h0 = (WS.hue + layer * 40) % 360;
      grad.addColorStop(0, `hsla(${h0 + 190} 95% 60% / ${0.55 - layer * 0.12})`);
      grad.addColorStop(0.35, `hsla(${h0 + 260} 95% 62% / ${0.55 - layer * 0.12})`);
      grad.addColorStop(0.7, `hsla(${h0 + 320} 95% 62% / ${0.55 - layer * 0.12})`);
      grad.addColorStop(1, `hsla(${h0 + 30} 95% 60% / ${0.55 - layer * 0.12})`);
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * w;
        const wob = Math.sin(t * 1.3 + i * 0.09 + layer) * (2 + layer * 2);
        ctx.lineTo(x, dbToY(bins[i] - off, h) + wob + layer * 6);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const fill = ctx.createLinearGradient(0, 0, 0, h);
      fill.addColorStop(0, `hsla(${(h0 + 250) % 360} 90% 60% / ${0.30 - layer * 0.07})`);
      fill.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = grad;
      ctx.lineWidth = layer === 0 ? 2.2 : 1.2;
      ctx.shadowColor = `hsla(${(h0 + 280) % 360} 100% 65% / 0.9)`;
      ctx.shadowBlur = layer === 0 ? 18 : 8;
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // Peak-hold dots
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let i = 0; i < n; i += 2) {
      const x = (i / (n - 1)) * w;
      ctx.fillRect(x, dbToY(WS.peakBins[i], h) - 1, 2, 2);
    }

    // Waveform ribbon across the middle
    const wave = getWave(tmpWave, 0);
    const len = Math.min(wave.length, 1024);
    ctx.beginPath();
    const mid = h * 0.42;
    for (let i = 0; i < len; i++) {
      const x = (i / (len - 1)) * w;
      const y = mid + wave[i] * h * 0.28;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    const wg = ctx.createLinearGradient(0, 0, w, 0);
    wg.addColorStop(0, 'rgba(56,189,248,0)');
    wg.addColorStop(0.2, 'rgba(56,189,248,0.75)');
    wg.addColorStop(0.5, 'rgba(232,121,249,0.85)');
    wg.addColorStop(0.8, 'rgba(251,191,36,0.75)');
    wg.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.strokeStyle = wg;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = 'rgba(232,121,249,0.8)';
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'source-over';
  }

  function spectroColor(db) {
    const v = clamp((db + 100) / 95, 0, 1);
    // inferno-ish: black -> purple -> magenta -> orange -> yellow-white
    const hue = 260 + v * 160; // 260..420
    const light = 4 + v * 62;
    return `hsl(${hue % 360} 95% ${light}%)`;
  }

  function drawSpectrogram(ctx, w, h) {
    if (!WS.specCanvas || WS.specCanvas.height !== Math.round(h) || WS.specCanvas.width !== Math.round(w)) {
      WS.specCanvas = document.createElement('canvas');
      WS.specCanvas.width = Math.max(1, Math.round(w));
      WS.specCanvas.height = Math.max(1, Math.round(h));
    }
    const sc = WS.specCanvas;
    const sctx = sc.getContext('2d');
    // scroll left by 2 px
    sctx.drawImage(sc, -2, 0);
    const n = WS.smoothBins.length;
    const rowH = sc.height / n;
    for (let i = 0; i < n; i++) {
      sctx.fillStyle = spectroColor(WS.smoothBins[i]);
      sctx.fillRect(sc.width - 2, sc.height - (i + 1) * rowH, 2, rowH + 1);
    }
    ctx.drawImage(sc, 0, 0, w, h);
    ctx.fillStyle = 'rgba(226,232,240,0.5)';
    ctx.font = '10px "SF Mono", Geist, -apple-system, sans-serif';
    for (const f of [100, 1000, 10000]) {
      const y = h - (Math.log(f / 25) / Math.log(20000 / 25)) * h;
      ctx.fillText(f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`, 8, y);
    }
  }

  function drawWaveHero(ctx, w, h, t) {
    const l = getWave(tmpWave, 0);
    const r = getWave(tmpWave2, 1);
    const len = Math.min(l.length, 2048);
    const mid = h / 2;
    ctx.globalCompositeOperation = 'lighter';
    const draw = (arr, hue, sign) => {
      ctx.beginPath();
      ctx.moveTo(0, mid);
      for (let i = 0; i < len; i++) {
        const x = (i / (len - 1)) * w;
        ctx.lineTo(x, mid + sign * Math.abs(arr[i]) * h * 0.46);
      }
      ctx.lineTo(w, mid);
      const g = ctx.createLinearGradient(0, mid - h / 2, 0, mid + h / 2);
      g.addColorStop(0, `hsla(${hue} 95% 62% / 0.85)`);
      g.addColorStop(0.5, `hsla(${hue + 40} 95% 70% / 0.15)`);
      g.addColorStop(1, `hsla(${hue + 80} 95% 62% / 0.85)`);
      ctx.fillStyle = g;
      ctx.fill();
    };
    draw(l, (WS.hue + 190) % 360, -1);
    draw(r, (WS.hue + 300) % 360, 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawOrbit(ctx, w, h, t) {
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.22;
    const bins = WS.smoothBins;
    const n = bins.length;
    ctx.globalCompositeOperation = 'lighter';
    for (let ring = 0; ring < 2; ring++) {
      ctx.beginPath();
      for (let i = 0; i <= n * 2; i++) {
        const k = i < n ? i : 2 * n - i - 1;
        const a = (i / (n * 2)) * Math.PI * 2 + t * 0.15 * (ring ? -1 : 1);
        const mag = clamp((bins[clamp(k, 0, n - 1)] + 100) / 100, 0, 1);
        const rr = R + mag * R * (1.25 - ring * 0.4);
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 2.4);
      g.addColorStop(0, `hsla(${(WS.hue + 200 + ring * 90) % 360} 95% 60% / 0.0)`);
      g.addColorStop(0.5, `hsla(${(WS.hue + 260 + ring * 90) % 360} 95% 60% / 0.35)`);
      g.addColorStop(1, `hsla(${(WS.hue + 330 + ring * 90) % 360} 95% 60% / 0.05)`);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = `hsla(${(WS.hue + 280 + ring * 90) % 360} 100% 70% / 0.9)`;
      ctx.lineWidth = 1.5;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 16;
      ctx.stroke();
    }
    // Lissajous core
    const l = getWave(tmpWave, 0);
    const r = getWave(tmpWave2, 1);
    ctx.beginPath();
    for (let i = 0; i < 512; i++) {
      const x = cx + (l[i] - r[i]) * R * 0.9;
      const y = cy - (l[i] + r[i]) * R * 0.9;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1;
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ===================================================================
  // STEREO FIELD (vectorscope + correlation)
  // ===================================================================
  function drawVector() {
    const canvas = $('vectorCanvas');
    if (!canvas || !canvas.offsetParent) return;
    const { ctx, w, h } = API.prepCanvas(canvas);
    ctx.fillStyle = 'rgba(5,8,14,0.35)';
    ctx.fillRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.46;
    ctx.strokeStyle = 'rgba(148,163,184,0.12)';
    ctx.beginPath();
    ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
    ctx.moveTo(cx - R * 0.7, cy - R * 0.7); ctx.lineTo(cx + R * 0.7, cy + R * 0.7);
    ctx.moveTo(cx + R * 0.7, cy - R * 0.7); ctx.lineTo(cx - R * 0.7, cy + R * 0.7);
    ctx.stroke();
    const l = getWave(tmpWave, 0);
    const r = getWave(tmpWave2, 1);
    const len = Math.min(l.length, 1024);
    let pk = 1e-4;
    for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(l[i]), Math.abs(r[i]));
    // gentle auto-zoom so quiet material still fills the scope
    WS.vecZoom = (WS.vecZoom || 1) + (clamp(0.7 / pk, 1, 8) - (WS.vecZoom || 1)) * 0.05;
    const z = WS.vecZoom;
    let slr = 0, sll = 0, srr = 0;
    ctx.fillStyle = `hsla(${(WS.hue + 170) % 360} 95% 65% / 0.55)`;
    for (let i = 0; i < len; i++) {
      const a = l[i];
      const b = r[i];
      slr += a * b; sll += a * a; srr += b * b;
      const x = cx + (b - a) * 0.7071 * R * z;
      const y = cy - (a + b) * 0.7071 * R * z;
      ctx.fillRect(x, y, 1.4, 1.4);
    }
    const corr = sll > 1e-9 && srr > 1e-9 ? slr / Math.sqrt(sll * srr) : 1;
    WS.corr = (WS.corr ?? 1) + (corr - (WS.corr ?? 1)) * 0.1;
    // correlation bar
    const bx = 10, bw = w - 20, by = h - 10;
    ctx.fillStyle = 'rgba(148,163,184,0.15)';
    ctx.fillRect(bx, by, bw, 4);
    const px = bx + ((WS.corr + 1) / 2) * bw;
    ctx.fillStyle = WS.corr < 0 ? '#f43f5e' : (WS.corr < 0.3 ? '#f59e0b' : '#34d399');
    ctx.fillRect(px - 3, by - 2, 6, 8);
    const tag = $('corrTag');
    if (tag) tag.textContent = `CORR ${WS.corr >= 0 ? '+' : ''}${WS.corr.toFixed(2)}`;
  }

  // ===================================================================
  // LOUDNESS SECTION
  // ===================================================================
  const fmtL = (v) => (v <= -69.9 ? '--.-' : v.toFixed(1));

  function updateLoudness(now) {
    const r = API.TELEM.rack;
    if (!r) return;
    const target = normToLufs(rget(P.LOUD_TGT));
    const loudOn = rget(P.LOUD_ON) >= 0.5;
    if (now - WS.lastText > 120) {
      WS.lastText = now;
      $('lufsInt').textContent = fmtL(r[2]);
      $('lufsM').textContent = fmtL(r[0]);
      $('lufsS').textContent = fmtL(r[1]);
      $('lufsLra').textContent = r[3] > 0 ? r[3].toFixed(1) : '-.-';
      const tp = r[4];
      const tpEl = $('lufsTp');
      tpEl.textContent = tp <= -69.9 ? '--.-' : tp.toFixed(1);
      const ceilDb = -6 + 6 * rget(P.LOUD_CEIL);
      tpEl.classList.toggle('hot', tp > (loudOn ? ceilDb + 0.05 : -1));
      const big = $('lufsInt');
      const off = Math.abs(r[2] - target);
      big.classList.toggle('ok', loudOn && r[2] > -69 && off <= 1);
      big.classList.toggle('warn', loudOn && r[2] > -69 && off > 1);
      $('lufsStd').textContent = loudOn ? `TARGET ${target.toFixed(0)} · ${ceilDb.toFixed(1)} dBTP` : 'BS.1770-4 METER';
      const pill = $('rackPillLufs');
      if (pill) pill.textContent = r[1] > -69 ? `${r[1].toFixed(0)}` : '';
      $('rackPillLoud').classList.toggle('on', loudOn);
    }
    WS.lufsTick++;
    if (WS.lufsTick % 6 === 0) {
      WS.lufsHist.copyWithin(0, 1);
      WS.lufsHist[WS.lufsHist.length - 1] = r[0];
    }
    const canvas = $('lufsCanvas');
    if (!canvas || !canvas.offsetParent) return;
    const { ctx, w, h } = API.prepCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const y = (l) => h - clamp((l + 48) / 48, 0, 1) * h;
    // target band
    if (loudOn) {
      ctx.fillStyle = 'rgba(52,211,153,0.12)';
      ctx.fillRect(0, y(target + 1), w, y(target - 1) - y(target + 1));
      ctx.strokeStyle = 'rgba(52,211,153,0.6)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(0, y(target)); ctx.lineTo(w, y(target)); ctx.stroke();
      ctx.setLineDash([]);
    }
    const n = WS.lufsHist.length;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < n; i++) ctx.lineTo((i / (n - 1)) * w, y(WS.lufsHist[i]));
    ctx.lineTo(w, h);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(244,63,94,0.55)');
    g.addColorStop(0.3, 'rgba(251,191,36,0.45)');
    g.addColorStop(0.6, 'rgba(56,189,248,0.35)');
    g.addColorStop(1, 'rgba(56,189,248,0.02)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(226,232,240,0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const xx = (i / (n - 1)) * w;
      if (i === 0) ctx.moveTo(xx, y(WS.lufsHist[i])); else ctx.lineTo(xx, y(WS.lufsHist[i]));
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(148,163,184,0.5)';
    ctx.font = '9px "SF Mono", Geist, -apple-system, sans-serif';
    for (const l of [-12, -24, -36]) ctx.fillText(`${l}`, 3, y(l) - 2);
  }

  function buildLoudnessTargets() {
    const host = $('lufsTargets');
    host.innerHTML = '';
    for (const tg of TARGETS) {
      const b = document.createElement('button');
      b.className = 'lufs-target';
      b.textContent = tg.label;
      b.title = `${tg.lufs} LUFS · ${tg.tp} dBTP — ${tg.hint}`;
      b.dataset.lufs = tg.lufs;
      b.addEventListener('click', () => {
        const same = rget(P.LOUD_ON) >= 0.5 && Math.abs(normToLufs(rget(P.LOUD_TGT)) - tg.lufs) < 0.2;
        if (same) {
          rset(P.LOUD_ON, 0);
        } else {
          rset(P.LOUD_TGT, lufsToNorm(tg.lufs));
          rset(P.LOUD_CEIL, (tg.tp + 6) / 6);
          rset(P.LOUD_ON, 1);
        }
        syncRack();
      });
      host.appendChild(b);
    }
    $('lufsResetBtn').addEventListener('click', () => API.sendWorklet({ type: 'rackCmd', cmd: 3 }));
  }

  function syncTargets() {
    const on = rget(P.LOUD_ON) >= 0.5;
    const cur = normToLufs(rget(P.LOUD_TGT));
    document.querySelectorAll('.lufs-target').forEach((b) => {
      b.classList.toggle('active', on && Math.abs(Number(b.dataset.lufs) - cur) < 0.2);
    });
  }

  // ===================================================================
  // VOICE & REPAIR RACK UI
  // ===================================================================
  const MODULES = [
    {
      id: 'hpf', name: 'RUMBLE HPF', hue: 200, on: P.HPF_ON, desc: '12 dB/oct high-pass for rumble, handling noise & wind',
      knobs: [{ p: P.HPF_FREQ, label: 'FREQ', fmt: (v) => `${Math.round(20 * Math.pow(15, v))} Hz` }],
    },
    {
      id: 'hum', name: 'DE-HUM', hue: 30, on: P.HUM_ON, desc: 'Mains hum notch comb + harmonics',
      seg: { p: P.HUM_FREQ, opts: [['50 Hz', 0], ['60 Hz', 1]] },
      knobs: [{ p: P.HUM_AMT, label: 'DEPTH', fmt: (v) => `${2 + Math.round(v * 6)} harm` }],
    },
    {
      id: 'click', name: 'DE-CLICK', hue: 50, on: P.CLICK_ON, desc: 'Mouth clicks, crackle & pops → cubic repair',
      knobs: [{ p: P.CLICK_SENS, label: 'SENS', fmt: (v) => `${Math.round(v * 100)}%` }],
      stat: 'clicks',
    },
    {
      id: 'clip', name: 'DE-CLIP', hue: 0, on: P.CLIP_ON, desc: 'Rebuilds flat-topped peaks from overloaded recorders',
      knobs: [{ p: P.CLIP_THR, label: 'CLIP LVL', fmt: (v) => `${(20 * Math.log10(0.5 + v * 0.499)).toFixed(1)} dB` }],
      stat: 'clips',
    },
    {
      id: 'nr', name: 'SPECTRAL DENOISE', hue: 160, on: P.NR_ON, desc: 'STFT Wiener denoiser · adaptive or learned print',
      knobs: [
        { p: P.NR_AMT, label: 'REDUCE', fmt: (v) => `${Math.round(6 + v * 30)} dB` },
        { p: P.NR_SENS, label: 'SENS', fmt: (v) => `${Math.round(v * 100)}%` },
      ],
    },
    {
      id: 'plo', name: 'PLOSIVE TAMER', hue: 260, on: P.PLO_ON, desc: 'Dynamic low-cut on P/B pops & wind thumps',
      knobs: [{ p: P.PLO_AMT, label: 'AMOUNT', fmt: (v) => `${Math.round(v * 100)}%` }],
    },
    {
      id: 'ess', name: 'DE-ESSER', hue: 300, on: P.ESS_ON, desc: 'Split-band sibilance control',
      knobs: [
        { p: P.ESS_FREQ, label: 'FREQ', fmt: (v) => `${(3 * Math.pow(10 / 3, v)).toFixed(1)} kHz` },
        { p: P.ESS_AMT, label: 'AMOUNT', fmt: (v) => `${Math.round(v * 100)}%` },
      ],
    },
    {
      id: 'rider', name: 'VOICE RIDER', hue: 120, on: P.RIDER_ON, desc: 'VAD-gated auto fader before compression',
      knobs: [
        { p: P.RIDER_TGT, label: 'TARGET', fmt: (v) => `${(-36 + v * 24).toFixed(0)} dB` },
        { p: P.RIDER_RNG, label: 'RANGE', fmt: (v) => `±${(3 + v * 15).toFixed(0)} dB` },
      ],
    },
    {
      id: 'clar', name: 'CLARITY', hue: 185, on: P.CLAR_ON, desc: 'De-box 380 Hz · presence 3.2 kHz · air 10 kHz',
      knobs: [{ p: P.CLAR_AMT, label: 'AMOUNT', fmt: (v) => `${Math.round(v * 100)}%` }],
    },
    {
      id: 'vfx', name: 'WORLDIZER', hue: 330, on: null, desc: 'Phone, radio, walkie, megaphone, gramophone, wall',
      select: { p: P.VFX_MODE, opts: VFX },
      knobs: [{ p: P.VFX_MIX, label: 'MIX', fmt: (v) => `${Math.round(v * 100)}%` }],
    },
  ];

  function buildRack() {
    const host = $('repairModules');
    if (!host) return;
    host.innerHTML = '';
    for (const m of MODULES) {
      const card = document.createElement('div');
      card.className = 'rk-mod';
      card.style.setProperty('--h', m.hue);
      card.dataset.mod = m.id;
      const head = document.createElement('div');
      head.className = 'rk-head';
      const pwr = document.createElement('button');
      pwr.className = 'rk-pwr';
      pwr.title = `Enable ${m.name}`;
      const title = document.createElement('span');
      title.className = 'rk-name';
      title.textContent = m.name;
      const meter = document.createElement('span');
      meter.className = 'rk-meter';
      meter.id = `rkMeter-${m.id}`;
      head.append(pwr, title, meter);
      card.appendChild(head);
      const desc = document.createElement('div');
      desc.className = 'rk-desc';
      desc.textContent = m.desc;
      card.appendChild(desc);

      if (m.on !== null) {
        pwr.addEventListener('click', () => { rset(m.on, rget(m.on) >= 0.5 ? 0 : 1); syncRack(); });
        WS.rackToggles.set(m.id, () => rget(m.on) >= 0.5);
      } else {
        pwr.addEventListener('click', () => { rset(m.select.p, rget(m.select.p) > 0 ? 0 : 1 / 6); syncRack(); });
        WS.rackToggles.set(m.id, () => rget(m.select.p) > 0.01);
      }

      const ctrls = document.createElement('div');
      ctrls.className = 'rk-ctrls';
      if (m.seg) {
        const seg = document.createElement('div');
        seg.className = 'seg-group rk-seg';
        for (const [lbl, val] of m.seg.opts) {
          const b = document.createElement('button');
          b.className = 'seg-btn';
          b.textContent = lbl;
          b.dataset.val = val;
          b.addEventListener('click', () => { rset(m.seg.p, val); syncRack(); });
          seg.appendChild(b);
        }
        seg.dataset.param = m.seg.p;
        ctrls.appendChild(seg);
      }
      if (m.select) {
        const sel = document.createElement('select');
        sel.className = 'pedal-select rk-select';
        sel.dataset.param = m.select.p;
        m.select.opts.forEach((o, i) => {
          const opt = document.createElement('option');
          opt.value = String(i / (m.select.opts.length - 1));
          opt.textContent = o;
          sel.appendChild(opt);
        });
        sel.addEventListener('change', () => { rset(m.select.p, Number(sel.value)); syncRack(); });
        ctrls.appendChild(sel);
      }
      const knobs = document.createElement('div');
      knobs.className = 'rk-knobs';
      for (const k of m.knobs) {
        API.createKnob(knobs, {
          slot: RACK, param: k.p, label: k.label, fmt: k.fmt,
          color: `hsl(${m.hue} 90% 62%)`, size: 'sm', defaultVal: API.RACK_DEFAULTS[k.p],
        });
      }
      ctrls.appendChild(knobs);
      card.appendChild(ctrls);
      host.appendChild(card);
    }

    // Loudness module (full width)
    const loud = document.createElement('div');
    loud.className = 'rk-mod rk-wide';
    loud.style.setProperty('--h', 140);
    loud.dataset.mod = 'loud';
    loud.innerHTML = `<div class="rk-head"><button class="rk-pwr" title="Enable loudness normaliser"></button><span class="rk-name">LOUDNESS NORMALISER · TRUE-PEAK CEILING</span><span class="rk-meter" id="rkMeter-loud"></span></div>
      <div class="rk-desc">Rides output gain to the delivery target (short-term BS.1770) with a look-ahead ceiling. Runs after the whole chain.</div>`;
    const lctrls = document.createElement('div');
    lctrls.className = 'rk-ctrls';
    const lk = document.createElement('div');
    lk.className = 'rk-knobs';
    API.createKnob(lk, { slot: RACK, param: P.LOUD_TGT, label: 'TARGET', fmt: (v) => `${normToLufs(v).toFixed(1)} LUFS`, color: 'hsl(140 80% 55%)', size: 'sm', defaultVal: 0.5 });
    API.createKnob(lk, { slot: RACK, param: P.LOUD_CEIL, label: 'CEILING', fmt: (v) => `${(-6 + 6 * v).toFixed(1)} dBTP`, color: 'hsl(0 85% 62%)', size: 'sm', defaultVal: 0.833 });
    lctrls.appendChild(lk);
    loud.appendChild(lctrls);
    loud.querySelector('.rk-pwr').addEventListener('click', () => { rset(P.LOUD_ON, rget(P.LOUD_ON) >= 0.5 ? 0 : 1); syncRack(); });
    WS.rackToggles.set('loud', () => rget(P.LOUD_ON) >= 0.5);
    host.appendChild(loud);

    // Quick actions
    const quick = $('repairQuick');
    const mk = (label, title, fn, cls = '') => {
      const b = document.createElement('button');
      b.className = `wt-btn ${cls}`;
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      quick.appendChild(b);
    };
    mk('VOICE CLEANUP', 'Enable a sensible dialogue chain on top of the current rig', () => {
      [[P.HPF_ON, 1], [P.HPF_FREQ, 0.512], [P.NR_ON, 1], [P.PLO_ON, 1], [P.ESS_ON, 1], [P.RIDER_ON, 1], [P.CLAR_ON, 1], [P.LOUD_ON, 1], [P.LOUD_TGT, lufsToNorm(-16)]]
        .forEach(([p, v]) => rset(p, v));
      syncRack();
    }, 'wt-autotune');
    mk('ALL OFF', 'Bypass every repair module', () => {
      for (const m of MODULES) { if (m.on !== null) rset(m.on, 0); else rset(m.select.p, 0); }
      rset(P.LOUD_ON, 0);
      syncRack();
    });

    $('nrLearnBtn').addEventListener('click', () => {
      if (rget(P.NR_ON) < 0.5) rset(P.NR_ON, 1);
      API.sendWorklet({ type: 'rackCmd', cmd: 1 });
      syncRack();
    });
    $('nrAdaptBtn').addEventListener('click', () => API.sendWorklet({ type: 'rackCmd', cmd: 2 }));
  }

  function syncRack() {
    if (!API) return;
    let anyOn = false;
    document.querySelectorAll('.rk-mod').forEach((card) => {
      const fn = WS.rackToggles.get(card.dataset.mod);
      const on = fn ? fn() : false;
      if (on && card.dataset.mod !== 'loud') anyOn = true;
      card.classList.toggle('on', on);
    });
    document.querySelectorAll('.rk-seg').forEach((seg) => {
      const v = rget(Number(seg.dataset.param));
      seg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', Math.abs(Number(b.dataset.val) - v) < 0.26));
    });
    document.querySelectorAll('.rk-select').forEach((sel) => {
      const v = rget(Number(sel.dataset.param));
      let best = sel.options[0];
      for (const o of sel.options) if (Math.abs(Number(o.value) - v) < Math.abs(Number(best.value) - v)) best = o;
      sel.value = best.value;
    });
    const pill = $('rackPillRepair');
    if (pill) pill.classList.toggle('on', anyOn);
    const lp = $('rackPillLoud');
    if (lp) lp.classList.toggle('on', rget(P.LOUD_ON) >= 0.5);
    syncTargets();
  }

  function drawNrPrint() {
    const canvas = $('nrCanvas');
    if (!canvas || !canvas.offsetParent) return;
    const { ctx, w, h } = API.prepCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const r = API.TELEM.rack;
    const S = 16, B = 64;
    const y = (db) => h - clamp((db + 110) / 100, 0, 1) * (h - 14);
    ctx.strokeStyle = 'rgba(148,163,184,0.08)';
    for (const f of [100, 1000, 10000]) {
      const x = (Math.log(f / 30) / Math.log(20000 / 30)) * w;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      ctx.fillStyle = 'rgba(148,163,184,0.45)';
      ctx.font = '9px "SF Mono", Geist, -apple-system, sans-serif';
      ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x + 3, h - 3);
    }
    if (!r || r.length < S + 3 * B) return;
    const nrOn = rget(P.NR_ON) >= 0.5;
    const bw = w / B;
    // input spectrum bars
    for (let i = 0; i < B; i++) {
      const v = r[S + 2 * B + i];
      const top = y(v);
      const g = ctx.createLinearGradient(0, top, 0, h);
      g.addColorStop(0, `hsla(${190 + i * 2} 90% 62% / 0.75)`);
      g.addColorStop(1, `hsla(${190 + i * 2} 90% 40% / 0.08)`);
      ctx.fillStyle = g;
      ctx.fillRect(i * bw + 1, top, bw - 2, h - top);
    }
    if (!nrOn) {
      ctx.fillStyle = 'rgba(148,163,184,0.6)';
      ctx.font = '11px "SF Mono", Geist, -apple-system, sans-serif';
      ctx.fillText('Enable SPECTRAL DENOISE to see the noise print', 12, 20);
      return;
    }
    // noise print
    ctx.beginPath();
    for (let i = 0; i < B; i++) {
      const x = i * bw + bw / 2;
      const yy = y(r[S + i]);
      if (i === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.shadowColor = '#f59e0b';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
    // reduction mask (top-down, red = removed)
    for (let i = 0; i < B; i++) {
      const g = clamp(-r[S + B + i] / 40, 0, 1);
      ctx.fillStyle = `rgba(244,63,94,${0.15 + g * 0.6})`;
      ctx.fillRect(i * bw + 1, 0, bw - 2, g * h * 0.35);
    }
    ctx.fillStyle = 'rgba(244,63,94,0.85)';
    ctx.font = '9px "SF Mono", Geist, -apple-system, sans-serif';
    ctx.fillText('REMOVED ▼', 6, 11);
    ctx.fillStyle = '#f59e0b';
    ctx.fillText('NOISE PRINT ─', w - 84, 11);
  }

  function updateActivity() {
    const r = API.TELEM.rack;
    const host = $('actList');
    if (!host) return;
    if (!host.dataset.built) {
      host.dataset.built = '1';
      const rows = [
        ['nr', 'DENOISE', 'dB'], ['ess', 'DE-ESS', 'dB'], ['plo', 'PLOSIVE', 'dB'],
        ['rider', 'RIDER', 'dB'], ['vad', 'VOICE', ''], ['loud', 'LOUD GAIN', 'dB'],
      ];
      for (const [id, label] of rows) {
        const d = document.createElement('div');
        d.className = 'act-row';
        d.innerHTML = `<span>${label}</span><i><b id="act-${id}"></b></i><em id="actv-${id}">—</em>`;
        host.appendChild(d);
      }
      const c = document.createElement('div');
      c.className = 'act-counts';
      c.innerHTML = '<span>CLICKS <b id="actClicks">0</b></span><span>CLIP SAMPLES <b id="actClips">0</b></span><span>LATENCY <b id="actLat">0</b></span>';
      host.appendChild(c);
    }
    if (!r) return;
    const setBar = (id, frac, txt, signed = false) => {
      const b = $(`act-${id}`);
      if (!b) return;
      if (signed) {
        const f = clamp(frac, -1, 1);
        b.style.left = f >= 0 ? '50%' : `${50 + f * 50}%`;
        b.style.width = `${Math.abs(f) * 50}%`;
      } else {
        b.style.left = '0';
        b.style.width = `${clamp(frac, 0, 1) * 100}%`;
      }
      $(`actv-${id}`).textContent = txt;
    };
    setBar('nr', -r[6] / 30, `${r[6].toFixed(1)}`);
    setBar('ess', -r[7] / 15, `${r[7].toFixed(1)}`);
    setBar('plo', -r[8] / 15, `${r[8].toFixed(1)}`);
    setBar('rider', r[9] / 18, `${r[9] >= 0 ? '+' : ''}${r[9].toFixed(1)}`, true);
    setBar('vad', r[10], r[10] > 0.5 ? 'SPEECH' : '—');
    setBar('loud', r[13] / 24, `${r[13] >= 0 ? '+' : ''}${r[13].toFixed(1)}`, true);
    $('actClicks').textContent = String(Math.round(r[11]));
    $('actClips').textContent = String(Math.round(r[12]));
    const sr = (API.getAudio().ctx && API.getAudio().ctx.sampleRate) || 48000;
    $('actLat').textContent = `${((r[15] / sr) * 1000).toFixed(1)} ms`;
    const st = $('nrStateTag');
    if (st) {
      st.textContent = ['ADAPTIVE', 'LEARNING…', 'LEARNED PRINT'][r[14] | 0] || 'ADAPTIVE';
      st.classList.toggle('red', (r[14] | 0) === 1);
    }
    // per-module header meters
    const meter = (id, txt) => { const el = $(`rkMeter-${id}`); if (el) el.textContent = txt; };
    meter('nr', rget(P.NR_ON) >= 0.5 ? `${r[6].toFixed(1)} dB` : '');
    meter('ess', rget(P.ESS_ON) >= 0.5 ? `${r[7].toFixed(1)} dB` : '');
    meter('plo', rget(P.PLO_ON) >= 0.5 ? `${r[8].toFixed(1)} dB` : '');
    meter('rider', rget(P.RIDER_ON) >= 0.5 ? `${r[9] >= 0 ? '+' : ''}${r[9].toFixed(1)} dB` : '');
    meter('click', rget(P.CLICK_ON) >= 0.5 ? `${Math.round(r[11])}` : '');
    meter('clip', rget(P.CLIP_ON) >= 0.5 ? `${Math.round(r[12])}` : '');
    meter('loud', rget(P.LOUD_ON) >= 0.5 ? `${r[13] >= 0 ? '+' : ''}${r[13].toFixed(1)} dB` : '');
    const act = $('rackPillAct');
    if (act) act.textContent = rget(P.NR_ON) >= 0.5 ? `${r[6].toFixed(0)}` : '';
  }

  // ===================================================================
  // AUDIO FILE PLAYER & EXPORT
  // ===================================================================
  async function loadAudioFile(file) {
    await API.initAudioEngine();
    const { ctx } = API.getAudio();
    if (!ctx) return;
    const status = $('heroFileName');
    $('heroFile').hidden = false;
    status.textContent = `Decoding ${file.name}…`;
    try {
      const buf = await ctx.decodeAudioData(await file.arrayBuffer());
      const l = buf.getChannelData(0).slice();
      const r = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : l.slice();
      WS.file = { name: file.name, l, r, duration: buf.duration, sr: buf.sampleRate, peaks: computePeaks(l, r, 600) };
      API.sendWorklet({ type: 'fileBuffer', l: l.slice(), r: r.slice() });
      API.setSource(8);
      status.textContent = `${file.name}`;
      $('wsExportBtn').disabled = false;
      drawFileOverview();
      if (!API.STATE.playing) $('playBtn').click();
    } catch (err) {
      status.textContent = `Could not decode ${file.name}: ${err.message || err}`;
    }
  }

  function computePeaks(l, r, n) {
    const out = new Float32Array(n);
    const step = Math.max(1, Math.floor(l.length / n));
    for (let i = 0; i < n; i++) {
      let m = 0;
      const a = i * step;
      for (let k = a; k < a + step && k < l.length; k += 4) m = Math.max(m, Math.abs(l[k]), Math.abs(r[k]));
      out[i] = m;
    }
    return out;
  }

  function drawFileOverview() {
    const c = $('heroFileWave');
    if (!c || !WS.file) return;
    const { ctx, w, h } = API.prepCanvas(c);
    ctx.clearRect(0, 0, w, h);
    const p = WS.file.peaks;
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#38bdf8'); g.addColorStop(0.5, '#e879f9'); g.addColorStop(1, '#fbbf24');
    ctx.fillStyle = g;
    for (let i = 0; i < p.length; i++) {
      const x = (i / p.length) * w;
      const v = Math.sqrt(p[i]) * h * 0.48;
      ctx.fillRect(x, h / 2 - v, Math.max(1, w / p.length - 0.5), v * 2);
    }
  }

  function updateFileHead() {
    if (!WS.file) return;
    const pos = API.TELEM.filePos;
    if (typeof pos !== 'number' || pos < 0) return;
    $('heroFileHead').style.left = `${pos * 100}%`;
    const cur = pos * WS.file.duration;
    const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    $('heroFileTime').textContent = `${fmt(cur)} / ${fmt(WS.file.duration)}`;
  }

  function encodeWav24(chans, sr) {
    const n = chans[0].length;
    const nc = chans.length;
    const bytes = 44 + n * nc * 3;
    const buf = new ArrayBuffer(bytes);
    const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, bytes - 8, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 3, true); v.setUint16(32, nc * 3, true); v.setUint16(34, 24, true);
    str(36, 'data'); v.setUint32(40, n * nc * 3, true);
    let o = 44;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nc; c++) {
        const s = Math.max(-1, Math.min(1, chans[c][i]));
        const x = Math.round(s * 8388607);
        v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255);
        o += 3;
      }
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  async function exportProcessed() {
    if (!WS.file) return;
    const btn = $('wsExportBtn');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'RENDERING…';
    try {
      const sr = WS.file.sr >= 44100 ? WS.file.sr : 48000;
      // Pre-roll 2 s so the noise tracker / loudness rider settle, plus latency tail.
      const pre = Math.round(sr * 2);
      const tail = 2048 + 512;
      const srcL = resample(WS.file.l, WS.file.sr, sr);
      const srcR = resample(WS.file.r, WS.file.sr, sr);
      const len = srcL.length;
      const fileL = new Float32Array(pre + len + tail);
      const fileR = new Float32Array(pre + len + tail);
      // Pre-roll with the first 2 s (reflected) so adaptive stages warm up on real material
      for (let i = 0; i < pre; i++) { fileL[i] = srcL[Math.min(len - 1, pre - i)] * 1; fileR[i] = srcR[Math.min(len - 1, pre - i)]; }
      fileL.set(srcL, pre);
      fileR.set(srcR, pre);
      const off = new OfflineAudioContext(2, fileL.length, sr);
      const wasmBytes = await (await fetch('volt_rt.wasm')).arrayBuffer();
      const wasmModule = await WebAssembly.compile(wasmBytes);
      await off.audioWorklet.addModule('volt-worklet.js');
      const msgs = [];
      for (let s = 0; s < 13; s++) {
        if (s < 11) msgs.push({ type: 'bypass', slot: s, bypassed: !!API.STATE.bypass[s] });
        const ps = API.STATE.params[s] || {};
        for (const k of Object.keys(ps)) {
          msgs.push(s === 12 ? { type: 'rackParam', param: Number(k), value: ps[k] } : { type: 'param', slot: s, param: Number(k), value: ps[k] });
        }
      }
      const node = new AudioWorkletNode(off, 'volt-processor', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        processorOptions: { sync: true, wasmModule, fileL, fileR, source: 8, playing: true, initMessages: msgs },
      });
      let latency = 0;
      node.port.onmessage = (e) => { if (e.data && e.data.rack) latency = e.data.rack[15] | 0; };
      node.connect(off.destination);
      const rendered = await off.startRendering();
      if (!latency) {
        latency = (rget(P.CLICK_ON) >= 0.5 || rget(P.CLIP_ON) >= 0.5 ? 256 : 0) + (rget(P.NR_ON) >= 0.5 ? 1024 : 0) + (rget(P.LOUD_ON) >= 0.5 ? 96 : 0);
      }
      // Refine with a cross-correlation search so chain latency (IR, oversampling…) is removed too.
      latency = refineLatency(fileL, rendered.getChannelData(0), pre, latency);
      const start = pre + latency;
      const outL = rendered.getChannelData(0).slice(start, start + len);
      const outR = rendered.getChannelData(1).slice(start, start + len);
      const blob = encodeWav24([outL, outR], sr);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = WS.file.name.replace(/\.[^.]+$/, '') + ' (VRIL).wav';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      btn.textContent = 'EXPORTED ✓';
    } catch (err) {
      console.error(err);
      btn.textContent = 'EXPORT FAILED';
    }
    setTimeout(() => { btn.textContent = label; btn.disabled = false; }, 1800);
  }

  function refineLatency(src, out, pre, guess) {
    const a = pre + Math.floor(Math.min(src.length - pre, 48000 * 4) * 0.25);
    const span = Math.min(24000, src.length - a - 8192);
    if (span < 2048) return guess;
    const corr = (lag) => {
      let s = 0;
      for (let i = a; i < a + span; i += 2) s += src[i] * (out[i + lag] || 0);
      return s;
    };
    let best = guess;
    let bestV = -Infinity;
    for (let lag = 0; lag <= 6144; lag += 4) {
      const v = corr(lag);
      if (v > bestV) { bestV = v; best = lag; }
    }
    for (let lag = Math.max(0, best - 4); lag <= best + 4; lag++) {
      const v = corr(lag);
      if (v > bestV) { bestV = v; best = lag; }
    }
    // trust the measurement only if it is clearly correlated
    let e = 0;
    for (let i = a; i < a + span; i += 2) e += src[i] * src[i];
    return bestV > 0.05 * e ? best : guess;
  }

  function resample(x, from, to) {
    if (from === to) return x;
    const ratio = from / to;
    const n = Math.floor(x.length / ratio);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * ratio;
      const k = Math.floor(p);
      const f = p - k;
      y[i] = (x[k] || 0) * (1 - f) + (x[k + 1] || 0) * f;
    }
    return y;
  }

  function wireFileUi() {
    const input = $('wsAudioFileInput');
    $('wsLoadAudioBtn').addEventListener('click', () => input.click());
    input.addEventListener('change', () => { if (input.files[0]) loadAudioFile(input.files[0]); input.value = ''; });
    $('wsExportBtn').addEventListener('click', exportProcessed);
    const drop = $('heroDrop');
    let depth = 0;
    const isAudio = (e) => e.dataTransfer && Array.from(e.dataTransfer.items || []).some((i) => i.kind === 'file');
    window.addEventListener('dragenter', (e) => { if (!isAudio(e)) return; depth++; drop.classList.add('show'); });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) drop.classList.remove('show'); });
    window.addEventListener('dragover', (e) => { if (isAudio(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      depth = 0;
      drop.classList.remove('show');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      // Let the dedicated drop zones (NAM / IR / THR) handle their own formats
      if (e.target.closest && e.target.closest('.drop-zone')) return;
      if (/\.(nam|aidax|json|thrl6p)$/i.test(f.name)) return;
      if (f.type.startsWith('audio/') || /\.(wav|mp3|flac|m4a|ogg|aac|aif|aiff)$/i.test(f.name)) {
        e.preventDefault();
        loadAudioFile(f);
      }
    });
    $('heroFileBar').addEventListener('click', (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      API.sendWorklet({ type: 'fileSeek', pos: clamp((e.clientX - rect.left) / rect.width, 0, 1) });
    });
    const src = $('sourceSelect');
    src.addEventListener('change', () => {
      if (Number(src.value) === 8 && !WS.file) input.click();
    });
  }

  // ===================================================================
  // LIBRARY SIDEBAR & HERO HUD
  // ===================================================================
  function wireLibrary() {
    document.querySelectorAll('.lib-scope[data-scope]').forEach((b) => {
      b.addEventListener('click', () => {
        API.STATE.deckFilter.scope = b.dataset.scope;
        document.querySelectorAll('.lib-scope[data-scope]').forEach((x) => x.classList.toggle('active', x === b));
        API.renderPresetDeckGrid();
      });
    });
    const collapse = $('libCollapseBtn');
    if (collapse) collapse.addEventListener('click', () => document.body.classList.toggle('browser-collapsed'));
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag)) {
        e.preventDefault();
        const deckBtn = $('openPresetDeckBtn');
        if (deckBtn) deckBtn.click();
      }
    });
    document.querySelectorAll('.hero-mode').forEach((b) => {
      b.addEventListener('click', () => {
        WS.heroMode = b.dataset.mode;
        document.querySelectorAll('.hero-mode').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    document.querySelectorAll('.rack-pill').forEach((p) => p.addEventListener('click', () => API.switchView('repair')));
  }

  function onPreset(p) {
    if ($('heroName')) {
      $('heroName').textContent = p.name;
      $('heroGenre').textContent = `${p.genre} · ${p.category}`;
      $('heroDevice').textContent = p.device || '';
    }
    document.querySelectorAll('.lib-row').forEach((row) => {
      const on = Number(row.dataset.idx) === API?.STATE.presetIndex;
      row.classList.toggle('active', on);
      if (on && document.activeElement !== row) row.scrollIntoView({ block: 'nearest' });
    });
    syncRack();
  }

  // ===================================================================
  // FRAME
  // ===================================================================
  function frame(now) {
    if (!API) return;
    drawHero(now);
    drawVector();
    updateLoudness(now);
    updateActivity();
    if (API.STATE.activeView === 'repair' || API.STATE.activeView === 'all') drawNrPrint();
    updateFileHead();
  }

  // Fill level for the thick faders (CSS var drives the coloured part of the track)
  function syncFaders() {
    document.querySelectorAll('input[type="range"]').forEach((el) => {
      const min = Number(el.min || 0);
      const max = Number(el.max || 100);
      const f = ((Number(el.value) - min) / (max - min || 1)) * 100;
      el.style.setProperty('--fill', `${f.toFixed(1)}%`);
    });
  }

  function init() {
    API = window.VRIL_API;
    if (!API) return;
    document.addEventListener('input', (e) => { if (e.target && e.target.type === 'range') syncFaders(); });
    setInterval(syncFaders, 400);
    syncFaders();
    buildRack();
    buildLoudnessTargets();
    wireFileUi();
    wireLibrary();
    const cur = API.getPresets()[API.STATE.presetIndex];
    if (cur) onPreset(cur);
    syncRack();
    window.addEventListener('resize', () => drawFileOverview());
  }

  window.VRIL_WS = { frame, onPreset, syncRack };
  document.addEventListener('DOMContentLoaded', () => setTimeout(init, 0));
})();
