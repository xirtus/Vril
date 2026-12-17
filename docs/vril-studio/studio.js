/**
 * VRIL Studio — TONEX / Arturia / THR-II Diegetic Deck & 360+ Genre Preset Browser.
 * Pure ES6 + Canvas2D + WebAudio API + Rust/WASM AudioWorklet. Zero external dependencies.
 */
(() => {
  'use strict';

  // ==================== CONSTANTS & FORMATTERS ====================
  const BAND_COLORS = [
    '#f43f5e', '#f59e0b', '#10b981', '#06b6d4',
    '#3b82f6', '#8b5cf6', '#ec4899', '#eab308',
  ];

  const BAND_FREQS = [40, 110, 280, 750, 1800, 4200, 8500, 14000];
  const USER_PRESETS_STORAGE_KEY = 'vril_user_presets_v1';

  const TARGET_PROFILES = {
    funk_disco: {
      label: 'Funk / Disco Crisp (Daft Punk)',
      bands8: [-2.5, 1.5, -2.0, -0.5, 2.2, 3.8, 3.0, 2.0],
      targetRmsDb: -13.5,
    },
    new_wave: {
      label: 'New Wave Tight Comb (Talking Heads)',
      bands8: [-4.0, -0.5, -1.8, 1.4, 3.2, 3.6, 2.2, 0.8],
      targetRmsDb: -14.0,
    },
    metal_scoop: {
      label: 'Metal Modern Scoop',
      bands8: [-3.0, 3.2, 0.8, -3.6, 0.6, 4.2, 2.4, -1.5],
      targetRmsDb: -12.5,
    },
    classic_rock: {
      label: 'Classic Rock Mid-Push',
      bands8: [-2.5, 1.6, 1.2, 2.8, 3.4, 2.0, 0.4, -1.2],
      targetRmsDb: -13.5,
    },
    tweed_blues: {
      label: 'Vintage Tweed Blues',
      bands8: [-3.2, 2.2, 2.4, 2.6, 1.8, 0.5, -1.8, -3.5],
      targetRmsDb: -14.5,
    },
    alt_90s: {
      label: '90s Alternative Wall',
      bands8: [-1.8, 2.6, 1.5, -1.2, 1.8, 3.0, 1.2, -0.8],
      targetRmsDb: -13.0,
    },
    jazz_warm: {
      label: 'Jazz Warm Hollowbody',
      bands8: [-2.0, 2.4, 2.8, 1.2, -0.4, -2.2, -3.6, -4.5],
      targetRmsDb: -15.5,
    },
    club_techno: {
      label: 'Club / Techno Sub Punch',
      bands8: [4.8, 3.6, -1.5, -1.8, 0.8, 2.4, 3.2, 2.2],
      targetRmsDb: -12.0,
    },
    broadcast_vocal: {
      label: 'Broadcast Vocal Presence',
      bands8: [-6.0, 1.8, -2.4, 0.4, 2.6, 3.8, 2.8, 1.4],
      targetRmsDb: -14.0,
    },
    mastering_balanced: {
      label: 'Mastering Balanced (-14 LUFS)',
      bands8: [0.6, 1.2, -0.4, -0.2, 0.6, 1.2, 1.5, 1.0],
      targetRmsDb: -14.0,
    },
  };

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const normToLogFreq = (n, fMin = 20, fMax = 20000) => fMin * Math.pow(fMax / fMin, clamp(n, 0, 1));
  const logFreqToNorm = (f, fMin = 20, fMax = 20000) => clamp(Math.log(Math.max(f, fMin) / fMin) / Math.log(fMax / fMin), 0, 1);

  const fmtPct = (v) => `${Math.round(v * 100)}%`;
  const fmtDb = (min, max) => (v) => `${lerp(min, max, v) >= 0 ? '+' : ''}${lerp(min, max, v).toFixed(1)} dB`;
  const fmtFreq = (min = 20, max = 20000) => (v) => {
    const hz = normToLogFreq(v, min, max);
    return hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${Math.round(hz)} Hz`;
  };
  const fmtMs = (min, max) => (v) => `${lerp(min, max, v).toFixed(v < 0.2 ? 1 : 0)} ms`;
  const fmtHz = (min, max) => (v) => `${lerp(min, max, v).toFixed(2)} Hz`;
  const fmtQ = (v) => `${(0.25 * Math.pow(64, v)).toFixed(2)}`;
  const fmtRatio = (v) => `${(1.5 * Math.pow(20 / 1.5, v)).toFixed(1)}:1`;
  // Readouts that follow the engine's exponential tapers (so the number matches what you hear)
  const fmtMsLog = (min, max) => (v) => {
    const ms = min * Math.pow(max / min, clamp(v, 0, 1));
    return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(ms < 10 ? 1 : 0)} ms`;
  };
  const fmtHzLog = (min, max) => (v) => `${(min * Math.pow(max / min, clamp(v, 0, 1))).toFixed(2)} Hz`;

  function hzToNote(hz) {
    if (hz < 16) return '--';
    const midi = Math.round(69 + 12 * Math.log2(hz / 440));
    const name = NOTE_NAMES[((midi % 12) + 12) % 12];
    const oct = Math.floor(midi / 12) - 1;
    return `${name}${oct}`;
  }

  // ==================== PARAMETER STATE & PRESETS ====================
  // Slot 12 = Voice & Restoration rack (restore.rs). Index map mirrors restore::P_* constants.
  const RACK_DEFAULTS = {
    0: 0, 1: 0.35, 2: 0, 3: 0, 4: 0.5, 5: 0, 6: 0.5, 7: 0, 8: 0.85, 9: 0, 10: 0.5, 11: 0.5,
    12: 0, 13: 0.5, 14: 0, 15: 0.4, 16: 0.5, 17: 0, 18: 0.55, 19: 0.5, 20: 0, 21: 0.5,
    22: 0, 23: 1.0, 24: 0, 25: 0.5, 26: 0.833,
  };

  function createDefaultParams() {
    const p = Array.from({ length: 15 }, () => ({}));
    p[14] = {0:0,1:0.6,2:0,3:0.5,4:0.5,5:0.5,6:0,7:0.32,8:0.36,9:0.2,10:0.28,11:0.72,12:0.25};
    p[13] = {0:0,1:0.45,2:0.4,3:0.5,4:0.35,5:0.65,6:0.5};
    p[12] = { ...RACK_DEFAULTS };
    // Slot 0: NoiseGate
    p[0] = { 0: 0.28, 1: 0.12, 2: 0.35, 3: 0.85 };
    // Slot 1: PedalDrive
    p[1] = { 0: 0.0, 1: 0.48, 2: 0.56, 3: 0.68, 4: 1.0 };
    // Slot 2: TubeAmp
    p[2] = { 0: 1 / 7, 1: 0.52, 2: 0.55, 3: 0.52, 4: 0.62, 5: 0.58, 6: 0.32, 7: 0.68 };
    // Slot 3: NeuralAmp
    p[3] = { 0: 0.25, 1: 0.52, 2: 0.65, 3: 0.52, 4: 0.5, 5: 0.56, 6: 0.5, 7: 1.0 };
    // Slot 4: CabIr
    p[4] = { 0: 0.0, 1: 0.35, 2: 0.14, 3: 0.78, 4: 0.18, 5: 1.0 };
    // Slot 5: StudioCompressor
    p[5] = {
      0: 0.0, 1: 0.45, 2: 0.35, 3: 0.28, 4: 0.42, 5: 0.52,
      6: 0.52, 7: 1.0, 8: 0.0, 9: 1.0, 10: 0.22, 11: 0.54, 12: 0.58,
    };
    // Slot 6: DynamicEq (8 bands: 3 + b*8 + {0:on,1:type,2:freq,3:gain,4:q,5:dyn,6:thresh,7:place})
    p[6] = { 0: 0.0, 1: 0.0, 2: 0.5 };
    const defaultBands = [
      // [on, type, freqNorm, gainNorm(0.5=0dB), qNorm, dynNorm(0.5=0dB), thresh, place]
      [1, 0.5,   0.10, 0.50, 0.30, 0.50, 0.50, 0.0],  // Band 1: 40Hz Low Cut
      [1, 0.167, 0.22, 0.57, 0.32, 0.42, 0.55, 0.0],  // Band 2: 110Hz Warm Low Shelf
      [1, 0.0,   0.38, 0.44, 0.45, 0.35, 0.50, 0.0],  // Band 3: 320Hz Mud Dynamic Cut
      [1, 0.0,   0.54, 0.55, 0.40, 0.56, 0.50, 0.0],  // Band 4: 1.1kHz Presence
      [1, 0.0,   0.71, 0.58, 0.42, 0.38, 0.52, 0.0],  // Band 5: 3.6kHz Bite / De-harsh
      [1, 0.333, 0.85, 0.60, 0.30, 0.54, 0.55, 0.0],  // Band 6: 9.5kHz Air Shelf
      [0, 0.0,   0.62, 0.50, 0.50, 0.50, 0.50, 0.25], // Band 7: Mid optional
      [0, 0.667, 0.94, 0.50, 0.30, 0.50, 0.50, 0.0],  // Band 8: High Cut optional
    ];
    for (let b = 0; b < 8; b++) {
      const base = 3 + b * 8;
      for (let k = 0; k < 8; k++) p[6][base + k] = defaultBands[b][k];
    }
    // Slot 7: BbdFlanger
    p[7] = { 0: 0.24, 1: 0.52, 2: 0.45, 3: 0.48, 4: 0.0, 5: 0.72, 6: 0.18, 7: 0.45, 8: 0.55 };
    // Slot 8: ModRack
    p[8] = { 0: 0.0, 1: 0.32, 2: 0.48, 3: 0.30, 4: 0.62, 5: 0.75, 6: 0.40 };
    // Slot 9: TapeEcho
    p[9] = { 0: 0.667, 1: 0.44, 2: 0.46, 3: 0.28, 4: 0.42, 5: 0.58, 6: 1.0, 7: 0.34 };
    // Slot 10: StudioReverb
    p[10] = { 0: 0.0, 1: 0.52, 2: 0.18, 3: 0.45, 4: 0.64, 5: 0.25, 6: 0.28 };
    // Slot 11: Global
    p[11] = { 0: 0.08, 1: 0.5 }; // wear, master (0.5 = 0 dB)
    return p;
  }

  const FALLBACK_PRESETS = [
    {
      name: 'Daft Punk Discovery Jet Flanger',
      genre: 'Funk / Disco',
      category: 'Flangers & Mod',
      device: '512-Stage BBD Jet Flanger · Clean Twin',
      desc: 'Classic Discovery-era through-zero BBD jet-plane comb sweep on bright 16th-note disco funk guitar.',
      source: 1,
      view: 'pedals',
      bypass: [1, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0],
      patch: {
        2: { 0: 0.5, 1: 0.24, 2: 0.52, 3: 0.54, 4: 0.68, 5: 0.66, 6: 0.18, 7: 0.72 },
        4: { 0: 0.333, 1: 0.32, 2: 0.16, 3: 0.86, 4: 0.14 },
        5: { 0: 0.25, 1: 0.44, 2: 0.42, 3: 0.18, 4: 0.35, 6: 0.56, 7: 0.85 },
        7: { 0: 0.18, 1: 0.86, 2: 0.42, 3: 0.78, 4: 1.0, 5: 0.92, 6: 0.24, 7: 0.74 },
        9: { 0: 0.5, 1: 0.38, 2: 0.28, 7: 0.16 },
        10: { 0: 0.25, 1: 0.38, 6: 0.18 },
      },
    },
    {
      name: 'Talking Heads Remain in Light BL-20',
      genre: 'New Wave',
      category: 'Flangers & Mod',
      device: 'Bel BF-20 Stereo BBD Flanger · Clean Twin',
      desc: 'Crisp Talking Heads / Adrian Belew rhythmic stereo BBD flanger with tight opto compression and studio plate.',
      source: 1,
      view: 'pedals',
      bypass: [1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0],
      patch: {
        2: { 0: 0.5, 1: 0.28, 2: 0.48, 3: 0.58, 4: 0.72, 5: 0.68, 6: 0.22, 7: 0.70 },
        4: { 0: 0.333, 1: 0.28, 2: 0.18, 3: 0.88, 4: 0.16 },
        5: { 0: 0.5, 1: 0.46, 2: 0.36, 7: 0.80 },
        7: { 0: 0.31, 1: 0.74, 2: 0.52, 3: 0.68, 4: 1.0, 5: 0.88, 6: 0.32, 7: 0.66 },
        8: { 0: 0.0, 1: 0.28, 2: 0.42, 6: 0.26 },
        9: { 0: 0.667, 1: 0.34, 2: 0.32, 7: 0.18 },
        10: { 0: 0.25, 1: 0.44, 6: 0.22 },
      },
    },
    {
      name: 'Modern Metal NAM Rig',
      genre: 'Metal',
      category: 'Combo Rigs',
      device: 'Recto Neural Capture · 4x12 V30 · TS Boost',
      desc: 'Tight palm-muted high-gain neural capture pushed by a Tube Screamer boost and fast optical gate.',
      source: 2,
      view: 'amp',
      bypass: [0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 0],
      patch: {
        0: { 0: 0.42, 3: 0.95 },
        1: { 0: 0.0, 1: 0.32, 2: 0.68, 3: 0.78 },
        3: { 0: 0.25, 1: 0.64, 2: 0.68, 3: 0.54, 4: 0.46, 5: 0.64 },
        4: { 0: 0.0, 1: 0.28, 2: 0.18, 3: 0.72, 4: 0.12 },
        5: { 0: 0.75, 1: 0.52, 2: 0.42, 6: 0.55 },
        10: { 0: 1.0, 1: 0.28, 6: 0.14 },
      },
    },
    {
      name: 'Vintage Tweed Blues',
      genre: 'Blues',
      category: 'THR-II Amps',
      device: '5E3 Tweed Tube Amp · Klon · Spring Tank',
      desc: 'Warm sagging Class-A Tweed breakup with transparent Klon push and dripping spring reverb.',
      source: 4,
      view: 'amp',
      bypass: [1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0],
      patch: {
        1: { 0: 0.25, 1: 0.42, 2: 0.52, 3: 0.72 },
        2: { 0: 0.0, 1: 0.56, 2: 0.58, 3: 0.62, 4: 0.54, 6: 0.52 },
        4: { 0: 0.5, 1: 0.42, 2: 0.12, 3: 0.68, 4: 0.28 },
        5: { 0: 0.5, 1: 0.48, 5: 0.54 },
        9: { 0: 0.0, 1: 0.32, 2: 0.28, 7: 0.22 },
        10: { 0: 0.5, 1: 0.46, 6: 0.26 },
      },
    },
    {
      name: 'Pulsar Bus Glue',
      genre: 'Mastering',
      category: 'Compressors',
      device: 'VM-COMP Vari-Mu · Iron Dynamic EQ',
      desc: 'Silky tube Vari-Mu drum and mix bus glue with sidechain high-pass punch.',
      source: 5,
      view: 'comp',
      bypass: [1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1],
      patch: {
        5: { 0: 0.0, 1: 0.38, 2: 0.36, 3: 0.34, 4: 0.45, 5: 0.62, 6: 0.58, 7: 0.85, 8: 0.0, 10: 0.28, 12: 0.62 },
        6: { 0: 1.0 },
      },
    },
    {
      name: 'Pro-Q Mastering Polish',
      genre: 'Mastering',
      category: 'Dynamic EQ',
      device: 'Pro-Q 4 Mid/Side Pultec · VCA Glue',
      desc: 'Surgical Mid/Side dynamic EQ curve with airy Pultec top end and gentle VCA bus leveling.',
      source: 7,
      view: 'proq',
      bypass: [1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1],
      patch: {
        5: { 0: 0.75, 1: 0.56, 2: 0.22, 7: 0.75 },
        6: { 0: 0.5, 1: 1.0, 2: 0.54 },
      },
    },
    {
      name: 'Dub Tape Echo Chamber',
      genre: 'Dub / Reggae',
      category: 'Echo & Reverb',
      device: 'RE-201 3-Head Tape Echo · 24-Phaser · Spring',
      desc: 'Self-oscillating multi-head tape echo with warm wow/flutter and cavernous spring reverb.',
      source: 1,
      view: 'pedals',
      bypass: [1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0],
      patch: {
        8: { 0: 0.25, 1: 0.18, 2: 0.55, 6: 0.35 },
        9: { 0: 1.0, 1: 0.58, 2: 0.76, 3: 0.58, 4: 0.68, 5: 0.44, 6: 1.0, 7: 0.64 },
        10: { 0: 0.5, 1: 0.62, 6: 0.38 },
      },
    },
    {
      name: 'Boutique Clean Jazz',
      genre: 'Jazz',
      category: 'THR-II Amps',
      device: 'Blackface Clean Twin · 2x12 Open · Opto',
      desc: 'Warm, articulate archtop clean tone with subtle BBD chorus and studio hall.',
      source: 4,
      view: 'amp',
      bypass: [1, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0],
      patch: {
        2: { 0: 0.5, 1: 0.28, 2: 0.62, 3: 0.54, 4: 0.46, 6: 0.25 },
        4: { 0: 0.333, 1: 0.52, 3: 0.64, 4: 0.32 },
        5: { 0: 0.5, 1: 0.52, 2: 0.26, 7: 0.75 },
        8: { 0: 0.0, 1: 0.22, 2: 0.32, 6: 0.24 },
        10: { 0: 0.0, 1: 0.54, 6: 0.32 },
      },
    },
  ];

  const GENRE_FILTERS = [
    'All', 'New Wave', 'Funk / Disco', '90s Alternative', 'Metal', 'Classic Rock',
    'Blues', 'Jazz', 'Club / Techno', 'Dub / Reggae', 'Acoustic / Classical', 'Bass', 'Mastering',
    'Podcast / Voice', 'Film / Post', 'Game Audio',
  ];

  const CATEGORY_FILTERS = [
    'All', 'User Tuned', 'Combo Rigs', 'Artist Rigs', 'THR-II Amps', 'Flangers & Mod',
    'Pedals & Drives', 'Compressors', 'Dynamic EQ', 'Echo & Reverb', 'Voice & Repair', 'Worldizer',
  ];

  function loadUserPresetsFromStorage() {
    try {
      const raw = window.localStorage && window.localStorage.getItem(USER_PRESETS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveUserPresetsToStorage(list) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(USER_PRESETS_STORAGE_KEY, JSON.stringify(list));
      }
    } catch (err) {
      console.warn('Could not persist user presets:', err);
    }
  }

  function loadPresetBank() {
    const raw =
      window.VRIL_PRESETS ||
      window.VRIL_PRESET_BANK ||
      window.PRESETS_BANK ||
      window.PRESET_BANK ||
      window.VRIL_BANK;
    const bankArr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.presets) ? raw.presets : FALLBACK_PRESETS);
    const userArr = loadUserPresetsFromStorage();
    const voiceArr = Array.isArray(window.VRIL_VOICE_PRESETS) ? window.VRIL_VOICE_PRESETS : [];
    const arr = [...userArr, ...bankArr, ...voiceArr];
    return arr.map((p, idx) => {
      // Bank presets declare `activeSlots`; legacy/user presets carry a `bypass` array.
      let bypassArr;
      if (Array.isArray(p.bypass) && p.bypass.length >= 11) {
        bypassArr = p.bypass.slice(0, 11).map((v) => (v ? 1 : 0));
      } else if (Array.isArray(p.activeSlots)) {
        bypassArr = Array(11).fill(1);
        for (const s of p.activeSlots) {
          const si = Number(s);
          if (si >= 0 && si < 11) bypassArr[si] = 0;
        }
      } else {
        bypassArr = [1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0];
      }
      // Fold top-level wear / master (autotuned output level) into the global slot 11 patch.
      const basePatch = p.patch || p.params || {};
      const patch = {};
      for (const k of Object.keys(basePatch)) patch[k] = { ...basePatch[k] };
      if (typeof p.wear === 'number' || typeof p.master === 'number') {
        patch[11] = { ...(patch[11] || {}) };
        if (typeof p.wear === 'number') patch[11][0] = p.wear;
        if (typeof p.master === 'number') patch[11][1] = p.master;
      }
      return {
        index: idx,
        name: p.name || p.title || `VRIL Preset ${idx + 1}`,
        genre: p.genre || 'Combo Rigs',
        category: p.category || p.cat || 'Combo Rigs',
        device: p.device || p.amp || p.model || p.rig || 'VRIL Modular Chain',
        desc: p.desc || p.description || '',
        source: p.source !== undefined ? p.source : (p.testSource !== undefined ? p.testSource : undefined),
        view: p.view || undefined,
        capture: p.capture || undefined,
        bypass: bypassArr,
        patch,
        userTuned: Boolean(p.userTuned),
      };
    });
  }

  let PRESETS = loadPresetBank();

  // ==================== APP STATE ====================
  const STATE = {
    params: createDefaultParams(),
    bypass: [0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0], // slots 0..10 (1 = bypassed)
    activeView: 'all',
    selectedBand: 2, // 0..7
    showEqFft: true,
    presetIndex: 0,
    source: 1,
    playing: false,
    abSlot: 'A',
    snapshots: { A: null, B: null },
    engineMode: 'standby', // 'standby' | 'wasm' | 'preview'
    fftFrozen: false,
    analyzerLayout: 'split',
    deckFilter: {
      scope: 'all',
      genre: 'All',
      category: 'All',
      query: '',
    },
    customPresetTitle: null,
    waveTuner: {
      profile: 'off',
      capturedBins128: null,
      capturedBands8: null,
      capturedLabel: 'Captured Reference',
      capturedRmsDb: -14.0,
      animRaf: null,
    },
    modSlots: [
      { on: true,  src: 'lfo1', rate: 0.32, depth: 0.26, target: '7:2', val: 0 }, // BBD Flanger Manual
      { on: true,  src: 'env',  rate: 0.45, depth: 0.22, target: '6:21', val: 0 }, // Pro-Q Band 3 Freq
      { on: false, src: 'lfo2', rate: 0.22, depth: -0.18, target: '9:1', val: 0 }, // Tape Echo Time
      { on: false, src: 'lfo3', rate: 0.55, depth: 0.20, target: '2:1', val: 0 }, // Tube Amp Gain
    ],
  };

  function cloneStateSnapshot() {
    return {
      params: STATE.params.map((obj) => ({ ...obj })),
      bypass: [...STATE.bypass],
    };
  }
  STATE.snapshots.A = cloneStateSnapshot();
  STATE.snapshots.B = cloneStateSnapshot();

  // Telemetry buffer matching volt_rt.wasm layout (970 floats)
  const TELEM = {
    raw: new Float32Array(970),
    vuL: 0,
    vuR: 0,
    grSmooth: 0,
    inPkL: 0, inPkR: 0, outPkL: 0, outPkR: 0,
    outRmsL: 0, outRmsR: 0,
    lastMetricsHudMs: 0,
    fftInstant: new Float32Array(128).fill(-88),
    fftPeak: new Float32Array(128).fill(-88),
    fftAvg: new Float32Array(128).fill(-88),
    fftPre: new Float32Array(128).fill(-88),
    waterfall: Array.from({ length: 34 }, () => new Float32Array(64).fill(-88)),
    wfCounter: 0,
    lastWasmTelemMs: 0,
  };

  // Knob UI registry: key "slot:param" -> Array<updateFn>
  const KNOB_BINDINGS = new Map();

  // ==================== AUDIO ENGINE (WASM WORKLET + GRACEFUL PREVIEW) ====================
  let audioCtx = null;
  let workletNode = null;
  let micStream = null;
  let micSource = null;
  let previewNodes = null;

  function setStatus(mode, label) {
    STATE.engineMode = mode;
    const pill = document.getElementById('engineStatus');
    const txt = document.getElementById('engineStatusText');
    pill.classList.remove('wasm', 'preview');
    if (mode === 'wasm') pill.classList.add('wasm');
    if (mode === 'preview') pill.classList.add('preview');
    txt.textContent = label;
  }

  function sendWorklet(msg, transfer) {
    if (workletNode && workletNode.port) {
      if (transfer) workletNode.port.postMessage(msg, transfer);
      else workletNode.port.postMessage(msg);
    }
  }

  async function initAudioEngine() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx({ latencyHint: 'interactive' });

    // Try loading real Rust/WASM AudioWorklet
    try {
      const resp = await fetch('volt_rt.wasm');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const wasmBytes = await resp.arrayBuffer();
      await audioCtx.audioWorklet.addModule('volt-worklet.js');

      workletNode = new AudioWorkletNode(audioCtx, 'volt-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { wasmBytes, preset: 0 },
      });

      workletNode.port.onmessage = (e) => {
        const msg = e.data;
        if (!msg) return;
        if (msg.type === 'ready') {
          setStatus('wasm', `WASM RT ${Math.round(msg.sampleRate / 1000)}kHz`);
          syncAllParamsToWorklet();
          sendWorklet({ type: 'source', source: STATE.source });
          sendWorklet({ type: 'playing', playing: STATE.playing });
        } else if (msg.type === 'telemetry' && msg.data) {
          TELEM.raw.set(msg.data);
          if (msg.rack) {
            if (!TELEM.rack || TELEM.rack.length !== msg.rack.length) TELEM.rack = new Float32Array(msg.rack.length);
            TELEM.rack.set(msg.rack);
          }
          TELEM.filePos = msg.filePos;
          TELEM.stagePressure = msg.stagePressure || 0;
          TELEM.forge = msg.forge || null;
          TELEM.stageRt60 = msg.rt60 || 0;
          TELEM.postRms = msg.postRms || 0;
          TELEM.lastWasmTelemMs = performance.now();
        } else if (msg.type === 'neuralLoaded') {
          const badgeMeta = document.getElementById('neuralModelMeta');
          if (msg.ok) {
            badgeMeta.textContent = `Loaded into WASM RT (${(msg.bytesLen / 1024).toFixed(1)} KB)`;
          } else {
            badgeMeta.textContent = `Load error: ${msg.error || 'invalid format'}`;
          }
        } else if (msg.type === 'cabIrLoaded') {
          const cabMeta = document.getElementById('cabIrMeta');
          if (msg.ok) {
            cabMeta.textContent = `${msg.name} · Loaded (${(msg.bytesLen / 1024).toFixed(1)} KB)`;
          } else {
            cabMeta.textContent = `IR Load error: ${msg.error || 'invalid WAV'}`;
          }
        } else if (msg.type === 'error') {
          console.warn('VRIL worklet error, switching to preview mode:', msg.message);
          startPreviewFallback();
        }
      };

      workletNode.connect(audioCtx.destination);
      if (STATE.source === 0) await connectMicIfNeeded();
    } catch (err) {
      console.info('VRIL WASM unavailable (likely file:// or unbuilt wasm). Using interactive Preview Mode:', err.message);
      startPreviewFallback();
    }
  }

  async function connectMicIfNeeded() {
    if (!audioCtx || !workletNode || STATE.source !== 0) return;
    if (micSource) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      micSource = audioCtx.createMediaStreamSource(micStream);
      micSource.connect(workletNode);
    } catch (err) {
      console.warn('Mic access denied/unavailable:', err.message);
    }
  }

  function startPreviewFallback() {
    setStatus('preview', 'PREVIEW MODE');
    if (!audioCtx || previewNodes) return;
    // Lightweight WebAudio chord/pulse preview synthesizer so Play button still produces pleasant studio audio
    const masterGain = audioCtx.createGain();
    masterGain.gain.value = STATE.playing ? 0.16 : 0.0;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;
    filter.Q.value = 1.4;
    filter.connect(masterGain);
    masterGain.connect(audioCtx.destination);

    const freqs = [110, 164.81, 220, 277.18, 329.63];
    const oscs = freqs.map((f, i) => {
      const o = audioCtx.createOscillator();
      o.type = i % 2 === 0 ? 'sawtooth' : 'triangle';
      o.frequency.value = f * (1 + (i - 2) * 0.002);
      const g = audioCtx.createGain();
      g.gain.value = 0.16;
      o.connect(g);
      g.connect(filter);
      o.start();
      return o;
    });

    previewNodes = { masterGain, filter, oscs };
  }

  function updatePreviewAudio() {
    if (!previewNodes || !audioCtx) return;
    const targetGain = STATE.playing ? (0.08 + (STATE.params[11][1] || 0.72) * 0.16) : 0.0;
    previewNodes.masterGain.gain.setTargetAtTime(targetGain, audioCtx.currentTime, 0.04);
    const bright = 450 + (STATE.params[2][4] || 0.5) * 3200;
    previewNodes.filter.frequency.setTargetAtTime(bright, audioCtx.currentTime, 0.05);
  }

  function syncAllParamsToWorklet() {
    if (!workletNode) return;
    for (let s = 0; s < 15; s++) {
      if (s < 11) sendWorklet({ type: 'bypass', slot: s, bypassed: !!STATE.bypass[s] });
      const slotParams = STATE.params[s] || {};
      for (const k of Object.keys(slotParams)) {
        if (s === 12) sendWorklet({ type: 'rackParam', param: Number(k), value: slotParams[k] });
        else sendWorklet({ type: 'param', slot: s, param: Number(k), value: slotParams[k] });
      }
    }
  }

  function setParam(slot, param, value, fromMod = false) {
    const v = clamp(value, 0, 1);
    if (!fromMod) {
      STATE.params[slot][param] = v;
    }
    if (slot === 12) sendWorklet({ type: 'rackParam', param, value: v });
    else sendWorklet({ type: 'param', slot, param, value: v });
    updatePreviewAudio();

    if (!fromMod) {
      const fns = KNOB_BINDINGS.get(`${slot}:${param}`);
      if (fns) {
        for (const fn of fns) fn(v);
      }
    }
  }

  function setBypass(slot, bypassed) {
    STATE.bypass[slot] = bypassed ? 1 : 0;
    sendWorklet({ type: 'bypass', slot, bypassed: !!bypassed });
    syncBypassUi();
  }

  function syncBypassUi() {
    document.querySelectorAll('.chain-pill').forEach((el) => {
      const slot = Number(el.dataset.slot);
      const byp = !!STATE.bypass[slot];
      el.classList.toggle('bypassed', byp);
      const led = el.querySelector('.pill-led');
      if (led) led.classList.toggle('on', !byp);
    });
    for (const s of [0, 1, 7, 8, 9, 10]) {
      const led = document.getElementById(`stompLed-${s}`);
      const box = document.querySelector(`.stompbox[data-slot="${s}"]`);
      if (led) led.classList.toggle('on', !STATE.bypass[s]);
      if (box) box.classList.toggle('bypassed', !!STATE.bypass[s]);
    }
  }

  // ==================== CUSTOM SVG ROTARY KNOB WIDGET ====================
  function ensureSharedSvgDefs() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.innerHTML = `
      <defs>
        <radialGradient id="vkShadow" cx="50%" cy="50%" r="50%">
          <stop offset="55%" stop-color="rgba(0,0,0,0.75)" /><stop offset="100%" stop-color="rgba(0,0,0,0)" />
        </radialGradient>
        <linearGradient id="vkSkirt" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#3a414d" /><stop offset="45%" stop-color="#161a21" /><stop offset="100%" stop-color="#050608" />
        </linearGradient>
        <radialGradient id="vkAlu" cx="42%" cy="32%" r="78%">
          <stop offset="0%" stop-color="#f4f6f9" /><stop offset="40%" stop-color="#c3c9d2" />
          <stop offset="78%" stop-color="#8a929e" /><stop offset="100%" stop-color="#5d646f" />
        </radialGradient>
        <linearGradient id="vkRim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95" /><stop offset="50%" stop-color="#9aa3af" stop-opacity="0.4" />
          <stop offset="100%" stop-color="#1b1f26" stop-opacity="0.95" />
        </linearGradient>
        <linearGradient id="vkSheen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fff" stop-opacity="0" /><stop offset="35%" stop-color="#fff" stop-opacity="0.55" />
          <stop offset="50%" stop-color="#fff" stop-opacity="0" /><stop offset="65%" stop-color="#000" stop-opacity="0.18" />
          <stop offset="100%" stop-color="#000" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="vfCap" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#4a4f58" /><stop offset="0.08" stop-color="#2a2e35" />
          <stop offset="0.5" stop-color="#16181c" /><stop offset="0.92" stop-color="#0b0c0f" /><stop offset="1" stop-color="#000" />
        </linearGradient>
        <linearGradient id="vfCapSide" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="rgba(255,255,255,0.10)" /><stop offset="0.15" stop-color="rgba(255,255,255,0)" />
          <stop offset="0.85" stop-color="rgba(0,0,0,0)" /><stop offset="1" stop-color="rgba(0,0,0,0.45)" />
        </linearGradient>
        <symbol id="vFaderCap" viewBox="0 0 36 28">
          <rect x="1.5" y="3" width="34" height="25" rx="3" fill="rgba(0,0,0,0.6)" />
          <rect x="0.5" y="0.5" width="35" height="26" rx="3" fill="url(#vfCap)" stroke="#000" stroke-width="0.8" />
          <rect x="0.5" y="0.5" width="35" height="26" rx="3" fill="url(#vfCapSide)" />
          <rect x="3" y="4" width="30" height="1" fill="rgba(0,0,0,0.55)"/><rect x="3" y="5" width="30" height="0.6" fill="rgba(255,255,255,0.09)"/><rect x="3" y="6.4" width="30" height="1" fill="rgba(0,0,0,0.55)"/><rect x="3" y="7.4" width="30" height="0.6" fill="rgba(255,255,255,0.09)"/><rect x="3" y="8.8" width="30" height="1" fill="rgba(0,0,0,0.55)"/><rect x="3" y="9.8" width="30" height="0.6" fill="rgba(255,255,255,0.09)"/><rect x="3" y="17" width="30" height="1" fill="rgba(0,0,0,0.55)"/><rect x="3" y="18" width="30" height="0.6" fill="rgba(255,255,255,0.09)"/><rect x="3" y="19.4" width="30" height="1" fill="rgba(0,0,0,0.55)"/><rect x="3" y="20.4" width="30" height="0.6" fill="rgba(255,255,255,0.09)"/><rect x="3" y="21.8" width="30" height="1" fill="rgba(0,0,0,0.55)"/><rect x="3" y="22.8" width="30" height="0.6" fill="rgba(255,255,255,0.09)"/>
          <rect x="1.2" y="1" width="33.6" height="1" rx="0.5" fill="rgba(255,255,255,0.28)" />
        </symbol>
        <linearGradient id="vfPlate" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#9da5b0" /><stop offset="0.12" stop-color="#d9dde3" />
          <stop offset="0.55" stop-color="#c3c8cf" /><stop offset="0.9" stop-color="#e4e7eb" /><stop offset="1" stop-color="#8e96a1" />
        </linearGradient>
        <linearGradient id="vfBezel" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#3a414c" /><stop offset="0.1" stop-color="#1c2028" />
          <stop offset="0.9" stop-color="#14171d" /><stop offset="1" stop-color="#2c323c" />
        </linearGradient>
        <radialGradient id="vfScrew" cx="0.4" cy="0.35" r="0.7">
          <stop offset="0" stop-color="#f3f6f9" /><stop offset="0.55" stop-color="#aab3bf" /><stop offset="1" stop-color="#596270" />
        </radialGradient>
        <symbol id="vFaderScrew" viewBox="0 0 12 12">
          <circle cx="6" cy="6.4" r="5" fill="rgba(0,0,0,0.5)" />
          <circle cx="6" cy="6" r="4.8" fill="url(#vfScrew)" stroke="#3d434c" stroke-width="0.5" />
          <path d="M3.6 6 H8.4 M6 3.6 V8.4" stroke="#2c5aa0" stroke-width="1.3" stroke-linecap="round" />
        </symbol>
        <symbol id="vKnobBody" viewBox="0 0 60 60">
          <circle cx="31" cy="33" r="23.5" fill="url(#vkShadow)" />
          <circle cx="30" cy="30" r="21.6" fill="#07080b" />
          <circle cx="30" cy="30" r="21" fill="url(#vkSkirt)" />
          <g stroke="rgba(0,0,0,0.75)" stroke-width="1.1"><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(0.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(7.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(15.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(22.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(30.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(37.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(45.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(52.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(60.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(67.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(75.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(82.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(90.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(97.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(105.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(112.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(120.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(127.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(135.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(142.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(150.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(157.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(165.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(172.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(180.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(187.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(195.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(202.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(210.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(217.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(225.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(232.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(240.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(247.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(255.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(262.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(270.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(277.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(285.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(292.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(300.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(307.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(315.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(322.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(330.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(337.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(345.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(352.5 30 30)"/></g>
          <g stroke="rgba(255,255,255,0.10)" stroke-width="0.6"><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(2.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(10.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(17.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(25.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(32.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(40.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(47.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(55.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(62.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(70.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(77.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(85.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(92.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(100.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(107.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(115.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(122.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(130.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(137.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(145.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(152.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(160.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(167.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(175.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(182.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(190.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(197.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(205.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(212.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(220.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(227.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(235.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(242.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(250.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(257.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(265.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(272.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(280.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(287.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(295.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(302.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(310.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(317.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(325.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(332.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(340.0 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(347.5 30 30)"/><line x1="30" y1="9.3" x2="30" y2="13" transform="rotate(355.0 30 30)"/></g>
          <circle cx="30" cy="30" r="21" fill="none" stroke="url(#vkRim)" stroke-width="0.7" />
          <circle cx="30" cy="30.8" r="16.6" fill="rgba(0,0,0,0.6)" />
          <circle cx="30" cy="30" r="16" fill="url(#vkAlu)" />
          <g fill="none" stroke="rgba(255,255,255,0.09)" stroke-width="0.35"><circle cx="30" cy="30" r="1.8"/><circle cx="30" cy="30" r="2.7"/><circle cx="30" cy="30" r="3.6"/><circle cx="30" cy="30" r="4.5"/><circle cx="30" cy="30" r="5.4"/><circle cx="30" cy="30" r="6.3"/><circle cx="30" cy="30" r="7.2"/><circle cx="30" cy="30" r="8.1"/><circle cx="30" cy="30" r="9.0"/><circle cx="30" cy="30" r="9.9"/><circle cx="30" cy="30" r="10.8"/><circle cx="30" cy="30" r="11.7"/><circle cx="30" cy="30" r="12.6"/><circle cx="30" cy="30" r="13.5"/><circle cx="30" cy="30" r="14.4"/><circle cx="30" cy="30" r="15.3"/></g>
          <g fill="none" stroke="rgba(0,0,0,0.07)" stroke-width="0.3" transform="translate(0.45 0.45)"><circle cx="30" cy="30" r="1.8"/><circle cx="30" cy="30" r="2.7"/><circle cx="30" cy="30" r="3.6"/><circle cx="30" cy="30" r="4.5"/><circle cx="30" cy="30" r="5.4"/><circle cx="30" cy="30" r="6.3"/><circle cx="30" cy="30" r="7.2"/><circle cx="30" cy="30" r="8.1"/><circle cx="30" cy="30" r="9.0"/><circle cx="30" cy="30" r="9.9"/><circle cx="30" cy="30" r="10.8"/><circle cx="30" cy="30" r="11.7"/><circle cx="30" cy="30" r="12.6"/><circle cx="30" cy="30" r="13.5"/><circle cx="30" cy="30" r="14.4"/><circle cx="30" cy="30" r="15.3"/></g>
          <circle cx="30" cy="30" r="16" fill="url(#vkSheen)" />
          <circle cx="30" cy="30" r="15.7" fill="none" stroke="url(#vkRim)" stroke-width="0.9" />
          <circle cx="30" cy="30" r="2.2" fill="rgba(0,0,0,0.12)" />
        </symbol>
        <radialGradient id="knobKnurlGrad" cx="40%" cy="28%" r="75%">
          <stop offset="0%" stop-color="#5b6577" />
          <stop offset="38%" stop-color="#2a3242" />
          <stop offset="80%" stop-color="#121722" />
          <stop offset="100%" stop-color="#07090e" />
        </radialGradient>
        <radialGradient id="knobShineGrad" cx="35%" cy="22%" r="55%">
          <stop offset="0%" stop-color="rgba(255,255,255,0.38)" />
          <stop offset="60%" stop-color="rgba(255,255,255,0.04)" />
          <stop offset="100%" stop-color="rgba(255,255,255,0)" />
        </radialGradient>
        <radialGradient id="knobMetalGrad" cx="38%" cy="30%" r="68%">
          <stop offset="0%" stop-color="#475569" />
          <stop offset="45%" stop-color="#1e293b" />
          <stop offset="100%" stop-color="#0a0f18" />
        </radialGradient>
      </defs>`;
    document.body.appendChild(svg);
  }

  function arcPath(cx, cy, r, startDeg, endDeg) {
    const toRad = (d) => ((d - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(toRad(startDeg));
    const y1 = cy + r * Math.sin(toRad(startDeg));
    const x2 = cx + r * Math.cos(toRad(endDeg));
    const y2 = cy + r * Math.sin(toRad(endDeg));
    const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    const sweep = endDeg >= startDeg ? 1 : 0;
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  function createKnob(container, opts) {
    const {
      slot, param, label, fmt = fmtPct, color = '#38bdf8',
      size = '', bipolar = false, defaultVal,
    } = opts;

    const initVal = STATE.params[slot][param] !== undefined ? STATE.params[slot][param] : (defaultVal !== undefined ? defaultVal : 0.5);
    const defVal = defaultVal !== undefined ? defaultVal : initVal;

    const wrap = document.createElement('div');
    wrap.className = `v-knob ${size}`.trim();
    wrap.style.setProperty('--knob-color', color);
    wrap.title = `${label} (Drag vertically · Shift=Fine · Double-click=Reset)`;

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 60 60');

    // ---- Diegetic hardware knob: LED dot collar + knurled skirt + spun-aluminium cap ----
    const LED_N = 21;
    const ledG = document.createElementNS(svgNS, 'g');
    ledG.setAttribute('class', 'k-leds');
    const leds = [];
    for (let i = 0; i < LED_N; i++) {
      const deg = -135 + (i * 270) / (LED_N - 1);
      const rad = ((deg - 90) * Math.PI) / 180;
      const c = document.createElementNS(svgNS, 'circle');
      c.setAttribute('cx', (30 + 27.4 * Math.cos(rad)).toFixed(2));
      c.setAttribute('cy', (30 + 27.4 * Math.sin(rad)).toFixed(2));
      c.setAttribute('r', '1.45');
      c.dataset.deg = deg;
      ledG.appendChild(c);
      leds.push(c);
    }
    const body = document.createElementNS(svgNS, 'use');
    body.setAttribute('href', '#vKnobBody');
    const ptrG = document.createElementNS(svgNS, 'g');
    ptrG.setAttribute('class', 'k-ptr-g');
    ptrG.innerHTML = '<line class="k-notch" x1="30" y1="9.6" x2="30" y2="13.4"/>'
      + '<line class="k-ptr-shadow" x1="30" y1="15.6" x2="30" y2="25.5"/>'
      + '<line class="k-ptr" x1="30" y1="15.6" x2="30" y2="25.5"/>';
    svg.append(ledG, body, ptrG);

    // ---- Fader face (shown when body.ctrl-faders): TouchOSC-size well, neon fill, ridged hardware cap ----
    const fsvg = document.createElementNS(svgNS, 'svg');
    fsvg.setAttribute('class', 'k-fader');
    fsvg.setAttribute('viewBox', '0 0 56 184');
    let ticks = '';
    for (let i = 0; i <= 20; i++) {
      const y = 18 + i * 7.4;
      const major = i % 5 === 0;
      ticks += `<line x1="7" y1="${y.toFixed(1)}" x2="${major ? 13 : 10}" y2="${y.toFixed(1)}"/><line x1="${major ? 43 : 46}" y1="${y.toFixed(1)}" x2="49" y2="${y.toFixed(1)}"/>`;
    }
    fsvg.innerHTML = `
      <rect class="f-bezel" x="0.5" y="0.5" width="55" height="183" rx="9"/>
      <rect class="f-well" x="4" y="4" width="48" height="176" rx="7"/>
      <rect class="f-fill" x="5.5" y="5.5" width="45" height="0" rx="5.5"/>
      <g class="f-ticks">${ticks}</g>
      <line class="f-groove" x1="28" y1="12" x2="28" y2="172"/>
      <rect class="f-outline" x="4" y="4" width="48" height="176" rx="7"/>
      <g class="f-cap">
        <rect x="5" y="-11" width="46" height="24" rx="4" fill="rgba(0,0,0,0.55)" transform="translate(0 3)"/>
        <use href="#vFaderCap" x="5" y="-12" width="46" height="24"/>
        <rect class="f-led" x="8" y="-1.2" width="40" height="2.4" rx="1.2"/>
      </g>`;
    const fFill = fsvg.querySelector('.f-fill');
    const fCap = fsvg.querySelector('.f-cap');

    const valEl = document.createElement('span');
    valEl.className = 'k-val';
    const lblEl = document.createElement('span');
    lblEl.className = 'k-lbl';
    lblEl.textContent = label;

    wrap.append(svg, fsvg, valEl, lblEl);
    container.appendChild(wrap);

    function render(v) {
      const deg = lerp(-135, 135, v);
      const lo = bipolar ? Math.min(0, deg) : -135;
      const hi = bipolar ? Math.max(0, deg) : deg;
      const live = bipolar ? Math.abs(v - 0.5) > 0.005 : v > 0.005;
      for (const c of leds) {
        const d = +c.dataset.deg;
        c.classList.toggle('on', live && d >= lo - 0.5 && d <= hi + 0.5);
      }
      ptrG.setAttribute('transform', `rotate(${deg.toFixed(2)} 30 30)`);
      const fy = 168 - v * 152;
      fCap.setAttribute('transform', `translate(0 ${fy.toFixed(2)})`);
      if (bipolar) {
        const c = 92;
        fFill.setAttribute('y', Math.min(c, fy).toFixed(2));
        fFill.setAttribute('height', Math.abs(c - fy).toFixed(2));
      } else {
        fFill.setAttribute('y', Math.min(fy, 178.5).toFixed(2));
        fFill.setAttribute('height', Math.max(0, 178.5 - fy).toFixed(2));
      }
      valEl.textContent = fmt(v);
    }

    render(initVal);

    const key = `${slot}:${param}`;
    if (!KNOB_BINDINGS.has(key)) KNOB_BINDINGS.set(key, []);
    KNOB_BINDINGS.get(key).push(render);

    let dragging = false;
    let startY = 0;
    let startVal = initVal;

    wrap.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      wrap.setPointerCapture(e.pointerId);
      dragging = true;
      startY = e.clientY;
      startVal = STATE.params[slot][param] ?? initVal;
    });

    wrap.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const faderMode = document.body.classList.contains('ctrl-faders') && !wrap.closest('.stompbox, .rk-mod');
      const sens = e.shiftKey ? 0.0012 : (faderMode ? 1 / (fsvg.getBoundingClientRect().height * 0.826 || 150) : 0.0055);
      const next = clamp(startVal + (startY - e.clientY) * sens, 0, 1);
      setParam(slot, param, next);
    });

    wrap.addEventListener('pointerup', (e) => {
      dragging = false;
      try { wrap.releasePointerCapture(e.pointerId); } catch (_) {}
    });

    wrap.addEventListener('dblclick', () => {
      setParam(slot, param, defVal);
    });

    wrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      const step = e.shiftKey ? 0.005 : 0.025;
      const cur = STATE.params[slot][param] ?? initVal;
      setParam(slot, param, clamp(cur - Math.sign(e.deltaY) * step, 0, 1));
    }, { passive: false });

    return wrap;
  }

  // ==================== BUILD CONTROLS FOR ALL 6 VIEWS ====================
  function buildAllControls() {
    ensureSharedSvgDefs();

    // --- View 1: Pro-Q Output Knob & Band Pod ---
    createKnob(document.getElementById('eqOutKnobHost'), {
      slot: 6, param: 2, label: 'OUT', fmt: fmtDb(-18, 18), color: '#f59e0b', size: 'sm', bipolar: true, defaultVal: 0.5,
    });
    rebuildProQPod();

    // --- View 2: VM-COMP Sidechain & Main Knobs ---
    const scHost = document.getElementById('vmScKnobs');
    createKnob(scHost, { slot: 5, param: 10, label: 'SC HPF', fmt: fmtFreq(20, 500), color: '#60a5fa', size: 'sm' });
    createKnob(scHost, { slot: 5, param: 11, label: 'MID HZ', fmt: fmtFreq(100, 6000), color: '#60a5fa', size: 'sm' });
    createKnob(scHost, { slot: 5, param: 12, label: 'MID DB', fmt: fmtDb(-12, 12), color: '#60a5fa', size: 'sm', bipolar: true });

    const vmMain = document.getElementById('vmMainKnobs');
    createKnob(vmMain, { slot: 5, param: 1, label: 'THRESHOLD', fmt: fmtDb(-48, 0), color: '#38bdf8', size: 'lg' });
    createKnob(vmMain, { slot: 5, param: 2, label: 'RATIO', fmt: fmtRatio, color: '#38bdf8', size: 'lg' });
    createKnob(vmMain, { slot: 5, param: 3, label: 'ATTACK', fmt: fmtMsLog(0.1, 100), color: '#60a5fa', size: 'lg' });
    createKnob(vmMain, { slot: 5, param: 4, label: 'RELEASE', fmt: fmtMsLog(10, 1500), color: '#60a5fa', size: 'lg' });
    createKnob(vmMain, { slot: 5, param: 5, label: 'DUAL INPUT', fmt: fmtDb(-12, 18), color: '#f59e0b', size: 'lg' });
    createKnob(vmMain, { slot: 5, param: 6, label: 'MAKEUP', fmt: fmtDb(-12, 24), color: '#10b981', size: 'lg' });
    createKnob(vmMain, { slot: 5, param: 7, label: 'MIX', fmt: fmtPct, color: '#a855f7', size: 'lg' });

    // --- View 3: Neural Amp, Tube Amp & Cab IR Knobs ---
    const nHost = document.getElementById('neuralKnobs');
    createKnob(nHost, { slot: 3, param: 1, label: 'INPUT', fmt: fmtDb(-18, 18), color: '#f43f5e', size: 'sm', bipolar: true });
    createKnob(nHost, { slot: 3, param: 3, label: 'BASS', fmt: fmtPct, color: '#fb7185', size: 'sm' });
    createKnob(nHost, { slot: 3, param: 4, label: 'MID', fmt: fmtPct, color: '#fb7185', size: 'sm' });
    createKnob(nHost, { slot: 3, param: 5, label: 'TREBLE', fmt: fmtPct, color: '#fb7185', size: 'sm' });
    createKnob(nHost, { slot: 3, param: 6, label: 'dBu CAL', fmt: (v) => (v >= 0.5 ? 'ON' : 'OFF'), color: '#f59e0b', size: 'sm' });
    createKnob(nHost, { slot: 3, param: 2, label: 'OUTPUT', fmt: fmtDb(-18, 18), color: '#10b981', size: 'sm', bipolar: true });
    createKnob(nHost, { slot: 3, param: 7, label: 'MIX', fmt: fmtPct, color: '#38bdf8', size: 'sm' });

    const tHost = document.getElementById('tubeAmpKnobs');
    createKnob(tHost, { slot: 2, param: 1, label: 'GAIN', fmt: fmtPct, color: '#f97316', size: 'sm' });
    createKnob(tHost, { slot: 2, param: 2, label: 'BASS', fmt: fmtPct, color: '#fb923c', size: 'sm' });
    createKnob(tHost, { slot: 2, param: 3, label: 'MID', fmt: fmtPct, color: '#fb923c', size: 'sm' });
    createKnob(tHost, { slot: 2, param: 4, label: 'TREBLE', fmt: fmtPct, color: '#fb923c', size: 'sm' });
    createKnob(tHost, { slot: 2, param: 5, label: 'PRESENCE', fmt: fmtPct, color: '#fdba74', size: 'sm' });
    createKnob(tHost, { slot: 2, param: 6, label: 'B+ SAG', fmt: fmtPct, color: '#eab308', size: 'sm' });
    createKnob(tHost, { slot: 2, param: 7, label: 'MASTER', fmt: fmtPct, color: '#10b981', size: 'sm' });

    const cHost = document.getElementById('cabIrKnobs');
    createKnob(cHost, { slot: 4, param: 1, label: 'MIC POS', fmt: fmtPct, color: '#38bdf8', size: 'sm' });
    createKnob(cHost, { slot: 4, param: 2, label: 'LOW CUT', fmt: fmtFreq(20, 240), color: '#38bdf8', size: 'sm' });
    createKnob(cHost, { slot: 4, param: 3, label: 'HIGH CUT', fmt: fmtFreq(2200, 18000), color: '#38bdf8', size: 'sm' });
    createKnob(cHost, { slot: 4, param: 4, label: 'ROOM', fmt: fmtPct, color: '#a855f7', size: 'sm' });
    createKnob(cHost, { slot: 4, param: 5, label: 'MIX', fmt: fmtPct, color: '#10b981', size: 'sm' });

    // --- View 4: Pedalboard Knobs ---
    const p0 = document.getElementById('pedalKnobs-0');
    createKnob(p0, { slot: 0, param: 0, label: 'THRESH', fmt: fmtDb(-80, 0), color: '#e2e8f0', size: 'sm' });
    createKnob(p0, { slot: 0, param: 1, label: 'ATTACK', fmt: fmtMsLog(0.1, 50), color: '#cbd5e1', size: 'sm' });
    createKnob(p0, { slot: 0, param: 2, label: 'RELEASE', fmt: fmtMsLog(5, 500), color: '#cbd5e1', size: 'sm' });
    createKnob(p0, { slot: 0, param: 3, label: 'RANGE', fmt: fmtDb(-80, 0), color: '#94a3b8', size: 'sm' });

    const p1 = document.getElementById('pedalKnobs-1');
    createKnob(p1, { slot: 1, param: 1, label: 'DRIVE', fmt: fmtPct, color: '#fbbf24', size: 'sm' });
    createKnob(p1, { slot: 1, param: 2, label: 'TONE', fmt: fmtPct, color: '#fde047', size: 'sm' });
    createKnob(p1, { slot: 1, param: 3, label: 'LEVEL', fmt: fmtPct, color: '#f59e0b', size: 'sm' });
    createKnob(p1, { slot: 1, param: 4, label: 'MIX', fmt: fmtPct, color: '#fed7aa', size: 'sm' });

    const p7 = document.getElementById('pedalKnobs-7');
    createKnob(p7, { slot: 7, param: 0, label: 'RATE', fmt: fmtHzLog(0.05, 8.0), color: '#e879f9', size: 'sm' });
    createKnob(p7, { slot: 7, param: 1, label: 'DEPTH', fmt: fmtPct, color: '#c084fc', size: 'sm' });
    createKnob(p7, { slot: 7, param: 2, label: 'MANUAL', fmt: fmtPct, color: '#d8b4fe', size: 'sm' });
    createKnob(p7, { slot: 7, param: 3, label: 'FEEDBK', fmt: fmtPct, color: '#f0abfc', size: 'sm' });
    createKnob(p7, { slot: 7, param: 5, label: 'STEREO', fmt: fmtPct, color: '#a855f7', size: 'sm' });
    createKnob(p7, { slot: 7, param: 6, label: 'ENV', fmt: fmtPct, color: '#f472b6', size: 'sm' });
    createKnob(p7, { slot: 7, param: 7, label: 'MIX', fmt: fmtPct, color: '#e9d5ff', size: 'sm' });
    createKnob(p7, { slot: 7, param: 8, label: 'GRIT', fmt: fmtPct, color: '#fb923c', size: 'sm' });

    const colour = document.getElementById('colourKnobs');
    ['TIME', 'DEPTH', 'TONE', 'CHAR', 'WIDTH', 'MIX'].forEach((label, index) => {
      createKnob(colour, {slot: 13, param: index + 1, label, fmt: fmtPct, color: '#8ee4df', size: 'sm'});
    });

    const stripKnobs = [
      [1, 'THRESH', fmtDb(-60, 0)],
      [2, 'RATIO', v => [4,8,12,20][Math.round(v*3)] + ':1'],
      [3, 'ATK SPD', fmtPct], [4, 'REL SPD', fmtPct], [5, 'GAIN', fmtDb(-12, 12)],
      [7, 'TIME', v => (1+2999*v*v).toFixed(1) + ' ms'],
      [8, 'REGEN', v => fmtPct(0.88*v)], [9, 'DEPTH', fmtPct],
      [10, 'RATE', v => (0.05 + 4.95*v*v).toFixed(2) + ' Hz'],
      [11, 'BAND', fmtHzLog(900,18000)], [12, 'MIX', fmtPct]
    ];
    stripKnobs.forEach(([param,label,fmt]) => {
      const gain = param < 6;
      createKnob(document.getElementById(gain ? 'stripGainKnobs' : 'stripDelayKnobs'),
        {slot:14, param, label, fmt, color:gain ? '#f7c578' : '#8ee4df', size:'sm'});
    });
    const p8 = document.getElementById('pedalKnobs-8');
    createKnob(p8, { slot: 8, param: 1, label: 'RATE', fmt: fmtHzLog(0.08, 10), color: '#2dd4bf', size: 'sm' });
    createKnob(p8, { slot: 8, param: 2, label: 'DEPTH', fmt: fmtPct, color: '#5eead4', size: 'sm' });
    createKnob(p8, { slot: 8, param: 3, label: 'FEEDBK', fmt: fmtPct, color: '#14b8a6', size: 'sm' });
    createKnob(p8, { slot: 8, param: 4, label: 'TONE', fmt: fmtPct, color: '#99f6e4', size: 'sm' });
    createKnob(p8, { slot: 8, param: 5, label: 'STEREO', fmt: fmtPct, color: '#2dd4bf', size: 'sm' });
    createKnob(p8, { slot: 8, param: 6, label: 'MIX', fmt: fmtPct, color: '#ccfbf1', size: 'sm' });

    const p9 = document.getElementById('pedalKnobs-9');
    createKnob(p9, { slot: 9, param: 1, label: 'TIME', fmt: fmtMsLog(20, 1200), color: '#4ade80', size: 'sm' });
    createKnob(p9, { slot: 9, param: 2, label: 'FEEDBK', fmt: fmtPct, color: '#22c55e', size: 'sm' });
    createKnob(p9, { slot: 9, param: 3, label: 'WOW/FLT', fmt: fmtPct, color: '#86efac', size: 'sm' });
    createKnob(p9, { slot: 9, param: 4, label: 'TAPE SAT', fmt: fmtPct, color: '#fbbf24', size: 'sm' });
    createKnob(p9, { slot: 9, param: 5, label: 'TONE', fmt: fmtPct, color: '#4ade80', size: 'sm' });
    createKnob(p9, { slot: 9, param: 7, label: 'MIX', fmt: fmtPct, color: '#bbf7d0', size: 'sm' });

    const p10 = document.getElementById('pedalKnobs-10');
    createKnob(p10, { slot: 10, param: 1, label: 'DECAY', fmt: (v) => `${(0.35 * Math.pow(32, v)).toFixed(1)} s`, color: '#60a5fa', size: 'sm' });
    createKnob(p10, { slot: 10, param: 2, label: 'PREDELAY', fmt: fmtMs(0, 120), color: '#93c5fd', size: 'sm' });
    createKnob(p10, { slot: 10, param: 3, label: 'DAMP', fmt: fmtPct, color: '#3b82f6', size: 'sm' });
    createKnob(p10, { slot: 10, param: 4, label: 'SIZE', fmt: fmtPct, color: '#60a5fa', size: 'sm' });
    createKnob(p10, { slot: 10, param: 5, label: 'MOD', fmt: fmtPct, color: '#93c5fd', size: 'sm' });
    createKnob(p10, { slot: 10, param: 6, label: 'MIX', fmt: fmtPct, color: '#bfdbfe', size: 'sm' });

    // --- View 6: Hive 2 Mod Matrix ---
    buildModMatrixUi();
  }

  // ==================== PRO-Q POD BUILDER ====================
  function rebuildProQPod() {
    const b = STATE.selectedBand;
    const base = 3 + b * 8;
    const color = BAND_COLORS[b];

    const pillsHost = document.getElementById('proqBandPills');
    pillsHost.innerHTML = '';
    for (let i = 0; i < 8; i++) {
      const btn = document.createElement('button');
      const isOn = (STATE.params[6][3 + i * 8] || 0) >= 0.5;
      btn.className = `band-pill${i === b ? ' active' : ''}${isOn ? '' : ' off'}`;
      btn.style.setProperty('--bc', BAND_COLORS[i]);
      btn.textContent = String(i + 1);
      btn.addEventListener('click', () => {
        STATE.selectedBand = i;
        rebuildProQPod();
      });
      pillsHost.appendChild(btn);
    }

    const pwrBtn = document.getElementById('proqBandPower');
    const isBandOn = (STATE.params[6][base] || 0) >= 0.5;
    pwrBtn.classList.toggle('on', isBandOn);
    pwrBtn.onclick = () => {
      const next = (STATE.params[6][base] || 0) >= 0.5 ? 0.0 : 1.0;
      setParam(6, base, next);
      rebuildProQPod();
    };

    const knobsHost = document.getElementById('proqBandKnobs');
    knobsHost.innerHTML = '';
    // Clear old band knob bindings to prevent leaks
    for (let k = 2; k <= 6; k++) KNOB_BINDINGS.delete(`6:${base + k}`);
    createKnob(knobsHost, { slot: 6, param: base + 2, label: 'FREQ', fmt: fmtFreq(20, 20000), color, size: 'sm' });
    createKnob(knobsHost, { slot: 6, param: base + 3, label: 'GAIN', fmt: fmtDb(-18, 18), color, size: 'sm', bipolar: true, defaultVal: 0.5 });
    createKnob(knobsHost, { slot: 6, param: base + 4, label: 'Q', fmt: fmtQ, color, size: 'sm', defaultVal: 0.4 });
    createKnob(knobsHost, { slot: 6, param: base + 5, label: 'DYN', fmt: fmtDb(-12, 12), color, size: 'sm', bipolar: true, defaultVal: 0.5 });
    createKnob(knobsHost, { slot: 6, param: base + 6, label: 'THRESH', fmt: fmtDb(-48, 0), color, size: 'sm', defaultVal: 0.5 });

    const typeSel = document.getElementById('proqBandType');
    typeSel.value = findClosestOption(typeSel, STATE.params[6][base + 1] ?? 0);
    typeSel.onchange = () => setParam(6, base + 1, parseFloat(typeSel.value));

    const placeSel = document.getElementById('proqBandPlace');
    placeSel.value = findClosestOption(placeSel, STATE.params[6][base + 7] ?? 0);
    placeSel.onchange = () => setParam(6, base + 7, parseFloat(placeSel.value));
  }

  function findClosestOption(selectEl, val) {
    let best = selectEl.options[0].value;
    let bestDiff = 999;
    for (const opt of selectEl.options) {
      const diff = Math.abs(parseFloat(opt.value) - val);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = opt.value;
      }
    }
    return best;
  }

  // ==================== HIVE 2 MOD MATRIX ====================
  const MOD_TARGETS = [
    { key: '7:2', label: 'BBD Flanger · Manual' },
    { key: '7:0', label: 'BBD Flanger · Rate' },
    { key: '6:21', label: 'Pro-Q Band 3 · Freq' },
    { key: '6:22', label: 'Pro-Q Band 3 · Gain' },
    { key: '8:1', label: 'Mod Rack · Rate' },
    { key: '9:1', label: 'Tape Echo · Time' },
    { key: '2:1', label: 'Tube Amp · Gain' },
    { key: '5:1', label: 'VM-COMP · Thresh' },
    { key: '10:6', label: 'FDN Reverb · Mix' },
  ];

  function buildModMatrixUi() {
    const host = document.getElementById('modMatrix');
    host.innerHTML = '';
    STATE.modSlots.forEach((slot, idx) => {
      const card = document.createElement('div');
      card.className = 'mod-slot-card';

      const ledBtn = document.createElement('button');
      ledBtn.className = `pill-led${slot.on ? ' on' : ''}`;
      ledBtn.title = `Toggle Mod Slot ${idx + 1}`;
      ledBtn.onclick = () => {
        slot.on = !slot.on;
        ledBtn.classList.toggle('on', slot.on);
      };

      const srcSel = document.createElement('select');
      [
        ['lfo1', 'LFO 1 · Sine'],
        ['lfo2', 'LFO 2 · Tri'],
        ['lfo3', 'LFO 3 · Saw'],
        ['lfo4', 'LFO 4 · S&H'],
        ['env', 'Env Follower'],
      ].forEach(([v, t]) => {
        const o = document.createElement('option');
        o.value = v; o.textContent = t;
        if (v === slot.src) o.selected = true;
        srcSel.appendChild(o);
      });
      srcSel.onchange = () => { slot.src = srcSel.value; };

      const sliders = document.createElement('div');
      sliders.className = 'mod-sliders';
      sliders.innerHTML = `
        <label>RATE <input type="range" min="0.02" max="1" step="0.01" value="${slot.rate}" data-k="rate" /></label>
        <label>DPTH <input type="range" min="-0.5" max="0.5" step="0.01" value="${slot.depth}" data-k="depth" /></label>`;
      sliders.querySelector('[data-k="rate"]').oninput = (e) => { slot.rate = parseFloat(e.target.value); };
      sliders.querySelector('[data-k="depth"]').oninput = (e) => { slot.depth = parseFloat(e.target.value); };

      const tgtSel = document.createElement('select');
      MOD_TARGETS.forEach((t) => {
        const o = document.createElement('option');
        o.value = t.key; o.textContent = t.label;
        if (t.key === slot.target) o.selected = true;
        tgtSel.appendChild(o);
      });
      tgtSel.onchange = () => { slot.target = tgtSel.value; };

      const meter = document.createElement('div');
      meter.className = 'mod-meter-track';
      const fill = document.createElement('div');
      fill.className = 'mod-meter-fill';
      fill.id = `modMeterFill-${idx}`;
      meter.appendChild(fill);

      card.append(ledBtn, srcSel, sliders, tgtSel, meter);
      host.appendChild(card);
    });
  }

  let modShHold = 0;
  let modLastShTick = 0;
  function stepModMatrix(timeSec) {
    const envLevel = clamp((TELEM.outPkL + TELEM.outPkR) * 0.65, 0, 1);
    STATE.modSlots.forEach((slot, idx) => {
      const fill = document.getElementById(`modMeterFill-${idx}`);
      if (!slot.on) {
        if (fill) { fill.style.left = '50%'; fill.style.width = '0%'; }
        return;
      }
      const hz = 0.12 + slot.rate * 5.2;
      const ph = (timeSec * hz) % 1;
      let raw = 0;
      if (slot.src === 'lfo1') raw = Math.sin(ph * Math.PI * 2);
      else if (slot.src === 'lfo2') raw = 1 - 4 * Math.abs(ph - 0.5);
      else if (slot.src === 'lfo3') raw = ph * 2 - 1;
      else if (slot.src === 'lfo4') {
        const tick = Math.floor(timeSec * hz * 2);
        if (tick !== modLastShTick) { modLastShTick = tick; modShHold = Math.random() * 2 - 1; }
        raw = modShHold;
      } else if (slot.src === 'env') {
        raw = envLevel * 2 - 0.5;
      }

      const modOffset = raw * slot.depth;
      slot.val = modOffset;
      const [sStr, pStr] = slot.target.split(':');
      const s = Number(sStr), p = Number(pStr);
      const base = STATE.params[s][p] ?? 0.5;
      setParam(s, p, clamp(base + modOffset, 0, 1), true);

      if (fill) {
        const pct = clamp(Math.abs(modOffset) * 100, 0, 50);
        fill.style.left = modOffset >= 0 ? '50%' : `${50 - pct}%`;
        fill.style.width = `${pct}%`;
      }
    });
  }

  // ==================== WIRE UP NAVIGATION, PRESETS, A/B & DROPS ====================
  function switchView(viewName) {
    STATE.activeView = viewName;
    const stage = document.getElementById('voltStage');
    const isAll = viewName === 'all';
    if (stage) stage.classList.toggle('deck-grid-all', isAll);
    document.querySelectorAll('.studio-view').forEach((v) => {
      v.classList.toggle('active', isAll || v.id === `view-${viewName}`);
    });
    document.querySelectorAll('.view-tab').forEach((t) => {
      const on = t.dataset.view === viewName;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.chain-pill').forEach((p) => {
      p.classList.toggle('active-module', !isAll && p.dataset.view === viewName);
    });
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  function updateOledScreen() {
    const preset = PRESETS[STATE.presetIndex] || PRESETS[0];
    if (!preset) return;
    const nameEl = document.getElementById('oledPresetName');
    const genreEl = document.getElementById('oledPresetGenre');
    const catEl = document.getElementById('oledPresetCategory');
    const cntEl = document.getElementById('oledPresetCounter');
    const deckCnt = document.getElementById('presetDeckCount');
    if (nameEl) nameEl.textContent = STATE.customPresetTitle || preset.name;
    if (genreEl) genreEl.textContent = STATE.customPresetTitle ? 'THR-II Import' : preset.genre;
    if (catEl) catEl.textContent = STATE.customPresetTitle ? '.thrl6p Rig' : preset.category;
    if (cntEl) cntEl.textContent = `${pad3(STATE.presetIndex + 1)} / ${pad3(PRESETS.length)}`;
    if (deckCnt) deckCnt.textContent = PRESETS.length >= 360 ? `${PRESETS.length}` : `${PRESETS.length}+`;
  }

  function getFilteredPresets() {
    const { genre, category, query } = STATE.deckFilter;
    const q = query.trim().toLowerCase();
    const gLow = genre.toLowerCase();
    const cLow = category.toLowerCase();
    return PRESETS.filter((p) => {
      if (genre !== 'All') {
        const pg = (p.genre || '').toLowerCase();
        if (pg !== gLow && !pg.includes(gLow) && !gLow.includes(pg)) return false;
      }
      if (category !== 'All') {
        const pc = (p.category || '').toLowerCase();
        if (pc !== cLow && !pc.includes(cLow) && !cLow.includes(pc)) return false;
      }
      if (q) {
        const hay = `${p.name} ${p.genre} ${p.category} ${p.device} ${p.desc}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function populateQuickPresetSelect(list) {
    const sel = document.getElementById('presetSelect');
    if (!sel) return;
    const items = list && list.length ? list : PRESETS;
    sel.innerHTML = '';
    const frag = document.createDocumentFragment();
    let hasCurrent = false;
    for (const p of items) {
      const opt = document.createElement('option');
      opt.value = String(p.index);
      opt.textContent = `${pad3(p.index + 1)} · ${p.name}`;
      if (p.index === STATE.presetIndex) hasCurrent = true;
      frag.appendChild(opt);
    }
    if (!hasCurrent && PRESETS[STATE.presetIndex]) {
      const cur = PRESETS[STATE.presetIndex];
      const opt = document.createElement('option');
      opt.value = String(cur.index);
      opt.textContent = `${pad3(cur.index + 1)} · ${cur.name}`;
      frag.prepend(opt);
    }
    sel.appendChild(frag);
    sel.value = String(STATE.presetIndex);
  }

  function buildPresetDeckBrowser() {
    const genreHost = document.getElementById('presetGenrePills');
    const catHost = document.getElementById('presetCategoryPills');
    if (genreHost) {
      genreHost.innerHTML = '';
      GENRE_FILTERS.forEach((g) => {
        const btn = document.createElement('button');
        btn.className = `deck-pill${STATE.deckFilter.genre === g ? ' active' : ''}`;
        btn.textContent = g;
        btn.addEventListener('click', () => {
          STATE.deckFilter.genre = g;
          genreHost.querySelectorAll('.deck-pill').forEach((b) => b.classList.toggle('active', b === btn));
          renderPresetDeckGrid();
        });
        genreHost.appendChild(btn);
      });
    }
    if (catHost) {
      catHost.innerHTML = '';
      CATEGORY_FILTERS.forEach((c) => {
        const btn = document.createElement('button');
        btn.className = `deck-pill cat-pill${STATE.deckFilter.category === c ? ' active' : ''}`;
        btn.textContent = c;
        btn.addEventListener('click', () => {
          STATE.deckFilter.category = c;
          catHost.querySelectorAll('.deck-pill').forEach((b) => b.classList.toggle('active', b === btn));
          renderPresetDeckGrid();
        });
        catHost.appendChild(btn);
      });
    }
    renderPresetDeckGrid();
  }

  // ---- Library state: favourites & recents persisted in localStorage ----
  const FAV_KEY = 'vril_fav_presets_v1';
  const RECENT_KEY = 'vril_recent_presets_v1';
  const readList = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (_) { return []; } };
  const writeList = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const LIB = { fav: new Set(readList(FAV_KEY)), recent: readList(RECENT_KEY) };
  const GENRE_HUES = {
    'New Wave': 285, 'Funk / Disco': 320, '90s Alternative': 25, Metal: 0, 'Classic Rock': 15,
    Blues: 215, Jazz: 40, 'Club / Techno': 190, 'Dub / Reggae': 130, 'Acoustic / Classical': 50,
    Bass: 260, Mastering: 170, 'Podcast / Voice': 155, 'Film / Post': 45, 'Game Audio': 300,
  };
  const presetHue = (p) => GENRE_HUES[p.genre] ?? 200;

  function toggleFavourite(name) {
    if (LIB.fav.has(name)) LIB.fav.delete(name); else LIB.fav.add(name);
    writeList(FAV_KEY, [...LIB.fav]);
  }

  function pushRecent(name) {
    LIB.recent = [name, ...LIB.recent.filter((n) => n !== name)].slice(0, 30);
    writeList(RECENT_KEY, LIB.recent);
  }

  function renderPresetDeckGrid() {
    const grid = document.getElementById('presetCardGrid');
    const matchEl = document.getElementById('presetMatchCount');
    const filtered = getFilteredPresets();
    populateQuickPresetSelect(filtered);
    if (matchEl) {
      matchEl.textContent = `${filtered.length} / ${PRESETS.length} presets`;
    }
    if (!grid) return;
    grid.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'preset-empty';
      empty.textContent = 'No presets match your current search & filter. Try clearing filters.';
      grid.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const p of filtered) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `preset-card${p.index === STATE.presetIndex ? ' active' : ''}`;
      card.style.setProperty('--h', presetHue(p));
      const b = p.bypass;
      const rackOn = p.patch && p.patch[12] && Object.keys(p.patch[12]).length > 0;
      const dots = [
        ['GATE', !b[0]],
        ['OD', !b[1]],
        ['AMP', !b[2] || !b[3]],
        ['CAB', !b[4]],
        ['COMP', !b[5]],
        ['EQ', !b[6]],
        ['FLG', !b[7] || !b[8]],
        ['ECHO', !b[9]],
        ['REV', !b[10]],
      ];
      if (rackOn) dots.unshift(['REPAIR', true]);
      const dotsHtml = dots
        .map(([lbl, on]) => `<span class="pc-dot${on ? ' on' : ''}">${lbl}</span>`)
        .join('');

      card.innerHTML = `
        <div class="pc-top">
          <span class="pc-name"></span>
          <span class="pc-num">#${pad3(p.index + 1)}</span>
        </div>
        <div class="pc-badges">
          <span class="pc-genre"></span>
          <span class="pc-cat"></span>
        </div>
        <div class="pc-device"></div>
        <div class="pc-desc"></div>
        <div class="pc-chain-dots">${dotsHtml}</div>
      `;
      card.querySelector('.pc-name').textContent = p.name;
      card.querySelector('.pc-genre').textContent = p.genre;
      card.querySelector('.pc-cat').textContent = p.category;
      card.querySelector('.pc-device').textContent = p.device;
      card.querySelector('.pc-desc').textContent = p.desc;

      card.addEventListener('click', () => {
        applyPreset(p.index, { switchToView: false });
        grid.querySelectorAll('.preset-card.active').forEach((el) => el.classList.remove('active'));
        card.classList.add('active');
      });
      card.addEventListener('dblclick', () => {
        applyPreset(p.index, { switchToView: false });
        closePresetDeck();
      });
      frag.appendChild(card);
    }
    grid.appendChild(frag);
  }

  function openPresetDeck() {
    const overlay = document.getElementById('presetDeckOverlay');
    if (!overlay) return;
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    renderPresetDeckGrid();
    const search = document.getElementById('presetSearchInput');
    if (search) setTimeout(() => search.focus(), 30);
  }

  function closePresetDeck() {
    const overlay = document.getElementById('presetDeckOverlay');
    if (!overlay) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
  }

  function applyPreset(idx, opts = {}) {
    if (!PRESETS.length) return;
    const presetIdx = ((idx % PRESETS.length) + PRESETS.length) % PRESETS.length;
    STATE.presetIndex = presetIdx;
    STATE.customPresetTitle = null;
    const preset = PRESETS[presetIdx];
    pushRecent(preset.name);

    const sel = document.getElementById('presetSelect');
    if (sel) {
      if (!Array.from(sel.options).some((o) => Number(o.value) === presetIdx)) {
        populateQuickPresetSelect(getFilteredPresets());
      }
      sel.value = String(presetIdx);
    }

    // Reset to defaults then apply preset patch
    STATE.params = createDefaultParams();
    STATE.bypass = [...preset.bypass];
    for (const sStr of Object.keys(preset.patch)) {
      const s = Number(sStr);
      if (s >= 0 && s < 15 && preset.patch[s]) {
        Object.assign(STATE.params[s], preset.patch[s]);
      }
    }

    // Push all slot bypasses & parameters live into the WASM engine
    // Never overwrite user's selected input source or interrupt playback!
    syncAllParamsToWorklet();
    refreshAllUiFromState();
    updateOledScreen();
    if (preset.capture) loadPresetCapture(preset.capture, presetIdx);
    if (window.VRIL_WS && window.VRIL_WS.onPreset) window.VRIL_WS.onPreset(preset);
    if (opts.switchToView && preset.view && STATE.activeView !== 'all') {
      switchView(preset.view);
    }
  }

  // Artist-rig presets name a bundled NAM capture (docs/vril-studio/nam); fetch and load it,
  // unless another preset was picked while it was downloading.
  let NAM_INDEX_PROMISE = null;
  async function loadPresetCapture(id, presetIdx) {
    try {
      NAM_INDEX_PROMISE = NAM_INDEX_PROMISE || fetch('nam/index.json').then((r) => r.json());
      const idx = await NAM_INDEX_PROMISE;
      const m = idx.models.find((x) => x.id === id);
      if (!m) return;
      const buf = await (await fetch(`nam/${m.file}`)).arrayBuffer();
      if (STATE.presetIndex !== presetIdx) return;
      const keep = { ...STATE.params[3] };
      await handleNeuralFile(new File([buf], m.name + '.nam'));
      Object.assign(STATE.params[3], keep);
      for (const k of Object.keys(keep)) setParam(3, Number(k), keep[k]);
      const sel = document.getElementById('neuralPresetSelect');
      if (sel && [...sel.options].some((o) => o.value === `cap:${id}`)) sel.value = `cap:${id}`;
      document.getElementById('neuralModelName').textContent = `${m.name} (capture by ${m.author})`;
    } catch (_) { /* capture unavailable: the preset still plays on the built-in model */ }
  }

  function syncThrAmpDeck() {
    const matrix = document.getElementById('thrVoicingMatrix');
    const plate = document.getElementById('thrDeckFaceplate');
    const badge = document.getElementById('thrActiveAmpBadge');
    const topo = document.getElementById('thrTopologyReadout');
    if (!matrix || !plate) return;

    const v = STATE.params[2][0] ?? 0.25;
    let bestBtn = null;
    let bestDiff = 999;
    matrix.querySelectorAll('.thr-voice-btn').forEach((b) => {
      const d = Math.abs(parseFloat(b.dataset.val) - v);
      if (d < bestDiff) { bestDiff = d; bestBtn = b; }
    });
    matrix.querySelectorAll('.thr-voice-btn').forEach((b) => b.classList.toggle('active', b === bestBtn));
    if (bestBtn) {
      plate.dataset.glow = bestBtn.dataset.glow || 'amber';
      if (badge && !STATE.customPresetTitle) {
        badge.textContent = bestBtn.dataset.badge || bestBtn.textContent;
      }
    }
    if (topo) {
      topo.textContent = !STATE.bypass[3] ? 'NAM NEURAL + WDF' : 'WDF 12AX7';
    }
  }

  function updateThrDeckLiveGlow() {
    const plate = document.getElementById('thrDeckFaceplate');
    if (!plate) return;
    const rms = 0.5 * (TELEM.outPkL + TELEM.outPkR);
    const sagAmt = STATE.params[2][6] ?? 0.32;
    const gainAmt = STATE.params[2][1] ?? 0.52;
    const glow = clamp(0.32 + gainAmt * 0.25 + rms * 0.55 - rms * sagAmt * 0.16, 0.2, 1.0);
    plate.style.setProperty('--tube-glow', glow.toFixed(3));
    const sagRead = document.getElementById('thrSagReadout');
    if (sagRead) {
      const railV = Math.round(435 - rms * sagAmt * 68);
      sagRead.textContent = `${railV} V`;
    }
  }

  function refreshAllUiFromState() {
    for (let s = 0; s < 15; s++) {
      for (const k of Object.keys(STATE.params[s] || {})) {
        const fns = KNOB_BINDINGS.get(`${s}:${k}`);
        if (fns) fns.forEach((fn) => fn(STATE.params[s][k]));
      }
    }
    syncBypassUi();
    rebuildProQPod();
    if (window.VRIL_WS && window.VRIL_WS.syncRack) window.VRIL_WS.syncRack();

    // Sync segmented controls & selects
    syncSeg('eqVoicingSeg', STATE.params[6][0] ?? 0);
    syncSeg('compModeSeg', STATE.params[5][0] ?? 0);
    syncSeg('tubeVoicingSeg', STATE.params[2][0] ?? 0.2);
    syncThrAmpDeck();

    const msBtn = document.getElementById('eqMsToggle');
    const isMs = (STATE.params[6][1] || 0) >= 0.5;
    msBtn.classList.toggle('active', isMs);
    msBtn.textContent = isMs ? 'MID / SIDE' : 'STEREO';

    document.getElementById('compHiRatioBtn').classList.toggle('active', (STATE.params[5][8] || 0) >= 0.5);
    document.getElementById('compLinkBtn').classList.toggle('active', (STATE.params[5][9] ?? 1) >= 0.5);
    document.getElementById('flangerTzfBtn').classList.toggle('active', (STATE.params[7][4] || 0) >= 0.5);
    document.getElementById('tapePingPongBtn').classList.toggle('active', (STATE.params[9][6] ?? 1) >= 0.5);

    const wear = STATE.params[11][0] ?? 0.08;
    document.getElementById('globalWear').value = String(wear);
    document.getElementById('globalWearVal').textContent = fmtPct(wear);
    const outG = STATE.params[11][1] ?? 0.5;
    document.getElementById('globalOut').value = String(outG);
    document.getElementById('globalOutVal').textContent = fmtDb(-24, 24)(outG);

    const selects = [
      ['neuralPresetSelect', 3, 0],
      ['cabSelect', 4, 0],
      ['driveModeSelect', 1, 0],
      ['modModeSelect', 8, 0],
      ['colourModeSelect', 13, 0],
      ['stripDynamics', 14, 0], ['stripDelay', 14, 6],
      ['tapeHeadSelect', 9, 0],
      ['reverbModeSelect', 10, 0],
    ];
    for (const [id, s, p] of selects) {
      const el = document.getElementById(id);
      if (el) el.value = findClosestOption(el, STATE.params[s][p] ?? 0);
    }
  }

  function syncSeg(id, val) {
    const seg = document.getElementById(id);
    if (!seg) return;
    let bestBtn = null;
    let bestDiff = 999;
    seg.querySelectorAll('.seg-btn').forEach((b) => {
      const d = Math.abs(parseFloat(b.dataset.val) - val);
      if (d < bestDiff) { bestDiff = d; bestBtn = b; }
    });
    seg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === bestBtn));
  }

  function wireEvents() {
    // View tabs
    document.querySelectorAll('.view-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    });

    // Signal chain strip pills
    document.querySelectorAll('.chain-pill').forEach((pill) => {
      const slot = Number(pill.dataset.slot);
      const led = pill.querySelector('.pill-led');
      led.addEventListener('click', (e) => {
        e.stopPropagation();
        setBypass(slot, !STATE.bypass[slot]);
      });
      pill.addEventListener('click', () => switchView(pill.dataset.view));
    });

    // Stompbox footswitches
    document.querySelectorAll('.stomp-switch').forEach((btn) => {
      const slot = Number(btn.dataset.slot);
      btn.addEventListener('click', () => setBypass(slot, !STATE.bypass[slot]));
    });

    // Presets & OLED Deck Browser
    const presetSel = document.getElementById('presetSelect');
    presetSel.addEventListener('change', () => applyPreset(Number(presetSel.value)));
    document.getElementById('presetPrev').addEventListener('click', () => applyPreset(STATE.presetIndex - 1));
    document.getElementById('presetNext').addEventListener('click', () => applyPreset(STATE.presetIndex + 1));

    const openDeckBtn = document.getElementById('openPresetDeckBtn');
    const oledScreen = document.getElementById('oledPresetScreen');
    const closeDeckBtn = document.getElementById('closePresetDeckBtn');
    const deckOverlay = document.getElementById('presetDeckOverlay');
    const searchInput = document.getElementById('presetSearchInput');
    const searchClear = document.getElementById('presetSearchClear');

    if (openDeckBtn) openDeckBtn.addEventListener('click', openPresetDeck);
    if (oledScreen) {
      oledScreen.addEventListener('click', openPresetDeck);
      oledScreen.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPresetDeck(); }
      });
    }
    if (closeDeckBtn) closeDeckBtn.addEventListener('click', closePresetDeck);
    if (deckOverlay) {
      deckOverlay.addEventListener('click', (e) => {
        if (e.target === deckOverlay) closePresetDeck();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && deckOverlay && deckOverlay.classList.contains('open')) {
        closePresetDeck();
      }
    });
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        STATE.deckFilter.query = searchInput.value;
        renderPresetDeckGrid();
      });
    }
    if (searchClear) {
      searchClear.addEventListener('click', () => {
        STATE.deckFilter.query = '';
        if (searchInput) { searchInput.value = ''; searchInput.focus(); }
        renderPresetDeckGrid();
      });
    }

    // Diegetic THR-II Amp Voicing Matrix
    const thrMatrix = document.getElementById('thrVoicingMatrix');
    if (thrMatrix) {
      thrMatrix.querySelectorAll('.thr-voice-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const v = parseFloat(btn.dataset.val);
          STATE.customPresetTitle = null;
          setBypass(2, false);
          setParam(2, 0, v);
          syncSeg('tubeVoicingSeg', v);
          thrMatrix.querySelectorAll('.thr-voice-btn').forEach((b) => b.classList.toggle('active', b === btn));
          const plate = document.getElementById('thrDeckFaceplate');
          if (plate) plate.dataset.glow = btn.dataset.glow || 'amber';
          const badge = document.getElementById('thrActiveAmpBadge');
          if (badge) badge.textContent = btn.dataset.badge || btn.textContent;
        });
      });
    }

    // A/B Compare
    const btnA = document.getElementById('btnSlotA');
    const btnB = document.getElementById('btnSlotB');
    const switchAB = (target) => {
      if (STATE.abSlot === target) return;
      STATE.snapshots[STATE.abSlot] = cloneStateSnapshot();
      STATE.abSlot = target;
      const snap = STATE.snapshots[target];
      STATE.params = snap.params.map((o) => ({ ...o }));
      STATE.bypass = [...snap.bypass];
      btnA.classList.toggle('active', target === 'A');
      btnB.classList.toggle('active', target === 'B');
      syncAllParamsToWorklet();
      refreshAllUiFromState();
    };
    btnA.addEventListener('click', () => switchAB('A'));
    btnB.addEventListener('click', () => switchAB('B'));
    document.getElementById('btnCopyAB').addEventListener('click', () => {
      const other = STATE.abSlot === 'A' ? 'B' : 'A';
      STATE.snapshots[other] = cloneStateSnapshot();
    });

    // Transport Play/Stop
    const playBtn = document.getElementById('playBtn');
    playBtn.addEventListener('click', async () => {
      STATE.playing = !STATE.playing;
      playBtn.classList.toggle('playing', STATE.playing);
      playBtn.querySelector('.play-label').textContent = STATE.playing ? 'STOP' : 'PLAY';
      await initAudioEngine();
      sendWorklet({ type: 'source', source: STATE.source });
      sendWorklet({ type: 'playing', playing: STATE.playing });
      updatePreviewAudio();
    });

    // Input Source
    const sourceSel = document.getElementById('sourceSelect');
    sourceSel.addEventListener('change', async () => {
      STATE.source = Number(sourceSel.value);
      if (STATE.source === 0) {
        await initAudioEngine();
        await connectMicIfNeeded();
      }
      sendWorklet({ type: 'source', source: STATE.source });
    });

    // Global Wear & Master Out
    const wearEl = document.getElementById('globalWear');
    wearEl.addEventListener('input', () => {
      const v = parseFloat(wearEl.value);
      document.getElementById('globalWearVal').textContent = fmtPct(v);
      document.getElementById('hiveWearPct').textContent = fmtPct(v);
      setParam(11, 0, v);
    });
    const outEl = document.getElementById('globalOut');
    outEl.addEventListener('input', () => {
      const v = parseFloat(outEl.value);
      document.getElementById('globalOutVal').textContent = fmtDb(-24, 24)(v);
      setParam(11, 1, v);
    });

    // Segmented button groups
    const wireSeg = (id, slot, param) => {
      const seg = document.getElementById(id);
      seg.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          seg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          setParam(slot, param, parseFloat(btn.dataset.val));
        });
      });
    };
    wireSeg('eqVoicingSeg', 6, 0);
    wireSeg('compModeSeg', 5, 0);
    wireSeg('tubeVoicingSeg', 2, 0);
    const tubeSeg = document.getElementById('tubeVoicingSeg');
    if (tubeSeg) {
      tubeSeg.addEventListener('click', () => syncThrAmpDeck());
    }

    // Toggles
    const eqMsBtn = document.getElementById('eqMsToggle');
    eqMsBtn.addEventListener('click', () => {
      const next = (STATE.params[6][1] || 0) >= 0.5 ? 0.0 : 1.0;
      setParam(6, 1, next);
      eqMsBtn.classList.toggle('active', next >= 0.5);
      eqMsBtn.textContent = next >= 0.5 ? 'MID / SIDE' : 'STEREO';
    });

    const eqFftBtn = document.getElementById('eqFftToggle');
    eqFftBtn.addEventListener('click', () => {
      STATE.showEqFft = !STATE.showEqFft;
      eqFftBtn.classList.toggle('active', STATE.showEqFft);
    });

    const wireToggle = (id, slot, param) => {
      const btn = document.getElementById(id);
      btn.addEventListener('click', () => {
        const next = (STATE.params[slot][param] || 0) >= 0.5 ? 0.0 : 1.0;
        setParam(slot, param, next);
        btn.classList.toggle('active', next >= 0.5);
      });
    };
    wireToggle('compHiRatioBtn', 5, 8);
    wireToggle('compLinkBtn', 5, 9);
    wireToggle('flangerTzfBtn', 7, 4);
    wireToggle('tapePingPongBtn', 9, 6);

    // Selects
    const wireSel = (id, slot, param, onExtra) => {
      const el = document.getElementById(id);
      el.addEventListener('change', () => {
        if (el.value.startsWith('cap:')) return; // bundled NAM capture, loaded below
        const v = parseFloat(el.value);
        setParam(slot, param, v);
        if (onExtra) onExtra(el);
      });
    };
    wireSel('neuralPresetSelect', 3, 0, (el) => {
      document.getElementById('neuralModelName').textContent = `Built-in: ${el.options[el.selectedIndex].text}`;
    });
    // Bundled real-amp NAM captures (GPL-3, pelennor2170/NAM_models), listed from nam/index.json
    (async () => {
      const sel = document.getElementById('neuralPresetSelect');
      try {
        const idx = await (await fetch('nam/index.json')).json();
        const groups = { clean: 'Captures · Clean', crunch: 'Captures · Crunch', 'high-gain': 'Captures · High Gain', pedal: 'Captures · Pedals', bass: 'Captures · Bass' };
        for (const [cat, label] of Object.entries(groups)) {
          const og = document.createElement('optgroup');
          og.label = label;
          for (const m of idx.models.filter((x) => x.category === cat)) {
            const o = document.createElement('option');
            o.value = `cap:${m.id}`;
            o.textContent = m.name;
            o.title = `Capture by ${m.author} · ${m.source_file} · GPL-3.0`;
            og.appendChild(o);
          }
          if (og.children.length) sel.appendChild(og);
        }
        sel.addEventListener('change', async () => {
          if (!sel.value.startsWith('cap:')) return;
          const m = idx.models.find((x) => `cap:${x.id}` === sel.value);
          if (!m) return;
          const keep = sel.value;
          const buf = await (await fetch(`nam/${m.file}`)).arrayBuffer();
          await handleNeuralFile(new File([buf], m.name + '.nam'));
          sel.value = keep;
          document.getElementById('neuralModelName').textContent = `${m.name} (capture by ${m.author})`;
        });
      } catch (_) { /* no bundled captures available */ }
    })();
    wireSel('cabSelect', 4, 0, (el) => {
      document.getElementById('cabIrMeta').textContent = `${el.options[el.selectedIndex].text} · Stereo IR`;
    });
    wireSel('driveModeSelect', 1, 0);
    wireSel('modModeSelect', 8, 0);
    wireSel('colourModeSelect', 13, 0);
    wireSel('stripDynamics', 14, 0);
    wireSel('stripDelay', 14, 6);
    wireSel('tapeHeadSelect', 9, 0);
    wireSel('reverbModeSelect', 10, 0);

    // Analyzer toolbar
    document.querySelectorAll('#analyzerLayoutSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#analyzerLayoutSeg .seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const grid = document.getElementById('analyzerGrid');
        grid.classList.remove('mode-fft', 'mode-waterfall');
        if (btn.dataset.layout === 'fft') grid.classList.add('mode-fft');
        if (btn.dataset.layout === 'waterfall') grid.classList.add('mode-waterfall');
      });
    });
    document.getElementById('fftFreezeBtn').addEventListener('click', (e) => {
      STATE.fftFrozen = !STATE.fftFrozen;
      e.currentTarget.classList.toggle('active', STATE.fftFrozen);
    });
    document.getElementById('fftResetPeakBtn').addEventListener('click', () => {
      TELEM.fftPeak.fill(-88);
    });

    // Drag & Drop for Neural Models (.nam / .aidax / .json), THR-II (.thrl6p), & Cab IR (.wav)
    setupDropZone('neuralDropZone', 'neuralFileInput', handleNeuralFile);
    setupDropZone('cabDropZone', 'cabFileInput', handleCabIrFile);
    setupDropZone('thrDropZone', 'thrFileInput', handleThrPresetFile);

    // Live Wave & Frequency Profile Capture + 1-Click Auto-Tune
    setupWaveTuner();
  }

  function setupDropZone(zoneId, inputId, handler) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);
    if (!zone || !input) return;
    zone.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      if (input.files && input.files[0]) handler(input.files[0]);
      input.value = '';
    });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragover'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handler(e.dataTransfer.files[0]);
    });
  }

  function parseThrNum(obj, keys, fallback = 0.5) {
    if (!obj || typeof obj !== 'object') return fallback;
    for (const k of keys) {
      if (typeof obj[k] === 'number' && Number.isFinite(obj[k])) {
        const v = obj[k];
        return v > 1.0 ? clamp(v / 100.0, 0, 1) : clamp(v, 0, 1);
      }
    }
    return fallback;
  }

  function isThrEnabled(obj, defaultOn = true) {
    if (!obj || typeof obj !== 'object') return false;
    if (typeof obj['@enabled'] === 'boolean') return obj['@enabled'];
    if (typeof obj.enabled === 'boolean') return obj.enabled;
    if (typeof obj.Bypass === 'boolean') return !obj.Bypass;
    return defaultOn;
  }

  async function handleThrPresetFile(file) {
    const nameEl = document.getElementById('thrPresetName');
    const metaEl = document.getElementById('thrPresetMeta');
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const root = (json && json.data && json.data.tone) || (json && json.tone) || json;
      const meta = (json && json.data && json.data.meta) || (json && json.meta) || {};
      const presetTitle = meta.name || file.name.replace(/\.thrl6p$/i, '').replace(/\.json$/i, '');

      const amp = root.THRGroupAmp || root.Amp || null;
      const cab = root.THRGroupCab || root.Cab || null;
      const gate = root.THRGroupGate || root.Gate || null;
      const fx1 = root.THRGroupFX1 || root.FX1 || null;
      const fx2 = root.THRGroupFX2 || root.FX2 || null;
      const fx3 = root.THRGroupFX3 || root.FX3 || null;
      const fx4 = root.THRGroupFX4 || root.FX4 || null;

      if (!amp && !cab && !fx1 && !fx2 && !fx3 && !fx4 && !gate) {
        throw new Error('No THRGroupAmp / THRGroupFX blocks found');
      }

      STATE.params = createDefaultParams();
      STATE.bypass = [1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1];

      // 1) THRGroupAmp -> TubeAmp (Slot 2)
      let ampLabel = 'THR-II TUBE AMP';
      if (amp) {
        const ampModel = String(amp['@model'] || amp.Model || amp.Amp || 'Lead').toLowerCase();
        let voicing = 3 / 7;
        let glow = 'orange';
        if (ampModel.includes('clean') || ampModel.includes('twin') || ampModel.includes('flat') || ampModel.includes('aco')) {
          voicing = 0.0; glow = 'cyan'; ampLabel = `THR-II CLEAN (${amp['@model'] || 'Clean'})`;
        } else if (ampModel.includes('boutique') || ampModel.includes('tweed') || ampModel.includes('blues')) {
          voicing = 1 / 7; glow = 'amber'; ampLabel = `THR-II BOUTIQUE (${amp['@model'] || 'Tweed'})`;
        } else if (ampModel.includes('crunch') || ampModel.includes('brit') || ampModel.includes('ac30') || ampModel.includes('dc30')) {
          voicing = 2 / 7; glow = 'gold'; ampLabel = `THR-II CRUNCH (${amp['@model'] || 'Brit'})`;
        } else if (ampModel.includes('modern') || ampModel.includes('hi') || ampModel.includes('special') || ampModel.includes('metal')) {
          voicing = 4 / 7; glow = 'crimson'; ampLabel = `THR-II HI-GAIN (${amp['@model'] || 'Modern'})`;
        } else {
          voicing = 3 / 7; glow = 'orange'; ampLabel = `THR-II LEAD (${amp['@model'] || 'Lead'})`;
        }
        STATE.bypass[2] = isThrEnabled(amp, true) ? 0 : 1;
        STATE.params[2][0] = voicing;
        STATE.params[2][1] = parseThrNum(amp, ['Drive', 'Gain', 'THR10_Amp_Drive'], 0.55);
        STATE.params[2][2] = parseThrNum(amp, ['Bass', 'THR10_Amp_Bass'], 0.52);
        STATE.params[2][3] = parseThrNum(amp, ['Mid', 'Middle', 'THR10_Amp_Mid'], 0.54);
        STATE.params[2][4] = parseThrNum(amp, ['Treble', 'THR10_Amp_Treble'], 0.58);
        STATE.params[2][5] = parseThrNum(amp, ['Presence', 'Tone'], 0.55);
        STATE.params[2][7] = parseThrNum(amp, ['Master', 'Level', 'THR10_Amp_Master'], 0.68);
        const plate = document.getElementById('thrDeckFaceplate');
        if (plate) plate.dataset.glow = glow;
      }

      // 2) THRGroupCab -> CabIr (Slot 4)
      if (cab) {
        const cabStr = String(cab['@model'] || cab.SpkSimType || cab.Cab || '').toLowerCase();
        let cabVal = 0.0;
        if (cabStr.includes('green') || cabStr.includes('brit')) cabVal = 0.167;
        else if (cabStr.includes('2x12') || cabStr.includes('us') || cabStr.includes('twin')) cabVal = 0.333;
        else if (cabStr.includes('1x12') || cabStr.includes('tweed')) cabVal = 0.5;
        else if (cabStr.includes('blue') || cabStr.includes('alnico')) cabVal = 0.667;
        else if (cabStr.includes('bass') || cabStr.includes('8x10')) cabVal = 0.833;
        STATE.bypass[4] = isThrEnabled(cab, true) ? 0 : 1;
        STATE.params[4][0] = cabVal;
      }

      // 3) THRGroupGate -> NoiseGate (Slot 0)
      if (gate && isThrEnabled(gate, false)) {
        STATE.bypass[0] = 0;
        STATE.params[0][0] = parseThrNum(gate, ['Thresh', 'Threshold'], 0.38);
        STATE.params[0][2] = parseThrNum(gate, ['Decay', 'Release'], 0.30);
      }

      // 4) THRGroupFX1 (Compressor) -> VM-COMP (Slot 5)
      if (fx1 && isThrEnabled(fx1, false)) {
        STATE.bypass[5] = 0;
        STATE.params[5][0] = 0.5; // Opto / Studio Comp
        STATE.params[5][1] = 1.0 - parseThrNum(fx1, ['Sustain', 'Comp', 'Level'], 0.45) * 0.65;
        STATE.params[5][6] = parseThrNum(fx1, ['Level', 'Output'], 0.55);
      }

      // 5) THRGroupFX2 (Modulation: Flanger / Phaser / Chorus / Tremolo) -> Slot 7 or Slot 8
      if (fx2 && isThrEnabled(fx2, false)) {
        const m = String(fx2['@model'] || fx2.Model || 'Chorus').toLowerCase();
        if (m.includes('flang')) {
          STATE.bypass[7] = 0;
          STATE.params[7][0] = parseThrNum(fx2, ['Freq', 'Speed', 'Rate'], 0.25);
          STATE.params[7][1] = parseThrNum(fx2, ['Depth'], 0.65);
          STATE.params[7][3] = parseThrNum(fx2, ['Feedback', 'Regen'], 0.55);
          STATE.params[7][7] = parseThrNum(fx2, ['Mix', 'Level'], 0.55);
        } else {
          STATE.bypass[8] = 0;
          STATE.params[8][0] = m.includes('phas') ? 0.25 : (m.includes('trem') ? 0.75 : 0.0);
          STATE.params[8][1] = parseThrNum(fx2, ['Freq', 'Speed', 'Rate'], 0.32);
          STATE.params[8][2] = parseThrNum(fx2, ['Depth'], 0.52);
          STATE.params[8][3] = parseThrNum(fx2, ['Feedback'], 0.35);
          STATE.params[8][6] = parseThrNum(fx2, ['Mix', 'Level'], 0.45);
        }
      }

      // 6) THRGroupFX3 (Delay / Tape Echo) -> TapeEcho (Slot 9)
      if (fx3 && isThrEnabled(fx3, false)) {
        STATE.bypass[9] = 0;
        STATE.params[9][1] = parseThrNum(fx3, ['Time', 'DelayTime'], 0.42);
        STATE.params[9][2] = parseThrNum(fx3, ['Feedback'], 0.44);
        STATE.params[9][5] = parseThrNum(fx3, ['Tone', 'HighCut'], 0.55);
        STATE.params[9][7] = parseThrNum(fx3, ['Mix', 'Level'], 0.34);
      }

      // 7) THRGroupFX4 (Reverb) -> StudioReverb (Slot 10)
      if (fx4 && isThrEnabled(fx4, false)) {
        const rm = String(fx4['@model'] || fx4.Model || 'Hall').toLowerCase();
        STATE.bypass[10] = 0;
        STATE.params[10][0] = rm.includes('spring') ? 0.5 : (rm.includes('plate') ? 0.25 : (rm.includes('room') ? 1.0 : 0.0));
        STATE.params[10][1] = parseThrNum(fx4, ['Time', 'Decay', 'Reverb'], 0.50);
        STATE.params[10][3] = parseThrNum(fx4, ['Tone', 'Damp'], 0.45);
        STATE.params[10][6] = parseThrNum(fx4, ['Mix', 'Level'], 0.32);
      }

      STATE.customPresetTitle = `THR-II: ${presetTitle}`;
      if (nameEl) nameEl.textContent = presetTitle;
      if (metaEl) metaEl.textContent = `${ampLabel} · Loaded live`;
      const badge = document.getElementById('thrActiveAmpBadge');
      if (badge) badge.textContent = ampLabel;

      await initAudioEngine();
      syncAllParamsToWorklet();
      refreshAllUiFromState();
      updateOledScreen();
    } catch (err) {
      if (nameEl) nameEl.textContent = file.name;
      if (metaEl) metaEl.textContent = `THR-II parse error: ${err.message || 'invalid JSON'}`;
    }
  }

  async function handleNeuralFile(file) {
    if (/\.thrl6p$/i.test(file.name)) {
      return handleThrPresetFile(file);
    }
    const buf = await file.arrayBuffer();
    let arch = 'NAM / JSON';
    let srText = '48 kHz';
    let calText = '+12 dBu';
    try {
      const txt = new TextDecoder().decode(buf.slice(0, Math.min(buf.byteLength, 32768)));
      const json = JSON.parse(txt);
      if (json.architecture) arch = json.architecture;
      else if (json.model_data && json.model_data.model) arch = json.model_data.model;
      if (json.sample_rate) srText = `${(json.sample_rate / 1000).toFixed(1)} kHz`;
      if (json.metadata && json.metadata.input_level_dbu !== undefined) {
        calText = `${json.metadata.input_level_dbu} dBu`;
      }
    } catch (_) {
      // Partial/large JSON or binary model
    }
    document.getElementById('neuralModelName').textContent = file.name;
    document.getElementById('neuralModelMeta').textContent = `${arch} · ${srText} · ${calText}`;
    setBypass(3, false);
    setParam(3, 0, 1.0);
    document.getElementById('neuralPresetSelect').value = '1';

    await initAudioEngine();
    sendWorklet({ type: 'loadNeural', bytes: buf, name: file.name }, [buf]);
  }

  async function handleCabIrFile(file) {
    const buf = await file.arrayBuffer();
    document.getElementById('cabIrMeta').textContent = `${file.name} · ${(buf.byteLength / 1024).toFixed(1)} KB WAV`;
    setBypass(4, false);
    setParam(4, 0, 1.0);
    document.getElementById('cabSelect').value = '1';

    await initAudioEngine();
    sendWorklet({ type: 'loadCabIr', bytes: buf, name: file.name }, [buf]);
  }

  // ==================== PRO-Q MATH & INTERACTION ====================
  function evalBandResponseDb(bandIdx, freqHz, dynActivity = 0) {
    const base = 3 + bandIdx * 8;
    if ((STATE.params[6][base] || 0) < 0.5) return 0;
    const typeVal = STATE.params[6][base + 1] ?? 0;
    const f0 = normToLogFreq(STATE.params[6][base + 2] ?? 0.5, 20, 20000);
    const gainDb = lerp(-24, 24, STATE.params[6][base + 3] ?? 0.5);
    const q = 0.25 * Math.pow(64, STATE.params[6][base + 4] ?? 0.4);
    const dynDb = lerp(-18, 18, STATE.params[6][base + 5] ?? 0.5) * dynActivity;
    const g = gainDb + dynDb;

    const ratio = freqHz / f0;
    const logDist = Math.log2(Math.max(ratio, 1e-4));

    if (typeVal < 0.08) {
      // Bell
      const bw = 1 / Math.max(0.25, q);
      return g * Math.exp(-0.5 * Math.pow(logDist / (bw * 0.55), 2));
    }
    if (typeVal < 0.25) {
      // Low Shelf
      return g / (1 + Math.pow(ratio, 2.2));
    }
    if (typeVal < 0.42) {
      // High Shelf
      return g / (1 + Math.pow(1 / Math.max(ratio, 1e-4), 2.2));
    }
    if (typeVal < 0.58) {
      // Low Cut (HPF)
      return -12 * Math.log2(1 + Math.pow(f0 / Math.max(freqHz, 1), 4));
    }
    if (typeVal < 0.75) {
      // High Cut (LPF)
      return -12 * Math.log2(1 + Math.pow(freqHz / Math.max(f0, 1), 4));
    }
    if (typeVal < 0.91) {
      // Notch
      const bw = 0.22 / Math.max(0.5, q);
      return -28 * Math.exp(-0.5 * Math.pow(logDist / bw, 2));
    }
    // Bandpass
    return -10 * Math.abs(logDist) * Math.max(0.5, q * 0.5);
  }

  let proqDragBand = -1;
  let proqHover = null;

  function setupProQInteraction() {
    const canvas = document.getElementById('proqCanvas');
    const tip = document.getElementById('proqHoverTip');

    const getCoords = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top, w: rect.width, h: rect.height };
    };

    const hitTestBand = (x, y, w, h) => {
      const padT = 18, padB = 92;
      const plotH = h - padT - padB;
      for (let b = 0; b < 8; b++) {
        const base = 3 + b * 8;
        if ((STATE.params[6][base] || 0) < 0.5) continue;
        const bx = (STATE.params[6][base + 2] ?? 0.5) * w;
        const by = padT + (1 - (STATE.params[6][base + 3] ?? 0.5)) * plotH;
        if (Math.hypot(x - bx, y - by) < 15) return b;
      }
      return -1;
    };

    canvas.addEventListener('pointerdown', (e) => {
      const { x, y, w, h } = getCoords(e);
      const hit = hitTestBand(x, y, w, h);
      if (hit >= 0) {
        proqDragBand = hit;
        STATE.selectedBand = hit;
        rebuildProQPod();
        canvas.setPointerCapture(e.pointerId);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const { x, y, w, h } = getCoords(e);
      const padT = 18, padB = 92;
      const plotH = Math.max(100, h - padT - padB);
      const fNorm = clamp(x / w, 0, 1);
      const gNorm = clamp(1 - (y - padT) / plotH, 0, 1);
      proqHover = { x, y, hz: normToLogFreq(fNorm), db: lerp(-24, 24, gNorm) };

      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
      tip.style.opacity = '1';
      tip.textContent = `${fmtFreq()(fNorm)} (${hzToNote(proqHover.hz)}) · ${proqHover.db >= 0 ? '+' : ''}${proqHover.db.toFixed(1)} dB`;

      if (proqDragBand >= 0) {
        const base = 3 + proqDragBand * 8;
        if (e.altKey) {
          setParam(6, base + 5, gNorm);
        } else if (e.shiftKey) {
          setParam(6, base + 4, gNorm);
        } else {
          setParam(6, base + 2, fNorm);
          setParam(6, base + 3, gNorm);
        }
      }
    });

    canvas.addEventListener('pointerup', (e) => {
      proqDragBand = -1;
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    });

    canvas.addEventListener('pointerleave', () => {
      proqHover = null;
      tip.style.opacity = '0';
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const base = 3 + STATE.selectedBand * 8;
      const curQ = STATE.params[6][base + 4] ?? 0.4;
      setParam(6, base + 4, clamp(curQ - Math.sign(e.deltaY) * 0.04, 0, 1));
    }, { passive: false });

    canvas.addEventListener('dblclick', (e) => {
      const { x, y, w, h } = getCoords(e);
      const padT = 18, padB = 92;
      const plotH = Math.max(100, h - padT - padB);
      const fNorm = clamp(x / w, 0, 1);
      const gNorm = clamp(1 - (y - padT) / plotH, 0, 1);
      // Find first disabled band, or reuse selected
      let target = STATE.selectedBand;
      for (let b = 0; b < 8; b++) {
        if ((STATE.params[6][3 + b * 8] || 0) < 0.5) { target = b; break; }
      }
      const base = 3 + target * 8;
      setParam(6, base, 1.0);
      setParam(6, base + 2, fNorm);
      setParam(6, base + 3, gNorm);
      STATE.selectedBand = target;
      rebuildProQPod();
    });
  }

  // ==================== WAVE & FREQUENCY PROFILE CAPTURE + AUTO-TUNE ====================
  const TARGET_PROFILE_CACHE = new Map();

  function interpolateBandsTo128(bands8) {
    const out = new Float32Array(128);
    const bandNorms = BAND_FREQS.map((f) => logFreqToNorm(f));
    for (let i = 0; i < 128; i++) {
      const x = i / 127;
      if (x <= bandNorms[0]) {
        out[i] = bands8[0];
      } else if (x >= bandNorms[7]) {
        out[i] = bands8[7];
      } else {
        let seg = 0;
        while (seg < 6 && x > bandNorms[seg + 1]) seg++;
        const t = (x - bandNorms[seg]) / Math.max(1e-6, bandNorms[seg + 1] - bandNorms[seg]);
        // Smooth cosine interpolation for a musical analog-style target wave
        const mu = 0.5 * (1 - Math.cos(Math.PI * t));
        out[i] = lerp(bands8[seg], bands8[seg + 1], mu);
      }
    }
    return out;
  }

  function sampleBins128AtNorm(bins128, norm) {
    const pos = clamp(norm, 0, 1) * 127;
    const i0 = Math.floor(pos);
    const i1 = Math.min(127, i0 + 1);
    return lerp(bins128[i0], bins128[i1], pos - i0);
  }

  function getActiveTargetCurve() {
    const prof = STATE.waveTuner.profile;
    if (!prof || prof === 'off') return null;
    if (prof === 'captured') {
      if (!STATE.waveTuner.capturedBins128 || !STATE.waveTuner.capturedBands8) return null;
      return {
        label: STATE.waveTuner.capturedLabel || 'Captured Reference',
        bins128: STATE.waveTuner.capturedBins128,
        bands8: STATE.waveTuner.capturedBands8,
        targetRmsDb: STATE.waveTuner.capturedRmsDb ?? -14.0,
      };
    }
    const def = TARGET_PROFILES[prof];
    if (!def) return null;
    let bins128 = TARGET_PROFILE_CACHE.get(prof);
    if (!bins128) {
      bins128 = interpolateBandsTo128(def.bands8);
      TARGET_PROFILE_CACHE.set(prof, bins128);
    }
    return {
      label: def.label,
      bins128,
      bands8: def.bands8,
      targetRmsDb: def.targetRmsDb ?? -14.0,
    };
  }

  function setWaveTunerStatus(text, isMatched = false) {
    const el = document.getElementById('waveTunerStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('matched', Boolean(isMatched));
  }

  function flashButton(id, tempLabel) {
    const btn = document.getElementById(id);
    if (!btn) return;
    const orig = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = orig;
    if (tempLabel) btn.textContent = tempLabel;
    btn.classList.add('wt-flash');
    clearTimeout(btn._flashTimer);
    btn._flashTimer = setTimeout(() => {
      btn.classList.remove('wt-flash');
      if (tempLabel) btn.textContent = orig;
    }, 1800);
  }

  function smoothBins128(src, passes = 2) {
    let cur = new Float32Array(src);
    let tmp = new Float32Array(128);
    for (let p = 0; p < passes; p++) {
      for (let i = 0; i < 128; i++) {
        const a = cur[Math.max(0, i - 1)];
        const b = cur[i];
        const c = cur[Math.min(127, i + 1)];
        tmp[i] = a * 0.25 + b * 0.5 + c * 0.25;
      }
      cur.set(tmp);
    }
    return cur;
  }

  function captureLiveSpectrum() {
    const raw = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
      raw[i] = STATE.playing
        ? TELEM.fftInstant[i] * 0.6 + TELEM.fftAvg[i] * 0.4
        : TELEM.fftInstant[i];
    }
    // Center around audible mid-band mean (bins 22..106 ~ 85Hz..9kHz)
    let sum = 0;
    let cnt = 0;
    for (let i = 22; i <= 106; i++) {
      sum += raw[i];
      cnt++;
    }
    const meanDb = cnt ? sum / cnt : -48;
    const rel = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
      rel[i] = clamp(raw[i] - meanDb, -14, 14);
    }
    const smoothed = smoothBins128(rel, 2);
    const bands8 = BAND_FREQS.map((hz) => sampleBins128AtNorm(smoothed, logFreqToNorm(hz)));

    const pk = Math.max(TELEM.outPkL, TELEM.outPkR);
    const liveRms = STATE.playing && pk > 0.002 ? clamp(20 * Math.log10(pk * 0.707), -24, -8) : -14.0;

    STATE.waveTuner.capturedBins128 = smoothed;
    STATE.waveTuner.capturedBands8 = bands8;
    STATE.waveTuner.capturedLabel = 'Captured Live Spectrum';
    STATE.waveTuner.capturedRmsDb = liveRms;
    STATE.waveTuner.profile = 'captured';

    const sel = document.getElementById('targetProfileSelect');
    if (sel) sel.value = 'captured';

    flashButton('btnCaptureLive', 'CAPTURED ✓');
    setWaveTunerStatus(`CAPTURED LIVE · ${liveRms.toFixed(1)} dBFS`, false);
  }

  // Pure-JS iterative radix-2 Cooley-Tukey FFT for reference audio file decoding
  function fftRadix2(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wlenRe = Math.cos(ang);
      const wlenIm = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let wRe = 1;
        let wIm = 0;
        for (let j = 0; j < half; j++) {
          const uRe = re[i + j];
          const uIm = im[i + j];
          const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
          const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
          re[i + j] = uRe + vRe;
          im[i + j] = uIm + vIm;
          re[i + j + half] = uRe - vRe;
          im[i + j + half] = uIm - vIm;
          const nextWRe = wRe * wlenRe - wIm * wlenIm;
          wIm = wRe * wlenIm + wIm * wlenRe;
          wRe = nextWRe;
        }
      }
    }
  }

  function analyzeAudioBufferSpectrum(audioBuffer) {
    const sr = audioBuffer.sampleRate || 48000;
    const len = audioBuffer.length;
    const chCount = Math.min(2, audioBuffer.numberOfChannels);
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = chCount > 1 ? audioBuffer.getChannelData(1) : ch0;

    const fftSize = 2048;
    const half = fftSize >> 1;
    const re = new Float32Array(fftSize);
    const im = new Float32Array(fftSize);
    const hann = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    }

    const powerAcc = new Float64Array(half);
    const maxWindows = 28;
    const usableLen = Math.max(0, len - fftSize);
    let activeWindows = 0;
    let totalRmsSq = 0;

    for (let w = 0; w < maxWindows; w++) {
      const start = maxWindows > 1 ? Math.floor((w / (maxWindows - 1)) * usableLen) : 0;
      let frameSq = 0;
      for (let i = 0; i < fftSize; i++) {
        const idx = start + i;
        const s = idx < len ? 0.5 * (ch0[idx] + ch1[idx]) : 0;
        frameSq += s * s;
        re[i] = s * hann[i];
        im[i] = 0;
      }
      const frameRms = Math.sqrt(frameSq / fftSize);
      if (frameRms < 0.002 && maxWindows > 4) continue; // skip near-silent frames
      fftRadix2(re, im);
      for (let k = 1; k < half; k++) {
        powerAcc[k] += re[k] * re[k] + im[k] * im[k];
      }
      totalRmsSq += frameSq / fftSize;
      activeWindows++;
    }

    // Fallback if entire file was very quiet
    if (activeWindows === 0) {
      for (let i = 0; i < fftSize; i++) {
        const s = i < len ? 0.5 * (ch0[i] + ch1[i]) : 0;
        re[i] = s * hann[i];
        im[i] = 0;
      }
      fftRadix2(re, im);
      for (let k = 1; k < half; k++) {
        powerAcc[k] = re[k] * re[k] + im[k] * im[k];
      }
      activeWindows = 1;
      totalRmsSq = 1e-4;
    }

    const rmsDb = clamp(10 * Math.log10(totalRmsSq / activeWindows + 1e-9), -28, -6);

    // Map linear FFT power bins -> 128 log-frequency bins (20Hz..20kHz)
    const binHz = sr / fftSize;
    const rawDb128 = new Float32Array(128);
    for (let b = 0; b < 128; b++) {
      const fLo = normToLogFreq(Math.max(0, (b - 0.6) / 127));
      const fHi = normToLogFreq(Math.min(1, (b + 0.6) / 127));
      const kLo = clamp(Math.floor(fLo / binHz), 1, half - 1);
      const kHi = clamp(Math.ceil(fHi / binHz), kLo, half - 1);
      let pSum = 0;
      let pCnt = 0;
      for (let k = kLo; k <= kHi; k++) {
        pSum += powerAcc[k] / activeWindows;
        pCnt++;
      }
      const avgP = pSum / Math.max(1, pCnt);
      rawDb128[b] = 10 * Math.log10(avgP + 1e-12);
    }

    // Center relative to audible band mean (100Hz..10kHz)
    let sum = 0;
    let cnt = 0;
    for (let b = 22; b <= 106; b++) {
      sum += rawDb128[b];
      cnt++;
    }
    const meanDb = cnt ? sum / cnt : 0;
    const rel = new Float32Array(128);
    for (let b = 0; b < 128; b++) {
      rel[b] = clamp(rawDb128[b] - meanDb, -14, 14);
    }
    const bins128 = smoothBins128(rel, 2);
    const bands8 = BAND_FREQS.map((hz) => sampleBins128AtNorm(bins128, logFreqToNorm(hz)));
    return { bins128, bands8, rmsDb };
  }

  async function handleRefAudioFile(file) {
    if (!file) return;
    setWaveTunerStatus(`DECODING ${file.name.slice(0, 22)}...`, false);
    try {
      const arrayBuf = await file.arrayBuffer();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = audioCtx || new AudioCtx();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const { bins128, bands8, rmsDb } = analyzeAudioBufferSpectrum(decoded);
      if (!audioCtx && ctx && typeof ctx.close === 'function') {
        ctx.close().catch(() => {});
      }

      const shortName = file.name.replace(/\.[^.]+$/, '').slice(0, 26);
      STATE.waveTuner.capturedBins128 = bins128;
      STATE.waveTuner.capturedBands8 = bands8;
      STATE.waveTuner.capturedLabel = `Ref: ${shortName}`;
      STATE.waveTuner.capturedRmsDb = rmsDb;
      STATE.waveTuner.profile = 'captured';

      const sel = document.getElementById('targetProfileSelect');
      if (sel) sel.value = 'captured';

      flashButton('btnLoadRefAudio', 'REF LOADED ✓');
      setWaveTunerStatus(`REF: ${shortName} · ${rmsDb.toFixed(1)} dBFS`, false);
    } catch (err) {
      console.warn('Reference audio decode failed:', err);
      setWaveTunerStatus('AUDIO DECODE ERROR · TRY WAV/MP3', false);
    }
  }

  function evalCompositeEqDb(freqHz) {
    let total = 0;
    for (let b = 0; b < 8; b++) total += evalBandResponseDb(b, freqHz, 0);
    return total;
  }

  function autoTuneToWave() {
    // If target is off, activate captured reference (if present) or Mastering Balanced
    if (STATE.waveTuner.profile === 'off') {
      STATE.waveTuner.profile = STATE.waveTuner.capturedBands8 ? 'captured' : 'mastering_balanced';
      const sel = document.getElementById('targetProfileSelect');
      if (sel) sel.value = STATE.waveTuner.profile;
    }
    if (STATE.waveTuner.profile === 'captured' && !STATE.waveTuner.capturedBands8) {
      captureLiveSpectrum();
    }

    const target = getActiveTargetCurve();
    if (!target) {
      setWaveTunerStatus('NO TARGET PROFILE SELECTED', false);
      return;
    }

    // Enable Pro-Q EQ slot (slot 6) & all 8 bands
    setBypass(6, false);

    // Measure current spectrum at the 8 Pro-Q frequencies
    const curEqDb = BAND_FREQS.map((hz) => evalCompositeEqDb(hz));
    let measuredRel = curEqDb;
    if (STATE.playing) {
      const liveRaw = BAND_FREQS.map((hz) => {
        const norm = logFreqToNorm(hz);
        return sampleBins128AtNorm(TELEM.fftInstant, norm) * 0.65
          + sampleBins128AtNorm(TELEM.fftAvg, norm) * 0.35;
      });
      const liveMean = liveRaw.reduce((a, b) => a + b, 0) / liveRaw.length;
      measuredRel = liveRaw.map((v) => v - liveMean);
    }

    // Compute exact dB delta (80% match, clamped to ±10 dB)
    const startGains = [];
    const targetGainsNorm = [];
    const achievedGainsDb = [];

    for (let b = 0; b < 8; b++) {
      const base = 3 + b * 8;
      const curGainNorm = STATE.params[6][base + 3] ?? 0.5;
      startGains.push(curGainNorm);

      // Configure band to Bell at BAND_FREQS[b] with musical Q
      setParam(6, base, 1.0);
      setParam(6, base + 1, 0.0); // Bell
      setParam(6, base + 2, logFreqToNorm(BAND_FREQS[b]));
      setParam(6, base + 4, 0.36); // Q ~ 1.1
      setParam(6, base + 5, 0.5);  // Neutral dynamic range

      const deltaDb = target.bands8[b] - measuredRel[b];
      const baseDb = STATE.playing ? curEqDb[b] : curEqDb[b];
      const newGainDb = clamp(baseDb + deltaDb * 0.80, -10, 10);
      achievedGainsDb.push(newGainDb);
      targetGainsNorm.push(clamp((newGainDb + 24) / 48, 0, 1));
    }

    // Auto-adjust Master Output Gain to match target loudness (~ -14 dBFS RMS)
    const desiredRmsDb = clamp(target.targetRmsDb ?? -14.0, -18, -10);
    const curOutNorm = STATE.params[11][1] ?? 0.5;
    const curOutDb = lerp(-18, 6, curOutNorm);
    const meanEqShift = achievedGainsDb.reduce((a, b) => a + b, 0) / 8;
    const pk = Math.max(TELEM.outPkL, TELEM.outPkR);
    const curRmsDb = STATE.playing && pk > 0.002
      ? clamp(20 * Math.log10(pk * 0.707), -32, -4)
      : clamp(-14.0 + (curOutDb - lerp(-18, 6, 0.72)), -26, -6);
    const makeupDb = clamp(desiredRmsDb - (curRmsDb + meanEqShift * 0.45), -6, 6);
    const targetOutNorm = clamp((curOutDb + makeupDb + 18) / 24, 0.15, 0.96);
    const achievedRmsDb = clamp(curRmsDb + meanEqShift * 0.45 + (lerp(-18, 6, targetOutNorm) - curOutDb), -24, -6);

    // Smoothly animate EQ band gains & output gain over 220ms
    if (STATE.waveTuner.animRaf) cancelAnimationFrame(STATE.waveTuner.animRaf);
    const t0 = performance.now();
    const durationMs = 220;

    const stepAnim = (now) => {
      const rawT = clamp((now - t0) / durationMs, 0, 1);
      const ease = 1 - Math.pow(1 - rawT, 3);
      for (let b = 0; b < 8; b++) {
        const base = 3 + b * 8;
        setParam(6, base + 3, lerp(startGains[b], targetGainsNorm[b], ease));
      }
      const nextOut = lerp(curOutNorm, targetOutNorm, ease);
      setParam(11, 1, nextOut);
      const outSlider = document.getElementById('globalOut');
      const outVal = document.getElementById('globalOutVal');
      if (outSlider) outSlider.value = String(nextOut);
      if (outVal) outVal.textContent = fmtDb(-24, 24)(nextOut);

      if (rawT < 1) {
        STATE.waveTuner.animRaf = requestAnimationFrame(stepAnim);
      } else {
        STATE.waveTuner.animRaf = null;
        rebuildProQPod();
      }
    };
    STATE.waveTuner.animRaf = requestAnimationFrame(stepAnim);

    // Compute residual match accuracy
    let errSum = 0;
    for (let b = 0; b < 8; b++) {
      const predictedDb = STATE.playing
        ? measuredRel[b] + (achievedGainsDb[b] - curEqDb[b])
        : achievedGainsDb[b];
      errSum += Math.abs(target.bands8[b] - predictedDb);
    }
    const avgErr = Math.max(0.2, errSum / 8);

    flashButton('btnAutoTuneWave', 'TUNED ✓');
    setWaveTunerStatus(`MATCHED ±${avgErr.toFixed(1)} dB · ${achievedRmsDb.toFixed(1)} dBFS`, true);
  }

  function buildCurrentPresetObject(customName) {
    const cur = PRESETS[STATE.presetIndex] || PRESETS[0] || {};
    const baseName = (STATE.customPresetTitle || cur.name || 'VRIL Rig').replace(/\s*\(Tuned\)$/i, '');
    const name = (customName && customName.trim()) ? customName.trim() : `${baseName} (Tuned)`;
    const target = getActiveTargetCurve();
    const patch = {};
    for (let s = 0; s < 15; s++) {
      const slotObj = {};
      for (const k of Object.keys(STATE.params[s])) {
        const val = STATE.params[s][k];
        if (typeof val === 'number' && Number.isFinite(val)) {
          slotObj[k] = Math.round(val * 10000) / 10000;
        }
      }
      patch[s] = slotObj;
    }
    return {
      name,
      genre: cur.genre && cur.genre !== 'Combo Rigs' ? cur.genre : 'User Tuned',
      category: 'User Tuned',
      device: cur.device || 'VRIL 11-Slot Modular Chain',
      desc: target
        ? `Wave-tuned to ${target.label} with Pro-Q 4 8-band auto-match.`
        : 'User-tuned 11-slot VRIL Studio preset.',
      source: STATE.source,
      view: STATE.activeView === 'all' ? 'proq' : STATE.activeView,
      bypass: STATE.bypass.slice(0, 11).map((v) => (v ? 1 : 0)),
      patch,
      userTuned: true,
    };
  }

  function saveTunedPreset() {
    const cur = PRESETS[STATE.presetIndex] || PRESETS[0] || {};
    const baseName = (STATE.customPresetTitle || cur.name || 'VRIL Rig').replace(/\s*\(Tuned\)$/i, '');
    const defaultName = `${baseName} (Tuned)`;
    const entered = window.prompt('Save tuned preset to VRIL Preset Deck:', defaultName);
    if (entered === null) return; // User cancelled

    const presetObj = buildCurrentPresetObject(entered || defaultName);
    const existing = loadUserPresetsFromStorage().filter((p) => p.name !== presetObj.name);
    existing.unshift(presetObj);
    saveUserPresetsToStorage(existing);

    PRESETS = loadPresetBank();
    STATE.presetIndex = 0;
    STATE.customPresetTitle = null;

    buildPresetDeckBrowser();
    populateQuickPresetSelect(getFilteredPresets());
    updateOledScreen();

    flashButton('btnSaveTunedPreset', 'SAVED ✓');
    setWaveTunerStatus(`SAVED "${presetObj.name.slice(0, 22)}"`, true);
  }

  async function exportPresetJson() {
    const presetObj = buildCurrentPresetObject();
    const json = JSON.stringify(presetObj, null, 2);
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(json);
        copied = true;
      }
    } catch (_) {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = json;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        copied = true;
      } catch (_) {
        copied = false;
      }
    }
    flashButton('btnExportPresetJson', copied ? 'COPIED ✓' : 'EXPORTED');
    setWaveTunerStatus(copied ? 'PRESET JSON COPIED TO CLIPBOARD' : 'COPY BLOCKED BY BROWSER', copied);
  }

  function setupWaveTuner() {
    const sel = document.getElementById('targetProfileSelect');
    const btnCap = document.getElementById('btnCaptureLive');
    const btnRef = document.getElementById('btnLoadRefAudio');
    const refInput = document.getElementById('refAudioFile');
    const btnAuto = document.getElementById('btnAutoTuneWave');
    const btnSave = document.getElementById('btnSaveTunedPreset');
    const btnExport = document.getElementById('btnExportPresetJson');

    if (sel) {
      sel.addEventListener('change', () => {
        STATE.waveTuner.profile = sel.value;
        if (sel.value === 'off') {
          setWaveTunerStatus('TARGET LINE HIDDEN', false);
        } else if (sel.value === 'captured') {
          if (STATE.waveTuner.capturedBins128) {
            setWaveTunerStatus(`TARGET: ${STATE.waveTuner.capturedLabel}`, false);
          } else {
            setWaveTunerStatus('CLICK CAPTURE LIVE OR LOAD REF AUDIO', false);
          }
        } else {
          const def = TARGET_PROFILES[sel.value];
          setWaveTunerStatus(`TARGET: ${def ? def.label : sel.value}`, false);
        }
      });
    }

    if (btnCap) btnCap.addEventListener('click', captureLiveSpectrum);
    if (btnRef && refInput) {
      btnRef.addEventListener('click', () => refInput.click());
      refInput.addEventListener('change', () => {
        if (refInput.files && refInput.files[0]) handleRefAudioFile(refInput.files[0]);
        refInput.value = '';
      });
    }
    if (btnAuto) btnAuto.addEventListener('click', autoTuneToWave);
    if (btnSave) btnSave.addEventListener('click', saveTunedPreset);
    if (btnExport) btnExport.addEventListener('click', exportPresetJson);
  }

  // ==================== TELEMETRY & PREVIEW SIMULATION ====================
  function computeSpectrumFromScope(scope, outDb) {
    // Lightweight 128-bin log-spaced Goertzel/DFT energy estimator from 256-sample scope
    const N = scope.length;
    for (let b = 0; b < 128; b++) {
      const freqNorm = b / 127;
      // Map to 1..96 cycles across the 256-sample window
      const k = 0.7 * Math.pow(128, freqNorm);
      const omega = (2 * Math.PI * k) / N;
      let re = 0, im = 0;
      for (let n = 0; n < N; n += 2) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / N));
        const s = scope[n] * w;
        const ang = omega * n;
        re += s * Math.cos(ang);
        im -= s * Math.sin(ang);
      }
      const mag = Math.sqrt(re * re + im * im) / (N * 0.25);
      const db = clamp(20 * Math.log10(mag + 1e-5), -90, 0);
      outDb[b] = lerp(outDb[b], db, 0.32);
    }
  }

  function updateTelemetry(nowMs) {
    const t = nowMs * 0.001;
    const wasmActive = STATE.engineMode === 'wasm' && (nowMs - TELEM.lastWasmTelemMs) < 400;

    if (wasmActive) {
      const r = TELEM.raw;
      TELEM.inPkL = r[0]; TELEM.inPkR = r[1];
      TELEM.outPkL = r[2]; TELEM.outPkR = r[3];
      TELEM.inRmsL = lerp(TELEM.inRmsL || 0, r[4], 0.25);
      TELEM.inRmsR = lerp(TELEM.inRmsR || 0, r[5], 0.25);
      TELEM.outRmsL = lerp(TELEM.outRmsL, r[6], 0.25);
      TELEM.outRmsR = lerp(TELEM.outRmsR, r[7], 0.25);
      TELEM.grSmooth = lerp(TELEM.grSmooth, Math.abs(0.5 * (r[8] + r[9])), 0.25);
      TELEM.vuL = lerp(TELEM.vuL, Math.abs(r[8]), 0.18);
      TELEM.vuR = lerp(TELEM.vuR, Math.abs(r[9]), 0.18);

      if (!STATE.fftFrozen) {
        computeSpectrumFromScope(r.subarray(266, 522), TELEM.fftPre);
        computeSpectrumFromScope(r.subarray(522, 778), TELEM.fftInstant);
      }
    } else {
      // Smooth procedural preview telemetry so all 6 views look alive even in Preview / Standby mode
      const active = STATE.playing ? 1.0 : 0.12;
      const beat = Math.pow(0.5 + 0.5 * Math.sin(t * 7.2), 3);
      const groove = (0.38 + 0.45 * beat + 0.14 * Math.sin(t * 19.3)) * active;
      const compThresh = STATE.params[5][1] ?? 0.45;
      const compRatio = 1.5 + (STATE.params[5][2] ?? 0.35) * 10;
      const hiRatioBoost = (STATE.params[5][8] || 0) >= 0.5 ? 1.5 : 1.0;
      const gr = STATE.bypass[5] ? 0 : clamp((groove - compThresh * 0.65) * compRatio * 2.4 * hiRatioBoost, 0, 18);

      TELEM.inPkL = lerp(TELEM.inPkL, clamp(groove * (0.95 + 0.08 * Math.sin(t * 5)), 0, 1), 0.28);
      TELEM.inPkR = lerp(TELEM.inPkR, clamp(groove * (0.95 + 0.08 * Math.cos(t * 4.7)), 0, 1), 0.28);
      const outGain = 0.5 + (STATE.params[11][1] ?? 0.5) * 0.65;
      TELEM.outPkL = clamp(TELEM.inPkL * outGain * Math.pow(10, -gr / 40), 0, 1);
      TELEM.outPkR = clamp(TELEM.inPkR * outGain * Math.pow(10, -gr / 40), 0, 1);
      TELEM.grSmooth = lerp(TELEM.grSmooth, gr, 0.22);
      TELEM.vuL = lerp(TELEM.vuL, gr * (0.96 + 0.05 * Math.sin(t * 9)), 0.16);
      TELEM.vuR = lerp(TELEM.vuR, gr * (0.96 + 0.05 * Math.cos(t * 8.3)), 0.16);

      // Scroll GR history in TELEM.raw[10..266]
      TELEM.raw.copyWithin(10, 11, 266);
      TELEM.raw[265] = -gr;

      // Generate Pre/Post oscilloscope waveforms in TELEM.raw[266..522] & [522..778]
      const driveAmt = STATE.bypass[1] ? 1.0 : 1.0 + (STATE.params[1][1] ?? 0.48) * 5.0;
      const fBase = STATE.source === 2 ? 2.0 : (STATE.source === 3 ? 1.5 : 3.0);
      for (let i = 0; i < 256; i++) {
        const ph = (i / 256) * Math.PI * 2 * fBase + t * 4.0;
        const pre = (Math.sin(ph) * 0.62 + Math.sin(ph * 2.01) * 0.25 + Math.sin(ph * 3.03) * 0.13) * groove;
        const post = Math.tanh(pre * driveAmt) * 0.85;
        TELEM.raw[266 + i] = pre;
        TELEM.raw[522 + i] = post;
      }

      let scopeSumSq = 0;
      for (let i = 0; i < 256; i++) {
        const s = TELEM.raw[522 + i];
        scopeSumSq += s * s;
      }
      const scopeRms = Math.sqrt(scopeSumSq / 256) * outGain * Math.pow(10, -gr / 40);
      TELEM.outRmsL = lerp(TELEM.outRmsL, clamp(scopeRms, 0, TELEM.outPkL), 0.25);
      TELEM.outRmsR = lerp(TELEM.outRmsR, clamp(scopeRms, 0, TELEM.outPkR), 0.25);

      // Generate responsive Pre/Post FFT spectrum
      if (!STATE.fftFrozen) {
        for (let b = 0; b < 128; b++) {
          const hz = normToLogFreq(b / 127);
          const tilt = -18 * (b / 127);
          const hump = 12 * Math.exp(-0.5 * Math.pow((b - 28) / 16, 2)) * beat
            + 9 * Math.exp(-0.5 * Math.pow((b - 68) / 22, 2))
            + 5 * Math.sin(t * 6.5 + b * 0.25);
          const preDb = clamp((-58 + active * 34 + tilt + hump), -90, -2);
          let eqShift = 0;
          if (!STATE.bypass[6]) {
            for (let k = 0; k < 8; k++) eqShift += evalBandResponseDb(k, hz, 0.4 * beat);
          }
          const postDb = clamp(preDb + eqShift * 0.7, -90, 0);
          TELEM.fftPre[b] = lerp(TELEM.fftPre[b], preDb, 0.25);
          TELEM.fftInstant[b] = lerp(TELEM.fftInstant[b], postDb, 0.25);
        }
      }
    }

    // Update FFT Peak Hold, Average, and Waterfall history
    if (!STATE.fftFrozen) {
      for (let b = 0; b < 128; b++) {
        const v = TELEM.fftInstant[b];
        TELEM.fftPeak[b] = Math.max(v, TELEM.fftPeak[b] - 0.18);
        TELEM.fftAvg[b] = lerp(TELEM.fftAvg[b], v, 0.06);
      }
      TELEM.wfCounter++;
      if (TELEM.wfCounter >= 2) {
        TELEM.wfCounter = 0;
        const row = TELEM.waterfall.pop();
        for (let i = 0; i < 64; i++) {
          row[i] = 0.5 * (TELEM.fftInstant[i * 2] + TELEM.fftInstant[i * 2 + 1]);
        }
        TELEM.waterfall.unshift(row);
      }
    }

    // Update Wave Tuner live DSP Metrics HUD (~10 Hz throttle)
    if (nowMs - TELEM.lastMetricsHudMs >= 100) {
      TELEM.lastMetricsHudMs = nowMs;
      const metricsEl = document.getElementById('waveTunerMetrics');
      if (metricsEl) {
        const pkLin = Math.max(TELEM.outPkL, TELEM.outPkR);
        const rmsLin = Math.sqrt(0.5 * (TELEM.outRmsL * TELEM.outRmsL + TELEM.outRmsR * TELEM.outRmsR));
        const pkDb = pkLin > 0.0003 ? 20 * Math.log10(pkLin) : null;
        const rmsDb = rmsLin > 0.0003 ? 20 * Math.log10(rmsLin) : null;
        const crestDb = pkDb !== null && rmsDb !== null ? Math.max(0, pkDb - rmsDb) : null;
        const rmsStr = rmsDb !== null ? `${rmsDb.toFixed(1)} dB` : '--.- dB';
        const pkStr = pkDb !== null ? `${pkDb.toFixed(1)} dB` : '--.- dB';
        const crestStr = crestDb !== null ? `${crestDb.toFixed(1)} dB` : '--.- dB';
        const grStr = `-${TELEM.grSmooth.toFixed(1)} dB`;
        metricsEl.textContent = `RMS ${rmsStr} · PK ${pkStr} · CREST ${crestStr} · GR ${grStr}`;
        metricsEl.classList.toggle('hot', pkDb !== null && pkDb > -1.0);
      }
    }
  }

  // ==================== HIGH-DPI CANVAS HELPER ====================
  function prepCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  // ==================== RENDERER 0: TOPBAR STEREO LED METERS ====================
  function drawTopMeter(canvasId, pkL, pkR) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const drawBar = (y, level) => {
      const segs = 10;
      const segW = (w - (segs - 1) * 1.5) / segs;
      const lit = Math.round(clamp(level, 0, 1) * segs);
      for (let i = 0; i < segs; i++) {
        const on = i < lit;
        let col = '#10b981';
        if (i >= 7) col = '#f59e0b';
        if (i >= 9) col = '#f43f5e';
        ctx.fillStyle = on ? col : 'rgba(148, 163, 184, 0.14)';
        ctx.fillRect(i * (segW + 1.5), y, segW, 9);
      }
    };
    drawBar(3, pkL);
    drawBar(16, pkR);
  }

  // ==================== RAINBOW 3D LASER PARTICLE SWARM ENGINE ====================
  class ParticleSwarm {
    constructor(maxParticles = 90) {
      this.max = maxParticles;
      this.pool = new Array(maxParticles);
      this.count = 0;
      for (let i = 0; i < maxParticles; i++) {
        this.pool[i] = { x: 0, y: 0, vx: 0, vy: 0, hue: 180, life: 0, maxLife: 1, size: 2 };
      }
    }

    emit(x, y, vx, vy, hue, size = 2.2, maxLife = 34) {
      let p;
      if (this.count < this.max) {
        p = this.pool[this.count++];
      } else {
        let minIdx = 0;
        let minRatio = 2;
        for (let i = 0; i < this.max; i++) {
          const r = this.pool[i].life / this.pool[i].maxLife;
          if (r < minRatio) { minRatio = r; minIdx = i; }
        }
        p = this.pool[minIdx];
      }
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.hue = ((hue % 360) + 360) % 360;
      p.life = maxLife;
      p.maxLife = maxLife;
      p.size = size;
    }

    updateAndDraw(ctx, drag = 0.96, lift = -0.03) {
      if (this.count === 0) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = this.count - 1; i >= 0; i--) {
        const p = this.pool[i];
        p.life -= 1;
        if (p.life <= 0) {
          this.count--;
          const tmp = this.pool[i];
          this.pool[i] = this.pool[this.count];
          this.pool[this.count] = tmp;
          continue;
        }
        const prevX = p.x;
        const prevY = p.y;
        p.vx *= drag;
        p.vy = p.vy * drag + lift;
        p.x += p.vx;
        p.y += p.vy;

        const t = p.life / p.maxLife;
        const alpha = t * t;
        const r = p.size * (0.45 + 0.75 * t);
        const h = p.hue;

        // Tiny velocity sparkle tail
        const dx = p.x - prevX;
        const dy = p.y - prevY;
        if (dx * dx + dy * dy > 0.06) {
          ctx.strokeStyle = `hsla(${h}, 100%, 72%, ${(alpha * 0.68).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.7, r * 0.52);
          ctx.beginPath();
          ctx.moveTo(prevX - dx * 2.4, prevY - dy * 2.4);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }

        // Additive radial lens-flare glow
        const haloR = r * 3.5;
        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
        glow.addColorStop(0, `hsla(${h}, 100%, 92%, ${(alpha * 0.92).toFixed(3)})`);
        glow.addColorStop(0.32, `hsla(${h}, 100%, 68%, ${(alpha * 0.62).toFixed(3)})`);
        glow.addColorStop(1, `hsla(${h}, 100%, 55%, 0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Incandescent white-hot pinpoint core
        ctx.fillStyle = `hsla(${h}, 100%, 96%, ${(alpha * 0.95).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.65, r * 0.42), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.restore();
    }
  }

  const SWARM_PROQ = new ParticleSwarm(80);
  const SWARM_GR = new ParticleSwarm(60);
  const SWARM_WATERFALL = new ParticleSwarm(90);
  const SWARM_HIVE = new ParticleSwarm(90);

  // ==================== RENDERER 1: FABFILTER PRO-Q 4 CANVAS ====================
  function drawProQ(nowMs) {
    const canvas = document.getElementById('proqCanvas');
    const { ctx, w, h } = prepCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const padT = 18, padB = 92;
    const plotH = Math.max(100, h - padT - padB);
    const midY = padT + plotH * 0.5;
    const dbToY = (db) => midY - (db / 24) * (plotH * 0.5);

    // Log Frequency Grid
    const freqs = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000];
    ctx.font = '600 10px Geist, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    for (const f of freqs) {
      const x = logFreqToNorm(f) * w;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x, padT + plotH + 14);
    }

    // dB Grid
    ctx.textAlign = 'right';
    for (const db of [-18, -12, -6, 0, 6, 12, 18]) {
      const y = dbToY(db);
      ctx.strokeStyle = db === 0 ? 'rgba(148, 163, 184, 0.3)' : 'rgba(148, 163, 184, 0.09)';
      ctx.lineWidth = db === 0 ? 1.2 : 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.fillText(`${db > 0 ? '+' : ''}${db}`, w - 8, y - 3);
    }

    // Live Pre & Post FFT Spectrum
    if (STATE.showEqFft) {
      const traceSmoothFft = (arr, closeToBottom) => {
        ctx.beginPath();
        const ptsX = new Float32Array(128);
        const ptsY = new Float32Array(128);
        for (let i = 0; i < 128; i++) {
          ptsX[i] = (i / 127) * w;
          const norm = clamp((arr[i] + 90) / 90, 0, 1);
          ptsY[i] = padT + plotH - norm * plotH;
        }
        if (closeToBottom) {
          ctx.moveTo(0, padT + plotH);
          ctx.lineTo(ptsX[0], ptsY[0]);
        } else {
          ctx.moveTo(ptsX[0], ptsY[0]);
        }
        for (let i = 1; i < 127; i++) {
          const mx = (ptsX[i] + ptsX[i + 1]) * 0.5;
          const my = (ptsY[i] + ptsY[i + 1]) * 0.5;
          ctx.quadraticCurveTo(ptsX[i], ptsY[i], mx, my);
        }
        ctx.lineTo(ptsX[127], ptsY[127]);
        if (closeToBottom) {
          ctx.lineTo(w, padT + plotH);
          ctx.closePath();
        }
      };

      // Subtle Pre-FX ghost FFT
      traceSmoothFft(TELEM.fftPre, true);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
      ctx.fill();
      traceSmoothFft(TELEM.fftPre, false);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Full-spectrum translucent rainbow prism fill (violet -> cyan -> emerald -> gold -> magenta)
      traceSmoothFft(TELEM.fftInstant, true);
      const fftPrismGrad = ctx.createLinearGradient(0, 0, w, 0);
      fftPrismGrad.addColorStop(0, 'rgba(139, 92, 246, 0.28)');
      fftPrismGrad.addColorStop(0.26, 'rgba(34, 211, 238, 0.26)');
      fftPrismGrad.addColorStop(0.52, 'rgba(16, 185, 129, 0.25)');
      fftPrismGrad.addColorStop(0.76, 'rgba(250, 204, 21, 0.26)');
      fftPrismGrad.addColorStop(1, 'rgba(236, 72, 153, 0.28)');
      ctx.fillStyle = fftPrismGrad;
      ctx.fill();

      // Subtle bottom fade vignette so gridlines stay legible
      traceSmoothFft(TELEM.fftInstant, true);
      const fftFadeGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      fftFadeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
      fftFadeGrad.addColorStop(0.65, 'rgba(6, 10, 20, 0.08)');
      fftFadeGrad.addColorStop(1, 'rgba(4, 7, 15, 0.45)');
      ctx.fillStyle = fftFadeGrad;
      ctx.fill();

      // Additive glowing rainbow laser top edge
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      traceSmoothFft(TELEM.fftInstant, false);
      const fftEdgeGrad = ctx.createLinearGradient(0, 0, w, 0);
      fftEdgeGrad.addColorStop(0, 'rgba(167, 139, 250, 0.92)');
      fftEdgeGrad.addColorStop(0.25, 'rgba(34, 211, 238, 0.95)');
      fftEdgeGrad.addColorStop(0.5, 'rgba(52, 211, 153, 0.92)');
      fftEdgeGrad.addColorStop(0.76, 'rgba(251, 191, 36, 0.94)');
      fftEdgeGrad.addColorStop(1, 'rgba(244, 114, 182, 0.94)');
      ctx.strokeStyle = fftEdgeGrad;
      ctx.lineWidth = 2.6;
      ctx.shadowColor = 'rgba(56, 189, 248, 0.72)';
      ctx.shadowBlur = 11;
      ctx.stroke();

      traceSmoothFft(TELEM.fftInstant, false);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.0;
      ctx.shadowBlur = 4;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.restore();

      // Emit subtle rainbow micro-particles from live FFT peaks
      let fftPeakCount = 0;
      for (let i = 3; i < 125 && fftPeakCount < 2; i += 4) {
        const val = TELEM.fftInstant[i];
        if (val > -42 && val >= TELEM.fftInstant[i - 1] && val >= TELEM.fftInstant[i + 1] && Math.random() < 0.28) {
          const norm = clamp((val + 90) / 90, 0, 1);
          const px = (i / 127) * w;
          const py = padT + plotH - norm * plotH;
          const hue = (275 - (i / 127) * 245 + 360) % 360;
          SWARM_PROQ.emit(px, py, (Math.random() - 0.5) * 0.7, -0.55 - norm * 0.9, hue, 1.5 + norm * 1.1, 24 + Math.random() * 14);
          fftPeakCount++;
        }
      }
    }

    const dynPulse = 0.45 + 0.45 * Math.sin(nowMs * 0.006);
    const steps = 160;

    // Selected Band Individual Fill + Dynamic EQ Range Shading
    const sb = STATE.selectedBand;
    if ((STATE.params[6][3 + sb * 8] || 0) >= 0.5) {
      const bCol = BAND_COLORS[sb];
      ctx.beginPath();
      ctx.moveTo(0, midY);
      for (let i = 0; i <= steps; i++) {
        const x = (i / steps) * w;
        const hz = normToLogFreq(i / steps);
        const db = evalBandResponseDb(sb, hz, 0);
        ctx.lineTo(x, dbToY(clamp(db, -24, 24)));
      }
      ctx.lineTo(w, midY);
      ctx.closePath();
      ctx.fillStyle = `${bCol}26`;
      ctx.fill();

      // Dynamic range envelope
      const dynVal = lerp(-18, 18, STATE.params[6][3 + sb * 8 + 5] ?? 0.5);
      if (Math.abs(dynVal) > 0.3) {
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const x = (i / steps) * w;
          const hz = normToLogFreq(i / steps);
          const db = evalBandResponseDb(sb, hz, 1.0);
          const y = dbToY(clamp(db, -24, 24));
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `${bCol}aa`;
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Composite Glowing EQ Response Curve (2-pass neon laser bloom)
    const buildCompositePath = () => {
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const x = (i / steps) * w;
        const hz = normToLogFreq(i / steps);
        let totalDb = 0;
        for (let b = 0; b < 8; b++) totalDb += evalBandResponseDb(b, hz, dynPulse * 0.4);
        const y = dbToY(clamp(totalDb, -24, 24));
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    };
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Pass 1: Soft additive rainbow prismatic aura
    const eqAuraGrad = ctx.createLinearGradient(0, 0, w, 0);
    eqAuraGrad.addColorStop(0, 'rgba(167, 139, 250, 0.85)');
    eqAuraGrad.addColorStop(0.25, 'rgba(34, 211, 238, 0.9)');
    eqAuraGrad.addColorStop(0.5, 'rgba(52, 211, 153, 0.88)');
    eqAuraGrad.addColorStop(0.75, 'rgba(251, 191, 36, 0.94)');
    eqAuraGrad.addColorStop(1, 'rgba(244, 114, 182, 0.9)');
    buildCompositePath();
    ctx.strokeStyle = eqAuraGrad;
    ctx.lineWidth = 5.0;
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(251, 191, 36, 0.72)';
    ctx.shadowBlur = 18;
    ctx.stroke();

    // Pass 2: Incandescent 1.8px bright white-gold laser core
    buildCompositePath();
    ctx.strokeStyle = '#fffbeb';
    ctx.lineWidth = 1.8;
    ctx.shadowColor = 'rgba(254, 240, 138, 0.95)';
    ctx.shadowBlur = 7;
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();

    // Glowing Target Frequency Wave Line + 8-Band Delta Bars
    const activeTarget = getActiveTargetCurve();
    if (activeTarget && activeTarget.bins128) {
      // Subtle vertical delta bars at the 8 band nodes
      for (let b = 0; b < 8; b++) {
        const base = 3 + b * 8;
        if ((STATE.params[6][base] || 0) < 0.5) continue;
        const fNorm = STATE.params[6][base + 2] ?? logFreqToNorm(BAND_FREQS[b]);
        const bx = fNorm * w;
        const by = padT + (1 - (STATE.params[6][base + 3] ?? 0.5)) * plotH;
        const targetDb = sampleBins128AtNorm(activeTarget.bins128, fNorm);
        const ty = dbToY(clamp(targetDb, -24, 24));
        const diffPx = Math.abs(by - ty);
        if (diffPx > 2.5) {
          ctx.save();
          const barGrad = ctx.createLinearGradient(bx, by, bx, ty);
          barGrad.addColorStop(0, 'rgba(251, 191, 36, 0.25)');
          barGrad.addColorStop(1, 'rgba(34, 211, 238, 0.78)');
          ctx.strokeStyle = barGrad;
          ctx.lineWidth = 2.2;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx, ty);
          ctx.stroke();
          ctx.restore();
        }
        // Small luminous diamond marker on the target wave line
        ctx.save();
        ctx.fillStyle = '#67e8f9';
        ctx.shadowColor = 'rgba(34, 211, 238, 0.9)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(bx, ty - 3.8);
        ctx.lineTo(bx + 3.8, ty);
        ctx.lineTo(bx, ty + 3.8);
        ctx.lineTo(bx - 3.8, ty);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Animated marching-dash holographic cyan/gold Target Wave Line
      ctx.save();
      const waveGrad = ctx.createLinearGradient(0, 0, w, 0);
      waveGrad.addColorStop(0, '#22d3ee');
      waveGrad.addColorStop(0.45, '#a5f3fc');
      waveGrad.addColorStop(0.75, '#fcd34d');
      waveGrad.addColorStop(1, '#38bdf8');
      ctx.beginPath();
      for (let i = 0; i < 128; i++) {
        const x = (i / 127) * w;
        const y = dbToY(clamp(activeTarget.bins128[i], -24, 24));
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.setLineDash([8, 5]);
      ctx.lineDashOffset = -nowMs * 0.03;
      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = 2.3;
      ctx.shadowColor = 'rgba(34, 211, 238, 0.85)';
      ctx.shadowBlur = 13;
      ctx.stroke();
      ctx.lineDashOffset = 0;
      ctx.setLineDash([]);

      // Subtle Target HUD Label in top-left of Pro-Q plot
      ctx.shadowBlur = 0;
      ctx.font = '700 9.5px Geist, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(103, 232, 249, 0.92)';
      ctx.fillText(`TARGET WAVE · ${activeTarget.label.toUpperCase()}`, 12, padT + 12);
      ctx.restore();
    }

    // Draw 8 Draggable Color-Coded Band Nodes with Glowing Halo Rings
    for (let b = 0; b < 8; b++) {
      const base = 3 + b * 8;
      if ((STATE.params[6][base] || 0) < 0.5) continue;
      const bx = (STATE.params[6][base + 2] ?? 0.5) * w;
      const by = padT + (1 - (STATE.params[6][base + 3] ?? 0.5)) * plotH;
      const col = BAND_COLORS[b];
      const sel = b === STATE.selectedBand;

      // Dynamic range vertical bar on node + audio-driven micro-sparks
      const dynDb = lerp(-18, 18, STATE.params[6][base + 5] ?? 0.5);
      if (Math.abs(dynDb) > 0.3) {
        const dynY = dbToY(clamp(lerp(-24, 24, STATE.params[6][base + 3] ?? 0.5) + dynDb, -24, 24));
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx, dynY);
        ctx.stroke();

        // Emit subtle micro-sparks around active dynamic EQ nodes when audio drives them
        const binIdx = clamp(Math.round((STATE.params[6][base + 2] ?? 0.5) * 127), 0, 127);
        const bandEnergy = clamp((TELEM.fftInstant[binIdx] + 72) / 56, 0, 1);
        const audioDrive = Math.max(bandEnergy, (TELEM.outPkL + TELEM.outPkR) * 0.5);
        if (audioDrive > 0.16 && Math.random() < 0.22 + audioDrive * 0.35) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 0.45 + Math.random() * 1.15 * audioDrive;
          const sparkHue = ((nowMs * 0.05) + b * 44) % 360;
          SWARM_PROQ.emit(
            bx + Math.cos(ang) * 9,
            by + Math.sin(ang) * 9,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd - 0.25,
            sparkHue,
            1.35 + audioDrive * 0.9,
            20 + Math.random() * 14
          );
        }
      }

      // Luminous outer halo ring on every active band node
      ctx.save();
      ctx.beginPath();
      ctx.arc(bx, by, sel ? 15.5 : 11.5, 0, Math.PI * 2);
      ctx.strokeStyle = sel ? `${col}cc` : `${col}66`;
      ctx.lineWidth = sel ? 2 : 1.3;
      ctx.shadowColor = col;
      ctx.shadowBlur = sel ? 14 : 8;
      ctx.stroke();

      if (sel) {
        ctx.beginPath();
        ctx.arc(bx, by, 20, 0, Math.PI * 2);
        ctx.strokeStyle = `${col}38`;
        ctx.lineWidth = 1.2;
        ctx.shadowBlur = 0;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(bx, by, sel ? 9.2 : 7.8, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.shadowColor = col;
      ctx.shadowBlur = sel ? 16 : 9;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1;
      ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#05070b';
      ctx.font = '800 9.5px Geist, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(b + 1), bx, by + 0.5);
    }
    ctx.textBaseline = 'alphabetic';

    // Update & render additive Pro-Q rainbow particle micro-sparks
    SWARM_PROQ.updateAndDraw(ctx, 0.95, -0.025);
  }

  // ==================== RENDERER 2: PULSAR VM-COMP DYNAMICS ====================
  function drawVmComp() {
    // 1) Sidechain EQ Curve
    const scCanvas = document.getElementById('scEqCanvas');
    const sc = prepCanvas(scCanvas);
    const { ctx: sctx, w: sw, h: sh } = sc;
    sctx.clearRect(0, 0, sw, sh);

    const hpfHz = normToLogFreq(STATE.params[5][10] ?? 0.22, 20, 400);
    const midHz = normToLogFreq(STATE.params[5][11] ?? 0.54, 200, 6000);
    const midDb = lerp(-12, 12, STATE.params[5][12] ?? 0.58);
    document.getElementById('scReadout').textContent = `HPF ${Math.round(hpfHz)}Hz · MID ${midHz >= 1000 ? (midHz / 1000).toFixed(1) + 'k' : Math.round(midHz)}Hz (${midDb >= 0 ? '+' : ''}${midDb.toFixed(1)}dB)`;

    sctx.strokeStyle = 'rgba(147, 197, 253, 0.14)';
    sctx.lineWidth = 1;
    sctx.beginPath();
    sctx.moveTo(0, sh * 0.5); sctx.lineTo(sw, sh * 0.5);
    sctx.stroke();

    const scPtsX = new Float32Array(65);
    const scPtsY = new Float32Array(65);
    for (let i = 0; i <= 64; i++) {
      const f = normToLogFreq(i / 64, 20, 16000);
      const hpDb = -10 * Math.log2(1 + Math.pow(hpfHz / Math.max(f, 1), 3.5));
      const logD = Math.log2(f / midHz);
      const bellDb = midDb * Math.exp(-0.5 * Math.pow(logD / 0.7, 2));
      const db = clamp(hpDb + bellDb, -18, 18);
      scPtsX[i] = (i / 64) * sw;
      scPtsY[i] = sh * 0.5 - (db / 18) * (sh * 0.44);
    }
    const traceScCurve = (closeMid) => {
      sctx.beginPath();
      if (closeMid) {
        sctx.moveTo(0, sh * 0.5);
        sctx.lineTo(scPtsX[0], scPtsY[0]);
      } else {
        sctx.moveTo(scPtsX[0], scPtsY[0]);
      }
      for (let i = 1; i < 64; i++) {
        const mx = (scPtsX[i] + scPtsX[i + 1]) * 0.5;
        const my = (scPtsY[i] + scPtsY[i + 1]) * 0.5;
        sctx.quadraticCurveTo(scPtsX[i], scPtsY[i], mx, my);
      }
      sctx.lineTo(scPtsX[64], scPtsY[64]);
      if (closeMid) {
        sctx.lineTo(sw, sh * 0.5);
        sctx.closePath();
      }
    };

    // Translucent cyan-amber glass fill under Sidechain EQ curve
    sctx.save();
    traceScCurve(true);
    const scFillGrad = sctx.createLinearGradient(0, 0, sw, 0);
    scFillGrad.addColorStop(0, 'rgba(34, 211, 238, 0.22)');
    scFillGrad.addColorStop(0.55, 'rgba(56, 189, 248, 0.16)');
    scFillGrad.addColorStop(1, 'rgba(245, 158, 11, 0.24)');
    sctx.fillStyle = scFillGrad;
    sctx.fill();

    // 2-pass cyan-amber neon glow on Sidechain EQ curve
    const scLineGrad = sctx.createLinearGradient(0, 0, sw, 0);
    scLineGrad.addColorStop(0, '#22d3ee');
    scLineGrad.addColorStop(0.55, '#67e8f9');
    scLineGrad.addColorStop(1, '#fbbf24');
    traceScCurve(false);
    sctx.strokeStyle = scLineGrad;
    sctx.lineWidth = 3.6;
    sctx.shadowColor = 'rgba(34, 211, 238, 0.8)';
    sctx.shadowBlur = 11;
    sctx.stroke();

    traceScCurve(false);
    sctx.strokeStyle = '#ecfeff';
    sctx.lineWidth = 1.4;
    sctx.shadowColor = 'rgba(251, 191, 36, 0.65)';
    sctx.shadowBlur = 4;
    sctx.stroke();
    sctx.restore();

    // 2) Live Scrolling Red Gain Reduction Waveform over Audio Envelope
    const grCanvas = document.getElementById('grWaveCanvas');
    const gr = prepCanvas(grCanvas);
    const { ctx: gctx, w: gw, h: gh } = gr;
    gctx.clearRect(0, 0, gw, gh);

    document.getElementById('grLiveReadout').textContent = `GR -${TELEM.grSmooth.toFixed(1)} dB`;

    // Grid lines
    gctx.strokeStyle = 'rgba(147, 197, 253, 0.1)';
    gctx.lineWidth = 1;
    for (let g = 1; g <= 3; g++) {
      const y = (g / 4) * gh;
      gctx.beginPath(); gctx.moveTo(0, y); gctx.lineTo(gw, y); gctx.stroke();
    }

    // Soft iridescent cyan audio envelope background
    gctx.beginPath();
    gctx.moveTo(0, gh);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * gw;
      const env = Math.abs(TELEM.raw[522 + i]) * 0.85;
      gctx.lineTo(x, gh - env * gh * 0.85);
    }
    gctx.lineTo(gw, gh);
    gctx.closePath();
    const envGrad = gctx.createLinearGradient(0, 0, 0, gh);
    envGrad.addColorStop(0, 'rgba(56, 189, 248, 0.24)');
    envGrad.addColorStop(1, 'rgba(14, 165, 233, 0.03)');
    gctx.fillStyle = envGrad;
    gctx.fill();

    // Scrolling Crimson Laser GR Ribbon from top downward
    const traceGrPath = (closeTop) => {
      gctx.beginPath();
      if (closeTop) gctx.moveTo(0, 0);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * gw;
        const y = clamp(Math.abs(TELEM.raw[10 + i]) / 20, 0, 1) * gh;
        if (i === 0 && !closeTop) gctx.moveTo(x, y); else gctx.lineTo(x, y);
      }
      if (closeTop) {
        gctx.lineTo(gw, 0);
        gctx.closePath();
      }
    };

    // Translucent ruby plasma fill
    gctx.save();
    traceGrPath(true);
    const grGrad = gctx.createLinearGradient(0, 0, 0, gh);
    grGrad.addColorStop(0, 'rgba(244, 63, 94, 0.54)');
    grGrad.addColorStop(0.55, 'rgba(225, 29, 72, 0.24)');
    grGrad.addColorStop(1, 'rgba(136, 19, 55, 0.04)');
    gctx.fillStyle = grGrad;
    gctx.fill();

    // Pass 1: Glowing additive neon red-pink outer laser stroke
    gctx.globalCompositeOperation = 'lighter';
    const grLaserGrad = gctx.createLinearGradient(0, 0, gw, 0);
    grLaserGrad.addColorStop(0, '#f43f5e');
    grLaserGrad.addColorStop(0.5, '#fb7185');
    grLaserGrad.addColorStop(1, '#ec4899');
    traceGrPath(false);
    gctx.strokeStyle = grLaserGrad;
    gctx.lineWidth = 4.4;
    gctx.lineJoin = 'round';
    gctx.shadowColor = 'rgba(244, 63, 94, 0.95)';
    gctx.shadowBlur = 16;
    gctx.stroke();

    // Pass 2: Bright white-rose inner core
    traceGrPath(false);
    gctx.strokeStyle = '#ffe4e6';
    gctx.lineWidth = 1.5;
    gctx.shadowColor = 'rgba(251, 113, 133, 0.9)';
    gctx.shadowBlur = 5;
    gctx.stroke();
    gctx.globalCompositeOperation = 'source-over';
    gctx.restore();

    // Emit subtle ruby spark particles on deep gain-reduction peaks (> 2 dB GR)
    let grSparks = 0;
    for (let i = 4; i < 252 && grSparks < 3; i += 6) {
      const grDb = Math.abs(TELEM.raw[10 + i]);
      if (grDb > 2.0 && grDb >= Math.abs(TELEM.raw[10 + i - 1]) && grDb >= Math.abs(TELEM.raw[10 + i + 1]) && Math.random() < 0.35) {
        const sx = (i / 255) * gw;
        const sy = clamp(grDb / 20, 0, 1) * gh;
        const intensity = clamp((grDb - 2.0) / 10, 0.15, 1);
        SWARM_GR.emit(
          sx,
          sy,
          (Math.random() - 0.5) * 1.2,
          0.5 + intensity * 1.4,
          342 + Math.random() * 18,
          1.4 + intensity * 1.2,
          20 + Math.random() * 14
        );
        grSparks++;
      }
    }
    SWARM_GR.updateAndDraw(gctx, 0.94, 0.035);

    // 3) Calibrated Vertical dB Bar Meters (IN / GR / OUT)
    const mCanvas = document.getElementById('vmMetersCanvas');
    const vm = prepCanvas(mCanvas);
    const { ctx: mctx, w: mw, h: mh } = vm;
    mctx.clearRect(0, 0, mw, mh);

    const bars = [
      { label: 'IN', val: (TELEM.inPkL + TELEM.inPkR) * 0.5, col: '#38bdf8', topDown: false },
      { label: 'GR', val: clamp(TELEM.grSmooth / 20, 0, 1), col: '#f43f5e', topDown: true },
      { label: 'OUT', val: (TELEM.outPkL + TELEM.outPkR) * 0.5, col: '#10b981', topDown: false },
    ];
    const barW = 20;
    const gap = (mw - bars.length * barW) / (bars.length + 1);
    mctx.font = '700 9px Geist, -apple-system, sans-serif';
    mctx.textAlign = 'center';
    bars.forEach((b, i) => {
      const x = gap + i * (barW + gap);
      const trackH = mh - 20;
      mctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      mctx.fillRect(x, 4, barW, trackH);
      const fillH = clamp(b.val, 0, 1) * trackH;
      mctx.fillStyle = b.col;
      if (b.topDown) mctx.fillRect(x + 2, 4, barW - 4, fillH);
      else mctx.fillRect(x + 2, 4 + trackH - fillH, barW - 4, fillH);
      mctx.fillStyle = '#94a3b8';
      mctx.fillText(b.label, x + barW / 2, mh - 4);
    });

    // 4) Dual Backlit Analog VU Gain-Reduction Needles (L & R)
    const vuCanvas = document.getElementById('vuMetersCanvas');
    const vu = prepCanvas(vuCanvas);
    const { ctx: vctx, w: vw, h: vh } = vu;
    vctx.clearRect(0, 0, vw, vh);

    const drawSingleVu = (x, y, boxW, boxH, grDb, chLabel) => {
      // Recessed bezel
      vctx.save();
      vctx.fillStyle = '#070a10';
      vctx.strokeStyle = 'rgba(147, 197, 253, 0.35)';
      vctx.lineWidth = 2;
      vctx.beginPath();
      vctx.roundRect(x, y, boxW, boxH, 10);
      vctx.fill();
      vctx.stroke();

      // Warm amber backlit face
      const bg = vctx.createRadialGradient(x + boxW * 0.5, y + boxH * 0.85, 10, x + boxW * 0.5, y + boxH * 0.5, boxW * 0.72);
      bg.addColorStop(0, '#fef08a');
      bg.addColorStop(0.55, '#f59e0b');
      bg.addColorStop(1, '#78350f');
      vctx.fillStyle = bg;
      vctx.beginPath();
      vctx.roundRect(x + 6, y + 6, boxW - 12, boxH - 12, 7);
      vctx.fill();

      // Scale ticks (-20 dB left to 0 dB right)
      const pivX = x + boxW * 0.5;
      const pivY = y + boxH * 1.12;
      const r = boxH * 0.86;
      const ticks = [
        { db: 20, lbl: '-20' }, { db: 14, lbl: '-14' }, { db: 10, lbl: '-10' },
        { db: 7, lbl: '-7' }, { db: 5, lbl: '-5' }, { db: 3, lbl: '-3' },
        { db: 1, lbl: '-1' }, { db: 0, lbl: '0' },
      ];
      vctx.strokeStyle = '#1c1917';
      vctx.fillStyle = '#1c1917';
      vctx.font = '700 10px Geist, -apple-system, sans-serif';
      vctx.textAlign = 'center';
      for (const tk of ticks) {
        const norm = 1 - tk.db / 20; // 0 = -20dB (left), 1 = 0dB (right)
        const ang = lerp(-0.68, 0.68, norm) - Math.PI / 2;
        const x1 = pivX + (r - 12) * Math.cos(ang);
        const y1 = pivY + (r - 12) * Math.sin(ang);
        const x2 = pivX + r * Math.cos(ang);
        const y2 = pivY + r * Math.sin(ang);
        vctx.lineWidth = tk.db === 0 ? 2 : 1.2;
        vctx.beginPath(); vctx.moveTo(x1, y1); vctx.lineTo(x2, y2); vctx.stroke();
        const lx = pivX + (r - 24) * Math.cos(ang);
        const ly = pivY + (r - 24) * Math.sin(ang);
        vctx.fillText(tk.lbl, lx, ly + 3);
      }

      vctx.font = '800 11px Geist, -apple-system, sans-serif';
      vctx.fillStyle = 'rgba(28, 25, 23, 0.72)';
      vctx.fillText(`GAIN REDUCTION · ${chLabel}`, pivX, y + boxH - 22);

      // Needle (0 dB rests on right; GR swings needle left!)
      const nNorm = clamp(1 - grDb / 20, 0, 1);
      const nAng = lerp(-0.68, 0.68, nNorm) - Math.PI / 2;
      vctx.strokeStyle = '#111827';
      vctx.lineWidth = 2.4;
      vctx.beginPath();
      vctx.moveTo(pivX, pivY);
      vctx.lineTo(pivX + (r + 4) * Math.cos(nAng), pivY + (r + 4) * Math.sin(nAng));
      vctx.stroke();

      // Subtle glass glare
      const glare = vctx.createLinearGradient(x, y, x, y + boxH * 0.45);
      glare.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
      glare.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
      vctx.fillStyle = glare;
      vctx.beginPath();
      vctx.roundRect(x + 6, y + 6, boxW - 12, boxH * 0.42, 7);
      vctx.fill();
      vctx.restore();
    };

    const pad = 16;
    const meterW = Math.min(420, (vw - pad * 3) / 2);
    const startX = (vw - (meterW * 2 + pad)) / 2;
    drawSingleVu(startX, 4, meterW, vh - 8, TELEM.vuL, 'CH L');
    drawSingleVu(startX + meterW + pad, 4, meterW, vh - 8, TELEM.vuR, 'CH R');
  }

  // ==================== RENDERER 3: CAB IR LIVE FREQUENCY CURVE ====================
  function drawCabIrCurve() {
    const canvas = document.getElementById('cabIrCanvas');
    const { ctx, w, h } = prepCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const cabSel = STATE.params[4][0] ?? 0;
    const micPos = STATE.params[4][1] ?? 0.35;
    const loCut = normToLogFreq(STATE.params[4][2] ?? 0.14, 20, 350);
    const hiCut = normToLogFreq(STATE.params[4][3] ?? 0.78, 2000, 18000);
    const room = STATE.params[4][4] ?? 0.18;

    // Grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (const f of [60, 120, 250, 500, 1000, 2000, 4000, 8000]) {
      const x = logFreqToNorm(f) * w;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, h * 0.5); ctx.lineTo(w, h * 0.5); ctx.stroke();

    // Cab Speaker Resonance Curve
    const resHz = 90 + cabSel * 65;
    const biteHz = 2400 + (1 - micPos) * 1800;

    const cabPtsX = new Float32Array(129);
    const cabPtsY = new Float32Array(129);
    for (let i = 0; i <= 128; i++) {
      const f = normToLogFreq(i / 128);
      const hp = -12 * Math.log2(1 + Math.pow(loCut / Math.max(f, 1), 3));
      const lp = -14 * Math.log2(1 + Math.pow(f / Math.max(hiCut, 1), 3.2));
      const thump = 5.5 * Math.exp(-0.5 * Math.pow(Math.log2(f / resHz) / 0.45, 2));
      const fizz = (4.5 - micPos * 6) * Math.exp(-0.5 * Math.pow(Math.log2(f / biteHz) / 0.55, 2));
      const comb = room * 2.2 * Math.sin(f * 0.012);
      const db = clamp(hp + lp + thump + fizz + comb, -24, 12);
      cabPtsX[i] = (i / 128) * w;
      cabPtsY[i] = clamp(h * 0.36 - (db / 24) * (h * 0.55), 6, h - 4);
    }
    const traceCabCurve = (closeBottom) => {
      ctx.beginPath();
      if (closeBottom) {
        ctx.moveTo(0, h);
        ctx.lineTo(cabPtsX[0], cabPtsY[0]);
      } else {
        ctx.moveTo(cabPtsX[0], cabPtsY[0]);
      }
      for (let i = 1; i < 128; i++) {
        const mx = (cabPtsX[i] + cabPtsX[i + 1]) * 0.5;
        const my = (cabPtsY[i] + cabPtsY[i + 1]) * 0.5;
        ctx.quadraticCurveTo(cabPtsX[i], cabPtsY[i], mx, my);
      }
      ctx.lineTo(cabPtsX[128], cabPtsY[128]);
      if (closeBottom) {
        ctx.lineTo(w, h);
        ctx.closePath();
      }
    };

    ctx.save();
    traceCabCurve(true);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(34, 211, 238, 0.34)');
    g.addColorStop(0.5, 'rgba(139, 92, 246, 0.16)');
    g.addColorStop(1, 'rgba(9, 13, 24, 0.02)');
    ctx.fillStyle = g;
    ctx.fill();

    // 2-pass neon laser bloom
    traceCabCurve(false);
    const cabStrokeGrad = ctx.createLinearGradient(0, 0, w, 0);
    cabStrokeGrad.addColorStop(0, '#38bdf8');
    cabStrokeGrad.addColorStop(0.55, '#22d3ee');
    cabStrokeGrad.addColorStop(1, '#a78bfa');
    ctx.strokeStyle = cabStrokeGrad;
    ctx.lineWidth = 3.8;
    ctx.shadowColor = 'rgba(56, 189, 248, 0.85)';
    ctx.shadowBlur = 12;
    ctx.stroke();

    traceCabCurve(false);
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 1.4;
    ctx.shadowColor = '#67e8f9';
    ctx.shadowBlur = 4;
    ctx.stroke();
    ctx.restore();
  }

  // ==================== RENDERER 5: BLUE CAT FFT + SERUM 3D WATERFALL ====================
  let fftMouse = null;
  function setupFftCursor() {
    const canvas = document.getElementById('fftCanvas');
    const readout = document.getElementById('fftCursorReadout');
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const fNorm = clamp(x / r.width, 0, 1);
      const db = lerp(0, -90, clamp(y / r.height, 0, 1));
      const hz = normToLogFreq(fNorm);
      fftMouse = { x, y };
      readout.textContent = `${fmtFreq()(fNorm)} (${hzToNote(hz)}) · ${db.toFixed(1)} dB`;
    });
    canvas.addEventListener('pointerleave', () => {
      fftMouse = null;
      readout.textContent = 'Hover spectrum for Hz / Note / dB';
    });
  }

  const WF_MAX_ROWS = 28;
  const WF_COLS = 64;
  const WF_GRID_X = new Float32Array(WF_MAX_ROWS * WF_COLS);
  const WF_GRID_Y = new Float32Array(WF_MAX_ROWS * WF_COLS);

  function drawAnalyzer(nowMs = performance.now()) {
    // 1) Precision Multi-Trace FFT
    const fCanvas = document.getElementById('fftCanvas');
    if (fCanvas.offsetParent !== null) {
      const { ctx, w, h } = prepCanvas(fCanvas);
      ctx.clearRect(0, 0, w, h);

      // dB & Log Hz grid
      ctx.font = '600 9.5px Geist, -apple-system, sans-serif';
      for (const db of [-15, -30, -45, -60, -75]) {
        const y = (-db / 90) * h;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.fillText(`${db} dB`, 6, y - 3);
      }
      for (const f of [40, 100, 250, 500, 1000, 2000, 5000, 10000]) {
        const x = logFreqToNorm(f) * w;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
        ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x + 3, h - 6);
      }

      const drawTrace = (arr, col, width, fill) => {
        ctx.beginPath();
        for (let i = 0; i < 128; i++) {
          const x = (i / 127) * w;
          const y = clamp((-arr[i] / 90) * h, 2, h - 2);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = col;
        ctx.lineWidth = width;
        ctx.stroke();
        if (fill) {
          ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
        }
      };

      drawTrace(TELEM.fftAvg, '#10b981', 1.4, null);
      drawTrace(TELEM.fftPeak, '#f43f5e', 1.3, null);
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, 'rgba(34, 211, 238, 0.38)');
      grad.addColorStop(0.45, 'rgba(139, 92, 246, 0.22)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0.03)');
      ctx.save();
      ctx.shadowColor = 'rgba(56, 189, 248, 0.65)';
      ctx.shadowBlur = 8;
      drawTrace(TELEM.fftInstant, '#67e8f9', 2.0, grad);
      ctx.restore();

      if (fftMouse) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(fftMouse.x, 0); ctx.lineTo(fftMouse.x, h);
        ctx.moveTo(0, fftMouse.y); ctx.lineTo(w, fftMouse.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 2) Real-Time 3D Rainbow Prismatic Laser Particle Waterfall (28 Depth Slices + 3D Wireframe Ribs + Bokeh Sparks)
    const wCanvas = document.getElementById('waterfallCanvas');
    if (wCanvas.offsetParent !== null) {
      const { ctx, w, h } = prepCanvas(wCanvas);
      ctx.clearRect(0, 0, w, h);

      const rows = Math.min(WF_MAX_ROWS, TELEM.waterfall.length);
      const cols = WF_COLS;

      // Subtle chromatic horizon perspective aura
      const horizonGlow = ctx.createRadialGradient(w * 0.5, h * 0.22, 6, w * 0.5, h * 0.36, w * 0.6);
      horizonGlow.addColorStop(0, 'rgba(139, 92, 246, 0.14)');
      horizonGlow.addColorStop(0.42, 'rgba(34, 211, 238, 0.08)');
      horizonGlow.addColorStop(0.75, 'rgba(236, 72, 153, 0.04)');
      horizonGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = horizonGlow;
      ctx.fillRect(0, 0, w, h);

      // Precompute 3D perspective-projected coordinates for all 28 slices
      for (let r = 0; r < rows; r++) {
        const depth = r / Math.max(1, rows - 1); // 0 = front, 1 = back horizon
        const scale = lerp(0.96, 0.40, depth);
        const baseY = lerp(h * 0.92, h * 0.19, depth);
        const rowW = w * scale;
        const startX = (w - rowW) * 0.5;
        const data = TELEM.waterfall[r];
        const rowOff = r * cols;
        const liftScale = h * 0.36 * lerp(1.0, 0.38, depth);
        for (let c = 0; c < cols; c++) {
          WF_GRID_X[rowOff + c] = startX + (c / (cols - 1)) * rowW;
          const mag = clamp((data[c] + 90) / 90, 0, 1);
          WF_GRID_Y[rowOff + c] = baseY - mag * liftScale;
        }
      }

      // Helper: full-spectrum chromatic rainbow gradient (ultraviolet -> electric blue -> laser cyan -> emerald -> solar gold -> hot magenta)
      const makeRainbowGrad = (x0, x1, alpha, lightness = 62) => {
        const g = ctx.createLinearGradient(x0, 0, x1, 0);
        g.addColorStop(0.0, `hsla(275, 100%, ${lightness}%, ${alpha})`);
        g.addColorStop(0.20, `hsla(224, 100%, ${lightness}%, ${alpha})`);
        g.addColorStop(0.42, `hsla(186, 100%, ${lightness}%, ${alpha})`);
        g.addColorStop(0.62, `hsla(148, 95%, ${lightness - 4}%, ${alpha})`);
        g.addColorStop(0.82, `hsla(46, 100%, ${lightness + 2}%, ${alpha})`);
        g.addColorStop(1.0, `hsla(328, 100%, ${lightness}%, ${alpha})`);
        return g;
      };

      // Draw back-to-front for proper painter's occlusion
      for (let r = rows - 1; r >= 0; r--) {
        const depth = r / Math.max(1, rows - 1);
        const scale = lerp(0.96, 0.40, depth);
        const baseY = lerp(h * 0.92, h * 0.19, depth);
        const rowW = w * scale;
        const startX = (w - rowW) * 0.5;
        const rowOff = r * cols;

        const traceSmoothRibbon = (closeBase) => {
          ctx.beginPath();
          ctx.moveTo(WF_GRID_X[rowOff], WF_GRID_Y[rowOff]);
          for (let c = 1; c < cols - 1; c++) {
            const x1 = WF_GRID_X[rowOff + c];
            const y1 = WF_GRID_Y[rowOff + c];
            const mx = (x1 + WF_GRID_X[rowOff + c + 1]) * 0.5;
            const my = (y1 + WF_GRID_Y[rowOff + c + 1]) * 0.5;
            ctx.quadraticCurveTo(x1, y1, mx, my);
          }
          ctx.lineTo(WF_GRID_X[rowOff + cols - 1], WF_GRID_Y[rowOff + cols - 1]);
          if (closeBase) {
            ctx.lineTo(startX + rowW, baseY + 8);
            ctx.lineTo(startX, baseY + 8);
            ctx.closePath();
          }
        };

        // Translucent dark-glass depth occlusion per slice (source-over)
        traceSmoothRibbon(true);
        const sliceGlass = ctx.createLinearGradient(0, baseY - h * 0.3, 0, baseY + 8);
        const glassTopA = lerp(0.84, 0.62, depth);
        const glassBotA = lerp(0.94, 0.78, depth);
        sliceGlass.addColorStop(0, `rgba(10, 16, 32, ${glassTopA})`);
        sliceGlass.addColorStop(1, `rgba(4, 6, 14, ${glassBotA})`);
        ctx.fillStyle = sliceGlass;
        ctx.fill();

        // 3D depth-projected longitudinal laser ribs connecting slice r to slice r - 1
        if (r > 0) {
          const nextOff = (r - 1) * cols;
          const ribAlpha = lerp(0.46, 0.08, depth);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineWidth = r <= 4 ? 1.25 : 0.85;
          for (let c = 0; c < cols; c += 4) {
            const frac = c / (cols - 1);
            const ribHue = frac < 0.82 ? lerp(275, 46, frac / 0.82) : lerp(46, -32, (frac - 0.82) / 0.18);
            const hNorm = ((ribHue % 360) + 360) % 360;
            ctx.strokeStyle = `hsla(${hNorm}, 100%, 66%, ${ribAlpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(WF_GRID_X[rowOff + c], WF_GRID_Y[rowOff + c]);
            ctx.lineTo(WF_GRID_X[nextOff + c], WF_GRID_Y[nextOff + c]);
            ctx.stroke();
          }
          // Right-edge rib
          ctx.strokeStyle = `hsla(328, 100%, 66%, ${ribAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(WF_GRID_X[rowOff + cols - 1], WF_GRID_Y[rowOff + cols - 1]);
          ctx.lineTo(WF_GRID_X[nextOff + cols - 1], WF_GRID_Y[nextOff + cols - 1]);
          ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
          ctx.restore();
        }

        // Full-spectrum chromatic rainbow laser slice stroke
        const alpha = lerp(0.98, 0.20, depth);
        ctx.save();
        if (r <= 3) {
          // Front 4 slices: additive 'lighter' laser bloom!
          ctx.globalCompositeOperation = 'lighter';
          const bloomAlpha = lerp(0.96, 0.42, r / 3);
          const ribbonGrad = makeRainbowGrad(startX, startX + rowW, bloomAlpha, 62);
          traceSmoothRibbon(false);
          ctx.strokeStyle = ribbonGrad;
          ctx.lineWidth = r === 0 ? 4.2 : lerp(3.1, 1.8, r / 3);
          ctx.lineJoin = 'round';
          ctx.shadowColor = r === 0 ? 'rgba(34, 211, 238, 0.92)' : 'rgba(139, 92, 246, 0.55)';
          ctx.shadowBlur = r === 0 ? 16 : lerp(11, 5, r / 3);
          ctx.stroke();

          // Incandescent bright prismatic core on front 2 slices
          if (r <= 1) {
            traceSmoothRibbon(false);
            ctx.strokeStyle = r === 0
              ? makeRainbowGrad(startX, startX + rowW, 0.95, 88)
              : makeRainbowGrad(startX, startX + rowW, 0.55, 82);
            ctx.lineWidth = r === 0 ? 1.5 : 1.0;
            ctx.shadowBlur = r === 0 ? 6 : 3;
            ctx.stroke();
          }
          ctx.globalCompositeOperation = 'source-over';
        } else {
          traceSmoothRibbon(false);
          ctx.strokeStyle = makeRainbowGrad(startX, startX + rowW, alpha, 60);
          ctx.lineWidth = 1.15;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Emit glowing rainbow bokeh particles rising off the loudest 3D front-crest peaks
      const frontData = TELEM.waterfall[0];
      let emitted = 0;
      for (let c = 2; c < cols - 2 && emitted < 4; c += 2) {
        const mag = clamp((frontData[c] + 90) / 90, 0, 1);
        if (mag > 0.30 && frontData[c] >= frontData[c - 1] && frontData[c] >= frontData[c + 1] && Math.random() < 0.35 + mag * 0.4) {
          const frac = c / (cols - 1);
          const hue = frac < 0.82 ? lerp(275, 46, frac / 0.82) : lerp(46, -32, (frac - 0.82) / 0.18);
          SWARM_WATERFALL.emit(
            WF_GRID_X[c] + (Math.random() - 0.5) * 4,
            WF_GRID_Y[c],
            (Math.random() - 0.5) * 0.85,
            -0.7 - mag * 1.45,
            hue,
            1.7 + mag * 1.8,
            26 + Math.random() * 20
          );
          emitted++;
        }
      }

      SWARM_WATERFALL.updateAndDraw(ctx, 0.965, -0.04);
    }
  }

  // ==================== RENDERER 6: HIVE 2 HEXAGONAL 3D PRISMATIC RAINBOW LASER OSCILLOSCOPE ====================
  const HIVE_TRAILS = [];
  const HIVE_TRAIL_MAX = 6;

  function drawHiveScope(nowMs = performance.now()) {
    const canvas = document.getElementById('hiveScopeCanvas');
    const { ctx, w, h } = prepCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5, cy = h * 0.5;
    const rx = w * 0.46, ry = h * 0.46;

    // Hexagon path at arbitrary scale
    const hexPath = (scale = 1) => {
      const sx = rx * scale, sy = ry * scale;
      ctx.beginPath();
      ctx.moveTo(cx - sx * 0.55, cy - sy);
      ctx.lineTo(cx + sx * 0.55, cy - sy);
      ctx.lineTo(cx + sx, cy);
      ctx.lineTo(cx + sx * 0.55, cy + sy);
      ctx.lineTo(cx - sx * 0.55, cy + sy);
      ctx.lineTo(cx - sx, cy);
      ctx.closePath();
    };

    ctx.save();
    hexPath(1);
    const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, rx * 1.05);
    bg.addColorStop(0, '#0c2038');
    bg.addColorStop(0.55, '#071122');
    bg.addColorStop(1, '#03060c');
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.clip();

    // Subtle radial hexagonal energy grid
    ctx.lineWidth = 1;
    for (const s of [0.34, 0.66, 0.88]) {
      hexPath(s);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.09)';
      ctx.stroke();
    }
    const hexVerts = [
      [cx - rx * 0.55, cy - ry],
      [cx + rx * 0.55, cy - ry],
      [cx + rx, cy],
      [cx + rx * 0.55, cy + ry],
      [cx - rx * 0.55, cy + ry],
      [cx - rx, cy],
    ];
    ctx.strokeStyle = 'rgba(168, 85, 247, 0.08)';
    ctx.beginPath();
    for (const [vx, vy] of hexVerts) {
      ctx.moveTo(cx, cy);
      ctx.lineTo(vx, vy);
    }
    ctx.stroke();

    // Center crosshair reticle
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, h);
    ctx.stroke();

    // Zero-crossing trigger search on post scope
    const pre = TELEM.raw.subarray(266, 522);
    const post = TELEM.raw.subarray(522, 778);
    let trig = 0;
    for (let i = 1; i < 128; i++) {
      if (post[i - 1] <= 0 && post[i] > 0) { trig = i; break; }
    }

    const len = 128;
    const curPost = new Float32Array(len);
    const curPre = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      curPost[i] = post[(trig + i) & 255];
      curPre[i] = pre[(trig + i) & 255];
    }

    // Update 6-frame phosphor persistence trail ring buffer
    HIVE_TRAILS.push(curPost);
    if (HIVE_TRAILS.length > HIVE_TRAIL_MAX) HIVE_TRAILS.shift();

    const traceSmoothWave = (samples, yOffset = 0) => {
      ctx.beginPath();
      const x0 = cx - rx;
      const span = rx * 2;
      const amp = ry * 0.78;
      let prevX = x0;
      let prevY = cy + yOffset - clamp(samples[0], -1, 1) * amp;
      ctx.moveTo(prevX, prevY);
      for (let i = 1; i < len - 1; i++) {
        const x = x0 + (i / (len - 1)) * span;
        const y = cy + yOffset - clamp(samples[i], -1, 1) * amp;
        const nx = x0 + ((i + 1) / (len - 1)) * span;
        const ny = cy + yOffset - clamp(samples[i + 1], -1, 1) * amp;
        ctx.quadraticCurveTo(x, y, (x + nx) * 0.5, (y + ny) * 0.5);
      }
      ctx.lineTo(x0 + span, cy + yOffset - clamp(samples[len - 1], -1, 1) * amp);
    };

    // Measure live stereo energy so the 3D phase ring & sparks breathe with audio
    let rmsSum = 0;
    for (let i = 0; i < len; i += 2) rmsSum += curPost[i] * curPost[i];
    const scopeRms = Math.sqrt(rmsSum / (len * 0.5));
    const stereoEnergy = clamp(Math.max(scopeRms * 1.4, (TELEM.outPkL + TELEM.outPkR) * 0.65), 0, 1);

    // Switch to additive optical light ('lighter') for 3D phase ring + plasma ribbons + chromatic prism wave
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1) 3D-Projected Rotating Lissajous / Phase Ring behind the sinewave
    {
      const ringSegs = 72;
      const rotY = nowMs * 0.0011;
      const rotX = 0.52 + 0.24 * Math.sin(nowMs * 0.00075);
      const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
      const baseR = Math.min(rx, ry) * (0.48 + stereoEnergy * 0.28);
      const ringHue = (nowMs * 0.045) % 360;

      const drawLissajousRing = (rScale, freqA, freqB, phaseShift, alpha, lw, hueShift) => {
        ctx.beginPath();
        for (let i = 0; i <= ringSegs; i++) {
          const theta = (i / ringSegs) * Math.PI * 2;
          const sIdx = (i * 2) & 127;
          const mod = 1 + curPost[sIdx] * (0.22 + stereoEnergy * 0.26);
          const x3 = Math.cos(theta * freqA + phaseShift) * baseR * rScale * mod;
          const y3 = Math.sin(theta * freqB) * baseR * rScale * 0.72 * mod;
          const z3 = Math.sin(theta * 2 + phaseShift) * baseR * 0.34 + curPre[sIdx] * baseR * 0.24;

          // 3D rotation (Y then X) + perspective projection
          const rx1 = x3 * cosY - z3 * sinY;
          const rz1 = x3 * sinY + z3 * cosY;
          const ry2 = y3 * cosX - rz1 * sinX;
          const rz2 = y3 * sinX + rz1 * cosX;
          const persp = 260 / Math.max(80, 260 + rz2);
          const px = cx + rx1 * persp;
          const py = cy + ry2 * persp;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        const ringGrad = ctx.createLinearGradient(cx - baseR, cy - baseR, cx + baseR, cy + baseR);
        ringGrad.addColorStop(0, `hsla(${(ringHue + hueShift) % 360}, 100%, 66%, ${alpha})`);
        ringGrad.addColorStop(0.5, `hsla(${(ringHue + hueShift + 110) % 360}, 100%, 64%, ${alpha})`);
        ringGrad.addColorStop(1, `hsla(${(ringHue + hueShift + 220) % 360}, 100%, 66%, ${alpha})`);
        ctx.strokeStyle = ringGrad;
        ctx.lineWidth = lw;
        ctx.shadowColor = `hsla(${(ringHue + hueShift) % 360}, 100%, 64%, ${alpha * 0.9})`;
        ctx.shadowBlur = 10;
        ctx.stroke();
      };

      drawLissajousRing(1.0, 1, 1, nowMs * 0.0008, 0.26 + stereoEnergy * 0.28, 1.7, 0);
      drawLissajousRing(0.68, 2, 3, -nowMs * 0.0012, 0.16 + stereoEnergy * 0.22, 1.15, 140);
    }

    // 2) 6-frame HIVE_TRAILS as prismatic rainbow phase-dispersed ribbons
    const trailCount = HIVE_TRAILS.length - 1;
    for (let t = 0; t < trailCount; t++) {
      const ageNorm = trailCount > 1 ? t / (trailCount - 1) : 1; // 0 = oldest, 1 = newest trail
      const alpha = lerp(0.08, 0.34, ageNorm);
      const lw = lerp(1.1, 2.7, ageNorm);
      const hue = (nowMs * 0.04 + t * 38) % 360;
      const trailGrad = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
      trailGrad.addColorStop(0, `hsla(${hue}, 100%, 65%, ${alpha})`);
      trailGrad.addColorStop(0.5, `hsla(${(hue + 72) % 360}, 100%, 64%, ${alpha})`);
      trailGrad.addColorStop(1, `hsla(${(hue + 144) % 360}, 100%, 66%, ${alpha})`);
      traceSmoothWave(HIVE_TRAILS[t], (trailCount - 1 - t) * 0.35);
      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = lw;
      ctx.shadowColor = `hsla(${(hue + 36) % 360}, 100%, 64%, ${alpha * 0.95})`;
      ctx.shadowBlur = lerp(5, 12, ageNorm);
      ctx.stroke();
    }

    // 3) Delicate glowing pre-FX ghost sinewave
    traceSmoothWave(curPre, 0);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.38)';
    ctx.lineWidth = 1.35;
    ctx.shadowColor = 'rgba(16, 185, 129, 0.58)';
    ctx.shadowBlur = 7;
    ctx.stroke();

    // 4) Live scopePost wave with 3-channel chromatic prism dispersion + white-hot core
    ctx.lineJoin = 'round';
    // Channel A: Magenta (-1.2px)
    traceSmoothWave(curPost, -1.2);
    ctx.strokeStyle = 'rgba(244, 63, 184, 0.78)';
    ctx.lineWidth = 3.2;
    ctx.shadowColor = 'rgba(236, 72, 153, 0.85)';
    ctx.shadowBlur = 14;
    ctx.stroke();

    // Channel B: Cyan (0px)
    traceSmoothWave(curPost, 0);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.86)';
    ctx.lineWidth = 3.6;
    ctx.shadowColor = 'rgba(34, 211, 238, 0.92)';
    ctx.shadowBlur = 16;
    ctx.stroke();

    // Channel C: Gold (+1.2px)
    traceSmoothWave(curPost, 1.2);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
    ctx.lineWidth = 3.2;
    ctx.shadowColor = 'rgba(251, 191, 36, 0.85)';
    ctx.shadowBlur = 14;
    ctx.stroke();

    // Channel Core: Razor-sharp white-hot #ffffff 1.5px laser core
    traceSmoothWave(curPost, 0);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
    ctx.shadowBlur = 6;
    ctx.stroke();

    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();

    // 5) Emit glowing rainbow laser sparks off live sinewave crests
    const x0 = cx - rx;
    const span = rx * 2;
    const amp = ry * 0.78;
    let hiveSparks = 0;
    for (let i = 2; i < len - 2 && hiveSparks < 4; i += 3) {
      const v = curPost[i];
      const av = Math.abs(v);
      if (av > 0.24 && av >= Math.abs(curPost[i - 1]) && av >= Math.abs(curPost[i + 1]) && Math.random() < 0.34 + av * 0.45) {
        const px = x0 + (i / (len - 1)) * span;
        const py = cy - clamp(v, -1, 1) * amp;
        const dirY = v >= 0 ? -1 : 1;
        const hue = (nowMs * 0.06 + (i / len) * 280) % 360;
        SWARM_HIVE.emit(
          px,
          py,
          (Math.random() - 0.5) * 1.6,
          dirY * (0.65 + av * 1.75),
          hue,
          1.45 + av * 1.35,
          20 + Math.random() * 16
        );
        hiveSparks++;
      }
    }
    SWARM_HIVE.updateAndDraw(ctx, 0.94, -0.015);

    ctx.restore();

    // Metallic chamfered holographic hex bezel border
    ctx.save();
    hexPath(1);
    const bezelGrad = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
    bezelGrad.addColorStop(0, '#67e8f9');
    bezelGrad.addColorStop(0.5, '#38bdf8');
    bezelGrad.addColorStop(1, '#a855f7');
    ctx.strokeStyle = bezelGrad;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = 'rgba(56, 189, 248, 0.6)';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.restore();

    // Update side HUD readouts
    const toDbText = (pk) => pk > 0.0005 ? `${(20 * Math.log10(pk)).toFixed(1)} dB` : '-inf dB';
    document.getElementById('hivePreDb').textContent = toDbText(Math.max(TELEM.inPkL, TELEM.inPkR));
    document.getElementById('hivePostDb').textContent = toDbText(Math.max(TELEM.outPkL, TELEM.outPkR));
    document.getElementById('hiveGrDb').textContent = `-${TELEM.grSmooth.toFixed(1)} dB`;
  }

  // ==================== MAIN ANIMATION LOOP ====================
  function frame(nowMs) {
    updateTelemetry(nowMs);
    stepModMatrix(nowMs * 0.001);

    // Always draw topbar stereo I/O meters
    drawTopMeter('topInMeter', TELEM.inPkL, TELEM.inPkR);
    drawTopMeter('topOutMeter', TELEM.outPkL, TELEM.outPkR);
    if (window.VRIL_WS && window.VRIL_WS.frame) window.VRIL_WS.frame(nowMs);

    // Draw all 6 live visualizers in All-in-One Deck mode, or the focused view
    if (STATE.activeView === 'all') {
      drawProQ(nowMs);
      drawVmComp();
      drawCabIrCurve();
      updateThrDeckLiveGlow();
      drawAnalyzer(nowMs);
      drawHiveScope(nowMs);
    } else if (STATE.activeView === 'proq') drawProQ(nowMs);
    else if (STATE.activeView === 'comp') drawVmComp();
    else if (STATE.activeView === 'amp') {
      drawCabIrCurve();
      updateThrDeckLiveGlow();
    }
    else if (STATE.activeView === 'analyzer') drawAnalyzer(nowMs);
    else if (STATE.activeView === 'hive') drawHiveScope(nowMs);

    requestAnimationFrame(frame);
  }

  // ==================== WORKSTATION API (consumed by workstation.js) ====================
  window.VRIL_API = {
    STATE,
    TELEM,
    RACK_DEFAULTS,
    createKnob,
    setParam,
    setBypass,
    sendWorklet,
    initAudioEngine,
    applyPreset,
    switchView,
    prepCanvas,
    getPresets: () => PRESETS,
    getAudio: () => ({ ctx: audioCtx, node: workletNode }),
    getFilteredPresets,
    renderPresetDeckGrid,
    fmt: { fmtPct, fmtDb, fmtFreq, fmtMs, normToLogFreq, logFreqToNorm, clamp, lerp, pad3 },
    setSource(src) {
      STATE.source = src;
      const el = document.getElementById('sourceSelect');
      if (el) el.value = String(src);
      sendWorklet({ type: 'source', source: src });
    },
  };

  // ==================== BOOTSTRAP ====================
  document.addEventListener('DOMContentLoaded', () => {
    PRESETS = loadPresetBank();
    buildAllControls();
    buildPresetDeckBrowser();
    wireEvents();
    setupProQInteraction();
    setupFftCursor();
    // Default to Preset 0 (Daft Punk Discovery Jet Flanger / Talking Heads BL-20) + Source 1 (Funk / Disco Guitar)
    STATE.source = 1;
    const srcEl = document.getElementById('sourceSelect');
    if (srcEl) srcEl.value = '1';
    applyPreset(0);
    switchView('all');
    requestAnimationFrame(frame);
  });
})();
