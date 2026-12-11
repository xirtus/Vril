//! Circuit-modeled analog dynamics, diode-clipper pedals, and 12AX7 tube amplifier.
//! Zero external dependencies; zero heap allocations inside `process()`.

use crate::dsp::{
    db_to_lin, fast_tanh, flush_denormal, lin_to_db, Biquad, BiquadKind, DcBlocker, Oversampler2x,
    Oversampler4x,
    Smoother,
};
use crate::effect::{ControlGroup, ControlSpec, VoltEffect};

// ============================================================================
// 1. NoiseGate — Fast Hysteresis Studio Gate
// ============================================================================

const GATE_CONTROLS: [ControlSpec; 6] = [
    ControlSpec::new("threshold", "Threshold", ControlGroup::Dynamics, 0.35, false, "dB"),
    ControlSpec::new("attack", "Attack", ControlGroup::Dynamics, 0.08, false, "ms"),
    ControlSpec::new("release", "Release", ControlGroup::Dynamics, 0.25, false, "ms"),
    ControlSpec::new("hold", "Hold", ControlGroup::Dynamics, 0.15, false, "ms"),
    ControlSpec::new("range", "Range", ControlGroup::Dynamics, 0.0, false, "dB"),
    ControlSpec::new("bypass", "Bypass", ControlGroup::Global, 0.0, false, ""),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GateState {
    Closed,
    Open,
    Hold,
}

pub struct NoiseGate {
    sr: f32,
    threshold_norm: f32,
    attack_norm: f32,
    release_norm: f32,
    hold_norm: f32,
    range_norm: f32,
    bypass: bool,

    // Derived DSP parameters
    open_thresh_db: f32,
    close_thresh_db: f32,
    attack_coeff: f32,
    release_coeff: f32,
    hold_samples: u32,
    range_lin: f32,
    det_attack: f32,
    det_release: f32,

    // Runtime state
    env: f32,
    gain: f32,
    hold_counter: u32,
    state: GateState,
}

impl Default for NoiseGate {
    fn default() -> Self {
        Self::new(48000.0)
    }
}

impl NoiseGate {
    pub fn new(sr: f32) -> Self {
        let mut g = Self {
            sr: sr.max(8000.0),
            threshold_norm: 0.35,
            attack_norm: 0.08,
            release_norm: 0.25,
            hold_norm: 0.15,
            range_norm: 0.0,
            bypass: false,
            open_thresh_db: -52.0,
            close_thresh_db: -56.0,
            attack_coeff: 0.01,
            release_coeff: 0.001,
            hold_samples: 0,
            range_lin: 0.0001,
            det_attack: 0.1,
            det_release: 0.005,
            env: 0.0,
            gain: 0.0001,
            hold_counter: 0,
            state: GateState::Closed,
        };
        g.update_coeffs();
        g.gain = g.range_lin;
        g
    }

    fn update_coeffs(&mut self) {
        let sr = self.sr.max(8000.0);
        // threshold: -80 .. 0 dB
        self.open_thresh_db = -80.0 + self.threshold_norm * 80.0;
        // 4 dB hysteresis band prevents gate chatter around threshold
        self.close_thresh_db = (self.open_thresh_db - 4.0).max(-84.0);

        // attack: 0.1 .. 50 ms (exponential curve)
        let atk_ms = 0.1 * (500.0_f32).powf(self.attack_norm);
        self.attack_coeff = 1.0 - (-1.0 / (atk_ms * 0.001 * sr).max(1.0)).exp();

        // release: 5 .. 500 ms (exponential curve)
        let rel_ms = 5.0 * (100.0_f32).powf(self.release_norm);
        self.release_coeff = 1.0 - (-1.0 / (rel_ms * 0.001 * sr).max(1.0)).exp();

        // hold: 0 .. 300 ms
        let hold_ms = self.hold_norm * self.hold_norm * 300.0;
        self.hold_samples = (hold_ms * 0.001 * sr) as u32;

        // range: -80 .. 0 dB floor
        let range_db = -80.0 + self.range_norm * 80.0;
        self.range_lin = if range_db <= -79.5 {
            0.0
        } else {
            db_to_lin(range_db)
        };

        // Fast sidechain detector (~0.4 ms attack, ~18 ms release)
        self.det_attack = 1.0 - (-1.0 / (0.0004 * sr).max(1.0)).exp();
        self.det_release = 1.0 - (-1.0 / (0.018 * sr).max(1.0)).exp();
    }
}

impl VoltEffect for NoiseGate {
    fn id(&self) -> &'static str {
        "noise_gate"
    }

    fn name(&self) -> &'static str {
        "Studio Noise Gate"
    }

    fn family(&self) -> &'static str {
        "Dynamics"
    }

    fn controls(&self) -> &'static [ControlSpec] {
        &GATE_CONTROLS
    }

    fn set_control(&mut self, id: &str, norm: f32) -> bool {
        let v = norm.clamp(0.0, 1.0);
        match id {
            "threshold" => self.threshold_norm = v,
            "attack" => self.attack_norm = v,
            "release" => self.release_norm = v,
            "hold" => self.hold_norm = v,
            "range" => self.range_norm = v,
            "bypass" => {
                self.bypass = v >= 0.5;
                return true;
            }
            _ => return false,
        }
        self.update_coeffs();
        true
    }

    fn get_control(&self, id: &str) -> Option<f32> {
        match id {
            "threshold" => Some(self.threshold_norm),
            "attack" => Some(self.attack_norm),
            "release" => Some(self.release_norm),
            "hold" => Some(self.hold_norm),
            "range" => Some(self.range_norm),
            "bypass" => Some(if self.bypass { 1.0 } else { 0.0 }),
            _ => None,
        }
    }

    fn set_sample_rate(&mut self, sr: f32) {
        self.sr = sr.max(8000.0);
        self.update_coeffs();
    }

    fn reset(&mut self) {
        self.env = 0.0;
        self.gain = self.range_lin;
        self.hold_counter = 0;
        self.state = GateState::Closed;
    }

    fn bypassed(&self) -> bool {
        self.bypass
    }

    fn set_bypassed(&mut self, bypassed: bool) {
        self.bypass = bypassed;
    }

    fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        if self.bypass {
            return;
        }
        let n = left.len().min(right.len());
        for i in 0..n {
            let peak = left[i].abs().max(right[i].abs());
            let det_c = if peak > self.env {
                self.det_attack
            } else {
                self.det_release
            };
            self.env = flush_denormal(self.env + (peak - self.env) * det_c);
            let env_db = lin_to_db(self.env);

            match self.state {
                GateState::Closed => {
                    if env_db >= self.open_thresh_db {
                        self.state = GateState::Open;
                        self.hold_counter = self.hold_samples;
                    }
                }
                GateState::Open => {
                    if env_db < self.close_thresh_db {
                        if self.hold_samples > 0 {
                            self.state = GateState::Hold;
                            self.hold_counter = self.hold_samples;
                        } else {
                            self.state = GateState::Closed;
                        }
                    } else {
                        self.hold_counter = self.hold_samples;
                    }
                }
                GateState::Hold => {
                    if env_db >= self.open_thresh_db {
                        self.state = GateState::Open;
                        self.hold_counter = self.hold_samples;
                    } else if self.hold_counter > 0 {
                        self.hold_counter -= 1;
                    } else {
                        self.state = GateState::Closed;
                    }
                }
            }

            let target = match self.state {
                GateState::Open | GateState::Hold => 1.0,
                GateState::Closed => self.range_lin,
            };
            let coeff = if target > self.gain {
                self.attack_coeff
            } else {
                self.release_coeff
            };
            self.gain = flush_denormal(self.gain + (target - self.gain) * coeff);

            left[i] *= self.gain;
            right[i] *= self.gain;
        }
    }
}

