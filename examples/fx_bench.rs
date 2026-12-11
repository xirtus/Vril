//! Studio measurement bench for drive pedals and compressors (standard bench practice:
//! THD / harmonic profile, aliasing, small-signal frequency response, static curve, timing).
//!
//!   cargo run --release --example fx_bench -- drive
//!   cargo run --release --example fx_bench -- comp
use std::f64::consts::PI;
use vril::analog::{PedalDrive, TubeAmp};
use vril::dynamics::StudioCompressor;
use vril::effect::VoltEffect;

const SR: f32 = 48000.0;
const N: usize = 1 << 15; // analysis length (~0.68 s), Blackman-Harris window

fn fft(re: &mut [f64], im: &mut [f64]) {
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
        let ang = -2.0 * PI / len as f64;
        let (ws, wc) = ang.sin_cos();
        for i in (0..n).step_by(len) {
            let (mut cr, mut ci) = (1.0f64, 0.0f64);
            for k in 0..len / 2 {
                let (a, b) = (i + k, i + k + len / 2);
                let (vr, vi) = (re[b] * cr - im[b] * ci, re[b] * ci + im[b] * cr);
                re[b] = re[a] - vr;
                im[b] = im[a] - vi;
                re[a] += vr;
                im[a] += vi;
                let t = cr * wc - ci * ws;
                ci = cr * ws + ci * wc;
                cr = t;
            }
        }
        len <<= 1;
    }
}

/// Power spectrum (linear) of the last N samples, Blackman-Harris windowed.
fn spectrum(x: &[f32]) -> Vec<f64> {
    let x = &x[x.len() - N..];
    let mut re: Vec<f64> = (0..N)
        .map(|i| {
            let t = 2.0 * PI * i as f64 / N as f64;
            let w = 0.35875 - 0.48829 * t.cos() + 0.14128 * (2.0 * t).cos() - 0.01168 * (3.0 * t).cos();
            x[i] as f64 * w
        })
        .collect();
    let mut im = vec![0.0; N];
    fft(&mut re, &mut im);
    (0..N / 2).map(|k| re[k] * re[k] + im[k] * im[k]).collect()
}

fn bin_of(f: f64) -> usize {
    (f * N as f64 / SR as f64).round() as usize
}

fn band_power(s: &[f64], k: usize) -> f64 {
    let lo = k.saturating_sub(4);
    let hi = (k + 4).min(s.len() - 1);
    s[lo..=hi].iter().sum()
}

fn db(x: f64) -> f64 {
    10.0 * (x.max(1e-30)).log10()
}

/// Bin-centred sine so the harmonics land exactly on bins.
fn sine(freq_target: f64, amp: f32, len: usize) -> (Vec<f32>, f64) {
    let k = bin_of(freq_target).max(1);
    let f = k as f64 * SR as f64 / N as f64;
    let v: Vec<f32> = (0..len).map(|i| (amp as f64 * (2.0 * PI * f * i as f64 / SR as f64).sin()) as f32).collect();
    (v, f)
}

fn run(fx: &mut dyn VoltEffect, input: &[f32]) -> Vec<f32> {
    fx.reset();
    let (mut l, mut r) = (input.to_vec(), input.to_vec());
    for i in (0..l.len()).step_by(256) {
        let e = (i + 256).min(l.len());
        fx.process(&mut l[i..e], &mut r[i..e]);
    }
    l
}

struct Harm {
    thd_db: f64,
    h: Vec<f64>, // H2..H7 rel. fundamental, dB
    even_odd_db: f64,
}

fn harmonics(fx: &mut dyn VoltEffect, f0: f64, amp: f32) -> Harm {
    let (x, f) = sine(f0, amp, N + 8192);
    let y = run(fx, &x);
    let s = spectrum(&y);
    let p1 = band_power(&s, bin_of(f));
    let mut h = Vec::new();
    let (mut even, mut odd, mut tot) = (0.0, 0.0, 0.0);
    for n in 2..=15 {
        let fh = f * n as f64;
        if fh >= SR as f64 / 2.0 {
            break;
        }
        let p = band_power(&s, bin_of(fh));
        tot += p;
        if n % 2 == 0 {
            even += p
        } else {
            odd += p
        }
        if n <= 7 {
            h.push(db(p / p1));
        }
    }
    Harm { thd_db: db(tot / p1), h, even_odd_db: db(even / odd.max(1e-30)) }
}

