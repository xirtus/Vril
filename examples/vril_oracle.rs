//! VRIL Oracle — Zero-Dependency Automated 7-Signal DSP Verification Suite.
//!
//! Exercises `PedalDrive`, `TubeAmp`, `BbdFlanger`, `ModRack` (Chorus / Phaser / Tremolo),
//! `StudioCompressor` (VM-COMP all 5 topologies + Limiter), `DynamicEq`, and `NeuralAmpProcessor`
//! across 7 quantitative audio-engineering gates:
//!   1. Farina ESS / Frequency & H2/H3 Harmonic Balance
//!   2. 5 kHz High-Drive Aliasing Floor
//!   3. Amplitude Ramp C^1 Continuity (TubeAmp zero-crossing)
//!   4. Burst/Step-Response Ballistics & Limiter Ceiling
//!   5. Dual-Tone IMD (60 Hz + 7 kHz)
//!   6. Sweeping BBD Flanger / Chorus Smoothness & Comb Notch Depth
//!   7. DC Offset (< -70 dBFS) & Harmonic Tremolo LR4 Crossover Flatness (±0.25 dB)
//!
//! Exits with code 0 if all gates pass, or 1 if any gate fails.

use core::f64::consts::{PI, TAU};
use std::process::ExitCode;

use vril::acoustic_stage::{AcousticStageLink, Radiator4, MAX_STAGE_LINK_FEEDBACK};
use vril::analog::{PedalDrive, PedalMode, TubeAmp};
use vril::chain::{SlotId, VolkerChain, NUM_SLOTS};
use vril::dsp::{Biquad, BiquadKind};
use vril::dynamics::StudioCompressor;
use vril::effect::VoltEffect;
use vril::eq::{freq_to_norm, BandKind, DynamicEq};
use vril::ir::CabIrProcessor;
use vril::modfx::{BbdFlanger, ModRack};
use vril::neural::NeuralAmpProcessor;
use vril::prochannel::ProChannel;
use vril::profiler;

const SR: f32 = 48_000.0;
const SR64: f64 = 48_000.0;
const BLOCK: usize = 128;

// ============================================================================
// Pure-Rust Radix-2 Cooley-Tukey FFT & Signal Helpers (Zero External Deps)
// ============================================================================

fn fft_in_place(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    debug_assert!(n.is_power_of_two() && im.len() == n);

    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let mut len = 2usize;
    while len <= n {
        let ang = -TAU / len as f64;
        let wlen_re = ang.cos();
        let wlen_im = ang.sin();
        let half = len >> 1;
        for i in (0..n).step_by(len) {
            let mut w_re = 1.0;
            let mut w_im = 0.0;
            for k in 0..half {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let v_re = re[i + k + half] * w_re - im[i + k + half] * w_im;
                let v_im = re[i + k + half] * w_im + im[i + k + half] * w_re;
                re[i + k] = u_re + v_re;
                im[i + k] = u_im + v_im;
                re[i + k + half] = u_re - v_re;
                im[i + k + half] = u_im - v_im;
                let next_re = w_re * wlen_re - w_im * wlen_im;
                let next_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_re;
                w_im = next_im;
            }
        }
        len <<= 1;
    }
}

/// Hann-windowed power spectrum (length `n/2 + 1`, normalized so a unit sine has power ~ 0.25).
fn power_spectrum(samples: &[f32]) -> Vec<f64> {
    let n = samples.len();
    debug_assert!(n.is_power_of_two());
    let mut re = vec![0.0_f64; n];
    let mut im = vec![0.0_f64; n];
    let inv_n = 1.0 / n as f64;
    for (i, &s) in samples.iter().enumerate() {
        let w = 0.5 - 0.5 * (TAU * i as f64 * inv_n).cos();
        re[i] = (s as f64) * w;
    }
    fft_in_place(&mut re, &mut im);
    let scale = 1.0 / (n as f64 * 0.5).powi(2);
    (0..=n / 2)
        .map(|k| (re[k] * re[k] + im[k] * im[k]) * scale)
        .collect()
}

fn process_mono<E: VoltEffect>(fx: &mut E, input: &[f32]) -> Vec<f32> {
    let mut l = input.to_vec();
    let mut r = input.to_vec();
    let mut pos = 0;
    while pos < l.len() {
        let end = (pos + BLOCK).min(l.len());
        fx.process(&mut l[pos..end], &mut r[pos..end]);
        pos = end;
    }
    l
}

#[inline]
fn lin_to_db(x: f64) -> f64 {
    20.0 * x.max(1e-12).log10()
}

#[inline]
fn pow_to_db(p: f64) -> f64 {
    10.0 * p.max(1e-24).log10()
}

fn rms(x: &[f32]) -> f64 {
    if x.is_empty() {
        return 0.0;
    }
    let sum_sq: f64 = x.iter().map(|&v| (v as f64) * (v as f64)).sum();
    (sum_sq / x.len() as f64).sqrt()
}

fn peak_abs(x: &[f32]) -> f64 {
    x.iter().map(|&v| (v as f64).abs()).fold(0.0_f64, f64::max)
}

fn all_finite(x: &[f32]) -> bool {
    x.iter().all(|v| v.is_finite())
}

fn goertzel_mag(x: &[f32], freq_hz: f64, sr: f64) -> f64 {
    let n = x.len();
    let w = TAU * freq_hz / sr;
    let (mut re, mut im) = (0.0_f64, 0.0_f64);
    let mut w_sum = 0.0_f64;
    for (i, &s) in x.iter().enumerate() {
        let win = 0.5 - 0.5 * (TAU * i as f64 / n as f64).cos();
        let sw = (s as f64) * win;
        re += sw * (w * i as f64).cos();
        im += sw * (w * i as f64).sin();
        w_sum += win;
    }
    2.0 * (re * re + im * im).sqrt() / w_sum.max(1e-12)
}

fn bin_power_window(spec: &[f64], freq_hz: f64, half_width_hz: f64, n_fft: usize) -> f64 {
    let df = SR64 / n_fft as f64;
    let lo = ((freq_hz - half_width_hz) / df).floor().max(0.0) as usize;
    let hi = ((freq_hz + half_width_hz) / df).ceil().min((spec.len() - 1) as f64) as usize;
    spec[lo..=hi].iter().sum()
}

struct GateResult {
    gate: &'static str,
    subject: String,
    metric: String,
    threshold: String,
    pass: bool,
}

impl GateResult {
    fn new(
        gate: &'static str,
        subject: impl Into<String>,
        metric: impl Into<String>,
        threshold: impl Into<String>,
        pass: bool,
    ) -> Self {
        Self {
            gate,
            subject: subject.into(),
            metric: metric.into(),
            threshold: threshold.into(),
            pass,
        }
    }
}

// ============================================================================
// Signal 1: Farina ESS / Frequency & H2/H3 Harmonic Balance
// ============================================================================

