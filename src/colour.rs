//! Optional post-rack insert. Time constants use seconds, delay excursions
//! use samples. Changes of engine fade through dry before reusing history.
use crate::dsp::DelayLine;
use std::f32::consts::{PI, TAU};
pub const NAMES: [&str; 17] = [
    "Bypass",
    "Drift grains",
    "Worn transport",
    "Twin cascade",
    "Four pole",
    "Variable state",
    "Dual ensemble",
    "Mirror chorus",
    "Double phase",
    "Bucket echo",
    "Cross echo",
    "Bridge compressor",
    "Parallel bus",
    "Iron input",
    "Console input",
    "Valve input",
    "Biased drive",
];
pub(crate) const DEFAULTS: [f32; 6] = [0.45, 0.4, 0.5, 0.35, 0.65, 0.5];

#[derive(Default)]
struct Channel {
    sv: [[f32; 2]; 2],
    stage: [f32; 12],
    low: f32,
    high: f32,
    feedback: f32,
    last: f32,
    dc: f32,
}

fn svf(state: &mut [f32; 2], x: f32, g: f32, k: f32) -> [f32; 3] {
    let hp = (x - (g + k) * state[0] - state[1]) / (1. + g * (g + k));
    let bp = g * hp + state[0];
    let lp = g * bp + state[1];
    state[0] = bp + g * hp;
    state[1] = lp + g * bp;
    [lp, bp, hp]
}

// First-order antiderivative antialiasing for x / sqrt(1 + x*x).
// Rationalising the divided difference keeps quiet passages stable.
fn bend(x: f32, last: &mut f32, bias: f32) -> f32 {
    let a = x + bias;
    let b = *last + bias;
    *last = x;
    (a + b) / ((1. + a * a).sqrt() + (1. + b * b).sqrt()) - bias / (1. + bias * bias).sqrt()
}

#[derive(Default, Clone, Copy)]
struct Grain {
    age: usize,
    length: usize,
    offset: f32,
    delta: f32,
    pan: f32,
}

pub struct Colour {
    sr: f32,
    mode: usize,
    target: usize,
    fade: f32,
    knobs: [f32; 6],
    smooth: [f32; 6],
    channels: [Channel; 2],
    delays: [DelayLine; 2],
    valid: usize,
    phases: [f64; 2],
    envelope: f32,
    grains: [Grain; 6],
    until: usize,
    next: usize,
    seed: u32,
}

impl Colour {
    pub fn new(sr: f32) -> Self {
        let sr = sr.max(8000.);
        Self {
            sr,
            mode: 0,
            target: 0,
            fade: 0.,
            knobs: DEFAULTS,
            smooth: DEFAULTS,
            channels: Default::default(),
            delays: std::array::from_fn(|_| DelayLine::new((sr * 1.2) as usize + 16)),
            valid: 0,
            phases: [0.; 2],
            envelope: 0.,
            grains: Default::default(),
            until: 0,
            next: 0,
            seed: 113,
        }
    }
    pub fn set_sample_rate(&mut self, sr: f32) {
        let (target, knobs) = (self.target, self.knobs);
        *self = Self::new(sr);
        self.target = target;
        self.knobs = knobs;
        self.reset();
    }
    pub fn reset(&mut self) {
        self.mode = self.target;
        self.fade = 0.;
        self.channels = Default::default();
        self.phases = [0.; 2];
        self.envelope = 0.;
        self.grains = Default::default();
        self.until = 0;
        self.next = 0;
        self.seed = 113;
        self.smooth = self.knobs;
        // Invalidating the readable region is O(1) even at 192 kHz.
        self.valid = 0;
    }
    pub fn set(&mut self, index: usize, value: f32) -> bool {
        if !value.is_finite() {
            return false;
        }
        let v = value.clamp(0., 1.);
        match index {
            0 => self.target = (v * (NAMES.len() - 1) as f32).round() as usize,
            1..=6 => self.knobs[index - 1] = v,
            _ => return false,
        }
        true
    }
    pub fn tail_samples(&self) -> usize {
        if self.target == 1 && self.knobs[3] >= 0.995 {
            return i32::MAX as usize;
        }
        let secs = |mode| match mode {
            0 => 0.,
            1 => 1.2,
            9 | 10 => 48.,
            _ => 0.5,
        };
        (self.sr * f32::max(secs(self.target), secs(self.mode))) as usize
    }
    fn tap(&self, ch: usize, d: f32) -> f32 {
        self.delays[ch].read_since_reset((d - 1.).max(3.), self.valid)
    }
    fn frozen(&self) -> bool {
        self.mode == 1 && self.knobs[3] >= 0.995 && self.valid >= self.sr as usize
    }

