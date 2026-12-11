/**
 * VRIL Studio — Zero-Dependency Real-Time Rust/WASM AudioWorkletProcessor.
 *
 * Loads `volt_rt.wasm` with zero imports (`WebAssembly.instantiate(wasmBytes, {})`)
 * and processes 128-sample stereo blocks in real time.
 *
 * Built-in procedural studio test-signal generator for instant 1-click auditioning
 * of BBD Flangers, THR-II / NAM Amps, VM-COMP, and Pro-Q Dynamic EQ:
 *   0: Live Input (Mic / Guitar)
 *   1: Funk / Disco Guitar (Daft Punk / Talking Heads)
 *   2: Heavy Rock / Metal Chug & Power Chords
 *   3: New Wave Post-Punk Arpeggio (Cure / Police)
 *   4: Blues Lead & Double-Stops
 *   5: Studio Drum Groove (VM-COMP / 1176 test)
 *   6: Club Techno Synth Bass & Stabs
 *   7: Full Studio Mix Loop
 */

const MAX_BLOCK = 128;
const TELEM_LEN = 970;
const TELEM_STRIDE_BLOCKS = 6; // ~62 fps @ 48 kHz (6 * 128 = 768 samples)

/**
 * Lightweight Karplus-Strong plucked string for realistic guitar test riffs.
 */
class PluckedString {
  constructor(sr) {
    this.sr = sr;
    this.buf = new Float32Array(2048);
    this.len = 200;
    this.idx = 0;
    this.lp = 0;
    this.damp = 0.994;
    this.bright = 0.45;
    this.active = false;
    this.energy = 0;
  }

  pluck(freq, vel = 0.8, bright = 0.45, damp = 0.994) {
    const period = Math.max(16, Math.min(2040, Math.round(this.sr / Math.max(40, freq))));
    this.len = period;
    this.idx = 0;
    this.damp = damp;
    this.bright = bright;
    this.lp = 0;
    // Pick excitation: crisp broadband noise + bright harmonic comb impulse for rich 500Hz-10kHz content
    let prev = 0;
    for (let i = 0; i < period; i++) {
      const n = (Math.random() * 2 - 1) * vel;
      const pick = Math.sin((i / period) * Math.PI * 6) * 0.22 * vel * bright;
      prev = prev * (1 - bright) + (n + pick) * bright;
      this.buf[i] = prev;
    }
    this.active = true;
    this.energy = vel;
  }

  mute(amount = 0.72) {
    this.damp = amount;
  }

  next() {
    if (!this.active) return 0;
    const i0 = this.idx;
    const i1 = (i0 + 1) % this.len;
    const s = 0.5 * (this.buf[i0] + this.buf[i1]);
    this.lp = this.lp * (1 - this.bright * 0.5) + s * (this.bright * 0.5);
    const out = this.lp * this.damp;
    this.buf[i0] = out;
    this.idx = i1;
    this.energy *= 0.9994;
    if (this.energy < 0.0002) {
      this.active = false;
    }
    return out;
  }
}

/**
 * Procedural Studio Test-Signal Generator (7 musical sources + Live Input).
 */
class TestSignalGen {
  constructor(sr) {
    this.sr = sr;
    this.source = 1; // default: Funk / Disco Guitar (Daft Punk / Talking Heads)
    this.playing = false;
    this.samplePos = 0;
    this.lastStep = -1;

    // 6-string guitar bank
    this.strings = Array.from({ length: 6 }, () => new PluckedString(sr));

    // Drum synth states
    this.kickEnv = 0;
    this.kickPhase = 0;
    this.snareEnv = 0;
    this.snarePhase = 0;
    this.hatEnv = 0;
    this.hatHp = 0;
    this.hatPrev = 0;

    // Pad, Techno Stab & Bass oscillators
    this.padPhases = new Float32Array(12);
    this.padLpfL = 0;
    this.padLpfR = 0;
    this.bassPhase = 0;
    this.bassEnv = 0;
    this.bassFreq = 55;
    this.bassLp = 0;
    this.bassLp2 = 0;
    this.stabEnv = 0;
    this.stabChord = [57, 60, 64, 67];
    this.stabLpL = 0;
    this.stabLpR = 0;

    // Pickup / body EQ & bright presence states
    this.bodyLpL = 0;
    this.bodyLpR = 0;
    this.brightPrevL = 0;
    this.brightPrevR = 0;
  }

  setSource(src) {
    this.source = src | 0;
    this.lastStep = -1;
  }