/// Aliasing: drive a high sine (default 4.3 kHz) and sum everything that is not a true harmonic
/// (or DC) relative to the fundamental. Lower is better; < -80 dB is inaudible in practice.
fn aliasing(fx: &mut dyn VoltEffect, f0: f64, amp: f32) -> f64 {
    let (x, f) = sine(f0, amp, N + 8192);
    let y = run(fx, &x);
    let s = spectrum(&y);
    let p1 = band_power(&s, bin_of(f));
    let mut mask = vec![false; s.len()];
    let mut n = 1;
    while f * n as f64 <= SR as f64 / 2.0 {
        let k = bin_of(f * n as f64);
        for j in k.saturating_sub(6)..=(k + 6).min(s.len() - 1) {
            mask[j] = true;
        }
        n += 1;
    }
    for j in 0..30 {
        mask[j] = true; // DC + LF
    }
    let alias: f64 = s.iter().zip(&mask).filter(|(_, m)| !**m).map(|(p, _)| *p).sum();
    if std::env::var("ALIAS_DEBUG").is_ok() {
        let mut v: Vec<(usize, f64)> = s.iter().enumerate().filter(|(k, _)| !mask[*k]).map(|(k, p)| (k, *p)).collect();
        v.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
        for (k, p) in v.iter().take(6) {
            eprintln!("    non-harm {:.0} Hz {:.1} dB", *k as f64 * SR as f64 / N as f64, db(p / p1));
        }
    }
    db(alias / p1)
}

fn small_signal(fx: &mut dyn VoltEffect, freqs: &[f64]) -> Vec<f64> {
    let amp = 0.003; // -50 dBFS: linear region
    let r1 = {
        let (x, f) = sine(1000.0, amp, N + 8192);
        let s = spectrum(&run(fx, &x));
        band_power(&s, bin_of(f))
    };
    freqs
        .iter()
        .map(|&f0| {
            let (x, f) = sine(f0, amp, N + 8192);
            let s = spectrum(&run(fx, &x));
            db(band_power(&s, bin_of(f)) / r1)
        })
        .collect()
}

fn bench_drive() {
    let modes = [(0.0, "Silicon OD"), (1.0 / 3.0, "Tube Screamer"), (2.0 / 3.0, "Hard-clip DS/RAT"), (1.0, "Ge Fuzz")];
    let freqs = [80.0, 160.0, 320.0, 720.0, 1500.0, 3000.0, 6000.0, 10000.0];
    for (mv, name) in modes {
        println!("\n=== Drive: {name} ===");
        let mut fx = PedalDrive::new(SR);
        fx.set_sample_rate(SR);
        fx.set_control("mode", mv);
        fx.set_control("tone", 0.5);
        print!("  small-signal (rel 1k, drive .5):");
        fx.set_control("drive", 0.5);
        for (f, d) in freqs.iter().zip(small_signal(&mut fx, &freqs)) {
            print!(" {}:{:+.1}", f, d);
        }
        println!();
        for drv in [0.15, 0.5, 0.85, 1.0] {
            fx.set_control("drive", drv);
            let h = harmonics(&mut fx, 220.0, 0.25);
            let a = aliasing(&mut fx, 4300.0, 0.25);
            let a2 = aliasing(&mut fx, 9100.0, 0.25);
            println!(
                "  drive {:.2}: THD {:+6.1} dB  even/odd {:+6.1} dB  H2..H7 [{}]  alias@4.3k {:6.1} dB  alias@9.1k {:6.1} dB",
                drv,
                h.thd_db,
                h.even_odd_db,
                h.h.iter().map(|v| format!("{:5.0}", v)).collect::<Vec<_>>().join(" "),
                a,
                a2
            );
        }
        // touch sensitivity: THD at low / high pick level, drive 0.5
        fx.set_control("drive", 0.5);
        let lo = harmonics(&mut fx, 220.0, 0.03).thd_db;
        let hi = harmonics(&mut fx, 220.0, 0.5).thd_db;
        println!("  dynamics (drive .5): THD soft pick {:+.1} dB, hard pick {:+.1} dB (spread {:.1} dB)", lo, hi, hi - lo);
    }
}

fn level_db_tail(y: &[f32], from: usize) -> f64 {
    let s = &y[from..];
    let p = s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len() as f64;
    db(p * 2.0) // sine peak-equivalent dB
}