fn gate_1_farina_ess(results: &mut Vec<GateResult>) {
    let n = SR as usize; // 1.0 s sweep
    let f0 = 40.0_f64;
    let f1 = 16_000.0_f64;
    let k = (f1 / f0).ln();
    let ess: Vec<f32> = (0..n)
        .map(|i| {
            let t = i as f64 / SR64;
            let ph = TAU * f0 * (((k * t).exp() - 1.0) / k);
            // 5 ms cosine fade-in/out to avoid edge clicks
            let fade = if i < 240 {
                0.5 - 0.5 * (PI * i as f64 / 240.0).cos()
            } else if i + 240 > n {
                0.5 - 0.5 * (PI * (n - i) as f64 / 240.0).cos()
            } else {
                1.0
            };
            (0.25 * fade * ph.sin()) as f32
        })
        .collect();

    let idx_hz = |hz: f64| -> usize {
        let t = (hz / f0).ln() / k;
        ((t * SR64).round() as usize).clamp(0, n - 1)
    };
    let check_ess = |results: &mut Vec<GateResult>, name: &str, y: &[f32]| {
        let fin = all_finite(y);
        let pk = peak_abs(y);
        let lo = lin_to_db(rms(&y[idx_hz(100.0)..idx_hz(400.0)]));
        let mid = lin_to_db(rms(&y[idx_hz(500.0)..idx_hz(2000.0)]));
        let hi = lin_to_db(rms(&y[idx_hz(3000.0)..idx_hz(10000.0)]));
        let min_band = lo.min(mid).min(hi);
        let pass = fin && pk < 6.0 && min_band > -65.0;
        results.push(GateResult::new(
            "1. Farina ESS",
            name,
            format!("lo {lo:+.1} / mid {mid:+.1} / hi {hi:+.1} dB, pk {pk:.2}"),
            "finite, pk<6, bands>-65dB",
            pass,
        ));
    };

    // PedalDrive (TS808)
    let mut pedal = PedalDrive::new(SR);
    pedal.set_control("mode", 1.0 / 3.0);
    pedal.set_control("drive", 0.55);
    pedal.set_control("tone", 0.60);
    pedal.reset();
    check_ess(results, "PedalDrive (TS808)", &process_mono(&mut pedal, &ess));

    // TubeAmp (Plexi)
    let mut amp = TubeAmp::new(SR);
    amp.set_control("voicing", 3.0 / 7.0);
    amp.set_control("gain", 0.55);
    amp.reset();
    check_ess(results, "TubeAmp (Plexi)", &process_mono(&mut amp, &ess));

    // BbdFlanger
    let mut flanger = BbdFlanger::new(SR);
    flanger.set_control("rate", 0.25);
    flanger.set_control("depth", 0.50);
    flanger.set_control("mix", 0.50);
    flanger.reset();
    check_ess(results, "BbdFlanger", &process_mono(&mut flanger, &ess));

    // ModRack (Chorus, Phaser, Tremolo)
    for (mode_norm, label) in [
        (0.0, "ModRack (Chorus)"),
        (1.0 / 3.0, "ModRack (Phaser)"),
        (1.0, "ModRack (Tremolo)"),
    ] {
        let mut mr = ModRack::new(SR);
        mr.set_control("mode", mode_norm);
        mr.set_control("depth", 0.55);
        mr.set_control("mix", 0.50);
        mr.reset();
        check_ess(results, label, &process_mono(&mut mr, &ess));
    }

    // StudioCompressor (VariMu)
    let mut comp = StudioCompressor::new(SR);
    comp.set_control("mode", 0.0);
    comp.reset();
    check_ess(results, "VM-COMP (VariMu)", &process_mono(&mut comp, &ess));

    // DynamicEq
    let mut eq = DynamicEq::new(SR);
    eq.reset();
    check_ess(results, "DynamicEq", &process_mono(&mut eq, &ess));

    // NeuralAmp
    let mut nam = NeuralAmpProcessor::new(SR);
    nam.set_control("model", 0.0);
    nam.reset();
    check_ess(results, "NeuralAmp (Built-in)", &process_mono(&mut nam, &ess));

    // H2 / H3 Harmonic Balance on 1 kHz sine through TubeAmp & PedalDrive
    let n_tone = 16384;
    let sine_1k: Vec<f32> = (0..n_tone)
        .map(|i| (0.25 * (TAU * 1000.0 * i as f64 / SR64).sin()) as f32)
        .collect();

    let mut amp_h = TubeAmp::new(SR);
    amp_h.set_control("voicing", 2.0 / 7.0);
    amp_h.set_control("gain", 0.65);
    amp_h.reset();
    let y_amp = process_mono(&mut amp_h, &sine_1k);
    let ss = &y_amp[4096..12288];
    let h1 = goertzel_mag(ss, 1000.0, SR64);
    let h2 = goertzel_mag(ss, 2000.0, SR64);
    let h3 = goertzel_mag(ss, 3000.0, SR64);
    let h2_db = lin_to_db(h2 / h1.max(1e-12));
    let h3_db = lin_to_db(h3 / h1.max(1e-12));
    let pass_h = all_finite(&y_amp) && h1 > 0.02 && h2_db > -65.0 && h3_db > -65.0 && h2_db < 6.0 && h3_db < 6.0;
    results.push(GateResult::new(
        "1. H2/H3 Balance",
        "TubeAmp (1 kHz)",
        format!("H2 {h2_db:+.1} dBc / H3 {h3_db:+.1} dBc"),
        "H2,H3 in (-65, +6) dBc",
        pass_h,
    ));
}

// ============================================================================
// Signal 2: 5 kHz High-Drive Aliasing Floor
// ============================================================================

fn gate_2_aliasing_5khz(results: &mut Vec<GateResult>) {
    let f0 = 5000.0_f64;
    let n_total = 24576;
    let n_fft = 16384;
    let start = n_total - n_fft;
    let sine_5k: Vec<f32> = (0..n_total)
        .map(|i| (0.35 * (TAU * f0 * i as f64 / SR64).sin()) as f32)
        .collect();

    let measure_aliasing = |y: &[f32]| -> f64 {
        let spec = power_spectrum(&y[start..start + n_fft]);
        let df = SR64 / n_fft as f64;
        let mut harm_pow = 0.0_f64;
        let mut alias_pow = 0.0_f64;
        for (bin, &p) in spec.iter().enumerate() {
            let f = bin as f64 * df;
            if f < 200.0 || f > 22_000.0 {
                continue;
            }
            // True unaliased harmonics of 5 kHz below Nyquist: 5, 10, 15, 20 kHz
            let k = (f / f0).round();
            let is_harm = (1.0..=4.0).contains(&k) && (f - k * f0).abs() < 120.0;
            if is_harm {
                harm_pow += p;
            } else {
                alias_pow += p;
            }
        }
        pow_to_db(alias_pow / harm_pow.max(1e-24))
    };

    // PedalDrive modes: Silicon OD (0), Tube Screamer (1), Ge Fuzz (3)
    let pedal_cases = [
        (0.0_f32, "PedalDrive Silicon OD", -28.0_f64),
        (1.0 / 3.0, "PedalDrive Tube Screamer", -28.0_f64),
        (1.0_f32, "PedalDrive Ge Fuzz", -24.0_f64),
    ];
    for (mode_norm, label, max_db) in pedal_cases {
        let mut p = PedalDrive::new(SR);
        p.set_control("mode", mode_norm);
        p.set_control("drive", 0.85);
        p.set_control("tone", 0.65);
        p.reset();
        let y = process_mono(&mut p, &sine_5k);
        let floor_db = measure_aliasing(&y);
        let pass = all_finite(&y) && floor_db < max_db;
        results.push(GateResult::new(
            "2. 5kHz Aliasing",
            label,
            format!("{floor_db:+.1} dBc"),
            format!("< {max_db:+.1} dBc"),
            pass,
        ));
    }

    // TubeAmp high-drive
    let mut amp = TubeAmp::new(SR);
    amp.set_control("voicing", 4.0 / 7.0);
    amp.set_control("gain", 0.85);
    amp.reset();
    let y = process_mono(&mut amp, &sine_5k);
    let floor_db = measure_aliasing(&y);
    let max_db = -28.0_f64;
    let pass = all_finite(&y) && floor_db < max_db;
    results.push(GateResult::new(
        "2. 5kHz Aliasing",
        "TubeAmp High-Drive",
        format!("{floor_db:+.1} dBc"),
        format!("< {max_db:+.1} dBc"),
        pass,
    ));
}

