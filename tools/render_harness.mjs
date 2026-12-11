#!/usr/bin/env node
// VRIL offline render + listening-metrics harness.
//
// Renders bank presets through the exact same path the Studio uses:
//   volt-worklet.js TestSignalGen  ->  volt_rt.wasm  ->  output
// with presets applied the way studio.js applies them (JS defaults, then patch,
// activeSlots -> bypass, wear/master -> slot 11).
//
// Usage:
//   node tools/render_harness.mjs [--filter text] [--source N] [--seconds S]
//        [--wav outdir] [--json out.json] [--wasm path] [--sort harsh|peak|name]
//
// Metrics per preset (output relative to the dry source where noted):
//   peak     dBFS sample peak (WebAudio clips at 0 dBFS)
//   clip%    share of samples at |x| >= 0.999
//   rms      dBFS
//   tilt     (output 2.5-8 kHz energy vs 150-1500 Hz) minus the same ratio for the dry source, dB.
//            Large positive = chain adds brightness/fizz ("harsh").
//   fizz     same idea for 6-12 kHz vs 150-1500 Hz
//   ihd      inharmonic/HF hash estimate: share of energy above 8 kHz, dB
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUDIO = path.join(ROOT, 'docs/vril-studio');

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : d;
};
const flag = (k) => args.includes(k);
const SR = 48000;
const SECONDS = parseFloat(opt('--seconds', '6'));
const FILTER = opt('--filter', '');
const SOURCE_OVERRIDE = opt('--source', null);
const WAV_DIR = opt('--wav', null);
const JSON_OUT = opt('--json', null);
const WASM = opt('--wasm', path.join(STUDIO, 'volt_rt.wasm'));
const SORT = opt('--sort', 'harsh');
const LIMIT = parseInt(opt('--limit', '0'), 10);

// ---------- deterministic Math.random ----------
function seedRandom(seed) {
  let s = seed >>> 0;
  Math.random = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// ---------- load TestSignalGen from the real worklet ----------
const workletSrc = fs.readFileSync(path.join(STUDIO, 'volt-worklet.js'), 'utf8');
const ctx = {
  sampleRate: SR,
  Math, Float32Array, Array, Uint8Array, WebAssembly, console,
  AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {}, onmessage: null }; } },
  registerProcessor() {},
};
vm.createContext(ctx);
vm.runInContext(workletSrc + '\nthis.TestSignalGen = TestSignalGen;', ctx);
const TestSignalGen = ctx.TestSignalGen;

// ---------- studio defaults ----------
const studioSrc = fs.readFileSync(path.join(STUDIO, 'studio.js'), 'utf8');
const defStart = studioSrc.indexOf('function createDefaultParams()');
let depth = 0, defEnd = -1;
for (let i = studioSrc.indexOf('{', defStart); i < studioSrc.length; i++) {
  if (studioSrc[i] === '{') depth++;
  else if (studioSrc[i] === '}') { depth--; if (depth === 0) { defEnd = i + 1; break; } }
}
// Include any constants declared just above createDefaultParams (e.g. RACK_DEFAULTS).
const preStart = studioSrc.lastIndexOf('// ==================== PARAMETER STATE', defStart);
const defBlock = studioSrc.slice(preStart >= 0 ? preStart : defStart, defEnd);
const createDefaultParams = new Function(defBlock + '\nreturn createDefaultParams;')();

// ---------- preset bank ----------
const bankCtx = { window: {} };
vm.createContext(bankCtx);
vm.runInContext(fs.readFileSync(opt('--bank', path.join(STUDIO, 'presets_bank.js')), 'utf8'), bankCtx);
const BANK = bankCtx.window.VRIL_PRESET_BANK;