// ============================================================================
// 2. PedalDrive — 2x-Oversampled WDF Newton-Raphson Diode-Clipper Pedal
// ============================================================================

const PEDAL_CONTROLS: [ControlSpec; 6] = [
    ControlSpec::new("mode", "Topology", ControlGroup::Pedal, 0.0, false, ""),
    ControlSpec::new("drive", "Drive", ControlGroup::Pedal, 0.45, false, ""),
    ControlSpec::new("tone", "Tone", ControlGroup::Pedal, 0.55, false, ""),
    ControlSpec::new("level", "Level", ControlGroup::Pedal, 0.60, false, ""),
    ControlSpec::new("mix", "Mix", ControlGroup::Pedal, 1.0, false, ""),
    ControlSpec::new("bypass", "Bypass", ControlGroup::Global, 0.0, false, ""),
];

#[derive(Debug, Clone, Copy)]
struct DiodeParams {
    r_is_pos: f32,
    r_is_neg: f32,
    inv_nvt_pos: f32,
    inv_nvt_neg: f32,
    max_v: f32,
    clean_blend: f32,
    out_makeup: f32,
    /// Series source resistance Rs (Ohms) for the WDF RC-Diode scattering junction.
    r_s: f32,
    /// Parallel smoothing capacitor Cp (Farads) across the antiparallel diode pair.
    c_p: f32,
}

impl DiodeParams {
    fn for_mode(mode: usize) -> Self {
        match mode {
            // 0: Symmetric Silicon OD (1N4148 antiparallel pair, Klon/OD-1 style RC junction)
            0 => Self {
                r_is_pos: 2.5e-5,
                r_is_neg: 2.5e-5,
                inv_nvt_pos: 1.0 / 0.045,
                inv_nvt_neg: 1.0 / 0.045,
                max_v: 0.72,
                clean_blend: 0.12,
                out_makeup: 1.45,
                r_s: 10_000.0,
                c_p: 2.2e-9,
            },
            // 1: Asymmetric Tube Screamer (2x 1N4148 vs 1x 1N4148 + feedback cap)
            1 => Self {
                r_is_pos: 2.5e-5,
                r_is_neg: 1.2e-5,
                inv_nvt_pos: 1.0 / 0.046,
                inv_nvt_neg: 1.0 / 0.088,
                max_v: 0.85,
                clean_blend: 0.24,
                out_makeup: 1.35,
                r_s: 10_000.0,
                c_p: 3.3e-9,
            },
            // 2: Hard-Clip Distortion (RAT / DS-1 high-gain shunt silicon clipper + smoothing cap)
            2 => Self {
                r_is_pos: 6.0e-5,
                r_is_neg: 6.0e-5,
                inv_nvt_pos: 1.0 / 0.036,
                inv_nvt_neg: 1.0 / 0.036,
                max_v: 0.55,
                clean_blend: 0.0,
                out_makeup: 1.95,
                r_s: 4_700.0,
                c_p: 4.7e-9,
            },
            // 3: Germanium Fuzz (low-Vf asymmetric germanium pair + warm junction capacitance)
            _ => Self {
                r_is_pos: 1.2e-3,
                r_is_neg: 3.5e-4,
                inv_nvt_pos: 1.0 / 0.032,
                inv_nvt_neg: 1.0 / 0.052,
                max_v: 0.36,
                clean_blend: 0.0,
                out_makeup: 2.45,
                r_s: 10_000.0,
                c_p: 4.7e-9,
            },
        }
    }
}

/// Precomputed ChowDSP-style 3-port Parallel WDF Adaptor coefficients for an RC-Diode clipper:
///   Port 1: Resistive Voltage Source (Vs, Rs) -> G1 = 1 / Rs
///   Port 2: Bilinear Capacitor (Cp, state b_c) -> G2 = 2 * os_sr * Cp
///   Port 3: Antiparallel Shockley Diode Pair root -> Rp = 1 / (G1 + G2)
#[derive(Debug, Clone, Copy)]
struct WdfRcDiodeCoeffs {
    gamma_1: f32,
    gamma_2: f32,
    rp_is_pos: f32,
    rp_is_neg: f32,
}

