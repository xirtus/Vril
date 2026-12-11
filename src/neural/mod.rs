//! Unified zero-dependency Neural Amp Engine supporting `.nam` (WaveNet & LSTM),
//! `.aidax` (PyTorch SimpleRNN LSTM/GRU), RTNeural Keras sequential models,
//! and 5 built-in factory neural captures.

pub mod json;
pub mod rnn;
pub mod wavenet;

use crate::dsp::{db_to_lin, flush_denormal, Biquad, BiquadKind, DcBlocker, Smoother};
use crate::effect::{ControlGroup, ControlSpec, VoltEffect};
use crate::neural::json::{parse_json, JsonValue};
use crate::neural::rnn::RnnModel;
use crate::neural::wavenet::{Activation, LayerArrayConfig, WaveNet, WaveNetConfig};

const PROCESS_CHUNK: usize = 128;
const NUM_BUILTINS: usize = 5;
const DEFAULT_CALIBRATION_DBU: f32 = 12.0;

/// Format of the currently active neural amp model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelFormat {
    NamWaveNet,
    NamLstm,
    AidaXRnn,
    RtNeural,
    BuiltInCapture,
}

/// Metadata describing an active or loaded neural amp capture.
#[derive(Debug, Clone)]
pub struct ModelInfo {
    pub name: String,
    pub format: ModelFormat,
    pub sample_rate: f32,
    pub input_level_dbu: f32,
    pub output_level_dbu: f32,
}

#[derive(Debug, Clone)]
enum NeuralEngine {
    WaveNet(WaveNet),
    Rnn(RnnModel),
}

impl NeuralEngine {
    fn reset(&mut self) {
        match self {
            Self::WaveNet(w) => w.reset(),
            Self::Rnn(r) => r.reset(),
        }
    }

    fn prewarm(&mut self) {
        match self {
            Self::WaveNet(w) => w.prewarm(),
            Self::Rnn(r) => r.prewarm(),
        }
    }

    fn process_block(&mut self, input: &[f32], output: &mut [f32]) {
        match self {
            Self::WaveNet(w) => w.process_block(input, output),
            Self::Rnn(r) => r.process_block(input, output),
        }
    }
}

#[derive(Debug, Clone)]
struct LoadedSlot {
    left: NeuralEngine,
    right: NeuralEngine,
    info: ModelInfo,
}

#[derive(Debug, Clone, Copy)]
struct ToneStack {
    bass: Biquad,
    mid: Biquad,
    treble: Biquad,
}

impl ToneStack {
    fn new() -> Self {
        Self {
            bass: Biquad::bypass(),
            mid: Biquad::bypass(),
            treble: Biquad::bypass(),
        }
    }

    fn reset(&mut self) {
        self.bass.reset();
        self.mid.reset();
        self.treble.reset();
    }

    fn update(&mut self, bass_norm: f32, mid_norm: f32, treble_norm: f32, sr: f32) {
        let bass_db = (bass_norm - 0.5) * 16.0;
        let mid_db = (mid_norm - 0.5) * 14.0;
        let treble_db = (treble_norm - 0.5) * 16.0;
        self.bass
            .set_params(BiquadKind::LowShelf, 140.0, 0.707, bass_db, sr);
        self.mid
            .set_params(BiquadKind::Peak, 750.0, 1.1, mid_db, sr);
        self.treble
            .set_params(BiquadKind::HighShelf, 3200.0, 0.707, treble_db, sr);
    }

    #[inline(always)]
    fn tick(&mut self, x: f32) -> f32 {
        let x = self.bass.tick(x);
        let x = self.mid.tick(x);
        self.treble.tick(x)
    }
}

static NEURAL_AMP_CONTROLS: [ControlSpec; 9] = [
    ControlSpec::new("model", "Amp Model", ControlGroup::Amp, 0.0, false, ""),
    ControlSpec::new("input_gain", "Input", ControlGroup::Amp, 0.5, true, "dB"),
    ControlSpec::new("output_gain", "Output", ControlGroup::Amp, 0.5, true, "dB"),
    ControlSpec::new("bass", "Bass", ControlGroup::Eq, 0.5, true, "dB"),
    ControlSpec::new("mid", "Mid", ControlGroup::Eq, 0.5, true, "dB"),
    ControlSpec::new("treble", "Treble", ControlGroup::Eq, 0.5, true, "dB"),
    ControlSpec::new("calibrate", "dBu Cal", ControlGroup::Amp, 0.0, false, ""),
    ControlSpec::new("mix", "Mix", ControlGroup::Global, 1.0, false, "%"),
    ControlSpec::new("bypass", "Bypass", ControlGroup::Global, 0.0, false, ""),
];

