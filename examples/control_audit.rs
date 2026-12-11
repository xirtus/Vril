//! Control-response audit: sweeps every knob of every module through 0..1 and measures how
//! the *sound* changes at each step (level, spectrum, envelope motion, stereo, tail).
//!
//!   cargo run --release --example control_audit [module-filter]
//!
//! Flags per control:
//!   DEAD  >= 30% of the travel changes the sound by < 15% of the average step (dead zone)
//!   JUMP  a single step carries > 45% of the whole travel's change (bad taper / switchy)
//!   FLAT  the whole sweep barely changes anything
use std::f32::consts::PI;
use vril::analog::{NoiseGate, PedalDrive, TubeAmp};
use vril::dynamics::StudioCompressor;
use vril::effect::VoltEffect;
use vril::ir::CabIrProcessor;
use vril::modfx::{BbdFlanger, ModRack};
use vril::neural::NeuralAmpProcessor;
use vril::space::{StudioReverb, TapeEcho};

const SR: f32 = 48000.0;
const STEPS: usize = 11;

/// Deterministic guitar-ish source: Karplus-Strong chord stabs + single notes, with gaps.
fn source(seconds: f32) -> (Vec<f32>, Vec<f32>) {
    let n = (SR * seconds) as usize;
    let mut l = vec![0.0f32; n];
    let mut seed: u32 = 0x1234_5678;
    let mut rnd = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        (seed as f32 / u32::MAX as f32) * 2.0 - 1.0
    };
    // (time s, midi notes, velocity)
    let events: [(f32, [u8; 4], f32); 8] = [
        (0.00, [40, 47, 52, 56], 0.9),
        (0.45, [45, 52, 57, 61], 0.6),
        (0.90, [64, 0, 0, 0], 0.8),
        (1.15, [67, 0, 0, 0], 0.5),
        (1.40, [69, 0, 0, 0], 0.9),
        (1.80, [43, 50, 55, 59], 1.0),
        (2.30, [76, 0, 0, 0], 0.7),
        (2.60, [40, 47, 52, 0], 0.4),
    ];
    for &(t, notes, vel) in &events {
        for &m in notes.iter().filter(|&&m| m > 0) {
            let f = 440.0 * 2f32.powf((m as f32 - 69.0) / 12.0);
            let p = (SR / f) as usize;
            let mut buf: Vec<f32> = (0..p).map(|_| rnd() * vel * 0.25).collect();
            let start = (t * SR) as usize;
            let mut idx = 0;
            for i in start..(start + (SR * 1.6) as usize).min(n) {
                let a = buf[idx];
                let b = buf[(idx + 1) % p];
                let y = 0.4985 * (a + b);
                buf[idx] = y;
                idx = (idx + 1) % p;
                l[i] += a;
            }
        }
    }
    // silence for the last 25% so tails (echo / reverb / release) are measurable
    let cut = (n as f32 * 0.75) as usize;
    for v in &mut l[cut..] {
        *v = 0.0;
    }
    // pickup hiss / hum floor around -60 dBFS so gates and expanders have something to do
    for (i, v) in l.iter_mut().enumerate() {
        *v += rnd() * 0.0015 + 0.0006 * (2.0 * PI * 60.0 * i as f32 / SR).sin();
    }
    let r: Vec<f32> = l.iter().enumerate().map(|(i, v)| v * (1.0 + 0.02 * ((i as f32) * 0.001).sin())).collect();
    let _ = PI;
    (l, r)
}

fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * PI / len as f32;
        for i in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (s, c) = (ang * k as f32).sin_cos();
                let (ur, ui) = (re[i + k], im[i + k]);
                let (vr, vi) = (re[i + k + len / 2] * c - im[i + k + len / 2] * s, re[i + k + len / 2] * s + im[i + k + len / 2] * c);
                re[i + k] = ur + vr;
                im[i + k] = ui + vi;
                re[i + k + len / 2] = ur - vr;
                im[i + k + len / 2] = ui - vi;
            }
        }
        len <<= 1;
    }
}

fn spec_motion(x: &[f32]) -> (f32, f32) {
    const N: usize = 2048;
    let hop = 1024;
    let edges: Vec<f32> = (0..=24).map(|i| 150.0 * 2f32.powf(i as f32 / 3.0)).collect(); // 150 Hz .. 38 kHz -> clip
    let mut frames: Vec<Vec<f32>> = Vec::new();
    let mut i = 0;
    while i + N <= x.len() {
        let mut re: Vec<f32> = (0..N).map(|k| x[i + k] * (0.5 - 0.5 * (2.0 * PI * k as f32 / N as f32).cos())).collect();
        let mut im = vec![0.0f32; N];
        fft(&mut re, &mut im);
        let mut b = Vec::new();
        for w in edges.windows(2) {
            if w[1] > 16000.0 {
                break;
            }
            let (k0, k1) = ((w[0] / SR * N as f32) as usize, ((w[1] / SR * N as f32) as usize).max((w[0] / SR * N as f32) as usize + 1));
            let e: f32 = (k0..k1).map(|k| re[k] * re[k] + im[k] * im[k]).sum::<f32>() / (k1 - k0) as f32;
            b.push(10.0 * (e + 1e-12).log10());
        }
        let m = b.iter().sum::<f32>() / b.len() as f32;
        frames.push(b.iter().map(|v| v - m).collect());
        i += hop;
    }
    if frames.len() < 3 {
        return (0.0, 0.0);
    }
    let nb = frames[0].len();
    let mut sweep = 0.0;
    for k in 0..nb {
        let m = frames.iter().map(|f| f[k]).sum::<f32>() / frames.len() as f32;
        sweep += (frames.iter().map(|f| (f[k] - m).powi(2)).sum::<f32>() / frames.len() as f32).sqrt();
    }
    let notch = frames.iter().map(|f| f.windows(2).map(|w| (w[1] - w[0]).abs()).sum::<f32>() / nb as f32).sum::<f32>() / frames.len() as f32;
    (sweep / nb as f32, notch)
}