function presetState(p) {
  const params = createDefaultParams();
  let bypass;
  if (flag('--legacy-ui')) {
    // Reproduce the pre-fix studio.js loader (ignored activeSlots / wear / master)
    bypass = Array.isArray(p.bypass) ? p.bypass.slice(0, 11).map((v) => (v ? 1 : 0)) : [1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0];
    const patch = p.patch || p.params || {};
    for (const k of Object.keys(patch)) Object.assign(params[Number(k)], patch[k]);
    return { params, bypass };
  }
  if (Array.isArray(p.bypass)) bypass = p.bypass.slice(0, 11).map((v) => (v ? 1 : 0));
  else if (Array.isArray(p.activeSlots)) {
    bypass = Array(11).fill(1);
    for (const s of p.activeSlots) if (s >= 0 && s < 11) bypass[s] = 0;
  } else bypass = [1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0];
  const patch = p.patch || p.params || {};
  for (const k of Object.keys(patch)) Object.assign(params[Number(k)], patch[k]);
  const only = opt('--only-slots', null);
  if (only !== null) {
    bypass = Array(11).fill(1);
    for (const t of only.split(',').filter(Boolean)) bypass[Number(t)] = 0;
  }
  if (typeof p.wear === 'number') params[11][0] = p.wear;
  if (typeof p.master === 'number') params[11][1] = p.master;
  return { params, bypass };
}

function pickSource(p) {
  if (SOURCE_OVERRIDE !== null) return parseInt(SOURCE_OVERRIDE, 10);
  if (typeof p.source === 'number') return p.source;
  const g = (p.genre || '') + ' ' + (p.category || '') + ' ' + (p.name || '');
  if (/Metal|90s|Classic Rock|grunge/i.test(g)) return 2;
  if (/New Wave/i.test(g)) return 3;
  if (/Blues|Jazz|Acoustic/i.test(g)) return 4;
  if (/Compressor|Mastering|Dynamic EQ/i.test(g)) return 7;
  if (/Club|Techno/i.test(g)) return 6;
  if (/Bass/i.test(g)) return 6;
  return 1;
}

// ---------- wasm ----------
const wasmBytes = fs.readFileSync(WASM);
const wasmModule = new WebAssembly.Module(wasmBytes);

function render(p, masterOverride = null) {
  seedRandom(0x5eed1234);
  const inst = new WebAssembly.Instance(wasmModule, {});
  const e = inst.exports;
  e.volt_init(SR);
  if (p.capture) {
    // Artist-rig presets load a bundled NAM capture, as the Studio does
    const idx = JSON.parse(fs.readFileSync(path.join(STUDIO, 'nam/index.json'), 'utf8'));
    const m = idx.models.find((x) => x.id === p.capture);
    if (!m) throw new Error(`unknown capture ${p.capture}`);
    const u8 = fs.readFileSync(path.join(STUDIO, 'nam', m.file));
    const ptr = e.volt_alloc(u8.length);
    new Uint8Array(e.memory.buffer, ptr, u8.length).set(u8);
    e.volt_load_neural_model(ptr, u8.length);
    if (e.volt_free) e.volt_free(ptr, u8.length);
  }
  const st = presetState(p);
  if (masterOverride !== null) st.params[11][1] = masterOverride;
  for (let s = 0; s < 12; s++) {
    if (s < 11) e.volt_set_bypass(s, st.bypass[s] ? 1 : 0);
    for (const k of Object.keys(st.params[s])) e.volt_set_param(s, Number(k), +st.params[s][k]);
  }
  const gen = new TestSignalGen(SR);
  gen.setSource(pickSource(p));
  gen.setPlaying(true);
  const N = Math.floor(SR * SECONDS);
  const inL = new Float32Array(N), inR = new Float32Array(N);
  const outL = new Float32Array(N), outR = new Float32Array(N);
  const B = 128;
  for (let pos = 0; pos < N; pos += B) {
    const n = Math.min(B, N - pos);
    const buf = e.memory.buffer;
    const iL = new Float32Array(buf, e.volt_in_l_ptr(), B);
    const iR = new Float32Array(buf, e.volt_in_r_ptr(), B);
    gen.fill(iL, iR, n);
    inL.set(iL.subarray(0, n), pos);
    inR.set(iR.subarray(0, n), pos);
    e.volt_process(n);
    const b2 = e.memory.buffer;
    outL.set(new Float32Array(b2, e.volt_out_l_ptr(), B).subarray(0, n), pos);
    outR.set(new Float32Array(b2, e.volt_out_r_ptr(), B).subarray(0, n), pos);
  }
  return { inL, inR, outL, outR };
}