/// Unified stereo Neural Amp Processor implementing [`VoltEffect`].
pub struct NeuralAmpProcessor {
    sr: f32,
    builtins: Vec<LoadedSlot>,
    external: Option<LoadedSlot>,
    active_slot: usize, // 0..=4 built-in, 5 external

    // Normalized parameters
    model_norm: f32,
    input_gain_norm: f32,
    output_gain_norm: f32,
    bass_norm: f32,
    mid_norm: f32,
    treble_norm: f32,
    calibrate_norm: f32,
    mix_norm: f32,
    bypassed: bool,

    // Smoothers & per-channel DSP
    in_gain_sm: Smoother,
    out_gain_sm: Smoother,
    mix_sm: Smoother,
    dc_l: DcBlocker,
    dc_r: DcBlocker,
    tone_l: ToneStack,
    tone_r: ToneStack,

    // Pre-allocated chunk scratch buffers (zero allocations in process())
    dry_l: [f32; PROCESS_CHUNK],
    dry_r: [f32; PROCESS_CHUNK],
    in_l: [f32; PROCESS_CHUNK],
    in_r: [f32; PROCESS_CHUNK],
    out_l: [f32; PROCESS_CHUNK],
    out_r: [f32; PROCESS_CHUNK],
}

impl Default for NeuralAmpProcessor {
    fn default() -> Self {
        Self::new(48_000.0)
    }
}

impl NeuralAmpProcessor {
    pub fn new(sr: f32) -> Self {
        let sr = sr.max(8000.0);
        let builtins = build_factory_captures(sr);
        let mut proc = Self {
            sr,
            builtins,
            external: None,
            active_slot: 0,
            model_norm: 0.0,
            input_gain_norm: 0.5,
            output_gain_norm: 0.5,
            bass_norm: 0.5,
            mid_norm: 0.5,
            treble_norm: 0.5,
            calibrate_norm: 0.0,
            mix_norm: 1.0,
            bypassed: false,
            in_gain_sm: Smoother::new(1.0, 8.0, sr),
            out_gain_sm: Smoother::new(1.0, 8.0, sr),
            mix_sm: Smoother::new(1.0, 8.0, sr),
            dc_l: DcBlocker::new(sr),
            dc_r: DcBlocker::new(sr),
            tone_l: ToneStack::new(),
            tone_r: ToneStack::new(),
            dry_l: [0.0; PROCESS_CHUNK],
            dry_r: [0.0; PROCESS_CHUNK],
            in_l: [0.0; PROCESS_CHUNK],
            in_r: [0.0; PROCESS_CHUNK],
            out_l: [0.0; PROCESS_CHUNK],
            out_r: [0.0; PROCESS_CHUNK],
        };
        proc.update_tone_stack();
        proc.update_gain_targets();
        proc
    }