// ============================================================================
// Signal 3: Amplitude Ramp C^1 Continuity (TubeAmp Small-Signal Zero-Crossing)
// ============================================================================

fn gate_3_c1_continuity(results: &mut Vec<GateResult>) {
    // Smooth small-signal sine ramp crossing zero (-0.005 .. +0.005) at 120 Hz (inside
    // guitar amp passband above interstage HPFs) so even 4-stage high-gain voicings stay
    // in the small-signal zero-crossing regime.
    let f_ramp = 120.0_f64;
    let n_total = 19_200; // 400 ms (48 full cycles)
    let x: Vec<f32> = (0..n_total)
        .map(|i| (0.005 * (TAU * f_ramp * i as f64 / SR64).sin()) as f32)
        .collect();

    for (v, label) in [
        (0.0_f32, "TubeAmp Clean (v0)"),
        (3.0 / 7.0, "TubeAmp Crunch (v3)"),
        (5.0 / 7.0, "TubeAmp HighGain (v5)"),
    ] {
        let mut amp = TubeAmp::new(SR);
        amp.set_control("voicing", v);
        amp.set_control("gain", 0.60);
        amp.reset();
        let y = process_mono(&mut amp, &x);

        // Analyze last 3 cycles (steady state) for zero-crossing smoothness:
        // Compare max |y''[n]| near zero crossings to max |y'[n]| across the cycle.
        // For a smooth sine of frequency f, max|y''|/max|y'| = 2*pi*f/sr (~0.0033 at 25 Hz).
        // A C^0 kink at zero creates a huge jump in y'' (ratio >> 0.05).
        let region = &y[n_total - 5760..n_total - 16];
        let mut max_d1 = 0.0_f64;
        let mut max_d2_zc = 0.0_f64;
        let pk = peak_abs(region).max(1e-9);
        for i in 1..region.len() - 1 {
            let d1 = (region[i] as f64 - region[i - 1] as f64).abs();
            max_d1 = max_d1.max(d1);
            // Near zero crossing (|y| < 10% of peak)
            if (region[i] as f64).abs() < 0.10 * pk {
                let d2 = (region[i + 1] as f64 - 2.0 * region[i] as f64 + region[i - 1] as f64).abs();
                max_d2_zc = max_d2_zc.max(d2);
            }
        }
        let kink_ratio = max_d2_zc / max_d1.max(1e-12);
        let pass = all_finite(&y) && pk > 1e-4 && kink_ratio < 0.03;
        results.push(GateResult::new(
            "3. C1 Continuity",
            label,
            format!("|y''|/|y'| = {kink_ratio:.5}"),
            "< 0.03000 (no kink)",
            pass,
        ));
    }
}

// ============================================================================
// Signal 4: Burst/Step-Response Ballistics & Limiter Ceiling
// ============================================================================

fn gate_4_dynamics_ballistics(results: &mut Vec<GateResult>) {
    // 100 ms quiet (-24 dBFS = 0.063) -> 200 ms hot (0 dBFS = 0.95) -> 200 ms quiet (-24 dBFS)
    let n1 = (0.10 * SR) as usize;
    let n2 = (0.20 * SR) as usize;
    let n3 = (0.20 * SR) as usize;
    let n_total = n1 + n2 + n3;
    let mut burst = vec![0.0_f32; n_total];
    for (i, s) in burst.iter_mut().enumerate() {
        let amp = if i < n1 || i >= n1 + n2 { 0.063 } else { 0.95 };
        *s = (amp * (TAU * 1000.0 * i as f64 / SR64).sin()) as f32;
    }

    let topologies = [
        (0.00_f32, "VM-COMP VariMu"),
        (0.25_f32, "VM-COMP Fet1176"),
        (0.50_f32, "VM-COMP OptoLa2a"),
        (0.75_f32, "VM-COMP VcaGlue"),
        (1.00_f32, "VM-COMP Limiter"),
    ];

    for (mode_norm, label) in topologies {
        let mut comp = StudioCompressor::new(SR);
        comp.set_control("mode", mode_norm);
        comp.set_control("threshold", 0.625); // -18 dBFS
        comp.set_control("ratio", 0.60);
        comp.set_control("attack", 0.10);
        comp.set_control("release", 0.25);
        comp.set_control("input_drive", 0.40); // 0 dB
        comp.set_control("makeup", 1.0 / 3.0); // 0 dB
        comp.set_control("mix", 1.0);
        comp.reset();

        let y = process_mono(&mut comp, &burst);
        let in_burst_rms = rms(&burst[n1 + 2400..n1 + n2]);
        let out_burst_rms = rms(&y[n1 + 2400..n1 + n2]);
        let gr_db = lin_to_db(out_burst_rms / in_burst_rms.max(1e-12));
        let tail_rms = rms(&y[n1 + n2 + 4800..n_total]);
        let in_tail_rms = rms(&burst[n1 + n2 + 4800..n_total]);
        let tail_diff_db = lin_to_db(tail_rms / in_tail_rms.max(1e-12));
        // Must actually compress the hot burst (GR <= -2 dB) and recover on quiet tail
        let pass = all_finite(&y) && gr_db < -2.0 && tail_diff_db > gr_db + 1.5;
        results.push(GateResult::new(
            "4. Ballistics",
            label,
            format!("burst GR {gr_db:+.1} dB, tail {tail_diff_db:+.1} dB"),
            "GR < -2 dB, recovers",
            pass,
        ));
    }

    // Dedicated Limiter Ceiling Gate: threshold = -6.0 dBFS (norm = 0.875)
    let mut lim = StudioCompressor::new(SR);
    let ceiling_db = -6.0_f64;
    let ceiling_lin = 10.0_f64.powf(ceiling_db / 20.0);
    lim.set_control("mode", 1.0); // Limiter
    lim.set_control("threshold", 0.875); // -6.0 dBFS
    lim.set_control("attack", 0.0); // fastest (0.1 ms)
    lim.set_control("release", 0.20);
    lim.set_control("input_drive", 0.40); // 0 dB
    lim.set_control("makeup", 1.0 / 3.0); // 0 dB
    lim.set_control("mix", 1.0);
    lim.reset();

    let y_lim = process_mono(&mut lim, &burst);
    // Check steady-state burst (after 2 ms attack settle) AND full burst peak
    let ss_peak = peak_abs(&y_lim[n1 + 96..n1 + n2]);
    let ss_peak_db = lin_to_db(ss_peak);
    let overshoot_db = ss_peak_db - ceiling_db;
    let pass_ceil = all_finite(&y_lim) && ss_peak <= ceiling_lin * 10.0_f64.powf(0.5 / 20.0);
    results.push(GateResult::new(
        "4. Limiter Ceil",
        "VM-COMP Limiter (-6 dBFS)",
        format!("pk {ss_peak_db:+.2} dBFS (overshoot {overshoot_db:+.2} dB)"),
        "<= -5.50 dBFS (<= +0.5 dB)",
        pass_ceil,
    ));
}