impl WdfRcDiodeCoeffs {
    #[inline]
    fn new(dp: &DiodeParams, os_sr: f32) -> Self {
        let g1 = 1.0 / dp.r_s;
        let g2 = 2.0 * os_sr.max(16000.0) * dp.c_p;
        let gp = g1 + g2;
        let rp = 1.0 / gp;
        let gamma_1 = g1 * rp;
        let gamma_2 = 1.0 - gamma_1;
        // Scale saturation currents by Rp / Rs so DC transfer matches Rs * Is exactly
        let scale = rp / dp.r_s;
        Self {
            gamma_1,
            gamma_2,
            rp_is_pos: dp.r_is_pos * scale,
            rp_is_neg: dp.r_is_neg * scale,
        }
    }
}

/// ChowDSP WDF RC-Diode scattering junction step:
/// 1. Parallel adaptor computes incident wave `a_d = gamma_1 * v_s + gamma_2 * b_c`.
/// 2. Root antiparallel Shockley diode pair solves:
///      F(v) = v + Rp*Is_pos*(exp(v / nVt_pos) - 1) - Rp*Is_neg*(exp(-v / nVt_neg) - 1) - a_d = 0
///    seeded with a fast Wright-Omega logarithmic asymptotic estimate + safeguarded Newton-Raphson.
/// 3. Parallel adaptor scatters reflected wave back into capacitor state: `b_c_next = 2*v - b_c`.
#[inline(always)]
fn tick_wdf_rc_diode(
    v_s: f32,
    prev_v: &mut f32,
    b_c: &mut f32,
    p: &DiodeParams,
    wdf: &WdfRcDiodeCoeffs,
) -> f32 {
    // 1. Incident wave arriving at the antiparallel diode root
    let a_d = wdf.gamma_1 * v_s + wdf.gamma_2 * (*b_c);

    // 2. Warm-start from previous voltage, or Wright-Omega asymptotic log guess on large jumps
    let mut v = prev_v.clamp(-p.max_v, p.max_v);
    if (a_d - v).abs() > p.max_v * 0.85 {
        if a_d >= 0.0 {
            let log_est = (a_d.max(1e-6) / wdf.rp_is_pos.max(1e-12)).ln() / p.inv_nvt_pos;
            v = log_est.clamp(0.0, p.max_v);
        } else {
            let log_est = -((-a_d).max(1e-6) / wdf.rp_is_neg.max(1e-12)).ln() / p.inv_nvt_neg;
            v = log_est.clamp(-p.max_v, 0.0);
        }
    }

    for _ in 0..4 {
        let ep_arg = (v * p.inv_nvt_pos).clamp(-20.0, 14.0);
        let en_arg = (-v * p.inv_nvt_neg).clamp(-20.0, 14.0);
        let ep = ep_arg.exp();
        let en = en_arg.exp();

        let i_pos = wdf.rp_is_pos * (ep - 1.0);
        let i_neg = wdf.rp_is_neg * (en - 1.0);
        let f = v + i_pos - i_neg - a_d;
        let df = 1.0 + wdf.rp_is_pos * p.inv_nvt_pos * ep + wdf.rp_is_neg * p.inv_nvt_neg * en;

        let step = (f / df).clamp(-0.25, 0.25);
        v = (v - step).clamp(-p.max_v * 1.35, p.max_v * 1.35);
        if step.abs() < 1e-5 {
            break;
        }
    }

    v = flush_denormal(v);
    // 3. Exact parallel WDF adaptor wave reflection into smoothing capacitor Cp
    *b_c = flush_denormal(2.0 * v - *b_c);
    *prev_v = v;
    v
}

#[derive(Clone)]
struct PedalChannel {
    pre_hp: Biquad,
    pre_mid: Biquad,
    tone_lp: Biquad,
    dc: DcBlocker,
    os: Oversampler2x,
    prev_v: f32,
    b_c: f32,
    fuzz_bias_env: f32,
}

impl PedalChannel {
    fn new(sr: f32) -> Self {
        Self {
            pre_hp: Biquad::bypass(),
            pre_mid: Biquad::bypass(),
            tone_lp: Biquad::bypass(),
            dc: DcBlocker::new(sr),
            os: Oversampler2x::new(),
            prev_v: 0.0,
            b_c: 0.0,
            fuzz_bias_env: 0.0,
        }
    }

    fn reset(&mut self) {
        self.pre_hp.reset();
        self.pre_mid.reset();
        self.tone_lp.reset();
        self.dc.reset();
        self.os.reset();
        self.prev_v = 0.0;
        self.b_c = 0.0;
        self.fuzz_bias_env = 0.0;
    }
}

pub struct PedalDrive {
    sr: f32,
    mode_norm: f32,
    mode: usize,
    drive_norm: f32,
    tone_norm: f32,
    level_norm: f32,
    mix_norm: f32,
    bypass: bool,

    drive_sm: Smoother,
    level_sm: Smoother,
    mix_sm: Smoother,
    ch: [PedalChannel; 2],
}

impl Default for PedalDrive {
    fn default() -> Self {
        Self::new(48000.0)
    }
}

impl PedalDrive {
    pub fn new(sr: f32) -> Self {
        let sr = sr.max(8000.0);
        let mut p = Self {
            sr,
            mode_norm: 0.0,
            mode: 0,
            drive_norm: 0.45,
            tone_norm: 0.55,
            level_norm: 0.60,
            mix_norm: 1.0,
            bypass: false,
            drive_sm: Smoother::new(0.45, 10.0, sr),
            level_sm: Smoother::new(0.60, 10.0, sr),
            mix_sm: Smoother::new(1.0, 10.0, sr),
            ch: [PedalChannel::new(sr), PedalChannel::new(sr)],
        };
        p.update_filters();
        p
    }