    /// Auto-detect and load a `.nam` (WaveNet/LSTM), `.aidax` (PyTorch SimpleRNN),
    /// or RTNeural Keras sequential JSON model, pre-warm it, and activate slot 5.
    pub fn load_model_json(&mut self, json_str: &str) -> Result<ModelInfo, String> {
        let root = parse_json(json_str)?;

        let (engine, format, default_name) = if let Some(arch) =
            root.get("architecture").and_then(JsonValue::as_str)
        {
            match arch {
                "WaveNet" => (
                    NeuralEngine::WaveNet(WaveNet::from_json(&root)?),
                    ModelFormat::NamWaveNet,
                    "External NAM WaveNet",
                ),
                "LSTM" => (
                    NeuralEngine::Rnn(RnnModel::from_nam_lstm_json(&root)?),
                    ModelFormat::NamLstm,
                    "External NAM LSTM",
                ),
                other => {
                    return Err(format!("Unsupported .nam architecture '{}'", other));
                }
            }
        } else if root.get("model_data").is_some() && root.get("state_dict").is_some() {
            (
                NeuralEngine::Rnn(RnnModel::from_aidax_json(&root)?),
                ModelFormat::AidaXRnn,
                "External AIDA-X RNN",
            )
        } else if root.get("layers").is_some() {
            (
                NeuralEngine::Rnn(RnnModel::from_rtneural_json(&root)?),
                ModelFormat::RtNeural,
                "External RTNeural",
            )
        } else {
            return Err(
                "Unrecognized neural model JSON: expected .nam, .aidax, or RTNeural format"
                    .to_string(),
            );
        };

        let meta = root.get("metadata");
        let name = meta
            .and_then(|m| m.get("name"))
            .or_else(|| root.get("name"))
            .and_then(JsonValue::as_str)
            .unwrap_or(default_name)
            .to_string();
        let sample_rate = root
            .get("sample_rate")
            .or_else(|| meta.and_then(|m| m.get("sample_rate")))
            .and_then(JsonValue::as_f32)
            .unwrap_or(self.sr);
        let input_level_dbu = meta
            .and_then(|m| m.get("input_level_dbu"))
            .or_else(|| root.get("input_level_dbu"))
            .and_then(JsonValue::as_f32)
            .unwrap_or(DEFAULT_CALIBRATION_DBU);
        let output_level_dbu = meta
            .and_then(|m| m.get("output_level_dbu"))
            .or_else(|| root.get("output_level_dbu"))
            .and_then(JsonValue::as_f32)
            .unwrap_or(DEFAULT_CALIBRATION_DBU);

        let info = ModelInfo {
            name,
            format,
            sample_rate,
            input_level_dbu,
            output_level_dbu,
        };

        let mut left = engine;
        left.prewarm();
        let right = left.clone();

        self.external = Some(LoadedSlot {
            left,
            right,
            info: info.clone(),
        });
        self.active_slot = NUM_BUILTINS;
        self.model_norm = 1.0;
        self.update_gain_targets();

        Ok(info)
    }

    /// Return metadata for the currently active model slot.
    pub fn model_info(&self) -> &ModelInfo {
        if self.active_slot >= NUM_BUILTINS {
            if let Some(ext) = &self.external {
                return &ext.info;
            }
        }
        &self.builtins[self.active_slot.min(NUM_BUILTINS - 1)].info
    }

    fn update_tone_stack(&mut self) {
        self.tone_l
            .update(self.bass_norm, self.mid_norm, self.treble_norm, self.sr);
        self.tone_r
            .update(self.bass_norm, self.mid_norm, self.treble_norm, self.sr);
    }

    fn update_gain_targets(&mut self) {
        let mut in_db = (self.input_gain_norm - 0.5) * 36.0;
        let mut out_db = (self.output_gain_norm - 0.5) * 36.0;

        if self.calibrate_norm >= 0.5 {
            let info = self.model_info();
            // Calibrate against nominal +12 dBu interface headroom
            in_db += DEFAULT_CALIBRATION_DBU - info.input_level_dbu;
            out_db += info.output_level_dbu - DEFAULT_CALIBRATION_DBU;
        }

        self.in_gain_sm.set_target(db_to_lin(in_db));
        self.out_gain_sm.set_target(db_to_lin(out_db));
        self.mix_sm.set_target(self.mix_norm);
    }
}

