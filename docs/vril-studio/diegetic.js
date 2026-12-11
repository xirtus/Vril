/* VRIL Studio — diegetic hardware layer.
   Adds SVG hardware (footswitches, tubes, patch cables), rack cheeks and a
   status bar on top of the studio DOM. Purely presentational. */
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const $ = (id) => document.getElementById(id);

  function sharedDefs() {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.innerHTML = `<defs>
      <linearGradient id="dgChrome" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fbfcfe"/><stop offset="0.35" stop-color="#b9c1cc"/>
        <stop offset="0.5" stop-color="#6f7884"/><stop offset="0.62" stop-color="#d9dee5"/>
        <stop offset="1" stop-color="#4c535d"/>
      </linearGradient>
      <linearGradient id="dgChromeH" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#5a616b"/><stop offset="0.3" stop-color="#eef1f5"/>
        <stop offset="0.55" stop-color="#9199a5"/><stop offset="1" stop-color="#3e444d"/>
      </linearGradient>
      <radialGradient id="dgDome" cx="0.4" cy="0.32" r="0.75">
        <stop offset="0" stop-color="#ffffff"/><stop offset="0.25" stop-color="#e3e8ee"/>
        <stop offset="0.6" stop-color="#8d96a2"/><stop offset="0.85" stop-color="#cfd5dc"/>
        <stop offset="1" stop-color="#3d434b"/>
      </radialGradient>
      <radialGradient id="dgDrop" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0.5" stop-color="rgba(0,0,0,0.55)"/><stop offset="1" stop-color="rgba(0,0,0,0)"/>
      </radialGradient>
      <linearGradient id="vfCapH" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#4a4f58"/><stop offset="0.1" stop-color="#2a2e35"/>
        <stop offset="0.5" stop-color="#16181c"/><stop offset="0.9" stop-color="#0b0c0f"/><stop offset="1" stop-color="#000"/>
      </linearGradient>
      <linearGradient id="dgGlass" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="rgba(255,255,255,0.22)"/><stop offset="0.18" stop-color="rgba(255,255,255,0.05)"/>
        <stop offset="0.7" stop-color="rgba(255,255,255,0.02)"/><stop offset="0.88" stop-color="rgba(255,255,255,0.14)"/>
        <stop offset="1" stop-color="rgba(255,255,255,0.03)"/>
      </linearGradient>
      <linearGradient id="dgGetter" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#cfd6df"/><stop offset="0.5" stop-color="#5b6470"/><stop offset="1" stop-color="rgba(40,44,52,0)"/>
      </linearGradient>
      <linearGradient id="dgPlate" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#2b2f36"/><stop offset="0.5" stop-color="#5e6570"/><stop offset="1" stop-color="#23272d"/>
      </linearGradient>
    </defs>`;
    document.body.appendChild(svg);
  }

  // ---------- chrome 3PDT footswitch ----------
  function hexPts(cx, cy, r) {
    const p = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i + Math.PI / 6;
      p.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
    }
    return p.join(' ');
  }
  const FOOTSWITCH = `<svg viewBox="0 0 60 60" aria-hidden="true">
    <ellipse cx="31" cy="35" rx="27" ry="24" fill="url(#dgDrop)"/>
    <polygon points="${hexPts(30, 31, 25)}" fill="#20242a"/>
    <polygon points="${hexPts(30, 30, 25)}" fill="url(#dgChromeH)" stroke="#1c2026" stroke-width="0.8"/>
    <polygon points="${hexPts(30, 30, 21.5)}" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="0.6"/>
    <circle cx="30" cy="30" r="19.5" fill="#2a2f36"/>
    <circle cx="30" cy="30" r="18.6" fill="url(#dgChrome)"/>
    <g fill="none" stroke="rgba(0,0,0,0.28)" stroke-width="0.5">
      <circle cx="30" cy="30" r="17.6"/><circle cx="30" cy="30" r="16.6"/><circle cx="30" cy="30" r="15.6"/>
    </g>
    <circle class="fs-cap" cx="30" cy="30" r="13.2" fill="url(#dgDome)" stroke="#2c3138" stroke-width="0.9"/>
    <ellipse cx="25.5" cy="24" rx="6.5" ry="3.6" fill="rgba(255,255,255,0.75)" transform="rotate(-28 25.5 24)"/>
    <ellipse cx="35" cy="37" rx="4" ry="1.6" fill="rgba(255,255,255,0.25)" transform="rotate(-28 35 37)"/>
  </svg>`;

  // ---------- photorealistic glass preamp/power tube with live multi-layer filament & plasma glow ----------
  const TUBE = `<svg viewBox="0 0 48 104" aria-hidden="true">
    <defs>
      <radialGradient id="dgTubeAura" cx="0.5" cy="0.52" r="0.55">
        <stop offset="0" stop-color="#fff7ed" stop-opacity="0.95"/>
        <stop offset="0.28" stop-color="rgb(var(--glow-rgb, 251,146,60))" stop-opacity="0.85"/>
        <stop offset="0.65" stop-color="#ea580c" stop-opacity="0.35"/>
        <stop offset="1" stop-color="#ea580c" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="dgBlueHalo" cx="0.5" cy="0.45" r="0.52">
        <stop offset="0" stop-color="#38bdf8" stop-opacity="0.28"/>
        <stop offset="0.7" stop-color="#6366f1" stop-opacity="0.10"/>
        <stop offset="1" stop-color="#000" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <!-- Wide audio-reactive outer amber/orange plasma corona -->
    <ellipse class="tube-corona" cx="24" cy="56" rx="23" ry="38" fill="url(#dgTubeAura)"/>
    <!-- Subtle 6L6/EL34 electric-blue electron cloud inside glass -->
    <ellipse class="tube-blue-halo" cx="24" cy="48" rx="14" ry="28" fill="url(#dgBlueHalo)"/>
    <!-- Bakelite socket base + metallic collar -->
    <rect x="9" y="88" width="30" height="12" rx="2.5" fill="#14171d" stroke="#000" stroke-width="0.8"/>
    <rect x="9" y="88" width="30" height="2.6" rx="1" fill="rgba(255,255,255,0.18)"/>
    <g stroke="#9ca3af" stroke-width="1" opacity="0.65">
      <line x1="14" y1="98" x2="14" y2="103"/><line x1="19" y1="98" x2="19" y2="103"/>
      <line x1="24" y1="98" x2="24" y2="103"/><line x1="29" y1="98" x2="29" y2="103"/>
      <line x1="34" y1="98" x2="34" y2="103"/>
    </g>
    <!-- Glass envelope -->
    <path d="M10 88 V22 Q10 6 24 5 Q38 6 38 22 V88 Z" fill="rgba(28,32,42,0.38)" stroke="rgba(255,255,255,0.26)" stroke-width="0.9"/>
    <!-- Silver getter flash at dome tip -->
    <path d="M12 19 Q12 8 24 7 Q36 8 36 19 Z" fill="url(#dgGetter)" opacity="0.9"/>
    <!-- Internal anode plate structure -->
    <rect x="15" y="30" width="18" height="44" rx="1.6" fill="url(#dgPlate)" stroke="rgba(0,0,0,0.6)" stroke-width="0.5"/>
    <rect x="18" y="33" width="12" height="38" rx="1" fill="#0b0d12"/>
    <!-- Glowing top & bottom mica heater hotspots (signature 12AX7/EL34 glow) -->
    <ellipse class="tube-glow" cx="24" cy="31" rx="7.5" ry="3.4" fill="#fb923c"/>
    <ellipse class="tube-core" cx="24" cy="31" rx="3.8" ry="1.6" fill="#fffbeb"/>
    <ellipse class="tube-glow" cx="24" cy="74" rx="8.5" ry="4.2" fill="#f97316"/>
    <ellipse class="tube-core" cx="24" cy="74" rx="4.5" ry="2.0" fill="#fef3c7"/>
    <!-- Dual glowing tungsten filaments + incandescent white-hot core -->
    <line class="tube-glow" x1="21.5" y1="33" x2="21.5" y2="71" stroke="#fb923c" stroke-width="3.2" stroke-linecap="round"/>
    <line class="tube-glow" x1="26.5" y1="33" x2="26.5" y2="71" stroke="#fb923c" stroke-width="3.2" stroke-linecap="round"/>
    <line class="tube-core" x1="21.5" y1="35" x2="21.5" y2="69" stroke="#fffbeb" stroke-width="1.2" stroke-linecap="round"/>
    <line class="tube-core" x1="26.5" y1="35" x2="26.5" y2="69" stroke="#fffbeb" stroke-width="1.2" stroke-linecap="round"/>
    <!-- Mica spacers & support rods -->
    <g stroke="#9ca3af" stroke-width="0.7" opacity="0.8">
      <line x1="12.5" y1="26" x2="35.5" y2="26"/><line x1="12.5" y1="78" x2="35.5" y2="78"/>
      <line x1="14" y1="26" x2="14" y2="88"/><line x1="34" y1="26" x2="34" y2="88"/>
    </g>
    <!-- Specular glass reflections -->
    <path d="M10 88 V22 Q10 6 24 5 Q38 6 38 22 V88 Z" fill="url(#dgGlass)"/>
    <path d="M13.5 82 V22 Q13.5 11 20.5 9" fill="none" stroke="rgba(255,255,255,0.58)" stroke-width="1.4" stroke-linecap="round"/>
    <path d="M34.5 76 V26" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="0.9" stroke-linecap="round"/>
  </svg>`;

  function decoratePedals() {
    document.querySelectorAll('.stompbox').forEach((box) => {
      if (box.dataset.dg) return;
      box.dataset.dg = '1';
      const name = box.querySelector('.pedal-name')?.textContent.trim() || '';
      const tag = box.querySelector('.pedal-tag');
      const sel = box.querySelector('.pedal-select');
      const brand = document.createElement('div');
      brand.className = 'dg-brand';
      brand.innerHTML = '<b></b><i></i>';
      brand.querySelector('b').textContent = name;
      const sub = () => {
        brand.querySelector('i').textContent = sel ? sel.options[sel.selectedIndex]?.text || '' : (tag?.textContent || '');
      };
      sub();
      if (sel) sel.addEventListener('change', sub);
      const foot = box.querySelector('.pedal-foot');
      box.insertBefore(brand, foot);
      const sw = box.querySelector('.stomp-switch');
      if (sw) sw.innerHTML = FOOTSWITCH;
      ['in', 'out'].forEach((k) => {
        const j = document.createElement('span');
        j.className = `dg-jack ${k}`;
        box.appendChild(j);
      });
    });
  }

  // ---------- patch cables between pedals ----------
  let cableSvg = null;
  function drawCables() {
    const deck = document.querySelector('.pedalboard-deck');
    if (!deck || !deck.offsetParent) return;
    if (!cableSvg) {
      cableSvg = document.createElementNS(NS, 'svg');
      cableSvg.setAttribute('class', 'dg-cables');
      deck.prepend(cableSvg);
    }
    const dr = deck.getBoundingClientRect();
    const boxes = [...deck.querySelectorAll('.stompbox')];
    let d = '';
    const glows = [];
    for (let i = 0; i < boxes.length - 1; i++) {
      const a = boxes[i].querySelector('.dg-jack.out')?.getBoundingClientRect();
      const b = boxes[i + 1].querySelector('.dg-jack.in')?.getBoundingClientRect();
      if (!a || !b) continue;
      const x1 = a.right - dr.left;
      const y1 = a.top + a.height / 2 - dr.top;
      const x2 = b.left - dr.left;
      const y2 = b.top + b.height / 2 - dr.top;
      let path;
      if (x2 > x1) {
        const gap = x2 - x1;
        const sag = Math.min(90, 30 + gap * 0.6);
        path = `M${x1} ${y1} C${x1 + gap * 0.9} ${y1 + sag}, ${x2 - gap * 0.9} ${y2 + sag}, ${x2} ${y2}`;
      } else {
        // next row: drop down the right side, run along the row gap, enter from the left
        const r = boxes[i].getBoundingClientRect();
        const gapY = r.bottom - dr.top + 13;
        const edgeR = Math.min(x1 + 22, dr.width - 6);
        const edgeL = Math.max(x2 - 22, 6);
        path = `M${x1} ${y1} C${edgeR + 10} ${y1}, ${edgeR} ${y1 + 40}, ${edgeR} ${y1 + 80} L${edgeR} ${gapY - 30} Q${edgeR} ${gapY}, ${edgeR - 30} ${gapY} L${edgeL + 30} ${gapY} Q${edgeL} ${gapY}, ${edgeL} ${gapY + 30} L${edgeL} ${y2 - 30} Q${edgeL} ${y2}, ${x2} ${y2}`;
      }
      d += path + ' ';
      const live = !boxes[i].classList.contains('bypassed') || !boxes[i + 1].classList.contains('bypassed');
      glows.push(`<path class="cable-glow${live ? '' : ' dim'}" d="${path}"/>`);
    }
    cableSvg.innerHTML = `<path class="cable-shadow" d="${d}"/><path class="cable" d="${d}"/>${glows.join('')}`;
  }

  function decorateTubes() {
    document.querySelectorAll('.thr-tube-filament').forEach((t) => {
      if (!t.dataset.dg) {
        t.dataset.dg = '1';
        t.innerHTML = TUBE;
      }
    });
  }

  function chassis() {
    const c = document.querySelector('.volt-chassis');
    if (!c || c.dataset.dg) return;
    c.dataset.dg = '1';
    for (const side of ['l', 'r']) {
      const cheek = document.createElement('div');
      cheek.className = `dg-cheek ${side}`;
      const ear = document.createElement('div');
      ear.className = `dg-ear ${side}`;
      c.append(cheek, ear);
    }
    const bar = document.createElement('footer');
    bar.className = 'dg-status';
    bar.innerHTML = `
      <span><i class="dot" id="dgEngineDot"></i>ENGINE<b id="dgEngine">STANDBY</b></span>
      <span>SAMPLE RATE<b id="dgSr">—</b></span>
      <span>LATENCY<b id="dgLat">—</b></span>
      <span>OVERSAMPLING<b>4×</b></span>
      <span class="grow"></span>
      <span>LUFS-I<b id="dgLufs">—</b></span>
      <span>TRUE PEAK<b id="dgTp">—</b></span>
      <span class="ver">VRIL STUDIO · GPL-3.0</span>`;
    c.appendChild(bar);
  }

  function statusTick() {
    const API = window.VRIL_API;
    if (!API) return;
    const { ctx } = API.getAudio();
    const playing = !!API.STATE.playing;
    $('dgEngine').textContent = ctx ? (playing ? 'RUNNING' : 'READY') : 'STANDBY';
    $('dgEngineDot').classList.toggle('on', playing);
    if (ctx) {
      $('dgSr').textContent = `${(ctx.sampleRate / 1000).toFixed(1)} kHz`;
      const rackLat = API.TELEM.rack ? API.TELEM.rack[15] || 0 : 0;
      const ms = (rackLat / ctx.sampleRate + (ctx.baseLatency || 0) + 128 / ctx.sampleRate) * 1000;
      $('dgLat').textContent = `${ms.toFixed(1)} ms`;
    }
    const r = API.TELEM.rack;
    if (r) {
      $('dgLufs').textContent = r[2] > -70 ? r[2].toFixed(1) : '—';
      $('dgTp').textContent = r[4] > -70 ? `${r[4].toFixed(1)} dB` : '—';
    }
  }

  function ctrlSwitch() {
    const host = document.querySelector('.global-group');
    if (!host) return;
    const KEY = 'vril_ctrl_style_v1';
    const sw = document.createElement('div');
    sw.className = 'dg-ctrl-switch';
    sw.title = 'Show parameters as rotary knobs or big touch faders';
    sw.innerHTML = '<button data-s="knobs">KNOBS</button><button data-s="faders">FADERS</button>';
    host.prepend(sw);
    const apply = (st) => {
      document.body.classList.toggle('ctrl-faders', st === 'faders');
      sw.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === st));
      try { localStorage.setItem(KEY, st); } catch (_) {}
      requestAnimationFrame(drawCables);
    };
    sw.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) apply(b.dataset.s); });
    let st = 'faders';
    try { st = localStorage.getItem(KEY) || 'faders'; } catch (_) {}
    apply(st);
  }

  // ---------- horizontal TouchOSC-size sliders with hardware caps (wraps native ranges) ----------
  function enhanceRanges() {
    document.querySelectorAll('input[type="range"]').forEach((inp) => {
      if (inp.dataset.dgs) return;
      inp.dataset.dgs = '1';
      const box = document.createElement('span');
      box.className = 'dg-slider';
      inp.parentNode.insertBefore(box, inp);
      box.appendChild(inp);
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'dg-slider-svg');
      svg.setAttribute('preserveAspectRatio', 'none');
      box.prepend(svg);
      const draw = () => {
        const w = box.clientWidth, h = box.clientHeight;
        if (!w) return;
        const min = +inp.min || 0, max = +inp.max || 100;
        const v = (+inp.value - min) / (max - min || 1);
        const capW = 22, x0 = 4 + capW / 2, x1 = w - 4 - capW / 2;
        const cx = x0 + v * (x1 - x0);
        let ticks = '';
        for (let i = 0; i <= 20; i++) {
          const x = x0 + (i / 20) * (x1 - x0), maj = i % 5 === 0;
          ticks += `<line x1="${x.toFixed(1)}" y1="6" x2="${x.toFixed(1)}" y2="${maj ? 11 : 9}"/><line x1="${x.toFixed(1)}" y1="${h - 6}" x2="${x.toFixed(1)}" y2="${h - (maj ? 11 : 9)}"/>`;
        }
        svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        svg.innerHTML = `
          <rect class="s-bezel" x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="8"/>
          <rect class="s-well" x="3" y="3" width="${w - 6}" height="${h - 6}" rx="6"/>
          <rect class="s-fill" x="4" y="4" width="${Math.max(0, cx - 4).toFixed(1)}" height="${h - 8}" rx="5"/>
          <g class="s-ticks">${ticks}</g>
          <line class="s-groove" x1="${x0}" y1="${h / 2}" x2="${x1}" y2="${h / 2}"/>
          <rect class="s-outline" x="3" y="3" width="${w - 6}" height="${h - 6}" rx="6"/>
          <g transform="translate(${(cx - capW / 2).toFixed(1)} 3)">
            <rect x="1" y="2" width="${capW}" height="${h - 6}" rx="3.5" fill="rgba(0,0,0,0.6)"/>
            <rect class="s-cap" x="0" y="0" width="${capW}" height="${h - 6}" rx="3.5"/>
            ${[0.18, 0.28, 0.38, 0.62, 0.72, 0.82].map((f) => `<rect x="3" y="${((h - 6) * f).toFixed(1)}" width="${capW - 6}" height="1" fill="rgba(0,0,0,0.6)"/><rect x="3" y="${((h - 6) * f + 1).toFixed(1)}" width="${capW - 6}" height="0.6" fill="rgba(255,255,255,0.1)"/>`).join('')}
            <rect class="s-led" x="${capW / 2 - 1.2}" y="3" width="2.4" height="${h - 12}" rx="1.2"/>
          </g>`;
      };
      inp.addEventListener('input', draw);
      new ResizeObserver(draw).observe(box);
      let last = inp.value;
      setInterval(() => { if (inp.value !== last) { last = inp.value; draw(); } }, 250);
      draw();
    });
  }

  // ---------- slide between workstations ----------
  function viewOrder() { return [...document.querySelectorAll('.view-tab')].map((t) => t.dataset.view); }
  function goView(name, anim) {
    const tab = document.querySelector(`.view-tab[data-view="${name}"]`);
    if (!tab) return;
    unzoom();
    tab.click();
    const st = document.getElementById('voltStage');
    if (st && anim) {
      st.classList.remove('dg-slide-l', 'dg-slide-r', 'dg-zoom-in');
      void st.offsetWidth;
      st.classList.add(anim);
    }
    syncDots();
    requestAnimationFrame(drawCables);
  }
  function step(dir) {
    const order = viewOrder();
    const cur = window.VRIL_API ? window.VRIL_API.STATE.activeView : order[0];
    const i = order.indexOf(cur);
    const n = order[(i + dir + order.length) % order.length];
    goView(n, dir > 0 ? 'dg-slide-l' : 'dg-slide-r');
  }
  let dots = null;
  function syncDots() {
    if (!dots) return;
    const cur = window.VRIL_API ? window.VRIL_API.STATE.activeView : '';
    dots.querySelectorAll('i').forEach((d) => d.classList.toggle('on', d.dataset.v === cur));
  }
  function wireSlide() {
    const st = document.getElementById('voltStage');
    if (!st) return;
    dots = document.createElement('div');
    dots.className = 'dg-dots';
    dots.innerHTML = viewOrder().map((v) => `<i data-v="${v}" title="${v}"></i>`).join('');
    dots.addEventListener('click', (e) => { const d = e.target.closest('i'); if (d) goView(d.dataset.v, 'dg-zoom-in'); });
    st.parentNode.insertBefore(dots, st);
    document.querySelectorAll('.view-tab').forEach((t) => t.addEventListener('click', () => setTimeout(syncDots, 0)));
    syncDots();
    // trackpad two-finger horizontal swipe
    let acc = 0, lock = 0;
    window.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5 || e.target.closest('.v-knob, input, .dg-slider, canvas')) return;
      const now = performance.now();
      if (now < lock) return;
      acc += e.deltaX;
      if (Math.abs(acc) > 140) { step(acc > 0 ? 1 : -1); acc = 0; lock = now + 650; }
    }, { passive: true });
    // touch / pen swipe
    let sx = 0, sy = 0, ok = false;
    st.addEventListener('pointerdown', (e) => {
      ok = e.pointerType !== 'mouse' && !e.target.closest('.v-knob, input, .dg-slider, canvas, button, select');
      sx = e.clientX; sy = e.clientY;
    });
    st.addEventListener('pointerup', (e) => {
      if (!ok) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 2) step(dx < 0 ? 1 : -1);
    });
    // keyboard: Alt/Option + arrows
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.target.closest('input, textarea, select, [contenteditable]')) {
        if (zoomed) { unzoom(); return; }
        if (document.querySelector('dialog[open], .modal.open, .preset-modal.open, .open[role=dialog]')) return;
        const cur = window.VRIL_API ? window.VRIL_API.STATE.activeView : '';
        if (cur && cur !== 'all') { goView('all', 'dg-zoom-in'); return; }
      }
      if (!e.altKey || e.target.closest('input, textarea, select')) return;
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    });
  }

  // ---------- magnify a module / panel / pedal ----------
  let zoomed = null, backdrop = null, hint = null;
  const INTERACTIVE = 'button, input, select, textarea, a, label, canvas, .v-knob, .dg-slider, .proq-pod, .lz-layer, .stomp-switch, .seg-btn, [contenteditable]';
  function unzoom() {
    if (!zoomed) return;
    zoomed.style.transform = '';
    const z = zoomed;
    zoomed = null;
    setTimeout(() => { if (zoomed !== z) z.classList.remove('dg-zoomed'); }, 330);
    backdrop.classList.remove('on');
    if (hint) hint.hidden = true;
    setTimeout(() => window.dispatchEvent(new Event('resize')), 340);
  }
  function zoom(el) {
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.className = 'dg-zoom-backdrop';
      backdrop.addEventListener('click', unzoom);
      document.body.appendChild(backdrop);
      hint = document.createElement('div');
      hint.className = 'dg-zoom-hint';
      hint.textContent = 'CLICK OUTSIDE OR PRESS ESC TO CLOSE';
      document.body.appendChild(hint);
    }
    if (zoomed) unzoom();
    el.classList.add('dg-zoomed');
    el.style.transform = '';
    const r = el.getBoundingClientRect();
    const k = Math.max(1, Math.min((window.innerWidth * 0.92) / r.width, (window.innerHeight * 0.86) / r.height, 2.6));
    const dx = window.innerWidth / 2 - (r.left + r.width / 2);
    const dy = window.innerHeight / 2 - (r.top + r.height / 2);
    el.style.transformOrigin = '50% 50%';
    requestAnimationFrame(() => { el.style.transform = `translate(${dx}px, ${dy}px) scale(${k})`; });
    zoomed = el;
    backdrop.classList.add('on');
    hint.hidden = false;
  }
  function wireMagnify() {
    document.addEventListener('click', (e) => {
      if (e.target.closest(INTERACTIVE) || e.target.closest('.dg-zoom-backdrop')) return;
      if (zoomed) { if (!zoomed.contains(e.target)) unzoom(); return; }
      const stage = document.getElementById('voltStage');
      if (!stage || !stage.contains(e.target)) return;
      // only a module's title opens its close-up (clicks elsewhere are too easy to trigger by accident)
      const TITLE = '.dg-grille-bar, .vm-brand-plate, .dg-brand, .pedal-head, .panel-head, .panel-title-wrap, .rk-head, .glass-card-head, .master-head, .dg-monitor-label, .dg-sec-lbl, .thr-deck-brand, .repair-head, .proq-title-group';
      const onTitle = e.target.closest(TITLE);
      if (stage.classList.contains('deck-grid-all')) {
        const v = e.target.closest('.studio-view');
        if (!v || !v.id.startsWith('view-')) return;
        const barHit = e.clientY - v.getBoundingClientRect().top < 32 && getComputedStyle(v, '::before').display !== 'none';
        if (barHit || onTitle) goView(v.id.slice(5), 'dg-zoom-in');
        return;
      }
      if (!onTitle) return;
      const target = onTitle.closest('.stompbox, .rk-mod, .dg-amp-head .dg-amp-grille, .dg-amp-sec, .dg-monitor, .vm-faceplate, .vm-glass-card, .hardware-panel, .thr-deck-faceplate, .hive-scope-chassis, .mod-matrix-panel, .analyzer-pane, .proq-canvas-frame, .master-card, .repair-print');
      if (target) zoom(target);
    });
  }

  // ---------- one clickable preset tree per workstation ----------
  // groups: [{title, items: () => [{label, active, pick}]}]
  function buildTree(host, title, groups) {
    const tree = document.createElement('nav');
    tree.className = 'dg-tree';
    tree.innerHTML = `<div class="dg-tree-title">${title}</div>`;
    const lists = [];
    for (const g of groups) {
      const det = document.createElement('details');
      det.open = true;
      det.innerHTML = `<summary>${g.title}<em></em></summary><div class="dg-tree-items"></div>`;
      tree.appendChild(det);
      lists.push({ g, box: det.querySelector('.dg-tree-items'), cur: det.querySelector('em') });
    }
    const render = () => {
      for (const { g, box, cur } of lists) {
        const items = g.items();
        const sig = items.map((i) => i.label + (i.active ? '*' : '')).join('|');
        if (box.dataset.sig === sig) continue;
        box.dataset.sig = sig;
        box.innerHTML = '';
        items.forEach((it) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `dg-leaf${it.active ? ' on' : ''}`;
          b.textContent = it.label;
          b.addEventListener('click', () => { it.pick(); setTimeout(render, 30); });
          box.appendChild(b);
        });
        const a = items.filter((i) => i.active).map((i) => i.label);
        cur.textContent = g.multi ? '' : (a[0] || '');
      }
    };
    host.prepend(tree);
    render();
    setInterval(render, 400);
    return tree;
  }
  const fromButtons = (sel) => () => [...document.querySelectorAll(sel)].map((b) => ({
    label: b.textContent.trim(), active: b.classList.contains('active'), pick: () => b.click(),
  }));
  const fromSelect = (id) => () => {
    const el = document.getElementById(id);
    if (!el) return [];
    return [...el.options].map((o) => ({
      label: o.text, active: el.value === o.value,
      pick: () => { el.value = o.value; el.dispatchEvent(new Event('change', { bubbles: true })); },
    }));
  };

  function monitor(el, label) {
    if (!el || el.closest('.dg-monitor')) return;
    const m = document.createElement('div');
    m.className = 'dg-monitor';
    m.innerHTML = `<div class="dg-monitor-label">${label}</div><div class="dg-monitor-screen"></div><i class="dg-monitor-glass"></i>`;
    el.parentNode.insertBefore(m, el);
    m.querySelector('.dg-monitor-screen').appendChild(el);
    return m;
  }

  function rebuildAmp() {
    const v = document.getElementById('view-amp');
    if (!v || v.dataset.dg2) return;
    v.dataset.dg2 = '1';
    v.classList.add('dg-rig');
    const main = document.createElement('div');
    main.className = 'dg-rig-main';
    // amp head: grille (tubes) + monitor window with the cab IR curve
    const head = document.createElement('div');
    head.className = 'dg-amp-head';
    const plate = document.getElementById('thrDeckFaceplate');
    const grille = plate.querySelector('.thr-grille-header');
    head.appendChild(grille);
    // reference look: title bar, recessed hex-mesh window with centred tubes, amber legend plate
    grille.classList.add('dg-amp-grille');
    const bar = document.createElement('div');
    bar.className = 'dg-grille-bar';
    bar.innerHTML = '<i class="dg-screw"></i><span class="dg-bar-line"></span><b>NEURAL AMP &amp; CAB</b><span class="dg-bar-line"><em></em></span><i class="dg-screw"></i>';
    grille.prepend(bar);
    const legend = document.createElement('div');
    legend.className = 'dg-tube-legend';
    const fill = () => {
      const ids = ['thrSagReadout', 'thrTopologyReadout', 'thrActiveAmpBadge'];
      const els = ids.map((id) => document.getElementById(id));
      if (els.some((e) => !e)) return false;
      legend.innerHTML = '<span>B+ RAIL</span>';
      els.forEach((e, i) => { if (i) legend.insertAdjacentHTML('beforeend', '<span class="dot">·</span>'); legend.appendChild(e); });
      return true;
    };
    if (!fill()) { const t = setInterval(() => { if (fill()) clearInterval(t); }, 300); }
    grille.appendChild(legend);
    grille.insertAdjacentHTML('beforeend', '<i class="dg-screw s-bl"></i><i class="dg-screw s-br"></i>');
    const cabWrap = v.querySelector('.cab-canvas-wrap');
    head.appendChild(cabWrap);
    monitor(cabWrap, 'CAB IR · FREQUENCY RESPONSE');
    // control panel: tube amp + neural + cab knobs in one silver strip
    const panel = document.createElement('div');
    panel.className = 'dg-amp-panel';
    for (const [id, lbl] of [['tubeAmpKnobs', 'TUBE AMP'], ['neuralKnobs', 'NEURAL'], ['cabIrKnobs', 'CABINET']]) {
      const k = document.getElementById(id);
      if (!k) continue;
      const sec = document.createElement('div');
      sec.className = 'dg-amp-sec';
      sec.innerHTML = `<span class="dg-sec-lbl">${lbl}</span>`;
      sec.appendChild(k);
      panel.appendChild(sec);
    }
    // loaders as compact chips
    const chips = document.createElement('div');
    chips.className = 'dg-chips';
    for (const id of ['neuralDropZone', 'cabDropZone', 'thrDropZone']) {
      const z = document.getElementById(id);
      if (z) { z.classList.add('dg-chip'); chips.appendChild(z); }
    }
    const t3 = v.querySelector('.tone3000-btn');
    if (t3) chips.appendChild(t3);
    main.append(head, panel, chips);
    v.appendChild(main);
    plate.style.display = 'none';
    v.querySelector('.amp-grid').style.display = 'none';
    buildTree(v, 'AMP RIG', [
      { title: 'AMP MODEL', items: fromButtons('#thrVoicingMatrix .thr-voice-btn') },
      { title: 'NEURAL CAPTURE', items: fromSelect('neuralPresetSelect') },
      { title: 'CABINET', items: fromSelect('cabSelect') },
    ]);
  }

  function rebuildComp() {
    const v = document.getElementById('view-comp');
    if (!v || v.dataset.dg2) return;
    v.dataset.dg2 = '1';
    v.classList.add('dg-rig');
    const main = document.createElement('div');
    main.className = 'dg-rig-main';
    const face = v.querySelector('.vm-faceplate');
    const strip = v.querySelector('.vm-glass-strip');
    // glowing vari-mu tubes between the VU meters
    monitor(document.getElementById('grWaveCanvas'), 'GAIN REDUCTION');
    monitor(document.getElementById('scEqCanvas'), 'SIDECHAIN EQ');
    monitor(document.getElementById('vmMetersCanvas'), 'IN · GR · OUT');
    main.append(face, strip);
    v.appendChild(main);
    buildTree(v, 'DYNAMICS', [
      { title: 'TOPOLOGY', items: fromButtons('#compModeSeg .seg-btn') },
      { title: 'SWITCHES', multi: true, items: fromButtons('#compHiRatioBtn, #compLinkBtn') },
    ]);
  }

  // ---------- Voice & Repair: 500-series rack modules ----------
  function decorateRepair() {
    const v = document.getElementById('view-repair');
    if (!v) return;
    v.classList.add('dg-repair');
    v.querySelectorAll('.rk-mod').forEach((m) => {
      if (m.dataset.dg) return;
      m.dataset.dg = '1';
      const d = m.querySelector('.rk-desc');
      if (d) { m.title = d.textContent.trim(); }
      m.insertAdjacentHTML('beforeend', '<i class="dg-screw rs-tl"></i><i class="dg-screw rs-tr"></i><i class="dg-screw rs-bl"></i><i class="dg-screw rs-br"></i>');
    });
    monitor(document.getElementById('nrCanvas'), 'NOISE PRINT · REDUCTION MASK');
    monitor(document.getElementById('lufsCanvas'), 'LOUDNESS HISTORY');
    monitor(document.getElementById('vectorCanvas'), 'STEREO FIELD');
  }

  function init() {
    sharedDefs();
    try { decorateRepair(); setTimeout(decorateRepair, 1500); } catch (e) { console.warn('repair', e); }
    try { rebuildAmp(); } catch (e) { console.warn('amp rebuild', e); }
    try { rebuildComp(); } catch (e) { console.warn('comp rebuild', e); }
    wireSlide();
    wireMagnify();
    enhanceRanges();
    new MutationObserver(() => enhanceRanges()).observe(document.body, { childList: true, subtree: true });
    ctrlSwitch();
    chassis();
    decoratePedals();
    decorateTubes();
    const deck = document.querySelector('.pedalboard-deck');
    if (deck) {
      new ResizeObserver(drawCables).observe(deck);
      const mo = new MutationObserver(drawCables);
      deck.querySelectorAll('.stompbox').forEach((b) => mo.observe(b, { attributes: true, attributeFilter: ['class'] }));
    }
    document.addEventListener('click', () => requestAnimationFrame(drawCables));
    window.addEventListener('resize', drawCables);
    setInterval(statusTick, 500);
    setTimeout(drawCables, 300);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