fn noise_source(seconds: f32) -> (Vec<f32>, Vec<f32>) {
    let n = (SR * seconds) as usize;
    let mut seed: u32 = 0x9e37_79b9;
    let (mut b0, mut b1, mut b2) = (0.0f32, 0.0f32, 0.0f32);
    let mut l: Vec<f32> = (0..n)
        .map(|_| {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            let w = (seed as f32 / u32::MAX as f32) * 2.0 - 1.0;
            b0 = 0.99765 * b0 + w * 0.0990460;
            b1 = 0.96300 * b1 + w * 0.2965164;
            b2 = 0.57000 * b2 + w * 1.0526913;
            (b0 + b1 + b2 + w * 0.1848) * 0.03
        })
        .collect();
    let cut = (n as f32 * 0.75) as usize;
    for v in &mut l[cut..] {
        *v = 0.0;
    }
    (l.clone(), l)
}

fn band_db(x: &[f32]) -> Vec<f32> {
    // octave bands via cascaded one-pole splits (cheap, monotonic, fine for deltas)
    let centers = [63.0f32, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0];
    centers
        .iter()
        .map(|&fc| {
            let lo = fc / 1.414;
            let hi = fc * 1.414;
            let a_hp = (-2.0 * PI * lo / SR).exp();
            let a_lp = (-2.0 * PI * hi / SR).exp();
            let (mut hp_s, mut prev, mut lp1, mut lp2) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
            let mut e = 1e-12f64;
            for &v in x {
                hp_s = a_hp * (hp_s + v - prev);
                prev = v;
                lp1 = lp1 * a_lp + hp_s * (1.0 - a_lp);
                lp2 = lp2 * a_lp + lp1 * (1.0 - a_lp);
                e += (lp2 * lp2) as f64;
            }
            (10.0 * (e / x.len() as f64).log10()) as f32
        })
        .collect()
}

struct Feat {
    rms: f32,
    bands: Vec<f32>,
    motion: f32,
    side: f32,
    tail: f32,
    sweep: f32,
}

fn features(l: &[f32], r: &[f32]) -> Feat {
    let n = l.len();
    let body = (SR * 0.2) as usize..(n as f32 * 0.75) as usize;
    let tail = (n as f32 * 0.78) as usize..n;
    let mono: Vec<f32> = (0..n).map(|i| 0.5 * (l[i] + r[i])).collect();
    let side: Vec<f32> = (0..n).map(|i| 0.5 * (l[i] - r[i])).collect();
    let pow = |x: &[f32]| x.iter().map(|v| (v * v) as f64).sum::<f64>() / x.len().max(1) as f64 + 1e-14;
    let rms = 10.0 * pow(&mono[body.clone()]).log10() as f32;
    let tail_db = 10.0 * pow(&mono[tail]).log10() as f32;
    let side_db = 10.0 * (pow(&side[body.clone()]) / pow(&mono[body.clone()])).log10() as f32;
    // envelope motion: std-dev of 10 ms frame levels (dB) over the body
    let fr = (SR * 0.01) as usize;
    let lv: Vec<f32> = mono[body.clone()]
        .chunks(fr)
        .map(|c| 10.0 * (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32 + 1e-9).log10())
        .collect();
    let mean = lv.iter().sum::<f32>() / lv.len() as f32;
    let motion = (lv.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / lv.len() as f32).sqrt();
    // spectral sweep: std over time of 1/3-octave band levels (relative to frame mean).
    // Static timbre -> ~0, a sweeping comb / phaser / wah -> large. Notch depth: band-to-band roughness.
    let (sweep, _notch) = spec_motion(&mono[body.clone()]);
    let b = band_db(&mono[body]);
    let bm = b.iter().sum::<f32>() / b.len() as f32;
    Feat { rms, bands: b.iter().map(|v| v - bm).collect(), motion, side: side_db.max(-40.0), tail: tail_db.max(-90.0), sweep }
}