impl VoltEffect for NeuralAmpProcessor {
    fn id(&self) -> &'static str {
        "neural_amp"
    }

    fn name(&self) -> &'static str {
        "VOLT Neural Amp"
    }

    fn family(&self) -> &'static str {
        "Amp"
    }

    fn controls(&self) -> &'static [ControlSpec] {
        &NEURAL_AMP_CONTROLS
    }

    fn set_control(&mut self, id: &str, norm: f32) -> bool {
        let v = norm.clamp(0.0, 1.0);
        match id {
            "model" => {
                self.model_norm = v;
                let max_idx = if self.external.is_some() {
                    NUM_BUILTINS
                } else {
                    NUM_BUILTINS - 1
                };
                self.active_slot = ((v * (NUM_BUILTINS as f32)).round() as usize).min(max_idx);
                self.update_gain_targets();
                true
            }
            "input_gain" => {
                self.input_gain_norm = v;
                self.update_gain_targets();
                true
            }
            "output_gain" => {
                self.output_gain_norm = v;
                self.update_gain_targets();
                true
            }
            "bass" => {
                self.bass_norm = v;
                self.update_tone_stack();
                true
            }
            "mid" => {
                self.mid_norm = v;
                self.update_tone_stack();
                true
            }
            "treble" => {
                self.treble_norm = v;
                self.update_tone_stack();
                true
            }
            "calibrate" => {
                self.calibrate_norm = v;
                self.update_gain_targets();
                true
            }
            "mix" => {
                self.mix_norm = v;
                self.update_gain_targets();
                true
            }
            "bypass" => {
                self.bypassed = v >= 0.5;
                true
            }
            _ => false,
        }
    }

    fn get_control(&self, id: &str) -> Option<f32> {
        match id {
            "model" => Some(self.model_norm),
            "input_gain" => Some(self.input_gain_norm),
            "output_gain" => Some(self.output_gain_norm),
            "bass" => Some(self.bass_norm),
            "mid" => Some(self.mid_norm),
            "treble" => Some(self.treble_norm),
            "calibrate" => Some(self.calibrate_norm),
            "mix" => Some(self.mix_norm),
            "bypass" => Some(if self.bypassed { 1.0 } else { 0.0 }),
            _ => None,
        }
    }

    fn set_sample_rate(&mut self, sr: f32) {
        self.sr = sr.max(8000.0);
        self.in_gain_sm.set_time(8.0, self.sr);
        self.out_gain_sm.set_time(8.0, self.sr);
        self.mix_sm.set_time(8.0, self.sr);
        self.dc_l.set_sample_rate(self.sr);
        self.dc_r.set_sample_rate(self.sr);
        self.update_tone_stack();
    }

    fn reset(&mut self) {
        for slot in &mut self.builtins {
            slot.left.reset();
            slot.right.reset();
        }
        if let Some(ext) = &mut self.external {
            ext.left.reset();
            ext.right.reset();
        }
        self.dc_l.reset();
        self.dc_r.reset();
        self.tone_l.reset();
        self.tone_r.reset();
    }

    fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        if self.bypassed {
            return;
        }
        let total = left.len().min(right.len());
        let mut offset = 0;

        while offset < total {
            let n = (total - offset).min(PROCESS_CHUNK);

            for i in 0..n {
                let g_in = self.in_gain_sm.next();
                let dl = left[offset + i];
                let dr = right[offset + i];
                self.dry_l[i] = dl;
                self.dry_r[i] = dr;
                self.in_l[i] = dl * g_in;
                self.in_r[i] = dr * g_in;
            }

            {
                let slot = if self.active_slot >= NUM_BUILTINS && self.external.is_some() {
                    self.external.as_mut().unwrap()
                } else {
                    let idx = self.active_slot.min(NUM_BUILTINS - 1);
                    &mut self.builtins[idx]
                };
                slot.left.process_block(&self.in_l[..n], &mut self.out_l[..n]);
                slot.right
                    .process_block(&self.in_r[..n], &mut self.out_r[..n]);
            }

            for i in 0..n {
                let g_out = self.out_gain_sm.next();
                let mix = self.mix_sm.next();

                let wl = self.tone_l.tick(self.dc_l.tick(self.out_l[i])) * g_out;
                let wr = self.tone_r.tick(self.dc_r.tick(self.out_r[i])) * g_out;

                let out_l = flush_denormal(self.dry_l[i] * (1.0 - mix) + wl * mix);
                let out_r = flush_denormal(self.dry_r[i] * (1.0 - mix) + wr * mix);
                // High-headroom safety ceiling prevents biquad slam spikes while transparent below +/-4.0
                left[offset + i] = 8.0 * crate::dsp::fast_tanh(out_l * 0.125);
                right[offset + i] = 8.0 * crate::dsp::fast_tanh(out_r * 0.125);
            }

            offset += n;
        }
    }

    fn bypassed(&self) -> bool {
        self.bypassed
    }

    fn set_bypassed(&mut self, bypassed: bool) {
        self.bypassed = bypassed;
    }
}

/// Voicing parameters for synthesizing compact factory WaveNet amp captures.
struct BuiltinVoicing {
    name: &'static str,
    drive: f32,
    asymmetry: f32,
    presence: f32,
    low_weight: f32,
    head_scale: f32,
    activation: Activation,
    gated: bool,
}

