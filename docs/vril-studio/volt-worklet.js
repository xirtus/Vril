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

/**
 * Hybrid Forge — two PMS physical models played together and fused into one instrument.
 *   morph : equal-power crossfade A → B
 *   fuse  : cross-synthesis; A's excitation (pitch, attack, bow/breath noise) is reshaped by
 *           B's live spectral envelope across 20 log-spaced bands (A "played through" B's body)
 *   ring  : A × B ring product for metallic, inharmonic chimeras
 */
/**
 * AgeStage: audible Wear / Age for the PMS instrument (A and the forged hybrid).
 * 0 = pure 7 ms delay (transparent). Rising age adds wow + flutter + drift, a closing
 * top end and thinning lows, soft saturation, hiss + mains hum, crackle/pops and
 * (past half) tape-style dropouts.
 */
class AgeStage {
  constructor(sr) {
    this.sr = sr;
    this.amt = 0; this.cur = 0;
    this.N = 8192; this.bL = new Float32Array(this.N); this.bR = new Float32Array(this.N); this.w = 0;
    this.phW = 0; this.phF = 0; this.phH = 0;
    this.drift = 0; this.driftT = 0; this.driftC = 0;
    this.l1L = 0; this.l2L = 0; this.l1R = 0; this.l2R = 0;
    this.hpL = 0; this.hpR = 0; this.hxL = 0; this.hxR = 0;
    this.crk = 0; this.crkR = 0;
    this.drop = 1; this.dropT = 1; this.dropHold = 0;
    this.seed = 0x9e3779b9;
  }
  rand() { let x = this.seed; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.seed = x >>> 0; return this.seed / 4294967296; }
  set(a) { this.amt = Math.max(0, Math.min(1, +a || 0)); }
  process(L, R, n) {
    const sr = this.sr, N = this.N, mask = N - 1;
    this.cur += (this.amt - this.cur) * Math.min(1, n / (0.08 * sr));
    const a = this.cur, a15 = Math.pow(a, 1.5), a2 = a * a;
    const base = 0.007 * sr;
    const wowD = 0.0042 * a15 * sr, fltD = 0.00016 * a * sr, drD = 0.0016 * a * sr;
    const fc = 18500 * Math.pow(2400 / 18500, a);
    const kl = 1 - Math.exp(-2 * Math.PI * fc / sr);
    const kh = 1 - Math.exp(-2 * Math.PI * (18 + 170 * a) / sr);
    const drive = 1 + 2.6 * a;
    const hiss = 0.0042 * a, hum = 0.0014 * a;
    const pCrk = a2 * 22 / sr, pPop = a2 * a * 1.6 / sr, pDrop = Math.max(0, a - 0.5) * 0.7 / sr;
    const dW = 2 * Math.PI * 0.55 / sr, dF = 2 * Math.PI * 7.3 / sr, dH = 2 * Math.PI * 60 / sr;
    const active = a > 0.0015;
    for (let i = 0; i < n; i++) {
      this.bL[this.w] = L[i]; this.bR[this.w] = R[i];
      let d = base;
      if (active) {
        this.phW += dW; this.phF += dF; this.phH += dH;
        if (this.phW > 6.283185307) this.phW -= 6.283185307;
        if (this.phF > 6.283185307) this.phF -= 6.283185307;
        if (this.phH > 6.283185307) this.phH -= 6.283185307;
        if (--this.driftC <= 0) { this.driftT = this.rand() * 2 - 1; this.driftC = (0.4 + this.rand()) * sr; }
        this.drift += (this.driftT - this.drift) * (3 / sr);
        d += Math.sin(this.phW) * wowD + Math.sin(this.phF) * fltD + this.drift * drD;
      }
      let rp = this.w - d; if (rp < 0) rp += N;
      const i0 = Math.floor(rp), fr = rp - i0, i1 = (i0 + 1) & mask;
      let xl = this.bL[i0 & mask] * (1 - fr) + this.bL[i1] * fr;
      let xr = this.bR[i0 & mask] * (1 - fr) + this.bR[i1] * fr;
      this.w = (this.w + 1) & mask;
      if (active) {
        const nz = (this.rand() * 2 - 1) * hiss;
        const hm = hum * (Math.sin(this.phH) + 0.45 * Math.sin(3 * this.phH));
        xl = Math.tanh(xl * drive) / drive + nz + hm;
        xr = Math.tanh(xr * drive) / drive + nz * 0.8 + hm;
        this.l1L += kl * (xl - this.l1L); this.l2L += kl * (this.l1L - this.l2L);
        this.l1R += kl * (xr - this.l1R); this.l2R += kl * (this.l1R - this.l2R);
        this.hpL += kh * (this.l2L - this.hpL); this.hpR += kh * (this.l2R - this.hpR);
        xl = this.l2L - this.hpL; xr = this.l2R - this.hpR;
        const r = this.rand();
        if (r < pPop) { this.crk = (this.rand() < 0.5 ? -1 : 1) * 0.22 * a; this.crkR = this.crk * 0.7; }
        else if (r < pPop + pCrk) { this.crk += (this.rand() - 0.5) * 0.12 * a; this.crkR = this.crk * (0.4 + this.rand() * 0.6); }
        xl += this.crk; xr += this.crkR; this.crk *= 0.55; this.crkR *= 0.55;
        if (this.dropHold > 0) { if (--this.dropHold === 0) this.dropT = 1; }
        else if (this.rand() < pDrop) { this.dropT = 0.12 + this.rand() * 0.3; this.dropHold = Math.floor((0.03 + this.rand() * 0.12) * sr); }
        this.drop += (this.dropT - this.drop) * 0.004;
        xl *= this.drop; xr *= this.drop;
      }
      L[i] = xl; R[i] = xr;
    }
  }
}