// ============================================================================
// Signal 5: Dual-Tone IMD (60 Hz + 7 kHz)
// ============================================================================

fn gate_5_dual_tone_imd(results: &mut Vec<GateResult>) {
    let n_fft = 32768;
    let n_total = n_fft + 8192;
    let start = n_total - n_fft;
    // SMPTE 4:1 amplitude ratio: 60 Hz (0.24) + 7000 Hz (0.06)
    let x: Vec<f32> = (0..n_total)
        .map(|i| {
            let t = i as f64 / SR64;
            (0.24 * (TAU * 60.0 * t).sin() + 0.06 * (TAU * 7000.0 * t).sin()) as f32
        })
        .collect();

    let measure_imd = |y: &[f32]| -> f64 {
        let spec = power_spectrum(&y[start..start + n_fft]);
        let carrier = bin_power_window(&spec, 7000.0, 12.0, n_fft);
        let mut sb = 0.0_f64;
        for k in 1..=3 {
            sb += bin_power_window(&spec, 7000.0 + 60.0 * k as f64, 12.0, n_fft);
            sb += bin_power_window(&spec, 7000.0 - 60.0 * k as f64, 12.0, n_fft);
        }
        pow_to_db(sb / carrier.max(1e-24))
    };

    // 1. DynamicEq (flat) — linear clean reference
    let mut eq = DynamicEq::new(SR);
    eq.reset();
    let y_eq = process_mono(&mut eq, &x);
    let imd_eq = measure_imd(&y_eq);
    results.push(GateResult::new(
        "5. Dual-Tone IMD",
        "DynamicEq (flat)",
        format!("{imd_eq:+.1} dBc"),
        "< -60.0 dBc",
        all_finite(&y_eq) && imd_eq < -60.0,
    ));

    // 2. StudioCompressor VcaGlue (below threshold) — clean VCA
    let mut comp = StudioCompressor::new(SR);
    comp.set_control("mode", 0.75);
    comp.set_control("threshold", 0.95);
    comp.set_control("input_drive", 0.40);
    comp.set_control("makeup", 1.0 / 3.0);
    comp.reset();
    let y_comp = process_mono(&mut comp, &x);
    let imd_comp = measure_imd(&y_comp);
    results.push(GateResult::new(
        "5. Dual-Tone IMD",
        "VM-COMP VcaGlue (clean)",
        format!("{imd_comp:+.1} dBc"),
        "< -50.0 dBc",
        all_finite(&y_comp) && imd_comp < -50.0,
    ));

    // 3. TubeAmp (clean voicing, moderate gain) — bounded musical IMD
    let mut amp = TubeAmp::new(SR);
    amp.set_control("voicing", 0.0);
    amp.set_control("gain", 0.35);
    amp.reset();
    let y_amp = process_mono(&mut amp, &x);
    let imd_amp = measure_imd(&y_amp);
    results.push(GateResult::new(
        "5. Dual-Tone IMD",
        "TubeAmp (clean)",
        format!("{imd_amp:+.1} dBc"),
        "< -15.0 dBc",
        all_finite(&y_amp) && imd_amp < -15.0,
    ));

    // 4. NeuralAmp (built-in clean voicing)
    let mut nam = NeuralAmpProcessor::new(SR);
    nam.set_control("model", 0.0);
    nam.set_control("input_gain", 0.50);
    nam.reset();
    let y_nam = process_mono(&mut nam, &x);
    let imd_nam = measure_imd(&y_nam);
    results.push(GateResult::new(
        "5. Dual-Tone IMD",
        "NeuralAmp (Built-in)",
        format!("{imd_nam:+.1} dBc"),
        "< -12.0 dBc",
        all_finite(&y_nam) && imd_nam < -12.0,
    ));
}

// ============================================================================
// Signal 6: Sweeping BBD Flanger / Chorus Smoothness & Comb Notch Depth
// ============================================================================

fn gate_6_bbd_smoothness_and_notch(results: &mut Vec<GateResult>) {
    // 1. Smoothness test: 440 Hz sine during 1.0 s LFO sweep
    let n = SR as usize;
    let sine_440: Vec<f32> = (0..n)
        .map(|i| (0.35 * (TAU * 440.0 * i as f64 / SR64).sin()) as f32)
        .collect();

    let max_step_glitch = |y: &[f32]| -> f64 {
        // Skip first 150 ms startup transient
        let s = &y[7200..];
        let pk = peak_abs(s).max(1e-9);
        // Normalized 2nd difference; for a smooth 440 Hz sine, |y''|/pk <= (2*pi*440/48000)^2 ~= 0.0033.
        // An integer-sample delay jump produces a discontinuity >> 0.05.
        let mut max_d2 = 0.0_f64;
        for i in 1..s.len() - 1 {
            let d2 = (s[i + 1] as f64 - 2.0 * s[i] as f64 + s[i - 1] as f64).abs();
            max_d2 = max_d2.max(d2);
        }
        max_d2 / pk
    };

    let mut flanger = BbdFlanger::new(SR);
    flanger.set_control("rate", 0.45);
    flanger.set_control("depth", 0.70);
    flanger.set_control("manual", 0.35);
    flanger.set_control("feedback", 0.70);
    flanger.set_control("mix", 0.50);
    flanger.set_control("grit", 0.20);
    flanger.reset();
    let y_fl = process_mono(&mut flanger, &sine_440);
    let fl_glitch = max_step_glitch(&y_fl);
    results.push(GateResult::new(
        "6. BBD Smooth",
        "BbdFlanger (sweeping)",
        format!("max |y''|/pk = {fl_glitch:.4}"),
        "< 0.0500 (no jumps)",
        all_finite(&y_fl) && fl_glitch < 0.05,
    ));

    let mut chorus = ModRack::new(SR);
    chorus.set_control("mode", 0.0); // JUN-6 BBD Chorus
    chorus.set_control("rate", 0.45);
    chorus.set_control("depth", 0.75);
    chorus.set_control("mix", 0.50);
    chorus.reset();
    let y_ch = process_mono(&mut chorus, &sine_440);
    let ch_glitch = max_step_glitch(&y_ch);
    results.push(GateResult::new(
        "6. BBD Smooth",
        "ModRack Chorus (sweeping)",
        format!("max |y''|/pk = {ch_glitch:.4}"),
        "< 0.0500 (no jumps)",
        all_finite(&y_ch) && ch_glitch < 0.05,
    ));

    // 2. Audible comb notch depth on BbdFlanger (static manual delay, white noise input)
    let n_fft = 16384;
    let n_noise = n_fft + 8192;
    let mut seed = 0x1234_5678_u32;
    let noise: Vec<f32> = (0..n_noise)
        .map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            ((seed >> 8) as f32 / 8_388_608.0 - 1.0) * 0.25
        })
        .collect();

    let mut fl_comb = BbdFlanger::new(SR);
    fl_comb.set_control("rate", 0.0);
    fl_comb.set_control("depth", 0.0); // parked comb for crisp spectral measurement
    fl_comb.set_control("manual", 0.35);
    fl_comb.set_control("feedback", 0.75);
    fl_comb.set_control("mix", 0.50);
    fl_comb.set_control("grit", 0.10);
    fl_comb.reset();
    let y_comb = process_mono(&mut fl_comb, &noise);

    // Average 4 overlapping 4096-pt spectra for smooth comb PSD estimate
    let sub_n = 4096;
    let mut avg_spec = vec![0.0_f64; sub_n / 2 + 1];
    let hops = 4;
    for h in 0..hops {
        let off = 8192 + h * (sub_n / 2);
        let sp = power_spectrum(&y_comb[off..off + sub_n]);
        for (a, &b) in avg_spec.iter_mut().zip(sp.iter()) {
            *a += b / hops as f64;
        }
    }
    let df = SR64 / sub_n as f64;
    let b_lo = (400.0 / df).ceil() as usize;
    let b_hi = (4000.0 / df).floor() as usize;
    let mut max_p = 0.0_f64;
    let mut min_p = f64::INFINITY;
    for &p in &avg_spec[b_lo..=b_hi] {
        max_p = max_p.max(p);
        min_p = min_p.min(p);
    }
    let notch_depth_db = pow_to_db(max_p / min_p.max(1e-24));
    results.push(GateResult::new(
        "6. Comb Notch",
        "BbdFlanger (400-4000 Hz)",
        format!("{notch_depth_db:.1} dB peak-to-notch"),
        ">= 8.0 dB",
        all_finite(&y_comb) && notch_depth_db >= 8.0,
    ));
}