fn build_factory_captures(sr: f32) -> Vec<LoadedSlot> {
    const VOICINGS: [BuiltinVoicing; NUM_BUILTINS] = [
        BuiltinVoicing {
            name: "Clean Boutique",
            drive: 1.15,
            asymmetry: 0.04,
            presence: 0.22,
            low_weight: 0.18,
            head_scale: 0.58,
            activation: Activation::Tanh,
            gated: false,
        },
        BuiltinVoicing {
            name: "Edge of Breakup",
            drive: 2.35,
            asymmetry: 0.12,
            presence: 0.28,
            low_weight: 0.16,
            head_scale: 0.44,
            activation: Activation::Tanh,
            gated: false,
        },
        BuiltinVoicing {
            name: "British Crunch",
            drive: 4.2,
            asymmetry: 0.16,
            presence: 0.35,
            low_weight: 0.10,
            head_scale: 0.36,
            activation: Activation::Tanh,
            gated: true,
        },
        BuiltinVoicing {
            name: "Modern High-Gain",
            drive: 7.5,
            asymmetry: 0.10,
            presence: 0.42,
            low_weight: 0.06,
            head_scale: 0.32,
            activation: Activation::FastTanh,
            gated: true,
        },
        BuiltinVoicing {
            name: "Bass SVT",
            drive: 2.6,
            asymmetry: 0.09,
            presence: 0.08,
            low_weight: 0.48,
            head_scale: 0.46,
            activation: Activation::Tanh,
            gated: false,
        },
    ];

    VOICINGS
        .iter()
        .map(|v| {
            let mut wn = synthesize_voiced_wavenet(v);
            wn.prewarm();
            let left = NeuralEngine::WaveNet(wn);
            let right = left.clone();
            LoadedSlot {
                left,
                right,
                info: ModelInfo {
                    name: v.name.to_string(),
                    format: ModelFormat::BuiltInCapture,
                    sample_rate: sr,
                    input_level_dbu: DEFAULT_CALIBRATION_DBU,
                    output_level_dbu: DEFAULT_CALIBRATION_DBU,
                },
            }
        })
        .collect()
}

