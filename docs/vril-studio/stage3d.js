/**
 * VRIL 3D Physical Modeling Stage — Diegetic Acoustic Space & PMS Instrument Visualizer.
 *
 * Connects live `pms_rt.wasm` (100 pure-Rust physical modeling instruments) directly
 * into VRIL's real-time 3D `AcousticStage` (`volt_rt.wasm`) and renders:
 *  - Lit cutaway room: material architecture (wood hall slats + QRD diffusers, chamber drapes,
 *    cathedral stone + stained glass + god rays, studio panels + LED, booth foam), glass near walls
 *  - The PMS instrument plate as a lit billboard (riser/stand, shadow, floor reflection, yaw turn)
 *  - Key/fill spot cones, haze motes lit by the spots and kicked by passing wavefronts
 *  - Draggable 3D PMS instrument sculpture + interactive Yaw rotation ring
 *  - Draggable 3D Virtual Microphone Array (ORTF / XY / Blumlein / Spaced A/B / Decca / Binaural)
 *    with translucent 3D polar pattern lobes
 *  - Live 3D multipole radiation lobes (W monopole + X/Y/Z dipole petals)
 *  - Expanding 3D spherical acoustic wavefronts reflecting off all 6 room boundaries
 *  - 12 exact Image-Source reflection ray paths + 240 luminous acoustic bounce particles
 *  - Stage-floor endpin vibration ripples & sympathetic room-pressure return filaments
 */