// ---------- analysis ----------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
const NFFT = 4096;
const HANN = Float32Array.from({ length: NFFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT));
function psd(x) {
  const acc = new Float64Array(NFFT / 2);
  let frames = 0;
  const start = Math.floor(SR * 0.5); // skip warm-up
  for (let pos = start; pos + NFFT <= x.length; pos += NFFT / 2) {
    const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
    for (let i = 0; i < NFFT; i++) re[i] = x[pos + i] * HANN[i];
    fft(re, im);
    for (let k = 0; k < NFFT / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  for (let k = 0; k < acc.length; k++) acc[k] /= Math.max(1, frames);
  return acc;
}
const bandE = (P, lo, hi) => {
  let s = 1e-20;
  const k0 = Math.floor((lo * NFFT) / SR), k1 = Math.ceil((hi * NFFT) / SR);
  for (let k = k0; k <= k1 && k < P.length; k++) s += P[k];
  return s;
};
const db = (x) => 10 * Math.log10(x);
function analyze(r) {
  const mono = (a, b) => Float32Array.from(a, (v, i) => 0.5 * (v + b[i]));
  const out = mono(r.outL, r.outR), inp = mono(r.inL, r.inR);
  let peak = 0, clip = 0, ss = 0, nonfinite = 0;
  for (const ch of [r.outL, r.outR]) for (const v of ch) {
    if (!Number.isFinite(v)) { nonfinite++; continue; }
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) clip++;
    ss += v * v;
  }
  const n = r.outL.length * 2;
  const Po = psd(out), Pi = psd(inp);
  const ratio = (P, lo, hi) => db(bandE(P, lo, hi) / bandE(P, 150, 1500));
  const tilt = ratio(Po, 2500, 8000) - ratio(Pi, 2500, 8000);
  const fizz = ratio(Po, 6000, 12000) - ratio(Pi, 6000, 12000);
  const hf = db(bandE(Po, 8000, 20000) / bandE(Po, 20, 20000));
  const bands = [[40, 120], [120, 400], [400, 1200], [1200, 3000], [3000, 6000], [6000, 12000], [12000, 20000]]
    .map(([lo, hi]) => +(db(bandE(Po, lo, hi)) - db(bandE(Po, 20, 20000))).toFixed(1));
  return {
    peak: +(20 * Math.log10(peak + 1e-12)).toFixed(2),
    clipPct: +((100 * clip) / n).toFixed(3),
    rms: +(10 * Math.log10(ss / n + 1e-20)).toFixed(2),
    tilt: +tilt.toFixed(2),
    fizz: +fizz.toFixed(2),
    hf: +hf.toFixed(2),
    bands,
    nonfinite,
  };
}

// ITU-R BS.1770 K-weighting (48 kHz coefficients), ungated mean-square loudness in LUFS-ish units.
function kWeightedLoudness(L, R) {
  const stages = [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621],
  ];
  const start = Math.floor(SR * 0.5);
  let acc = 0, n = 0;
  for (const x of [L, R]) {
    const st = stages.map(() => [0, 0]);
    for (let i = 0; i < x.length; i++) {
      let v = x[i];
      for (let k = 0; k < 2; k++) {
        const [b0, b1, b2, a1, a2] = stages[k];
        const z = st[k];
        const y = b0 * v + z[0];
        z[0] = b1 * v - a1 * y + z[1];
        z[1] = b2 * v - a2 * y;
        v = y;
      }
      if (i >= start) { acc += v * v; n++; }
    }
  }
  return -0.691 + 10 * Math.log10(acc / Math.max(1, n) * 2 + 1e-20);
}

function writeWav(file, L, R) {
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), 46 + i * 4);
  }
  fs.writeFileSync(file, buf);
}

