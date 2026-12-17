//! Stereo instrument strip, independent of the selected guitar rig and Colour.
//! Default is a bit-transparent bypass. No allocation on reset or automation.
use crate::dsp::DelayLine;
use std::f32::consts::TAU;
pub const DYNAMICS: [&str; 4] = ["Off", "Fast FET", "RMS hard", "RMS soft"];
pub const ECHO: [&str; 5] = [
    "Off",
    "Stereo",
    "Inverted loop",
    "Ping pong",
    "Inverted wet",
];
pub const DEFAULTS: [f32; 13] = [
    0., 0.6, 0., 0.5, 0.5, 0.5, 0., 0.32, 0.36, 0.2, 0.28, 0.72, 0.25,
];

pub struct StudioStrip {
    rate: f32,
    target: [f32; 13],
    smooth: [f32; 13],
    active: [usize; 2],
    fade: [f32; 2],
    energy: f32,
    reduction: f32,
    line: [DelayLine; 2],
    valid: usize,
    low: [f32; 2],
    phase: f64,
    attack: f32,
    release: f32,
    detector: f32,
    filter: f32,
    slew: f32,
    step: f32,
}
impl StudioStrip {
    pub fn new(sr: f32) -> Self {
        let rate = sr.max(8000.);
        let mut strip = Self {
            rate,
            target: DEFAULTS,
            smooth: DEFAULTS,
            active: [0; 2],
            fade: [0.; 2],
            energy: 0.,
            reduction: 0.,
            line: std::array::from_fn(|_| DelayLine::new((rate * 3.01) as usize + 16)),
            valid: 0,
            low: [0.; 2],
            phase: 0.,
            attack: 0.,
            release: 0.,
            detector: 1. - (-1. / (0.0004 * rate)).exp(),
            filter: 0.,
            slew: 1. - (-1. / (0.010 * rate)).exp(),
            step: 1. / (0.003 * rate),
        };
        strip.reset();
        strip
    }
    pub fn set_sample_rate(&mut self, sr: f32) {
        let values = self.target;
        *self = Self::new(sr);
        self.target = values;
        self.reset();
    }
    pub fn set(&mut self, i: usize, v: f32) -> bool {
        if i >= self.target.len() || !v.is_finite() {
            return false;
        }
        self.target[i] = v.clamp(0., 1.);
        true
    }
    pub fn reset(&mut self) {
        self.energy = 0.;
        self.reduction = 0.;
        self.valid = 0;
        self.low = [0.; 2];
        self.phase = 0.;
        self.smooth = self.target;
        self.active = self.selected();
        self.fade = self.active.map(|m| if m == 0 { 0. } else { 1. });
        self.update();
    }
    fn selected(&self) -> [usize; 2] {
        [
            (self.target[0] * 3.).round() as usize,
            (self.target[6] * 4.).round() as usize,
        ]
    }
    pub fn gain_reduction_db(&self) -> f32 {
        self.reduction
    }
    pub fn tail_samples(&self) -> usize {
        if self.active[1] == 0 && self.selected()[1] == 0 {
            return 0;
        }
        let feedback = self.smooth[8].max(self.target[8]) * 0.88;
        let cycles = 1. + (-10.362 / feedback.max(0.0001).ln()).ceil();
        let delay = 0.01 + 3. * self.smooth[7].max(self.target[7]).powi(2);
        (self.rate * cycles * delay).ceil() as usize
    }
    fn update(&mut self) {
        // Faster clockwise for the FET controls. Clock times are e-folding constants.
        let coeff = |t: f32| 1. - (-1. / (self.rate * t)).exp();
        self.attack = coeff(0.0008 * 40f32.powf(-self.smooth[3]));
        self.release = coeff(1.100 * 22f32.powf(-self.smooth[4]));
        let hz = (900. * 20f32.powf(self.smooth[11])).min(0.44 * self.rate);
        self.filter = 1. - (-TAU * hz / self.rate).exp();
    }
    fn ramp(&mut self, i: usize, to: usize) {
        if self.active[i] != to {
            self.fade[i] = (self.fade[i] - self.step).max(0.);
            if self.fade[i] == 0. {
                self.active[i] = to;
                if i == 0 {
                    self.energy = 0.;
                    self.reduction = 0.;
                } else {
                    self.valid = 0;
                    self.low = [0.; 2];
                    self.phase = 0.;
                    self.smooth[7] = self.target[7];
                }
            }
        } else if to != 0 {
            self.fade[i] = (self.fade[i] + self.step).min(1.);
        }
    }
    fn compress(&mut self, x: [f32; 2]) -> [f32; 2] {
        let mode = self.active[0];
        let level = if mode == 1 {
            20. * x[0].abs().max(x[1].abs()).max(1e-9).log10()
        } else {
            let p = 0.5 * (x[0] * x[0] + x[1] * x[1]);
            self.energy = (self.energy + self.detector * (p - self.energy)).max(1e-20);
            10. * self.energy.log10()
        };
        let excess = level + 60. * (1. - self.smooth[1]);
        let knee = if mode == 3 && excess.abs() < 4. {
            (excess + 4.).powi(2) / 16.
        } else {
            excess.max(0.)
        };
        let ratio = [4., 8., 12., 20.][(self.target[2] * 3.).round() as usize];
        let wanted = knee * (1. - 1. / ratio);
        let delta = wanted - self.reduction;
        if mode == 1 {
            self.reduction += delta
                * if delta > 0. {
                    self.attack
                } else {
                    self.release
                };
        } else if delta > 0. {
            // Approximate the 160A programme curve with interpolated times to
            // 90% of the requested gain change. 12 o'clock = nominal.
            let ms = 15.
                - 10. * ((wanted - 10.) / 10.).clamp(0., 1.)
                - 2. * ((wanted - 20.) / 10.).clamp(0., 1.);
            let seconds = ms * 0.001 * 4f32.powf(0.5 - self.smooth[3]);
            self.reduction +=
                delta * (1. - (-std::f32::consts::LN_10 / (self.rate * seconds)).exp());
        } else {
            let speed = 125. * 4f32.powf(self.smooth[4] - 0.5);
            self.reduction = (self.reduction - speed / self.rate).max(wanted);
        }
        if self.reduction < 1e-12 {
            self.reduction = 0.;
        }
        let gain = 10f32.powf((24. * (self.smooth[5] - 0.5) - self.reduction) / 20.);
        x.map(|v| v * (1. + self.fade[0] * (gain - 1.)))
    }
    fn echo(&mut self, x: [f32; 2]) -> [f32; 2] {
        let mode = self.active[1];
        let delay = 0.001 + 2.999 * self.smooth[7].powi(2);
        let rate = 0.05 + 4.95 * self.smooth[10].powi(2);
        self.phase = (self.phase + (rate / self.rate) as f64).fract();
        let motion = (TAU * self.phase as f32).sin() * self.smooth[9] * 0.004f32.min(delay * 0.4);
        let mut out = [0.; 2];
        for ch in 0..2 {
            let d = (delay + if ch == 0 { motion } else { -motion }) * self.rate - 1.;
            let tap = self.line[ch].read_since_reset(d, self.valid);
            self.low[ch] += self.filter * (tap - self.low[ch]);
            if self.low[ch].abs() < 1e-20 {
                self.low[ch] = 0.;
            }
        }
        for ch in 0..2 {
            let fb = self.low[if mode == 3 { 1 - ch } else { ch }]
                * self.smooth[8]
                * if mode == 2 { -0.88 } else { 0.88 };
            let v = x[ch] + fb;
            // Linear inside the reference headroom, soft overload outside.
            let stored = if v.abs() <= 1. {
                v
            } else {
                v.signum() * (1. + (v.abs() - 1.).tanh())
            };
            self.line[ch].push(stored);
            let wet = if mode == 4 {
                -self.low[ch]
            } else {
                self.low[ch]
            };
            out[ch] = x[ch] + self.fade[1] * self.smooth[12] * (wet - x[ch]);
        }
        self.valid = self.valid.saturating_add(1);
        out
    }
    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let selected = self.selected();
        if self.active == [0; 2] && selected == [0; 2] {
            return;
        }
        for (a, b) in l.iter_mut().zip(r) {
            self.ramp(0, selected[0]);
            self.ramp(1, selected[1]);
            let mut dirty = false;
            for i in [1, 3, 4, 5, 7, 8, 9, 10, 11, 12] {
                let delta = self.target[i] - self.smooth[i];
                if delta != 0. {
                    self.smooth[i] = if delta.abs() < 1e-5 {
                        self.target[i]
                    } else {
                        self.smooth[i] + self.slew * delta
                    };
                    dirty |= matches!(i, 3 | 4 | 11);
                }
            }
            if dirty {
                self.update();
            }
            let mut x = [*a, *b];
            if self.active[0] != 0 {
                x = self.compress(x)
            }
            if self.active[1] != 0 {
                x = self.echo(x)
            }
            [*a, *b] = x;
        }
    }
}