const FORGE_BANDS = 20;
class HybridForge {
  constructor(sr) {
    this.sr = sr;
    this.on = false;
    this.morph = 0.5; this.fuse = 0; this.ring = 0;
    this.m = 0.5; this.f = 0; this.r = 0;
    this.k = 1 - Math.exp(-1 / (0.02 * sr)); // 20 ms parameter glide
    this.atk = 1 - Math.exp(-1 / (0.004 * sr));
    this.rel = 1 - Math.exp(-1 / (0.07 * sr));
    this.gk = 1 - Math.exp(-1 / (0.006 * sr));
    this.bands = [];
    for (let i = 0; i < FORGE_BANDS; i++) {
      const fc = 90 * Math.pow(11000 / 90, i / (FORGE_BANDS - 1));
      const w0 = (2 * Math.PI * fc) / sr;
      const q = 4.2;
      const al = Math.sin(w0) / (2 * q);
      const a0 = 1 + al;
      this.bands.push({
        b0: al / a0, b2: -al / a0, a1: (-2 * Math.cos(w0)) / a0, a2: (1 - al) / a0,
        l1: 0, l2: 0, r1: 0, r2: 0, m1: 0, m2: 0, envA: 0, envB: 0, g: 1,
      });
    }
    this.scope = { a: new Float32Array(1024), b: new Float32Array(1024), h: new Float32Array(1024), w: 0 };
  }

  set(p) {
    if (p.on !== undefined) this.on = !!p.on;
    if (p.morph !== undefined) this.morph = Math.min(1, Math.max(0, +p.morph));
    if (p.fuse !== undefined) this.fuse = Math.min(1, Math.max(0, +p.fuse));
    if (p.ring !== undefined) this.ring = Math.min(1, Math.max(0, +p.ring));
  }

