//! Passive guitar-amp tone stacks for VRIL.
//!
//! A native Rust port of Guitarix's `tonestack.dsp`: the classic FMV (Fender/Marshall/Vox)
//! treble-bass-middle network solved as a 3rd-order transfer function (D. T. Yeh and J. O.
//! Smith, "Discretization of the '59 Fender Bassman Tone Stack", DAFx 2006), then discretised
//! with the bilinear transform. Unlike a shelf + peak + shelf EQ, the three pots interact the
//! way the real circuit does: the mid control is a shunt, bass and treble load each other, and
//! the whole stack loses about 10-20 dB of level, which the [`ToneStack`] can make up.
//!
//! Credits: Guitarix (GPL-2+/GPL-3) by Hermann Meyer, James Warden, Andreas Degert and
//! contributors, <https://guitarix.org/>; component values from Tim Goetze's CAPS plugin
//! suite (GPL-3), after Yeh. Computation is in `f64` because, as Guitarix notes, single
//! precision suffers from cancellation in these coefficients.

#![forbid(unsafe_code)]

/// Component values of one tone stack: pots R1 (treble), R2 (bass), R3 (middle), slope
/// resistor R4, and caps C1-C3, in ohms and farads.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Components {
    pub r1: f64,
    pub r2: f64,
    pub r3: f64,
    pub r4: f64,
    pub c1: f64,
    pub c2: f64,
    pub c3: f64,
}

/// One named amp voicing.
#[derive(Debug, Clone, Copy)]
pub struct Model {
    pub id: &'static str,
    pub name: &'static str,
    pub parts: Components,
}

const K: f64 = 1e3;
const M: f64 = 1e6;
const NF: f64 = 1e-9;
const PF: f64 = 1e-12;

const fn m(id: &'static str, name: &'static str, r: [f64; 4], c: [f64; 3]) -> Model {
    Model {
        id,
        name,
        parts: Components { r1: r[0], r2: r[1], r3: r[2], r4: r[3], c1: c[0], c2: c[1], c3: c[2] },
    }
}