/// Build a real compact 2-layer causal WaveNet with musically voiced tube-stage weights.
fn synthesize_voiced_wavenet(v: &BuiltinVoicing) -> WaveNet {
    let channels = 4usize;
    let bottleneck = 4usize;
    let kernel_size = 3usize;
    let dilations = vec![1usize, 2usize];
    let z_ch = if v.gated { bottleneck * 2 } else { bottleneck };

    let mut weights = Vec::new();

    // 1. rechannel (4 x 1): split into clean/warm/bite/sub-harmonic paths
    weights.extend_from_slice(&[
        v.drive * 0.65,
        -v.drive * 0.55,
        v.drive * (0.45 + v.presence),
        v.drive * (0.35 + v.low_weight),
    ]);

    // 2. Layers
    for (layer_idx, &_dil) in dilations.iter().enumerate() {
        let stage_gain = if layer_idx == 0 { 0.45 } else { 0.65 };

        // conv weights: [z_ch][channels][kernel_size]
        for oc in 0..z_ch {
            let is_gate = v.gated && oc >= bottleneck;
            let ch_target = oc % channels;
            for ic in 0..channels {
                if ic == ch_target {
                    if is_gate {
                        // Gate path responds smoothly to signal envelope/level
                        weights.extend_from_slice(&[0.12, 0.20, 0.25]);
                    } else if ch_target == 2 {
                        // Presence / high-pass-leaning tap
                        weights.extend_from_slice(&[
                            -0.25 * v.presence,
                            -0.10 * v.presence,
                            stage_gain * (0.7 + v.presence),
                        ]);
                    } else if ch_target == 3 {
                        // Warm low-pass-leaning tap
                        weights.extend_from_slice(&[
                            stage_gain * (0.30 + v.low_weight * 0.4),
                            stage_gain * (0.35 + v.low_weight * 0.4),
                            stage_gain * (0.35 + v.low_weight * 0.2),
                        ]);
                    } else {
                        // Primary tube gain stage
                        weights.extend_from_slice(&[
                            stage_gain * 0.15,
                            stage_gain * 0.25,
                            stage_gain * 0.65,
                        ]);
                    }
                } else {
                    // Subtle inter-channel harmonic coupling
                    let c = if (ic + oc) % 2 == 0 { 0.04 } else { -0.03 };
                    weights.extend_from_slice(&[0.0, c * 0.5, c]);
                }
            }
        }

        // conv bias: [z_ch] (asymmetry creates even-order tube harmonics)
        for oc in 0..z_ch {
            if v.gated && oc >= bottleneck {
                weights.push(0.85); // open gate bias
            } else {
                let sign = if oc % 2 == 0 { 1.0 } else { -0.65 };
                weights.push(v.asymmetry * sign);
            }
        }

        // input_mixin: [z_ch][1]
        for oc in 0..z_ch {
            if v.gated && oc >= bottleneck {
                weights.push(0.25 * v.drive.min(3.0));
            } else {
                let sign = if oc == 1 { -1.0 } else { 1.0 };
                weights.push(sign * v.drive * (0.28 + 0.06 * (oc as f32)));
            }
        }

        // 1x1 residual: [channels][bottleneck] + [channels] bias
        for oc in 0..channels {
            for ic in 0..bottleneck {
                if oc == ic {
                    weights.push(0.25);
                } else {
                    weights.push(0.0);
                }
            }
        }
        for _ in 0..channels {
            weights.push(0.0);
        }
    }

    // 3. head_rechannel: [1][bottleneck] + bias
    weights.extend_from_slice(&[0.45, -0.35, 0.25 + v.presence * 0.35, 0.25 + v.low_weight * 0.4]);
    weights.push(0.0);

    // 4. head_scale
    weights.push(v.head_scale);

    let cfg = WaveNetConfig {
        layers: vec![LayerArrayConfig {
            input_size: 1,
            condition_size: 1,
            head_size: 1,
            channels,
            bottleneck,
            kernel_size,
            dilations,
            activation: v.activation,
            gated: v.gated,
            head_bias: true,
        }],
        head_scale: v.head_scale,
    };

    WaveNet::from_config_and_weights(cfg, &weights).expect("valid builtin WaveNet")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_builtin_captures_produce_clean_musical_output() {
        let mut amp = NeuralAmpProcessor::new(48_000.0);
        for slot in 0..NUM_BUILTINS {
            amp.set_control("model", slot as f32 / (NUM_BUILTINS as f32));
            let info = amp.model_info();
            assert_eq!(info.format, ModelFormat::BuiltInCapture);

            let mut l: Vec<f32> = (0..256)
                .map(|i| (2.0 * core::f32::consts::PI * 220.0 * i as f32 / 48_000.0).sin() * 0.35)
                .collect();
            let mut r = l.clone();
            amp.process(&mut l, &mut r);

            assert!(l.iter().all(|v| v.is_finite()));
            assert!(r.iter().all(|v| v.is_finite()));
            let rms = (l.iter().map(|v| v * v).sum::<f32>() / l.len() as f32).sqrt();
            assert!(
                rms > 0.02 && rms < 2.5,
                "Slot {} ({}) unexpected RMS {}",
                slot,
                amp.model_info().name,
                rms
            );
        }
    }

    #[test]
    fn auto_detect_and_load_aidax_model() {
        let mut amp = NeuralAmpProcessor::new(48_000.0);
        let aidax_json = r#"{
            "name": "Test AIDA-X GRU",
            "model_data": {
                "unit_type": "GRU",
                "input_size": 1,
                "hidden_size": 2,
                "num_layers": 1,
                "skip": 1
            },
            "state_dict": {
                "rec.weight_ih_l0": [[0.2], [-0.2], [0.3], [0.1], [0.5], [-0.4]],
                "rec.weight_hh_l0": [[0.1, 0.0], [0.0, 0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1], [-0.1, 0.1]],
                "rec.bias_ih_l0": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
                "rec.bias_hh_l0": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
                "lin.weight": [[0.35, -0.35]],
                "lin.bias": [0.0]
            }
        }"#;

        let info = amp.load_model_json(aidax_json).expect("load aidax");
        assert_eq!(info.format, ModelFormat::AidaXRnn);
        assert_eq!(info.name, "Test AIDA-X GRU");
        assert_eq!(amp.model_info().format, ModelFormat::AidaXRnn);

        let mut l = vec![0.4f32; 128];
        let mut r = vec![-0.4f32; 128];
        amp.process(&mut l, &mut r);
        assert!(l.iter().all(|v| v.is_finite()));
        assert!(l[127].abs() > 0.1);
        assert!(r[127].abs() > 0.1);
    }
}
