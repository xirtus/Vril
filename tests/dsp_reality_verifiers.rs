//! Automated Acoustic & Real-Time Safety Reality Verifiers for VRIL DSP Modules.
//!
//! Zero-dependency integration test suite enforcing:
//! 1. Zero NaN/Inf & DC Offset < -60 dBFS across all nonlinear & time/space processors.
//! 2. 64-Sample Parameter-Slam Stress Test (0.0 -> 1.0 -> 0.0) with bounded output (|x| < 10.0).
//! 3. High-Frequency Aliasing & Harmonic Distortion (THD) Verifier (5000 Hz @ 48 kHz, 2048-pt Hann FFT).
//! 4. Compressor Ballistics Stepped-Burst Verifier (-36 dBFS -> -3 dBFS -> -36 dBFS) across all 5 topologies.
//! 5. Flanger Comb-Notch Depth Verifier (> 10.0 dB) in positive (Daft Punk Jet) & negative (Talking Heads BL-20) modes.

use core::f32::consts::TAU;

use vril::acoustic_stage::{AcousticStageLink, MicArrayKind, Radiator4, MAX_STAGE_LINK_FEEDBACK};
use vril::analog::{PedalDrive, TubeAmp};
use vril::chain::{VolkerChain, NUM_SLOTS, PRESET_NAMES};
use vril::dynamics::{CompTopology, StudioCompressor};
use vril::effect::VoltEffect;
use vril::eq::DynamicEq;
use vril::ir::{fft_inplace, Complex};
use vril::modfx::{BbdFlanger, ModRack};
use vril::neural::NeuralAmpProcessor;
use vril::prochannel::{ProChannel, ProChannelCompMode};
use vril::profiler::analyze_stereo;
use vril::space::{StudioReverb, TapeEcho};

const SR: f32 = 48_000.0;
const DC_LIMIT_LIN: f32 = 1e-3; // -60 dBFS = 10^(-60 / 20)

/// Deterministic zero-dependency xorshift64* PRNG for repeatable broadband noise.
struct XorShift64 {
    state: u64,
}

impl XorShift64 {
    fn new(seed: u64) -> Self {
        Self {
            state: if seed == 0 {
                0x9E37_79B9_7F4A_7C15
            } else {
                seed
            },
        }
    }

    #[inline]
    fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.state = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    /// Uniform float in `[-1.0, 1.0]`.
    #[inline]
    fn next_bipolar(&mut self) -> f32 {
        let bits = (self.next_u64() >> 40) as u32;
        let u = (bits as f32) / ((1u32 << 24) as f32);
        u * 2.0 - 1.0
    }
}

/// Generate a zero-DC multi-tone stereo test signal whose frequencies complete
/// an exact integer number of cycles in every 24,000-sample (0.5 s) window @ 48 kHz.
fn make_zero_dc_multitone(num_samples: usize, sr: f32, amp: f32) -> (Vec<f32>, Vec<f32>) {
    let mut left = Vec::with_capacity(num_samples);
    let mut right = Vec::with_capacity(num_samples);
    for i in 0..num_samples {
        let t = i as f32 / sr;
        let l = amp * (0.65 * (TAU * 1_000.0 * t).sin() + 0.35 * (TAU * 2_400.0 * t).sin());
        let r =
            amp * (0.65 * (TAU * 1_000.0 * t + 0.3).sin() + 0.35 * (TAU * 2_400.0 * t + 0.7).sin());
        left.push(l);
        right.push(r);
    }
    (left, right)
}

/// Generate a pure sine wave stereo buffer.
fn make_sine_stereo(num_samples: usize, sr: f32, freq_hz: f32, amp: f32) -> (Vec<f32>, Vec<f32>) {
    let mut left = Vec::with_capacity(num_samples);
    let mut right = Vec::with_capacity(num_samples);
    for i in 0..num_samples {
        let s = amp * (TAU * freq_hz * (i as f32) / sr).sin();
        left.push(s);
        right.push(s);
    }
    (left, right)
}

/// Generate zero-mean broadband white noise stereo buffer.
fn make_white_noise_stereo(num_samples: usize, seed: u64, amp: f32) -> (Vec<f32>, Vec<f32>) {
    let mut rng = XorShift64::new(seed);
    let mut left = Vec::with_capacity(num_samples);
    let mut right = Vec::with_capacity(num_samples);
    for _ in 0..num_samples {
        let n = rng.next_bipolar() * amp;
        left.push(n);
        right.push(n);
    }
    (left, right)
}