    fn grain(&mut self, time: f32, depth: f32, pitch: f32, scatter: f32, width: f32) -> [f32; 2] {
        // Advancing the writer contributes one sample of delay per tick.
        // When frozen the writer stops, but grains retain their playback speed.
        let advance = if self.frozen() { 0.0 } else { 1.0 };
        if self.until == 0 {
            let mut random = || {
                self.seed = self.seed.wrapping_mul(1664525).wrapping_add(1013904223);
                self.seed as f32 / u32::MAX as f32
            };
            let length = ((0.025 + 0.175 * time) * self.sr) as usize;
            let dir = if random() < depth * 0.5 { -1. } else { 1. };
            let ratio = (pitch * 2. - 1.).exp2();
            let delta = -dir * ratio;
            let offset = (0.006 + 0.43 * scatter * random()) * self.sr
                + (-(advance + delta)).max(0.) * length as f32;
            self.grains[self.next] = Grain {
                age: 0,
                length,
                offset,
                delta,
                pan: (2. * random() - 1.) * width,
            };
            self.next = (self.next + 1) % self.grains.len();
            self.until = length / 4;
        }
        self.until -= 1;
        let mut out = [0.; 2];
        for i in 0..self.grains.len() {
            let g = self.grains[i];
            if g.age >= g.length {
                continue;
            }
            let w = 0.25 * (1. - (TAU * g.age as f32 / g.length as f32).cos());
            let offset = g.offset;
            // At the moment of freezing an existing read head may run
            // out of history. Fade it over the last 3 ms, never wrap.
            let w = w * ((offset - 4.) / (0.003 * self.sr)).clamp(0., 1.);
            if offset < 4. {
                self.grains[i].age = g.length;
                continue;
            }
            self.grains[i].offset += g.delta + advance;
            for ch in 0..2 {
                let pan = if ch == 0 { -g.pan } else { g.pan };
                out[ch] += self.tap(ch, offset) * w * (1. + pan).sqrt();
            }
            self.grains[i].age += 1;
        }
        out
    }
    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        if self.mode == 0 && self.target == 0 {
            return;
        }
        let sr = self.sr;
        let slew = 1. - (-1. / (sr * 0.014)).exp();
        let step = 1. / (0.004 * sr);
        for (l, r) in left.iter_mut().zip(right) {
            if self.mode != self.target {
                self.fade = (self.fade - step).max(0.);
                if self.fade == 0. {
                    self.reset();
                }
            } else {
                self.fade = (self.fade + step).min(1.);
            }
            if self.mode == 0 {
                return;
            }
            for (s, k) in self.smooth.iter_mut().zip(self.knobs) {
                *s += slew * (k - *s);
            }
            let [time, depth, tone, amount, width, mix] = self.smooth;
            let dry = [*l, *r];
            let mut wet = [0.; 2];
            let mode = self.mode;
            let rate = 0.05 + time * time * 4.5;
            self.phases[0] = (self.phases[0] + (rate / sr) as f64).fract();
            self.phases[1] = (self.phases[1] + ((1.617 * rate + 0.07) / sr) as f64).fract();
            if mode == 1 {
                wet = self.grain(time, depth, tone, amount, width);
            }
            let peak = l.abs().max(r.abs());
            let tau = if peak > self.envelope {
                0.0003 + time * time * 0.033
            } else {
                0.04 + tone * tone * 0.75
            };
            self.envelope += (peak - self.envelope) * (1. - (-1. / (sr * tau)).exp());
            for ch in 0..2 {
                let x = dry[ch];
                let side = if ch == 0 { -1. } else { 1. };
                let lfo = (TAU * self.phases[0] as f32 + side * width * PI * 0.5).sin();
                let slow = (TAU * self.phases[1] as f32 + side * width * PI * 0.37).sin();
                let cut = |hz: f32| 1. - (-TAU * hz.min(sr * 0.44) / sr).exp();
                wet[ch] = match mode {
                    1 => wet[ch],
                    2 | 6 | 7 | 9 | 10 => {
                        let d = match mode {
                            2 => {
                                0.008
                                    + depth
                                        * (0.002 * lfo
                                            + 0.00018 * (TAU * self.phases[1] as f32 * 7.).sin())
                            }
                            6 => 0.012 + depth * 0.0045 * lfo,
                            7 => 0.006 + depth * 0.003 * lfo,
                            9 => 0.018 + time * time * 0.47 + depth * 0.0015 * lfo,
                            _ => {
                                0.025
                                    + time * time * 0.79
                                    + side * width * 0.019
                                    + depth * 0.001 * slow
                            }
                        };
                        let mut tap = self.tap(ch, d * sr);
                        if mode == 6 {
                            tap = 0.5 * (tap + self.tap(ch, (0.018 - 0.005 * depth * slow) * sr));
                        }
                        let c = &mut self.channels[ch];
                        let fc = match mode {
                            2 => 700. + 9500. * tone,
                            9 => 900. + 5800. * tone,
                            _ => 1400. + 17400. * tone,
                        };
                        c.low += cut(fc) * (tap - c.low);
                        if mode == 2 {
                            let gain = 1. + amount * 6.;
                            bend(gain * c.low, &mut c.last, 0.) / gain.sqrt()
                        } else if mode == 9 {
                            bend(1.3 * c.low, &mut c.last, 0.) / 1.3
                        } else {
                            c.low
                        }
                    }
                    3..=5 => {
                        let c = &mut self.channels[ch];
                        let f =
                            (35. * (8.8 * tone + 3. * depth * lfo).exp2()).clamp(15., 0.40 * sr);
                        let g = (PI * f / sr).tan();
                        if mode == 4 {
                            // Solve the four cascaded TPT stages' feedback algebra
                            // before the saturators. The latter bound self excitation.
                            let a = g / (1. + g);
                            let history = (1. - a) * c.stage[..4].iter().fold(0., |y, s| a * y + s);
                            let k = 3.96 * amount;
                            let mut y = ((x - k * history) / (1. + k * a.powi(4))).tanh();
                            for s in &mut c.stage[..4] {
                                let v = (y - *s) * a;
                                y = *s + v;
                                *s = y + v;
                            }
                            y * (1. + k * 0.5)
                        } else {
                            let k = 1.95 - 1.76 * amount;
                            let [lp, bp, hp] = svf(&mut c.sv[0], x, g, k);
                            if mode == 3 {
                                let f2 = (f * (1.1 + depth * (1. + slow))).min(0.4 * sr);
                                svf(&mut c.sv[1], lp.tanh(), (PI * f2 / sr).tan(), k)[0]
                            } else {
                                // Resonant low pass through notch to high pass.
                                lp * (1. - time) + hp * time + bp * k * 0.5 * depth
                            }
                        }
                    }
                    8 => {
                        let c = &mut self.channels[ch];
                        let mut s = (x + amount * c.feedback * 0.83).tanh();
                        for (group, sweep) in c.stage.chunks_exact_mut(6).zip([lfo, slow]) {
                            let fc = (80. + 2500. * tone * tone)
                                * (depth * 2.5 * sweep).exp2();
                            let g = (PI * fc.min(sr * 0.4) / sr).tan();
                            let a = (g - 1.) / (g + 1.);
                            for z in group {
                                let y = a * s + *z;
                                *z = s - a * y;
                                s = y;
                            }
                        }
                        c.feedback = s;
                        s
                    }
                    11 | 12 => {
                        let c = &mut self.channels[ch];
                        let over = self.envelope * (1. + depth * 30.);
                        let link = 1. / (1. + over * over).powf(0.4 * width);
                        let body = x * link * (1. + depth * 2.);
                        let sat =
                            bend(body * (1. + amount * 4.), &mut c.last, 0.) / (1. + amount * 2.);
                        if mode == 11 {
                            body + amount * (sat - body)
                        } else {
                            // Compensate the undriven parallel arm's low end.
                            c.low += cut(160.) * (x - c.low);
                            0.4 * x + 0.15 * c.low + 0.4 * body + 0.2 * sat
                        }
                    }
                    13..=16 => {
                        let c = &mut self.channels[ch];
                        c.low += cut(55. + time * 420.) * (x - c.low);
                        c.high += cut(1600. + width * 9500.) * (x - c.high);
                        let tilt = tone * 2. - 1.;
                        let eq = x + tilt * (x - c.high - c.low);
                        let (pre, bias) = match mode {
                            13 => (eq + 0.34 * c.low, 0.12),
                            14 => (eq + 0.23 * (c.high - c.low), 0.),
                            15 => (eq - 0.18 * (x - c.high), 0.42),
                            _ => (eq, 1.8 * amount - 0.9),
                        };
                        let drive = 1. + depth * depth * if mode == 16 { 45. } else { 9. };
                        let y = bend(pre * drive, &mut c.last, bias) / drive.sqrt();
                        c.dc += cut(16.) * (y - c.dc);
                        let y = y - c.dc;
                        if mode == 16 {
                            y
                        } else {
                            eq + amount * (y - eq)
                        }
                    }
                    _ => unreachable!(),
                };
            }
            if matches!(mode, 1 | 2 | 6 | 7 | 9 | 10) && !self.frozen() {
                for ch in 0..2 {
                    let fb = match mode {
                        9 => amount * 0.89 * wet[ch],
                        10 => amount * 0.86 * (wet[ch] + width * (wet[1 - ch] - wet[ch])),
                        6 | 7 => amount * 0.36 * wet[ch],
                        _ => 0.,
                    };
                    self.delays[ch].push(dry[ch] + fb.tanh());
                }
                self.valid = self.valid.saturating_add(1);
            }
            *l = dry[0] + mix * self.fade * (wet[0] - dry[0]);
            *r = dry[1] + mix * self.fade * (wet[1] - dry[1]);
        }
    }
}