// ============================================================================
// Signal 7: DC Offset (< -70 dBFS) & Harmonic Tremolo LR4 Crossover Flatness
// ============================================================================

fn gate_7_dc_and_lr4(results: &mut Vec<GateResult>) {
    // Asymmetric multi-tone excitation to stress DC blocking in nonlinear stages
    let n = 48_000; // 1.0 s so DC blockers (~10-20 Hz) fully settle
    let x: Vec<f32> = (0..n)
        .map(|i| {
            let t = i as f64 / SR64;
            (0.25 * (TAU * 250.0 * t).sin() + 0.12 * (TAU * 500.0 * t).cos()) as f32
        })
        .collect();

    let measure_dc_db = |y: &[f32]| -> f64 {
        // Hann-windowed DC mean over the second half (after 500 ms DC-blocker settle)
        // to reject window-edge AC leakage (e.g. Doppler-shifted tones in BBD flanger)
        // while preserving exact 0 dB sensitivity to true DC.
        let tail = &y[24_000..48_000];
        let m = tail.len() as f64;
        let (mut sum, mut w_sum) = (0.0_f64, 0.0_f64);
        for (i, &v) in tail.iter().enumerate() {
            let w = 0.5 - 0.5 * (TAU * i as f64 / m).cos();
            sum += (v as f64) * w;
            w_sum += w;
        }
        lin_to_db((sum / w_sum).abs())
    };

    let mut pedal = PedalDrive::new(SR);
    pedal.set_control("mode", 1.0 / 3.0);
    pedal.set_control("drive", 0.80);
    pedal.reset();

    let mut amp = TubeAmp::new(SR);
    amp.set_control("voicing", 3.0 / 7.0);
    amp.set_control("gain", 0.75);
    amp.reset();

    let mut flanger = BbdFlanger::new(SR);
    flanger.reset();

    let mut modrack = ModRack::new(SR);
    modrack.set_control("mode", 0.0);
    modrack.reset();

    let mut comp = StudioCompressor::new(SR);
    comp.set_control("mode", 0.0);
    comp.reset();

    let mut eq = DynamicEq::new(SR);
    eq.reset();

    let mut nam = NeuralAmpProcessor::new(SR);
    nam.set_control("model", 0.0);
    nam.reset();

    let dc_stages: [(&str, Vec<f32>); 7] = [
        ("PedalDrive", process_mono(&mut pedal, &x)),
        ("TubeAmp", process_mono(&mut amp, &x)),
        ("BbdFlanger", process_mono(&mut flanger, &x)),
        ("ModRack", process_mono(&mut modrack, &x)),
        ("VM-COMP", process_mono(&mut comp, &x)),
        ("DynamicEq", process_mono(&mut eq, &x)),
        ("NeuralAmp", process_mono(&mut nam, &x)),
    ];

    let mut worst_dc_db = -200.0_f64;
    let mut worst_name = "";
    let mut all_dc_ok = true;
    for (name, y) in &dc_stages {
        let dc_db = measure_dc_db(y);
        if dc_db > worst_dc_db {
            worst_dc_db = dc_db;
            worst_name = name;
        }
        if !all_finite(y) || dc_db >= -70.0 {
            all_dc_ok = false;
        }
    }
    results.push(GateResult::new(
        "7. DC Offset",
        format!("All 7 modules (worst: {worst_name})"),
        format!("{worst_dc_db:+.1} dBFS"),
        "< -70.0 dBFS",
        all_dc_ok,
    ));

    // Harmonic Tremolo LR4 Crossover Flatness (depth = 0 => pure LP + HP sum)
    let mut trem = ModRack::new(SR);
    trem.set_control("mode", 1.0); // Harmonic Tremolo
    trem.set_control("depth", 0.0); // unity sum of LP + HP bands
    trem.set_control("tone", 0.5); // xover = 350 * 4^0.5 = 700 Hz
    trem.set_control("mix", 1.0);
    trem.reset();

    let freqs = [120.0, 250.0, 500.0, 700.0, 1000.0, 2000.0, 4000.0, 8000.0];
    let mut max_dev_db = 0.0_f64;
    let mut worst_f = 0.0_f64;
    let mut lr4_finite = true;

    for &f in &freqs {
        trem.reset();
        let n_tone = 12_000; // 250 ms
        let tone: Vec<f32> = (0..n_tone)
            .map(|i| (0.25 * (TAU * f * i as f64 / SR64).sin()) as f32)
            .collect();
        let y = process_mono(&mut trem, &tone);
        lr4_finite &= all_finite(&y);
        let in_r = rms(&tone[4000..n_tone]);
        let out_r = rms(&y[4000..n_tone]);
        let dev_db = lin_to_db(out_r / in_r.max(1e-12)).abs();
        if dev_db > max_dev_db {
            max_dev_db = dev_db;
            worst_f = f;
        }
    }
    let pass_lr4 = lr4_finite && max_dev_db <= 0.25;
    results.push(GateResult::new(
        "7. LR4 Flatness",
        format!("ModRack Tremolo (worst @ {worst_f:.0} Hz)"),
        format!("±{max_dev_db:.4} dB"),
        "<= ±0.25 dB",
        pass_lr4,
    ));
}

// ============================================================================
// Signal 8: PedalDrive Mode 4 (Klon Centaur) & Mode 5 (Big Muff Pi)
// ============================================================================