/// Convert linear amplitude to dBFS.
fn lin_to_dbfs(x: f32) -> f32 {
    if x > 1e-12 {
        20.0 * x.log10()
    } else {
        -240.0
    }
}

/// Compute RMS of a slice.
fn slice_rms(buf: &[f32]) -> f32 {
    if buf.is_empty() {
        return 0.0;
    }
    let sum_sq: f64 = buf.iter().map(|&x| (x as f64) * (x as f64)).sum();
    (sum_sq / (buf.len() as f64)).sqrt() as f32
}

/// Process a stereo buffer in realistic 128-sample host blocks.
fn process_in_blocks<E: VoltEffect>(effect: &mut E, left: &mut [f32], right: &mut [f32]) {
    const BLOCK: usize = 128;
    let n = left.len().min(right.len());
    let mut pos = 0;
    while pos < n {
        let end = (pos + BLOCK).min(n);
        effect.process(&mut left[pos..end], &mut right[pos..end]);
        pos = end;
    }
}

/// Assert zero NaN/Inf across the entire stereo buffer and DC offset < -60 dBFS
/// on the settled steady-state second half of the buffer.
fn verify_finite_and_dc<E: VoltEffect>(label: &str, effect: &mut E) {
    let total = 96_000usize; // 2.0 s @ 48 kHz
    let settle = 48_000usize; // Discard first 1.0 s for long delays, DC blockers & envelopes to settle
    let (mut left, mut right) = make_zero_dc_multitone(total, SR, 0.45);

    process_in_blocks(effect, &mut left, &mut right);

    for (idx, (&l, &r)) in left.iter().zip(right.iter()).enumerate() {
        assert!(
            l.is_finite() && r.is_finite(),
            "[{label}] non-finite sample at index {idx}: L={l}, R={r}"
        );
    }

    // Hann-windowed DC mean avoids finite-window edge leakage from wow/flutter pitch modulation
    let tail_n = total - settle;
    let mut w_sum = 0.0_f64;
    let mut sum_l = 0.0_f64;
    let mut sum_r = 0.0_f64;
    for i in 0..tail_n {
        let w = 0.5 * (1.0 - (core::f64::consts::TAU * i as f64 / tail_n as f64).cos());
        w_sum += w;
        sum_l += w * left[settle + i] as f64;
        sum_r += w * right[settle + i] as f64;
    }
    let dc_l = (sum_l / w_sum).abs() as f32;
    let dc_r = (sum_r / w_sum).abs() as f32;

    assert!(
        dc_l < DC_LIMIT_LIN && dc_r < DC_LIMIT_LIN,
        "[{label}] DC offset exceeded -60 dBFS ({DC_LIMIT_LIN}): L={dc_l:.6} ({:.2} dBFS), R={dc_r:.6} ({:.2} dBFS)",
        lin_to_dbfs(dc_l),
        lin_to_dbfs(dc_r)
    );
}

// ============================================================================
// 1. Zero NaN/Inf & DC Offset < -60 dBFS Verifiers
// ============================================================================

#[test]
fn verifier_1_dc_pedal_drive_all_4_modes() {
    for mode in 0..4 {
        let mut pedal = PedalDrive::new(SR);
        pedal.set_control("mode", mode as f32 / 3.0);
        pedal.set_control("drive", 0.85);
        pedal.set_control("tone", 0.55);
        pedal.set_control("level", 0.65);
        pedal.set_control("mix", 1.0);
        verify_finite_and_dc(&format!("PedalDrive mode={mode}"), &mut pedal);
    }
}

#[test]
fn verifier_1_dc_tube_amp_all_8_voicings() {
    for voicing in 0..8 {
        let mut amp = TubeAmp::new(SR);
        amp.set_control("voicing", voicing as f32 / 7.0);
        amp.set_control("gain", 0.80);
        amp.set_control("sag", 0.50);
        amp.set_control("master", 0.60);
        verify_finite_and_dc(&format!("TubeAmp voicing={voicing}"), &mut amp);
    }
}

#[test]
fn verifier_1_dc_neural_amp_all_5_builtins() {
    for slot in 0..5 {
        let mut nam = NeuralAmpProcessor::new(SR);
        nam.set_control("model", slot as f32 / 4.0);
        nam.set_control("input_gain", 0.65);
        nam.set_control("output_gain", 0.50);
        nam.set_control("mix", 1.0);
        verify_finite_and_dc(&format!("NeuralAmpProcessor builtin={slot}"), &mut nam);
    }
}