  process(aL, aR, bL, bR, oL, oR, n) {
    const B = this.bands, k = this.k, atk = this.atk, rel = this.rel, gk = this.gk;
    const sc = this.scope;
    if (!(this.sa >= 0)) { this.sa = 0; this.sb = 0; this.pres = 0; this.gm = 1; this.ek = 1 - Math.exp(-1 / (0.15 * this.sr)); }
    const ek = this.ek;
    for (let i = 0; i < n; i++) {
      this.m += k * (this.morph - this.m);
      this.f += k * (this.fuse - this.f);
      this.r += k * (this.ring - this.r);
      const xl = aL[i], xr = aR[i];
      let yl = bL[i], yr = bR[i];
      if (!Number.isFinite(yl)) yl = 0;
      if (!Number.isFinite(yr)) yr = 0;
      // Presence: when B is silent (out of range, not yet played, decayed) the hybrid falls back to A
      // instead of morphing into silence. B is also loudness-matched to A so the crossfade stays level.
      this.sa += ek * (Math.abs(xl) + Math.abs(xr) - this.sa);
      this.sb += ek * (Math.abs(yl) + Math.abs(yr) - this.sb);
      const tp = Math.min(1, this.sb / (0.12 * this.sa + 2e-4));
      this.pres += k * (tp - this.pres);
      const tg = this.sa > 2e-3 && this.sb > 1e-4 ? Math.min(3, Math.max(0.5, this.sa / this.sb)) : 1;
      this.gm += ek * (tg - this.gm);
      yl *= this.gm; yr *= this.gm;
      const pm = this.m * this.pres, pf = this.f * this.pres, pr = this.r * this.pres;
      const ga = Math.cos(pm * Math.PI * 0.5), gb = Math.sin(pm * Math.PI * 0.5);
      let L = xl * ga + yl * gb, R = xr * ga + yr * gb;
      if (pf > 0.002) {
        const ym = 0.5 * (yl + yr);
        let fl = 0, fr = 0;
        for (let j = 0; j < FORGE_BANDS; j++) {
          const b = B[j];
          const ol = b.b0 * xl + b.l1; b.l1 = -b.a1 * ol + b.l2; b.l2 = b.b2 * xl - b.a2 * ol;
          const or = b.b0 * xr + b.r1; b.r1 = -b.a1 * or + b.r2; b.r2 = b.b2 * xr - b.a2 * or;
          const om = b.b0 * ym + b.m1; b.m1 = -b.a1 * om + b.m2; b.m2 = b.b2 * ym - b.a2 * om;
          const ea = Math.abs(0.5 * (ol + or)), eb = Math.abs(om);
          b.envA += (ea > b.envA ? atk : rel) * (ea - b.envA);
          b.envB += (eb > b.envB ? atk : rel) * (eb - b.envB);
          const tg = Math.min(10, b.envB / (b.envA + 2e-5));
          b.g += gk * (tg - b.g);
          fl += ol * b.g; fr += or * b.g;
        }
        // the hybrid keeps A's pitch & attack but B's body; at full morph B's own sound fades back in
        fl = fl * 1.6 * (1 - 0.5 * pm) + yl * 0.5 * pm;
        fr = fr * 1.6 * (1 - 0.5 * pm) + yr * 0.5 * pm;
        L += (fl - L) * pf; R += (fr - R) * pf;
      }
      if (pr > 0.002) {
        const p = Math.tanh(6 * (0.5 * (xl + xr)) * (0.5 * (yl + yr))) * 1.1;
        L += (p - L) * pr * 0.8; R += (p - R) * pr * 0.8;
      }
      L = Number.isFinite(L) ? L : 0; R = Number.isFinite(R) ? R : 0;
      oL[i] = L; oR[i] = R;
      const w = sc.w;
      sc.a[w] = 0.5 * (xl + xr); sc.b[w] = 0.5 * (yl + yr); sc.h[w] = 0.5 * (L + R);
      sc.w = (w + 1) & 1023;
    }
    // a non-finite input must never latch the band filters into permanent silence
    for (let j = 0; j < FORGE_BANDS; j++) {
      const b = B[j];
      if (!Number.isFinite(b.l1 + b.l2 + b.r1 + b.r2 + b.m1 + b.m2 + b.envA + b.envB + b.g)) {
        b.l1 = b.l2 = b.r1 = b.r2 = b.m1 = b.m2 = b.envA = b.envB = 0; b.g = 1;
      }
    }
    if (!Number.isFinite(this.sa + this.sb + this.pres + this.gm)) { this.sa = this.sb = this.pres = 0; this.gm = 1; }
  }