    fn update_filters(&mut self) {
        let sr = self.sr.max(8000.0);
        let (hp_f, mid_f, mid_q, mid_db) = match self.mode {
            0 => (150.0, 820.0, 0.85, 2.5),  // Symmetric Silicon OD
            1 => (320.0, 720.0, 1.05, 5.5),  // Asymmetric Tube Screamer mid-hump
            2 => (110.0, 1400.0, 0.9, 3.5),  // Hard-Clip Distortion
            _ => (55.0, 420.0, 0.7, 3.0),    // Germanium Fuzz
        };
        let tone_freq = 750.0 * (10.5_f32).powf(self.tone_norm);
        let tone_q = if self.mode == 3 { 0.65 } else { 0.72 };

        for c in &mut self.ch {
            c.pre_hp.set_params(BiquadKind::HighPass, hp_f, 0.707, 0.0, sr);
            c.pre_mid.set_params(BiquadKind::Peak, mid_f, mid_q, mid_db, sr);
            c.tone_lp.set_params(BiquadKind::LowPass, tone_freq, tone_q, 0.0, sr);
        }
    }
}

impl VoltEffect for PedalDrive {
    fn id(&self) -> &'static str {
        "pedal_drive"
    }

    fn name(&self) -> &'static str {
        "Analog Diode Drive"
    }

    fn family(&self) -> &'static str {
        "Pedal"
    }

    fn controls(&self) -> &'static [ControlSpec] {
        &PEDAL_CONTROLS
    }

    fn set_control(&mut self, id: &str, norm: f32) -> bool {
        let v = norm.clamp(0.0, 1.0);
        match id {
            "mode" => {
                self.mode_norm = v;
                self.mode = (v * 3.0).round() as usize;
                self.update_filters();
            }
            "drive" => {
                self.drive_norm = v;
                self.drive_sm.set_target(v);
            }
            "tone" => {
                self.tone_norm = v;
                self.update_filters();
            }
            "level" => {
                self.level_norm = v;
                self.level_sm.set_target(v);
            }
            "mix" => {
                self.mix_norm = v;
                self.mix_sm.set_target(v);
            }
            "bypass" => {
                self.bypass = v >= 0.5;
            }
            _ => return false,
        }
        true
    }

    fn get_control(&self, id: &str) -> Option<f32> {
        match id {
            "mode" => Some(self.mode_norm),
            "drive" => Some(self.drive_norm),
            "tone" => Some(self.tone_norm),
            "level" => Some(self.level_norm),
            "mix" => Some(self.mix_norm),
            "bypass" => Some(if self.bypass { 1.0 } else { 0.0 }),
            _ => None,
        }
    }

    fn set_sample_rate(&mut self, sr: f32) {
        self.sr = sr.max(8000.0);
        self.drive_sm.set_time(10.0, self.sr);
        self.level_sm.set_time(10.0, self.sr);
        self.mix_sm.set_time(10.0, self.sr);
        for c in &mut self.ch {
            c.dc.set_sample_rate(self.sr);
        }
        self.update_filters();
    }

    fn reset(&mut self) {
        self.drive_sm.snap(self.drive_norm);
        self.level_sm.snap(self.level_norm);
        self.mix_sm.snap(self.mix_norm);
        for c in &mut self.ch {
            c.reset();
        }
    }

    fn bypassed(&self) -> bool {
        self.bypass
    }

    fn set_bypassed(&mut self, bypassed: bool) {
        self.bypass = bypassed;
    }

    fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        if self.bypass {
            return;
        }
        let n = left.len().min(right.len());
        let dp = DiodeParams::for_mode(self.mode);
        let wdf = WdfRcDiodeCoeffs::new(&dp, self.sr * 2.0);
        let is_fuzz = self.mode == 3;
        let bias_coeff = 1.0 - (-1.0 / (0.015 * self.sr * 2.0).max(1.0)).exp();

        for i in 0..n {
            let drv = self.drive_sm.next();
            let lvl = self.level_sm.next() * 1.8;
            let mix = self.mix_sm.next();

            let pre_gain = match self.mode {
                0 => 1.5 + drv * drv * 26.0,
                1 => 1.8 + drv * drv * 22.0,
                2 => 2.5 + drv * drv * 52.0,
                _ => 3.5 + drv * drv * 65.0,
            };

            let dry_l = left[i];
            let dry_r = right[i];

            for (idx, sample) in [dry_l, dry_r].iter().enumerate() {
                let c = &mut self.ch[idx];
                let shaped = c.pre_mid.tick(c.pre_hp.tick(*sample));
                let mut prev_v = c.prev_v;
                let mut b_c = c.b_c;
                let mut bias_env = c.fuzz_bias_env;

                let clipped = c.os.process_sample(shaped, |x| {
                    let mut v_in = x * pre_gain;
                    if is_fuzz {
                        // Dynamic germanium collector bias shift
                        bias_env = flush_denormal(bias_env + (x.abs() - bias_env) * bias_coeff);
                        v_in -= bias_env * 0.65;
                    }
                    let v = tick_wdf_rc_diode(v_in, &mut prev_v, &mut b_c, &dp, &wdf);
                    let mixed = v + dp.clean_blend * fast_tanh(x * 1.4);
                    mixed * dp.out_makeup
                });
                c.prev_v = prev_v;
                c.b_c = b_c;
                c.fuzz_bias_env = bias_env;

                let wet = c.tone_lp.tick(c.dc.tick(clipped)) * lvl;
                let out = *sample * (1.0 - mix) + wet * mix;
                if idx == 0 {
                    left[i] = out;
                } else {
                    right[i] = out;
                }
            }
        }
    }
}