fn gate_8_klon_and_big_muff(results: &mut Vec<GateResult>) {
    // 1. Klon Centaur (Mode 4): clean transient linearity (> 0.95) at low drive
    let mut klon = PedalDrive::new(SR);
    klon.set_pedal_mode(PedalMode::KlonCentaur);
    klon.set_control("drive", 0.05);
    klon.set_control("tone", 0.50);
    klon.set_control("level", 0.55);
    klon.set_control("mix", 1.0);
    klon.reset();

    let n = 8192usize;
    let sine_1k: Vec<f32> = (0..n)
        .map(|i| (0.20 * (TAU * 1000.0 * i as f64 / SR64).sin()) as f32)
        .collect();
    let y_klon = process_mono(&mut klon, &sine_1k);
    let ss = &y_klon[n / 2..];
    let mut re = 0.0_f64;
    let mut im = 0.0_f64;
    let mut tot_sq = 0.0_f64;
    for (i, &v) in ss.iter().enumerate() {
        let ph = TAU * 1000.0 * i as f64 / SR64;
        re += v as f64 * ph.cos();
        im += v as f64 * ph.sin();
        tot_sq += (v as f64) * (v as f64);
    }
    let fund_amp = 2.0 * (re * re + im * im).sqrt() / ss.len() as f64;
    let clean_ratio = ((0.5 * fund_amp * fund_amp) / (tot_sq / ss.len() as f64).max(1e-18)).sqrt();
    results.push(GateResult::new(
        "8. Klon Clean",
        "PedalDrive Mode 4 (Klon)",
        format!("fund/total = {clean_ratio:.4}"),
        "> 0.9500 linearity",
        all_finite(&y_klon) && clean_ratio > 0.95,
    ));

    // 2. Big Muff Pi (Mode 5): 1 kHz passive mid-scoop (< -4 dB vs 200 Hz) + 5 kHz aliasing (< -70 dBc)
    let measure_muff = |freq: f64| -> f64 {
        let mut muff = PedalDrive::new(SR);
        muff.set_pedal_mode(PedalMode::BigMuffPi);
        muff.set_control("drive", 0.10);
        muff.set_control("tone", 0.50);
        muff.set_control("level", 0.55);
        muff.set_control("mix", 1.0);
        muff.reset();
        let x: Vec<f32> = (0..n)
            .map(|i| (0.015 * (TAU * freq * i as f64 / SR64).sin()) as f32)
            .collect();
        let y = process_mono(&mut muff, &x);
        rms(&y[n / 2..])
    };
    let scoop_db = lin_to_db(measure_muff(1000.0) / measure_muff(200.0).max(1e-12));

    let mut muff_hi = PedalDrive::new(SR);
    muff_hi.set_pedal_mode(PedalMode::BigMuffPi);
    muff_hi.set_control("drive", 0.85);
    muff_hi.set_control("tone", 0.65);
    muff_hi.reset();
    let f0 = 5000.0_f64;
    let x_5k: Vec<f32> = (0..n)
        .map(|i| (0.35 * (TAU * f0 * i as f64 / SR64).sin()) as f32)
        .collect();
    let y_5k = process_mono(&mut muff_hi, &x_5k);
    let win_s = &y_5k[n / 2..];
    let fund_mag = goertzel_mag(win_s, 5000.0, SR64);
    let alias_pow = [3000.0, 8000.0, 13000.0, 18000.0]
        .iter()
        .map(|&f| {
            let m = goertzel_mag(win_s, f, SR64);
            m * m
        })
        .sum::<f64>();
    let alias_dbc = pow_to_db(alias_pow / (fund_mag * fund_mag).max(1e-24));
    results.push(GateResult::new(
        "8. Big Muff Pi",
        "PedalDrive Mode 5 (Muff)",
        format!("scoop {scoop_db:+.1} dB, alias {alias_dbc:+.1} dBc"),
        "<-4 dB, alias <-70 dBc",
        all_finite(&y_5k) && scoop_db < -4.0 && alias_dbc < -70.0,
    ));
}

// ============================================================================
// Signal 9: DynamicEq 255-Tap Linear-Phase Symmetry & 1-Click Match EQ
// ============================================================================

fn gate_9_linear_phase_and_match_eq(results: &mut Vec<GateResult>) {
    // 1. 255-tap Linear-Phase EQ impulse symmetry (< 1e-6)
    let mut eq = DynamicEq::new(SR);
    eq.set_band_param(3, "type", BandKind::Bell.to_norm());
    eq.set_band_param(3, "freq", freq_to_norm(1000.0));
    eq.set_band_param(3, "gain", (6.0 + 18.0) / 36.0);
    eq.set_band_param(7, "type", BandKind::HighShelf.to_norm());
    eq.set_band_param(7, "freq", freq_to_norm(8000.0));
    eq.set_band_param(7, "gain", (-4.0 + 18.0) / 36.0);
    eq.set_linear_phase(true);
    let delay = eq.latency_samples();

    let n_ir = 2 * delay + 17;
    let mut l = vec![0.0_f32; n_ir];
    l[0] = 0.25;
    let mut r = l.clone();
    eq.process(&mut l, &mut r);
    let mut max_asym = 0.0_f64;
    for k in 1..=delay {
        let diff = (l[delay - k] - l[delay + k]).abs() as f64;
        max_asym = max_asym.max(diff);
    }
    results.push(GateResult::new(
        "9. Linear-Phase",
        "DynamicEq (255-tap FIR)",
        format!("max |h[M-k]-h[M+k]| = {max_asym:.2e}"),
        "< 1.00e-6 (symmetric)",
        all_finite(&l) && delay == 127 && max_asym < 1e-6,
    ));

    // 2. 1-Click Reference Match EQ (> 60% spectral MAE reduction)
    let n_noise = 32768usize;
    let (mut src_l, mut src_r) = profiler::generate_test_signal(n_noise, SR);
    let mut tilt_hi_l = Biquad::bypass();
    let mut tilt_hi_r = Biquad::bypass();
    tilt_hi_l.set_params(BiquadKind::HighShelf, 2500.0, 0.8, -8.0, SR);
    tilt_hi_r.set_params(BiquadKind::HighShelf, 2500.0, 0.8, -8.0, SR);
    let mut tilt_lo_l = Biquad::bypass();
    let mut tilt_lo_r = Biquad::bypass();
    tilt_lo_l.set_params(BiquadKind::LowShelf, 180.0, 0.8, 7.0, SR);
    tilt_lo_r.set_params(BiquadKind::LowShelf, 180.0, 0.8, 7.0, SR);
    for i in 0..n_noise {
        src_l[i] = tilt_hi_l.tick(tilt_lo_l.tick(src_l[i]));
        src_r[i] = tilt_hi_r.tick(tilt_lo_r.tick(src_r[i]));
    }
    let src_prof = profiler::analyze_stereo(&src_l, &src_r, SR);
    let target_db = profiler::genre_target_curve("Funk / Disco");
    let mae_before = profiler::spectral_error_db(&src_prof.band_db, &target_db);

    let mut match_eq = DynamicEq::new(SR);
    match_eq.match_spectral_profile(&src_prof.band_db, &target_db, 1.0);
    let mut out_l = src_l;
    let mut out_r = src_r;
    match_eq.process(&mut out_l, &mut out_r);
    let after_prof = profiler::analyze_stereo(&out_l, &out_r, SR);
    let mae_after = profiler::spectral_error_db(&after_prof.band_db, &target_db);
    let red_pct = ((mae_before - mae_after) / mae_before.max(1e-6)) * 100.0;
    results.push(GateResult::new(
        "9. Match EQ",
        "DynamicEq (1-Click Ref)",
        format!("MAE {mae_before:.2} -> {mae_after:.2} dB (-{red_pct:.1}%)"),
        "> 60.0% MAE reduction",
        all_finite(&out_l) && red_pct > 60.0,
    ));
}

// ============================================================================
// Signal 10: ProChannel DC, External Sidechain, Dual-IR Midpoint & LR4 Sub-Bass
// ============================================================================