  setPlaying(p) {
    this.playing = !!p;
    if (!this.playing) {
      for (const s of this.strings) s.mute(0.85);
    }
  }

  _midiToHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  _triggerFunkStep(step) {
    // 16th-note Nile Rodgers / Daft Punk / Talking Heads disco-funk guitar at 118 BPM
    // Bright upper-register triads & 9th chords (rich 500 Hz - 10 kHz harmonic sheen for unmistakable BBD Flanger comb sweep)
    const bar = (step >> 4) & 3;
    const s = step & 15;
    const chords = [
      [59, 64, 67, 71, 74, 78], // Em9 (bright Chic / Daft Punk voicing)
      [57, 62, 66, 69, 73, 76], // Dmaj9 / A13
      [55, 59, 62, 66, 69, 74], // Gmaj9
      [54, 59, 64, 67, 71, 76], // Em9/F# turnaround
    ];
    const chord = chords[bar];

    if (s === 0 || s === 3 || s === 6 || s === 10 || s === 12 || s === 14) {
      const vel = (s === 0 || s === 6 || s === 12) ? 0.94 : 0.78;
      for (let i = 0; i < 6; i++) {
        this.strings[i].pluck(this._midiToHz(chord[i]), vel * (0.78 + i * 0.045), 0.92, 0.9935);
      }
    } else if (s === 2 || s === 5 || s === 8 || s === 9 || s === 13 || s === 15) {
      // Crisp percussive 16th-note funk "chicka" muted strums (broadband HF transients)
      for (let i = 0; i < 5; i++) {
        this.strings[i].pluck(this._midiToHz(chord[i] + 12), 0.56, 0.96, 0.875);
      }
    } else if (s === 1 || s === 4 || s === 7 || s === 11) {
      for (const st of this.strings) st.mute(0.91);
    }
  }

  _triggerRockStep(step) {
    // Heavy rock / metal power-chord riff (E5 - G5 - A5 - C5/B5) with tight palm-muted chugs
    const bar = (step >> 4) & 3;
    const s = step & 15;
    const roots = [40, 40, 43, 45]; // E2, E2, G2, A2
    let root = roots[bar];
    if (bar === 3 && s >= 8) root = 47; // B2 turnaround

    const notes = [root, root + 7, root + 12, root + 19];
    if (s === 0 || s === 6 || s === 12) {
      // Big ringing power chord
      for (let i = 0; i < notes.length; i++) {
        this.strings[i].pluck(this._midiToHz(notes[i]), 0.95, 0.86, 0.9968);
      }
    } else if (s === 2 || s === 3 || s === 4 || s === 8 || s === 9 || s === 10 || s === 14 || s === 15) {
      // Tight palm-muted chug on low root + fifth
      this.strings[0].pluck(this._midiToHz(root), 0.88, 0.78, 0.935);
      this.strings[1].pluck(this._midiToHz(root + 7), 0.72, 0.74, 0.925);
    }
  }

  _triggerNewWaveStep(step) {
    // Shimmering Post-Punk / New Wave arpeggio (The Cure / The Police style add9 voicings)
    const bar = (step >> 4) & 3;
    const s = step & 15;
    const arps = [
      [52, 59, 64, 66, 67, 71, 67, 64], // Em(add9)
      [48, 55, 60, 62, 64, 67, 64, 60], // C(add9)
      [45, 52, 57, 59, 60, 64, 60, 57], // Am(add9)
      [47, 54, 59, 61, 64, 66, 64, 59], // Bsus4(add9)
    ];
    const arp = arps[bar];
    const idx = s & 7;
    const voice = s % 6;
    const vel = (s % 4 === 0) ? 0.92 : 0.74;
    this.strings[voice].pluck(this._midiToHz(arp[idx]), vel, 0.89, 0.9962);
    // Subtle shimmering octave double on downbeats
    if (s === 0 || s === 8) {
      this.strings[(voice + 3) % 6].pluck(this._midiToHz(arp[idx] + 12), 0.52, 0.94, 0.9955);
    }
  }