#[test]
fn verifier_1_dc_studio_compressor_all_5_topologies() {
    let topologies = [
        CompTopology::VariMu,
        CompTopology::Fet1176,
        CompTopology::OptoLa2a,
        CompTopology::VcaGlue,
        CompTopology::Limiter,
    ];
    for topo in topologies {
        let mut comp = StudioCompressor::new(SR);
        comp.set_control("mode", topo.to_norm());
        comp.set_control("threshold", 0.35);
        comp.set_control("ratio", 0.65);
        comp.set_control("input_drive", 0.70);
        comp.set_control("mix", 1.0);
        verify_finite_and_dc(&format!("StudioCompressor {topo:?}"), &mut comp);
    }
}

#[test]
fn verifier_1_dc_bbd_flanger() {
    for (tag, fb) in [("pos_fb", 0.85), ("neg_fb", 0.15)] {
        let mut flanger = BbdFlanger::new(SR);
        flanger.set_control("rate", 0.35);
        flanger.set_control("depth", 0.70);
        flanger.set_control("manual", 0.35);
        flanger.set_control("feedback", fb);
        flanger.set_control("mix", 0.50);
        verify_finite_and_dc(&format!("BbdFlanger {tag}"), &mut flanger);
    }
}

#[test]
fn verifier_1_dc_mod_rack_all_4_modes() {
    for mode in 0..4 {
        let mut rack = ModRack::new(SR);
        rack.set_control("mode", mode as f32 / 3.0);
        rack.set_control("rate", 0.40);
        rack.set_control("depth", 0.75);
        rack.set_control("feedback", 0.60);
        rack.set_control("mix", 0.65);
        verify_finite_and_dc(&format!("ModRack mode={mode}"), &mut rack);
    }
}

#[test]
fn verifier_1_dc_tape_echo() {
    let mut tape = TapeEcho::new(SR);
    tape.set_control("heads", 1.0);
    tape.set_control("time", 0.35);
    tape.set_control("feedback", 0.65);
    tape.set_control("wow_flutter", 0.45);
    tape.set_control("tape_sat", 0.85);
    tape.set_control("mix", 0.50);
    verify_finite_and_dc("TapeEcho", &mut tape);
}

#[test]
fn verifier_1_dc_studio_reverb_all_4_modes() {
    for mode in 0..4 {
        let mut rev = StudioReverb::new(SR);
        rev.set_control("mode", mode as f32 / 3.0);
        rev.set_control("decay", 0.65);
        rev.set_control("size", 0.60);
        rev.set_control("mix", 0.50);
        verify_finite_and_dc(&format!("StudioReverb mode={mode}"), &mut rev);
    }
}

// ============================================================================
// 2. 64-Sample Parameter-Slam Stress Tests
// ============================================================================

fn run_64_sample_param_slam<E: VoltEffect>(label: &str, effect: &mut E, params: &[&str]) {
    const BLOCK: usize = 64;
    const NUM_BLOCKS: usize = 160; // 10,240 samples (~213 ms)
    const SILENCE_BLOCKS: usize = 64; // Tail stability check

    let (mut src_l, mut src_r) =
        make_white_noise_stereo(BLOCK * NUM_BLOCKS, 0xCAFE_BABE_1234_5678, 0.35);
    // Add strong tonal energy on top of noise to excite resonant filters and feedback loops
    for i in 0..src_l.len() {
        let t = i as f32 / SR;
        let tone = 0.25 * (TAU * 440.0 * t).sin();
        src_l[i] = (src_l[i] + tone).clamp(-0.9, 0.9);
        src_r[i] = (src_r[i] + tone).clamp(-0.9, 0.9);
    }

    for blk in 0..NUM_BLOCKS {
        // Alternate 0.0 -> 1.0 -> 0.0 every 64 samples
        let val = if blk % 2 == 0 { 0.0_f32 } else { 1.0_f32 };
        for &p in params {
            let applied = effect.set_control(p, val);
            assert!(applied, "[{label}] unknown control '{p}'");
        }

        let start = blk * BLOCK;
        let end = start + BLOCK;
        effect.process(&mut src_l[start..end], &mut src_r[start..end]);

        for i in start..end {
            let l = src_l[i];
            let r = src_r[i];
            assert!(
                l.is_finite() && r.is_finite(),
                "[{label}] non-finite output during param slam at block {blk}, sample {i}: L={l}, R={r}"
            );
            let a = l.abs().max(r.abs());
            assert!(
                a < 10.0,
                "[{label}] runaway blowup during param slam at block {blk}, sample {i}: |x|={a} >= 10.0"
            );
        }
    }

    // Feed silence after slamming to confirm no self-oscillating blowup
    let mut tail_l = vec![0.0_f32; BLOCK * SILENCE_BLOCKS];
    let mut tail_r = vec![0.0_f32; BLOCK * SILENCE_BLOCKS];
    for blk in 0..SILENCE_BLOCKS {
        let start = blk * BLOCK;
        let end = start + BLOCK;
        effect.process(&mut tail_l[start..end], &mut tail_r[start..end]);
        for i in start..end {
            let l = tail_l[i];
            let r = tail_r[i];
            assert!(
                l.is_finite() && r.is_finite() && l.abs() < 10.0 && r.abs() < 10.0,
                "[{label}] instability in silence tail at block {blk}: L={l}, R={r}"
            );
        }
    }
}