// ---------- level matching ----------
const LEVEL = flag('--level');
const LEVEL_OUT = opt('--levels-json', path.join(ROOT, 'tools/preset_levels.json'));
function targetLufs(p) {
  if (/Mastering/i.test(p.genre) || /Mastering/i.test(p.name)) return -14;
  return -18;
}
function levelPreset(p) {
  const st = presetState(p);
  let master = st.params[11][1];
  let last = null;
  for (let it = 0; it < 4; it++) {
    const r = render(p, master);
    const lu = kWeightedLoudness(r.outL, r.outR);
    last = lu;
    if (!Number.isFinite(lu) || lu < -90) break;
    const delta = targetLufs(p) - lu;
    if (Math.abs(delta) < 0.25) break;
    const db = Math.max(-24, Math.min(24, (master - 0.5) * 48 + delta));
    master = Math.round((db / 48 + 0.5) * 10000) / 10000;
  }
  return { master, lufs: last };
}

// ---------- main ----------
let list = BANK.map((p, i) => ({ p, i }));
if (FILTER) {
  const re = new RegExp(FILTER, 'i');
  list = list.filter(({ p }) => re.test(`${p.id} ${p.name} ${p.genre} ${p.category}`));
}
if (LIMIT > 0) list = list.slice(0, LIMIT);
if (WAV_DIR) fs.mkdirSync(WAV_DIR, { recursive: true });

if (LEVEL) {
  const levels = fs.existsSync(LEVEL_OUT) ? JSON.parse(fs.readFileSync(LEVEL_OUT, 'utf8')) : {};
  for (const { p } of list) {
    const { master, lufs } = levelPreset(p);
    levels[p.id] = master;
    p.master = master;
    console.log(`${p.id.padEnd(48)} master ${master.toFixed(4)}  ~${lufs.toFixed(1)} LUFS`);
  }
  fs.writeFileSync(LEVEL_OUT, JSON.stringify(levels, null, 1) + '\n');
  // Rewrite presets_bank.js in place, preserving its header.
  const bankPath = path.join(STUDIO, 'presets_bank.js');
  const src = fs.readFileSync(bankPath, 'utf8');
  const head = src.slice(0, src.indexOf('window.VRIL_PRESET_BANK = ') + 'window.VRIL_PRESET_BANK = '.length);
  fs.writeFileSync(bankPath, head + JSON.stringify(BANK, null, 2) + ';\n');
  console.log(`Level-matched ${list.length} presets -> ${bankPath}`);
  process.exit(0);
}

const results = [];
for (const { p, i } of list) {
  const r = render(p);
  const m = analyze(r);
  results.push({ idx: i, id: p.id, name: p.name, genre: p.genre, category: p.category, source: pickSource(p), ...m });
  if (WAV_DIR) writeWav(path.join(WAV_DIR, `${String(i).padStart(3, '0')}-${p.id}.wav`), r.outL, r.outR);
}
const harshScore = (r) => Math.max(0, r.tilt) + Math.max(0, r.fizz) * 0.5 + r.clipPct * 20 + Math.max(0, r.peak) * 3;
for (const r of results) r.harsh = +harshScore(r).toFixed(2);
if (SORT === 'harsh') results.sort((a, b) => b.harsh - a.harsh);
else if (SORT === 'peak') results.sort((a, b) => b.peak - a.peak);

const pad = (s, n) => String(s).padEnd(n).slice(0, n);
console.log(pad('idx', 4), pad('name', 42), pad('src', 3), pad('peak', 7), pad('clip%', 7), pad('rms', 7), pad('tilt', 7), pad('fizz', 7), pad('harsh', 6));
for (const r of results) {
  console.log(pad(r.idx, 4), pad(r.name, 42), pad(r.source, 3), pad(r.peak, 7), pad(r.clipPct, 7), pad(r.rms, 7), pad(r.tilt, 7), pad(r.fizz, 7), pad(r.harsh, 6));
}
const agg = (k) => results.reduce((s, r) => s + r[k], 0) / Math.max(1, results.length);
console.log(`\n${results.length} presets | clipping presets: ${results.filter((r) => r.clipPct > 0.01).length} | mean tilt ${agg('tilt').toFixed(2)} dB | mean fizz ${agg('fizz').toFixed(2)} dB | mean rms ${agg('rms').toFixed(2)} dBFS`);
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(results, null, 1));