// ============================================================================
// 3. TubeAmp — Multi-Stage 12AX7 Triode Preamp + Sag + Tone Stack + OT Sat
// ============================================================================

const AMP_CONTROLS: [ControlSpec; 9] = [
    ControlSpec::new("voicing", "Voicing", ControlGroup::Amp, 0.25, false, ""),
    ControlSpec::new("gain", "Gain", ControlGroup::Amp, 0.45, false, ""),
    ControlSpec::new("bass", "Bass", ControlGroup::Eq, 0.50, false, ""),
    ControlSpec::new("mid", "Mid", ControlGroup::Eq, 0.50, false, ""),
    ControlSpec::new("treble", "Treble", ControlGroup::Eq, 0.50, false, ""),
    ControlSpec::new("presence", "Presence", ControlGroup::Amp, 0.50, false, ""),
    ControlSpec::new("sag", "Power Sag", ControlGroup::Amp, 0.35, false, ""),
    ControlSpec::new("master", "Master", ControlGroup::Amp, 0.55, false, ""),
    ControlSpec::new("bypass", "Bypass", ControlGroup::Global, 0.0, false, ""),
];

#[derive(Debug, Clone, Copy)]
struct VoicingProfile {
    stages: usize,
    stage_gains: [f32; 4],
    stage_bias: [f32; 4],
    interstage_hp: f32,
    miller_lp: f32,
    bass_freq: f32,
    mid_freq: f32,
    treble_freq: f32,
    mid_scoop_db: f32,
    ot_drive: f32,
    out_trim: f32,
}

impl VoicingProfile {
    fn for_voicing(v: usize) -> Self {
        match v {
            // 0: Clean Twin / Deluxe (sparkling American clean)
            0 => Self {
                stages: 2,
                stage_gains: [1.5, 1.35, 1.0, 1.0],
                stage_bias: [0.05, 0.07, 0.0, 0.0],
                interstage_hp: 42.0,
                miller_lp: 10500.0,
                bass_freq: 95.0,
                mid_freq: 500.0,
                treble_freq: 3600.0,
                mid_scoop_db: -3.8,
                ot_drive: 0.72,
                out_trim: 0.96,
            },
            // 1: Boutique Clean / Tweed Deluxe (warm edge-of-breakup)
            1 => Self {
                stages: 2,
                stage_gains: [2.5, 2.3, 1.0, 1.0],
                stage_bias: [0.12, 0.16, 0.0, 0.0],
                interstage_hp: 65.0,
                miller_lp: 7000.0,
                bass_freq: 115.0,
                mid_freq: 620.0,
                treble_freq: 2800.0,
                mid_scoop_db: 1.0,
                ot_drive: 1.25,
                out_trim: 0.86,
            },
            // 2: British Crunch / DC30 (chimey EL84/EL34 crunch)
            2 => Self {
                stages: 3,
                stage_gains: [2.35, 2.45, 1.85, 1.0],
                stage_bias: [0.10, 0.14, 0.17, 0.0],
                interstage_hp: 105.0,
                miller_lp: 6800.0,
                bass_freq: 110.0,
                mid_freq: 820.0,
                treble_freq: 3300.0,
                mid_scoop_db: 1.6,
                ot_drive: 1.38,
                out_trim: 0.78,
            },
            // 3: Classic Lead / Plexi (singing 70s/80s Marshall lead)
            3 => Self {
                stages: 3,
                stage_gains: [3.2, 3.0, 2.5, 1.0],
                stage_bias: [0.12, 0.18, 0.20, 0.0],
                interstage_hp: 135.0,
                miller_lp: 5800.0,
                bass_freq: 105.0,
                mid_freq: 860.0,
                treble_freq: 3250.0,
                mid_scoop_db: 2.2,
                ot_drive: 1.55,
                out_trim: 0.72,
            },
            // 4: Modern Hi-Gain / Brown (tight high-gain scooped metal)
            4 => Self {
                stages: 4,
                stage_gains: [3.4, 3.2, 2.8, 2.2],
                stage_bias: [0.10, 0.18, 0.16, 0.22],
                interstage_hp: 165.0,
                miller_lp: 5300.0,
                bass_freq: 90.0,
                mid_freq: 700.0,
                treble_freq: 3500.0,
                mid_scoop_db: -2.0,
                ot_drive: 1.25,
                out_trim: 0.68,
            },
            // 5: Special Extreme / Stealth (saturated modern djent/metal)
            5 => Self {
                stages: 4,
                stage_gains: [3.9, 3.7, 3.2, 2.6],
                stage_bias: [0.12, 0.20, 0.18, 0.24],
                interstage_hp: 210.0,
                miller_lp: 4900.0,
                bass_freq: 82.0,
                mid_freq: 1150.0,
                treble_freq: 3800.0,
                mid_scoop_db: -1.0,
                ot_drive: 1.35,
                out_trim: 0.64,
            },
            // 6: Bass Amp / Eden-Mesa (tight low-end harmonic punch)
            6 => Self {
                stages: 2,
                stage_gains: [1.9, 1.75, 1.0, 1.0],
                stage_bias: [0.08, 0.12, 0.0, 0.0],
                interstage_hp: 28.0,
                miller_lp: 7500.0,
                bass_freq: 65.0,
                mid_freq: 420.0,
                treble_freq: 2600.0,
                mid_scoop_db: 1.2,
                ot_drive: 1.05,
                out_trim: 0.90,
            },
            // 7: Acoustic / Flat Studio Preamp (clean transparent warmth with subtle sheen)
            _ => Self {
                stages: 1,
                stage_gains: [1.15, 1.0, 1.0, 1.0],
                stage_bias: [0.03, 0.0, 0.0, 0.0],
                interstage_hp: 24.0,
                miller_lp: 16500.0,
                bass_freq: 85.0,
                mid_freq: 800.0,
                treble_freq: 4800.0,
                mid_scoop_db: 0.0,
                ot_drive: 0.45,
                out_trim: 1.15,
            },
        }
    }
}