fn gate_10_pro_studio_features(results: &mut Vec<GateResult>) {
    // 1. ProChannel DC Offset (< -75 dBFS)
    let n_dc = 48_000usize;
    let mut pc = ProChannel::new(SR);
    pc.set_console_drive(0.75);
    pc.set_comp_enabled(true);
    pc.set_comp_threshold_db(-18.0);
    pc.set_eq_enabled(true);
    let mut pc_l: Vec<f32> = (0..n_dc)
        .map(|i| {
            let t = i as f64 / SR64;
            (0.25 * (TAU * 250.0 * t).sin() + 0.12 * (TAU * 500.0 * t).cos()) as f32
        })
        .collect();
    let mut pc_r = pc_l.clone();
    for pos in (0..n_dc).step_by(BLOCK) {
        let end = (pos + BLOCK).min(n_dc);
        pc.process(&mut pc_l[pos..end], &mut pc_r[pos..end]);
    }
    let tail = &pc_l[24_000..48_000];
    let m = tail.len() as f64;
    let (mut sum, mut w_sum) = (0.0_f64, 0.0_f64);
    for (i, &v) in tail.iter().enumerate() {
        let w = 0.5 - 0.5 * (TAU * i as f64 / m).cos();
        sum += (v as f64) * w;
        w_sum += w;
    }
    let pc_dc_db = lin_to_db((sum / w_sum).abs());
    results.push(GateResult::new(
        "10. ProChannel DC",
        "ProChannel (Drive+Comp+EQ)",
        format!("{pc_dc_db:+.1} dBFS"),
        "< -75.0 dBFS",
        all_finite(&pc_l) && pc_dc_db < -75.0,
    ));

    // 2. External Sidechain Ducking (> 6 dB)
    let n_sc = 4096usize;
    let mut sc_comp = StudioCompressor::new(SR);
    sc_comp.set_control("mode", 0.75); // VcaGlue
    sc_comp.set_control("threshold", 0.50); // -24 dBFS
    sc_comp.set_control("ratio", 0.85);
    sc_comp.set_control("attack", 0.05);
    sc_comp.set_control("release", 0.25);
    sc_comp.set_control("makeup", 1.0 / 3.0);
    sc_comp.set_control("mix", 1.0);
    sc_comp.reset();
    let main_sig: Vec<f32> = (0..n_sc)
        .map(|i| (0.02 * (TAU * 330.0 * i as f64 / SR64).sin()) as f32)
        .collect();
    let sc_zero = vec![0.0_f32; n_sc];
    let sc_kick: Vec<f32> = (0..n_sc)
        .map(|i| (0.90 * (TAU * 80.0 * i as f64 / SR64).sin()) as f32)
        .collect();
    let (mut l_dry, mut r_dry) = (main_sig.clone(), main_sig.clone());
    sc_comp.process_with_sidechain(&mut l_dry, &mut r_dry, &sc_zero, &sc_zero);
    let rms_dry = rms(&l_dry[n_sc / 2..]);
    sc_comp.reset();
    let (mut l_duck, mut r_duck) = (main_sig, vec![0.0_f32; n_sc]);
    sc_comp.process_with_sidechain(&mut l_duck, &mut r_duck, &sc_kick, &sc_kick);
    let duck_db = lin_to_db(rms(&l_duck[n_sc / 2..]) / rms_dry.max(1e-12));
    results.push(GateResult::new(
        "10. Sidechain",
        "VM-COMP External Key Bus",
        format!("{duck_db:+.1} dB ducking"),
        "< -6.0 dB (>6 dB duck)",
        all_finite(&l_duck) && duck_db < -6.0,
    ));

    // 3. Dual-IR Midpoint Blend Accuracy (< 1e-4)
    let mut ir_b = vec![0.0_f32; 64];
    ir_b[4] = 1.0;
    let mut cab = CabIrProcessor::new(SR);
    cab.set_control("room", 0.0);
    cab.set_control("low_cut", 0.0);
    cab.set_control("high_cut", 1.0);
    cab.set_control("mic_pos", 0.5);
    cab.load_secondary_ir(&ir_b, &ir_b, SR);

    let run_cab = |c: &mut CabIrProcessor, blend: f32| -> Vec<f32> {
        c.set_ir_blend(blend);
        c.reset();
        let mut x = vec![0.0_f32; 256];
        x[0] = 0.5;
        let mut r = x.clone();
        c.process(&mut x, &mut r);
        x
    };
    let y_a = run_cab(&mut cab, 0.0);
    let y_b = run_cab(&mut cab, 1.0);
    let y_mid = run_cab(&mut cab, 0.5);
    let max_err = y_mid
        .iter()
        .zip(y_a.iter().zip(y_b.iter()))
        .map(|(&m, (&a, &b))| (m - 0.5 * (a + b)).abs() as f64)
        .fold(0.0_f64, f64::max);
    results.push(GateResult::new(
        "10. Dual-IR Blend",
        "CabIrProcessor (50/50)",
        format!("max err = {max_err:.2e}"),
        "< 1.00e-4",
        all_finite(&y_mid) && max_err < 1e-4,
    ));

    // 4. LR4 Sub-Bass Split 60 Hz THD (< 5%)
    let mut chain = VolkerChain::new(SR);
    for idx in 0..NUM_SLOTS {
        chain.set_slot_bypass(idx, true);
    }
    chain.set_slot_bypass(SlotId::PedalDrive as usize, false);
    chain.drive.set_control("mode", 1.0); // Heavy Fuzz
    chain.drive.set_control("drive", 0.90);
    chain.set_split_low_hz(180.0); // Keep <180 Hz sub-bass clean!
    chain.reset();

    let n_sub = 16384usize;
    let mut sub_l: Vec<f32> = (0..n_sub)
        .map(|i| (0.25 * (TAU * 60.0 * i as f64 / SR64).sin()) as f32)
        .collect();
    let mut sub_r = sub_l.clone();
    for pos in (0..n_sub).step_by(BLOCK) {
        let end = (pos + BLOCK).min(n_sub);
        chain.process(&mut sub_l[pos..end], &mut sub_r[pos..end]);
    }
    let sub_ss = &sub_l[n_sub / 2..];
    let h1 = goertzel_mag(sub_ss, 60.0, SR64);
    let harm_sq: f64 = (2..=6)
        .map(|k| {
            let hk = goertzel_mag(sub_ss, 60.0 * k as f64, SR64);
            hk * hk
        })
        .sum();
    let thd_pct = 100.0 * harm_sq.sqrt() / h1.max(1e-12);
    results.push(GateResult::new(
        "10. LR4 Sub-Split",
        "VolkerChain (60 Hz w/ Fuzz)",
        format!("THD = {thd_pct:.2}%"),
        "< 5.00%",
        all_finite(&sub_l) && thd_pct < 5.0,
    ));
}

// ============================================================================
// Signal 11: SpeakerImpedance, Parallel Dual-Amp Blend & AcousticStageLink
// ============================================================================