/// Every voicing in Guitarix's tone stack library, in its order.
pub const MODELS: [Model; 25] = [
    m("bassman", "59 Bassman 5F6-A", [250.0 * K, 1.0 * M, 25.0 * K, 56.0 * K], [250.0 * PF, 20.0 * NF, 20.0 * NF]),
    m("mesa", "Mesa Boogie Mark", [250.0 * K, 250.0 * K, 25.0 * K, 100.0 * K], [250.0 * PF, 100.0 * NF, 47.0 * NF]),
    m("twin", "69 Twin Reverb AA270", [250.0 * K, 250.0 * K, 10.0 * K, 100.0 * K], [120.0 * PF, 100.0 * NF, 47.0 * NF]),
    m("princeton", "64 Princeton AA1164", [250.0 * K, 250.0 * K, 4.8 * K, 100.0 * K], [250.0 * PF, 100.0 * NF, 47.0 * NF]),
    m("jcm800", "JCM-800 Lead 100 2203", [220.0 * K, 1.0 * M, 22.0 * K, 33.0 * K], [470.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("jcm2000", "JCM-2000 Lead", [250.0 * K, 1.0 * M, 25.0 * K, 56.0 * K], [500.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("jtm45", "JTM 45", [250.0 * K, 1.0 * M, 25.0 * K, 33.0 * K], [270.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("mlead", "67 Major Lead 200", [250.0 * K, 1.0 * M, 25.0 * K, 33.0 * K], [500.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("m2199", "M2199 30W Solid State", [250.0 * K, 250.0 * K, 25.0 * K, 56.0 * K], [250.0 * PF, 47.0 * NF, 47.0 * NF]),
    m("ac30", "59/86 AC-30", [1.0 * M, 1.0 * M, 10.0 * K, 100.0 * K], [50.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("ac15", "AC-15", [220.0 * K, 220.0 * K, 220.0 * K, 100.0 * K], [470.0 * PF, 100.0 * NF, 47.0 * NF]),
    m("soldano", "Soldano SLO 100", [250.0 * K, 1.0 * M, 25.0 * K, 47.0 * K], [470.0 * PF, 20.0 * NF, 20.0 * NF]),
    m("sovtek", "Sovtek MIG 100 H", [500.0 * K, 1.0 * M, 10.0 * K, 47.0 * K], [470.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("peavey", "Peavey C20", [250.0 * K, 250.0 * K, 20.0 * K, 68.0 * K], [270.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("ibanez", "Ibanez GX20", [250.0 * K, 250.0 * K, 10.0 * K, 100.0 * K], [270.0 * PF, 100.0 * NF, 40.0 * NF]),
    m("roland", "Roland Cube 60", [250.0 * K, 250.0 * K, 10.0 * K, 41.0 * K], [240.0 * PF, 33.0 * NF, 82.0 * NF]),
    m("ampeg", "Ampeg VL 501", [250.0 * K, 1.0 * M, 25.0 * K, 32.0 * K], [470.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("ampeg_rev", "Ampeg Reverberocket", [250.0 * K, 250.0 * K, 10.0 * K, 100.0 * K], [100.0 * PF, 100.0 * NF, 47.0 * NF]),
    m("bogner", "Bogner Triple Giant", [250.0 * K, 1.0 * M, 33.0 * K, 51.0 * K], [220.0 * PF, 15.0 * NF, 47.0 * NF]),
    m("groove", "Groove Tubes Trio", [220.0 * K, 1.0 * M, 22.0 * K, 68.0 * K], [470.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("crunch", "Hughes & Kettner", [220.0 * K, 220.0 * K, 10.0 * K, 100.0 * K], [220.0 * PF, 47.0 * NF, 47.0 * NF]),
    m("fender_blues", "Fender Blues Junior", [250.0 * K, 250.0 * K, 25.0 * K, 100.0 * K], [250.0 * PF, 22.0 * NF, 22.0 * NF]),
    m("fender_default", "Fender Default", [250.0 * K, 250.0 * K, 10.0 * K, 100.0 * K], [250.0 * PF, 100.0 * NF, 47.0 * NF]),
    m("fender_deville", "Fender Hot Rod DeVille", [250.0 * K, 250.0 * K, 25.0 * K, 130.0 * K], [250.0 * PF, 100.0 * NF, 22.0 * NF]),
    m("gibsen", "Gibson GS12 Reverberocket", [1.0 * M, 1.0 * M, 94.0 * K, 270.0 * K], [25.0 * PF, 60.0 * NF, 20.0 * NF]),
];

/// Looks a voicing up by its id.
pub fn find(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}

/// Pot positions, each 0..1. Bass is mapped through Guitarix's audio-taper curve
/// `exp((x - 1) * 3.4)`; treble and middle are linear, as in the circuit.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Knobs {
    pub bass: f64,
    pub middle: f64,
    pub treble: f64,
}

impl Default for Knobs {
    fn default() -> Self {
        Self { bass: 0.5, middle: 0.5, treble: 0.5 }
    }
}

/// Digital coefficients of the 3rd-order IIR, normalised so `a[0] == 1`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Coeffs {
    pub b: [f64; 4],
    pub a: [f64; 4],
}

impl Coeffs {
    /// Yeh's analog polynomial for the given parts and pots, bilinear-transformed at `fs`.
    pub fn design(p: &Components, k: &Knobs, fs: f64) -> Self {
        let Components { r1, r2, r3, r4, c1, c2, c3 } = *p;
        let t = k.treble.clamp(0.0, 1.0);
        let mm = k.middle.clamp(0.0, 1.0);
        let l = ((k.bass.clamp(0.0, 1.0) - 1.0) * 3.4).exp();

        let b1 = t * c1 * r1 + mm * c3 * r3 + l * (c1 * r2 + c2 * r2) + (c1 * r3 + c2 * r3);
        let b2 = t * (c1 * c2 * r1 * r4 + c1 * c3 * r1 * r4)
            - mm * mm * (c1 * c3 * r3 * r3 + c2 * c3 * r3 * r3)
            + mm * (c1 * c3 * r1 * r3 + c1 * c3 * r3 * r3 + c2 * c3 * r3 * r3)
            + l * (c1 * c2 * r1 * r2 + c1 * c2 * r2 * r4 + c1 * c3 * r2 * r4)
            + l * mm * (c1 * c3 * r2 * r3 + c2 * c3 * r2 * r3)
            + (c1 * c2 * r1 * r3 + c1 * c2 * r3 * r4 + c1 * c3 * r3 * r4);
        let c123 = c1 * c2 * c3;
        let b3 = l * mm * (c123 * r1 * r2 * r3 + c123 * r2 * r3 * r4)
            - mm * mm * (c123 * r1 * r3 * r3 + c123 * r3 * r3 * r4)
            + mm * (c123 * r1 * r3 * r3 + c123 * r3 * r3 * r4)
            + t * c123 * r1 * r3 * r4
            - t * mm * c123 * r1 * r3 * r4
            + t * l * c123 * r1 * r2 * r4;

        let a0 = 1.0;
        let a1 = (c1 * r1 + c1 * r3 + c2 * r3 + c2 * r4 + c3 * r4) + mm * c3 * r3 + l * (c1 * r2 + c2 * r2);
        let a2 = mm * (c1 * c3 * r1 * r3 - c2 * c3 * r3 * r4 + c1 * c3 * r3 * r3 + c2 * c3 * r3 * r3)
            + l * mm * (c1 * c3 * r2 * r3 + c2 * c3 * r2 * r3)
            - mm * mm * (c1 * c3 * r3 * r3 + c2 * c3 * r3 * r3)
            + l * (c1 * c2 * r2 * r4 + c1 * c2 * r1 * r2 + c1 * c3 * r2 * r4 + c2 * c3 * r2 * r4)
            + (c1 * c2 * r1 * r4 + c1 * c3 * r1 * r4 + c1 * c2 * r3 * r4 + c1 * c2 * r1 * r3 + c1 * c3 * r3 * r4 + c2 * c3 * r3 * r4);
        let a3 = l * mm * (c123 * r1 * r2 * r3 + c123 * r2 * r3 * r4)
            - mm * mm * (c123 * r1 * r3 * r3 + c123 * r3 * r3 * r4)
            + mm * (c123 * r3 * r3 * r4 + c123 * r1 * r3 * r3 - c123 * r1 * r3 * r4)
            + l * c123 * r1 * r2 * r4
            + c123 * r1 * r3 * r4;

        let c = 2.0 * fs;
        let (c2_, c3_) = (c * c, c * c * c);
        let bb = [
            -b1 * c - b2 * c2_ - b3 * c3_,
            -b1 * c + b2 * c2_ + 3.0 * b3 * c3_,
            b1 * c + b2 * c2_ - 3.0 * b3 * c3_,
            b1 * c - b2 * c2_ + b3 * c3_,
        ];
        let aa = [
            -a0 - a1 * c - a2 * c2_ - a3 * c3_,
            -3.0 * a0 - a1 * c + a2 * c2_ + 3.0 * a3 * c3_,
            -3.0 * a0 + a1 * c + a2 * c2_ - 3.0 * a3 * c3_,
            -a0 + a1 * c - a2 * c2_ + a3 * c3_,
        ];
        let n = 1.0 / aa[0];
        Self {
            b: [bb[0] * n, bb[1] * n, bb[2] * n, bb[3] * n],
            a: [1.0, aa[1] * n, aa[2] * n, aa[3] * n],
        }
    }

    /// Magnitude response at `f` Hz.
    pub fn magnitude(&self, f: f64, fs: f64) -> f64 {
        let w = 2.0 * core::f64::consts::PI * f / fs;
        let eval = |c: &[f64; 4]| {
            let (mut re, mut im) = (0.0, 0.0);
            for (k, v) in c.iter().enumerate() {
                re += v * (w * k as f64).cos();
                im -= v * (w * k as f64).sin();
            }
            (re * re + im * im).sqrt()
        };
        eval(&self.b) / eval(&self.a)
    }
}

/// A mono tone stack: one transposed direct-form II section, coefficients recomputed when
/// a knob, the model or the rate moves.
#[derive(Debug, Clone)]
pub struct ToneStack {
    model: usize,
    knobs: Knobs,
    fs: f64,
    makeup: f64,
    coeffs: Coeffs,
    z: [f64; 3],
}

impl ToneStack {
    pub fn new(model: usize, fs: f64) -> Self {
        let mut s = Self {
            model: model.min(MODELS.len() - 1),
            knobs: Knobs::default(),
            fs,
            makeup: 1.0,
            coeffs: Coeffs { b: [1.0, 0.0, 0.0, 0.0], a: [1.0, 0.0, 0.0, 0.0] },
            z: [0.0; 3],
        };
        s.redesign();
        s
    }

    pub fn model(&self) -> &'static Model {
        &MODELS[self.model]
    }

    pub fn set_model(&mut self, model: usize) {
        let model = model.min(MODELS.len() - 1);
        if model != self.model {
            self.model = model;
            self.redesign();
        }
    }

    pub fn set_knobs(&mut self, knobs: Knobs) {
        if knobs != self.knobs {
            self.knobs = knobs;
            self.redesign();
        }
    }

    pub fn set_sample_rate(&mut self, fs: f64) {
        if fs != self.fs {
            self.fs = fs;
            self.redesign();
            self.reset();
        }
    }

    /// Level compensation applied after the stack. 1.0 keeps the passive loss, as the real
    /// amp does; [`ToneStack::auto_makeup`] picks a value that puts 1 kHz at unity with all
    /// knobs at noon.
    pub fn set_makeup(&mut self, gain: f64) {
        self.makeup = gain.max(0.0);
    }

    pub fn auto_makeup(&mut self) {
        let noon = Coeffs::design(&self.model().parts, &Knobs::default(), self.fs);
        self.makeup = 1.0 / noon.magnitude(1000.0, self.fs).max(1e-6);
    }

    pub fn coeffs(&self) -> &Coeffs {
        &self.coeffs
    }

    pub fn reset(&mut self) {
        self.z = [0.0; 3];
    }

    fn redesign(&mut self) {
        self.coeffs = Coeffs::design(&self.model().parts, &self.knobs, self.fs);
    }

    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        let Coeffs { b, a } = self.coeffs;
        let x = x as f64;
        let y = b[0] * x + self.z[0];
        self.z[0] = b[1] * x - a[1] * y + self.z[1];
        self.z[1] = b[2] * x - a[2] * y + self.z[2];
        self.z[2] = b[3] * x - a[3] * y;
        (y * self.makeup) as f32
    }

    pub fn process(&mut self, buf: &mut [f32]) {
        for s in buf {
            *s = self.tick(*s);
        }
    }
}