#[test]
fn verifier_2_slam_bbd_flanger() {
    let mut flanger = BbdFlanger::new(SR);
    run_64_sample_param_slam(
        "BbdFlanger",
        &mut flanger,
        &["manual", "feedback", "depth", "rate"],
    );
}

#[test]
fn verifier_2_slam_mod_rack() {
    let mut rack = ModRack::new(SR);
    run_64_sample_param_slam("ModRack", &mut rack, &["rate", "depth", "feedback"]);
}

#[test]
fn verifier_2_slam_dynamic_eq() {
    let mut eq = DynamicEq::new(SR);
    run_64_sample_param_slam("DynamicEq", &mut eq, &["b2_freq", "b2_gain", "b2_thresh"]);
}

#[test]
fn verifier_2_slam_pedal_drive() {
    let mut pedal = PedalDrive::new(SR);
    run_64_sample_param_slam("PedalDrive", &mut pedal, &["drive", "tone", "level"]);
}

#[test]
fn verifier_2_slam_tube_amp() {
    let mut amp = TubeAmp::new(SR);
    run_64_sample_param_slam("TubeAmp", &mut amp, &["gain", "master", "sag"]);
}

#[test]
fn verifier_2_slam_studio_compressor() {
    let mut comp = StudioCompressor::new(SR);
    run_64_sample_param_slam(
        "StudioCompressor",
        &mut comp,
        &["threshold", "ratio", "attack", "release", "input_drive"],
    );
}

#[test]
fn verifier_2_slam_tape_echo() {
    let mut tape = TapeEcho::new(SR);
    run_64_sample_param_slam(
        "TapeEcho",
        &mut tape,
        &["time", "feedback", "wow_flutter", "tape_sat"],
    );
}

#[test]
fn verifier_2_slam_studio_reverb() {
    let mut rev = StudioReverb::new(SR);
    run_64_sample_param_slam(
        "StudioReverb",
        &mut rev,
        &["decay", "size", "predelay", "damping"],
    );
}

#[test]
fn verifier_2_slam_neural_amp() {
    let mut nam = NeuralAmpProcessor::new(SR);
    run_64_sample_param_slam(
        "NeuralAmpProcessor",
        &mut nam,
        &["input_gain", "output_gain", "bass", "mid", "treble"],
    );
}

// ============================================================================
// 3. High-Frequency Aliasing & Harmonic Distortion (THD) Verifier
// ============================================================================

/// Measure harmonic vs. non-harmonic (aliased) energy using a 2048-pt Hann-windowed FFT.
/// Returns `(harmonic_energy, alias_energy, overtone_energy)` in linear power units.
fn measure_5khz_harmonic_vs_alias_power(samples: &[f32], sr: f32) -> (f64, f64, f64) {
    const N: usize = 2048;
    assert!(samples.len() >= N, "need at least {N} samples for FFT");

    let mut fft_buf = vec![Complex::default(); N];
    for i in 0..N {
        let hann = 0.5 * (1.0 - (TAU * (i as f32) / ((N - 1) as f32)).cos());
        fft_buf[i] = Complex::new(samples[i] * hann, 0.0);
    }
    fft_inplace(&mut fft_buf, false);

    let half = N / 2;
    let bin_hz = sr / (N as f32);
    // Fundamental + valid integer harmonics below Nyquist (24 kHz): 5k, 10k, 15k, 20k Hz
    let valid_freqs = [5_000.0_f32, 10_000.0, 15_000.0, 20_000.0];
    let guard_bins: isize = 4; // Covers Hann main-lobe leakage for non-bin-centered 5 kHz

    let mut is_valid_bin = vec![false; half + 1];
    let mut is_overtone_bin = vec![false; half + 1];
    for (h_idx, &f) in valid_freqs.iter().enumerate() {
        let center = (f / bin_hz).round() as isize;
        for d in -guard_bins..=guard_bins {
            let b = center + d;
            if b >= 0 && (b as usize) <= half {
                is_valid_bin[b as usize] = true;
                if h_idx >= 1 {
                    is_overtone_bin[b as usize] = true;
                }
            }
        }
    }

    let mut harmonic_pow = 0.0_f64;
    let mut alias_pow = 0.0_f64;
    let mut overtone_pow = 0.0_f64;

    // Start at bin 3 (~70 Hz) to exclude DC / sub-sonic Hann leakage
    for k in 3..=half {
        let re = fft_buf[k].re as f64;
        let im = fft_buf[k].im as f64;
        let p = re * re + im * im;
        if is_valid_bin[k] {
            harmonic_pow += p;
            if is_overtone_bin[k] {
                overtone_pow += p;
            }
        } else {
            alias_pow += p;
        }
    }

    (harmonic_pow, alias_pow, overtone_pow)
}