  snapshot() {
    const sc = this.scope, N = 384, out = { a: new Float32Array(N), b: new Float32Array(N), h: new Float32Array(N) };
    // trigger on a rising zero-crossing of the hybrid so the waveform stands still
    let start = (sc.w - N - 400 + 1024) & 1023;
    for (let t = 0; t < 400; t++) {
      const i0 = (start + t) & 1023, i1 = (start + t + 1) & 1023;
      if (sc.h[i0] <= 0 && sc.h[i1] > 0) { start = i1; break; }
    }
    for (let i = 0; i < N; i++) {
      const j = (start + i) & 1023;
      out.a[i] = sc.a[j]; out.b[i] = sc.b[j]; out.h[i] = sc.h[j];
    }
    return out;
  }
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
    this._forge = new HybridForge(sampleRate);
    this._age = new AgeStage(sampleRate);
    this._forgeShift = 0;
    this._forgeHeld = new Map();
    this._pmsB = null;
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
      case 'moveSlot':
        if (exp.volt_move_slot) exp.volt_move_slot(msg.from >>> 0, msg.to >>> 0);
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
      case 'pmsBProgram':
        if (this._pmsB) {
          this._pmsB.pms_panic();
          this._pmsB.pms_load_program(msg.index >>> 0);
        }
        break;
      case 'pmsNoteOn':
        if (this._pmsExports && this._pmsExports.pms_note_on) {
          this._pmsExports.pms_note_on(msg.note & 127, msg.vel & 127);
        }
        if (this._pmsB && this._forge.on) {
          const nb = (msg.note & 127) + this._forgeShift;
          this._forgeHeld.set(msg.note & 127, nb);
          if (nb >= 0 && nb < 128) this._pmsB.pms_note_on(nb, msg.vel & 127);
        }
        break;
      case 'pmsNoteOff':
        if (this._pmsExports && this._pmsExports.pms_note_off) {
          this._pmsExports.pms_note_off(msg.note & 127, (msg.rel ?? 64) & 127);
        }
        if (this._pmsB && this._forgeHeld.has(msg.note & 127)) {
          const nb = this._forgeHeld.get(msg.note & 127);
          this._forgeHeld.delete(msg.note & 127);
          if (nb >= 0 && nb < 128) this._pmsB.pms_note_off(nb, (msg.rel ?? 64) & 127);
        }
        break;
      case 'pmsCc':
        if (this._pmsExports && this._pmsExports.pms_cc) {
          this._pmsExports.pms_cc(msg.cc & 127, msg.val & 127);
        }
        if (this._pmsB && !msg.aOnly) this._pmsB.pms_cc(msg.cc & 127, msg.val & 127);
        break;
      case 'pmsBCc':
        if (this._pmsB) this._pmsB.pms_cc(msg.cc & 127, msg.val & 127);
        break;
      case 'pmsPitchBend':
        if (this._pmsExports && this._pmsExports.pms_pitch_bend) {
          this._pmsExports.pms_pitch_bend(msg.val14 & 16383);
        }
        if (this._pmsB) this._pmsB.pms_pitch_bend(msg.val14 & 16383);
        break;
      case 'pmsPanic':
        if (this._pmsExports && this._pmsExports.pms_panic) {
          this._pmsExports.pms_panic();
        }
        if (this._pmsB) this._pmsB.pms_panic();
        this._forgeHeld.clear();
        break;
      case 'pmsAge':
        this._age.set(msg.amount);
        break;
      case 'forge': {
        const was = this._forge.on;
        this._forge.set(msg);
        if (msg.shift !== undefined) this._forgeShift = Math.round(+msg.shift) || 0;
        if (was && !this._forge.on && this._pmsB) { this._pmsB.pms_panic(); this._forgeHeld.clear(); }
        break;
      }
      case 'stageRoomSize':
        if (exp.volt_stage_set_room_size) exp.volt_stage_set_room_size(+msg.width, +msg.depth, +msg.height);
        break;
      case 'stageSurfaces':
        if (exp.volt_stage_set_surface && msg.abs) {
          for (let i = 0; i < 6 && i < msg.abs.length; i++) {
            const a = msg.abs[i];
            exp.volt_stage_set_surface(i, +a[0], +a[1], +a[2]);
          }
        }
        break;
      case 'stageBounce':
        if (exp.volt_stage_set_bounce) exp.volt_stage_set_bounce(+msg.k);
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
      // second, independent PMS engine for the Hybrid Forge (same compiled module, own memory)
      try {
        const inst2 = await WebAssembly.instantiate(res.module, {});
        const bexp = inst2.exports;
        bexp.pms_init(sampleRate);
        bexp.pms_load_program(28);
        this._pmsB = bexp;
        this._pmsBMemBuf = null;
      } catch (e2) {
        this._pmsB = null;
      }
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