  _triggerBluesStep(step) {
    // Soulful Blues lead & double-stops in A7 / A minor pentatonic
    const bar = (step >> 4) & 3;
    const s = step & 15;
    // Double-stop chord stab on downbeats
    if (s === 0) {
      const chords = [
        [45, 52, 55, 61], // A7
        [50, 54, 57, 60], // D7
        [45, 52, 55, 61], // A7
        [52, 56, 59, 62], // E7
      ];
      const ch = chords[bar];
      for (let i = 0; i < 4; i++) {
        this.strings[i].pluck(this._midiToHz(ch[i]), 0.76, 0.74, 0.995);
      }
    }
    // Expressive pentatonic lead licks & double-stops
    const phrase = [
      [0, 69], [3, 72], [4, 74], [6, 76], [8, 74], [10, 72], [12, 69], [14, 67],
    ];
    for (let i = 0; i < phrase.length; i++) {
      if (phrase[i][0] === s) {
        const note = phrase[i][1] + (bar === 1 ? 5 : bar === 3 ? 2 : 0);
        this.strings[4].pluck(this._midiToHz(note), 0.92, 0.82, 0.9965);
        if (s === 4 || s === 6 || s === 12) {
          // Blues double-stop 4th below
          this.strings[5].pluck(this._midiToHz(note - 5), 0.74, 0.78, 0.9955);
        }
      }
    }
  }

  _triggerDrumStep(step) {
    const s = step & 15;
    // Punchy studio drum groove for VM-COMP / 1176 / Bus Glue auditioning
    if (s === 0 || s === 6 || s === 8 || s === 14) {
      this.kickEnv = 1.0;
      this.kickPhase = 0;
    }
    if (s === 4 || s === 12 || (s === 15 && ((step >> 4) & 1)) || s === 9) {
      this.snareEnv = (s === 9 || s === 15) ? 0.36 : 0.98;
      this.snarePhase = 0;
    }
    if ((s & 1) === 0 || s === 11 || s === 15) {
      this.hatEnv = (s === 2 || s === 10) ? 0.72 : 0.42;
    }
  }

  _triggerTechnoStep(step) {
    const bar = (step >> 4) & 3;
    const s = step & 15;
    // 4-on-the-floor club kick + crisp offbeat open hat
    if ((s & 3) === 0) {
      this.kickEnv = 1.0;
      this.kickPhase = 0;
    }
    if ((s & 3) === 2) {
      this.hatEnv = 0.76;
    } else if (s === 7 || s === 15) {
      this.hatEnv = 0.36;
    }
    // Driving 16th-note acid/techno synth bass
    const bassSeq = [33, 33, 45, 33, 36, 33, 40, 33, 33, 45, 33, 43, 36, 33, 40, 43];
    const rootShift = bar === 2 ? 3 : bar === 3 ? -2 : 0;
    this.bassFreq = this._midiToHz(bassSeq[s] + rootShift);
    this.bassEnv = (s % 4 === 2 || s === 0) ? 0.98 : 0.68;

    // Hypnotic dub-techno chord stabs
    if (s === 3 || s === 10 || (bar === 3 && s === 14)) {
      const stabs = [
        [57, 60, 64, 67], // Am7
        [57, 60, 64, 71], // Am9
        [60, 63, 67, 70], // Cm7
        [55, 58, 62, 65], // Gm7
      ];
      this.stabChord = stabs[bar];
      this.stabEnv = 0.95;
    }
  }

  _triggerMixStep(step) {
    this._triggerDrumStep(step);
    const bar = (step >> 4) & 3;
    const s = step & 15;
    // Bassline: Cm - Ab - Fm - G
    const bassRoots = [36, 32, 29, 31];
    if (s === 0 || s === 3 || s === 6 || s === 8 || s === 10 || s === 14) {
      let note = bassRoots[bar];
      if (s === 10) note += 7;
      if (s === 14) note += 12;
      this.bassFreq = this._midiToHz(note);
      this.bassEnv = 0.9;
    }
    // Bright funky guitar stab
    if (s === 2 || s === 6 || s === 10 || s === 14) {
      const chords = [
        [60, 63, 67, 70],
        [56, 60, 63, 67],
        [53, 56, 60, 63],
        [55, 59, 62, 65],
      ];
      const ch = chords[bar];
      for (let i = 0; i < 4; i++) {
        this.strings[i].pluck(this._midiToHz(ch[i]), 0.62, 0.85, 0.988);
      }
    }
  }