fn dist(a: &Feat, b: &Feat) -> f32 {
    let mut d = (a.rms - b.rms).powi(2) * 1.0;
    for i in 0..a.bands.len() {
        d += (a.bands[i] - b.bands[i]).powi(2) * 0.5;
    }
    d += (a.motion - b.motion).powi(2) * 2.0;
    d += ((a.side - b.side) * 0.25).powi(2);
    d += ((a.tail - b.tail) * 0.3).powi(2);
    d += ((a.sweep - b.sweep) * 2.0).powi(2);
    d.sqrt()
}

fn audit(mut fx: Box<dyn VoltEffect>, filter: &str, src: &(Vec<f32>, Vec<f32>), presets: &[(&str, f32)]) {
    let name = fx.name();
    if !filter.is_empty() && !name.to_lowercase().contains(filter) && !fx.id().contains(filter) {
        return;
    }
    let specs: Vec<_> = fx.controls().iter().filter(|c| c.id != "bypass" && !c.id.starts_with('b') || c.id == "bass").collect();
    println!("\n=== {} ({}) ===", name, fx.id());
    for spec in specs {
        let mut feats = Vec::new();
        for s in 0..STEPS {
            fx.reset();
            for c in fx.controls() {
                if c.id != "bypass" {
                    fx.set_control(c.id, c.default);
                }
            }
            for &(k, v) in presets {
                fx.set_control(k, v);
            }
            let v = s as f32 / (STEPS - 1) as f32;
            fx.set_control(spec.id, v);
            fx.reset();
            let (mut l, mut r) = (src.0.clone(), src.1.clone());
            for i in (0..l.len()).step_by(128) {
                let e = (i + 128).min(l.len());
                fx.process(&mut l[i..e], &mut r[i..e]);
            }
            feats.push(features(&l, &r));
        }
        let steps: Vec<f32> = feats.windows(2).map(|w| dist(&w[0], &w[1])).collect();
        let total: f32 = steps.iter().sum();
        let avg = total / steps.len() as f32;
        let dead = steps.iter().filter(|&&d| d < 0.15 * avg).count() as f32 / steps.len() as f32;
        let maxs = steps.iter().cloned().fold(0.0, f32::max);
        let mut flags = String::new();
        if total < 1.0 {
            flags.push_str(" FLAT");
        } else {
            if dead >= 0.3 {
                flags.push_str(" DEAD");
            }
            if maxs > 0.45 * total {
                flags.push_str(" JUMP");
            }
        }
        let f0 = &feats[0];
        let f5 = &feats[STEPS / 2];
        let f1 = &feats[STEPS - 1];
        println!(
            "{:<14} total {:6.1} | steps {} |{}\n{:>16} rms {:+6.1}/{:+6.1}/{:+6.1}  hi(4k+8k) {:+5.1}/{:+5.1}/{:+5.1}  sweep {:4.2}/{:4.2}/{:4.2}  lo(63+125) {:+5.1}/{:+5.1}/{:+5.1}  tail {:6.1}/{:6.1}/{:6.1}",
            spec.id,
            total,
            steps.iter().map(|d| format!("{:4.1}", d)).collect::<Vec<_>>().join(" "),
            flags,
            "",
            f0.rms, f5.rms, f1.rms,
            f0.bands[6] + f0.bands[7], f5.bands[6] + f5.bands[7], f1.bands[6] + f1.bands[7],
            f0.sweep, f5.sweep, f1.sweep,
            f0.bands[0] + f0.bands[1], f5.bands[0] + f5.bands[1], f1.bands[0] + f1.bands[1],
            f0.tail, f5.tail, f1.tail,
        );
    }
}

fn main() {
    let filter = std::env::args().nth(1).unwrap_or_default().to_lowercase();
    let noise = std::env::args().any(|a| a == "noise");
    let src = if noise { noise_source(4.0) } else { source(4.0) };
    let set = |fx: &mut dyn VoltEffect| fx.set_sample_rate(SR);
    let mut mods: Vec<(Box<dyn VoltEffect>, Vec<(&str, f32)>)> = vec![
        (Box::new(NoiseGate::new(SR)), vec![]),
        (Box::new(PedalDrive::new(SR)), vec![]),
        (Box::new(TubeAmp::new(SR)), vec![]),
        (Box::new(NeuralAmpProcessor::new(SR)), vec![]),
        (Box::new(CabIrProcessor::new(SR)), vec![]),
        (Box::new(StudioCompressor::new(SR)), vec![]),
        (Box::new(StudioCompressor::new(SR)), vec![("threshold", 0.3)]),
        (Box::new(BbdFlanger::new(SR)), vec![]),
        (Box::new(ModRack::new(SR)), vec![("mode", 0.0)]),
        (Box::new(ModRack::new(SR)), vec![("mode", 0.333)]),
        (Box::new(ModRack::new(SR)), vec![("mode", 0.667)]),
        (Box::new(ModRack::new(SR)), vec![("mode", 1.0)]),
        (Box::new(TapeEcho::new(SR)), vec![]),
        (Box::new(StudioReverb::new(SR)), vec![]),
    ];
    for (fx, p) in mods.drain(..) {
        let mut fx = fx;
        set(fx.as_mut());
        if !p.is_empty() {
            println!("\n--- preset {:?}", p);
        }
        audit(fx, &filter, &src, &p);
    }
}