  _refreshPmsBViews() {
    if (!this._pmsB) return;
    const buf = this._pmsB.memory.buffer;
    if (this._pmsBMemBuf !== buf) {
      this._pmsBMemBuf = buf;
      this._pmsBOutL = new Float32Array(buf, this._pmsB.pms_out_l_ptr(), MAX_BLOCK);
      this._pmsBOutR = new Float32Array(buf, this._pmsB.pms_out_r_ptr(), MAX_BLOCK);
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
        if (this._forge.on && this._pmsB) {
          this._pmsB.pms_render(n >>> 0);
          this._refreshPmsBViews();
          this._forge.process(this._pmsOutL, this._pmsOutR, this._pmsBOutL, this._pmsBOutR, this._inL, this._inR, n);
        } else {
          this._inL.set(this._pmsOutL.subarray(0, n));
          this._inR.set(this._pmsOutR.subarray(0, n));
        }
        this._age.process(this._inL, this._inR, n);
      } else {
        this._inL.fill(0, 0, n);
        this._inR.fill(0, 0, n);
      }
    } else {
      this._gen.fill(this._inL, this._inR, n);
    }
    // Hybrid Forge on any other source: the current input (file, live, generator) is A, PMS B is the partner.
    if (this._gen.source !== 9 && this._forge.on && this._pmsB) {
      if (!this._fAL) { this._fAL = new Float32Array(MAX_BLOCK); this._fAR = new Float32Array(MAX_BLOCK); }
      this._fAL.set(this._inL.subarray(0, n));
      this._fAR.set(this._inR.subarray(0, n));
      this._pmsB.pms_render(n >>> 0);
      this._refreshPmsBViews();
      this._forge.process(this._fAL, this._fAR, this._pmsBOutL, this._pmsBOutR, this._inL, this._inR, n);
    }

    // Run Rust/WASM DSP chain
    this._exports.volt_process(n >>> 0);
    this._refreshViews();

    // Copy WASM stereo output to WebAudio output
    dstL.set(this._outL.subarray(0, n));
    if (dstR) {
      dstR.set(this._outR.subarray(0, n));
    }
    // post-stage loudness (the chain telemetry is measured before the 3D stage)
    {
      const oL = this._outL, oR = this._outR;
      let acc = 0;
      for (let i = 0; i < n; i++) acc += oL[i] * oL[i] + oR[i] * oR[i];
      this._postAcc = (this._postAcc || 0) + acc;
      this._postN = (this._postN || 0) + 2 * n;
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
      const forge = this._forge.on && this._pmsB ? this._forge.snapshot() : null;
      const rt60 = this._exports.volt_stage_rt60 ? this._exports.volt_stage_rt60() : 0;
      const postRms = this._postN ? Math.sqrt(this._postAcc / this._postN) : 0;
      this._postAcc = 0;
      this._postN = 0;
      this.port.postMessage({
        type: 'telemetry',
        data: this._telemCopy,
        rack,
        filePos,
        stagePressure,
        forge,
        rt60,
        postRms,
      });
    }

    return true;
  }
}

registerProcessor('volt-processor', VoltProcessor);