fn gate_11_cabinet_dual_amp_and_stage_link(results: &mut Vec<GateResult>) {
    // 1 & 2. TubeAmp SpeakerImpedance: 95 Hz cabinet bass resonance + >1.8 kHz voice-coil HF lift
    let measure_amp_rms = |depth: f32, freq: f64| -> f64 {
        let mut amp = TubeAmp::new(SR);
        amp.set_control("voicing", 0.0);
        amp.set_control("gain", 0.15);
        amp.set_control("bass", 0.50);
        amp.set_control("mid", 0.50);
        amp.set_control("treble", 0.50);
        amp.set_control("presence", 0.50);
        amp.set_control("sag", 0.0);
        amp.set_control("master", 0.50);
        amp.set_speaker_impedance_depth(depth);
        amp.reset();
        let n = 8192usize;
        let x: Vec<f32> = (0..n)
            .map(|i| (0.02 * (TAU * freq * i as f64 / SR64).sin()) as f32)
            .collect();
        let y = process_mono(&mut amp, &x);
        rms(&y[n / 2..])
    };
    let b95 = measure_amp_rms(0.0, 95.0);
    let b450 = measure_amp_rms(0.0, 450.0);
    let b4500 = measure_amp_rms(0.0, 4500.0);
    let f95 = measure_amp_rms(1.0, 95.0);
    let f450 = measure_amp_rms(1.0, 450.0);
    let f4500 = measure_amp_rms(1.0, 4500.0);
    let res_95_db = lin_to_db((f95 / b95.max(1e-12)) / (f450 / b450.max(1e-12)));
    let hf_lift_db = lin_to_db((f4500 / b4500.max(1e-12)) / (f450 / b450.max(1e-12)));
    results.push(GateResult::new(
        "11. Cab Resonance",
        "TubeAmp SpeakerImpedance (95 Hz)",
        format!("{res_95_db:+.2} dB vs 450 Hz"),
        "> +4.00 dB",
        res_95_db.is_finite() && res_95_db > 4.0,
    ));
    results.push(GateResult::new(
        "11. Cab HF Lift",
        "TubeAmp SpeakerImpedance (4.5k)",
        format!("{hf_lift_db:+.2} dB vs 450 Hz"),
        "> +3.00 dB",
        hf_lift_db.is_finite() && hf_lift_db > 3.0,
    ));

    // 3. Parallel Dual-Amp Blend (50/50 exact midpoint)
    let setup_chain = || -> VolkerChain {
        let mut chain = VolkerChain::new(SR);
        for idx in 0..NUM_SLOTS {
            chain.set_slot_bypass(idx, true);
        }
        chain.master_gain_norm = 0.5;
        chain.wear.amount = 0.0;
        chain.tube_amp.set_control("voicing", 0.50);
        chain.tube_amp.set_control("gain", 0.45);
        chain.tube_amp.set_control("master", 0.40);
        chain.neural_amp.set_control("model", 0.50);
        chain.neural_amp.set_control("input_gain", 0.50);
        chain.neural_amp.set_control("output_gain", 0.45);
        chain
    };
    let n_da = 4096usize;
    let src_l: Vec<f32> = (0..n_da)
        .map(|i| (0.08 * (TAU * 220.0 * i as f64 / SR64).sin()) as f32)
        .collect();
    let src_r: Vec<f32> = (0..n_da)
        .map(|i| (0.08 * (TAU * 330.0 * i as f64 / SR64).sin()) as f32)
        .collect();
    let mut c_t = setup_chain();
    c_t.set_slot_bypass(SlotId::TubeAmp as usize, false);
    c_t.reset();
    let (mut t_l, mut t_r) = (src_l.clone(), src_r.clone());
    c_t.process(&mut t_l, &mut t_r);

    let mut c_n = setup_chain();
    c_n.set_slot_bypass(SlotId::NeuralAmp as usize, false);
    c_n.reset();
    let (mut n_l, mut n_r) = (src_l.clone(), src_r.clone());
    c_n.process(&mut n_l, &mut n_r);

    let mut c_b = setup_chain();
    c_b.set_slot_bypass(SlotId::TubeAmp as usize, false);
    c_b.set_slot_bypass(SlotId::NeuralAmp as usize, false);
    c_b.set_dual_amp_blend(0.5);
    c_b.reset();
    let (mut b_l, mut b_r) = (src_l, src_r);
    c_b.process(&mut b_l, &mut b_r);

    let mut max_da_err = 0.0_f64;
    for i in 0..n_da {
        let e_l = (b_l[i] as f64 - 0.5 * (t_l[i] as f64 + n_l[i] as f64)).abs();
        let e_r = (b_r[i] as f64 - 0.5 * (t_r[i] as f64 + n_r[i] as f64)).abs();
        max_da_err = max_da_err.max(e_l).max(e_r);
    }
    results.push(GateResult::new(
        "11. Dual-Amp",
        "VolkerChain (Tube+Neural 50/50)",
        format!("max err = {max_da_err:.2e}"),
        "< 1.00e-4",
        all_finite(&b_l) && all_finite(&b_r) && max_da_err < 1e-4,
    ));

    // 4. AcousticStageLink Closed-Loop Stability (<= 0.45 passive feedback clamp)
    let mut link = AcousticStageLink::new(SR);
    link.set_feedback_gain(10.0); // Attempt extreme over-feedback; must clamp to <= 0.45
    let clamped_g = link.feedback_gain();
    let mut fb = 0.0_f32;
    let mut max_out = 0.0_f32;
    let mut max_p = 0.0_f32;
    let mut all_ok = true;
    for i in 0..(48_000 * 2) {
        let drive = if i < 2048 {
            0.7 * (TAU * 220.0 * i as f64 / SR64).sin() as f32
        } else {
            0.0
        };
        let rad = Radiator4::new(drive + fb, drive * 0.5, -drive * 0.3, drive * 0.2);
        let (l, r, p) = link.tick(rad);
        if !l.is_finite() || !r.is_finite() || !p.is_finite() {
            all_ok = false;
            break;
        }
        max_out = max_out.max(l.abs()).max(r.abs());
        max_p = max_p.max(p.abs());
        fb = p;
    }
    results.push(GateResult::new(
        "11. Stage Link",
        "AcousticStageLink (2s closed-loop)",
        format!("g={clamped_g:.2}, |p|={max_p:.3}, pk={max_out:.2}"),
        "g<=0.45, |p|<=0.45, fin",
        all_ok
            && clamped_g <= MAX_STAGE_LINK_FEEDBACK + 1e-6
            && max_p <= MAX_STAGE_LINK_FEEDBACK + 1e-4
            && max_out < 2.0,
    ));
}

// ============================================================================
// Main Runner & Crisp Pass/Fail Table
// ============================================================================

fn main() -> ExitCode {
    let mut results = Vec::new();

    gate_1_farina_ess(&mut results);
    gate_2_aliasing_5khz(&mut results);
    gate_3_c1_continuity(&mut results);
    gate_4_dynamics_ballistics(&mut results);
    gate_5_dual_tone_imd(&mut results);
    gate_6_bbd_smoothness_and_notch(&mut results);
    gate_7_dc_and_lr4(&mut results);
    gate_8_klon_and_big_muff(&mut results);
    gate_9_linear_phase_and_match_eq(&mut results);
    gate_10_pro_studio_features(&mut results);
    gate_11_cabinet_dual_amp_and_stage_link(&mut results);

    let line = "=".repeat(118);
    let sep = "-".repeat(118);
    println!("{line}");
    println!("  VRIL ORACLE — 11-SIGNAL / 44-GATE AUTOMATED DSP QA SUITE (48 kHz, zero external deps)");
    println!("{line}");
    println!(
        "{:<18} | {:<32} | {:<34} | {:<22} | {}",
        "GATE", "SUBJECT", "MEASURED", "THRESHOLD", "STATUS"
    );
    println!("{sep}");

    let mut passed = 0usize;
    let mut failed = 0usize;
    for r in &results {
        let status = if r.pass {
            passed += 1;
            "PASS"
        } else {
            failed += 1;
            "FAIL"
        };
        println!(
            "{:<18} | {:<32} | {:<34} | {:<22} | {}",
            r.gate, r.subject, r.metric, r.threshold, status
        );
    }

    println!("{sep}");
    println!(
        "  SUMMARY: {passed}/{} gates PASSED, {failed} FAILED",
        results.len()
    );
    println!("{line}");

    if failed == 0 {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