#[test]
fn verifier_3_hf_aliasing_and_thd_5khz() {
    let total = 8192usize;
    let window_start = 4096usize; // Steady state after warm-up

    // PedalDrive across all 4 diode topologies
    for mode in 0..4 {
        let mut pedal = PedalDrive::new(SR);
        pedal.set_control("mode", mode as f32 / 3.0);
        pedal.set_control("drive", 0.70);
        pedal.set_control("tone", 0.65);
        pedal.set_control("level", 0.65);
        pedal.set_control("mix", 1.0);

        let (mut l, mut r) = make_sine_stereo(total, SR, 5_000.0, 0.45);
        process_in_blocks(&mut pedal, &mut l, &mut r);

        let (harm_p, alias_p, overtone_p) =
            measure_5khz_harmonic_vs_alias_power(&l[window_start..window_start + 2048], SR);

        let ratio_db = 10.0 * ((harm_p + 1e-20) / (alias_p + 1e-20)).log10();
        assert!(
            harm_p > alias_p && ratio_db > 10.0,
            "[PedalDrive mode={mode}] aliased energy too high: harmonic/alias ratio = {ratio_db:.2} dB (harm={harm_p:.4e}, alias={alias_p:.4e})"
        );
        assert!(
            overtone_p > 1e-6,
            "[PedalDrive mode={mode}] expected measurable nonlinear harmonics (10k/15k/20k Hz), got {overtone_p:.4e}"
        );
    }

    // TubeAmp across representative clean, crunch, and high-gain voicings
    for voicing in [0usize, 2, 4, 6, 7] {
        let mut amp = TubeAmp::new(SR);
        amp.set_control("voicing", voicing as f32 / 7.0);
        amp.set_control("gain", 0.65);
        amp.set_control("treble", 0.60);
        amp.set_control("presence", 0.60);
        amp.set_control("master", 0.60);

        let (mut l, mut r) = make_sine_stereo(total, SR, 5_000.0, 0.35);
        process_in_blocks(&mut amp, &mut l, &mut r);

        let (harm_p, alias_p, _overtone_p) =
            measure_5khz_harmonic_vs_alias_power(&l[window_start..window_start + 2048], SR);

        let ratio_db = 10.0 * ((harm_p + 1e-20) / (alias_p + 1e-20)).log10();
        assert!(
            harm_p > alias_p && ratio_db > 10.0,
            "[TubeAmp voicing={voicing}] aliased energy too high: harmonic/alias ratio = {ratio_db:.2} dB (harm={harm_p:.4e}, alias={alias_p:.4e})"
        );
    }
}

// ============================================================================
// 4. Compressor Ballistics Stepped-Burst Verifier
// ============================================================================