(() => {
  'use strict';

  const SPEED_OF_SOUND = 343.2;

  const PMS_CATALOG = [
    // Strings
    { idx: 0, id: 'solo_violin', name: 'Solo Violin', fam: 'Strings', lo: 55, hi: 96, endpin: 0.05 },
    { idx: 1, id: 'solo_viola', name: 'Solo Viola', fam: 'Strings', lo: 48, hi: 88, endpin: 0.08 },
    { idx: 2, id: 'solo_cello', name: 'Solo Cello', fam: 'Strings', lo: 36, hi: 79, endpin: 0.55 },
    { idx: 3, id: 'solo_bass', name: 'Solo Double Bass', fam: 'Strings', lo: 28, hi: 64, endpin: 0.72 },
    { idx: 4, id: 'sec_violin', name: 'Violin Section', fam: 'Strings', lo: 55, hi: 96, endpin: 0.12 },
    { idx: 5, id: 'sec_viola', name: 'Viola Section', fam: 'Strings', lo: 48, hi: 88, endpin: 0.15 },
    { idx: 6, id: 'sec_cello', name: 'Cello Section', fam: 'Strings', lo: 36, hi: 79, endpin: 0.58 },
    { idx: 7, id: 'sec_bass', name: 'Bass Section', fam: 'Strings', lo: 28, hi: 64, endpin: 0.75 },
    { idx: 88, id: 'erhu', name: 'Chinese Erhu', fam: 'Strings', lo: 62, hi: 92, endpin: 0.10 },
    // Plucked & World Strings
    { idx: 48, id: 'classical_guitar', name: 'Classical Guitar', fam: 'Plucked', lo: 40, hi: 83, endpin: 0.15 },
    { idx: 49, id: 'guitar_arpeggios', name: 'Fingerpicked Guitar', fam: 'Plucked', lo: 40, hi: 83, endpin: 0.15 },
    { idx: 46, id: 'concert_harp', name: 'Concert Harp', fam: 'Plucked', lo: 36, hi: 96, endpin: 0.52 },
    { idx: 47, id: 'celtic_harp', name: 'Celtic Harp', fam: 'Plucked', lo: 36, hi: 88, endpin: 0.42 },
    { idx: 77, id: 'steel_guitar', name: 'Steel-String Acoustic', fam: 'Plucked', lo: 40, hi: 84, endpin: 0.15 },
    { idx: 78, id: 'twelve_string_guitar', name: '12-String Acoustic', fam: 'Plucked', lo: 40, hi: 84, endpin: 0.18 },
    { idx: 81, id: 'sitar', name: 'Concert Sitar', fam: 'Plucked', lo: 45, hi: 84, endpin: 0.28 },
    { idx: 82, id: 'koto', name: 'Japanese 13-String Koto', fam: 'Plucked', lo: 48, hi: 86, endpin: 0.45 },
    { idx: 83, id: 'guzheng', name: 'Chinese 21-String Guzheng', fam: 'Plucked', lo: 43, hi: 91, endpin: 0.48 },
    { idx: 84, id: 'oud', name: 'Middle-Eastern Oud', fam: 'Plucked', lo: 41, hi: 79, endpin: 0.15 },
    { idx: 79, id: 'banjo', name: '5-String Banjo', fam: 'Plucked', lo: 50, hi: 86, endpin: 0.10 },
    { idx: 80, id: 'mandolin', name: 'Bluegrass Mandolin', fam: 'Plucked', lo: 55, hi: 93, endpin: 0.08 },
    // Pianos & Keys
    { idx: 50, id: 'concert_grand', name: 'Concert Grand Piano', fam: 'Pianos', lo: 36, hi: 96, endpin: 0.68 },
    { idx: 51, id: 'felt_upright', name: 'Felt Upright Piano', fam: 'Pianos', lo: 36, hi: 96, endpin: 0.60 },
    { idx: 52, id: 'honky_tonk', name: 'Honky-Tonk Piano', fam: 'Pianos', lo: 36, hi: 96, endpin: 0.58 },
    { idx: 53, id: 'fortepiano', name: 'Fortepiano', fam: 'Pianos', lo: 36, hi: 88, endpin: 0.50 },
    { idx: 54, id: 'rhodes', name: 'Tine Electric Piano', fam: 'Pianos', lo: 36, hi: 96, endpin: 0.25 },
    { idx: 55, id: 'wurlitzer', name: 'Reed Electric Piano', fam: 'Pianos', lo: 36, hi: 92, endpin: 0.25 },
    { idx: 99, id: 'dream_ep', name: 'Dream Electric Piano', fam: 'Pianos', lo: 36, hi: 96, endpin: 0.30 },
    { idx: 92, id: 'harpsichord', name: 'French Harpsichord', fam: 'Pianos', lo: 36, hi: 88, endpin: 0.42 },
    { idx: 93, id: 'clavinet', name: 'Funk Clavinet D6', fam: 'Pianos', lo: 36, hi: 90, endpin: 0.22 },
    // Basses
    { idx: 43, id: 'upright', name: 'Studio Upright Bass', fam: 'Basses', lo: 28, hi: 64, endpin: 0.72 },
    { idx: 42, id: 'fretless', name: 'Fretless Bass', fam: 'Basses', lo: 28, hi: 64, endpin: 0.30 },
    { idx: 39, id: 'p_bass', name: 'P-Bass', fam: 'Basses', lo: 28, hi: 64, endpin: 0.25 },
    { idx: 40, id: 'j_bass', name: 'J-Bass', fam: 'Basses', lo: 28, hi: 64, endpin: 0.25 },
    { idx: 45, id: 'imperial6', name: '6-String Bass', fam: 'Basses', lo: 24, hi: 70, endpin: 0.28 },
    // Brass & Winds
    { idx: 8, id: 'bb_trumpet', name: 'Bb Trumpet', fam: 'Brass', lo: 52, hi: 84, endpin: 0.05 },
    { idx: 11, id: 'bb_flugelhorn', name: 'Bb Flugelhorn', fam: 'Brass', lo: 52, hi: 82, endpin: 0.05 },
    { idx: 14, id: 'tenor_trombone', name: 'Tenor Trombone', fam: 'Brass', lo: 36, hi: 72, endpin: 0.12 },
    { idx: 18, id: 'french_horn_f', name: 'French Horn in F', fam: 'Brass', lo: 36, hi: 74, endpin: 0.10 },
    { idx: 22, id: 'contrabass_tuba', name: 'Contrabass Tuba', fam: 'Brass', lo: 24, hi: 58, endpin: 0.35 },
    { idx: 34, id: 'flute', name: 'Concert Flute', fam: 'Winds', lo: 60, hi: 96, endpin: 0.04 },
    { idx: 23, id: 'bb_clarinet', name: 'Bb Clarinet', fam: 'Winds', lo: 50, hi: 88, endpin: 0.06 },
    { idx: 28, id: 'tenor_sax', name: 'Tenor Sax', fam: 'Winds', lo: 44, hi: 76, endpin: 0.10 },
    { idx: 30, id: 'oboe', name: 'Oboe', fam: 'Winds', lo: 58, hi: 88, endpin: 0.05 },
    { idx: 32, id: 'bassoon', name: 'Bassoon', fam: 'Winds', lo: 34, hi: 72, endpin: 0.18 },
    { idx: 86, id: 'shakuhachi', name: 'Japanese Shakuhachi', fam: 'Winds', lo: 60, hi: 88, endpin: 0.05 },
    // Organs, Mallets & Didgeridoo
    { idx: 61, id: 'accordion', name: 'Concert Accordion', fam: 'Organs', lo: 41, hi: 88, endpin: 0.15 },
    { idx: 66, id: 'pipe_organ', name: 'Cathedral Pipe Organ', fam: 'Organs', lo: 28, hi: 92, endpin: 0.85 },
    { idx: 67, id: 'marimba', name: 'Rosewood Marimba', fam: 'Mallets', lo: 45, hi: 92, endpin: 0.45 },
    { idx: 68, id: 'vibraphone', name: 'Motor Vibraphone', fam: 'Mallets', lo: 53, hi: 88, endpin: 0.38 },
    { idx: 98, id: 'handpan', name: 'Handpan / Hang Drum', fam: 'Mallets', lo: 50, hi: 74, endpin: 0.25 },
    { idx: 74, id: 'didgeridoo', name: 'Yidaki Didgeridoo', fam: 'World', lo: 31, hi: 55, endpin: 0.42 },
  ];

  // Boundary materials: absorption (low, mid, high) per surface, swatch colour and hue.
  // Every wall, the floor and the ceiling carry their own; the Rust stage reflects each ray
  // by the reflectance of every surface it touches.
  const SURFACE_MATS = [
    { id: 'wood', name: 'Wood', abs: [0.15, 0.1, 0.07], hue: 30, col: '#d97706' },
    { id: 'drape', name: 'Velvet', abs: [0.14, 0.55, 0.7], hue: 350, col: '#e11d48' },
    { id: 'stone', name: 'Stone', abs: [0.05, 0.06, 0.09], hue: 214, col: '#94a3b8' },
    { id: 'panel', name: 'Panels', abs: [0.3, 0.42, 0.5], hue: 178, col: '#14b8a6' },
    { id: 'foam', name: 'Foam', abs: [0.4, 0.88, 0.96], hue: 266, col: '#8b5cf6' },
    { id: 'glass', name: 'Glass', abs: [0.18, 0.05, 0.03], hue: 195, col: '#7dd3fc' },
    { id: 'concrete', name: 'Concrete', abs: [0.03, 0.05, 0.07], hue: 36, col: '#a8a29e' },
    { id: 'tile', name: 'Tile', abs: [0.02, 0.04, 0.05], hue: 190, col: '#e2e8f0' },
    { id: 'metal', name: 'Steel', abs: [0.004, 0.006, 0.012], hue: 210, col: '#cbd5e1' },
    { id: 'rock', name: 'Rock', abs: [0.05, 0.08, 0.12], hue: 24, col: '#a16207' },
    { id: 'earth', name: 'Earth', abs: [0.25, 0.55, 0.7], hue: 110, col: '#4ade80' },
    { id: 'open', name: 'Open Sky', abs: [1, 1, 1], hue: 225, col: '#334155' },
  ];
  const MAT = Object.fromEntries(SURFACE_MATS.map((m, i) => [m.id, i]));
  // surface order shared with vril/src/acoustic_stage.rs
  const SID = { floor: 0, ceil: 1, left: 2, right: 3, rear: 4, front: 5 };
  const all6 = (m) => [m, m, m, m, m, m];

  // Spaces: size, per-surface materials [floor, ceiling, left, right, rear, front], key light.
  const ROOM_MATERIALS = [
    { idx: 0, name: 'Wood Hall', glyph: 'hall', dims: [14.0, 20.0, 9.0], surf: all6(MAT.wood), accentHex: '#fbbf24', wallHex: '#d97706', floorHex: '#92400e', space: { key: [38, 92, 70], refl: 0.2, haze: 1.0 } },
    { idx: 1, name: 'Chamber', glyph: 'chamber', dims: [8.5, 11.5, 4.8], surf: [MAT.wood, MAT.panel, MAT.drape, MAT.drape, MAT.drape, MAT.drape], accentHex: '#fb7185', wallHex: '#e11d48', floorHex: '#881337', space: { key: [26, 88, 66], refl: 0.12, haze: 0.85 } },
    { idx: 2, name: 'Cathedral', glyph: 'cathedral', dims: [24.0, 40.0, 20.0], surf: all6(MAT.stone), accentHex: '#7dd3fc', wallHex: '#38bdf8', floorHex: '#1e3a5f', space: { key: [205, 80, 76], refl: 0.3, haze: 1.3 } },
    { idx: 3, name: 'Studio', glyph: 'studio', dims: [7.0, 9.0, 3.8], surf: [MAT.wood, MAT.foam, MAT.panel, MAT.panel, MAT.panel, MAT.panel], accentHex: '#5eead4', wallHex: '#14b8a6', floorHex: '#115e59', space: { key: [176, 72, 68], refl: 0.34, haze: 0.6 } },
    { idx: 4, name: 'Booth', glyph: 'booth', dims: [4.2, 5.2, 2.8], surf: [MAT.drape, MAT.foam, MAT.foam, MAT.foam, MAT.foam, MAT.foam], accentHex: '#c4b5fd', wallHex: '#8b5cf6', floorHex: '#3b0764', space: { key: [268, 70, 74], refl: 0.03, haze: 0.35 } },
    { idx: 5, name: 'Atrium', glyph: 'atrium', dims: [16.0, 24.0, 14.0], surf: [MAT.tile, MAT.glass, MAT.glass, MAT.glass, MAT.glass, MAT.glass], accentHex: '#a5f3fc', wallHex: '#22d3ee', floorHex: '#155e75', space: { key: [190, 85, 80], refl: 0.45, haze: 0.7 } },
    { idx: 6, name: 'Garage', glyph: 'garage', dims: [30.0, 48.0, 3.2], surf: all6(MAT.concrete), accentHex: '#fcd34d', wallHex: '#a8a29e', floorHex: '#44403c', space: { key: [40, 95, 60], refl: 0.25, haze: 0.9 } },
    { idx: 7, name: 'Bathroom', glyph: 'bath', dims: [3.0, 4.0, 2.6], surf: all6(MAT.tile), accentHex: '#e0f2fe', wallHex: '#e2e8f0', floorHex: '#64748b', space: { key: [200, 30, 88], refl: 0.5, haze: 0.5 } },
    { idx: 8, name: 'Steel Tank', glyph: 'tank', dims: [10.0, 10.0, 14.0], surf: all6(MAT.metal), accentHex: '#93c5fd', wallHex: '#94a3b8', floorHex: '#334155', space: { key: [210, 40, 75], refl: 0.55, haze: 0.8 } },
    { idx: 9, name: 'Cave', glyph: 'cave', dims: [18.0, 30.0, 10.0], surf: all6(MAT.rock), accentHex: '#fdba74', wallHex: '#a16207', floorHex: '#422006', space: { key: [24, 80, 55], refl: 0.15, haze: 1.4 } },
    { idx: 10, name: 'Open Field', glyph: 'field', dims: [30.0, 40.0, 12.0], surf: [MAT.earth, MAT.open, MAT.open, MAT.open, MAT.open, MAT.open], accentHex: '#86efac', wallHex: '#4ade80', floorHex: '#14532d', space: { key: [140, 40, 80], refl: 0.05, haze: 0.4 } },
    { idx: 11, name: 'Tunnel', glyph: 'tunnel', dims: [4.5, 60.0, 4.5], surf: all6(MAT.concrete), accentHex: '#fde68a', wallHex: '#a8a29e', floorHex: '#292524', space: { key: [42, 90, 60], refl: 0.2, haze: 1.0 } },
  ];

  const MIC_ARRAYS = [
    { idx: 0, name: 'ORTF', alpha: 0.5 },
    { idx: 1, name: 'XY', alpha: 0.5 },
    { idx: 2, name: 'Blumlein', alpha: 1.0 },
    { idx: 3, name: 'Spaced A/B', alpha: 0.0 },
    { idx: 4, name: 'Decca Tree', alpha: 0.0 },
    { idx: 5, name: 'Binaural', alpha: 0.35 },
  ];

  const STAGE_STATE = {
    enabled: true,
    pmsLoaded: false,
    pmsLoading: false,
    instrument: PMS_CATALOG[2], // Solo Cello default for dramatic bowed-string space demo
    auditioning: false,
    auditionTimer: null,
    auditionStep: 0,
    activeNote: null,

    // Room geometry (meters)
    width: 14.0,
    depth: 20.0,
    height: 9.0,
    material: 0,
    surf: all6(MAT.wood),
    bounce: 1.0,

    // Source pose (meters, yaw radians)
    sx: 4.0,
    sy: 0.0,
    sz: 1.15,
    yaw: 0.0,
    endpin: 0.55,

    // Mic pose (meters)
    micKind: 0,
    mx: 9.2,
    my: 0.0,
    mz: 2.3,

    // Mix
    direct: 1.0,
    early: 1.0,
    late: 1.0,
    feedback: 0.22,

    // PMS synth sculpting
    expr: 0.82,
    bright: 0.58,
    body: 0.62,
    wear: 0.08,

    // 3D Orbit Camera
    camYaw: -0.62,
    camPitch: 0.44,
    camDist: 20.5,
    targetCamYaw: -0.62,
    targetCamPitch: 0.44,
    targetCamDist: 20.5,

    // Live visual physics state
    energy: 0.0,
    peakFlash: 0.0,
    pressure: 0.0,
    prevEnergy: 0.0,
    time: 0.0,
  };

  // Expanding 3D spherical wavefronts & wall impact rings
  const wavefronts = [];
  const particles = [];

  for (let i = 0; i < 220; i++) {
    particles.push({
      pathIdx: i % 13,
      t: Math.random(),
      speed: 0.22 + Math.random() * 0.38,
      size: 1.3 + Math.random() * 2.1,
      jitter: (Math.random() - 0.5) * 0.14,
      hueShift: Math.random(),
    });
  }

  let canvas = null;
  let ctx = null;
  let rafId = null;
  let dragMode = null; // 'orbit' | 'source' | 'sourceZ' | 'yaw' | 'mic'
  let dragStart = { x: 0, y: 0, valA: 0, valB: 0 };
  let projectedHandles = {
    src: { x: 0, y: 0, r: 24 },
    yaw: { x: 0, y: 0, r: 16 },
    mic: { x: 0, y: 0, r: 22 },
  };

  function api() {
    return window.VRIL_API || null;
  }

  function send(msg) {
    const A = api();
    if (A && A.sendWorklet) A.sendWorklet(msg);
  }

  // Surface reflectance after the bounce scale (mirrors AcousticStage::reflectance).
  function reflOf(i, band = 1) {
    const a = SURFACE_MATS[STAGE_STATE.surf[i]].abs[band];
    return Math.min(0.995, Math.sqrt(Math.max(0, 1 - a)) * STAGE_STATE.bounce);
  }
  // Eyring RT60 from the six surfaces (mirrors AcousticStage::rt60).
  function stageRt60() {
    const { width: w, depth: d, height: h } = STAGE_STATE;
    const areas = [w * d, w * d, d * h, d * h, w * h, w * h];
    let num = 0;
    let den = 0;
    for (let i = 0; i < 6; i++) {
      const r = reflOf(i);
      num += areas[i] * (1 - r * r);
      den += areas[i];
    }
    const a = Math.min(1, Math.max(0.002, num / den));
    const S = 2 * (w * d + w * h + d * h);
    return Math.min(14, Math.max(0.12, (0.161 * w * d * h) / Math.max(0.5, -S * Math.log(Math.max(0.0005, 1 - a)) + 0.0048 * w * d * h)));
  }

  let syncQueued = false;
  function syncStageToWasm() {
    if (syncQueued) return;
    syncQueued = true;
    setTimeout(() => {
      syncQueued = false;
      syncStageNow();
    }, 16);
  }

  function syncStageNow() {
    send({ type: 'stageEnabled', enabled: STAGE_STATE.enabled });
    send({ type: 'stageRoomSize', width: STAGE_STATE.width, depth: STAGE_STATE.depth, height: STAGE_STATE.height });
    send({ type: 'stageSurfaces', abs: STAGE_STATE.surf.map((m) => SURFACE_MATS[m].abs) });
    send({ type: 'stageBounce', k: STAGE_STATE.bounce });
    send({
      type: 'stagePose',
      x: STAGE_STATE.sx,
      y: STAGE_STATE.sy,
      z: STAGE_STATE.sz,
      yaw: STAGE_STATE.yaw,
      endpin: STAGE_STATE.endpin,
    });
    send({
      type: 'stageMic',
      kind: STAGE_STATE.micKind,
      x: STAGE_STATE.mx,
      y: STAGE_STATE.my,
      z: STAGE_STATE.mz,
    });
    send({
      type: 'stageMix',
      direct: STAGE_STATE.direct,
      early: STAGE_STATE.early,
      late: STAGE_STATE.late,
      feedback: STAGE_STATE.feedback,
    });
  }

  async function ensurePmsAudioReady(opts = {}) {
    const A = api();
    if (!A) return false;
    await A.initAudioEngine();
    const { ctx: actx, node } = A.getAudio();
    if (actx && actx.state === 'suspended') {
      await actx.resume();
    }
    if (!STAGE_STATE.pmsLoaded && !STAGE_STATE.pmsLoading && node) {
      STAGE_STATE.pmsLoading = true;
      setStatusPill('Loading PMS Physics Engine…', false);
      try {
        const resp = await fetch('pms_rt.wasm');
        if (!resp.ok) throw new Error('pms_rt.wasm HTTP ' + resp.status);
        const bytes = await resp.arrayBuffer();
        node.port.postMessage({ type: 'loadPmsWasm', bytes }, [bytes]);
        STAGE_STATE.pmsLoaded = true;
        STAGE_STATE.pmsLoading = false;
        setTimeout(() => {
          send({ type: 'pmsProgram', index: STAGE_STATE.instrument.idx });
          send({ type: 'pmsCc', cc: 11, val: Math.round(STAGE_STATE.expr * 127) });
          send({ type: 'pmsCc', cc: 74, val: Math.round(STAGE_STATE.bright * 127) });
          send({ type: 'pmsCc', cc: 71, val: Math.round(STAGE_STATE.body * 127) });
          sendWear(STAGE_STATE.wear);
          sendForgeProgram();
          sendForge();
          syncStageToWasm();
          setStatusPill(`LIVE · ${STAGE_STATE.instrument.name}`, true);
        }, 80);
      } catch (err) {
        STAGE_STATE.pmsLoading = false;
        setStatusPill('PMS WASM error', false);
        console.warn('[VRIL 3D Stage] PMS load failed:', err);
        return false;
      }
    }
    // The Hybrid Forge only needs the engine loaded: it must never switch away from what is playing.
    if (opts.keepSource) {
      syncStageToWasm();
      return true;
    }
    if (A.STATE.source !== 9) {
      A.setSource(9);
    }
    if (!A.STATE.playing) {
      A.STATE.playing = true;
      send({ type: 'play', playing: true });
      const playBtn = document.getElementById('playBtn');
      if (playBtn) playBtn.classList.add('playing');
    }
    syncStageToWasm();
    return true;
  }

  function setStatusPill(text, isLive) {
    const el = document.getElementById('stage3dStatusText');
    const pill = document.getElementById('stage3dStatusPill');
    if (el) el.textContent = text;
    if (pill) pill.classList.toggle('live', !!isLive);
  }

  function spawnWavefront(strength = 1.0) {
    wavefronts.push({
      x: STAGE_STATE.sx,
      y: STAGE_STATE.sy,
      z: STAGE_STATE.sz,
      r: 0.25,
      maxR: Math.hypot(STAGE_STATE.width, STAGE_STATE.depth, STAGE_STATE.height) * 0.95,
      strength: Math.min(1.5, Math.max(0.3, strength)),
      age: 0,
      bounced: { fl: false, cl: false, lw: false, rw: false, bk: false, fr: false },
    });
    if (wavefronts.length > 10) wavefronts.shift();
  }

  function triggerNote(midi, vel = 104) {
    ensurePmsAudioReady().then((ok) => {
      if (!ok) return;
      send({ type: 'pmsNoteOn', note: midi, vel });
      STAGE_STATE.activeNote = midi;
      STAGE_STATE.peakFlash = Math.min(1.0, STAGE_STATE.peakFlash + 0.75);
      spawnWavefront(vel / 100);
    });
  }

  function releaseNote(midi) {
    send({ type: 'pmsNoteOff', note: midi, rel: 64 });
    if (STAGE_STATE.activeNote === midi) STAGE_STATE.activeNote = null;
  }

  function toggleAudition() {
    const btn = document.getElementById('stage3dAuditionBtn');
    if (STAGE_STATE.auditioning) {
      STAGE_STATE.auditioning = false;
      if (STAGE_STATE.auditionTimer) clearInterval(STAGE_STATE.auditionTimer);
      STAGE_STATE.auditionTimer = null;
      send({ type: 'pmsPanic' });
      if (btn) {
        btn.classList.remove('active');
        btn.textContent = '▶ AUDITION PHRASE';
      }
      return;
    }

    ensurePmsAudioReady().then((ok) => {
      if (!ok) return;
      STAGE_STATE.auditioning = true;
      STAGE_STATE.auditionStep = 0;
      if (btn) {
        btn.classList.add('active');
        btn.textContent = '■ STOP PHRASE';
      }
      const scale = [0, 4, 7, 11, 12, 7, 9, 5, 7, 4, 2, 0];
      let prev = null;
      const stepFn = () => {
        if (!STAGE_STATE.auditioning) return;
        const inst = STAGE_STATE.instrument;
        const base = Math.max(inst.lo + 3, Math.min(inst.hi - 14, Math.round((inst.lo + inst.hi) * 0.42)));
        const note = base + scale[STAGE_STATE.auditionStep % scale.length];
        if (prev !== null) send({ type: 'pmsNoteOff', note: prev, rel: 54 });
        const vel = 82 + ((STAGE_STATE.auditionStep * 17) % 38);
        send({ type: 'pmsNoteOn', note, vel });
        STAGE_STATE.activeNote = note;
        STAGE_STATE.peakFlash = Math.min(1.0, STAGE_STATE.peakFlash + 0.85);
        spawnWavefront(vel / 95);
        prev = note;
        STAGE_STATE.auditionStep++;
      };
      stepFn();
      STAGE_STATE.auditionTimer = setInterval(stepFn, 620);
    });
  }

  // ==================== 3D MATH & PROJECTION ====================

  function roomCenter() {
    return { x: STAGE_STATE.depth * 0.5, y: 0, z: STAGE_STATE.height * 0.42 };
  }

  // Camera distance is given for the default hall; it scales with the room diagonal so a
  // booth or a cathedral frames the same way.
  function camScale() {
    return Math.max(0.3, Math.hypot(STAGE_STATE.width, STAGE_STATE.depth, STAGE_STATE.height) / 26.0);
  }

  function project3D(wx, wy, wz, cw, ch) {
    const c = roomCenter();
    const dx = wx - c.x;
    const dy = wy - c.y;
    const dz = wz - c.z;

    const cy = Math.cos(STAGE_STATE.camYaw);
    const sy = Math.sin(STAGE_STATE.camYaw);
    const cp = Math.cos(STAGE_STATE.camPitch);
    const sp = Math.sin(STAGE_STATE.camPitch);

    // Rotate around Z (yaw)
    const rx = dx * cy - dy * sy;
    const ry = dx * sy + dy * cy;
    // Rotate around X (pitch)
    // Rotate around X (pitch): camera sits above the room looking down
    const py = ry * cp + dz * sp;
    const pz = -ry * sp + dz * cp;

    const depth = STAGE_STATE.camDist * camScale() - py;
    const fov = Math.min(cw, ch) * 1.18;
    const scale = fov / Math.max(1.8, depth);
    return {
      x: cw * 0.5 + rx * scale,
      y: ch * 0.54 - pz * scale,
      scale,
      depth,
      visible: depth > 1.0,
    };
  }

  function computeImageSources() {
    const { sx, sy, sz, width: w, depth: d, height: h, mx, my, mz } = STAGE_STATE;
    const rF = reflOf(SID.floor);
    const rC = reflOf(SID.ceil);
    const rL = reflOf(SID.left);
    const rR = reflOf(SID.right);
    const rB = reflOf(SID.rear);
    const rT = reflOf(SID.front);

    // Direct + 6 1st-order + 6 2nd-order reflections matching vril/src/acoustic_stage.rs
    const list = [
      { name: 'Direct', ix: sx, iy: sy, iz: sz, bounces: 0, gain: 1.0, color: '#5eead4' },
      { name: 'Floor', ix: sx, iy: sy, iz: -sz, bounces: 1, gain: rF, color: '#fbbf24' },
      { name: 'Ceiling', ix: sx, iy: sy, iz: 2 * h - sz, bounces: 1, gain: rC, color: '#38bdf8' },
      { name: 'Left', ix: sx, iy: w - sy, iz: sz, bounces: 1, gain: rL, color: '#f472b6' },
      { name: 'Right', ix: sx, iy: -w - sy, iz: sz, bounces: 1, gain: rR, color: '#c084fc' },
      { name: 'Rear', ix: -sx, iy: sy, iz: sz, bounces: 1, gain: rB, color: '#fb923c' },
      { name: 'Front', ix: 2 * d - sx, iy: sy, iz: sz, bounces: 1, gain: rT, color: '#60a5fa' },
      { name: 'Flr+L', ix: sx, iy: w - sy, iz: -sz, bounces: 2, gain: rF * rL, color: '#f59e0b' },
      { name: 'Flr+R', ix: sx, iy: -w - sy, iz: -sz, bounces: 2, gain: rF * rR, color: '#f59e0b' },
      { name: 'Ceil+L', ix: sx, iy: w - sy, iz: 2 * h - sz, bounces: 2, gain: rC * rL, color: '#22d3ee' },
      { name: 'Ceil+R', ix: sx, iy: -w - sy, iz: 2 * h - sz, bounces: 2, gain: rC * rR, color: '#22d3ee' },
      { name: 'Rear+L', ix: -sx, iy: w - sy, iz: sz, bounces: 2, gain: rB * rL, color: '#e879f9' },
      { name: 'Rear+R', ix: -sx, iy: -w - sy, iz: sz, bounces: 2, gain: rB * rR, color: '#e879f9' },
    ];

    // Compute physical wall bounce point(s) for each path
    return list.map((p) => {
      const pts = [{ x: sx, y: sy, z: sz }];
      if (p.bounces === 1) {
        // Intersect segment from image -> mic with the reflection plane
        let t = 0.5;
        if (p.name === 'Floor') t = (0 - p.iz) / (mz - p.iz || 1e-5);
        else if (p.name === 'Ceiling') t = (h - p.iz) / (mz - p.iz || 1e-5);
        else if (p.name === 'Left') t = (w * 0.5 - p.iy) / (my - p.iy || 1e-5);
        else if (p.name === 'Right') t = (-w * 0.5 - p.iy) / (my - p.iy || 1e-5);
        else if (p.name === 'Rear') t = (0 - p.ix) / (mx - p.ix || 1e-5);
        else if (p.name === 'Front') t = (d - p.ix) / (mx - p.ix || 1e-5);
        t = Math.max(0.02, Math.min(0.98, t));
        pts.push({
          x: p.ix + (mx - p.ix) * t,
          y: p.iy + (my - p.iy) * t,
          z: p.iz + (mz - p.iz) * t,
        });
      } else if (p.bounces === 2) {
        // Mid-corner reflection approximation clamped to room shell
        const bx = Math.max(0.05, Math.min(d - 0.05, (p.ix + mx) * 0.5));
        const by = Math.max(-w * 0.5 + 0.05, Math.min(w * 0.5 - 0.05, p.iy > 0 ? w * 0.5 : -w * 0.5));
        const bz = p.iz < 0 ? 0.02 : p.iz > h ? h - 0.02 : (sz + mz) * 0.5;
        pts.push({ x: bx, y: by, z: bz });
      }
      pts.push({ x: mx, y: my, z: mz });
      const dist = Math.hypot(mx - p.ix, my - p.iy, mz - p.iz);
      return { ...p, pts, dist };
    });
  }

  // ==================== 3D RENDERER ====================

  function drawEndpinRipples(cw, ch, energy) {
    if (STAGE_STATE.endpin < 0.02) return;
    const { sx, sy, endpin, time } = STAGE_STATE;
    const rings = 4;
    for (let r = 0; r < rings; r++) {
      const phase = ((time * 1.15 + r / rings) % 1.0);
      const radius = 0.25 + phase * (1.8 + endpin * 2.4);
      const alpha = (1.0 - phase) * endpin * (0.28 + energy * 1.6);
      if (alpha < 0.02) continue;
      ctx.beginPath();
      for (let a = 0; a <= 32; a++) {
        const th = (a / 32) * Math.PI * 2;
        const p = project3D(sx + Math.cos(th) * radius, sy + Math.sin(th) * radius, 0.015, cw, ch);
        if (a === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = `rgba(251, 191, 36, ${Math.min(0.85, alpha)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  function drawMultipoleLobes(cw, ch, energy) {
    const { sx, sy, sz, yaw, time } = STAGE_STATE;
    const pulse = 0.72 + energy * 2.4 + STAGE_STATE.peakFlash * 0.7;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    // 1. W Monopole translucent golden halo
    const pSrc = project3D(sx, sy, sz, cw, ch);
    if (!pSrc.visible) return;
    const rMono = Math.max(12, 0.72 * pulse * pSrc.scale);
    const grad = ctx.createRadialGradient(pSrc.x, pSrc.y, 2, pSrc.x, pSrc.y, rMono);
    grad.addColorStop(0, `rgba(253, 224, 71, ${Math.min(0.42, 0.14 + energy * 0.85)})`);
    grad.addColorStop(0.55, `rgba(94, 234, 212, ${Math.min(0.22, 0.07 + energy * 0.45)})`);
    grad.addColorStop(1, 'rgba(94, 234, 212, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(pSrc.x, pSrc.y, rMono, 0, Math.PI * 2);
    ctx.fill();

    // 2. X/Y/Z 3D Dipole Radiation Petals (rotated by instrument yaw!)
    const lobes = [
      { dir: [1, 0, 0], color: 'rgba(94, 234, 212,', len: 1.55 * pulse }, // +X Front top-plate beam
      { dir: [-1, 0, 0], color: 'rgba(251, 146, 60,', len: 0.95 * pulse }, // -X Back-plate warmth
      { dir: [0, 1, 0], color: 'rgba(244, 114, 182,', len: 1.10 * pulse }, // +Y Left f-hole lobe
      { dir: [0, -1, 0], color: 'rgba(192, 132, 252,', len: 1.10 * pulse }, // -Y Right f-hole lobe
      { dir: [0, 0, 1], color: 'rgba(56, 189, 248,', len: 1.05 * pulse }, // +Z Upward soundboard beam
    ];

    for (const lobe of lobes) {
      const [lx, ly, lz] = lobe.dir;
      const wx = lx * cosY - ly * sinY;
      const wy = lx * sinY + ly * cosY;
      const wz = lz;
      const len = lobe.len * (0.94 + 0.06 * Math.sin(time * 7 + lx * 2 + ly * 3));
      ctx.beginPath();
      for (let i = 0; i <= 20; i++) {
        const th = (i / 20) * Math.PI * 2;
        const r = Math.max(0, Math.cos(th)) * len;
        const spread = Math.sin(th) * len * 0.38;
        // Orthogonal tangent
        const tx = -wy;
        const ty = wx;
        const px = sx + wx * r + tx * spread;
        const py = sy + wy * r + ty * spread;
        const pz = sz + wz * r + (lz === 0 ? spread * 0.45 : 0);
        const pp = project3D(px, py, pz, cw, ch);
        if (i === 0) ctx.moveTo(pp.x, pp.y);
        else ctx.lineTo(pp.x, pp.y);
      }
      ctx.closePath();
      ctx.fillStyle = `${lobe.color} ${Math.min(0.24, 0.06 + energy * 0.42)})`;
      ctx.fill();
      ctx.strokeStyle = `${lobe.color} ${Math.min(0.75, 0.25 + energy * 0.9)})`;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  }

  function drawInstrumentSculpture(cw, ch, energy) {
    const { sx, sy, sz, yaw, time, instrument } = STAGE_STATE;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    // Helper: instrument-local -> world -> screen
    const lp = (lx, ly, lz) =>
      project3D(sx + lx * cosY - ly * sinY, sy + lx * sinY + ly * cosY, sz + lz, cw, ch);

    // 1. Vertical floor-drop stem + Yaw compass ring on stage floor
    const pFloor = project3D(sx, sy, 0.02, cw, ch);
    const pSrc = project3D(sx, sy, sz, cw, ch);
    projectedHandles.src = { x: pSrc.x, y: pSrc.y, r: 26 };

    ctx.strokeStyle = 'rgba(94, 234, 212, 0.35)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(pFloor.x, pFloor.y);
    ctx.lineTo(pSrc.x, pSrc.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Yaw compass ring at floor
    const ringR = 1.05;
    ctx.beginPath();
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const pp = project3D(sx + Math.cos(a) * ringR, sy + Math.sin(a) * ringR, 0.03, cw, ch);
      if (i === 0) ctx.moveTo(pp.x, pp.y);
      else ctx.lineTo(pp.x, pp.y);
    }
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Draggable Yaw Handle on compass ring
    const pYaw = project3D(sx + cosY * ringR * 1.18, sy + sinY * ringR * 1.18, 0.05, cw, ch);
    projectedHandles.yaw = { x: pYaw.x, y: pYaw.y, r: 16 };
    ctx.strokeStyle = '#5eead4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pFloor.x, pFloor.y);
    ctx.lineTo(pYaw.x, pYaw.y);
    ctx.stroke();

    ctx.fillStyle = '#5eead4';
    ctx.beginPath();
    ctx.arc(pYaw.x, pYaw.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#041016';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 2. Sculptural glowing 3D instrument silhouette
    const vib = (0.015 + energy * 0.14) * Math.sin(time * 42);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.0;

    if (instrument.fam === 'Pianos') {
      // Grand piano outline + open reflective lid
      const body = [
        lp(-0.85, -0.72, -0.15),
        lp(0.95, -0.72, -0.15),
        lp(0.95, 0.15, -0.15),
        lp(0.25, 0.45, -0.15),
        lp(-0.85, 0.72, -0.15),
      ];
      ctx.beginPath();
      body.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(94, 234, 212, 0.18)';
      ctx.fill();
      ctx.stroke();

      // Open lid angled upward
      const lid = [
        lp(-0.85, -0.72, 0.55),
        lp(0.95, -0.72, 0.55),
        lp(0.95, 0.15, 0.05),
        lp(-0.85, 0.72, 0.05),
      ];
      ctx.beginPath();
      lid.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(253, 224, 71, 0.16)';
      ctx.fill();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else if (instrument.fam === 'Strings' || instrument.fam === 'Plucked' || instrument.fam === 'Basses') {
      // Arched string body figure-8 + neck + vibrating strings
      ctx.beginPath();
      for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        const waist = 1.0 - 0.34 * Math.pow(Math.sin(a), 2);
        const y = Math.sin(a) * 0.36 * waist;
        const z = Math.cos(a) * 0.52;
        const pp = lp(0.06, y, z);
        if (i === 0) ctx.moveTo(pp.x, pp.y);
        else ctx.lineTo(pp.x, pp.y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      // Neck
      const n0 = lp(0.06, 0, 0.52);
      const n1 = lp(0.06, 0, 1.08);
      ctx.beginPath();
      ctx.moveTo(n0.x, n0.y);
      ctx.lineTo(n1.x, n1.y);
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // 4 vibrating physical strings
      for (let s = -1.5; s <= 1.5; s += 1.0) {
        const s0 = lp(0.11, s * 0.04, -0.35);
        const sm = lp(0.11 + vib * (s > 0 ? 1 : -1), s * 0.04 + vib * 0.6, 0.25);
        const s1 = lp(0.11, s * 0.025, 1.02);
        ctx.beginPath();
        ctx.moveTo(s0.x, s0.y);
        ctx.quadraticCurveTo(sm.x, sm.y, s1.x, s1.y);
        ctx.strokeStyle = energy > 0.02 ? '#5eead4' : 'rgba(226, 232, 240, 0.7)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Live bow stroke arc for bowed strings
      if (instrument.fam === 'Strings') {
        const bowOff = Math.sin(time * 3.8) * (0.28 + energy * 0.55);
        const b0 = lp(0.16, -0.55 + bowOff, 0.08);
        const b1 = lp(0.16, 0.55 + bowOff, 0.14);
        ctx.beginPath();
        ctx.moveTo(b0.x, b0.y);
        ctx.lineTo(b1.x, b1.y);
        ctx.strokeStyle = 'rgba(244, 114, 182, 0.9)';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
    } else {
      // Resonant horn / pipe / mallet core
      const c0 = lp(-0.35, 0, 0);
      const c1 = lp(0.45, 0, 0.08);
      ctx.beginPath();
      ctx.moveTo(c0.x, c0.y);
      ctx.lineTo(c1.x, c1.y);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(c1.x, c1.y, Math.max(8, 0.24 * pSrc.scale), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.25)';
      ctx.fill();
      ctx.stroke();
    }

    // Label tag
    ctx.font = '700 11px Geist, system-ui, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.fillText(instrument.name.toUpperCase(), pSrc.x, pSrc.y - 30);
  }

  function updateHudMetrics() {
    const { width: w, depth: d, height: h, sx, sy, sz, mx, my, mz, material } = STAGE_STATE;
    void material;
    const rt60 = stageRt60();
    const dist = Math.hypot(mx - sx, my - sy, mz - sz);
    const predelayMs = (dist / SPEED_OF_SOUND) * 1000;
    const pressDb = 20 * Math.log10(Math.max(1e-4, STAGE_STATE.pressure + STAGE_STATE.energy * 0.15));

    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set('stage3dRt60', `${rt60.toFixed(2)} s`);
    set('stage3dDist', `${dist.toFixed(2)} m`);
    set('stage3dDelay', `${predelayMs.toFixed(1)} ms`);
    set('stage3dYawVal', `${Math.round((STAGE_STATE.yaw * 180) / Math.PI)}°`);
    set('stage3dPressDb', `${pressDb.toFixed(1)} dB`);
  }

  let lastTs = 0;
  function renderFrame(ts) {
    rafId = requestAnimationFrame(renderFrame);
    const view = document.getElementById('view-stage3d');
    if (!view || !view.classList.contains('active') || !canvas || !ctx) return;

    const dt = Math.min(0.05, lastTs ? (ts - lastTs) * 0.001 : 0.016);
    lastTs = ts;
    STAGE_STATE.time += dt;
    walk(dt);

    // Smooth camera orbit interpolation
    STAGE_STATE.camYaw += (STAGE_STATE.targetCamYaw - STAGE_STATE.camYaw) * 0.14;
    STAGE_STATE.camPitch += (STAGE_STATE.targetCamPitch - STAGE_STATE.camPitch) * 0.14;
    STAGE_STATE.camDist += (STAGE_STATE.targetCamDist - STAGE_STATE.camDist) * 0.14;

    // Pull live audio energy from VRIL_API.TELEM
    const A = api();
    let liveE = 0.0;
    if (A && A.TELEM) {
      liveE = Math.max(
        A.TELEM.inRmsL || 0,
        A.TELEM.inRmsR || 0,
        A.TELEM.outRmsL || 0,
        A.TELEM.outRmsR || 0,
        (A.TELEM.postRms || 0) * 1.4
      );
      STAGE_STATE.pressure = Math.abs(A.TELEM.stagePressure || 0);
    }
    STAGE_STATE.energy = STAGE_STATE.energy * 0.84 + liveE * 0.16;
    STAGE_STATE.peakFlash *= 0.90;

    // Auto-spawn wavefronts on transient bursts (even when playing live MIDI or riffs!)
    if (liveE > STAGE_STATE.prevEnergy + 0.065 && liveE > 0.08) {
      spawnWavefront(Math.min(1.4, liveE * 4.0));
    }
    STAGE_STATE.prevEnergy = liveE;

    // HiDPI resize
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cw = Math.max(300, Math.round(rect.width));
    const ch = Math.max(260, Math.round(rect.height));
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    renderSpace(cw, ch, dpr, dt);
    updateHudMetrics();
  }

  // ==================== ACOUSTIC SPACE RENDERER (v2) ====================
  // Lit cutaway "diorama" of the room: far walls and floor are solid, material-specific
  // architecture (cached per camera pose); near walls are glass. On top each frame:
  // key/fill spot cones, sound-pressure wavefronts drawn as true sphere/surface
  // intersections, first-order reflected wavefronts as image-source shells, image-source
  // rays carrying each wavefront to the mic (arrival flashes = the early-reflection
  // pattern), haze motes lit by the spots and kicked by passing waves, and the PMS
  // instrument plate as a lit billboard with shadow, riser/stand and floor reflection.
  // Wave colour follows the live spectral centroid (amber = dark/low, cyan/violet = bright).

  const ATLAS_SRC = 'stage3d_atlas.webp';
  // id: [x, y, w, h] in the atlas (tight crops of the PMS Studio plate thumbnails)
  const ATLAS_RECTS = {"solo_violin":[0,1110,397,152],"solo_viola":[485,954,397,153],"solo_cello":[799,1417,397,143],"solo_bass":[0,1264,396,151],"sec_violin":[398,1264,397,151],"sec_viola":[399,1110,397,152],"sec_cello":[0,1417,397,149],"sec_bass":[797,1264,397,151],"erhu":[0,1979,397,123],"classical_guitar":[0,797,400,155],"guitar_arpeggios":[402,797,400,155],"concert_harp":[401,161,136,157],"celtic_harp":[539,161,149,157],"steel_guitar":[633,0,399,158],"twelve_string_guitar":[0,161,399,158],"sitar":[0,1568,400,140],"koto":[804,1846,400,126],"guzheng":[402,1568,400,140],"oud":[690,161,396,157],"banjo":[0,0,396,159],"mandolin":[399,1417,398,148],"concert_grand":[804,797,156,155],"felt_upright":[0,321,208,157],"honky_tonk":[962,797,204,155],"fortepiano":[0,954,154,154],"rhodes":[287,480,267,156],"wurlitzer":[556,480,247,156],"dream_ep":[805,480,267,156],"harpsichord":[210,321,186,157],"clavinet":[0,639,263,156],"upright":[798,1110,396,152],"fretless":[0,1846,400,131],"p_bass":[402,1710,400,133],"j_bass":[402,1846,400,130],"imperial6":[0,1710,400,134],"bb_trumpet":[804,1710,397,132],"bb_flugelhorn":[804,1568,397,139],"tenor_trombone":[399,1979,398,117],"french_horn_f":[398,321,348,157],"contrabass_tuba":[398,0,233,159],"flute":[400,2201,394,62],"bb_clarinet":[402,2104,394,82],"tenor_sax":[748,321,164,157],"oboe":[798,2104,394,76],"bassoon":[799,1979,394,98],"shakuhachi":[0,2104,400,95],"accordion":[914,321,220,157],"pipe_organ":[265,639,224,156],"marimba":[156,954,327,154],"vibraphone":[0,480,285,157],"handpan":[491,639,359,156],"didgeridoo":[0,2201,398,66]};
  // id: [long side in metres, rotation deg (+ = clockwise, left end up), pose, acoustic-centre
  //      fraction of drawn height for floor pose, 'p' = side-profile plate on the floor]
  const ART_SPEC = {
    solo_violin: [0.6, -10, 'held'], solo_viola: [0.68, -10, 'held'],
    solo_cello: [1.25, 90, 'floor', 0.36], solo_bass: [1.85, 90, 'floor', 0.33],
    sec_violin: [1.7, -6, 'held'], sec_viola: [1.8, -6, 'held'],
    sec_cello: [2.1, 90, 'floor', 0.36], sec_bass: [2.8, 90, 'floor', 0.33],
    erhu: [0.85, -90, 'held'],
    classical_guitar: [1.0, -18, 'held'], guitar_arpeggios: [1.0, -18, 'held'],
    steel_guitar: [1.02, -18, 'held'], twelve_string_guitar: [1.05, -18, 'held'],
    concert_harp: [1.85, 0, 'floor', 0.45], celtic_harp: [0.95, 0, 'floor', 0.45],
    sitar: [1.25, -20, 'held'], koto: [1.82, 0, 'floor', 0.6, 'p'], guzheng: [1.63, 0, 'floor', 0.6, 'p'],
    oud: [0.8, -15, 'held'], banjo: [0.95, -18, 'held'], mandolin: [0.68, -18, 'held'],
    concert_grand: [2.3, 0, 'floor', 0.42], felt_upright: [1.5, 0, 'floor', 0.5],
    honky_tonk: [1.5, 0, 'floor', 0.5], fortepiano: [2.1, 0, 'floor', 0.45],
    rhodes: [1.15, 0, 'floor', 0.62], wurlitzer: [1.05, 0, 'floor', 0.62], dream_ep: [1.2, 0, 'floor', 0.62],
    harpsichord: [2.0, 0, 'floor', 0.5], clavinet: [1.1, 0, 'floor', 0.6],
    upright: [1.85, 90, 'floor', 0.33], fretless: [1.15, -16, 'held'], p_bass: [1.15, -16, 'held'],
    j_bass: [1.15, -16, 'held'], imperial6: [1.2, -16, 'held'],
    bb_trumpet: [0.5, 0, 'held'], bb_flugelhorn: [0.56, 0, 'held'], tenor_trombone: [1.15, 0, 'held'],
    french_horn_f: [0.62, 0, 'held'], contrabass_tuba: [1.05, 0, 'floor', 0.55],
    flute: [0.68, -4, 'held'], bb_clarinet: [0.66, 62, 'held'], tenor_sax: [0.9, 0, 'held'],
    oboe: [0.65, 62, 'held'], bassoon: [1.35, -78, 'held'], shakuhachi: [0.55, 66, 'held'],
    accordion: [0.5, 0, 'held'], pipe_organ: [4.2, 0, 'floor', 0.35],
    marimba: [2.4, 0, 'floor', 0.55], vibraphone: [1.4, 0, 'floor', 0.55],
    handpan: [0.55, 0, 'held'], didgeridoo: [1.4, 22, 'floor', 0.25],
  };

  // Per-material lighting: key-light HSL, floor reflectivity, haze density
  const SPACE = ROOM_MATERIALS.map((r) => r.space);
  const IMAGE_COLORS = { floor: '#fbbf24', ceil: '#38bdf8', left: '#f472b6', right: '#c084fc', rear: '#fb923c', front: '#60a5fa' };

  // Sprites are drawn larger than life so the instrument reads at room scale; the acoustic
  // pose (source position/height) stays physical.
  function presence() {
    return Math.min(2.2, Math.max(1.0, 1.55 * camScale()));
  }

  // Height of the radiating body when the instrument stands on the floor or is held.
  function naturalSourceHeight(inst) {
    if (inst && KEYBOARD_MODELS[inst.id]) return KEYBOARD_MODELS[inst.id].ac;
    const spec = inst && ART_SPEC[inst.id];
    const rect = inst && ATLAS_RECTS[inst.id];
    if (!spec || !rect) return STAGE_STATE.sz;
    const [len, rotDeg, pose, ac = 0.5] = spec;
    if (pose !== 'floor') return 1.2;
    const r = (rotDeg * Math.PI) / 180;
    const m = len / Math.max(rect[2], rect[3]);
    const Hm = (rect[2] * Math.abs(Math.sin(r)) + rect[3] * Math.abs(Math.cos(r))) * m;
    return Math.max(0.25, Math.round(ac * Hm * 100) / 100);
  }

  const ATLAS_IMG = new Image();
  let atlasReady = false;
  ATLAS_IMG.onload = () => {
    atlasReady = true;
  };
  ATLAS_IMG.src = ATLAS_SRC;
  const reflCache = new Map();

  let CW = 0;
  let CH = 0;
  const F = { u: [0, 0, 1], cam: { x: 0, y: 0, z: 0 }, right: [1, 0], th: [0, 1], hue: 172, surfs: [], hull: [] };
  const micFlashes = [];
  const motes = [];

  function hsla(h, s, l, a) {
    return `hsla(${Math.round(h)},${s}%,${l}%,${a})`;
  }
  function mulberry32(a) {
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function P(x, y, z) {
    return project3D(x, y, z, CW, CH);
  }
  function pathPts(pts, close = true) {
    let ok = true;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = P(pts[i][0], pts[i][1], pts[i][2]);
      if (!p.visible) ok = false;
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    if (close) ctx.closePath();
    return ok;
  }
  function fillPts(pts, style) {
    if (pathPts(pts)) {
      ctx.fillStyle = style;
      ctx.fill();
    }
  }
  function strokePts(pts, style, lw, close = false) {
    if (pathPts(pts, close)) {
      ctx.strokeStyle = style;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }
  function screenPath(pts2) {
    ctx.beginPath();
    pts2.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  }
  function convexHull(pts) {
    const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const cr = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lo = [];
    for (const q of p) {
      while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
      lo.push(q);
    }
    const up = [];
    for (let i = p.length - 1; i >= 0; i--) {
      const q = p[i];
      while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
      up.push(q);
    }
    up.pop();
    lo.pop();
    return lo.concat(up);
  }
  function circlePts(cx, cy, cz, r, plane, n = 40) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const c = Math.cos(a) * r;
      const s = Math.sin(a) * r;
      if (plane === 'z') out.push([cx + c, cy + s, cz]);
      else if (plane === 'x') out.push([cx, cy + c, cz + s]);
      else out.push([cx + c, cy, cz + s]);
    }
    return out;
  }
  function roundRectPath(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }
  function chip(text, x, y, hue, alpha = 1) {
    ctx.save();
    ctx.font = '700 10px Geist, system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    const w = tw + 16;
    const h = 18;
    ctx.globalAlpha = alpha;
    roundRectPath(x - w / 2, y - h / 2, w, h, 9);
    ctx.fillStyle = 'rgba(5, 9, 18, 0.72)';
    ctx.fill();
    ctx.strokeStyle = hsla(hue, 85, 65, 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#f1f5f9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  // ---------- frame setup ----------
  function updateFrameCamera() {
    const S = STAGE_STATE;
    const cyw = Math.cos(S.camYaw);
    const syw = Math.sin(S.camYaw);
    const cp = Math.cos(S.camPitch);
    const sp = Math.sin(S.camPitch);
    const c = roomCenter();
    F.u = [syw * cp, cyw * cp, sp];
    const cd = S.camDist * camScale();
    F.cam = { x: c.x + F.u[0] * cd, y: c.y + F.u[1] * cd, z: c.z + F.u[2] * cd };
    F.right = [cyw, -syw];
    F.th = [syw, cyw];
  }

  function buildSurfaces() {
    const { width: w, depth: d, height: h } = STAGE_STATE;
    const hw = w * 0.5;
    const list = [
      { id: 'floor', n: [0, 0, -1], plane: 'z', c: 0, U: d, V: w, map: (u, v) => [u, -hw + v, 0] },
      { id: 'ceil', n: [0, 0, 1], plane: 'z', c: h, U: d, V: w, map: (u, v) => [u, -hw + v, h] },
      { id: 'rear', n: [-1, 0, 0], plane: 'x', c: 0, U: w, V: h, map: (u, v) => [0, -hw + u, v] },
      { id: 'front', n: [1, 0, 0], plane: 'x', c: d, U: w, V: h, map: (u, v) => [d, hw - u, v] },
      { id: 'left', n: [0, 1, 0], plane: 'y', c: hw, U: d, V: h, map: (u, v) => [u, hw, v] },
      { id: 'right', n: [0, -1, 0], plane: 'y', c: -hw, U: d, V: h, map: (u, v) => [d - u, -hw, v] },
    ];
    for (const s of list) {
      s.quad = [s.map(0, 0), s.map(s.U, 0), s.map(s.U, s.V), s.map(0, s.V)];
      const m = s.map(s.U * 0.5, s.V * 0.5);
      s.mid = m;
      const dv = [F.cam.x - m[0], F.cam.y - m[1], F.cam.z - m[2]];
      s.far = dv[0] * s.n[0] + dv[1] * s.n[1] + dv[2] * s.n[2] < 0;
      s.camDist = Math.hypot(dv[0], dv[1], dv[2]);
      s.pq = s.quad.map((q) => P(q[0], q[1], q[2]));
    }
    F.surfs = list;
    const corners = [];
    for (const x of [0, d]) for (const y of [-hw, hw]) for (const z of [0, h]) corners.push(P(x, y, z));
    F.hull = convexHull(corners);
  }

  function lq(s, u0, v0, u1, v1) {
    return [s.map(u0, v0), s.map(u1, v0), s.map(u1, v1), s.map(u0, v1)];
  }

  function updateSpectrum() {
    const A = api();
    let tgt = 172;
    if (A && A.TELEM && A.TELEM.fftInstant && STAGE_STATE.energy > 0.004) {
      const f = A.TELEM.fftInstant;
      let sw = 0;
      let s = 0;
      for (let i = 0; i < f.length; i++) {
        if (f[i] > -78) {
          const wgt = Math.pow(10, f[i] / 20);
          sw += wgt;
          s += wgt * i;
        }
      }
      if (sw > 1e-6) {
        const t = s / sw / (f.length - 1);
        tgt = 28 + Math.min(1, Math.max(0, (t - 0.12) / 0.55)) * 245;
      }
    }
    F.hue += (tgt - F.hue) * 0.05;
  }

  // ---------- static layer (cached per camera pose / room / material / size) ----------
  let staticCanvas = null;
  let staticKey = '';

  function ensureStatic(cw, ch, dpr) {
    const S = STAGE_STATE;
    const key = [cw, ch, dpr, S.camYaw.toFixed(4), S.camPitch.toFixed(4), S.camDist.toFixed(3), S.width, S.depth, S.height, S.material, S.surf.join('.')].join('|');
    if (key === staticKey && staticCanvas) return;
    if (!staticCanvas) staticCanvas = document.createElement('canvas');
    const pw = Math.round(cw * dpr);
    const ph = Math.round(ch * dpr);
    if (staticCanvas.width !== pw || staticCanvas.height !== ph) {
      staticCanvas.width = pw;
      staticCanvas.height = ph;
    }
    const saved = ctx;
    ctx = staticCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    try {
      drawBackdrop(cw, ch);
      drawGround();
      drawPlinth();
      drawShell();
    } finally {
      ctx = saved;
    }
    staticKey = key;
  }

  function drawBackdrop(cw, ch) {
    const sp = SPACE[STAGE_STATE.material] || SPACE[0];
    const g = ctx.createRadialGradient(cw * 0.5, ch * 0.4, 10, cw * 0.5, ch * 0.55, Math.max(cw, ch) * 0.85);
    g.addColorStop(0, hsla(sp.key[0], 28, 12, 1));
    g.addColorStop(0.45, '#070a13');
    g.addColorStop(1, '#020307');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    const rng = mulberry32(11);
    for (let i = 0; i < 160; i++) {
      const a = 0.03 + rng() * 0.13;
      ctx.fillStyle = `rgba(190,215,255,${a.toFixed(3)})`;
      const s = rng() < 0.08 ? 1.6 : 1;
      ctx.fillRect(rng() * cw, rng() * ch * 0.55, s, s);
    }
  }

  function drawGround() {
    const { width: w, depth: d } = STAGE_STATE;
    const mat = ROOM_MATERIALS[STAGE_STATE.material] || ROOM_MATERIALS[0];
    const c = roomCenter();
    const R = Math.max(d, w) * 1.5;
    const z = -0.36;
    const pc = P(c.x, 0, z);
    // pooled ground glow
    if (pathPts(circlePts(c.x, 0, z, R, 'z', 64))) {
      const g = ctx.createRadialGradient(pc.x, pc.y, 0, pc.x, pc.y, R * pc.scale);
      g.addColorStop(0, mat.accentHex + '1f');
      g.addColorStop(0.45, mat.accentHex + '0a');
      g.addColorStop(1, mat.accentHex + '00');
      ctx.fillStyle = g;
      ctx.fill();
    }
    // fading floor grid, bucketed by distance for a few strokes
    const step = Math.max(1, Math.round(Math.max(d, w) / 12));
    const buckets = [[], [], [], [], []];
    for (let a = -R; a <= R; a += step) {
      for (let b = -R; b < R; b += step) {
        for (const seg of [[[c.x + a, b, z], [c.x + a, b + step, z]], [[c.x + b, a, z], [c.x + b + step, a, z]]]) {
          const mx = (seg[0][0] + seg[1][0]) * 0.5 - c.x;
          const my = (seg[0][1] + seg[1][1]) * 0.5;
          const r = Math.hypot(mx, my) / R;
          if (r >= 1) continue;
          buckets[Math.min(4, Math.floor(r * 5))].push(seg);
        }
      }
    }
    buckets.forEach((segs, i) => {
      ctx.beginPath();
      for (const [p0, p1] of segs) {
        const a0 = P(p0[0], p0[1], p0[2]);
        const a1 = P(p1[0], p1[1], p1[2]);
        if (!a0.visible || !a1.visible) continue;
        ctx.moveTo(a0.x, a0.y);
        ctx.lineTo(a1.x, a1.y);
      }
      ctx.strokeStyle = `rgba(148, 190, 230, ${(0.11 * (1 - i / 5)).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  function drawPlinth() {
    const { width: w, depth: d } = STAGE_STATE;
    const mat = ROOM_MATERIALS[STAGE_STATE.material] || ROOM_MATERIALS[0];
    const hw = w * 0.5;
    const z0 = -0.36;
    const faces = [
      { n: [-1, 0], pts: [[0, hw, z0], [0, -hw, z0], [0, -hw, 0], [0, hw, 0]], c: [0, 0] },
      { n: [1, 0], pts: [[d, -hw, z0], [d, hw, z0], [d, hw, 0], [d, -hw, 0]], c: [d, 0] },
      { n: [0, 1], pts: [[0, hw, z0], [d, hw, z0], [d, hw, 0], [0, hw, 0]], c: [d / 2, hw] },
      { n: [0, -1], pts: [[d, -hw, z0], [0, -hw, z0], [0, -hw, 0], [d, -hw, 0]], c: [d / 2, -hw] },
    ];
    for (const f of faces) {
      const vis = (F.cam.x - f.c[0]) * f.n[0] + (F.cam.y - f.c[1]) * f.n[1] > 0;
      if (!vis) continue;
      const pt = P(f.c[0], f.c[1], 0);
      const pb = P(f.c[0], f.c[1], z0);
      const g = ctx.createLinearGradient(pt.x, pt.y, pb.x, pb.y);
      g.addColorStop(0, '#141a28');
      g.addColorStop(1, '#06080e');
      fillPts(f.pts, g);
      strokePts([f.pts[3], f.pts[2]], mat.accentHex + '88', 1.4);
    }
  }

  function wallBase(s, top, bot) {
    const pb = P(...s.map(s.U * 0.5, 0));
    const pt = P(...s.map(s.U * 0.5, s.V));
    const g = ctx.createLinearGradient(pb.x, pb.y, pt.x, pt.y);
    g.addColorStop(0, bot);
    g.addColorStop(1, top);
    fillPts(s.quad, g);
  }

  function glowAt(x, y, z, rMeters, color0, color1) {
    const p = P(x, y, z);
    if (!p.visible) return;
    const r = Math.max(2, rMeters * p.scale);
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    g.addColorStop(0, color0);
    g.addColorStop(1, color1);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  function sconces(s, v, spacing, hue) {
    ctx.save();
    pathPts(s.quad);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    for (let u = spacing * 0.5; u < s.U; u += spacing) {
      const q = s.map(u, v);
      const off = [q[0] - s.n[0] * 0.05, q[1] - s.n[1] * 0.05, q[2]];
      glowAt(off[0], off[1], off[2], 1.4, hsla(hue, 90, 62, 0.32), hsla(hue, 90, 50, 0));
      glowAt(off[0], off[1], off[2], 0.12, hsla(hue, 100, 88, 0.95), hsla(hue, 100, 70, 0));
    }
    ctx.restore();
  }

  function wallWoodHall(s) {
    const { U, V } = s;
    wallBase(s, hsla(26, 36, 10, 1), hsla(28, 40, 18, 1));
    fillPts(lq(s, 0, 0, U, 1.1), hsla(24, 42, 10, 1));
    const rng = mulberry32(s.id.length * 977 + 3);
    for (let u = 0.12; u < U - 0.2; u += 0.34) {
      const l = 17 + rng() * 9;
      const hh = 27 + rng() * 7;
      fillPts(lq(s, u, 1.25, u + 0.22, V * 0.52), hsla(hh, 46, l, 1));
      fillPts(lq(s, u, V * 0.74, u + 0.22, V - 0.4), hsla(hh, 44, l - 3, 1));
    }
    // quadratic-residue diffuser band
    for (let u = 0.1; u < U - 0.16; u += 0.17) {
      for (let k = 0; k < 3; k++) {
        const v0 = V * 0.535 + k * V * 0.066;
        const depth = ((Math.round(u / 0.17) * Math.round(u / 0.17) + k * 5) % 7) / 6;
        fillPts(lq(s, u, v0, u + 0.15, v0 + V * 0.06), hsla(30, 42, 8 + depth * 18, 1));
      }
    }
    for (const v of [1.1, V * 0.52, V * 0.735, V - 0.4]) strokePts([s.map(0, v), s.map(U, v)], 'rgba(251, 191, 36, 0.28)', 1);
    sconces(s, Math.min(2.6, V * 0.3), 3.6, 36);
  }

  function wallChamber(s) {
    const { U, V } = s;
    wallBase(s, hsla(350, 40, 8, 1), hsla(355, 42, 14, 1));
    for (let u = 0; u < U - 0.01; u += 0.5) {
      const a = P(...s.map(u, V * 0.5));
      const b = P(...s.map(Math.min(U, u + 0.5), V * 0.5));
      const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      g.addColorStop(0, hsla(350, 45, 7, 1));
      g.addColorStop(0.42, hsla(356, 50, 23, 1));
      g.addColorStop(0.68, hsla(356, 46, 16, 1));
      g.addColorStop(1, hsla(350, 45, 7, 1));
      fillPts(lq(s, u, 0.04, Math.min(U, u + 0.5), V - 0.55), g);
    }
    fillPts(lq(s, 0, V - 0.62, U, V - 0.18), hsla(32, 48, 16, 1));
    strokePts([s.map(0, V - 0.62), s.map(U, V - 0.62)], 'rgba(251, 191, 36, 0.45)', 1.2);
    strokePts([s.map(0, V - 0.2), s.map(U, V - 0.2)], 'rgba(251, 191, 36, 0.3)', 1);
    sconces(s, Math.min(2.2, V * 0.45), 2.8, 28);
  }

  function gothicWindow(s, u, v0, v1, ww) {
    const pts = [[u - ww / 2, v0], [u + ww / 2, v0], [u + ww / 2, v1]];
    for (let i = 1; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 3);
      pts.push([u - ww / 2 + Math.cos(a) * ww, v1 + Math.sin(a) * ww]);
    }
    for (let i = 1; i <= 8; i++) {
      const a = Math.PI * (2 / 3) + (i / 8) * (Math.PI / 3);
      pts.push([u + ww / 2 + Math.cos(a) * ww, v1 + Math.sin(a) * ww]);
    }
    return pts.map(([a, b]) => s.map(a, b));
  }

  function wallCathedral(s, rays) {
    const { U, V } = s;
    wallBase(s, hsla(220, 16, 8, 1), hsla(214, 12, 18, 1));
    ctx.beginPath();
    let row = 0;
    for (let v = 0.55; v < V; v += 0.55, row++) {
      let a = P(...s.map(0, v));
      let b = P(...s.map(U, v));
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      for (let u = (row % 2) * 0.6; u < U; u += 1.2) {
        a = P(...s.map(u, v - 0.55));
        b = P(...s.map(u, v));
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
    ctx.strokeStyle = 'rgba(170, 190, 220, 0.07)';
    ctx.lineWidth = 1;
    ctx.stroke();
    const spacing = U > 12 ? 4.6 : U / 3;
    const ww = Math.min(1.5, spacing * 0.32);
    const v0 = Math.min(2.4, V * 0.18);
    const v1 = Math.max(v0 + 1, Math.min(V - ww - 1.4, v0 + V * 0.42));
    for (let u = spacing; u < U - spacing * 0.5; u += spacing) {
      fillPts(lq(s, u - 0.38, 0, u + 0.38, V - 0.3), hsla(214, 10, 21, 1));
      fillPts(lq(s, u - 0.52, V * 0.66, u + 0.52, V * 0.66 + 0.45), hsla(214, 10, 26, 1));
      fillPts(lq(s, u - 0.5, 0, u + 0.5, 0.6), hsla(214, 10, 24, 1));
    }
    for (let u = spacing * 0.5; u < U; u += spacing) {
      const win = gothicWindow(s, u, v0, v1, ww);
      const pb = P(...s.map(u, v0));
      const pt = P(...s.map(u, v1 + ww * 0.86));
      const g = ctx.createLinearGradient(pb.x, pb.y, pt.x, pt.y);
      g.addColorStop(0, 'hsla(200, 85%, 58%, 0.95)');
      g.addColorStop(0.6, 'hsla(220, 80%, 66%, 0.95)');
      g.addColorStop(1, 'hsla(275, 70%, 72%, 0.95)');
      fillPts(win, g);
      strokePts(win, 'rgba(10, 14, 24, 0.9)', 2, true);
      strokePts([s.map(u, v0), s.map(u, v1 + ww * 0.86)], 'rgba(10, 14, 24, 0.8)', 1.2);
      strokePts([s.map(u - ww / 2, (v0 + v1) / 2), s.map(u + ww / 2, (v0 + v1) / 2)], 'rgba(10, 14, 24, 0.8)', 1.2);
      if (rays) rays.push({ s, u, v0, v1, ww });
    }
    if (s.id === 'rear' || s.id === 'front') {
      const cu = U / 2;
      const cv = V * 0.8;
      const rr = Math.min(U, V) * 0.11;
      const ring = [];
      for (let i = 0; i < 36; i++) ring.push(s.map(cu + Math.cos((i / 36) * Math.PI * 2) * rr, cv + Math.sin((i / 36) * Math.PI * 2) * rr));
      fillPts(ring, 'hsla(260, 70%, 66%, 0.9)');
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        strokePts([s.map(cu, cv), s.map(cu + Math.cos(a) * rr, cv + Math.sin(a) * rr)], 'rgba(10, 14, 24, 0.85)', 1.2);
      }
      strokePts(ring, 'rgba(10, 14, 24, 0.9)', 2, true);
    }
  }

  function godRays(list) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of list) {
      const s = r.s;
      const L = [-s.n[0] * 0.55 + 0.22, -s.n[1] * 0.55, -0.8];
      const quad = [s.map(r.u - r.ww / 2, r.v0), s.map(r.u + r.ww / 2, r.v0), s.map(r.u + r.ww / 2, r.v1), s.map(r.u - r.ww / 2, r.v1)];
      const hit = quad.map((q) => {
        const t = q[2] / -L[2];
        return [q[0] + L[0] * t, q[1] + L[1] * t, 0.01];
      });
      const sp = quad.concat(hit).map((q) => P(q[0], q[1], q[2]));
      if (sp.some((p) => !p.visible)) continue;
      const hull = convexHull(sp);
      const a = P(...s.map(r.u, (r.v0 + r.v1) / 2));
      const hc = hit.reduce((m, q) => [m[0] + q[0] / 4, m[1] + q[1] / 4, 0], [0, 0, 0]);
      const b = P(hc[0], hc[1], 0);
      const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      g.addColorStop(0, 'hsla(205, 90%, 75%, 0.13)');
      g.addColorStop(1, 'hsla(205, 90%, 75%, 0.025)');
      screenPath(hull);
      ctx.fillStyle = g;
      ctx.fill();
      fillPts(hit, 'hsla(205, 90%, 72%, 0.11)');
    }
    ctx.restore();
  }

  function wallStudio(s) {
    const { U, V } = s;
    wallBase(s, hsla(200, 14, 9, 1), hsla(195, 14, 14, 1));
    let k = 0;
    for (let v = 0.35; v < V - 0.5; v += 0.96) {
      for (let u = 0.1; u < U - 1.1; u += 1.26, k++) {
        fillPts(lq(s, u, v, u + 1.2, Math.min(V - 0.3, v + 0.9)), hsla(192, 14, k % 3 === 0 ? 21 : 17, 1));
      }
    }
    if (U > 6) {
      const c = U / 2;
      for (let u = c - 1.3; u < c + 1.3; u += 0.11) fillPts(lq(s, u, 0.8, u + 0.07, V - 0.6), hsla(30, 32, 22 + ((u * 37) % 7), 1));
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    strokePts([s.map(0, 0.12), s.map(U, 0.12)], 'hsla(175, 90%, 60%, 0.22)', 6);
    strokePts([s.map(0, 0.12), s.map(U, 0.12)], 'hsla(175, 95%, 70%, 0.9)', 1.4);
    ctx.restore();
  }

  function wallBooth(s) {
    const { U, V } = s;
    wallBase(s, hsla(266, 22, 8, 1), hsla(266, 22, 12, 1));
    const c = 0.3;
    for (let v = 0; v < V - 0.01; v += c) {
      for (let u = 0; u < U - 0.01; u += c) {
        const u1 = Math.min(U, u + c);
        const v1 = Math.min(V, v + c);
        const flip = (Math.round(u / c) + Math.round(v / c)) % 2 === 0;
        if (flip) {
          fillPts([s.map(u, v), s.map(u1, v), s.map(u1, v1)], hsla(266, 24, 16, 1));
          fillPts([s.map(u, v), s.map(u1, v1), s.map(u, v1)], hsla(266, 24, 9, 1));
        } else {
          fillPts([s.map(u, v), s.map(u1, v), s.map(u, v1)], hsla(266, 24, 14, 1));
          fillPts([s.map(u1, v), s.map(u1, v1), s.map(u, v1)], hsla(266, 24, 8, 1));
        }
      }
    }
  }

  function wallGlass(s) {
    const { U, V } = s;
    wallBase(s, 'hsla(200, 60%, 18%, 0.55)', 'hsla(195, 70%, 26%, 0.6)');
    const mull = U > 8 ? 2.4 : Math.max(0.9, U / 4);
    for (let u = 0; u <= U + 1e-3; u += mull) strokePts([s.map(u, 0), s.map(u, V)], 'rgba(186, 230, 253, 0.55)', 1.6);
    for (let v = 0; v <= V + 1e-3; v += Math.max(1.2, V / 5)) strokePts([s.map(0, v), s.map(U, v)], 'rgba(186, 230, 253, 0.4)', 1.1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let u = mull * 0.3; u < U; u += mull * 1.7) {
      fillPts([s.map(u, V * 0.15), s.map(u + mull * 0.18, V * 0.15), s.map(u + mull * 0.55, V * 0.85), s.map(u + mull * 0.37, V * 0.85)], 'hsla(190, 90%, 85%, 0.10)');
    }
    ctx.restore();
  }

  function wallConcrete(s) {
    const { U, V } = s;
    wallBase(s, hsla(30, 5, 15, 1), hsla(30, 6, 24, 1));
    const rng = mulberry32(s.id.length * 131 + 7);
    const pw = 2.4;
    const ph = Math.min(1.2, V / 2);
    for (let v = 0; v < V - 1e-3; v += ph) {
      for (let u = 0; u < U - 1e-3; u += pw) {
        fillPts(lq(s, u + 0.02, v + 0.02, Math.min(U, u + pw) - 0.02, Math.min(V, v + ph) - 0.02), hsla(30, 5, 17 + rng() * 7, 1));
        for (const [a, b] of [[0.25, 0.3], [0.75, 0.3], [0.25, 0.7], [0.75, 0.7]]) {
          const q = P(...s.map(u + pw * a, v + ph * b));
          if (q.visible) {
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(q.x - 1, q.y - 1, 2, 2);
          }
        }
      }
    }
    if (V < 5) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let u = 3; u < U; u += 6) strokePts([s.map(u - 0.8, V - 0.12), s.map(u + 0.8, V - 0.12)], 'hsla(45, 95%, 70%, 0.85)', 2.4);
      ctx.restore();
    }
  }

  function wallTile(s) {
    const { U, V } = s;
    wallBase(s, hsla(195, 18, 70, 1), hsla(195, 14, 78, 1));
    const t = U < 6 ? 0.15 : 0.3;
    ctx.beginPath();
    for (let u = 0; u <= U + 1e-3; u += t) {
      const a = P(...s.map(u, 0));
      const b = P(...s.map(u, V));
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    for (let v = 0; v <= V + 1e-3; v += t) {
      const a = P(...s.map(0, v));
      const b = P(...s.map(U, v));
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    fillPts(lq(s, 0, V * 0.42, U, V * 0.42 + t), hsla(200, 60, 45, 0.9));
  }

  function wallMetal(s) {
    const { U, V } = s;
    const pb = P(...s.map(0, 0));
    const pt = P(...s.map(U, V));
    const g = ctx.createLinearGradient(pb.x, pb.y, pt.x, pt.y);
    g.addColorStop(0, hsla(210, 14, 22, 1));
    g.addColorStop(0.45, hsla(210, 18, 46, 1));
    g.addColorStop(0.55, hsla(210, 22, 62, 1));
    g.addColorStop(1, hsla(212, 14, 24, 1));
    fillPts(s.quad, g);
    const pw = 1.5;
    const ph = 1.0;
    for (let v = 0; v < V - 1e-3; v += ph) {
      strokePts([s.map(0, v), s.map(U, v)], 'rgba(15, 23, 42, 0.6)', 1.2);
      for (let u = 0; u < U - 1e-3; u += pw) {
        strokePts([s.map(u, v), s.map(u, Math.min(V, v + ph))], 'rgba(15, 23, 42, 0.5)', 1);
        for (const k of [0.12, 0.88]) {
          const q = P(...s.map(u + 0.12, v + ph * k));
          if (q.visible) {
            ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
            ctx.beginPath();
            ctx.arc(q.x, q.y, 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  function wallRock(s) {
    const { U, V } = s;
    wallBase(s, hsla(24, 30, 6, 1), hsla(26, 32, 14, 1));
    const rng = mulberry32(s.id.length * 53 + 19);
    const n = Math.min(240, Math.round(U * V * 1.4));
    for (let i = 0; i < n; i++) {
      const u = rng() * U;
      const v = rng() * V;
      const r = 0.3 + rng() * 0.9;
      const pts = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + rng() * 0.6;
        pts.push(s.map(Math.max(0, Math.min(U, u + Math.cos(a) * r)), Math.max(0, Math.min(V, v + Math.sin(a) * r * 0.7))));
      }
      fillPts(pts, hsla(22 + rng() * 10, 28, 9 + rng() * 12, 0.9));
    }
  }

  function wallEarth(s) {
    const { U, V } = s;
    wallBase(s, hsla(120, 30, 6, 1), hsla(110, 34, 12, 1));
    const rng = mulberry32(s.id.length * 71 + 5);
    for (let u = 0.3; u < U; u += 0.9 + rng() * 1.4) {
      const h = V * (0.35 + rng() * 0.5);
      fillPts([s.map(u - 0.6, 0), s.map(u + 0.6, 0), s.map(u, h)], hsla(130 + rng() * 20, 38, 10 + rng() * 8, 1));
    }
  }

  function wallOpen(s) {
    ctx.save();
    ctx.setLineDash([3, 6]);
    strokePts(s.quad, 'rgba(148, 163, 184, 0.28)', 1, true);
    ctx.restore();
  }

  function drawWallMaterial(s, rays) {
    const m = SURFACE_MATS[STAGE_STATE.surf[SID[s.id]]].id;
    switch (m) {
      case 'drape': wallChamber(s); break;
      case 'stone': wallCathedral(s, s.id === 'left' || s.id === 'right' ? rays : null); break;
      case 'panel': wallStudio(s); break;
      case 'foam': wallBooth(s); break;
      case 'glass': wallGlass(s); break;
      case 'concrete': wallConcrete(s); break;
      case 'tile': wallTile(s); break;
      case 'metal': wallMetal(s); break;
      case 'rock': wallRock(s); break;
      case 'earth': wallEarth(s); break;
      case 'open': wallOpen(s); return false;
      default: wallWoodHall(s);
    }
    return true;
  }

  function drawFloorSurface(s) {
    const fm = SURFACE_MATS[STAGE_STATE.surf[SID.floor]].id;
    const LEGACY = { wood: 0, stone: 2, panel: 3, concrete: 3, foam: 4, drape: 4 };
    const mat = LEGACY[fm] ?? -1;
    const { depth: d, width: w } = STAGE_STATE;
    const hw = w * 0.5;
    const rng = mulberry32(1234 + Math.max(0, mat) + fm.length * 17);
    if (mat === -1) {
      drawFloorExtra(s, fm, rng);
    } else if (mat === 0 || mat === 1) {
      const bw = mat === 0 ? 0.2 : 0.24;
      const lo = mat === 0 ? 1.4 : 0.8;
      const span = mat === 0 ? 1.6 : 0.5;
      const baseH = mat === 0 ? 27 : 33;
      const baseL = mat === 0 ? 18 : 24;
      for (let y = -hw; y < hw - 1e-3; y += bw) {
        let x = -rng() * lo;
        while (x < d) {
          const x1 = Math.min(d, x + lo + rng() * span);
          const x0 = Math.max(0, x);
          if (x1 > x0) fillPts([[x0, y, 0], [x1, y, 0], [x1, Math.min(hw, y + bw), 0], [x0, Math.min(hw, y + bw), 0]], hsla(baseH + rng() * 7, 42, baseL + rng() * 9, 1));
          x = x1 + 0.004;
        }
      }
      ctx.beginPath();
      for (let y = -hw; y < hw; y += bw) {
        const a = P(0, y, 0);
        const b = P(d, y, 0);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (mat === 2) {
      const t = d > 24 ? 1.2 : 0.9;
      for (let x = 0; x < d - 1e-3; x += t) {
        for (let y = -hw; y < hw - 1e-3; y += t) {
          const dark = (Math.round(x / t) + Math.round((y + hw) / t)) % 2 === 0;
          fillPts([[x, y, 0], [Math.min(d, x + t), y, 0], [Math.min(d, x + t), Math.min(hw, y + t), 0], [x, Math.min(hw, y + t), 0]], hsla(216, 10, (dark ? 13 : 19) + rng() * 3, 1));
        }
      }
    } else if (mat === 3) {
      const t = 2.2;
      for (let x = 0; x < d - 1e-3; x += t) {
        for (let y = -hw; y < hw - 1e-3; y += t) {
          fillPts([[x, y, 0], [Math.min(d, x + t), y, 0], [Math.min(d, x + t), Math.min(hw, y + t), 0], [x, Math.min(hw, y + t), 0]], fm === 'concrete' ? hsla(30, 5, 20 + rng() * 6, 1) : hsla(195, 7, 15 + rng() * 4, 1));
        }
      }
      ctx.beginPath();
      for (let x = t; x < d; x += t) {
        const a = P(x, -hw, 0);
        const b = P(x, hw, 0);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      for (let y = -hw + t; y < hw; y += t) {
        const a = P(0, y, 0);
        const b = P(d, y, 0);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      const fh = fm === 'drape' ? 350 : 266;
      fillPts(s.quad, hsla(fh, 30, 12, 1));
      for (let i = 0; i < 900; i++) {
        const p = P(rng() * d, (rng() - 0.5) * w, 0);
        ctx.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.25)' : 'rgba(200,170,255,0.06)';
        ctx.fillRect(p.x, p.y, 1.2, 1.2);
      }
    }
    // soft ambient occlusion along the wall bases
    const c = roomCenter();
    const pc = P(c.x, 0, 0);
    const pe = P(0, hw, 0);
    if (pathPts(s.quad)) {
      const r = Math.hypot(pe.x - pc.x, pe.y - pc.y) * 1.05;
      const g = ctx.createRadialGradient(pc.x, pc.y, r * 0.3, pc.x, pc.y, r);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.42)');
      ctx.fillStyle = g;
      ctx.fill();
    }
  }

  function drawFloorExtra(s, fm, rng) {
    const { depth: d, width: w } = STAGE_STATE;
    const hw = w * 0.5;
    const quad = (x0, y0, x1, y1, col) => fillPts([[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]], col);
    if (fm === 'tile' || fm === 'glass') {
      const t = fm === 'tile' ? (w < 6 ? 0.3 : 0.6) : 1.5;
      for (let x = 0; x < d - 1e-3; x += t) {
        for (let y = -hw; y < hw - 1e-3; y += t) {
          const k = (Math.round(x / t) + Math.round((y + hw) / t)) % 2;
          const col = fm === 'tile' ? hsla(200, 10, (k ? 72 : 80) + rng() * 4, 1) : hsla(195, 55, (k ? 16 : 21) + rng() * 3, 1);
          quad(x, y, Math.min(d, x + t), Math.min(hw, y + t), col);
        }
      }
      if (fm === 'glass') strokePts(s.quad, 'rgba(165, 243, 252, 0.4)', 1.2, true);
    } else if (fm === 'metal') {
      fillPts(s.quad, hsla(212, 12, 30, 1));
      for (let x = 0.3; x < d; x += 0.6) {
        for (let y = -hw + 0.3; y < hw; y += 0.6) {
          const o = (Math.round(x / 0.6) % 2) * 0.3;
          strokePts([[x - 0.12, y + o - 0.05, 0], [x + 0.12, y + o + 0.05, 0]], 'rgba(203, 213, 225, 0.4)', 1.4);
        }
      }
    } else if (fm === 'rock') {
      fillPts(s.quad, hsla(24, 28, 9, 1));
      for (let i = 0; i < Math.min(500, d * w); i++) {
        const x = rng() * d;
        const y = (rng() - 0.5) * w;
        const r = 0.25 + rng() * 0.8;
        quad(Math.max(0, x - r), Math.max(-hw, y - r * 0.7), Math.min(d, x + r), Math.min(hw, y + r * 0.7), hsla(24 + rng() * 12, 26, 8 + rng() * 12, 0.9));
      }
    } else if (fm === 'earth') {
      fillPts(s.quad, hsla(110, 40, 11, 1));
      for (let i = 0; i < 1400; i++) {
        const p = P(rng() * d, (rng() - 0.5) * w, 0);
        ctx.fillStyle = hsla(95 + rng() * 40, 55, 18 + rng() * 22, 0.7);
        ctx.fillRect(p.x, p.y, 1.4, 2.2);
      }
    } else {
      fillPts(s.quad, 'rgba(15, 23, 42, 0.6)');
    }
  }

  function drawShell() {
    const mat = ROOM_MATERIALS[STAGE_STATE.material] || ROOM_MATERIALS[0];
    const walls = F.surfs.filter((s) => s.far && s.id !== 'floor').sort((a, b) => b.camDist - a.camDist);
    const rays = [];
    for (const s of walls) {
      if (s.id === 'ceil') {
        if (SURFACE_MATS[STAGE_STATE.surf[SID.ceil]].id !== 'open') fillPts(s.quad, 'rgba(8, 11, 20, 0.55)');
        continue;
      }
      if (!drawWallMaterial(s, rays)) continue;
      // light falloff toward the top of the wall
      const pb = P(...s.map(s.U * 0.5, 0));
      const pt = P(...s.map(s.U * 0.5, s.V));
      const g = ctx.createLinearGradient(pb.x, pb.y, pt.x, pt.y);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.38)');
      fillPts(s.quad, g);
    }
    const floor = F.surfs[0];
    drawFloorSurface(floor);
    if (rays.length) godRays(rays);
    // lit rims along the tops of the far walls and their floor joints
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of walls) {
      if (s.id === 'ceil' || SURFACE_MATS[STAGE_STATE.surf[SID[s.id]]].id === 'open') continue;
      strokePts([s.quad[3], s.quad[2]], mat.accentHex + '70', 1.4);
      strokePts([s.quad[0], s.quad[1]], mat.accentHex + '30', 1);
    }
    ctx.restore();
  }

  // ---------- dynamic passes ----------
  function keyRig() {
    const S = STAGE_STATE;
    const h = S.height;
    return {
      A: [Math.max(0.3, Math.min(S.depth - 0.3, S.sx - Math.min(2.2, h * 0.28))), S.sy, h - 0.3],
      T: [S.sx, S.sy, 0],
      R: Math.min(2.4, 1.1 + h * 0.12),
      M: [Math.max(0.3, Math.min(S.depth - 0.3, S.mx + 1.2)), S.my, h - 0.3],
    };
  }

  function drawCone(A, T, R, hsl, inten) {
    const ring = circlePts(T[0], T[1], 0.01, R, 'z', 28).map((q) => P(q[0], q[1], q[2]));
    const pa = P(A[0], A[1], A[2]);
    const pt = P(T[0], T[1], 0.01);
    if (!pa.visible || ring.some((p) => !p.visible)) return;
    const hull = convexHull(ring.concat([pa]));
    const g = ctx.createLinearGradient(pa.x, pa.y, pt.x, pt.y);
    g.addColorStop(0, hsla(hsl[0], hsl[1], hsl[2], 0.2 * inten));
    g.addColorStop(1, hsla(hsl[0], hsl[1], hsl[2], 0.035 * inten));
    screenPath(hull);
    ctx.fillStyle = g;
    ctx.fill();
    // pool
    screenPath(ring);
    const r = Math.max(4, R * 1.15 * pt.scale);
    const gp = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r);
    gp.addColorStop(0, hsla(hsl[0], hsl[1], hsl[2] + 6, 0.34 * inten));
    gp.addColorStop(0.6, hsla(hsl[0], hsl[1], hsl[2], 0.12 * inten));
    gp.addColorStop(1, hsla(hsl[0], hsl[1], hsl[2], 0));
    ctx.fillStyle = gp;
    ctx.fill();
    // fixture
    ctx.fillStyle = '#0b0f18';
    ctx.beginPath();
    ctx.arc(pa.x, pa.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hsla(hsl[0], 100, 92, 0.95);
    ctx.beginPath();
    ctx.arc(pa.x, pa.y + 1.5, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawLights() {
    const S = STAGE_STATE;
    const sp = SPACE[S.material] || SPACE[0];
    const rig = keyRig();
    const hw = S.width * 0.5;
    const z = S.height - 0.3;
    // truss
    ctx.beginPath();
    for (const x of [rig.A[0], rig.M[0]]) {
      const a = P(x, -hw + 0.2, z);
      const b = P(x, hw - 0.2, z);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      const a2 = P(x, -hw + 0.2, z + 0.22);
      const b2 = P(x, hw - 0.2, z + 0.22);
      ctx.moveTo(a2.x, a2.y);
      ctx.lineTo(b2.x, b2.y);
      for (let y = -hw + 0.2, k = 0; y < hw - 0.6; y += 0.5, k++) {
        const p = P(x, y, k % 2 ? z : z + 0.22);
        const q = P(x, y + 0.5, k % 2 ? z + 0.22 : z);
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
      }
    }
    ctx.strokeStyle = 'rgba(160, 172, 196, 0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const inten = Math.min(1.6, 0.62 + S.energy * 2.2 + S.peakFlash * 0.35);
    drawCone(rig.A, rig.T, rig.R, sp.key, inten);
    drawCone(rig.M, [S.mx, S.my, 0], 0.9, [212, 80, 72], 0.55);
    // floor sheen toward the key light
    if (sp.refl > 0.05) {
      const pa = P(rig.A[0], rig.A[1], 0);
      if (pa.visible) {
        const r = 3.2 * pa.scale;
        const g = ctx.createRadialGradient(pa.x, pa.y, 0, pa.x, pa.y, r);
        g.addColorStop(0, hsla(sp.key[0], 60, 70, 0.09 * sp.refl * 4));
        g.addColorStop(1, hsla(sp.key[0], 60, 70, 0));
        ctx.save();
        pathPts(F.surfs[0].quad);
        ctx.clip();
        ctx.fillStyle = g;
        ctx.fillRect(pa.x - r, pa.y - r, r * 2, r * 2);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function advanceWaves(dt) {
    for (let i = wavefronts.length - 1; i >= 0; i--) {
      const wf = wavefronts[i];
      wf.prevR = wf.r;
      wf.r += dt * 11.5;
      wf.age += dt;
      if (wf.r >= wf.maxR) wavefronts.splice(i, 1);
    }
  }

  function planeDist(wf, s) {
    if (s.plane === 'z') return Math.abs(wf.z - s.c);
    if (s.plane === 'x') return Math.abs(wf.x - s.c);
    return Math.abs(wf.y - s.c);
  }

  function drawSurfaceWaves() {
    const mat = ROOM_MATERIALS[STAGE_STATE.material] || ROOM_MATERIALS[0];
    if (!wavefronts.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of F.surfs) {
      if (!s.far || s.id === 'ceil') continue;
      const rf = reflOf(SID[s.id]);
      const sm = SURFACE_MATS[STAGE_STATE.surf[SID[s.id]]];
      ctx.save();
      screenPath(s.pq);
      ctx.clip();
      for (const wf of wavefronts) {
        const dp = planeDist(wf, s);
        if (wf.r <= dp) continue;
        if (wf.prevR !== undefined && wf.prevR <= dp) surfHits[SID[s.id]] = Math.max(surfHits[SID[s.id]], wf.strength);
        const rr = Math.sqrt(wf.r * wf.r - dp * dp);
        const life = 1 - wf.r / wf.maxR;
        const fresh = Math.max(0, 1 - (wf.r - dp) / 2.2);
        const a = Math.min(1, life * life * wf.strength * (0.4 + fresh * 0.8)) * (0.12 + 0.95 * rf * rf);
        if (fresh > 0) {
          // the boundary itself lights up in its own colour, as bright as it reflects
          glowAt(s.plane === 'x' ? s.c : wf.x, s.plane === 'y' ? s.c : wf.y, s.plane === 'z' ? s.c : wf.z,
            1.2 + rr * 1.6, hsla(sm.hue, 85, 62, 0.42 * fresh * life * rf * rf * wf.strength), hsla(sm.hue, 85, 50, 0));
        }
        let cx = wf.x;
        let cy = wf.y;
        let cz = wf.z;
        if (s.plane === 'z') cz = s.c;
        else if (s.plane === 'x') cx = s.c;
        else cy = s.c;
        const hue = s.id === 'floor' ? F.hue : F.hue + 30;
        const ring = circlePts(cx, cy, cz, rr, s.plane, 48);
        strokePts(ring, hsla(hue, 90, 62, 0.16 * a), 6, true);
        strokePts(ring, hsla(hue, 95, 74, 0.75 * a), 1.3, true);
        if (fresh > 0) glowAt(cx, cy, cz, 0.5 + rr * 1.1, hsla(hue, 95, 70, 0.3 * fresh * a), hsla(hue, 95, 60, 0));
      }
      ctx.restore();
    }
    ctx.restore();
    void mat;
  }

  function imageCenters(wf) {
    const { width: w, depth: d, height: h } = STAGE_STATE;
    const hw = w * 0.5;
    return [
      { id: 'floor', x: wf.x, y: wf.y, z: -wf.z, dp: wf.z },
      { id: 'ceil', x: wf.x, y: wf.y, z: 2 * h - wf.z, dp: h - wf.z },
      { id: 'rear', x: -wf.x, y: wf.y, z: wf.z, dp: wf.x },
      { id: 'front', x: 2 * d - wf.x, y: wf.y, z: wf.z, dp: d - wf.x },
      { id: 'left', x: wf.x, y: 2 * hw - wf.y, z: wf.z, dp: hw - wf.y },
      { id: 'right', x: wf.x, y: -2 * hw - wf.y, z: wf.z, dp: hw + wf.y },
    ];
  }

  function drawShells() {
    if (!wavefronts.length) return;
    ctx.save();
    screenPath(F.hull);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    // Wear/Age: wavefronts fade to sepia and fray (broken, fluttering rings) as the instrument ages.
    const wr = STAGE_STATE.wear || 0;
    const wh = F.hue + (36 - F.hue) * Math.min(1, wr * 1.1);
    const ws = 1 - 0.62 * wr;
    const tNow = STAGE_STATE.time || 0;
    for (const wf of wavefronts) {
      const life = 1 - wf.r / wf.maxR;
      const a = life * life * wf.strength;
      const pc = P(wf.x, wf.y, wf.z);
      if (!pc.visible) continue;
      const R = Math.max(0, wf.r * pc.scale + (wr > 0.05 ? Math.sin(tNow * 7.3 + wf.r * 3) * wr * 3.5 : 0));
      const g = ctx.createRadialGradient(pc.x, pc.y, Math.max(0, R * 0.62), pc.x, pc.y, R + 1);
      g.addColorStop(0, hsla(wh, 90 * ws, 60, 0));
      g.addColorStop(0.88, hsla(wh, 90 * ws, 62, 0.07 * a));
      g.addColorStop(1, hsla(wh, 95 * ws, 72, 0.26 * a));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pc.x, pc.y, R + 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hsla(wh, 95 * ws, 78, 0.55 * a);
      ctx.lineWidth = 1.2 + wr * 0.8;
      if (wr > 0.12) {
        ctx.setLineDash([3 + 26 * (1 - wr), 1.5 + 9 * wr]);
        ctx.lineDashOffset = wf.r * 37;
      }
      ctx.beginPath();
      ctx.arc(pc.x, pc.y, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // first-order reflected wavefronts: spheres around the image sources
      for (const im of imageCenters(wf)) {
        if (wf.r <= im.dp) continue;
        const pi = P(im.x, im.y, im.z);
        if (!pi.visible) continue;
        const Ri = wf.r * pi.scale;
        const ai = a * Math.pow(reflOf(SID[im.id]), 2) * 0.75 * Math.min(1, (wf.r - im.dp) / 1.5);
        ctx.strokeStyle = IMAGE_COLORS[im.id];
        ctx.globalAlpha = 0.12 * ai;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(pi.x, pi.y, Ri, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 0.6 * ai;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  function polyLength(pts) {
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    return L;
  }
  function pointAt(pts, s) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      if (s <= l || i === pts.length - 1) {
        const t = l > 0 ? Math.min(1, Math.max(0, s / l)) : 0;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
      }
      s -= l;
    }
    return pts[pts.length - 1];
  }

  function drawRaysSpace(paths, dt) {
    const S = STAGE_STATE;
    const E = S.energy;
    const glow = Math.min(1.0, 0.28 + E * 3.0 + S.peakFlash * 0.5);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const p of paths) {
      const weight = p.bounces === 0 ? S.direct : p.bounces === 1 ? S.early : S.early * 0.55;
      const a = Math.min(0.9, glow * weight * p.gain * (p.bounces === 0 ? 0.9 : 0.5));
      if (a < 0.02) continue;
      const proj = p.pts.map((q) => P(q.x, q.y, q.z));
      if (proj.some((q) => !q.visible)) continue;
      ctx.strokeStyle = p.color;
      ctx.beginPath();
      proj.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.globalAlpha = a * 0.16;
      ctx.lineWidth = p.bounces === 0 ? 7 : 4;
      ctx.stroke();
      ctx.globalAlpha = a * 0.85;
      ctx.lineWidth = p.bounces === 0 ? 1.5 : 0.85;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (proj.length === 3) {
        const bp = proj[1];
        const r = 5 + E * 16;
        const g = ctx.createRadialGradient(bp.x, bp.y, 0, bp.x, bp.y, r);
        g.addColorStop(0, p.color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = Math.min(1, a * 1.2);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bp.x, bp.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      // each wavefront rides every ray: the comet sits at arc length = wavefront radius
      const L = polyLength(p.pts);
      for (const wf of wavefronts) {
        if (wf.prevR !== undefined && wf.prevR < L && wf.r >= L && micFlashes.length < 40) {
          micFlashes.push({ color: p.color, t: 1, gain: p.gain * (p.bounces === 0 ? 1 : 0.7) });
        }
        if (wf.r <= 0 || wf.r >= L) continue;
        const head = pointAt(p.pts, wf.r);
        const tail = pointAt(p.pts, Math.max(0, wf.r - 0.9));
        const ph = P(head.x, head.y, head.z);
        const pt = P(tail.x, tail.y, tail.z);
        const life = 1 - wf.r / wf.maxR;
        const ca = Math.min(1, wf.strength * life * p.gain * (p.bounces === 0 ? 1.1 : 0.8) * (0.4 + weight * 0.6));
        const tg = ctx.createLinearGradient(pt.x, pt.y, ph.x, ph.y);
        tg.addColorStop(0, 'rgba(0,0,0,0)');
        tg.addColorStop(1, p.color);
        ctx.globalAlpha = ca;
        ctx.strokeStyle = tg;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(ph.x, ph.y);
        ctx.stroke();
        const r = 4 + 5 * ca;
        const g = ctx.createRadialGradient(ph.x, ph.y, 0, ph.x, ph.y, r);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(0.35, p.color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(ph.x, ph.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    // ambient energy flow along the paths (fewer, finer than v1)
    for (let i = 0; i < particles.length; i += 2) {
      const pt = particles[i];
      const path = paths[pt.pathIdx % paths.length];
      pt.t += dt * pt.speed * (0.55 + E * 2.6);
      if (pt.t >= 1.0) pt.t -= 1.0;
      const q = pointAt(path.pts, pt.t * polyLength(path.pts));
      const pp = P(q.x, q.y, q.z);
      if (!pp.visible) continue;
      const pa = Math.min(0.8, (0.1 + E * 3.0) * path.gain * (1.0 - pt.t * 0.4));
      if (pa < 0.03) continue;
      ctx.globalAlpha = pa;
      ctx.fillStyle = path.color;
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, pt.size * (0.5 + E * 1.1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // sympathetic room-pressure return filaments
    if (S.feedback > 0.03 && (E > 0.015 || S.pressure > 0.002)) {
      const fbAlpha = Math.min(0.6, S.feedback * (0.3 + E * 2.5));
      ctx.strokeStyle = `rgba(192, 132, 252, ${fbAlpha})`;
      ctx.lineWidth = 1.2;
      const pSrc = P(S.sx, S.sy, S.sz);
      for (let k = 1; k <= 4; k++) {
        const b = paths[k].pts[1];
        const bp = P(b.x, b.y, b.z);
        ctx.beginPath();
        ctx.moveTo(bp.x, bp.y);
        ctx.quadraticCurveTo((bp.x + pSrc.x) * 0.5 + Math.sin(S.time * 3 + k) * 28, (bp.y + pSrc.y) * 0.5 - 24, pSrc.x, pSrc.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function reflectionCanvas(id, rect, rot) {
    if (reflCache.has(id)) return reflCache.get(id);
    const [ax, ay, aw, ah] = rect;
    const c = Math.abs(Math.cos(rot));
    const s = Math.abs(Math.sin(rot));
    const RW = Math.ceil(aw * c + ah * s);
    const RH = Math.ceil(aw * s + ah * c);
    const cv = document.createElement('canvas');
    cv.width = RW;
    cv.height = RH;
    const g = cv.getContext('2d');
    g.translate(RW / 2, RH / 2);
    g.scale(1, -1);
    g.rotate(rot);
    g.drawImage(ATLAS_IMG, ax, ay, aw, ah, -aw / 2, -ah / 2, aw, ah);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    const m = g.createLinearGradient(0, 0, 0, RH);
    m.addColorStop(0, 'rgba(0,0,0,0.6)');
    m.addColorStop(0.35, 'rgba(0,0,0,0.18)');
    m.addColorStop(0.8, 'rgba(0,0,0,0)');
    g.fillStyle = m;
    g.fillRect(0, 0, RW, RH);
    const out = { cv, RW, RH };
    reflCache.set(id, out);
    return out;
  }

  function floorShadow(x, y, r, a) {
    if (!pathPts(circlePts(x, y, 0.005, r, 'z', 32))) return;
    const p = P(x, y, 0);
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, Math.max(2, r * p.scale));
    g.addColorStop(0, `rgba(0,0,0,${a})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fill();
  }

  function drawRiser(x, y, bx, by, z1, hue) {
    const faces = [
      { n: [-1, 0], c: [x - bx, y], pts: [[x - bx, y + by, 0], [x - bx, y - by, 0], [x - bx, y - by, z1], [x - bx, y + by, z1]] },
      { n: [1, 0], c: [x + bx, y], pts: [[x + bx, y - by, 0], [x + bx, y + by, 0], [x + bx, y + by, z1], [x + bx, y - by, z1]] },
      { n: [0, 1], c: [x, y + by], pts: [[x - bx, y + by, 0], [x + bx, y + by, 0], [x + bx, y + by, z1], [x - bx, y + by, z1]] },
      { n: [0, -1], c: [x, y - by], pts: [[x + bx, y - by, 0], [x - bx, y - by, 0], [x - bx, y - by, z1], [x + bx, y - by, z1]] },
    ];
    for (const f of faces) {
      if ((F.cam.x - f.c[0]) * f.n[0] + (F.cam.y - f.c[1]) * f.n[1] <= 0) continue;
      fillPts(f.pts, f.n[0] ? '#0d121d' : '#111827');
    }
    const top = [[x - bx, y - by, z1], [x + bx, y - by, z1], [x + bx, y + by, z1], [x - bx, y + by, z1]];
    fillPts(top, '#1a2133');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    strokePts(top, hsla(hue, 85, 62, 0.45), 1.1, true);
    ctx.restore();
  }

  function drawInstrumentSpace(E) {
    const S = STAGE_STATE;
    const inst = S.instrument;
    const model = keyboardModel(inst);
    if (model) {
      drawKeyboardModel(E, model);
      return;
    }
    const spec = ART_SPEC[inst.id];
    const rect = ATLAS_RECTS[inst.id];
    if (!spec || !rect || !atlasReady) {
      drawInstrumentSculpture(CW, CH, E);
      return;
    }
    const [len, rotDeg, pose, ac = 0.5, kind] = spec;
    const rot = (rotDeg * Math.PI) / 180;
    const [ax, ay, aw, ah] = rect;
    const PRESENCE = presence();
    const m = (len * PRESENCE) / Math.max(aw, ah);
    const c = Math.abs(Math.cos(rot));
    const s = Math.abs(Math.sin(rot));
    const Wm = (aw * c + ah * s) * m;
    const Hm = (aw * s + ah * c) * m;
    let z0 = pose === 'floor' ? S.sz - (ac * Hm) / PRESENCE : S.sz - Hm * 0.5;
    if (z0 < 0.06) z0 = 0;
    const upright = Math.abs(rotDeg) >= 55;
    const profile = kind === 'p' || (pose === 'held' && !upright);
    const fx = Math.cos(S.yaw);
    const fy = Math.sin(S.yaw);
    const rf = F.right[0] * fx + F.right[1] * fy;
    const tf = F.th[0] * fx + F.th[1] * fy;
    let squash;
    let flip = 1;
    let shade = 1;
    if (profile) {
      squash = 0.42 + 0.58 * Math.abs(rf);
      flip = rf < 0 ? -1 : 1;
    } else {
      squash = 0.5 + 0.5 * Math.abs(tf);
      shade = tf < -0.2 ? 0.8 : 1;
    }
    const sp = SPACE[S.material] || SPACE[0];
    const pc = P(S.sx, S.sy, z0 + Hm * 0.5);
    const pB = P(S.sx, S.sy, z0);
    const pS = P(S.sx, S.sy, S.sz);
    if (!pc.visible) return;
    const k = pc.scale * m;
    const Hs = Hm * pc.scale;
    const jitter = Math.sin(S.time * 63) * E * 1.4;
    projectedHandles.src = { x: pB.x, y: (pB.y + pS.y) * 0.5 - Hs * 0.25, r: Math.max(26, Math.min(90, Hs * 0.5)) };

    // floor reflection
    if (sp.refl > 0.05) {
      const rc = reflectionCanvas(inst.id, rect, rot);
      const pR = P(S.sx, S.sy, -z0);
      ctx.save();
      pathPts(F.surfs[0].quad);
      ctx.clip();
      ctx.globalAlpha = Math.min(1, sp.refl * 2.6);
      ctx.translate(pR.x, pR.y + Hs * 0.5);
      ctx.scale(squash * flip, 1);
      ctx.drawImage(rc.cv, (-rc.RW * k) / 2, (-rc.RH * k) / 2, rc.RW * k, rc.RH * k);
      ctx.restore();
    }
    floorShadow(S.sx, S.sy, Math.max(0.45, Wm * 0.42), 0.6);

    // yaw ring
    const ringR = Math.max(0.85, Math.min(2.2, Wm * 0.55));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.setLineDash([3, 5]);
    strokePts(circlePts(S.sx, S.sy, 0.02, ringR, 'z', 64), 'rgba(94, 234, 212, 0.4)', 1.1, true);
    ctx.setLineDash([]);
    const arc = [];
    for (let i = -8; i <= 8; i++) {
      const a = S.yaw + (i / 8) * 0.55;
      arc.push([S.sx + Math.cos(a) * ringR, S.sy + Math.sin(a) * ringR, 0.02]);
    }
    strokePts(arc, 'rgba(94, 234, 212, 0.25)', 6);
    strokePts(arc, 'rgba(153, 246, 228, 0.95)', 1.8);
    ctx.restore();
    const pYaw = P(S.sx + fx * ringR * 1.16, S.sy + fy * ringR * 1.16, 0.04);
    projectedHandles.yaw = { x: pYaw.x, y: pYaw.y, r: 16 };

    if (pose === 'floor' && z0 > 0) drawRiser(S.sx, S.sy, Math.max(0.45, Wm * 0.3), Math.max(0.45, Wm * 0.3), z0, F.hue);
    if (pose === 'held' && z0 > 0.15) {
      const hub = P(S.sx, S.sy, 0.28);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = S.yaw + Math.PI / 2 + (i * Math.PI * 2) / 3;
        const f = P(S.sx + Math.cos(a) * 0.34, S.sy + Math.sin(a) * 0.34, 0);
        ctx.moveTo(hub.x, hub.y);
        ctx.lineTo(f.x, f.y);
      }
      ctx.stroke();
      const top = P(S.sx, S.sy, z0 + Hm * 0.3);
      const g = ctx.createLinearGradient(hub.x - 2, 0, hub.x + 2, 0);
      g.addColorStop(0, '#475569');
      g.addColorStop(0.5, '#e2e8f0');
      g.addColorStop(1, '#334155');
      ctx.strokeStyle = g;
      ctx.lineWidth = Math.max(1.6, 0.028 * pc.scale);
      ctx.beginPath();
      ctx.moveTo(P(S.sx, S.sy, 0).x, P(S.sx, S.sy, 0).y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();
    }

    // aura (spectral colour) behind the body
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const ar = (0.7 + E * 1.8 + S.peakFlash * 0.4) * pS.scale;
    const ag = ctx.createRadialGradient(pS.x, pS.y, 0, pS.x, pS.y, Math.max(8, ar));
    ag.addColorStop(0, hsla(F.hue, 95, 65, Math.min(0.5, 0.08 + E * 0.9 + S.peakFlash * 0.12)));
    ag.addColorStop(1, hsla(F.hue, 95, 55, 0));
    ctx.fillStyle = ag;
    ctx.beginPath();
    ctx.arc(pS.x, pS.y, Math.max(8, ar), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // the instrument plate as a lit billboard
    const draw = () => {
      ctx.translate(pB.x + jitter, pB.y - Hs * 0.5);
      ctx.scale(squash * flip, 1);
      ctx.rotate(rot);
      ctx.drawImage(ATLAS_IMG, ax, ay, aw, ah, (-aw * k) / 2, (-ah * k) / 2, aw * k, ah * k);
    };
    ctx.save();
    if (shade < 1) ctx.filter = `brightness(${shade})`;
    draw();
    ctx.restore();
    const hot = Math.min(0.42, E * 1.3 + S.peakFlash * 0.1);
    if (hot > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = hot;
      draw();
      ctx.restore();
    }
    const pTop = P(S.sx, S.sy, z0 + Hm);
    if (!ghostPass) instLabel(forgeLabel(inst), pTop.x, Math.min(pTop.y, pB.y - Hs) - 16, F.hue);
  }

  function drawMicSpace(dt) {
    const S = STAGE_STATE;
    const { mx, my, mz, micKind } = S;
    const info = MIC_ARRAYS[micKind] || MIC_ARRAYS[0];
    const pMic = P(mx, my, mz);
    if (!pMic.visible) return;
    projectedHandles.mic = { x: pMic.x, y: pMic.y, r: 24 };
    let caps = [{ dy: 0.17, dx: 0, ang: 0.87 }, { dy: -0.17, dx: 0, ang: -0.87 }];
    if (micKind === 1 || micKind === 2) caps = [{ dy: 0.03, dx: 0, ang: 0.78 }, { dy: -0.03, dx: 0, ang: -0.78 }];
    else if (micKind === 3) caps = [{ dy: 0.5, dx: 0, ang: 0 }, { dy: -0.5, dx: 0, ang: 0 }];
    else if (micKind === 4) caps = [{ dy: 1.0, dx: 0, ang: 0 }, { dy: -1.0, dx: 0, ang: 0 }, { dy: 0, dx: -1.2, ang: 0 }];
    else if (micKind === 5) caps = [{ dy: 0.09, dx: 0, ang: 1.2 }, { dy: -0.09, dx: 0, ang: -1.2 }];
    const sp = SPACE[S.material] || SPACE[0];
    // reflection of the stand
    if (sp.refl > 0.05) {
      ctx.save();
      pathPts(F.surfs[0].quad);
      ctx.clip();
      strokePts([[mx, my, 0], [mx, my, -mz]], `rgba(148,163,184,${(sp.refl * 0.9).toFixed(3)})`, 1.4);
      ctx.restore();
    }
    floorShadow(mx, my, 0.5, 0.5);
    // tripod + pole
    const hub = P(mx, my, 0.32);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 6 + (i * Math.PI * 2) / 3;
      const f = P(mx + Math.cos(a) * 0.4, my + Math.sin(a) * 0.4, 0);
      ctx.moveTo(hub.x, hub.y);
      ctx.lineTo(f.x, f.y);
    }
    ctx.stroke();
    const base = P(mx, my, 0);
    const g = ctx.createLinearGradient(base.x - 2, 0, base.x + 2, 0);
    g.addColorStop(0, '#475569');
    g.addColorStop(0.5, '#e2e8f0');
    g.addColorStop(1, '#334155');
    ctx.strokeStyle = g;
    ctx.lineWidth = Math.max(1.6, 0.026 * pMic.scale);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(pMic.x, pMic.y);
    ctx.stroke();
    // bar
    const ys = caps.map((c0) => c0.dy);
    const xs = caps.map((c0) => c0.dx);
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.8)';
    ctx.lineWidth = Math.max(1.2, 0.02 * pMic.scale);
    strokePts([[mx, my + Math.min(...ys), mz], [mx, my + Math.max(...ys), mz]], 'rgba(203, 213, 225, 0.8)', Math.max(1.2, 0.02 * pMic.scale));
    if (Math.min(...xs) < 0) strokePts([[mx, my, mz], [mx + Math.min(...xs), my, mz]], 'rgba(203, 213, 225, 0.8)', Math.max(1.2, 0.02 * pMic.scale));

    // arrivals
    let flash = 0;
    let flashCol = '#93c5fd';
    for (let i = micFlashes.length - 1; i >= 0; i--) {
      const f = micFlashes[i];
      f.t -= dt * 2.4;
      if (f.t <= 0) {
        micFlashes.splice(i, 1);
        continue;
      }
      if (f.t * f.gain > flash) {
        flash = f.t * f.gain;
        flashCol = f.color;
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const cap of caps) {
      const cx = mx + cap.dx;
      const cy = my + cap.dy;
      const fx = -Math.cos(cap.ang);
      const fy = Math.sin(cap.ang);
      const alpha = info.alpha;
      const lobe = [];
      const vlobe = [];
      for (let i = 0; i < 36; i++) {
        const th = (i / 36) * Math.PI * 2;
        const r = Math.abs(1 - alpha + alpha * Math.cos(th)) * 1.1;
        const wx = fx * Math.cos(th) - fy * Math.sin(th);
        const wy = fx * Math.sin(th) + fy * Math.cos(th);
        lobe.push([cx + wx * r, cy + wy * r, mz]);
        vlobe.push([cx + fx * Math.cos(th) * r, cy + fy * Math.cos(th) * r, mz + Math.sin(th) * r]);
      }
      fillPts(lobe, 'rgba(96, 165, 250, 0.07)');
      strokePts(lobe, 'rgba(147, 197, 253, 0.5)', 1, true);
      strokePts(vlobe, 'rgba(147, 197, 253, 0.18)', 1, true);
    }
    ctx.restore();
    for (const cap of caps) {
      const cx = mx + cap.dx;
      const cy = my + cap.dy;
      const fx = -Math.cos(cap.ang);
      const fy = Math.sin(cap.ang);
      const back = P(cx - fx * 0.1, cy - fy * 0.1, mz);
      const front = P(cx + fx * 0.07, cy + fy * 0.07, mz);
      const lw = Math.max(3.5, 0.06 * pMic.scale);
      const bg = ctx.createLinearGradient(back.x, back.y - lw, back.x, back.y + lw);
      bg.addColorStop(0, '#e2e8f0');
      bg.addColorStop(0.5, '#64748b');
      bg.addColorStop(1, '#1e293b');
      ctx.strokeStyle = bg;
      ctx.lineCap = 'round';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(back.x, back.y);
      ctx.lineTo(front.x, front.y);
      ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.arc(front.x, front.y, lw * 0.42, 0, Math.PI * 2);
      ctx.fill();
      if (flash > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const r = 10 + 22 * flash;
        const fg = ctx.createRadialGradient(front.x, front.y, 0, front.x, front.y, r);
        fg.addColorStop(0, 'rgba(255,255,255,' + Math.min(0.9, flash).toFixed(3) + ')');
        fg.addColorStop(0.3, flashCol);
        fg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = Math.min(1, flash);
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(front.x, front.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    chip(`MIC · ${info.name.toUpperCase()}`, pMic.x, pMic.y - 30, 215);
  }

  function drawMotes(dt) {
    const S = STAGE_STATE;
    const { width: w, depth: d, height: h } = S;
    const sp = SPACE[S.material] || SPACE[0];
    if (!motes.length) {
      const rng = mulberry32(99);
      for (let i = 0; i < 260; i++) motes.push({ u: rng(), v: rng(), w: rng() * 0.92, ph: rng() * 6.28, sp: 0.2 + rng() * 0.6, s: 0.5 + rng() * 1.3, kick: 0 });
    }
    const rig = keyRig();
    const A = rig.A;
    const ax = rig.T[0] - A[0];
    const ay = rig.T[1] - A[1];
    const az = rig.T[2] - A[2];
    const al2 = ax * ax + ay * ay + az * az;
    const t = S.time;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const m of motes) {
      let x = m.u * d + Math.sin(t * 0.13 * m.sp + m.ph) * 0.35;
      let y = (m.v - 0.5) * w + Math.cos(t * 0.11 * m.sp + m.ph * 1.3) * 0.35;
      let z = m.w * h + Math.sin(t * 0.07 * m.sp + m.ph * 0.7) * 0.25;
      let wave = 0;
      for (const wf of wavefronts) {
        const dx = x - wf.x;
        const dy = y - wf.y;
        const dz = z - wf.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const dd = Math.abs(dist - wf.r);
        if (dd < 0.6) {
          const life = 1 - wf.r / wf.maxR;
          const k = (1 - dd / 0.6) * life * wf.strength;
          wave += k;
          const push = k * 0.12;
          x += (dx / dist) * push;
          y += (dy / dist) * push;
          z += (dz / dist) * push;
        }
      }
      const tt = ((x - A[0]) * ax + (y - A[1]) * ay + (z - A[2]) * az) / al2;
      let illum = 0;
      if (tt > 0 && tt < 1.05) {
        const px = A[0] + ax * tt - x;
        const py = A[1] + ay * tt - y;
        const pz = A[2] + az * tt - z;
        const rad = rig.R * tt + 0.05;
        const pd = Math.hypot(px, py, pz);
        if (pd < rad) illum = (1 - pd / rad) * (0.6 + S.energy * 2);
      }
      const p = P(x, y, z);
      if (!p.visible) continue;
      const a = Math.min(0.9, 0.05 * sp.haze + illum * 0.55 * sp.haze + wave * 0.7);
      if (a < 0.02) continue;
      const size = Math.max(0.6, Math.min(2.6, m.s * p.scale * 0.03));
      ctx.fillStyle = wave > illum ? hsla(F.hue, 95, 75, a) : hsla(sp.key[0], 80, 82, a);
      ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
    }
    ctx.restore();
    void dt;
  }

  function drawNearGlass() {
    const mat = ROOM_MATERIALS[STAGE_STATE.material] || ROOM_MATERIALS[0];
    ctx.save();
    for (const s of F.surfs) {
      if (s.far || s.id === 'floor') continue;
      screenPath(s.pq);
      ctx.fillStyle = 'rgba(170, 210, 255, 0.018)';
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const s of F.surfs) {
      if (s.far || s.id === 'floor') continue;
      screenPath(s.pq);
      ctx.strokeStyle = mat.accentHex + '38';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPost(cw, ch) {
    const S = STAGE_STATE;
    const g = ctx.createRadialGradient(cw * 0.5, ch * 0.5, Math.min(cw, ch) * 0.35, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    if (S.peakFlash > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = hsla(F.hue, 80, 50, 0.025 * S.peakFlash);
      ctx.fillRect(0, 0, cw, ch);
      ctx.restore();
    }
  }

  function renderSpace(cw, ch, dpr, dt) {
    const S = STAGE_STATE;
    for (const [cur, tgt] of [['camYaw', 'targetCamYaw'], ['camPitch', 'targetCamPitch'], ['camDist', 'targetCamDist']]) {
      if (Math.abs(S[tgt] - S[cur]) < 2e-4) S[cur] = S[tgt];
    }
    CW = cw;
    CH = ch;
    updateFrameCamera();
    buildSurfaces();
    updateSpectrum();
    ensureStatic(cw, ch, dpr);
    ctx.drawImage(staticCanvas, 0, 0, cw, ch);
    const paths = computeImageSources();
    advanceWaves(dt);
    drawLights();
    drawEndpinRipples(cw, ch, S.energy);
    drawSurfaceWaves();
    drawRaysSpace(paths, dt);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.6;
    drawMultipoleLobes(cw, ch, S.energy);
    ctx.restore();
    const objs = [
      { d: P(S.sx, S.sy, S.sz).depth, f: () => drawInstrumentWithForge(S.energy) },
      { d: P(S.mx, S.my, S.mz).depth, f: () => drawMicSpace(dt) },
    ].sort((a, b) => b.d - a.d);
    objs.forEach((o) => o.f());
    drawShells();
    drawMotes(dt);
    drawNearGlass();
    drawPost(cw, ch);
    drawAgeAura(STAGE_STATE.wear || 0, STAGE_STATE.time || 0);
    drawSurfaceBadges(dt);
    drawForgePad(S.time);
  }

  // ==================== SURFACE BADGES, MATERIAL PICKER, WALKING ====================
  const surfHits = [0, 0, 0, 0, 0, 0];
  let hoverSurf = -1;
  let pickerSid = -1;
  let pickerAll = false;
  projectedHandles.surf = [];

  // Symbolic mini-glyph for a material (used on the in-room badges and in the picker).
  function drawMatGlyph(g, id, x, y, r) {
    const m = SURFACE_MATS[MAT[id]];
    g.save();
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.clip();
    const bg = g.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r * 1.1);
    bg.addColorStop(0, hsla(m.hue, id === 'tile' || id === 'metal' ? 20 : 70, id === 'open' ? 22 : 52, 1));
    bg.addColorStop(1, hsla(m.hue, id === 'tile' || id === 'metal' ? 14 : 60, id === 'open' ? 6 : 18, 1));
    g.fillStyle = bg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = Math.max(1, r * 0.09);
    const L = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(x + x0 * r, y + y0 * r); g.lineTo(x + x1 * r, y + y1 * r); g.stroke(); };
    switch (id) {
      case 'wood': for (const u of [-0.5, -0.15, 0.2, 0.55]) L(u, -1, u, 1); break;
      case 'drape':
        g.beginPath();
        for (const u of [-0.6, -0.2, 0.2, 0.6]) { g.moveTo(x + u * r, y - r); g.quadraticCurveTo(x + (u + 0.15) * r, y, x + u * r, y + r); }
        g.stroke(); break;
      case 'stone': case 'concrete':
        for (const v of [-0.45, 0, 0.45]) L(-1, v, 1, v);
        for (const [u, v] of [[-0.3, -0.22], [0.35, -0.22], [0, 0.22], [-0.65, 0.22], [0.65, 0.22], [-0.3, 0.66], [0.35, 0.66]]) L(u, v - 0.22, u, v + 0.22);
        break;
      case 'panel': case 'tile':
        for (const u of [-0.5, 0, 0.5]) { L(u, -1, u, 1); L(-1, u, 1, u); }
        break;
      case 'foam':
        for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0, 0]]) {
          g.beginPath(); g.moveTo(x + (u - 0.3) * r, y + (v + 0.25) * r); g.lineTo(x + u * r, y + (v - 0.3) * r); g.lineTo(x + (u + 0.3) * r, y + (v + 0.25) * r); g.closePath(); g.fill();
        }
        break;
      case 'glass':
        g.strokeStyle = 'rgba(255,255,255,0.75)';
        L(-0.7, 0.3, -0.1, -0.6); L(-0.35, 0.65, 0.25, -0.25); break;
      case 'metal':
        for (const [u, v] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]]) { g.beginPath(); g.arc(x + u * r, y + v * r, r * 0.12, 0, Math.PI * 2); g.fill(); }
        L(-1, 0, 1, 0); break;
      case 'rock':
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.beginPath(); g.moveTo(x - 0.8 * r, y + 0.3 * r); g.lineTo(x - 0.3 * r, y - 0.5 * r); g.lineTo(x + 0.4 * r, y - 0.3 * r); g.lineTo(x + 0.8 * r, y + 0.4 * r); g.closePath(); g.fill(); break;
      case 'earth':
        g.strokeStyle = 'rgba(220,252,231,0.6)';
        for (const u of [-0.5, -0.1, 0.3, 0.65]) L(u, 0.8, u + 0.12, -0.2);
        break;
      case 'open':
        g.fillStyle = 'rgba(226,232,240,0.85)';
        for (const [u, v, s] of [[-0.4, -0.3, 0.09], [0.35, -0.5, 0.06], [0.1, 0.3, 0.11], [-0.55, 0.45, 0.05], [0.6, 0.2, 0.05]]) { g.beginPath(); g.arc(x + u * r, y + v * r, r * s, 0, Math.PI * 2); g.fill(); }
        break;
      default: break;
    }
    g.restore();
  }

  function badgeAnchor(sid) {
    const { width: w, depth: d, height: h } = STAGE_STATE;
    const hw = w * 0.5;
    switch (sid) {
      case 0: return [d * 0.86, hw * 0.72, 0.02];
      case 1: return [d * 0.5, 0, h];
      case 2: return [d * 0.5, hw, h * 0.6];
      case 3: return [d * 0.5, -hw, h * 0.6];
      case 4: return [0, 0, h * 0.6];
      default: return [d, 0, h * 0.6];
    }
  }

  function drawSurfaceBadges(dt) {
    const out = [];
    const order = [0, 1, 2, 3, 4, 5].map((sid) => ({ sid, p: P(...badgeAnchor(sid)) })).filter((o) => o.p.visible).sort((a, b) => b.p.depth - a.p.depth);
    for (const { sid, p } of order) {
      surfHits[sid] *= Math.exp(-dt * 2.6);
      const sm = SURFACE_MATS[STAGE_STATE.surf[sid]];
      const rf = reflOf(sid);
      const surf = F.surfs.find((s) => SID[s.id] === sid);
      const near = surf && !surf.far && sid !== 0;
      const hot = surfHits[sid];
      const hov = hoverSurf === sid || pickerSid === sid;
      const r = (near ? 10 : 12.5) + (hov ? 3 : 0) + hot * 3 * rf;
      ctx.save();
      ctx.globalAlpha = near && !hov ? 0.62 : 1;
      if (hot > 0.02) {
        const g = ctx.createRadialGradient(p.x, p.y, r, p.x, p.y, r * (2.2 + hot * 2));
        g.addColorStop(0, hsla(sm.hue, 90, 65, 0.45 * hot * rf));
        g.addColorStop(1, hsla(sm.hue, 90, 60, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * (2.2 + hot * 2), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(4, 7, 15, 0.82)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
      ctx.fill();
      drawMatGlyph(ctx, sm.id, p.x, p.y, r - 1.5);
      // reflection-strength ring: rainbow arc, full circle = mirror
      ctx.lineCap = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 2.5, 0, Math.PI * 2);
      ctx.stroke();
      if (rf > 0.005) {
        let st = hsla(sm.hue, 90, 66, 1);
        if (ctx.createConicGradient) {
          st = ctx.createConicGradient(-Math.PI / 2, p.x, p.y);
          for (let k = 0; k <= 6; k++) st.addColorStop(k / 6, hsla(k * 60 + 10, 95, 64, 1));
        }
        ctx.strokeStyle = st;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 2.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rf * rf);
        ctx.stroke();
      }
      ctx.restore();
      out.push({ sid, x: p.x, y: p.y, r: r + 6 });
    }
    projectedHandles.surf = out;
  }

  function surfAt(x, y) {
    let best = -1;
    let bd = 1e9;
    for (const h of projectedHandles.surf || []) {
      const d = Math.hypot(x - h.x, y - h.y);
      if (d <= h.r && d < bd) { bd = d; best = h.sid; }
    }
    return best;
  }

  let pickerEl = null;
  function closePicker() {
    if (pickerEl) pickerEl.classList.remove('open');
    pickerSid = -1;
  }
  function setSurface(sid, mi) {
    const targets = pickerAll ? [0, 1, 2, 3, 4, 5] : [sid];
    for (const t of targets) {
      STAGE_STATE.surf[t] = mi;
      surfHits[t] = 1;
    }
    markCustomRoom();
    syncStageToWasm();
    spawnWavefront(0.9);
    refreshPicker();
  }
  function refreshPicker() {
    if (!pickerEl || pickerSid < 0) return;
    pickerEl.querySelectorAll('.s3-swatch').forEach((b) => b.classList.toggle('active', Number(b.dataset.mat) === STAGE_STATE.surf[pickerSid]));
    pickerEl.querySelector('.s3-pick-all').classList.toggle('active', pickerAll);
  }
  function openPicker(sid, x, y) {
    const host = canvas.parentElement;
    if (!pickerEl) {
      pickerEl = document.createElement('div');
      pickerEl.className = 's3-picker';
      pickerEl.innerHTML = '<div class="s3-pick-grid"></div><div class="s3-pick-foot"><button class="s3-pick-all" title="Apply to every surface"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 2l9 5v10l-9 5-9-5V7z M12 12l9-5 M12 12v10 M12 12L3 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></button><span class="s3-pick-surf"></span></div>';
      const grid = pickerEl.querySelector('.s3-pick-grid');
      SURFACE_MATS.forEach((m, i) => {
        const b = document.createElement('button');
        b.className = 's3-swatch';
        b.dataset.mat = String(i);
        b.title = m.name;
        const cv = document.createElement('canvas');
        cv.width = 72;
        cv.height = 72;
        const g = cv.getContext('2d');
        drawMatGlyph(g, m.id, 36, 36, 32);
        const bar = document.createElement('i');
        const rr = Math.sqrt(Math.max(0, 1 - m.abs[1]));
        bar.style.setProperty('--refl', (rr * rr * 100).toFixed(0) + '%');
        b.append(cv, bar);
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          setSurface(pickerSid, i);
        });
        grid.appendChild(b);
      });
      pickerEl.querySelector('.s3-pick-all').addEventListener('click', (e) => {
        e.stopPropagation();
        pickerAll = !pickerAll;
        refreshPicker();
      });
      pickerEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      host.appendChild(pickerEl);
      document.addEventListener('pointerdown', (e) => {
        if (pickerEl && pickerEl.classList.contains('open') && !pickerEl.contains(e.target) && e.target !== canvas) closePicker();
      });
    }
    pickerSid = sid;
    const names = ['Floor', 'Ceiling', 'Left wall', 'Right wall', 'Back wall', 'Front wall'];
    const glyphs = ['▁', '▔', '▏', '▕', '▣', '□'];
    pickerEl.querySelector('.s3-pick-surf').textContent = glyphs[sid];
    pickerEl.querySelector('.s3-pick-surf').title = names[sid];
    const hostR = host.getBoundingClientRect();
    const canR = canvas.getBoundingClientRect();
    const px = canR.left - hostR.left + x;
    const py = canR.top - hostR.top + y;
    pickerEl.style.left = Math.max(8, Math.min(hostR.width - 246, px + 22)) + 'px';
    pickerEl.style.top = Math.max(56, Math.min(hostR.height - 220, py - 70)) + 'px';
    pickerEl.classList.add('open');
    refreshPicker();
  }

  function markCustomRoom() {
    const exact = ROOM_MATERIALS.find((r) => r.surf.every((m, i) => m === STAGE_STATE.surf[i]) && r.dims[0] === STAGE_STATE.width && r.dims[1] === STAGE_STATE.depth && r.dims[2] === STAGE_STATE.height);
    document.querySelectorAll('#stage3dMaterialPills .stage3d-chip').forEach((c) => c.classList.toggle('active', !!exact && Number(c.dataset.idx) === exact.idx));
  }

  // Invert the projection onto the floor plane by local search (used for double-click teleport).
  function screenToFloor(x, y) {
    const { width: w, depth: d } = STAGE_STATE;
    let best = null;
    let bd = 1e9;
    for (let i = 0; i <= 24; i++) {
      for (let j = 0; j <= 24; j++) {
        const wx = (i / 24) * d;
        const wy = (j / 24 - 0.5) * w;
        const p = P(wx, wy, 0);
        const dd = Math.hypot(p.x - x, p.y - y);
        if (p.visible && dd < bd) { bd = dd; best = [wx, wy]; }
      }
    }
    if (!best) return null;
    let step = Math.max(d, w) / 24;
    for (let it = 0; it < 18; it++) {
      let moved = false;
      for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = [best[0] + ax * step, best[1] + ay * step];
        const p = P(c[0], c[1], 0);
        const dd = Math.hypot(p.x - x, p.y - y);
        if (dd < bd) { bd = dd; best = c; moved = true; }
      }
      if (!moved) step *= 0.5;
    }
    return bd < 40 ? best : null;
  }

  const keysDown = new Set();
  let walkSource = false;
  const WALK_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'q', 'e', 'r', 'f'];
  function stageActive() {
    const v = document.getElementById('view-stage3d');
    return !!(v && v.classList.contains('active'));
  }
  function bindWalking() {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && pickerSid >= 0) { closePicker(); e.stopImmediatePropagation(); return; }
      if (!stageActive() || e.altKey || e.metaKey || e.ctrlKey || (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]'))) return;
      const k = e.key.toLowerCase();
      if (WALK_KEYS.includes(k)) {
        keysDown.add(k);
        walkSource = e.shiftKey;
        e.preventDefault();
      }
    }, true);
    window.addEventListener('keyup', (e) => {
      keysDown.delete(e.key.toLowerCase());
      if (e.key === 'Shift') walkSource = false;
    });
    window.addEventListener('blur', () => keysDown.clear());
  }
  function walk(dt) {
    if (!keysDown.size) return;
    const S = STAGE_STATE;
    const k = (a, b) => (keysDown.has(a) || keysDown.has(b) ? 1 : 0);
    const fwd = k('w', 'arrowup') - k('s', 'arrowdown');
    const side = k('d', 'arrowright') - k('a', 'arrowleft');
    const up = k('r', 'r') - k('f', 'f');
    const turn = k('e', 'e') - k('q', 'q');
    if (turn) S.targetCamYaw += turn * dt * 1.4;
    if (!fwd && !side && !up) return;
    const sy = Math.sin(S.camYaw);
    const cy = Math.cos(S.camYaw);
    const speed = Math.max(2.2, Math.hypot(S.width, S.depth) * 0.16);
    const dx = (fwd * -sy + side * cy) * speed * dt;
    const dy = (fwd * -cy - side * sy) * speed * dt;
    const hw = S.width * 0.5 - 0.45;
    if (walkSource) {
      S.sx = Math.max(0.45, Math.min(S.depth - 0.45, S.sx + dx));
      S.sy = Math.max(-hw, Math.min(hw, S.sy + dy));
      S.sz = Math.max(0.25, Math.min(S.height - 0.5, S.sz + up * dt * 2));
    } else {
      S.mx = Math.max(0.45, Math.min(S.depth - 0.45, S.mx + dx));
      S.my = Math.max(-hw, Math.min(hw, S.my + dy));
      S.mz = Math.max(0.3, Math.min(S.height - 0.3, S.mz + up * dt * 2));
    }
    syncStageToWasm();
  }

  // ==================== HYBRID FORGE ====================
  const FORGE = { on: false, b: PMS_CATALOG.find((i) => i.id === 'tenor_sax') || PMS_CATALOG[0], morph: 0.5, fuse: 0.0, ring: 0.0, shift: 0 };
  function sendForge() {
    send({ type: 'forge', on: FORGE.on, morph: FORGE.morph, fuse: FORGE.fuse, ring: FORGE.ring, shift: FORGE.shift });
  }
  function sendForgeProgram() {
    send({ type: 'pmsBProgram', index: FORGE.b.idx });
    send({ type: 'pmsBCc', cc: 11, val: Math.round(STAGE_STATE.expr * 127) });
    send({ type: 'pmsBCc', cc: 74, val: Math.round(STAGE_STATE.bright * 127) });
  }

  let padCanvas = null;
  let padCtx = null;
  function atlasThumb(g, inst, x, y, maxW, maxH, alpha) {
    const rect = inst && ATLAS_RECTS[inst.id];
    if (!rect || !atlasReady) return;
    const [ax, ay, aw, ah] = rect;
    const k = Math.min(maxW / aw, maxH / ah);
    g.save();
    g.globalAlpha = alpha;
    g.drawImage(ATLAS_IMG, ax, ay, aw, ah, x - (aw * k) / 2, y - (ah * k) / 2, aw * k, ah * k);
    g.restore();
  }
  function drawForgePad(t) {
    if (!padCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = padCanvas.clientWidth;
    const H = padCanvas.clientHeight;
    if (!W || !H) return;
    if (padCanvas.width !== Math.round(W * dpr)) { padCanvas.width = Math.round(W * dpr); padCanvas.height = Math.round(H * dpr); }
    const g = padCtx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, 'rgba(40, 22, 6, 0.95)');
    bg.addColorStop(0.5, 'rgba(8, 10, 22, 0.98)');
    bg.addColorStop(1, 'rgba(4, 30, 40, 0.95)');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    g.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      g.beginPath(); g.moveTo((W * i) / 8, 0); g.lineTo((W * i) / 8, H); g.stroke();
      g.beginPath(); g.moveTo(0, (H * i) / 8); g.lineTo(W, (H * i) / 8); g.stroke();
    }
    const on = FORGE.on;
    atlasThumb(g, STAGE_STATE.instrument, W * 0.17, H * 0.8, W * 0.3, H * 0.28, on ? 0.25 + 0.55 * (1 - FORGE.morph) : 0.5);
    atlasThumb(g, FORGE.b, W * 0.83, H * 0.8, W * 0.3, H * 0.28, on ? 0.25 + 0.55 * FORGE.morph : 0.2);
    // waveforms: live from the worklet, or a sketch of the blend when silent
    const A = api();
    const live = on && A && A.TELEM && A.TELEM.forge && STAGE_STATE.energy > 0.002 ? A.TELEM.forge : null;
    const N = 160;
    const wav = (k) => {
      const out = new Float32Array(N);
      if (live) {
        const src = live[k];
        let pk = 1e-4;
        for (let i = 0; i < src.length; i++) pk = Math.max(pk, Math.abs(src[i]));
        for (let i = 0; i < N; i++) out[i] = src[Math.floor((i / N) * src.length)] / pk;
        return out;
      }
      for (let i = 0; i < N; i++) {
        const ph = (i / N) * Math.PI * 4 + t * 1.3;
        const a = Math.sin(ph) * 0.7 + Math.sin(ph * 2) * 0.25 * STAGE_STATE.bright;
        const b = (((ph / Math.PI) % 2) - 1) * 0.6 + Math.sin(ph * 3) * 0.2;
        out[i] = k === 'a' ? a : k === 'b' ? b : (a * Math.cos(FORGE.morph * 1.5708) + b * Math.sin(FORGE.morph * 1.5708)) * (1 - FORGE.fuse * 0.4) + Math.sin(ph * 5) * 0.3 * FORGE.fuse + a * b * FORGE.ring;
      }
      return out;
    };
    const trace = (arr, y0, amp, style, lw) => {
      g.beginPath();
      for (let i = 0; i < N; i++) {
        const x = (i / (N - 1)) * W;
        const y = y0 - arr[i] * amp;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.strokeStyle = style;
      g.lineWidth = lw;
      g.stroke();
    };
    trace(wav('a'), H * 0.24, H * 0.1, 'rgba(251, 191, 36, 0.55)', 1.2);
    trace(wav('b'), H * 0.24, H * 0.1, 'rgba(56, 189, 248, 0.55)', 1.2);
    const rb = g.createLinearGradient(0, 0, W, 0);
    for (let k = 0; k <= 6; k++) rb.addColorStop(k / 6, hsla((k * 55 + t * 40) % 360, 95, 64, 1));
    g.save();
    g.globalCompositeOperation = 'lighter';
    const h = wav('h');
    trace(h, H * 0.52, H * 0.2, rb, 5);
    g.globalAlpha = 0.25;
    trace(h, H * 0.52, H * 0.2, rb, 12);
    g.restore();
    trace(h, H * 0.52, H * 0.2, 'rgba(255,255,255,0.85)', 1);
    // puck: X = morph (A → B), Y = fuse (blend ↑ body swap)
    const px = FORGE.morph * W;
    const py = (1 - FORGE.fuse) * H;
    const pg = g.createRadialGradient(px, py, 0, px, py, 26);
    pg.addColorStop(0, on ? 'rgba(255,255,255,0.95)' : 'rgba(148,163,184,0.6)');
    pg.addColorStop(0.3, on ? hsla(30 + FORGE.morph * 170, 95, 62, 0.8) : 'rgba(100,116,139,0.4)');
    pg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = pg;
    g.beginPath();
    g.arc(px, py, 26, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = on ? 'rgba(255,255,255,0.9)' : 'rgba(148,163,184,0.6)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(px, py, 8 + FORGE.ring * 6, 0, Math.PI * 2);
    g.stroke();
    if (!on) {
      g.fillStyle = 'rgba(2, 6, 18, 0.45)';
      g.fillRect(0, 0, W, H);
    }
  }

  function bindForgeUi() {
    padCanvas = document.getElementById('s3ForgePad');
    if (padCanvas) {
      padCtx = padCanvas.getContext('2d');
      let dragging = false;
      const setFrom = (e) => {
        const r = padCanvas.getBoundingClientRect();
        FORGE.morph = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        FORGE.fuse = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
        if (!FORGE.on) setForgeOn(true);
        sendForge();
      };
      padCanvas.addEventListener('pointerdown', (e) => { dragging = true; padCanvas.setPointerCapture(e.pointerId); setFrom(e); });
      padCanvas.addEventListener('pointermove', (e) => dragging && setFrom(e));
      padCanvas.addEventListener('pointerup', () => { dragging = false; });
      padCanvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        FORGE.ring = Math.max(0, Math.min(1, FORGE.ring - e.deltaY * 0.0015));
        const rg = document.getElementById('s3ForgeRing');
        if (rg) { rg.value = String(FORGE.ring); rg.dispatchEvent(new Event('input')); }
      }, { passive: false });
    }
    const tg = document.getElementById('s3ForgeToggle');
    if (tg) tg.addEventListener('click', () => setForgeOn(!FORGE.on));
    const selB = document.getElementById('stage3dInstSelectB');
    if (selB) {
      const src = document.getElementById('stage3dInstSelect');
      selB.innerHTML = src ? src.innerHTML : '';
      selB.value = String(FORGE.b.idx);
      selB.addEventListener('change', () => {
        const f = PMS_CATALOG.find((i) => i.idx === Number(selB.value));
        if (!f) return;
        FORGE.b = f;
        ensurePmsAudioReady({ keepSource: true }).then((ok) => ok && (sendForgeProgram(), sendForge()));
      });
    }
  }
  function setForgeOn(on) {
    FORGE.on = on;
    const tg = document.getElementById('s3ForgeToggle');
    if (tg) tg.classList.toggle('active', on);
    const card = document.getElementById('stage3dForgeCard');
    if (card) card.classList.toggle('on', on);
    ensurePmsAudioReady({ keepSource: true }).then((ok) => ok && (sendForgeProgram(), sendForge()));
  }

  // ==================== WEAR / AGE ====================
  // Audible: PMS physical wear (CC 102, every wear domain trimmed to 2x so it bites) plus the
  // worklet's AgeStage (wow/flutter, closing top, hiss, crackle, dropouts).
  // Visible: patina / scratches / cracks clipped to the instrument, sepia fade, drifting dust.
  function sendWear(v) {
    const a = Math.max(0, Math.min(1, +v || 0));
    for (let cc = 103; cc <= 107; cc++) send({ type: 'pmsCc', cc, val: 127 });
    send({ type: 'pmsCc', cc: 102, val: Math.round(a * 127) });
    send({ type: 'pmsAge', amount: a });
    agePulse = 1;
  }
  let agePulse = 0;
  const ageTexCache = new Map();
  function mulberry(seed) {
    let t = seed >>> 0;
    return () => { t = (t + 0x6d2b79f5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  }
  function ageTexture(idx, age) {
    const q = Math.round(age * 20) / 20;
    const key = idx + ':' + q;
    let c = ageTexCache.get(key);
    if (c) return c;
    if (ageTexCache.size > 24) ageTexCache.clear();
    c = document.createElement('canvas');
    c.width = c.height = 320;
    const g = c.getContext('2d');
    const R = mulberry(idx * 7919 + 17);
    const W = 320;
    g.fillStyle = `rgba(92,62,30,${0.26 * q})`;
    g.fillRect(0, 0, W, W);
    const tones = [[22, 68, 30], [166, 38, 36], [30, 18, 9], [42, 30, 72], [12, 55, 24]];
    const nb = Math.round(10 + 46 * q);
    for (let i = 0; i < nb; i++) {
      const x = R() * W, y = R() * W, r = 6 + R() * 46 * (0.5 + q);
      const t = tones[Math.floor(R() * tones.length)];
      const al = (0.1 + R() * 0.38) * Math.pow(q, 0.8);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `hsla(${t[0]},${t[1]}%,${t[2]}%,${al})`);
      gr.addColorStop(0.6, `hsla(${t[0]},${t[1]}%,${t[2]}%,${al * 0.55})`);
      gr.addColorStop(1, `hsla(${t[0]},${t[1]}%,${t[2]}%,0)`);
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    const ns = Math.round(900 * q);
    for (let i = 0; i < ns; i++) {
      g.fillStyle = R() < 0.6 ? `rgba(20,12,6,${0.5 * q})` : `rgba(235,220,190,${0.35 * q})`;
      g.fillRect(R() * W, R() * W, 1 + R() * 1.4, 1 + R() * 1.4);
    }
    const nsc = Math.round(46 * q);
    g.lineCap = 'round';
    for (let i = 0; i < nsc; i++) {
      let x = R() * W, y = R() * W;
      const ang = R() * Math.PI, len = 14 + R() * 70;
      g.strokeStyle = `rgba(240,228,205,${0.18 + 0.3 * q})`;
      g.lineWidth = 0.5 + R() * 0.8;
      g.beginPath(); g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(ang) * len * 0.5 + (R() - 0.5) * 10, y + Math.sin(ang) * len * 0.5 + (R() - 0.5) * 10, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      g.stroke();
    }
    const ncr = q > 0.22 ? Math.round((q - 0.15) * 12) : 0;
    const crack = (x, y, ang, len, w, depth) => {
      g.strokeStyle = `rgba(14,7,3,${0.55 + 0.4 * q})`;
      g.lineWidth = w;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < len; s += 5) {
        ang += (R() - 0.5) * 0.9;
        x += Math.cos(ang) * 5; y += Math.sin(ang) * 5;
        g.lineTo(x, y);
        if (depth < 2 && R() < 0.07) { g.stroke(); crack(x, y, ang + (R() < 0.5 ? -1 : 1) * (0.5 + R()), len * 0.45, w * 0.6, depth + 1); g.strokeStyle = `rgba(14,7,3,${0.55 + 0.4 * q})`; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); }
      }
      g.stroke();
    };
    for (let i = 0; i < ncr; i++) crack(R() * W, R() * W, R() * Math.PI * 2, 50 + R() * 140 * q, 0.9 + R() * 0.9, 0);
    ageTexCache.set(key, c);
    return c;
  }
  function applyAgeToLayer(gctx, inst, age) {
    const h = projectedHandles.src;
    if (!h || !(age > 0.02)) return;
    const R = Math.max(40, h.r * 1.7);
    gctx.save();
    gctx.globalCompositeOperation = 'source-atop';
    gctx.drawImage(ageTexture(inst.idx | 0, age), h.x - R, h.y - R, R * 2, R * 2);
    gctx.restore();
  }
  function ageFilter(age) {
    if (!(age > 0.02)) return 'none';
    return `sepia(${(0.8 * age).toFixed(3)}) saturate(${(1 - 0.5 * age).toFixed(3)}) contrast(${(1 + 0.14 * age).toFixed(3)}) brightness(${(1 - 0.16 * age).toFixed(3)})`;
  }
  function drawDust(age, t, dt) {
    const h = projectedHandles.src;
    if (!h || !(age > 0.04)) return;
    agePulse = Math.max(0, agePulse - (dt || 0.016) * 1.2);
    const R = Math.max(50, h.r * 1.9);
    const n = Math.round(14 + 70 * age);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const s1 = Math.sin(i * 12.9898) * 43758.5453, r1 = s1 - Math.floor(s1);
      const s2 = Math.sin(i * 78.233) * 12543.1234, r2 = s2 - Math.floor(s2);
      const s3 = Math.sin(i * 39.425) * 24634.6345, r3 = s3 - Math.floor(s3);
      const fall = (r2 + t * (0.012 + 0.03 * r3)) % 1;
      const x = h.x + (r1 - 0.5) * 2 * R + Math.sin(t * (0.3 + r3) + i) * 6;
      const y = h.y - R + fall * 2 * R;
      const edge = Math.sin(fall * Math.PI);
      const tw = 0.5 + 0.5 * Math.sin(t * (1.5 + r1 * 3) + i * 2.1);
      const al = (0.12 + 0.5 * age) * edge * tw + agePulse * 0.4 * edge;
      ctx.fillStyle = `hsla(${36 + r3 * 14},70%,${70 + r2 * 20}%,${Math.min(0.9, al)})`;
      ctx.beginPath(); ctx.arc(x, y, 0.6 + r1 * 1.6 * (0.6 + age), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // Old-film halo around an aged instrument: the space near it fades to sepia, with grain and
  // flickering scratches, so wear reads at any zoom.
  function drawAgeAura(age, t) {
    const h = projectedHandles.src;
    if (!h || !(age > 0.04)) return;
    const R = Math.max(170, h.r * 5) * (0.75 + 0.6 * age);
    ctx.save();
    const g1 = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, R);
    g1.addColorStop(0, `hsla(0,0%,50%,${Math.min(1, 1.1 * age)})`);
    g1.addColorStop(0.55, `hsla(0,0%,50%,${0.7 * age})`);
    g1.addColorStop(1, 'hsla(0,0%,50%,0)');
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = g1;
    ctx.fillRect(h.x - R, h.y - R, R * 2, R * 2);
    const g2 = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, R);
    g2.addColorStop(0, `hsla(34,62%,58%,${0.5 * age})`);
    g2.addColorStop(0.6, `hsla(30,55%,50%,${0.3 * age})`);
    g2.addColorStop(1, 'hsla(30,55%,50%,0)');
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = g2;
    ctx.fillRect(h.x - R, h.y - R, R * 2, R * 2);
    ctx.globalCompositeOperation = 'source-over';
    const frame = Math.floor(t * 18);
    const rr = mulberry(frame * 131 + 7);
    const ng = Math.round(260 * age);
    for (let i = 0; i < ng; i++) {
      const ang = rr() * Math.PI * 2, rad = Math.sqrt(rr()) * R;
      const x = h.x + Math.cos(ang) * rad, y = h.y + Math.sin(ang) * rad;
      const fall = 1 - rad / R;
      ctx.fillStyle = rr() < 0.55 ? `rgba(18,10,4,${0.5 * age * fall})` : `rgba(255,236,200,${0.35 * age * fall})`;
      ctx.fillRect(x, y, 1.2, 1.2);
    }
    const nsc = age > 0.3 ? 1 + Math.floor(rr() * 3 * age) : 0;
    for (let i = 0; i < nsc; i++) {
      if (rr() > 0.55) continue;
      const x = h.x + (rr() - 0.5) * R * 1.4;
      ctx.strokeStyle = `rgba(255,240,210,${0.25 + 0.3 * age})`;
      ctx.lineWidth = 0.6 + rr();
      ctx.beginPath();
      ctx.moveTo(x, h.y - R * 0.8);
      ctx.lineTo(x + (rr() - 0.5) * 6, h.y + R * 0.8);
      ctx.stroke();
    }
    if (age > 0.25) {
      const g3 = ctx.createRadialGradient(h.x, h.y, R * 0.55, h.x, h.y, R);
      g3.addColorStop(0, 'rgba(0,0,0,0)');
      g3.addColorStop(0.8, `rgba(20,10,4,${0.35 * (age - 0.2)})`);
      g3.addColorStop(1, 'rgba(20,10,4,0)');
      ctx.fillStyle = g3;
      ctx.fillRect(h.x - R, h.y - R, R * 2, R * 2);
    }
    ctx.restore();
  }

  // Ghost of instrument B fading in over A as the morph moves toward B.
  let ghostCanvas = null;
  let ghostPass = false;
  function forgeLabel(inst) {
    return FORGE.on && FORGE.b.idx !== inst.idx ? `${inst.name.toUpperCase()} ⧉ ${FORGE.b.name.toUpperCase()}` : inst.name.toUpperCase();
  }
  let labelSink = null;
  function instLabel(text, x, y, hue) {
    if (labelSink) labelSink.push([text, x, y, hue]);
    else chip(text, x, y, hue);
  }
  function drawInstrumentWithForge(E) {
    const age = STAGE_STATE.wear || 0;
    const forged = FORGE.on && FORGE.b.idx !== STAGE_STATE.instrument.idx;
    if (!forged && !(age > 0.02)) {
      drawInstrumentSpace(E);
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!ghostCanvas) ghostCanvas = document.createElement('canvas');
    const pw = Math.round(CW * dpr);
    const ph = Math.round(CH * dpr);
    if (ghostCanvas.width !== pw || ghostCanvas.height !== ph) { ghostCanvas.width = pw; ghostCanvas.height = ph; }
    const main = ctx;
    const layer = (inst, alpha) => {
      const gctx = ghostCanvas.getContext('2d');
      gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      gctx.clearRect(0, 0, CW, CH);
      const keep = STAGE_STATE.instrument;
      const handles = { src: { ...projectedHandles.src }, yaw: { ...projectedHandles.yaw } };
      STAGE_STATE.instrument = inst;
      ctx = gctx;
      ghostPass = inst !== keep;
      try { drawInstrumentSpace(E); applyAgeToLayer(gctx, inst, age); } finally {
        ghostPass = false;
        ctx = main;
        STAGE_STATE.instrument = keep;
      }
      if (inst !== keep) { projectedHandles.src = handles.src; projectedHandles.yaw = handles.yaw; }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = alpha;
      const f = ageFilter(age);
      if (f !== 'none') ctx.filter = f;
      ctx.drawImage(ghostCanvas, 0, 0);
      ctx.restore();
    };
    labelSink = [];
    try {
      if (forged) {
        const m = FORGE.morph;
        layer(STAGE_STATE.instrument, 1 - 0.7 * m);
        layer(FORGE.b, 0.15 + 0.8 * m);
      } else {
        layer(STAGE_STATE.instrument, 1);
      }
    } finally {
      const labels = labelSink;
      labelSink = null;
      drawDust(age, STAGE_STATE.time || 0, 0.016);
      for (const l of labels) chip(l[0], l[1], l[2], l[3]);
    }
  }

  // ==================== DICE: random stacks & setups ====================
  const diceHistory = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const FX_SLOTS = [
    { slot: 1, name: 'Drive', icon: 'M13 2L4 14h6l-1 8 9-12h-6z' },
    { slot: 2, name: 'Tube Amp', icon: 'M9 3h6v4a5 5 0 01-6 0z M8 9h8v10a4 4 0 01-8 0z M12 12v5' },
    { slot: 4, name: 'Cabinet', icon: 'M4 3h16v18H4z M12 13m-4 0a4 4 0 108 0 4 4 0 10-8 0 M12 6.5v.1' },
    { slot: 5, name: 'Compressor', icon: 'M4 6l5 6-5 6 M20 6l-5 6 5 6 M12 4v16' },
    { slot: 7, name: 'Flanger', icon: 'M2 12c3-8 5 8 8 0s5 8 8 0 3-4 4-2 M2 17c3-6 5 6 8 0' },
    { slot: 8, name: 'Modulation', icon: 'M2 12c2.5-6 5-6 7.5 0s5 6 7.5 0 4-4 5-2 M2 12c2.5 6 5 6 7.5 0' },
    { slot: 9, name: 'Tape Echo', icon: 'M5 12m-3 0a3 3 0 106 0 3 3 0 10-6 0 M12 12m-2 0a2 2 0 104 0 2 2 0 10-4 0 M18 12m-1.3 0a1.3 1.3 0 102.6 0 1.3 1.3 0 10-2.6 0' },
    { slot: 10, name: 'Reverb', icon: 'M4 20a8 8 0 0116 0 M7 20a5 5 0 0110 0 M10 20a2 2 0 014 0 M12 4v3 M5 7l2 2 M19 7l-2 2' },
  ];

  function snapshotSetup() {
    const A = api();
    const S = STAGE_STATE;
    return {
      stage: { width: S.width, depth: S.depth, height: S.height, material: S.material, surf: [...S.surf], bounce: S.bounce, sx: S.sx, sy: S.sy, sz: S.sz, yaw: S.yaw, endpin: S.endpin, micKind: S.micKind, mx: S.mx, my: S.my, mz: S.mz, direct: S.direct, early: S.early, late: S.late, feedback: S.feedback, expr: S.expr, bright: S.bright, wear: S.wear },
      inst: S.instrument.idx,
      forge: { on: FORGE.on, b: FORGE.b.idx, morph: FORGE.morph, fuse: FORGE.fuse, ring: FORGE.ring, shift: FORGE.shift },
      fx: A ? { bypass: [...A.STATE.bypass], params: JSON.parse(JSON.stringify(A.STATE.params.slice(0, 11))) } : null,
    };
  }

  function setRange(id, v) {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = String(v);
    el.dispatchEvent(new Event('input'));
  }

  function applySetup(snap) {
    const S = STAGE_STATE;
    Object.assign(S, snap.stage, { surf: [...snap.stage.surf] });
    const inst = PMS_CATALOG.find((i) => i.idx === snap.inst) || S.instrument;
    const sel = document.getElementById('stage3dInstSelect');
    if (inst !== S.instrument && sel) {
      sel.value = String(inst.idx);
      sel.dispatchEvent(new Event('change'));
    }
    S.sz = snap.stage.sz;
    for (const [id, v] of [['stage3dWidth', S.width], ['stage3dDepth', S.depth], ['stage3dHeight', S.height], ['stage3dEndpin', S.endpin], ['stage3dDirect', S.direct], ['stage3dEarly', S.early], ['stage3dLate', S.late], ['stage3dFeedback', S.feedback], ['stage3dBounce', S.bounce], ['stage3dExpr', S.expr], ['stage3dBright', S.bright], ['stage3dWear', S.wear]]) setRange(id, v);
    document.querySelectorAll('#stage3dMicPills .stage3d-chip').forEach((c, i) => c.classList.toggle('active', i === S.micKind));
    markCustomRoom();
    Object.assign(FORGE, snap.forge, { b: PMS_CATALOG.find((i) => i.idx === snap.forge.b) || FORGE.b });
    const selB = document.getElementById('stage3dInstSelectB');
    if (selB) selB.value = String(FORGE.b.idx);
    setRange('s3ForgeRing', FORGE.ring);
    setRange('s3ForgeShift', FORGE.shift);
    setForgeOn(FORGE.on);
    const A = api();
    if (A && snap.fx) {
      for (let slot = 0; slot < 11; slot++) {
        for (const [k, v] of Object.entries(snap.fx.params[slot] || {})) A.setParam(slot, Number(k), v);
        A.setBypass(slot, !!snap.fx.bypass[slot]);
      }
    }
    refreshFxStrip();
    syncStageToWasm();
  }

  function rollFx() {
    const A = api();
    if (!A) return;
    const P2 = (slot, obj) => { for (const [k, [a, b]] of Object.entries(obj)) A.setParam(slot, Number(k), rnd(a, b)); };
    const step = () => pick([0, 0.25, 0.5, 0.75, 1]);
    for (const s of [0, 3, 6]) A.setBypass(s, true);
    const on = {
      1: Math.random() < 0.3, 2: Math.random() < 0.16, 5: Math.random() < 0.5, 7: Math.random() < 0.35,
      8: Math.random() < 0.45, 9: Math.random() < 0.5, 10: Math.random() < 0.35,
    };
    on[4] = on[2] && Math.random() < 0.7;
    if (on[1]) { A.setParam(1, 0, step()); P2(1, { 1: [0.12, 0.6], 2: [0.3, 0.8], 3: [0.42, 0.55], 4: [0.5, 1] }); }
    if (on[2]) { A.setParam(2, 0, step()); P2(2, { 1: [0.2, 0.55], 2: [0.35, 0.7], 3: [0.35, 0.7], 4: [0.35, 0.7], 5: [0.3, 0.7], 7: [0.45, 0.6] }); }
    if (on[4]) P2(4, { 1: [0.2, 0.7], 2: [0.05, 0.3], 3: [0.6, 0.95], 4: [0.1, 0.5], 5: [0.6, 1] });
    if (on[5]) P2(5, { 1: [0.35, 0.6], 2: [0.25, 0.5], 3: [0.15, 0.5], 4: [0.3, 0.6], 6: [0.45, 0.58], 7: [0.6, 1] });
    if (on[7]) P2(7, { 0: [0.05, 0.6], 1: [0.35, 0.95], 2: [0.2, 0.8], 3: [0.2, 0.85], 5: [0.3, 1], 6: [0, 0.5], 7: [0.35, 0.75], 8: [0, 0.6] });
    if (on[8]) { A.setParam(8, 0, step()); P2(8, { 1: [0.1, 0.7], 2: [0.3, 0.9], 3: [0.1, 0.6], 4: [0.3, 0.8], 5: [0.5, 1], 6: [0.3, 0.75] }); }
    if (on[9]) { A.setParam(9, 0, step()); P2(9, { 1: [0.2, 0.8], 2: [0.2, 0.62], 3: [0, 0.6], 4: [0, 0.5], 5: [0.3, 0.7], 7: [0.15, 0.45] }); }
    if (on[10]) { A.setParam(10, 0, step()); P2(10, { 1: [0.2, 0.8], 2: [0, 0.4], 3: [0.2, 0.7], 4: [0.3, 0.9], 5: [0, 0.6], 6: [0.15, 0.5] }); }
    for (const s of [1, 2, 4, 5, 7, 8, 9, 10]) A.setBypass(s, !on[s]);
  }

  function rollDice() {
    diceHistory.push(snapshotSetup());
    if (diceHistory.length > 30) diceHistory.shift();
    const S = STAGE_STATE;
    // space: a named room or a fully random shell with mixed materials
    if (Math.random() < 0.55) {
      const r = pick(ROOM_MATERIALS);
      S.material = r.idx;
      [S.width, S.depth, S.height] = r.dims;
      S.surf = [...r.surf];
    } else {
      const base = pick(ROOM_MATERIALS);
      S.material = base.idx;
      S.width = Math.round(rnd(3.5, 34) * 2) / 2;
      S.depth = Math.round(rnd(4.5, 52) * 2) / 2;
      S.height = Math.round(rnd(2.6, 24) * 5) / 5;
      const pool = SURFACE_MATS.map((m, i) => i);
      const wallMat = pick(pool.filter((i) => SURFACE_MATS[i].id !== 'earth'));
      S.surf = [pick(pool.filter((i) => SURFACE_MATS[i].id !== 'open')), pick(pool), wallMat, Math.random() < 0.6 ? wallMat : pick(pool), Math.random() < 0.6 ? wallMat : pick(pool), Math.random() < 0.6 ? wallMat : pick(pool)];
    }
    S.bounce = Math.round(rnd(0.6, 1.3) * 100) / 100;
    const hw = S.width * 0.5 - 0.5;
    S.sx = Math.max(0.5, S.depth * rnd(0.12, 0.42));
    S.sy = rnd(-hw, hw) * 0.6;
    S.yaw = rnd(-1.2, 1.2);
    S.mx = Math.min(S.depth - 0.5, S.sx + rnd(1.2, Math.max(1.5, S.depth * 0.6)));
    S.my = rnd(-hw, hw) * 0.7;
    S.mz = Math.min(S.height - 0.3, rnd(1.2, 3.8));
    S.micKind = Math.floor(Math.random() * MIC_ARRAYS.length);
    S.direct = Math.round(rnd(0.4, 1.2) * 100) / 100;
    S.early = Math.round(rnd(0.6, 1.9) * 100) / 100;
    S.late = Math.round(rnd(0.5, 1.9) * 100) / 100;
    S.feedback = Math.round(rnd(0, 0.5) * 100) / 100;
    S.expr = Math.round(rnd(0.55, 1) * 100) / 100;
    S.bright = Math.round(rnd(0.25, 0.92) * 100) / 100;
    S.wear = Math.round(rnd(0, 0.45) * 100) / 100;
    const a = pick(PMS_CATALOG);
    let b = pick(PMS_CATALOG);
    if (b === a) b = pick(PMS_CATALOG);
    const snap = snapshotSetup();
    snap.inst = a.idx;
    snap.stage.sz = naturalSourceHeight(a);
    snap.stage.endpin = a.endpin;
    snap.forge = { on: Math.random() < 0.72, b: b.idx, morph: rnd(0.15, 0.85), fuse: Math.random() < 0.6 ? rnd(0.2, 1) : 0, ring: Math.random() < 0.28 ? rnd(0.1, 0.6) : 0, shift: pick([0, 0, 0, 0, 12, -12, 7, -5, 5, -7, 19, 24]) };
    applySetup(snap);
    rollFx();
    refreshFxStrip();
    for (let i = 0; i < 6; i++) surfHits[i] = 1;
    spawnWavefront(1.3);
    const die = document.getElementById('s3Dice');
    if (die) {
      const face = 1 + Math.floor(Math.random() * 6);
      die.dataset.face = String(face);
      die.classList.remove('rolling');
      void die.offsetWidth;
      die.classList.add('rolling');
      renderDieFace(die, face);
    }
    const undo = document.getElementById('s3Undo');
    if (undo) undo.disabled = !diceHistory.length;
  }

  function renderDieFace(die, face) {
    const P6 = { 1: [[12, 12]], 2: [[7, 7], [17, 17]], 3: [[7, 7], [12, 12], [17, 17]], 4: [[7, 7], [17, 7], [7, 17], [17, 17]], 5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]], 6: [[7, 6.5], [17, 6.5], [7, 12], [17, 12], [7, 17.5], [17, 17.5]] };
    const pips = P6[face].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.9"/>`).join('');
    die.innerHTML = `<svg viewBox="0 0 24 24" width="30" height="30"><defs><linearGradient id="s3dg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f472b6"/><stop offset=".35" stop-color="#fbbf24"/><stop offset=".65" stop-color="#34d399"/><stop offset="1" stop-color="#60a5fa"/></linearGradient></defs><rect x="2" y="2" width="20" height="20" rx="5" fill="rgba(6,10,22,.85)" stroke="url(#s3dg)" stroke-width="1.8"/><g fill="#f8fafc">${pips}</g></svg>`;
  }

  function undoDice() {
    const snap = diceHistory.pop();
    if (snap) applySetup(snap);
    const undo = document.getElementById('s3Undo');
    if (undo) undo.disabled = !diceHistory.length;
  }

  function buildFxStrip() {
    const host = document.getElementById('s3FxStrip');
    if (!host) return;
    host.innerHTML = '';
    for (const f of FX_SLOTS) {
      const b = document.createElement('button');
      b.className = 's3-fx';
      b.dataset.slot = String(f.slot);
      b.title = f.name;
      b.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18"><path d="${f.icon}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg><i></i>`;
      b.addEventListener('click', () => {
        const A = api();
        if (!A) return;
        A.setBypass(f.slot, !A.STATE.bypass[f.slot]);
        refreshFxStrip();
      });
      host.appendChild(b);
    }
    refreshFxStrip();
    setInterval(refreshFxStrip, 700);
  }
  function refreshFxStrip() {
    const A = api();
    if (!A) return;
    document.querySelectorAll('#s3FxStrip .s3-fx').forEach((b) => b.classList.toggle('on', !A.STATE.bypass[Number(b.dataset.slot)]));
  }

  window.VRIL_STAGE3D = {
    state: STAGE_STATE,
    pulse: (strength = 1.0) => spawnWavefront(strength),
    handles: () => projectedHandles,
  };

  // ==================== 3D KEYBOARD INSTRUMENTS ====================
  // The plate art for pianos and keyboards is a fixed 3/4 view that fights the room's
  // perspective, so these are built as real 3D models (painter-sorted, key-lit faces).
  // Local frame: x = the player's forward (into the instrument), y = player's left, z up.
  // The yaw arrow points to the player's right: the side a grand's open lid projects to.

  const KEYBOARD_MODELS = {
    concert_grand: { kind: 'grand', L: 2.74, W: 1.57, rimLo: 0.6, rimHi: 0.95, caseRGB: [16, 16, 20], spec: 0.9, plate: [176, 132, 58], lid: 0.62, bent: 0.7, ac: 0.85 },
    fortepiano: { kind: 'grand', L: 2.2, W: 1.0, rimLo: 0.66, rimHi: 0.9, caseRGB: [92, 52, 28], spec: 0.45, plate: [196, 160, 112], lid: 0.55, bent: 0.55, reverse: true, slim: true, ac: 0.8 },
    harpsichord: { kind: 'grand', L: 2.3, W: 0.92, rimLo: 0.68, rimHi: 0.94, caseRGB: [22, 58, 40], spec: 0.5, plate: [208, 178, 122], lid: 0.68, bent: 0.42, reverse: true, manuals: 2, trim: [196, 160, 72], ac: 0.82 },
    felt_upright: { kind: 'upright', caseRGB: [70, 38, 22], spec: 0.35, ac: 0.9 },
    honky_tonk: { kind: 'upright', caseRGB: [104, 70, 40], spec: 0.2, ac: 0.9 },
    rhodes: { kind: 'ep', caseRGB: [24, 24, 28], top: [150, 152, 158], spec: 0.25, legs: 4, ac: 0.75 },
    wurlitzer: { kind: 'ep', caseRGB: [58, 52, 48], top: [58, 52, 48], spec: 0.4, legs: 2, ac: 0.75 },
    dream_ep: { kind: 'ep', caseRGB: [228, 224, 214], top: [236, 232, 224], spec: 0.6, legs: 4, glow: true, ac: 0.75 },
    clavinet: { kind: 'ep', caseRGB: [26, 24, 24], top: [120, 78, 44], spec: 0.3, legs: 4, ac: 0.75 },
  };

  const modelCache = new Map();

  function box(out, x0, x1, y0, y1, z0, z1, rgb, spec = 0.2, opts = {}) {
    const f = (pts, extra) => out.push(Object.assign({ pts, rgb, spec }, opts, extra || {}));
    f([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], opts.top ? { post: opts.top } : null);
    f([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]);
    f([[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]]);
    f([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]]);
    f([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]);
    if (opts.bottom) f([[x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]]);
  }

  function grandOutline(M) {
    const { L, W, bent } = M;
    const x0 = -L / 2;
    const x1 = L / 2;
    const yL = W / 2;
    const yR = -W / 2;
    const pts = [[x0, yL], [x1 - 0.22, yL]];
    for (let i = 1; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      pts.push([x1 - 0.22 + Math.sin(a) * 0.22, yL - 0.22 + Math.cos(a) * 0.22]);
    }
    // bentside: S-curve from the tail back to the treble cheek
    const xa = x1;
    const ya = yL - 0.3 - (1 - bent) * W * 0.25;
    const xb = x0 + L * 0.3;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const x = xa + (xb - xa) * t;
      const s = (1 - Math.cos(Math.PI * t)) / 2;
      const y = ya + (yR - ya) * (bent * s + (1 - bent) * t);
      pts.push([x, y]);
    }
    pts.push([x0, yR]);
    return pts;
  }

  function outlineMaxX(outline, y) {
    let best = -Infinity;
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % outline.length];
      if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1]) {
        const t = (y - a[1]) / (b[1] - a[1]);
        best = Math.max(best, a[0] + (b[0] - a[0]) * t);
      }
    }
    return best;
  }

  function keysPost(x0, x1, y0, y1, z, lo, hi, reverse) {
    // draws the keyboard on a keybed top face; called with a local->screen projector
    return (Pl) => {
      const isBlack = (n) => [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12);
      let whites = 0;
      for (let n = lo; n <= hi; n++) if (!isBlack(n)) whites++;
      const kw = (y1 - y0) / Math.max(1, whites);
      const natural = reverse ? 'rgba(24,20,18,1)' : 'rgba(236,230,214,1)';
      const sharp = reverse ? 'rgba(232,224,204,1)' : 'rgba(18,18,22,1)';
      const quad = (xa, xb, ya, yb, zz) => {
        const p = [Pl(xa, ya, zz), Pl(xb, ya, zz), Pl(xb, yb, zz), Pl(xa, yb, zz)];
        ctx.beginPath();
        p.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
        ctx.closePath();
      };
      quad(x0, x1, y0, y1, z);
      ctx.fillStyle = natural;
      ctx.fill();
      // white-key gaps
      ctx.beginPath();
      let w = 0;
      for (let n = lo; n <= hi; n++) {
        if (isBlack(n)) continue;
        const y = y1 - w * kw;
        const a = Pl(x0, y, z);
        const b = Pl(x1, y, z);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        w++;
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      // sharps + the sounding key
      w = 0;
      const act = STAGE_STATE.activeNote;
      for (let n = lo; n <= hi; n++) {
        if (isBlack(n)) {
          const yc = y1 - w * kw;
          quad(x0 + (x1 - x0) * 0.38, x1, yc - kw * 0.3, yc + kw * 0.3, z + 0.012);
          ctx.fillStyle = sharp;
          ctx.fill();
          if (n === act) {
            ctx.fillStyle = hsla(F.hue, 95, 62, 0.9);
            ctx.fill();
          }
        } else {
          if (n === act) {
            quad(x0, x1, y1 - (w + 1) * kw, y1 - w * kw, z + 0.004);
            ctx.fillStyle = hsla(F.hue, 95, 62, 0.85);
            ctx.fill();
          }
          w++;
        }
      }
    };
  }

  function buildKeyboardModel(id, M, inst) {
    const out = [];
    const lo = inst.lo;
    const hi = inst.hi;
    if (M.kind === 'grand') {
      const { L, W, rimLo, rimHi } = M;
      const outline = grandOutline(M);
      const n = outline.length;
      const shade = M.caseRGB;
      for (let i = 0; i < n; i++) {
        const a = outline[i];
        const b = outline[(i + 1) % n];
        if (i === n - 1) continue; // keyboard side is open
        out.push({ pts: [[a[0], a[1], rimLo], [b[0], b[1], rimLo], [b[0], b[1], rimHi], [a[0], a[1], rimHi]], rgb: shade, spec: M.spec, edge: true, rimN: [b[1] - a[1], a[0] - b[0]] });
      }
      out.push({ pts: outline.map((p) => [p[0], p[1], rimLo]), rgb: shade.map((c) => c * 0.6), spec: 0.1, group: 0 });
      // soundboard / iron frame with strings
      const zi = rimHi - 0.1;
      const inner = outline.map((p) => [p[0] * 0.96 + 0.04, p[1] * 0.94, zi]);
      out.push({
        group: 1,
        pts: inner,
        rgb: M.plate,
        spec: 0.35,
        post: (Pl) => {
          ctx.beginPath();
          const x0 = -L / 2 + 0.32;
          for (let y = -W / 2 + 0.08; y < W / 2 - 0.06; y += W / 26) {
            const xe = outlineMaxX(outline, y) * 0.96 - 0.06;
            if (!(xe > x0)) continue;
            const a = Pl(x0, y * 0.94, zi + 0.01);
            const b = Pl(xe, y * 0.94, zi + 0.01);
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
          }
          ctx.strokeStyle = 'rgba(235, 225, 200, 0.55)';
          ctx.lineWidth = 0.6;
          ctx.stroke();
        },
      });
      if (M.trim) {
        for (let i = 0; i < n - 1; i++) {
          const a = outline[i];
          const b = outline[i + 1];
          out.push({ line: [[a[0], a[1], rimHi], [b[0], b[1], rimHi]], rgb: M.trim, w: 1.4, group: 2 });
        }
      }
      // open lid hinged on the spine (straight left side), raised over the bentside
      const th = M.lid;
      const hingeY = W / 2;
      const lidPts = outline
        .map((p, i) => (i === 0 || i === n - 1 ? [-L / 2 + 0.38, p[1]] : p))
        .filter((p) => p[0] >= -L / 2 + 0.38)
        .map((p) => {
          const dy = p[1] - hingeY;
          return [p[0], hingeY + dy * Math.cos(th), rimHi + 0.02 - dy * Math.sin(th)];
        });
      out.push({ pts: lidPts, rgb: shade.map((c) => c * 1.15 + 6), spec: M.spec, edge: true, sheen: true });
      // prop stick
      const px = L * 0.08;
      let py = -W * 0.3;
      let bestDx = Infinity;
      outline.forEach((p, i) => {
        if (i > 7 && Math.abs(p[0] - px) < bestDx) {
          bestDx = Math.abs(p[0] - px);
          py = p[1] + 0.04;
        }
      });
      const dyp = py - hingeY;
      out.push({ line: [[px, py, rimHi], [px, hingeY + dyp * Math.cos(th) * 0.97, rimHi + 0.02 - dyp * Math.sin(th) * 0.97]], rgb: [40, 34, 30], w: 2 });
      // keyboard
      const kx0 = -L / 2 - 0.17;
      const kx1 = -L / 2 + 0.02;
      const kh = M.manuals === 2 ? 0.66 : 0.7;
      const half = Math.min(W / 2 - 0.1, 0.64);
      box(out, kx0, kx1, -half, half, kh - 0.07, kh - 0.01, shade, M.spec);
      box(out, kx0, kx1, -half, half, kh - 0.01, kh + 0.02, [30, 26, 22], 0.1, { top: keysPost(kx0, kx1, -half, half, kh + 0.021, lo, hi, M.reverse) });
      if (M.manuals === 2) {
        box(out, kx0 + 0.07, kx1, -half, half, kh + 0.02, kh + 0.075, [30, 26, 22], 0.1, { top: keysPost(kx0 + 0.07, kx1, -half, half, kh + 0.076, lo, hi, M.reverse) });
      }
      box(out, kx0, kx1, half, W / 2, kh - 0.07, kh + 0.08, shade, M.spec);
      box(out, kx0, kx1, -W / 2, -half, kh - 0.07, kh + 0.08, shade, M.spec);
      // fallboard + music desk
      box(out, kx1, kx1 + 0.12, -half, half, rimHi - 0.04, rimHi + 0.02, shade, M.spec);
      out.push({ pts: [[kx1 + 0.2, -0.42, rimHi + 0.02], [kx1 + 0.2, 0.42, rimHi + 0.02], [kx1 + 0.12, 0.42, rimHi + 0.3], [kx1 + 0.12, -0.42, rimHi + 0.3]], rgb: shade.map((c) => c * 1.2 + 4), spec: M.spec, edge: true });
      // legs, lyre, pedals
      const lw = M.slim ? 0.045 : 0.08;
      const legs = [[-L / 2 + 0.12, W / 2 - 0.1], [-L / 2 + 0.12, -W / 2 + 0.12], [L / 2 - 0.4, W / 2 - 0.3]];
      for (const [x, y] of legs) {
        box(out, x - lw, x + lw, y - lw, y + lw, 0.05, rimLo, shade, M.spec, { group: 0 });
        box(out, x - lw * 0.8, x + lw * 0.8, y - lw * 0.8, y + lw * 0.8, 0, 0.05, [180, 140, 60], 0.8, { group: 0 });
      }
      if (!M.manuals) {
        box(out, -L / 2 + 0.16, -L / 2 + 0.22, -0.09, 0.09, 0.06, rimLo, shade, M.spec, { group: 0 });
        box(out, -L / 2 + 0.06, -L / 2 + 0.26, -0.11, 0.11, 0.04, 0.08, shade, M.spec, { group: 0 });
        for (const y of [-0.06, 0, 0.06]) box(out, -L / 2 + 0.0, -L / 2 + 0.08, y - 0.015, y + 0.015, 0.05, 0.065, [200, 160, 70], 0.9, { group: 0 });
      }
      return { faces: out, footprint: outline, ac: M.ac };
    }
    if (M.kind === 'upright') {
      const c = M.caseRGB;
      box(out, -0.12, 0.34, -0.76, 0.76, 0.06, 1.28, c, M.spec, { bottom: false });
      box(out, -0.16, 0.36, -0.78, 0.78, 1.28, 1.32, c.map((v) => v * 1.1), M.spec);
      // front panels
      out.push({ pts: [[-0.121, -0.62, 0.84], [-0.121, 0.62, 0.84], [-0.121, 0.62, 1.2], [-0.121, -0.62, 1.2]], rgb: c.map((v) => v * 1.25 + 6), spec: M.spec, edge: true });
      out.push({ pts: [[-0.121, -0.6, 0.12], [-0.121, 0.6, 0.12], [-0.121, 0.6, 0.6], [-0.121, -0.6, 0.6]], rgb: c.map((v) => v * 1.2 + 4), spec: M.spec, edge: true });
      box(out, -0.42, -0.12, -0.66, 0.66, 0.66, 0.71, c, M.spec);
      box(out, -0.42, -0.12, -0.64, 0.64, 0.71, 0.73, [30, 26, 22], 0.1, { top: keysPost(-0.42, -0.14, -0.64, 0.64, 0.731, lo, hi, false) });
      box(out, -0.44, -0.12, 0.64, 0.76, 0.06, 0.8, c, M.spec);
      box(out, -0.44, -0.12, -0.76, -0.64, 0.06, 0.8, c, M.spec);
      box(out, -0.34, -0.12, 0.66, 0.74, 0, 0.06, c, M.spec);
      box(out, -0.34, -0.12, -0.74, -0.66, 0, 0.06, c, M.spec);
      for (const y of [-0.05, 0.05]) box(out, -0.24, -0.16, y - 0.015, y + 0.015, 0.05, 0.065, [200, 160, 70], 0.9);
      return { faces: out, footprint: [[-0.44, -0.78], [0.36, -0.78], [0.36, 0.78], [-0.44, 0.78]], ac: M.ac };
    }
    // stage electric pianos and clavinet
    const c = M.caseRGB;
    const hw = 0.6;
    box(out, -0.06, 0.28, -hw, hw, 0.64, 0.86, c, M.spec, { bottom: true });
    box(out, -0.3, -0.06, -hw, hw, 0.64, 0.76, c, M.spec, { bottom: true });
    out.push({ pts: [[-0.06, -hw, 0.861], [0.28, -hw, 0.861], [0.28, hw, 0.861], [-0.06, hw, 0.861]], rgb: M.top, spec: M.spec + 0.2, edge: true });
    box(out, -0.3, -0.07, -hw + 0.05, hw - 0.05, 0.76, 0.78, [30, 26, 22], 0.1, { top: keysPost(-0.3, -0.08, -hw + 0.05, hw - 0.05, 0.781, lo, hi, false) });
    if (M.glow) out.push({ line: [[-0.059, -hw + 0.05, 0.84], [-0.059, hw - 0.05, 0.84]], rgb: [190, 140, 255], w: 2, glow: true });
    const legs = M.legs === 2 ? [[0.02, hw - 0.08], [0.02, -hw + 0.08]] : [[-0.22, hw - 0.06], [-0.22, -hw + 0.06], [0.2, hw - 0.06], [0.2, -hw + 0.06]];
    for (const [x, y] of legs) box(out, x - 0.014, x + 0.014, y - 0.014, y + 0.014, 0, 0.64, [190, 196, 206], 0.9);
    return { faces: out, footprint: [[-0.3, -hw], [0.28, -hw], [0.28, hw], [-0.3, hw]], ac: M.ac };
  }

  function keyboardModel(inst) {
    const M = KEYBOARD_MODELS[inst.id];
    if (!M) return null;
    if (!modelCache.has(inst.id)) modelCache.set(inst.id, buildKeyboardModel(inst.id, M, inst));
    return modelCache.get(inst.id);
  }

  function renderModelFaces(model, toWorld, mirror) {
    const S = STAGE_STATE;
    // local x/y axes in world (for rim normals)
    const o = toWorld([0, 0, 0]);
    const ax = toWorld([1, 0, 0]);
    const ay = toWorld([0, 1, 0]);
    const rot = [ax[0] - o[0], ax[1] - o[1], ay[0] - o[0], ay[1] - o[1]];
    const rig = keyRig();
    const items = [];
    for (const f of model.faces) {
      const wp = (f.line || f.pts).map((p) => {
        const w = toWorld(p);
        if (mirror) w[2] = -w[2];
        return w;
      });
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const p of wp) {
        cx += p[0];
        cy += p[1];
        cz += p[2];
      }
      cx /= wp.length;
      cy /= wp.length;
      cz /= wp.length;
      let group = f.group === undefined ? 3 : f.group;
      if (f.rimN) {
        // grand rim: walls facing away from the camera go under the soundboard, facing ones over it
        const nx = f.rimN[0] * rot[0] + f.rimN[1] * rot[2];
        const ny = f.rimN[0] * rot[1] + f.rimN[1] * rot[3];
        group = nx * (F.cam.x - cx) + ny * (F.cam.y - cy) > 0 ? 2 : 0;
      }
      items.push({ f, wp, c: [cx, cy, cz], g: group, d: Math.hypot(F.cam.x - cx, F.cam.y - cy, F.cam.z - cz) });
    }
    items.sort((a, b) => a.g - b.g || b.d - a.d);
    for (const it of items) {
      const { f, wp, c } = it;
      if (f.line) {
        const a = P(...wp[0]);
        const b = P(...wp[1]);
        ctx.save();
        if (f.glow) ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = `rgb(${f.rgb.join(',')})`;
        ctx.lineWidth = f.w;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
        continue;
      }
      // shading: Lambert from the key light + Blinn highlight, two-sided
      const u = [wp[1][0] - wp[0][0], wp[1][1] - wp[0][1], wp[1][2] - wp[0][2]];
      const v = [wp[2][0] - wp[0][0], wp[2][1] - wp[0][1], wp[2][2] - wp[0][2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const nl = Math.hypot(...n) || 1;
      n = n.map((q) => q / nl);
      const V = [F.cam.x - c[0], F.cam.y - c[1], F.cam.z - c[2]];
      const vl = Math.hypot(...V) || 1;
      if (n[0] * V[0] + n[1] * V[1] + n[2] * V[2] < 0) n = n.map((q) => -q);
      const Lv = [rig.A[0] - c[0], rig.A[1] - c[1], rig.A[2] * (mirror ? -1 : 1) - c[2]];
      const ll = Math.hypot(...Lv) || 1;
      const lam = Math.max(0, (n[0] * Lv[0] + n[1] * Lv[1] + n[2] * Lv[2]) / ll);
      const H = [Lv[0] / ll + V[0] / vl, Lv[1] / ll + V[1] / vl, Lv[2] / ll + V[2] / vl];
      const hl = Math.hypot(...H) || 1;
      const sp = Math.pow(Math.max(0, (n[0] * H[0] + n[1] * H[1] + n[2] * H[2]) / hl), 36) * (f.spec || 0);
      const up = Math.max(0, n[2]) * 0.18;
      const k = 0.34 + 0.72 * lam + up + S.energy * 0.4;
      const col = f.rgb.map((q) => Math.min(255, Math.round(q * k + 255 * sp * 0.35)));
      if (!pathPts(wp)) continue;
      ctx.fillStyle = `rgb(${col.join(',')})`;
      ctx.fill();
      if (f.sheen) {
        // lacquer: a soft diagonal highlight band instead of a flat grey sheet
        const pp = wp.map((q) => P(...q));
        let a = pp[0];
        let b = pp[0];
        let dm = 0;
        for (const q of pp) {
          const dd = Math.hypot(q.x - pp[0].x, q.y - pp[0].y);
          if (dd > dm) {
            dm = dd;
            b = q;
          }
        }
        const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        const hi = Math.min(0.3, 0.08 + lam * 0.22) * (f.spec || 0.5);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.42, `rgba(255,255,255,${(hi * 0.4).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(255,255,255,${hi.toFixed(3)})`);
        g.addColorStop(0.68, `rgba(255,255,255,${(hi * 0.3).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fill();
      }
      if (f.edge) {
        ctx.strokeStyle = 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
      if (f.post && !mirror) f.post((x, y, z) => P(...toWorld([x, y, z])));
    }
  }

  function drawYawRing(S, ringR) {
    const fx = Math.cos(S.yaw);
    const fy = Math.sin(S.yaw);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.setLineDash([3, 5]);
    strokePts(circlePts(S.sx, S.sy, 0.02, ringR, 'z', 64), 'rgba(94, 234, 212, 0.4)', 1.1, true);
    ctx.setLineDash([]);
    const arc = [];
    for (let i = -8; i <= 8; i++) {
      const a = S.yaw + (i / 8) * 0.55;
      arc.push([S.sx + Math.cos(a) * ringR, S.sy + Math.sin(a) * ringR, 0.02]);
    }
    strokePts(arc, 'rgba(94, 234, 212, 0.25)', 6);
    strokePts(arc, 'rgba(153, 246, 228, 0.95)', 1.8);
    ctx.restore();
    const pYaw = P(S.sx + fx * ringR * 1.16, S.sy + fy * ringR * 1.16, 0.04);
    projectedHandles.yaw = { x: pYaw.x, y: pYaw.y, r: 16 };
  }

  function drawKeyboardModel(E, model) {
    const S = STAGE_STATE;
    const inst = S.instrument;
    const sc = presence();
    let z0 = S.sz - model.ac;
    if (z0 < 0.06) z0 = 0;
    const cy = Math.cos(S.yaw);
    const sy = Math.sin(S.yaw);
    const ex = [-sy, cy];
    const ey = [-cy, -sy];
    const toWorld = (p) => [S.sx + (p[0] * ex[0] + p[1] * ey[0]) * sc, S.sy + (p[0] * ex[1] + p[1] * ey[1]) * sc, z0 + p[2] * sc];
    const sp = SPACE[S.material] || SPACE[0];
    const foot = model.footprint.map((p) => toWorld([p[0], p[1], 0]));
    let rx = 0;
    for (const p of model.footprint) rx = Math.max(rx, Math.hypot(p[0], p[1]));
    rx *= sc;
    // reflection, shadow, riser
    if (sp.refl > 0.05) {
      ctx.save();
      pathPts(F.surfs[0].quad);
      ctx.clip();
      ctx.globalAlpha = Math.min(0.45, sp.refl * 1.4);
      renderModelFaces(model, toWorld, true);
      ctx.restore();
    }
    ctx.save();
    if (pathPts(foot.map((p) => [p[0], p[1], 0.004]))) {
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.fill();
    }
    ctx.restore();
    floorShadow(S.sx, S.sy, rx * 0.9, 0.45);
    drawYawRing(S, Math.max(0.9, Math.min(2.6, rx * 1.05)));
    if (z0 > 0) {
      const xs = foot.map((p) => p[0]);
      const ys = foot.map((p) => p[1]);
      const bx = (Math.max(...xs) - Math.min(...xs)) / 2 + 0.1;
      const by = (Math.max(...ys) - Math.min(...ys)) / 2 + 0.1;
      drawRiser((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, bx, by, z0, F.hue);
    }
    // aura
    const pS = P(S.sx, S.sy, S.sz);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const ar = Math.max(8, (0.9 + E * 2 + S.peakFlash * 0.4) * pS.scale);
    const ag = ctx.createRadialGradient(pS.x, pS.y, 0, pS.x, pS.y, ar);
    ag.addColorStop(0, hsla(F.hue, 95, 65, Math.min(0.45, 0.06 + E * 0.8 + S.peakFlash * 0.1)));
    ag.addColorStop(1, hsla(F.hue, 95, 55, 0));
    ctx.fillStyle = ag;
    ctx.beginPath();
    ctx.arc(pS.x, pS.y, ar, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    renderModelFaces(model, toWorld, false);
    const top = P(S.sx, S.sy, z0 + 1.3 * sc);
    const pB = P(S.sx, S.sy, z0);
    projectedHandles.src = { x: (pB.x + top.x) / 2, y: (pB.y + top.y) / 2, r: Math.max(30, Math.min(110, Math.abs(pB.y - top.y) * 0.7)) };
    if (!ghostPass) instLabel(forgeLabel(inst), top.x, top.y - 18, F.hue);
  }

  // ==================== INTERACTIVE 3D POINTER CONTROLS ====================

  function bindCanvasInteraction() {
    if (!canvas) return;
    const hit = (x, y, h) => Math.hypot(x - h.x, y - h.y) <= h.r;

    canvas.addEventListener('pointerdown', (e) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const sid = surfAt(x, y);
      if (sid >= 0) {
        if (pickerSid === sid) closePicker();
        else openPicker(sid, x, y);
        return;
      }
      closePicker();
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');

      if (hit(x, y, projectedHandles.yaw)) {
        dragMode = 'yaw';
        dragStart = { x, y, valA: STAGE_STATE.yaw, valB: 0 };
      } else if (hit(x, y, projectedHandles.src)) {
        dragMode = e.shiftKey ? 'sourceZ' : 'source';
        dragStart = { x, y, valA: STAGE_STATE.sx, valB: e.shiftKey ? STAGE_STATE.sz : STAGE_STATE.sy };
      } else if (hit(x, y, projectedHandles.mic)) {
        dragMode = 'mic';
        dragStart = { x, y, valA: STAGE_STATE.mx, valB: STAGE_STATE.my };
      } else {
        dragMode = 'orbit';
        dragStart = { x, y, valA: STAGE_STATE.targetCamYaw, valB: STAGE_STATE.targetCamPitch };
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (!dragMode) {
        hoverSurf = surfAt(x, y);
        const onHandle = hoverSurf >= 0 || hit(x, y, projectedHandles.src) || hit(x, y, projectedHandles.mic) || hit(x, y, projectedHandles.yaw);
        canvas.style.cursor = onHandle ? 'pointer' : '';
        return;
      }
      const dx = x - dragStart.x;
      const dy = y - dragStart.y;

      if (dragMode === 'orbit') {
        STAGE_STATE.targetCamYaw = dragStart.valA + dx * 0.008;
        STAGE_STATE.targetCamPitch = Math.max(0.08, Math.min(1.42, dragStart.valB + dy * 0.007));
      } else if (dragMode === 'yaw') {
        STAGE_STATE.yaw = dragStart.valA + dx * 0.018;
        syncStageToWasm();
      } else if (dragMode === 'sourceZ') {
        STAGE_STATE.sz = Math.max(0.25, Math.min(STAGE_STATE.height - 0.5, dragStart.valB - dy * 0.015));
        syncStageToWasm();
      } else if (dragMode === 'source' || dragMode === 'mic') {
        // Screen-space horizontal/vertical mapped cleanly into camera-aligned floor axes
        const cy = Math.cos(STAGE_STATE.camYaw);
        const sy = Math.sin(STAGE_STATE.camYaw);
        const step = 0.025 * ((STAGE_STATE.camDist * camScale()) / 20);
        const wx = (dx * cy + dy * sy) * step;
        const wy = (-dx * sy + dy * cy) * step;
        const hw = STAGE_STATE.width * 0.5 - 0.45;
        if (dragMode === 'source') {
          STAGE_STATE.sx = Math.max(0.45, Math.min(STAGE_STATE.depth - 0.45, dragStart.valA + wx));
          STAGE_STATE.sy = Math.max(-hw, Math.min(hw, dragStart.valB + wy));
        } else {
          STAGE_STATE.mx = Math.max(0.45, Math.min(STAGE_STATE.depth - 0.45, dragStart.valA + wx));
          STAGE_STATE.my = Math.max(-hw, Math.min(hw, dragStart.valB + wy));
        }
        syncStageToWasm();
      }
    });

    const endDrag = () => {
      dragMode = null;
      canvas.classList.remove('dragging');
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('dblclick', (e) => {
      const rect = canvas.getBoundingClientRect();
      const q = screenToFloor(e.clientX - rect.left, e.clientY - rect.top);
      if (!q) return;
      const hw = STAGE_STATE.width * 0.5 - 0.45;
      const tx = Math.max(0.45, Math.min(STAGE_STATE.depth - 0.45, q[0]));
      const ty = Math.max(-hw, Math.min(hw, q[1]));
      if (e.shiftKey) { STAGE_STATE.sx = tx; STAGE_STATE.sy = ty; } else { STAGE_STATE.mx = tx; STAGE_STATE.my = ty; }
      syncStageToWasm();
      spawnWavefront(0.6);
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        STAGE_STATE.targetCamDist = Math.max(4.5, Math.min(48.0, STAGE_STATE.targetCamDist + e.deltaY * 0.015));
      },
      { passive: false }
    );
  }

  // ==================== BUILD CONTROLS & KEYBOARD ====================

  function buildUi() {
    STAGE_STATE.sz = naturalSourceHeight(STAGE_STATE.instrument);
    canvas = document.getElementById('stage3dCanvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    bindCanvasInteraction();

    // Populate grouped PMS instrument dropdown
    const sel = document.getElementById('stage3dInstSelect');
    if (sel) {
      const fams = [...new Set(PMS_CATALOG.map((i) => i.fam))];
      sel.innerHTML = '';
      for (const fam of fams) {
        const grp = document.createElement('optgroup');
        grp.label = fam;
        for (const item of PMS_CATALOG.filter((i) => i.fam === fam)) {
          const opt = document.createElement('option');
          opt.value = String(item.idx);
          opt.textContent = item.name;
          if (item.idx === STAGE_STATE.instrument.idx) opt.selected = true;
          grp.appendChild(opt);
        }
        sel.appendChild(grp);
      }
      sel.addEventListener('change', () => {
        const idx = Number(sel.value);
        const found = PMS_CATALOG.find((i) => i.idx === idx);
        if (!found) return;
        STAGE_STATE.instrument = found;
        STAGE_STATE.endpin = found.endpin;
        STAGE_STATE.sz = naturalSourceHeight(found);
        const ep = document.getElementById('stage3dEndpin');
        if (ep) {
          ep.value = String(found.endpin);
          const lbl = document.getElementById('stage3dEndpinVal');
          if (lbl) lbl.textContent = `${Math.round(found.endpin * 100)}%`;
        }
        ensurePmsAudioReady().then((ok) => {
          if (!ok) return;
          send({ type: 'pmsProgram', index: found.idx });
          syncStageToWasm();
          setStatusPill(`LIVE · ${found.name}`, true);
          spawnWavefront(0.9);
        });
      });
    }

    // Audition & Enable Stage buttons
    const audBtn = document.getElementById('stage3dAuditionBtn');
    if (audBtn) audBtn.addEventListener('click', toggleAudition);

    const enBtn = document.getElementById('stage3dEnableBtn');
    if (enBtn) {
      enBtn.addEventListener('click', () => {
        STAGE_STATE.enabled = !STAGE_STATE.enabled;
        enBtn.classList.toggle('active', STAGE_STATE.enabled);
        enBtn.textContent = STAGE_STATE.enabled ? '3D STAGE: ON' : '3D STAGE: BYPASS';
        syncStageToWasm();
      });
    }

    // Camera preset buttons
    const camPresets = {
      iso: { yaw: -0.62, pitch: 0.44, dist: 20.5 },
      top: { yaw: -Math.PI * 0.5, pitch: 1.38, dist: 25.0 },
      stage: { yaw: -0.15, pitch: 0.22, dist: 16.0 },
      mic: { yaw: 0.0, pitch: 0.18, dist: 13.5 },
    };
    document.querySelectorAll('.stage3d-cam-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.stage3d-cam-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const p = camPresets[btn.dataset.cam];
        if (p) {
          STAGE_STATE.targetCamYaw = p.yaw;
          STAGE_STATE.targetCamPitch = p.pitch;
          STAGE_STATE.targetCamDist = p.dist;
        }
      });
    });

    // Room Material pills
    const matWrap = document.getElementById('stage3dMaterialPills');
    if (matWrap) {
      matWrap.innerHTML = '';
      const GLYPHS = {
        hall: 'M2 14h18 M3 14V7l8-4 8 4v7 M7 14V9 M11 14V8 M15 14V9',
        chamber: 'M3 14V5h16v9 M3 5c3 3 5 3 8 0 3 3 5 3 8 0',
        cathedral: 'M2 14V8l4-4 4 4v6 M12 14V6l3-4 3 4v8 M6 14v-3 M15 14v-4',
        studio: 'M3 4h16v10H3z M6 7h4v4H6z M12 7h4v4h-4z',
        booth: 'M5 3h12v11H5z M5 3l3 3 3-3 3 3 3-3',
        atrium: 'M2 14V7a9 5 0 0118 0v7 M6 14V5 M11 14V3 M16 14V5',
        garage: 'M2 5h18 M2 9h18 M2 14h18 M6 5v9 M16 5v9',
        bath: 'M3 9h16v2a5 5 0 01-5 4H8a5 5 0 01-5-4z M5 9V4h3',
        tank: 'M5 3h12v12H5z M5 6h12 M5 12h12 M11 3v12',
        cave: 'M1 14c2-8 5-11 10-11s8 3 10 11 M7 14c1-3 3-5 4-5s3 2 4 5',
        field: 'M1 14h20 M4 14l2-5 2 5 M14 14l3-7 3 7 M10 4m-1.5 0a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0',
        tunnel: 'M2 14V8a9 6 0 0118 0v6 M7 14V10a4 3 0 018 0v4',
      };
      ROOM_MATERIALS.forEach((m) => {
        const b = document.createElement('button');
        b.className = 'stage3d-chip s3-room' + (m.idx === STAGE_STATE.material ? ' active' : '');
        b.dataset.idx = String(m.idx);
        b.style.setProperty('--room', m.accentHex);
        b.title = `${m.name} · ${m.dims[0]}×${m.dims[1]}×${m.dims[2]} m`;
        b.innerHTML = `<svg viewBox="0 0 22 16" width="22" height="16"><path d="${GLYPHS[m.glyph]}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${m.name}</span>`;
        b.addEventListener('click', () => {
          STAGE_STATE.material = m.idx;
          STAGE_STATE.width = m.dims[0];
          STAGE_STATE.depth = m.dims[1];
          STAGE_STATE.height = m.dims[2];
          STAGE_STATE.surf = [...m.surf];
          STAGE_STATE.bounce = 1;
          const bo = document.getElementById('stage3dBounce');
          if (bo) { bo.value = '1'; bo.dispatchEvent(new Event('input')); }
          STAGE_STATE.sx = Math.min(STAGE_STATE.sx, m.dims[1] * 0.3);
          STAGE_STATE.mx = Math.min(Math.max(STAGE_STATE.mx, STAGE_STATE.sx + 1.2), m.dims[1] * 0.65);
          const hw = m.dims[0] * 0.5 - 0.45;
          STAGE_STATE.sy = Math.max(-hw, Math.min(hw, STAGE_STATE.sy));
          STAGE_STATE.my = Math.max(-hw, Math.min(hw, STAGE_STATE.my));
          STAGE_STATE.mz = Math.min(STAGE_STATE.mz, m.dims[2] - 0.3);
          for (let i = 0; i < 6; i++) surfHits[i] = 1;
          matWrap.querySelectorAll('.stage3d-chip').forEach((c) => c.classList.remove('active'));
          b.classList.add('active');
          updateRoomSliders();
          syncStageToWasm();
          spawnWavefront(0.75);
        });
        matWrap.appendChild(b);
      });
    }

    // Mic Array pills
    const micWrap = document.getElementById('stage3dMicPills');
    if (micWrap) {
      micWrap.innerHTML = '';
      MIC_ARRAYS.forEach((m) => {
        const b = document.createElement('button');
        b.className = 'stage3d-chip' + (m.idx === STAGE_STATE.micKind ? ' active' : '');
        b.textContent = m.name;
        b.addEventListener('click', () => {
          STAGE_STATE.micKind = m.idx;
          micWrap.querySelectorAll('.stage3d-chip').forEach((c) => c.classList.remove('active'));
          b.classList.add('active');
          syncStageToWasm();
        });
        micWrap.appendChild(b);
      });
    }

    // Bind sliders
    const bindRange = (id, valId, fmt, onChange) => {
      const el = document.getElementById(id);
      const out = document.getElementById(valId);
      if (!el) return;
      const apply = () => {
        const v = Number(el.value);
        if (out) out.textContent = fmt(v);
        onChange(v);
      };
      el.addEventListener('input', apply);
      apply();
    };

    const clampPoses = () => {
      const S = STAGE_STATE;
      const hw = S.width * 0.5 - 0.45;
      S.sx = Math.min(S.sx, S.depth - 0.45);
      S.mx = Math.min(S.mx, S.depth - 0.45);
      S.sy = Math.max(-hw, Math.min(hw, S.sy));
      S.my = Math.max(-hw, Math.min(hw, S.my));
      S.mz = Math.min(S.mz, S.height - 0.3);
      S.sz = Math.min(S.sz, S.height - 0.5);
    };
    bindRange('stage3dWidth', 'stage3dWidthVal', (v) => `${v.toFixed(1)}m`, (v) => {
      STAGE_STATE.width = v;
      clampPoses();
      markCustomRoom();
      syncStageToWasm();
    });
    bindRange('stage3dDepth', 'stage3dDepthVal', (v) => `${v.toFixed(1)}m`, (v) => {
      STAGE_STATE.depth = v;
      clampPoses();
      markCustomRoom();
      syncStageToWasm();
    });
    bindRange('stage3dHeight', 'stage3dHeightVal', (v) => `${v.toFixed(1)}m`, (v) => {
      STAGE_STATE.height = v;
      clampPoses();
      markCustomRoom();
      syncStageToWasm();
    });
    bindRange('stage3dBounce', 'stage3dBounceVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.bounce = v;
      syncStageToWasm();
    });
    bindRange('stage3dDirect', 'stage3dDirectVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.direct = v;
      syncStageToWasm();
    });
    bindRange('s3ForgeRing', 's3ForgeRingVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      FORGE.ring = v;
      sendForge();
    });
    bindRange('s3ForgeShift', 's3ForgeShiftVal', (v) => (v > 0 ? `+${v}` : `${v}`), (v) => {
      FORGE.shift = Math.round(v);
      sendForge();
    });
    bindForgeUi();
    buildFxStrip();
    bindWalking();
    const die = document.getElementById('s3Dice');
    if (die) {
      renderDieFace(die, 5);
      die.addEventListener('click', rollDice);
    }
    const undo = document.getElementById('s3Undo');
    if (undo) {
      undo.disabled = true;
      undo.addEventListener('click', undoDice);
    }
    bindRange('stage3dEndpin', 'stage3dEndpinVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.endpin = v;
      syncStageToWasm();
    });
    bindRange('stage3dEarly', 'stage3dEarlyVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.early = v;
      syncStageToWasm();
    });
    bindRange('stage3dLate', 'stage3dLateVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.late = v;
      syncStageToWasm();
    });
    bindRange('stage3dFeedback', 'stage3dFeedbackVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.feedback = v;
      syncStageToWasm();
    });
    bindRange('stage3dExpr', 'stage3dExprVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.expr = v;
      send({ type: 'pmsCc', cc: 11, val: Math.round(v * 127) });
    });
    bindRange('stage3dBright', 'stage3dBrightVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.bright = v;
      send({ type: 'pmsCc', cc: 74, val: Math.round(v * 127) });
    });
    bindRange('stage3dWear', 'stage3dWearVal', (v) => `${Math.round(v * 100)}%`, (v) => {
      STAGE_STATE.wear = v;
      sendWear(v);
    });

    // Build 2-octave interactive mini keyboard (C3..C5)
    const kbd = document.getElementById('stage3dKeyboard');
    if (kbd) {
      kbd.innerHTML = '';
      const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      for (let midi = 48; midi <= 72; midi++) {
        const nm = names[midi % 12];
        const isBlack = nm.includes('#');
        const btn = document.createElement('button');
        btn.className = 'stage3d-key' + (isBlack ? ' black' : '');
        btn.textContent = nm === 'C' ? `C${Math.floor(midi / 12) - 1}` : '';
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          btn.classList.add('active');
          triggerNote(midi, 108);
        });
        const up = () => {
          if (btn.classList.contains('active')) {
            btn.classList.remove('active');
            releaseNote(midi);
          }
        };
        btn.addEventListener('pointerup', up);
        btn.addEventListener('pointerleave', up);
        btn.addEventListener('pointercancel', up);
        kbd.appendChild(btn);
      }
    }

    // Start 60 fps loop
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  function updateRoomSliders() {
    const sync = (id, valId, v) => {
      const el = document.getElementById(id);
      const out = document.getElementById(valId);
      if (el) el.value = String(v);
      if (out) out.textContent = `${v.toFixed(1)}m`;
    };
    sync('stage3dWidth', 'stage3dWidthVal', STAGE_STATE.width);
    sync('stage3dDepth', 'stage3dDepthVal', STAGE_STATE.depth);
    sync('stage3dHeight', 'stage3dHeightVal', STAGE_STATE.height);
  }

  window.addEventListener('DOMContentLoaded', () => {
    buildUi();
  });
})();
