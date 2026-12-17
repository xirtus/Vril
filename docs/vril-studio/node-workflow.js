/* ==========================================================================
 * VRIL Studio — optional Node Workflow view.
 * Mirrors the real 11-slot engine chain as a draggable graph.
 *  - drag nodes to arrange them
 *  - click a node to open its full module view
 *  - ON/OFF toggles the real bypass state
 *  - < / > moves a processor in the live signal chain (volt_move_slot)
 * The current views, deck and engine are untouched; this is an additive mode.
 * ========================================================================== */
(() => {
  'use strict';

  const DEFAULT_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const SLOT_DEFS = {
    0: { id: 'gate', title: 'NOISE GATE', color: '#94a3b8', view: 'pedals' },
    1: { id: 'drive', title: 'WDF DRIVE', color: '#22c55e', view: 'pedals' },
    2: { id: 'amp', title: 'TUBE AMP', color: '#f59e0b', view: 'amp' },
    3: { id: 'neural', title: 'NEURAL AMP', color: '#f43f5e', view: 'amp' },
    4: { id: 'cab', title: 'CAB IR', color: '#38bdf8', view: 'amp' },
    5: { id: 'comp', title: 'VM-COMP', color: '#60a5fa', view: 'comp' },
    6: { id: 'eq', title: 'PRO-Q EQ', color: '#fbbf24', view: 'proq' },
    7: { id: 'flanger', title: 'BBD FLANGER', color: '#a855f7', view: 'pedals' },
    8: { id: 'mod', title: 'MOD RACK', color: '#14b8a6', view: 'pedals' },
    9: { id: 'echo', title: 'TAPE ECHO', color: '#84cc16', view: 'pedals' },
    10: { id: 'reverb', title: 'FDN REVERB', color: '#8b5cf6', view: 'pedals' },
  };
  const NODE_W = 204;
  const NODE_H = 96;
  const NODE_GAP_Y = 26;
  const POWER_KINDS = new Set(['slot', 'repair', 'loudness']);

  let API = null;
  let els = {};
  let order = [...DEFAULT_ORDER];
  let engineOrder = null;
  let lastWorkletNode = null;
  let autoLayout = true;
  let lastWrapW = 0;
  let lastWrapH = 0;
  let lastOrderKey = '';
  let dragging = null;
  let repairCards = [];
  let initialized = false;
  const nodeEls = new Map();
  const posMap = new Map();

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pad2 = (n) => String(n).padStart(2, '0');
  const orderKey = () => order.join(',');

  function staticDefs() {
    const list = [
      { id: 'source', kind: 'source', title: 'INPUT SOURCE', color: '#38bdf8', open: null },
      { id: 'repair', kind: 'repair', title: 'VOICE & REPAIR', color: '#34d399', open: 'repair' },
    ];
    for (let s = 0; s < 11; s++) {
      const d = SLOT_DEFS[s];
      list.push({ id: d.id, kind: 'slot', slot: s, title: d.title, color: d.color, open: d.view });
    }
    list.push({ id: 'loudness', kind: 'loudness', title: 'LOUDNESS', color: '#a3e635', open: 'repair' });
    list.push({ id: 'output', kind: 'output', title: 'MASTER OUTPUT', color: '#e2e8f0', open: null });
    return list;
  }

  function chainList() {
    const list = ['source', 'repair'];
    for (const s of order) list.push(SLOT_DEFS[s].id);
    list.push('loudness', 'output');
    return list;
  }

  /* ---------- DOM construction ---------- */
  function buildNodes() {
    const defs = staticDefs();
    for (const def of defs) {
      const el = document.createElement('article');
      el.className = `node-item node-${def.kind}`;
      el.dataset.node = def.id;
      el.style.setProperty('--node-accent', def.color);
      el.title = def.open ? `Click to open ${def.title.toLowerCase()} · drag to arrange` : 'Drag to arrange';

      let top = `<div class="node-top"><span class="node-led"></span><span class="node-title">${def.title}</span>`;
      if (POWER_KINDS.has(def.kind)) {
        top += `<button type="button" class="node-power on" title="Bypass / enable ${def.title}">ON</button>`;
      }
      top += '</div>';

      let mid = '<div class="node-mid"><span class="node-kind">';
      if (def.kind === 'slot') mid += 'PROCESSOR';
      else if (def.kind === 'repair') mid += 'RACK · PRE';
      else if (def.kind === 'loudness') mid += 'RACK · POST';
      else if (def.kind === 'source') mid += 'INPUT';
      else mid += 'OUTPUT';
      mid += '</span><span class="node-state"></span></div>';

      let foot = '';
      if (def.kind === 'slot') {
        foot = `<div class="node-foot">
          <button type="button" class="node-move" data-dir="-1" title="Move earlier in the live signal chain">&#8249;</button>
          <span class="node-pos"></span>
          <button type="button" class="node-move" data-dir="1" title="Move later in the live signal chain">&#8250;</button>
          <span class="node-open">OPEN &#8599;</span>
        </div>`;
      } else if (def.kind === 'repair' || def.kind === 'loudness') {
        foot = '<div class="node-foot"><span class="node-pos">RACK</span><span class="node-open">OPEN &#8599;</span></div>';
      } else if (def.kind === 'output') {
        foot = '<div class="node-foot"><span class="node-pos">STEREO</span><span class="node-out"></span></div>';
      }

      const body = def.kind === 'source' ? mid + '<select class="node-source-select" aria-label="Input source"></select>' : mid + foot;
      el.innerHTML = top + body;
      $('nodeStage').appendChild(el);
      nodeEls.set(def.id, el);
      bindNodeEvents(el, def);

      if (def.kind === 'source') {
        const sel = el.querySelector('.node-source-select');
        const src = $('sourceSelect');
        if (src) {
          for (const opt of src.options) {
            const o = document.createElement('option');
            o.value = opt.value;
            o.textContent = opt.textContent;
            sel.appendChild(o);
          }
        }
        sel.addEventListener('change', () => {
          API.setSource(Number(sel.value));
          syncNodeStatus();
        });
      }
      if (def.kind === 'slot') {
        el.querySelectorAll('.node-move').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            moveSlot(def.slot, Number(btn.dataset.dir));
          });
        });
      }
      if (POWER_KINDS.has(def.kind)) {
        el.querySelector('.node-power').addEventListener('click', (e) => {
          e.stopPropagation();
          togglePower(def);
          syncNodeStatus();
          drawCables();
        });
      }
    }
  }

  /* ---------- drag / click-to-open ---------- */
  function bindNodeEvents(el, def) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, select, input, a')) return;
      const p = posMap.get(def.id) || { x: 0, y: 0 };
      dragging = {
        el, def, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
        origX: p.x, origY: p.y, moved: false,
      };
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging || dragging.el !== el || dragging.pointerId !== e.pointerId) return;
      const dx = e.clientX - dragging.startX;
      const dy = e.clientY - dragging.startY;
      if (!dragging.moved && Math.hypot(dx, dy) < 4) return;
      if (!dragging.moved) {
        dragging.moved = true;
        autoLayout = false;
        el.classList.add('is-dragging');
      }
      const maxX = Math.max(0, els.stage.clientWidth - NODE_W);
      const maxY = Math.max(0, els.stage.clientHeight - NODE_H);
      const x = clamp(dragging.origX + dx, 0, maxX);
      const y = clamp(dragging.origY + dy, 0, maxY);
      posMap.set(def.id, { x, y });
      el.style.transform = `translate(${x}px, ${y}px)`;
      drawCables();
    });
    const finish = (e) => {
      if (!dragging || dragging.el !== el) return;
      const moved = dragging.moved;
      try { el.releasePointerCapture(dragging.pointerId); } catch (_) {}
      el.classList.remove('is-dragging');
      dragging = null;
      if (!moved && def.open) API.switchView(def.open);
      e.preventDefault();
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', () => {
      if (!dragging || dragging.el !== el) return;
      el.classList.remove('is-dragging');
      dragging = null;
    });
  }

  /* ---------- live status / bypass ---------- */
  function togglePower(def) {
    if (def.kind === 'slot') {
      API.setBypass(def.slot, !API.STATE.bypass[def.slot]);
      return;
    }
    const cards = repairCards.length ? repairCards : [...document.querySelectorAll('#repairModules .rk-mod')];
    if (def.kind === 'repair') {
      const mods = cards.filter((c) => c.dataset.mod !== 'loud');
      const anyOn = mods.some((c) => c.classList.contains('on'));
      for (const c of mods) {
        if (c.classList.contains('on') === anyOn) {
          const p = c.querySelector('.rk-pwr');
          if (p) p.click();
        }
      }
    } else if (def.kind === 'loudness') {
      const card = cards.find((c) => c.dataset.mod === 'loud');
      const p = card && card.querySelector('.rk-pwr');
      if (p) p.click();
    }
  }

  function getCardRefs() {
    if (!repairCards.length) repairCards = [...document.querySelectorAll('#repairModules .rk-mod')];
    return repairCards;
  }

  function repairState() {
    const mods = getCardRefs().filter((c) => c.dataset.mod !== 'loud');
    const active = mods.filter((c) => c.classList.contains('on')).length;
    return { active, total: mods.length || 10 };
  }

  function loudnessOn() {
    const card = getCardRefs().find((c) => c.dataset.mod === 'loud');
    return !!(card && card.classList.contains('on'));
  }

  function isNodeActive(id) {
    if (id === 'source' || id === 'output') return true;
    if (id === 'repair') return repairState().active > 0;
    if (id === 'loudness') return loudnessOn();
    for (let s = 0; s < 11; s++) {
      if (SLOT_DEFS[s].id === id) return !API.STATE.bypass[s];
    }
    return true;
  }

  function syncNodeStatus() {
    if (!API) return;
    const S = API.STATE;
    for (let s = 0; s < 11; s++) {
      const d = SLOT_DEFS[s];
      const el = nodeEls.get(d.id);
      if (!el) continue;
      const byp = !!S.bypass[s];
      const idx = order.indexOf(s);
      el.classList.toggle('is-bypassed', byp);
      const state = el.querySelector('.node-state');
      if (state) state.textContent = byp ? 'BYPASSED' : 'ACTIVE';
      const power = el.querySelector('.node-power');
      if (power) {
        power.textContent = byp ? 'OFF' : 'ON';
        power.classList.toggle('on', !byp);
        power.title = (byp ? 'Enable ' : 'Bypass ') + d.title;
      }
      const pos = el.querySelector('.node-pos');
      if (pos) pos.textContent = `${pad2(idx + 1)} / 11`;
      const moves = el.querySelectorAll('.node-move');
      if (moves[0]) moves[0].disabled = idx <= 0;
      if (moves[1]) moves[1].disabled = idx >= 10;
    }

    const repair = nodeEls.get('repair');
    if (repair) {
      const rs = repairState();
      repair.classList.toggle('is-bypassed', rs.active === 0);
      const state = repair.querySelector('.node-state');
      if (state) state.textContent = rs.active ? `${rs.active}/${rs.total} ACTIVE` : 'BYPASSED';
      const power = repair.querySelector('.node-power');
      if (power) {
        power.textContent = rs.active ? 'ON' : 'OFF';
        power.classList.toggle('on', rs.active > 0);
      }
    }

    const loud = nodeEls.get('loudness');
    if (loud) {
      const on = loudnessOn();
      loud.classList.toggle('is-bypassed', !on);
      const state = loud.querySelector('.node-state');
      if (state) state.textContent = on ? 'ACTIVE' : 'BYPASSED';
      const power = loud.querySelector('.node-power');
      if (power) {
        power.textContent = on ? 'ON' : 'OFF';
        power.classList.toggle('on', on);
      }
    }

    const src = nodeEls.get('source');
    if (src) {
      const sel = src.querySelector('.node-source-select');
      const top = $('sourceSelect');
      const label = top && top.selectedOptions[0] ? top.selectedOptions[0].textContent : `Source ${S.source}`;
      const state = src.querySelector('.node-state');
      if (state) {
        state.textContent = label;
        state.title = label;
      }
      if (sel && sel.value !== String(S.source)) sel.value = String(S.source);
    }

    const out = nodeEls.get('output');
    if (out) {
      const label = $('globalOutVal');
      const readout = out.querySelector('.node-out');
      if (readout) readout.textContent = label ? label.textContent.trim() : 'MASTER';
    }
  }

  /* ---------- layout + cables ---------- */
  function layoutNodes() {
    const wrap = els.wrap;
    const W = wrap.clientWidth;
    const H = wrap.clientHeight;
    if (!W) return;
    const chain = chainList();
    const n = chain.length;
    const cols = clamp(Math.floor((W - 16) / (NODE_W + 16)), 2, 5);
    const rows = Math.ceil(n / cols);
    const padX = 22;
    const padY = 22;
    const colStep = cols > 1 ? (W - padX * 2 - NODE_W) / (cols - 1) : 0;
    const gridH = rows * NODE_H + Math.max(0, rows - 1) * NODE_GAP_Y;
    const stageH = Math.max(H, gridH + padY * 2);
    const startY = Math.max(padY, (stageH - gridH) / 2);
    els.stage.style.height = `${Math.round(stageH)}px`;

    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / cols);
      const inRow = i % cols;
      const col = row % 2 === 0 ? inRow : cols - 1 - inRow;
      const x = padX + col * colStep;
      const y = startY + row * (NODE_H + NODE_GAP_Y);
      const el = nodeEls.get(chain[i]);
      if (!el) continue;
      posMap.set(chain[i], { x, y });
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    lastWrapW = W;
    lastWrapH = H;
    drawCables();
  }

  function ensureLayout(force = false) {
    if (!els.wrap) return;
    if (autoLayout && (force || els.wrap.clientWidth !== lastWrapW || els.wrap.clientHeight !== lastWrapH)) {
      layoutNodes();
    }
  }

  function drawCables() {
    if (!els.cables) return;
    const chain = chainList();
    let svg = '';
    for (let i = 0; i < chain.length - 1; i++) {
      const aId = chain[i];
      const bId = chain[i + 1];
      const a = posMap.get(aId);
      const b = posMap.get(bId);
      if (!a || !b) continue;
      let x1, y1, x2, y2, d;
      if (Math.abs(b.y - a.y) < NODE_H * 0.55) {
        if (b.x >= a.x) {
          x1 = a.x + NODE_W; y1 = a.y + NODE_H / 2;
          x2 = b.x; y2 = b.y + NODE_H / 2;
          const c = Math.max(24, Math.abs(x2 - x1) * 0.5);
          d = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${(x1 + c).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - c).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        } else {
          x1 = a.x; y1 = a.y + NODE_H / 2;
          x2 = b.x + NODE_W; y2 = b.y + NODE_H / 2;
          const c = Math.max(24, Math.abs(x1 - x2) * 0.5);
          d = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${(x1 - c).toFixed(1)} ${y1.toFixed(1)}, ${(x2 + c).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        }
      } else if (b.y >= a.y) {
        x1 = a.x + NODE_W / 2; y1 = a.y + NODE_H;
        x2 = b.x + NODE_W / 2; y2 = b.y;
        const c = Math.max(20, Math.abs(y2 - y1) * 0.45);
        d = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${x1.toFixed(1)} ${(y1 + c).toFixed(1)}, ${x2.toFixed(1)} ${(y2 - c).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      } else {
        x1 = a.x + NODE_W / 2; y1 = a.y;
        x2 = b.x + NODE_W / 2; y2 = b.y + NODE_H;
        const c = Math.max(20, Math.abs(y2 - y1) * 0.45);
        d = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${x1.toFixed(1)} ${(y1 - c).toFixed(1)}, ${x2.toFixed(1)} ${(y2 + c).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      }
      const targetDef = [...staticDefs()].find((x) => x.id === bId);
      const color = targetDef ? targetDef.color : '#5eead4';
      const active = isNodeActive(bId);
      svg += `<path class="node-cable ${active ? 'active' : 'idle'}" d="${d}" style="--edge:${color}"/>`;
      svg += `<circle class="node-port-dot" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="3" style="fill:${color}"/>`;
      svg += `<circle class="node-port-dot" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="3" style="fill:${color}"/>`;
    }
    els.cables.innerHTML = svg;
  }

  /* ---------- live chain order ---------- */
  function syncChainStrip() {
    const strip = $('signalChain');
    if (!strip) return;
    const pills = new Map([...strip.querySelectorAll('.chain-pill')].map((p) => [Number(p.dataset.slot), p]));
    const repair = $('rackPillRepair');
    const loud = $('rackPillLoud');
    if (!repair || !loud) return;
    const ordered = [repair, ...order.map((s) => pills.get(s)), loud].filter(Boolean);
    strip.textContent = '';
    ordered.forEach((el, i) => {
      if (i) {
        const arrow = document.createElement('span');
        arrow.className = 'chain-arrow';
        arrow.innerHTML = '&#8250;';
        strip.appendChild(arrow);
      }
      strip.appendChild(el);
    });
  }

  function transformEngineOrder(target) {
    if (!engineOrder || !lastWorkletNode) return;
    for (let i = 0; i < target.length; i++) {
      const idx = engineOrder.indexOf(target[i]);
      if (idx !== i) {
        API.sendWorklet({ type: 'moveSlot', from: idx, to: i });
        const [moved] = engineOrder.splice(idx, 1);
        engineOrder.splice(i, 0, moved);
      }
    }
  }

  function syncEngineOrder() {
    if (!API || !API.getAudio) return;
    const node = API.getAudio().node;
    if (node !== lastWorkletNode) {
      lastWorkletNode = node || null;
      engineOrder = node ? [...DEFAULT_ORDER] : null;
      if (node) transformEngineOrder(order);
    }
  }

  function applyOrder() {
    syncEngineOrder();
    if (engineOrder) transformEngineOrder(order);
  }

  function updateLabelsAndArrows() {
    syncNodeStatus();
    drawCables();
  }

  function setOrder(next) {
    order = next.slice();
    lastOrderKey = orderKey();
    syncChainStrip();
    applyOrder();
    if (autoLayout) layoutNodes();
    else updateLabelsAndArrows();
    syncNodeStatus();
  }

  function moveSlot(slot, dir) {
    const i = order.indexOf(slot);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    const next = order.slice();
    const [moved] = next.splice(i, 1);
    next.splice(j, 0, moved);
    setOrder(next);
  }

  function resetOrder() {
    setOrder([...DEFAULT_ORDER]);
  }

  /* ---------- startup ---------- */
  function tick() {
    if (!API) return;
    syncEngineOrder();
    if (API.STATE.activeView !== 'nodes') return;
    ensureLayout();
    syncNodeStatus();
    drawCables();
    if (lastOrderKey !== orderKey()) lastOrderKey = orderKey();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    els = {
      stage: $('nodeStage'),
      wrap: $('nodeStageWrap'),
      cables: $('nodeCables'),
    };
    getCardRefs();
    buildNodes();
    lastOrderKey = orderKey();

    const autoBtn = $('nodeAutoLayoutBtn');
    if (autoBtn) autoBtn.addEventListener('click', () => {
      autoLayout = true;
      lastWrapW = 0;
      lastWrapH = 0;
      layoutNodes();
    });
    const resetBtn = $('nodeResetOrderBtn');
    if (resetBtn) resetBtn.addEventListener('click', () => {
      autoLayout = true;
      resetOrder();
      lastWrapW = 0;
      lastWrapH = 0;
      layoutNodes();
    });

    document.querySelectorAll('.view-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        if (tab.dataset.view === 'nodes') {
          setTimeout(() => {
            ensureLayout(true);
            syncNodeStatus();
            drawCables();
          }, 0);
        }
      });
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (!API || API.STATE.activeView !== 'nodes') return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (autoLayout) {
          lastWrapW = 0;
          lastWrapH = 0;
          layoutNodes();
        }
        drawCables();
      }, 60);
    });

    const statusLine = $('nodeStatusLine');
    if (statusLine) {
      setInterval(() => {
        if (!API || API.STATE.activeView !== 'nodes') return;
        const p = $('oledPresetName');
        const active = 11 - API.STATE.bypass.slice(0, 11).filter(Boolean).length;
        statusLine.textContent = `SIGNAL PATH · ${active}/11 PROCESSORS ACTIVE · ${p ? p.textContent : 'CUSTOM RIG'}${orderKey() !== DEFAULT_ORDER.join(',') ? ' · CUSTOM CHAIN' : ''}`;
      }, 600);
    }

    setInterval(tick, 220);
    tick();
  }

  function waitForEnv() {
    if (!window.VRIL_API) {
      setTimeout(waitForEnv, 60);
      return;
    }
    API = window.VRIL_API;
    if (!$('nodeStage') || !$('nodeStageWrap') || !$('nodeCables')) {
      setTimeout(waitForEnv, 60);
      return;
    }
    // The repair rack is built asynchronously by workstation.js.
    if (!document.querySelector('#repairModules .rk-mod')) {
      setTimeout(waitForEnv, 60);
      return;
    }
    init();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(waitForEnv, 0));
  } else {
    setTimeout(waitForEnv, 0);
  }
})();