#[derive(Clone)]
struct TriodeStage {
    cathode_env: f32,
    hp: Biquad,
    lp: Biquad,
}

impl TriodeStage {
    fn new() -> Self {
        Self {
            cathode_env: 0.0,
            hp: Biquad::bypass(),
            lp: Biquad::bypass(),
        }
    }

    fn reset(&mut self) {
        self.cathode_env = 0.0;
        self.hp.reset();
        self.lp.reset();
    }

    #[inline(always)]
    fn tick(
        &mut self,
        x: f32,
        gain: f32,
        base_bias: f32,
        b_plus: f32,
        env_atk: f32,
        env_rel: f32,
    ) -> f32 {
        let driven = x * gain;
        // Grid conduction creates dynamic cathode bias shift (blocking distortion / bloom)
        let grid_cur = (driven - 0.35).max(0.0);
        let c = if grid_cur > self.cathode_env {
            env_atk
        } else {
            env_rel
        };
        self.cathode_env = flush_denormal(self.cathode_env + (grid_cur - self.cathode_env) * c);

        let bias = base_bias + self.cathode_env * 0.22;
        let headroom = b_plus.max(0.45);
        let v = (driven - bias) / headroom;

        // Asymmetric 12AX7 transfer: softer positive grid clipping, sharper negative cutoff
        let shaped = if v >= 0.0 {
            fast_tanh(v * 0.85) * 1.05
        } else {
            fast_tanh(v * 1.15) * 0.92
        };
        let plate = (shaped + fast_tanh(base_bias * 0.85) * 0.45) * headroom;
        self.lp.tick(self.hp.tick(plate))
    }
}

#[derive(Clone)]
struct AmpChannel {
    stages: [TriodeStage; 4],
    ts_bass: Biquad,
    ts_mid: Biquad,
    ts_treble: Biquad,
    presence: Biquad,
    /// 4x oversampling around the whole cascaded 12AX7 preamp (the main aliasing source
    /// on high-gain voicings, which made them sound fizzy / "digital").
    pre_os: Oversampler4x,
    ot_os: Oversampler2x,
    ot_dc: DcBlocker,
    ot_flux: f32,
}

impl AmpChannel {
    fn new(sr: f32) -> Self {
        Self {
            stages: [
                TriodeStage::new(),
                TriodeStage::new(),
                TriodeStage::new(),
                TriodeStage::new(),
            ],
            ts_bass: Biquad::bypass(),
            ts_mid: Biquad::bypass(),
            ts_treble: Biquad::bypass(),
            presence: Biquad::bypass(),
            pre_os: Oversampler4x::new(),
            ot_os: Oversampler2x::new(),
            ot_dc: DcBlocker::new(sr),
            ot_flux: 0.0,
        }
    }

    fn reset(&mut self) {
        for s in &mut self.stages {
            s.reset();
        }
        self.ts_bass.reset();
        self.ts_mid.reset();
        self.ts_treble.reset();
        self.presence.reset();
        self.ot_os.reset();
        self.pre_os.reset();
        self.ot_dc.reset();
        self.ot_flux = 0.0;
    }
}

pub struct TubeAmp {
    sr: f32,
    voicing_norm: f32,
    voicing: usize,
    gain_norm: f32,
    bass_norm: f32,
    mid_norm: f32,
    treble_norm: f32,
    presence_norm: f32,
    sag_norm: f32,
    master_norm: f32,
    bypass: bool,

    gain_sm: Smoother,
    master_sm: Smoother,
    sag_sm: Smoother,
    sag_env: f32,
    ch: [AmpChannel; 2],
}

impl Default for TubeAmp {
    fn default() -> Self {
        Self::new(48000.0)
    }
}

impl TubeAmp {
    pub fn new(sr: f32) -> Self {
        let sr = sr.max(8000.0);
        let mut amp = Self {
            sr,
            voicing_norm: 0.25,
            voicing: 2,
            gain_norm: 0.45,
            bass_norm: 0.50,
            mid_norm: 0.50,
            treble_norm: 0.50,
            presence_norm: 0.50,
            sag_norm: 0.35,
            master_norm: 0.55,
            bypass: false,
            gain_sm: Smoother::new(0.45, 12.0, sr),
            master_sm: Smoother::new(0.55, 12.0, sr),
            sag_sm: Smoother::new(0.35, 20.0, sr),
            sag_env: 0.0,
            ch: [AmpChannel::new(sr), AmpChannel::new(sr)],
        };
        amp.update_filters();
        amp
    }