#[test]
fn verifier_4_compressor_ballistics_stepped_burst() {
    let lead_len = 19_200usize; // 0.40 s @ -36 dBFS
    let burst_len = 24_000usize; // 0.50 s @ -3 dBFS
    let tail_len = 48_000usize; // 1.00 s @ -36 dBFS (ample recovery for OptoLa2a)
    let total = lead_len + burst_len + tail_len;

    let amp_quiet = 10.0_f32.powf(-36.0 / 20.0); // ~0.01585
    let amp_loud = 10.0_f32.powf(-3.0 / 20.0); // ~0.70795

    let mut base_l = Vec::with_capacity(total);
    for i in 0..total {
        let amp = if i < lead_len {
            amp_quiet
        } else if i < lead_len + burst_len {
            amp_loud
        } else {
            amp_quiet
        };
        let s = amp * (TAU * 1_000.0 * (i as f32) / SR).sin();
        base_l.push(s);
    }
    let base_r = base_l.clone();

    let topologies = [
        CompTopology::VariMu,
        CompTopology::Fet1176,
        CompTopology::OptoLa2a,
        CompTopology::VcaGlue,
        CompTopology::Limiter,
    ];

    for topo in topologies {
        let mut comp = StudioCompressor::new(SR);
        comp.set_control("mode", topo.to_norm());
        comp.set_control("threshold", 0.50); // -24 dBFS (well between -36 and -3 dBFS)
        comp.set_control("ratio", 0.65);
        comp.set_control("attack", 0.20);
        comp.set_control("release", 0.30);
        comp.set_control("input_drive", 0.40); // 0 dB drive
        comp.set_control("makeup", 1.0 / 3.0); // 0 dB makeup
        comp.set_control("mix", 1.0);

        let mut l = base_l.clone();
        let mut r = base_r.clone();

        // Process in 128-sample blocks and track peak gain reduction during burst vs. tail end
        const BLOCK: usize = 128;
        let mut pos = 0;
        let mut min_gr_during_burst = 0.0_f32; // Most negative dB during loud burst
        let mut tail_end_gr = 0.0_f32;

        while pos < total {
            let end = (pos + BLOCK).min(total);
            comp.process(&mut l[pos..end], &mut r[pos..end]);
            let (gr_l, gr_r) = comp.last_gr_db();
            assert!(
                gr_l.is_finite() && gr_r.is_finite(),
                "[{topo:?}] non-finite GR telemetry: L={gr_l}, R={gr_r}"
            );
            let gr = gr_l.min(gr_r);
            if pos >= lead_len + 4_800 && end <= lead_len + burst_len {
                if gr < min_gr_during_burst {
                    min_gr_during_burst = gr;
                }
            }
            if end == total {
                tail_end_gr = gr_l.min(gr_r);
            }
            pos = end;
        }

        // Verify zero NaN/Inf across full burst buffer
        assert!(
            l.iter().all(|x| x.is_finite()) && r.iter().all(|x| x.is_finite()),
            "[{topo:?}] non-finite sample in stepped burst output"
        );

        // Measure steady-state RMS in lead-in, burst, and end of quiet tail
        let lead_rms_db = lin_to_dbfs(slice_rms(&l[lead_len - 4_800..lead_len]));
        let burst_in_rms_db =
            lin_to_dbfs(slice_rms(&base_l[lead_len + 4_800..lead_len + burst_len]));
        let burst_out_rms_db = lin_to_dbfs(slice_rms(&l[lead_len + 4_800..lead_len + burst_len]));
        let tail_rms_db = lin_to_dbfs(slice_rms(&l[total - 4_800..total]));

        let measured_burst_gr_db = burst_in_rms_db - burst_out_rms_db;

        // 1. Measurable gain reduction during the -3 dBFS loud burst
        assert!(
            min_gr_during_burst < -2.0 && measured_burst_gr_db > 1.5,
            "[{topo:?}] expected measurable GR during -3 dBFS burst: telemetry={min_gr_during_burst:.2} dB, rms_gr={measured_burst_gr_db:.2} dB"
        );

        // 2. Clean recovery during the -36 dBFS quiet tail
        assert!(
            tail_end_gr > -1.0,
            "[{topo:?}] compressor failed to recover GR during quiet tail: tail_end_gr={tail_end_gr:.2} dB"
        );
        let recovery_err_db = (tail_rms_db - lead_rms_db).abs();
        assert!(
            recovery_err_db < 1.5,
            "[{topo:?}] quiet tail RMS ({tail_rms_db:.2} dBFS) did not recover to lead-in RMS ({lead_rms_db:.2} dBFS), diff={recovery_err_db:.2} dB"
        );
    }
}

// ============================================================================
// 5. Flanger Comb-Notch Depth Verifier
// ============================================================================