  fill(outL, outR, n) {
    if (!this.playing || this.source === 0) {
      outL.fill(0, 0, n);
      outR.fill(0, 0, n);
      return;
    }

    const sr = this.sr;
    const bpmMap = { 1: 118, 2: 128, 3: 124, 4: 96, 5: 112, 6: 128, 7: 114 };
    const bpm = bpmMap[this.source] || 116;
    const samplesPer16th = (sr * 60) / (bpm * 4);

    for (let i = 0; i < n; i++) {
      const step = Math.floor(this.samplePos / samplesPer16th);
      if (step !== this.lastStep) {
        this.lastStep = step;
        if (this.source === 1) this._triggerFunkStep(step);
        else if (this.source === 2) this._triggerRockStep(step);
        else if (this.source === 3) this._triggerNewWaveStep(step);
        else if (this.source === 4) this._triggerBluesStep(step);
        else if (this.source === 5) this._triggerDrumStep(step);
        else if (this.source === 6) this._triggerTechnoStep(step);
        else if (this.source === 7) this._triggerMixStep(step);
      }

      let l = 0;
      let r = 0;

      // Guitar strings (Sources 1, 2, 3, 4, 7)
      if (this.source === 1 || this.source === 2 || this.source === 3 || this.source === 4 || this.source === 7) {
        let gL = 0;
        let gR = 0;
        for (let k = 0; k < 6; k++) {
          const s = this.strings[k].next();
          const pan = (k % 2 === 0) ? 0.56 : 0.44;
          gL += s * pan;
          gR += s * (1 - pan);
        }
        const gain = this.source === 2 ? 0.78 : (this.source === 7 ? 0.38 : (this.source === 1 ? 0.78 : 0.72));
        this.bodyLpL += 0.28 * (gL * gain - this.bodyLpL);
        this.bodyLpR += 0.28 * (gR * gain - this.bodyLpR);
        // Subtle single-coil bright air shelf for Funk / New Wave so BBD Flanger comb-sweep pops unmistakably
        const hpL = gL * gain - this.brightPrevL;
        const hpR = gR * gain - this.brightPrevR;
        this.brightPrevL = gL * gain;
        this.brightPrevR = gR * gain;
        const sheen = (this.source === 1 || this.source === 3) ? 0.36 : 0.12;
        l += gL * gain * 0.68 + this.bodyLpL * 0.32 + hpL * sheen;
        r += gR * gain * 0.68 + this.bodyLpR * 0.32 + hpR * sheen;
      }

      // Drums (Sources 5, 6, 7)
      if (this.source === 5 || this.source === 6 || this.source === 7) {
        let dL = 0;
        let dR = 0;
        if (this.kickEnv > 0.0005) {
          const kFreq = (this.source === 6 ? 48 : 44) + 145 * Math.pow(this.kickEnv, 3.1);
          this.kickPhase += (2 * Math.PI * kFreq) / sr;
          const kick = Math.sin(this.kickPhase) * this.kickEnv * 0.82;
          dL += kick;
          dR += kick;
          this.kickEnv *= this.source === 6 ? 0.9985 : 0.9988;
        }
        if (this.snareEnv > 0.0005) {
          this.snarePhase += (2 * Math.PI * 198) / sr;
          const body = Math.sin(this.snarePhase) * Math.pow(this.snareEnv, 2.2) * 0.46;
          const noise = (Math.random() * 2 - 1) * this.snareEnv * 0.46;
          dL += body + noise * 0.94;
          dR += body + noise * 1.06;
          this.snareEnv *= 0.9983;
        }
        if (this.hatEnv > 0.0005) {
          const raw = Math.random() * 2 - 1;
          this.hatHp = 0.86 * (this.hatHp + raw - this.hatPrev);
          this.hatPrev = raw;
          const hat = this.hatHp * this.hatEnv * 0.30;
          dL += hat * 0.85;
          dR += hat * 1.15;
          this.hatEnv *= this.source === 6 ? 0.9968 : 0.995;
        }
        const dMix = this.source === 7 ? 0.66 : (this.source === 6 ? 0.62 : 0.95);
        l += dL * dMix;
        r += dR * dMix;
      }

      // Club Techno Acid Bass & Chord Stabs (Source 6)
      if (this.source === 6) {
        if (this.bassEnv > 0.001) {
          this.bassPhase = (this.bassPhase + this.bassFreq / sr) % 1;
          const saw = (this.bassPhase * 2 - 1) * 0.78 + (this.bassPhase < 0.5 ? 0.32 : -0.32);
          const cut = clamp01(0.06 + 0.36 * this.bassEnv * this.bassEnv);
          this.bassLp += cut * (saw - this.bassLp);
          this.bassLp2 += cut * (this.bassLp - this.bassLp2);
          const acid = this.bassLp2 * this.bassEnv * 0.48;
          l += acid;
          r += acid;
          this.bassEnv *= 0.9987;
        }
        if (this.stabEnv > 0.001) {
          let sL = 0, sR = 0;
          for (let v = 0; v < 4; v++) {
            const hz = this._midiToHz(this.stabChord[v]);
            const p0 = (this.padPhases[v * 2] + hz / sr) % 1;
            const p1 = (this.padPhases[v * 2 + 1] + (hz * 1.004) / sr) % 1;
            this.padPhases[v * 2] = p0;
            this.padPhases[v * 2 + 1] = p1;
            sL += (p0 * 2 - 1) * 0.16;
            sR += (p1 * 2 - 1) * 0.16;
          }
          const sCut = 0.08 + 0.38 * this.stabEnv;
          this.stabLpL += sCut * (sL - this.stabLpL);
          this.stabLpR += sCut * (sR - this.stabLpR);
          l += this.stabLpL * this.stabEnv * 0.55;
          r += this.stabLpR * this.stabEnv * 0.55;
          this.stabEnv *= 0.9989;
        }
      }

      // Warm Synth Pad & Bass (Source 7: Full Studio Mix Loop)
      if (this.source === 7) {
        const bar = (step >> 4) & 3;
        const padChords = [
          [48, 55, 63, 67, 70, 74], // Cm9
          [44, 51, 56, 63, 67, 72], // Abmaj7
          [41, 48, 56, 60, 63, 67], // Fm9
          [43, 50, 59, 62, 65, 68], // G7b9
        ];
        const ch = padChords[bar];
        let pL = 0;
        let pR = 0;
        for (let v = 0; v < 6; v++) {
          const baseHz = this._midiToHz(ch[v]);
          const detune = (v % 2 === 0 ? 1.003 : 0.997);
          const p0 = (this.padPhases[v * 2] + baseHz / sr) % 1;
          const p1 = (this.padPhases[v * 2 + 1] + (baseHz * detune) / sr) % 1;
          this.padPhases[v * 2] = p0;
          this.padPhases[v * 2 + 1] = p1;
          const saw0 = (p0 * 2 - 1) * 0.55 + (Math.abs(p0 * 4 - 2) - 1) * 0.45;
          const saw1 = (p1 * 2 - 1) * 0.55 + (Math.abs(p1 * 4 - 2) - 1) * 0.45;
          pL += saw0 * 0.14;
          pR += saw1 * 0.14;
        }
        const cutoff = 0.055 + 0.045 * Math.sin(this.samplePos * 0.000045);
        this.padLpfL += cutoff * (pL - this.padLpfL);
        this.padLpfR += cutoff * (pR - this.padLpfR);
        l += this.padLpfL * 0.34;
        r += this.padLpfR * 0.34;

        if (this.bassEnv > 0.001) {
          this.bassPhase = (this.bassPhase + this.bassFreq / sr) % 1;
          const rawBass = ((this.bassPhase * 2 - 1) * 0.6 + Math.sin(this.bassPhase * Math.PI * 2) * 0.6) * this.bassEnv;
          this.bassLp += 0.14 * (rawBass - this.bassLp);
          l += this.bassLp * 0.38;
          r += this.bassLp * 0.38;
          this.bassEnv *= 0.9993;
        }
      }

      // Soft safety clip
      outL[i] = Math.tanh(l);
      outR[i] = Math.tanh(r);
      this.samplePos++;
    }
  }
}

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

class VoltProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this._exports = null;
    this._ready = false;
    this._memBuf = null;
    this._ptrInL = 0;
    this._ptrInR = 0;
    this._ptrOutL = 0;
    this._ptrOutR = 0;
    this._ptrTelem = 0;
    this._inL = null;
    this._inR = null;
    this._outL = null;
    this._outR = null;
    this._telem = null;
    this._telemCopy = new Float32Array(TELEM_LEN);
    this._blockCount = 0;
    this._pending = [];
    this._gen = new TestSignalGen(sampleRate);
    // Voice & Restoration rack telemetry + user file player (source 8)
    this._ptrRack = 0;
    this._rackLen = 0;
    this._rack = null;
    this._rackCopy = null;
    this._fileL = null;
    this._fileR = null;
    this._filePos = 0;
    this._fileLoop = true;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'init') {
        this._initWasm(msg);
        return;
      }
      if (msg.type === 'source') {
        this._gen.setSource(msg.source);
        return;
      }
      if (msg.type === 'playing') {
        this._gen.setPlaying(msg.playing);
        return;
      }
      if (msg.type === 'fileBuffer') {
        this._fileL = msg.l || null;
        this._fileR = msg.r || msg.l || null;
        this._filePos = 0;
        return;
      }
      if (msg.type === 'fileSeek') {
        if (this._fileL) this._filePos = Math.max(0, Math.min(this._fileL.length - 1, Math.floor(msg.pos * this._fileL.length)));
        return;
      }
      if (msg.type === 'fileLoop') {
        this._fileLoop = !!msg.loop;
        return;
      }
      if (!this._ready) {
        this._pending.push(msg);
        return;
      }
      this._handleMessage(msg);
    };

    const opts = options && options.processorOptions;
    if (opts && opts.sync && opts.wasmModule) {
      // Offline render path: synchronous instantiation so the very first block is processed.
      this._initWasmSync(opts);
    } else if (opts && (opts.wasmBytes || opts.wasmModule)) {
      this._initWasm(opts);
    }
  }

  _initWasmSync(opts) {
    const instance = new WebAssembly.Instance(opts.wasmModule, {});
    this._bindInstance(instance);
    if (opts.fileL) {
      this._fileL = opts.fileL;
      this._fileR = opts.fileR || opts.fileL;
      this._fileLoop = false;
    }
    if (typeof opts.source === 'number') this._gen.setSource(opts.source);
    if (opts.playing) this._gen.setPlaying(true);
    this._ready = true;
    for (const m of opts.initMessages || []) this._handleMessage(m);
  }

  _bindInstance(instance) {
    const exp = instance.exports;
    this._exports = exp;
    exp.volt_init(sampleRate);
    this._ptrInL = exp.volt_in_l_ptr();
    this._ptrInR = exp.volt_in_r_ptr();
    this._ptrOutL = exp.volt_out_l_ptr();
    this._ptrOutR = exp.volt_out_r_ptr();
    this._ptrTelem = exp.volt_telemetry_ptr();
    if (exp.volt_rack_telemetry_ptr) {
      this._ptrRack = exp.volt_rack_telemetry_ptr();
      this._rackLen = exp.volt_rack_telemetry_len();
      this._rackCopy = new Float32Array(this._rackLen);
    }
    this._refreshViews();
  }

  async _initWasm(opts) {
    try {
      let instance;
      if (opts.wasmModule instanceof WebAssembly.Module) {
        instance = await WebAssembly.instantiate(opts.wasmModule, {});
      } else if (opts.wasmBytes) {
        const res = await WebAssembly.instantiate(opts.wasmBytes, {});
        instance = res.instance;
      } else {
        throw new Error('Missing wasmBytes or wasmModule');
      }

      const exp = instance.exports;
      this._exports = exp;
      exp.volt_init(sampleRate);
      this._ptrInL = exp.volt_in_l_ptr();
      this._ptrInR = exp.volt_in_r_ptr();
      this._ptrOutL = exp.volt_out_l_ptr();
      this._ptrOutR = exp.volt_out_r_ptr();
      this._ptrTelem = exp.volt_telemetry_ptr();
      if (exp.volt_rack_telemetry_ptr) {
        this._ptrRack = exp.volt_rack_telemetry_ptr();
        this._rackLen = exp.volt_rack_telemetry_len();
        this._rackCopy = new Float32Array(this._rackLen);
      }
      this._refreshViews();

      if (typeof opts.preset === 'number') {
        exp.volt_load_preset(opts.preset >>> 0);
      }

      this._ready = true;
      for (const msg of this._pending) {
        this._handleMessage(msg);
      }
      this._pending.length = 0;

      this.port.postMessage({ type: 'ready', sampleRate });
    } catch (err) {
      this.port.postMessage({
        type: 'error',
        message: err && err.message ? err.message : String(err),
      });
    }
  }

  _refreshViews() {
    if (!this._exports) return;
    const buf = this._exports.memory.buffer;
    if (this._memBuf !== buf) {
      this._memBuf = buf;
      this._inL = new Float32Array(buf, this._ptrInL, MAX_BLOCK);
      this._inR = new Float32Array(buf, this._ptrInR, MAX_BLOCK);
      this._outL = new Float32Array(buf, this._ptrOutL, MAX_BLOCK);
      this._outR = new Float32Array(buf, this._ptrOutR, MAX_BLOCK);
      this._telem = new Float32Array(buf, this._ptrTelem, TELEM_LEN);
      if (this._ptrRack) this._rack = new Float32Array(buf, this._ptrRack, this._rackLen);
    }
  }

  _loadBinaryPayload(fnName, bytes, eventType, name) {
    const exp = this._exports;
    if (!exp || !exp.volt_alloc || !exp[fnName]) {
      this.port.postMessage({ type: eventType, ok: false, name, error: 'WASM loader export missing' });
      return;
    }
    try {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const len = u8.byteLength;
      if (len === 0) {
        this.port.postMessage({ type: eventType, ok: false, name, error: 'Empty file' });
        return;
      }
      const ptr = exp.volt_alloc(len >>> 0);
      if (!ptr) {
        this.port.postMessage({ type: eventType, ok: false, name, error: 'WASM allocation failed' });
        return;
      }
      // Memory may have grown during volt_alloc; refresh views before writing
      const dst = new Uint8Array(exp.memory.buffer, ptr, len);
      dst.set(u8);
      const res = exp[fnName](ptr >>> 0, len >>> 0);
      if (exp.volt_free) {
        exp.volt_free(ptr >>> 0, len >>> 0);
      }
      this._refreshViews();
      this.port.postMessage({ type: eventType, ok: res !== 0, name, bytesLen: len, code: res });
    } catch (err) {
      this.port.postMessage({
        type: eventType,
        ok: false,
        name,
        error: err && err.message ? err.message : String(err),
      });
    }
  }

  _handleMessage(msg) {
    const exp = this._exports;
    if (!exp) return;

    switch (msg.type) {
      case 'param':
        exp.volt_set_param(msg.slot >>> 0, msg.param >>> 0, +msg.value);
        break;
      case 'bypass':
        exp.volt_set_bypass(msg.slot >>> 0, msg.bypassed ? 1 : 0);
        break;
      case 'preset':
        exp.volt_load_preset(msg.index >>> 0);
        break;
      case 'rackParam':
        if (exp.volt_rack_set_param) exp.volt_rack_set_param(msg.param >>> 0, +msg.value);
        break;
      case 'rackCmd':
        if (exp.volt_rack_command) exp.volt_rack_command(msg.cmd >>> 0);
        break;
      case 'loadNeural':
        this._loadBinaryPayload('volt_load_neural_model', msg.bytes, 'neuralLoaded', msg.name || 'custom.nam');
        break;
      case 'loadCabIr':
        this._loadBinaryPayload('volt_load_cab_ir', msg.bytes, 'cabIrLoaded', msg.name || 'custom.wav');
        break;
      case 'loadPmsWasm':
        this._initPmsWasm(msg.bytes);
        break;
      case 'pmsProgram':
        if (this._pmsExports && this._pmsExports.pms_load_program) {
          this._pmsExports.pms_load_program(msg.index >>> 0);
        }
        break;
      case 'pmsNoteOn':
        if (this._pmsExports && this._pmsExports.pms_note_on) {
          this._pmsExports.pms_note_on(msg.note & 127, msg.vel & 127);
        }
        break;
      case 'pmsNoteOff':
        if (this._pmsExports && this._pmsExports.pms_note_off) {
          this._pmsExports.pms_note_off(msg.note & 127, (msg.rel ?? 64) & 127);
        }
        break;
      case 'pmsCc':
        if (this._pmsExports && this._pmsExports.pms_cc) {
          this._pmsExports.pms_cc(msg.cc & 127, msg.val & 127);
        }
        break;
      case 'pmsPitchBend':
        if (this._pmsExports && this._pmsExports.pms_pitch_bend) {
          this._pmsExports.pms_pitch_bend(msg.val14 & 16383);
        }
        break;
      case 'pmsPanic':
        if (this._pmsExports && this._pmsExports.pms_panic) {
          this._pmsExports.pms_panic();
        }
        break;
      case 'stageEnabled':
        if (exp.volt_stage_set_enabled) exp.volt_stage_set_enabled(msg.enabled ? 1 : 0);
        break;
      case 'stageRoom':
        if (exp.volt_stage_set_room) {
          exp.volt_stage_set_room(+msg.width, +msg.depth, +msg.height, msg.material >>> 0);
        }
        break;
      case 'stagePose':
        if (exp.volt_stage_set_pose) {
          exp.volt_stage_set_pose(+msg.x, +msg.y, +msg.z, +msg.yaw, +(msg.endpin ?? 0.2));
        }
        break;
      case 'stageMic':
        if (exp.volt_stage_set_mic) {
          exp.volt_stage_set_mic(msg.kind >>> 0, +msg.x, +msg.y, +msg.z);
        }
        break;
      case 'stageMix':
        if (exp.volt_stage_set_mix) {
          exp.volt_stage_set_mix(+msg.direct, +msg.early, +msg.late, +(msg.feedback ?? 0.12));
        }
        break;
      default:
        break;
    }
  }

  async _initPmsWasm(bytes) {
    if (!bytes) return;
    try {
      const res = await WebAssembly.instantiate(bytes, {});
      const pexp = res.instance.exports;
      pexp.pms_init(sampleRate);
      this._pmsExports = pexp;
      this._pmsPtrL = pexp.pms_out_l_ptr();
      this._pmsPtrR = pexp.pms_out_r_ptr();
      this._pmsMemBuf = null;
      this._refreshPmsViews();
      this.port.postMessage({ type: 'pmsReady' });
    } catch (err) {
      this.port.postMessage({
        type: 'pmsError',
        message: err && err.message ? err.message : String(err),
      });
    }
  }

  _refreshPmsViews() {
    if (!this._pmsExports) return;
    const buf = this._pmsExports.memory.buffer;
    if (this._pmsMemBuf !== buf) {
      this._pmsMemBuf = buf;
      this._pmsOutL = new Float32Array(buf, this._pmsPtrL, MAX_BLOCK);
      this._pmsOutR = new Float32Array(buf, this._pmsPtrR, MAX_BLOCK);
    }
  }

  process(inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const dstL = output[0];
    const dstR = output.length > 1 ? output[1] : null;
    const n = Math.min(dstL.length, MAX_BLOCK);

    if (!this._ready || !this._exports) {
      dstL.fill(0);
      if (dstR) dstR.fill(0);
      return true;
    }

    this._refreshViews();

    // Fill WASM input buffers from either live input or internal procedural generator
    if (this._gen.source === 0) {
      const inp = inputs[0];
      if (inp && inp.length > 0 && inp[0]) {
        this._inL.set(inp[0].subarray(0, n));
        if (inp.length > 1 && inp[1]) {
          this._inR.set(inp[1].subarray(0, n));
        } else {
          this._inR.set(inp[0].subarray(0, n));
        }
      } else {
        this._inL.fill(0, 0, n);
        this._inR.fill(0, 0, n);
      }
    } else if (this._gen.source === 8) {
      const fl = this._fileL;
      const fr = this._fileR;
      if (fl && this._gen.playing) {
        const len = fl.length;
        for (let i = 0; i < n; i++) {
          if (this._filePos >= len) {
            if (this._fileLoop) this._filePos = 0;
            else { this._inL[i] = 0; this._inR[i] = 0; continue; }
          }
          this._inL[i] = fl[this._filePos];
          this._inR[i] = fr[this._filePos];
          this._filePos++;
        }
      } else {
        this._inL.fill(0, 0, n);
        this._inR.fill(0, 0, n);
      }
    } else if (this._gen.source === 9) {
      if (this._pmsExports) {
        this._pmsExports.pms_render(n >>> 0);
        this._refreshPmsViews();
        this._inL.set(this._pmsOutL.subarray(0, n));
        this._inR.set(this._pmsOutR.subarray(0, n));
      } else {
        this._inL.fill(0, 0, n);
        this._inR.fill(0, 0, n);
      }
    } else {
      this._gen.fill(this._inL, this._inR, n);
    }

    // Run Rust/WASM DSP chain
    this._exports.volt_process(n >>> 0);
    this._refreshViews();

    // Copy WASM stereo output to WebAudio output
    dstL.set(this._outL.subarray(0, n));
    if (dstR) {
      dstR.set(this._outR.subarray(0, n));
    }

    // Post telemetry snapshot at ~45–60 fps
    this._blockCount++;
    if (this._blockCount >= TELEM_STRIDE_BLOCKS) {
      this._blockCount = 0;
      this._telemCopy.set(this._telem);
      let rack = null;
      if (this._rack) {
        this._rackCopy.set(this._rack);
        rack = this._rackCopy;
      }
      const filePos = this._fileL ? this._filePos / this._fileL.length : -1;
      const stagePressure = this._exports.volt_stage_room_pressure
        ? this._exports.volt_stage_room_pressure()
        : 0;
      this.port.postMessage({
        type: 'telemetry',
        data: this._telemCopy,
        rack,
        filePos,
        stagePressure,
      });
    }

    return true;
  }
}

registerProcessor('volt-processor', VoltProcessor);