    fn update_filters(&mut self) {
        let sr = self.sr.max(8000.0);
        let prof = VoicingProfile::for_voicing(self.voicing);

        // Passive 3-band tone stack gains
        // Passive TMB stacks swing roughly +/-10 dB (bass, treble) and up to -15 dB of mid
        // scoop; presence (power-amp NFB shelf) about +/-8 dB. Centre (0.5) stays flat so
        // existing presets keep their voice; the extremes now sound like real amp knobs.
        let bass_db = (self.bass_norm - 0.5) * 20.0;
        let mid_c = self.mid_norm - 0.5;
        let mid_db = if mid_c < 0.0 { mid_c * 26.0 } else { mid_c * 16.0 } + prof.mid_scoop_db;
        let treble_db = (self.treble_norm - 0.5) * 20.0;
        let pres_db = (self.presence_norm - 0.5) * 16.0;

        for c in &mut self.ch {
            for (idx, st) in c.stages.iter_mut().enumerate() {
                let hp = prof.interstage_hp * (1.0 + 0.18 * idx as f32);
                let lp = prof.miller_lp * (1.0 - 0.06 * idx as f32);
                // Preamp stages run inside the 4x oversampler
                st.hp.set_params(BiquadKind::HighPass, hp, 0.707, 0.0, sr * 4.0);
                st.lp.set_params(BiquadKind::LowPass, lp, 0.707, 0.0, sr * 4.0);
            }
            // Shelf corners sit where a guitar actually has energy (bass ~2x the old corner,
            // treble ~0.6x), like the broad curves of a Fender/Marshall stack.
            c.ts_bass
                .set_params(BiquadKind::LowShelf, prof.bass_freq * 2.1, 0.6, bass_db, sr);
            c.ts_mid
                .set_params(BiquadKind::Peak, prof.mid_freq, 0.7, mid_db, sr);
            c.ts_treble
                .set_params(BiquadKind::HighShelf, prof.treble_freq * 0.6, 0.6, treble_db, sr);
            c.presence
                .set_params(BiquadKind::HighShelf, 2600.0, 0.7, pres_db, sr);
        }
    }
}

impl VoltEffect for TubeAmp {
    fn id(&self) -> &'static str {
        "tube_amp"
    }

    fn name(&self) -> &'static str {
        "12AX7 Tube Amplifier"
    }

    fn family(&self) -> &'static str {
        "Amp"
    }

    fn controls(&self) -> &'static [ControlSpec] {
        &AMP_CONTROLS
    }

    fn set_control(&mut self, id: &str, norm: f32) -> bool {
        let v = norm.clamp(0.0, 1.0);
        match id {
            "voicing" => {
                self.voicing_norm = v;
                self.voicing = (v * 7.0).round() as usize;
                self.update_filters();
            }
            "gain" => {
                self.gain_norm = v;
                self.gain_sm.set_target(v);
            }
            "bass" => {
                self.bass_norm = v;
                self.update_filters();
            }
            "mid" => {
                self.mid_norm = v;
                self.update_filters();
            }
            "treble" => {
                self.treble_norm = v;
                self.update_filters();
            }
            "presence" => {
                self.presence_norm = v;
                self.update_filters();
            }
            "sag" => {
                self.sag_norm = v;
                self.sag_sm.set_target(v);
            }
            "master" => {
                self.master_norm = v;
                self.master_sm.set_target(v);
            }
            "bypass" => {
                self.bypass = v >= 0.5;
            }
            _ => return false,
        }
        true
    }

    fn get_control(&self, id: &str) -> Option<f32> {
        match id {
            "voicing" => Some(self.voicing_norm),
            "gain" => Some(self.gain_norm),
            "bass" => Some(self.bass_norm),
            "mid" => Some(self.mid_norm),
            "treble" => Some(self.treble_norm),
            "presence" => Some(self.presence_norm),
            "sag" => Some(self.sag_norm),
            "master" => Some(self.master_norm),
            "bypass" => Some(if self.bypass { 1.0 } else { 0.0 }),
            _ => None,
        }
    }

    fn set_sample_rate(&mut self, sr: f32) {
        self.sr = sr.max(8000.0);
        self.gain_sm.set_time(12.0, self.sr);
        self.master_sm.set_time(12.0, self.sr);
        self.sag_sm.set_time(20.0, self.sr);
        for c in &mut self.ch {
            c.ot_dc.set_sample_rate(self.sr);
        }
        self.update_filters();
    }

    fn reset(&mut self) {
        self.gain_sm.snap(self.gain_norm);
        self.master_sm.snap(self.master_norm);
        self.sag_sm.snap(self.sag_norm);
        self.sag_env = 0.0;
        for c in &mut self.ch {
            c.reset();
        }
    }

    fn bypassed(&self) -> bool {
        self.bypass
    }

    fn set_bypassed(&mut self, bypassed: bool) {
        self.bypass = bypassed;
    }

    fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        if self.bypass {
            return;
        }
        let n = left.len().min(right.len());
        let prof = VoicingProfile::for_voicing(self.voicing);

        let os_sr = self.sr * 4.0;
        let cat_atk = 1.0 - (-1.0 / (0.002 * os_sr).max(1.0)).exp();
        let cat_rel = 1.0 - (-1.0 / (0.045 * os_sr).max(1.0)).exp();
        let sag_atk = 1.0 - (-1.0 / (0.014 * self.sr).max(1.0)).exp();
        let sag_rel = 1.0 - (-1.0 / (0.140 * self.sr).max(1.0)).exp();
        let flux_c = 1.0 - (-1.0 / (0.004 * self.sr * 2.0).max(1.0)).exp();

        for i in 0..n {
            let gain = self.gain_sm.next();
            let master = self.master_sm.next();
            let sag = self.sag_sm.next();

            let input_drive = 0.35 + gain * gain * 3.8;
            let power_drive = (0.4 + master * 1.8) * prof.ot_drive;
            let b_plus = (1.0 - 0.38 * sag * self.sag_env.min(1.5)).max(0.52);

            let mut max_pwr_draw = 0.0_f32;

            for ch_idx in 0..2 {
                let c = &mut self.ch[ch_idx];
                let x_in = if ch_idx == 0 { left[i] } else { right[i] } * input_drive;

                // Cascaded 12AX7 triode preamp stages, 4x oversampled
                let stages = &mut c.stages;
                let mut x = c.pre_os.process_sample(x_in, |mut v| {
                    for s in 0..prof.stages {
                        v = stages[s].tick(
                            v,
                            prof.stage_gains[s],
                            prof.stage_bias[s],
                            b_plus,
                            cat_atk,
                            cat_rel,
                        );
                    }
                    v
                });

                // Passive 3-band tone stack + power-amp presence
                x = c.ts_bass.tick(x);
                x = c.ts_mid.tick(x);
                x = c.ts_treble.tick(x);
                x = c.presence.tick(x);

                max_pwr_draw = max_pwr_draw.max((x * power_drive).abs());

                // 2x oversampled push-pull power stage + output transformer saturation
                let mut flux = c.ot_flux;
                let ot_out = c.ot_os.process_sample(x * power_drive, |s| {
                    // Magnetic core low-frequency flux saturation
                    flux = flush_denormal(flux + (s - flux) * flux_c);
                    let core_sat = fast_tanh(flux * 0.85) * 0.14;
                    // Push-pull power tubes modulated by B+ rail
                    let tube_sat = fast_tanh((s + core_sat) / b_plus) * b_plus;
                    tube_sat
                });
                c.ot_flux = flux;

                let out = c.ot_dc.tick(ot_out) * prof.out_trim * (0.35 + master * 1.15);
                if ch_idx == 0 {
                    left[i] = out;
                } else {
                    right[i] = out;
                }
            }

            // Update shared B+ power-supply sag envelope
            let sc = if max_pwr_draw > self.sag_env {
                sag_atk
            } else {
                sag_rel
            };
            self.sag_env = flush_denormal(self.sag_env + (max_pwr_draw - self.sag_env) * sc);
        }
    }
}