#[test]
fn verifier_5_flanger_comb_notch_depth() {
    let settle = 4_096usize; // Discard initial delay-line fill transient
    let analyze_len = 12_288usize; // ~256 ms (11 overlapping 2048-pt frames) before LFO drifts notches
    let total = settle + analyze_len;

    // Test both Positive-Feedback (Daft Punk Jet) and Negative-Feedback (Talking Heads BL-20)
    let modes = [
        ("Daft Punk Jet (positive feedback)", 0.90_f32),
        ("Talking Heads BL-20 (negative feedback)", 0.06_f32),
    ];

    for (label, fb_norm) in modes {
        let mut flanger = BbdFlanger::new(SR);
        // Quasi-static comb position right inside the 500 Hz - 8 kHz analysis band
        flanger.set_control("manual", 0.25);
        flanger.set_control("depth", 0.0);
        flanger.set_control("rate", 0.0);
        flanger.set_control("feedback", fb_norm);
        flanger.set_control("stereo_width", 0.0);
        flanger.set_control("tzf", 0.0);
        flanger.set_control("mix", 0.50);

        // Realistic -20 dBFS broadband white noise so resonant comb peaks are not hard-clipped
        let (mut l, mut r) = make_white_noise_stereo(total, 0x1337_BEEF_9001_u64, 0.10);
        process_in_blocks(&mut flanger, &mut l, &mut r);

        assert!(
            l.iter().all(|x| x.is_finite()) && r.iter().all(|x| x.is_finite()),
            "[{label}] non-finite output in flanger comb test"
        );

        let profile = analyze_stereo(&l[settle..], &r[settle..], SR);
        assert!(
            profile.comb_depth_db > 10.0,
            "[{label}] expected comb_depth_db > 10.0 dB, got {:.2} dB (rms={:.2} dBFS, peak={:.2} dBFS)",
            profile.comb_depth_db,
            profile.rms_db,
            profile.peak_db
        );
    }
}

// ============================================================================
// 6. Deterministic Param-Slam + Extreme-Input (+24 dBFS) Audio Fuzz Verifier
// ============================================================================