fn bench_comp() {
    let topo = [(0.0, "VariMu"), (0.25, "FET 1176"), (0.5, "Opto LA-2A"), (0.75, "VCA bus"), (1.0, "Limiter")];
    for (mv, name) in topo {
        println!("\n=== Comp: {name} ===");
        let mut fx = StudioCompressor::new(SR);
        fx.set_sample_rate(SR);
        for c in fx.controls() {
            if c.id != "bypass" {
                fx.set_control(c.id, c.default);
            }
        }
        fx.set_control("mode", mv);
        fx.set_control("threshold", 0.5); // -24 dB
        fx.set_control("ratio", 0.53); // ~4:1
        fx.set_control("input_drive", 0.4); // 0 dB
        fx.set_control("makeup", 1.0 / 3.0); // 0 dB
        fx.set_control("mix", 1.0);
        // static curve (1 kHz, steady state)
        print!("  static in->out:");
        for in_db in [-40.0f64, -30.0, -24.0, -18.0, -12.0, -6.0, 0.0] {
            let amp = 10f64.powf(in_db / 20.0) as f32;
            let (x, _) = sine(1000.0, amp, 48000);
            let y = run(&mut fx, &x);
            print!(" {:.0}:{:+.1}", in_db, level_db_tail(&y, 36000));
        }
        println!();
        // step response: -40 dB -> -6 dB step, measure GR settle time (63%) and release
        let mut x: Vec<f32> = Vec::new();
        let f = 1000.0;
        for i in 0..96000 {
            let a = if (24000..60000).contains(&i) { 0.5 } else { 0.01 };
            x.push((a * (2.0 * PI * f * i as f64 / SR as f64).sin()) as f32);
        }
        let y = run(&mut fx, &x);
        let env = |a: usize| {
            let s = &y[a..a + 48];
            (s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / 48.0 * 2.0).sqrt()
        };
        let gain: Vec<f64> = (0..96000 / 48 - 1)
            .map(|k| {
                let a = if (24000..60000).contains(&(k * 48)) { 0.5 } else { 0.01 };
                20.0 * (env(k * 48) / a).log10()
            })
            .collect();
        let g_ss_on = gain[(60000 - 960) / 48];
        let g_ss_off = gain[(96000 - 960) / 48];
        let k0 = 24000 / 48;
        let atk = (k0..60000 / 48).find(|&k| gain[k] <= g_ss_off + 0.63 * (g_ss_on - g_ss_off)).map(|k| (k - k0) as f64 * 1000.0 / SR as f64 * 48.0);
        let k1 = 60000 / 48;
        let rel = (k1..gain.len()).find(|&k| gain[k] >= g_ss_on + 0.63 * (g_ss_off - g_ss_on)).map(|k| (k - k1) as f64 * 1000.0 / SR as f64 * 48.0);
        let overshoot = gain[k0..k0 + 4].iter().cloned().fold(f64::MIN, f64::max) - g_ss_on;
        println!(
            "  step: GR {:.1} dB | attack(63%) {:?} ms | release(63%) {:?} ms | first-ms overshoot {:+.1} dB",
            g_ss_off - g_ss_on,
            atk.map(|v| (v * 10.0).round() / 10.0),
            rel.map(|v| v.round()),
            overshoot
        );
        // distortion while compressing: 100 Hz at -6 dBFS (detector ripple -> THD)
        let h = harmonics(&mut fx, 100.0, 0.5);
        let h1k = harmonics(&mut fx, 1000.0, 0.5);
        println!("  THD under 18 dB GR: 100 Hz {:+.1} dB, 1 kHz {:+.1} dB (H2 {:.0}, H3 {:.0})", h.thd_db, h1k.thd_db, h.h[0], h.h[1]);
    }
}

fn bench_amp() {
    for (vv, name) in [(1.0 / 7.0, "Tweed"), (3.0 / 7.0, "Plexi"), (4.0 / 7.0, "Brown hi-gain"), (5.0 / 7.0, "Stealth")] {
        let mut fx = TubeAmp::new(SR);
        fx.set_sample_rate(SR);
        fx.set_control("voicing", vv);
        print!("=== Amp {name}:");
        for g in [0.3, 0.6, 0.9] {
            fx.set_control("gain", g);
            let h = harmonics(&mut fx, 220.0, 0.25);
            let a = aliasing(&mut fx, 4300.0, 0.25);
            let a2 = aliasing(&mut fx, 9100.0, 0.25);
            print!("  gain {g}: THD {:+.1} alias@4.3k {:.1} @9.1k {:.1} |", h.thd_db, a, a2);
        }
        println!();
    }
}

fn main() {
    let what = std::env::args().nth(1).unwrap_or_else(|| "drive".into());
    match what.as_str() {
        "drive" => bench_drive(),
        "comp" => bench_comp(),
        "amp" => bench_amp(),
        _ => {
            bench_drive();
            bench_comp();
        }
    }
}