// ============================================================================
// Unit Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn test_signal(n: usize) -> (Vec<f32>, Vec<f32>) {
        let mut l = vec![0.0; n];
        let mut r = vec![0.0; n];
        for i in 0..n {
            let t = i as f32 / 48000.0;
            l[i] = 0.4 * (2.0 * core::f32::consts::PI * 220.0 * t).sin();
            r[i] = 0.4 * (2.0 * core::f32::consts::PI * 330.0 * t).sin();
        }
        (l, r)
    }

    #[test]
    fn noise_gate_stability_and_bypass() {
        let mut gate = NoiseGate::new(48000.0);
        gate.set_control("threshold", 0.75); // -20 dB
        let (orig_l, orig_r) = test_signal(1024);

        // Bypass check
        gate.set_control("bypass", 1.0);
        assert!(gate.bypassed());
        let (mut l, mut r) = (orig_l.clone(), orig_r.clone());
        gate.process(&mut l, &mut r);
        assert_eq!(l, orig_l);
        assert_eq!(r, orig_r);

        // Active check: very quiet signal should be attenuated
        gate.set_control("bypass", 0.0);
        let mut ql = vec![1e-4; 2048];
        let mut qr = vec![1e-4; 2048];
        gate.process(&mut ql, &mut qr);
        assert!(ql.iter().all(|x| x.is_finite()));
        assert!(ql[2047].abs() < 1e-5);
    }

    #[test]
    fn pedal_drive_all_modes_finite_and_bypass() {
        let mut pedal = PedalDrive::new(48000.0);
        let (orig_l, orig_r) = test_signal(512);

        pedal.set_bypassed(true);
        let (mut l, mut r) = (orig_l.clone(), orig_r.clone());
        pedal.process(&mut l, &mut r);
        assert_eq!(l, orig_l);

        pedal.set_bypassed(false);
        for m in [0.0, 0.34, 0.67, 1.0] {
            pedal.reset();
            pedal.set_control("mode", m);
            pedal.set_control("drive", 0.9);
            let (mut l, mut r) = (orig_l.clone(), orig_r.clone());
            pedal.process(&mut l, &mut r);
            assert!(l.iter().all(|x| x.is_finite() && x.abs() < 10.0));
            assert!(r.iter().all(|x| x.is_finite() && x.abs() < 10.0));
        }
    }

    #[test]
    fn pedal_drive_wdf_rc_diode_hf_compression() {
        let sr = 48000.0;
        let dp = DiodeParams::for_mode(1); // Asymmetric Tube Screamer with Cp = 3.3 nF
        let wdf = WdfRcDiodeCoeffs::new(&dp, sr * 2.0);

        let measure_rms = |freq_hz: f32| -> f32 {
            let mut prev_v = 0.0_f32;
            let mut b_c = 0.0_f32;
            let n = 4096;
            let mut sum_sq = 0.0_f32;
            for i in 0..n {
                let x = 2.0 * (2.0 * core::f32::consts::PI * freq_hz * i as f32 / (sr * 2.0)).sin();
                let y = tick_wdf_rc_diode(x, &mut prev_v, &mut b_c, &dp, &wdf);
                assert!(y.is_finite());
                if i >= n / 2 {
                    sum_sq += y * y;
                }
            }
            (sum_sq / (n / 2) as f32).sqrt()
        };

        let low_rms = measure_rms(400.0);
        let high_rms = measure_rms(12_000.0);
        assert!(
            high_rms < low_rms * 0.9,
            "WDF parallel capacitor Cp should dynamically compress HF ({high_rms}) vs LF ({low_rms})"
        );
    }

    #[test]
    fn tube_amp_all_voicings_finite_and_bypass() {
        let mut amp = TubeAmp::new(48000.0);
        let (orig_l, orig_r) = test_signal(512);

        amp.set_control("bypass", 1.0);
        let (mut l, mut r) = (orig_l.clone(), orig_r.clone());
        amp.process(&mut l, &mut r);
        assert_eq!(l, orig_l);
        assert_eq!(r, orig_r);

        amp.set_control("bypass", 0.0);
        amp.set_control("gain", 0.85);
        amp.set_control("sag", 0.8);
        for idx in 0..8 {
            let v = idx as f32 / 7.0;
            amp.reset();
            amp.set_control("voicing", v);
            let (mut l, mut r) = (orig_l.clone(), orig_r.clone());
            amp.process(&mut l, &mut r);
            assert!(l.iter().all(|x| x.is_finite() && x.abs() < 10.0));
            assert!(r.iter().all(|x| x.is_finite() && x.abs() < 10.0));
        }
    }
}