#[test]
fn fuzz_param_slam_and_extreme_inputs_stay_finite_and_bounded() {
    let mut rng = XorShift64::new(0xF00D_CAFE_2027_55AA);
    let next_unit = |r: &mut XorShift64| -> f32 { ((r.next_u64() >> 40) as f32) / ((1u32 << 24) as f32) };

    const BLOCK: usize = 64;
    const PLUS_24_DBFS: f32 = 15.848_932; // 10^(24 / 20)

    // 1. VolkerChain: +24 dBFS impulses, rapid preset switches, and random slot/param slams
    let mut chain = VolkerChain::new(SR);
    let mut buf_l = [0.0_f32; BLOCK];
    let mut buf_r = [0.0_f32; BLOCK];
    let mut max_chain_pk = 0.0_f32;

    for iter in 0..80usize {
        if iter % 4 == 0 {
            let preset_idx = (rng.next_u64() as usize) % PRESET_NAMES.len();
            chain.load_preset(preset_idx);
        }
        // Slam random slot params, bypasses, dual-amp blend, parallel dry, sub-split & LP-EQ
        for _ in 0..6 {
            let slot = (rng.next_u64() as usize) % NUM_SLOTS;
            let param = (rng.next_u64() as usize) % 8;
            let val = next_unit(&mut rng);
            let _ = chain.set_slot_param(slot, param, val);
            if (rng.next_u64() & 7) == 0 {
                chain.set_slot_bypass(slot, (rng.next_u64() & 1) == 0);
            }
        }
        chain.set_dual_amp_blend(if iter % 3 == 0 { next_unit(&mut rng) } else { 0.0 });
        chain.set_parallel_dry_mix(if iter % 5 == 0 { next_unit(&mut rng) * 0.5 } else { 0.0 });
        chain.set_split_low_hz(if iter % 7 == 0 { 160.0 } else { 0.0 });
        chain.set_eq_linear_phase(iter % 9 == 0);
        chain.tube_amp.set_speaker_impedance_depth(next_unit(&mut rng));

        for i in 0..BLOCK {
            let noise_l = (next_unit(&mut rng) * 2.0 - 1.0) * 0.8;
            let noise_r = (next_unit(&mut rng) * 2.0 - 1.0) * 0.8;
            let imp = if i == 0 {
                if iter % 2 == 0 { PLUS_24_DBFS } else { -PLUS_24_DBFS }
            } else {
                0.0
            };
            buf_l[i] = noise_l + imp;
            buf_r[i] = noise_r - imp;
        }
        chain.process(&mut buf_l, &mut buf_r);

        for i in 0..BLOCK {
            assert!(
                buf_l[i].is_finite() && buf_r[i].is_finite(),
                "[VolkerChain fuzz iter={iter} sample={i}] non-finite output: L={}, R={}",
                buf_l[i],
                buf_r[i]
            );
            max_chain_pk = max_chain_pk.max(buf_l[i].abs()).max(buf_r[i].abs());
            assert!(
                buf_l[i].abs() <= 4.0 && buf_r[i].abs() <= 4.0,
                "[VolkerChain fuzz iter={iter} sample={i}] runaway peak: L={}, R={}",
                buf_l[i],
                buf_r[i]
            );
        }
    }
    assert!(max_chain_pk > 0.01, "VolkerChain fuzz produced silence");

    // 2. ProChannel: +24 dBFS impulses + aggressive console/comp/EQ param slams
    let mut pc = ProChannel::new(SR);
    let comp_modes = [
        ProChannelCompMode::VcaGlue,
        ProChannelCompMode::OptoLa2a,
        ProChannelCompMode::Fet1176,
    ];
    for iter in 0..80usize {
        pc.set_hpf_enabled((rng.next_u64() & 1) == 0);
        pc.set_console_drive(next_unit(&mut rng));
        pc.set_hpf_hz(20.0 + next_unit(&mut rng) * 280.0);
        pc.set_comp_enabled((rng.next_u64() & 1) == 0);
        pc.set_comp_mode(comp_modes[(rng.next_u64() as usize) % comp_modes.len()]);
        pc.set_comp_threshold_db(-40.0 + next_unit(&mut rng) * 38.0);
        pc.set_comp_ratio(1.5 + next_unit(&mut rng) * 14.0);
        pc.set_comp_mix(next_unit(&mut rng));
        pc.set_eq_enabled((rng.next_u64() & 1) == 0);
        let band = (rng.next_u64() as usize) % 8;
        let _ = pc.set_eq_band_param(band, "gain", next_unit(&mut rng));

        for i in 0..BLOCK {
            let imp = if i == 0 { PLUS_24_DBFS } else { 0.0 };
            buf_l[i] = (next_unit(&mut rng) * 2.0 - 1.0) * 0.5 + imp;
            buf_r[i] = (next_unit(&mut rng) * 2.0 - 1.0) * 0.5 - imp;
        }
        pc.process(&mut buf_l, &mut buf_r);

        for i in 0..BLOCK {
            assert!(
                buf_l[i].is_finite() && buf_r[i].is_finite(),
                "[ProChannel fuzz iter={iter} sample={i}] non-finite output: L={}, R={}",
                buf_l[i],
                buf_r[i]
            );
            assert!(
                buf_l[i].abs() <= 64.0 && buf_r[i].abs() <= 64.0,
                "[ProChannel fuzz iter={iter} sample={i}] runaway peak: L={}, R={}",
                buf_l[i],
                buf_r[i]
            );
        }
    }

    // 3. AcousticStageLink: +24 dBFS multipole impulses + closed-loop feedback & mic slams
    let mut link = AcousticStageLink::new(SR);
    let mics = [
        MicArrayKind::Ortf,
        MicArrayKind::XyCoincident,
        MicArrayKind::Blumlein,
        MicArrayKind::SpacedAb,
        MicArrayKind::DeccaTree,
        MicArrayKind::Binaural,
    ];
    let mut fb = 0.0_f32;
    for iter in 0..80usize {
        link.set_feedback_gain(next_unit(&mut rng) * 5.0); // Clamped <= MAX_STAGE_LINK_FEEDBACK (0.45)
        assert!(link.feedback_gain() <= MAX_STAGE_LINK_FEEDBACK + 1e-6);
        if iter % 10 == 0 {
            let mic = mics[(rng.next_u64() as usize) % mics.len()];
            let mx = 2.5 + next_unit(&mut rng) * 2.0;
            let mz = 1.4 + next_unit(&mut rng) * 0.6;
            link.set_mic_array(mic, mx, 0.0, mz);
        }
        for i in 0..BLOCK {
            let imp = if i == 0 { PLUS_24_DBFS } else { 0.0 };
            let w = (next_unit(&mut rng) * 2.0 - 1.0) * 0.5 + imp + fb;
            let x = (next_unit(&mut rng) * 2.0 - 1.0) * 0.4 + imp * 0.5;
            let y = (next_unit(&mut rng) * 2.0 - 1.0) * 0.4;
            let z = (next_unit(&mut rng) * 2.0 - 1.0) * 0.3;
            let (l, r, p) = link.tick(Radiator4::new(w, x, y, z));
            assert!(
                l.is_finite() && r.is_finite() && p.is_finite(),
                "[AcousticStageLink fuzz iter={iter} sample={i}] non-finite: L={l}, R={r}, p={p}"
            );
            assert!(
                p.abs() <= MAX_STAGE_LINK_FEEDBACK + 1e-4 && l.abs() <= 2.5 && r.abs() <= 2.5,
                "[AcousticStageLink fuzz iter={iter} sample={i}] runaway: L={l}, R={r}, p={p}"
            );
            fb = p;
        }
    }
}
