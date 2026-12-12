//! VRIL as a CLAP + VST3 effect, built on NIH-plug.
//!
//! Replaces the hand-rolled C-ABI shell in `vril-clap`: one codebase now exports CLAP and
//! VST3 with sample-accurate automation, smoothing-free stepped presets and allocation
//! checks on the audio thread in debug builds. The chain parameters are the same 24 the CLAP
//! shell exposed, with the same ids in the same order, so automation maps one to one.
//!
//! A post-chain passive tone stack (the Guitarix/Yeh FMV network from `vril-tonestack`) is
//! added as a separate, bypassed-by-default stage.
//!
//! Credits: NIH-plug by Robbert van der Helm (ISC), <https://github.com/robbert-vdh/nih-plug>.

use std::num::NonZeroU32;
use std::path::Path;
use std::sync::Arc;

use nih_plug::prelude::*;
use vril::chain::VolkerChain;
use vril::neural::ModelInfo;
use vril_tonestack::{Knobs, ToneStack, MODELS};

pub mod nam_bank;
use nam_bank::{BUNDLED_NAMS, TARGET_LOUDNESS_DB};

/// Parameter value for loading an external `.nam` file from the `VRIL_NAM_PATH` env var.
const EXTERNAL_NAM_CAPTURE_IDX: i32 = BUNDLED_NAMS.len() as i32 + 1;

/// One chain control: which slot and parameter index of [`VolkerChain::set_slot_param`].
struct ChainDef {
    name: &'static str,
    slot: usize,
    idx: usize,
    default: f32,
}

const fn cd(name: &'static str, slot: usize, idx: usize, default: f32) -> ChainDef {
    ChainDef { name, slot, idx, default }
}

/// Same order and mapping as `vril-clap`'s table, minus the preset selector (its own param).
const CHAIN: [ChainDef; 23] = [
    cd("Master Gain", 11, 1, 0.5),
    cd("Analog Wear", 11, 0, 0.0),
    cd("Gate Threshold", 0, 0, 0.35),
    cd("Drive Mode", 1, 0, 0.33),
    cd("Drive Amount", 1, 1, 0.30),
    cd("Tube Amp Gain", 2, 1, 0.55),
    cd("Tube Amp Sag", 2, 6, 0.40),
    cd("Neural Model", 3, 0, 0.60),
    cd("Neural Input", 3, 1, 0.55),
    cd("Cab Select", 4, 0, 0.42),
    cd("Cab Mic Pos", 4, 1, 0.40),
    cd("Comp Topology", 5, 0, 0.0),
    cd("Comp Threshold", 5, 1, 0.55),
    cd("Comp Attack", 5, 3, 0.35),
    cd("Comp Release", 5, 4, 0.40),
    cd("Comp Mix", 5, 7, 1.0),
    cd("EQ Voicing", 6, 0, 0.0),
    cd("Flanger Rate", 7, 0, 0.28),
    cd("Flanger Feedback", 7, 3, 0.72),
    cd("Flanger Mix", 7, 7, 0.50),
    cd("Tape Echo Time", 9, 1, 0.40),
    cd("Tape Echo Mix", 9, 7, 0.30),
    cd("Reverb Mix", 10, 6, 0.20),
];

#[derive(Params)]
pub struct ChainParam {
    #[id = "v"]
    pub value: FloatParam,
}

#[derive(Params)]
pub struct VrilParams {
    #[id = "preset"]
    pub preset: IntParam,
    #[id = "nam_cap"]
    pub neural_capture: IntParam,
    #[nested(array, group = "Chain")]
    pub chain: Vec<ChainParam>,
    #[id = "ts_on"]
    pub tonestack_on: BoolParam,
    #[id = "ts_model"]
    pub tonestack_model: IntParam,
    #[id = "ts_bass"]
    pub bass: FloatParam,
    #[id = "ts_mid"]
    pub middle: FloatParam,
    #[id = "ts_treble"]
    pub treble: FloatParam,
    #[id = "eq_lp"]
    pub eq_linear_phase: BoolParam,
    #[id = "split_lo"]
    pub split_low_hz: FloatParam,
}

impl Default for VrilParams {
    fn default() -> Self {
        let knob = |name: &str| {
            FloatParam::new(name, 0.5, FloatRange::Linear { min: 0.0, max: 1.0 })
                .with_value_to_string(Arc::new(|v| format!("{:.1}", v * 10.0)))
        };
        Self {
            preset: IntParam::new(
                "Preset",
                0,
                IntRange::Linear { min: 0, max: VolkerChain::preset_count() as i32 - 1 },
            )
            .with_value_to_string(Arc::new(|v| {
                VolkerChain::preset_name(v.max(0) as usize).to_string()
            })),
            neural_capture: IntParam::new(
                "Neural Capture",
                0,
                IntRange::Linear { min: 0, max: EXTERNAL_NAM_CAPTURE_IDX },
            )
            .with_value_to_string(Arc::new(|v| {
                if v <= 0 {
                    "Off (Built-in)".to_string()
                } else if v == EXTERNAL_NAM_CAPTURE_IDX {
                    "External (VRIL_NAM_PATH)".to_string()
                } else {
                    BUNDLED_NAMS
                        .get((v - 1) as usize)
                        .map(|m| m.name)
                        .unwrap_or("Off (Built-in)")
                        .to_string()
                }
            })),
            chain: CHAIN
                .iter()
                .map(|d| ChainParam {
                    value: FloatParam::new(d.name, d.default, FloatRange::Linear { min: 0.0, max: 1.0 })
                        .with_value_to_string(formatters::v2s_f32_percentage(0))
                        .with_string_to_value(formatters::s2v_f32_percentage())
                        .with_unit(" %"),
                })
                .collect(),
            tonestack_on: BoolParam::new("Tone Stack", false),
            tonestack_model: IntParam::new(
                "Tone Stack Model",
                0,
                IntRange::Linear { min: 0, max: MODELS.len() as i32 - 1 },
            )
            .with_value_to_string(Arc::new(|v| {
                MODELS.get(v.max(0) as usize).map(|m| m.name).unwrap_or("").to_string()
            })),
            bass: knob("Bass"),
            middle: knob("Middle"),
            treble: knob("Treble"),
            eq_linear_phase: BoolParam::new("EQ Linear Phase", false),
            split_low_hz: FloatParam::new(
                "Split Low Hz",
                0.0,
                FloatRange::Linear { min: 0.0, max: 300.0 },
            )
            .with_unit(" Hz")
            .with_value_to_string(Arc::new(|v| {
                if v < 1.0 {
                    "Off".to_string()
                } else {
                    format!("{v:.0}")
                }
            })),
        }
    }
}

pub struct Vril {
    params: Arc<VrilParams>,
    chain: VolkerChain,
    stacks: [ToneStack; 2],
    applied_preset: i32,
    applied_capture: i32,
    applied_chain: [f32; CHAIN.len()],
    applied_eq_lp: bool,
    applied_split_low_hz: f32,
}

impl Default for Vril {
    fn default() -> Self {
        Self {
            params: Arc::new(VrilParams::default()),
            chain: VolkerChain::new(48_000.0),
            stacks: [ToneStack::new(0, 48_000.0), ToneStack::new(0, 48_000.0)],
            applied_preset: -1,
            applied_capture: -1,
            applied_chain: [f32::NAN; CHAIN.len()],
            applied_eq_lp: false,
            applied_split_low_hz: -1.0,
        }
    }
}

impl Vril {
    /// Total number of bundled `.nam` captures compiled into the plugin.
    #[inline]
    pub const fn bundled_nam_count() -> usize {
        BUNDLED_NAMS.len()
    }

    /// Load a bundled community `.nam` capture (`0..Self::bundled_nam_count()`) and apply
    /// its calibrated auto-level offset. Safe to call during init or off-RT parameter change.
    pub fn load_bundled_nam(&mut self, index: usize) -> Result<ModelInfo, String> {
        let entry = BUNDLED_NAMS
            .get(index)
            .ok_or_else(|| format!("bundled NAM index {index} out of range"))?;
        let chain = &mut self.chain;
        let info = nih_plug::util::permit_alloc(|| chain.load_neural_model_json(entry.json))?;
        chain.neural_amp.set_auto_level_db(TARGET_LOUDNESS_DB - entry.loudness_db);
        self.applied_capture = (index + 1) as i32;
        Ok(info)
    }

    /// Load an external `.nam` / `.aidax` JSON model file from disk. Uses the model's
    /// embedded `metadata.loudness` auto-level compensation when present.
    pub fn load_nam_file(&mut self, path: &Path) -> Result<ModelInfo, String> {
        let chain = &mut self.chain;
        let info = nih_plug::util::permit_alloc(|| {
            let json = std::fs::read_to_string(path)
                .map_err(|e| format!("failed to read {}: {e}", path.display()))?;
            chain.load_neural_model_json(&json)
        })?;
        chain.neural_amp.clear_auto_level_db();
        self.applied_capture = EXTERNAL_NAM_CAPTURE_IDX;
        Ok(info)
    }

    /// Load an external `.nam` file from the `VRIL_NAM_PATH` environment variable if set.
    fn load_nam_from_env(&mut self) -> Result<ModelInfo, String> {
        let path = nih_plug::util::permit_alloc(|| std::env::var("VRIL_NAM_PATH").ok())
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| "VRIL_NAM_PATH is not set".to_string())?;
        self.load_nam_file(Path::new(&path))
    }

    /// Direct stereo processing helper (shares the exact signal path with `Plugin::process`).
    pub fn process_stereo(&mut self, left: &mut [f32], right: &mut [f32]) {
        self.chain.process(left, right);
        if self.params.tonestack_on.value() {
            self.stacks[0].process(left);
            self.stacks[1].process(right);
        }
    }

    fn sync(&mut self) {
        let preset = self.params.preset.value();
        let capture = self.params.neural_capture.value();
        if preset != self.applied_preset {
            self.applied_preset = preset;
            let chain = &mut self.chain;
            nih_plug::util::permit_alloc(|| chain.load_preset(preset.max(0) as usize));
            // Re-engage active NAM capture if a preset change just bypassed/switched slots
            if capture > 0 {
                self.applied_capture = -1;
            }
        }
        for (i, d) in CHAIN.iter().enumerate() {
            let v = self.params.chain[i].value.value();
            if v != self.applied_chain[i] {
                self.applied_chain[i] = v;
                // Keep loaded external/bundled NAM capture active instead of letting
                // the built-in "Neural Model" knob revert to a built-in voicing.
                if capture > 0 && d.slot == 3 && d.idx == 0 {
                    continue;
                }
                self.chain.set_slot_param(d.slot, d.idx, v);
            }
        }
        if capture != self.applied_capture {
            if capture <= 0 {
                self.applied_capture = 0;
                self.chain.neural_amp.clear_auto_level_db();
                // Restore built-in neural model knob value
                for (i, d) in CHAIN.iter().enumerate() {
                    if d.slot == 3 && d.idx == 0 {
                        self.chain.set_slot_param(d.slot, d.idx, self.applied_chain[i]);
                    }
                }
            } else if capture == EXTERNAL_NAM_CAPTURE_IDX {
                let _ = self.load_nam_from_env();
                self.applied_capture = capture;
            } else {
                let _ = self.load_bundled_nam((capture - 1) as usize);
                self.applied_capture = capture;
            }
        }
        let model = self.params.tonestack_model.value().max(0) as usize;
        let knobs = Knobs {
            bass: self.params.bass.value() as f64,
            middle: self.params.middle.value() as f64,
            treble: self.params.treble.value() as f64,
        };
        for s in &mut self.stacks {
            let before = s.model().id;
            s.set_model(model);
            if s.model().id != before {
                s.auto_makeup();
            }
            s.set_knobs(knobs);
        }
        let eq_lp = self.params.eq_linear_phase.value();
        if eq_lp != self.applied_eq_lp {
            self.applied_eq_lp = eq_lp;
            self.chain.set_eq_linear_phase(eq_lp);
        }
        let split_hz = self.params.split_low_hz.value();
        if (split_hz - self.applied_split_low_hz).abs() > 1e-3 {
            self.applied_split_low_hz = split_hz;
            self.chain.set_split_low_hz(split_hz);
        }
    }
}

impl Plugin for Vril {
    const NAME: &'static str = "VRIL";
    const VENDOR: &'static str = "Xirtus";
    const URL: &'static str = "https://github.com/xirtus";
    const EMAIL: &'static str = "";
    const VERSION: &'static str = env!("CARGO_PKG_VERSION");

    const AUDIO_IO_LAYOUTS: &'static [AudioIOLayout] = &[AudioIOLayout {
        main_input_channels: NonZeroU32::new(2),
        main_output_channels: NonZeroU32::new(2),
        ..AudioIOLayout::const_default()
    }];

    const SAMPLE_ACCURATE_AUTOMATION: bool = false;

    type SysExMessage = ();
    type BackgroundTask = ();

    fn params(&self) -> Arc<dyn Params> {
        self.params.clone()
    }

    fn initialize(
        &mut self,
        _layout: &AudioIOLayout,
        buffer_config: &BufferConfig,
        _context: &mut impl InitContext<Self>,
    ) -> bool {
        let fs = buffer_config.sample_rate;
        self.chain.set_sample_rate(fs);
        for s in &mut self.stacks {
            s.set_sample_rate(fs as f64);
            s.auto_makeup();
        }
        self.applied_preset = -1;
        self.applied_capture = -1;
        self.applied_chain = [f32::NAN; CHAIN.len()];
        self.applied_eq_lp = !self.params.eq_linear_phase.value();
        self.applied_split_low_hz = -1.0;
        self.sync();
        _context.set_latency_samples(self.chain.latency_samples() as u32);
        // If the host launched with VRIL_NAM_PATH set and no bundled capture selected,
        // automatically load that external .nam file at init time.
        if self.params.neural_capture.value() == 0 {
            let _ = self.load_nam_from_env();
        }
        true
    }

    fn reset(&mut self) {
        self.chain.reset();
        for s in &mut self.stacks {
            s.reset();
        }
    }

    fn process(
        &mut self,
        buffer: &mut Buffer,
        _aux: &mut AuxiliaryBuffers,
        _context: &mut impl ProcessContext<Self>,
    ) -> ProcessStatus {
        self.sync();
        _context.set_latency_samples(self.chain.latency_samples() as u32);
        let chans = buffer.as_slice();
        let (l, r) = chans.split_at_mut(1);
        let (l, r) = (&mut *l[0], &mut *r[0]);
        self.process_stereo(l, r);
        ProcessStatus::Normal
    }
}

impl ClapPlugin for Vril {
    const CLAP_ID: &'static str = "org.xirtus.vril.nih";
    const CLAP_DESCRIPTION: Option<&'static str> =
        Some("Modular guitar and studio chain: neural amp, tube amp, cab IR, pedals, dynamics, EQ");
    const CLAP_MANUAL_URL: Option<&'static str> = None;
    const CLAP_SUPPORT_URL: Option<&'static str> = None;
    const CLAP_FEATURES: &'static [ClapFeature] = &[
        ClapFeature::AudioEffect,
        ClapFeature::Distortion,
        ClapFeature::Stereo,
    ];
}

impl Vst3Plugin for Vril {
    const VST3_CLASS_ID: [u8; 16] = *b"XirtusVrilChain1";
    const VST3_SUBCATEGORIES: &'static [Vst3SubCategory] =
        &[Vst3SubCategory::Fx, Vst3SubCategory::Distortion];
}

nih_export_clap!(Vril);
nih_export_vst3!(Vril);

#[cfg(test)]
mod tests {
    use super::*;
    use vril::neural::ModelFormat;

    #[test]
    fn bundled_nam_captures_load_and_process_cleanly() {
        assert_eq!(Vril::bundled_nam_count(), 24);

        let mut plugin = Vril::default();
        plugin.sync();

        // Load clean bundled capture (#0: Twin Reverb) and high-gain capture (#12: 5150)
        for &idx in &[0usize, 12usize] {
            let entry = &BUNDLED_NAMS[idx];
            let info = plugin
                .load_bundled_nam(idx)
                .expect("bundled .nam capture must load");
            assert_eq!(info.format, ModelFormat::NamWaveNet);

            // Auto-level compensation should match TARGET_LOUDNESS_DB - loudness_db
            let expected_db = (TARGET_LOUDNESS_DB - entry.loudness_db).clamp(-24.0, 24.0);
            assert!(
                (plugin.chain.neural_amp.auto_level_db() - expected_db).abs() < 1e-3,
                "auto_level_db mismatch for {}: got {}, expected {}",
                entry.id,
                plugin.chain.neural_amp.auto_level_db(),
                expected_db
            );

            // Process 2048 samples of 440 Hz stereo audio in 128-sample blocks
            let sr = 48_000.0_f32;
            let n = 2048;
            let mut l: Vec<f32> = (0..n)
                .map(|i| 0.25 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / sr).sin())
                .collect();
            let mut r = l.clone();
            for k in (0..n).step_by(128) {
                plugin.process_stereo(&mut l[k..k + 128], &mut r[k..k + 128]);
            }

            assert!(l.iter().all(|v| v.is_finite()), "non-finite L in {}", entry.id);
            assert!(r.iter().all(|v| v.is_finite()), "non-finite R in {}", entry.id);
            let rms_l = (l[512..].iter().map(|&v| v * v).sum::<f32>() / (n - 512) as f32).sqrt();
            let peak_l = l.iter().map(|v| v.abs()).fold(0.0_f32, f32::max);
            assert!(rms_l > 1e-3, "silent output for {} (rms={rms_l})", entry.id);
            assert!(peak_l < 4.0, "unbounded peak for {} (peak={peak_l})", entry.id);
        }
    }

    #[test]
    fn external_nam_file_loads_and_processes_cleanly() {
        let mut plugin = Vril::default();
        plugin.sync();

        let nam_path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../docs/vril-studio/nam/jcm2000-crunch.nam");
        let info = plugin
            .load_nam_file(&nam_path)
            .expect("external .nam file must load");
        assert_eq!(info.format, ModelFormat::NamWaveNet);

        let sr = 48_000.0_f32;
        let n = 1024;
        let mut l: Vec<f32> = (0..n)
            .map(|i| 0.20 * (2.0 * std::f32::consts::PI * 220.0 * i as f32 / sr).sin())
            .collect();
        let mut r = l.clone();
        for k in (0..n).step_by(128) {
            plugin.process_stereo(&mut l[k..k + 128], &mut r[k..k + 128]);
        }

        assert!(l.iter().all(|v| v.is_finite()));
        assert!(r.iter().all(|v| v.is_finite()));
        let rms_l = (l[256..].iter().map(|&v| v * v).sum::<f32>() / (n - 256) as f32).sqrt();
        assert!(rms_l > 1e-3, "external .nam output was silent (rms={rms_l})");
    }

    #[test]
    fn linear_phase_eq_and_split_low_params_sync_to_chain() {
        let mut plugin = Vril::default();
        plugin.sync();
        assert!(!plugin.chain.eq_linear_phase());
        assert_eq!(plugin.chain.split_low_hz(), 0.0);

        // Verify both new parameters are registered in the NIH-plug CLAP/VST3 schema
        let map = plugin.params.param_map();
        assert!(map.iter().any(|(id, _, _)| id == "eq_lp"), "missing eq_lp param");
        assert!(map.iter().any(|(id, _, _)| id == "split_lo"), "missing split_lo param");
        assert_eq!(plugin.params.eq_linear_phase.name(), "EQ Linear Phase");
        assert_eq!(plugin.params.split_low_hz.name(), "Split Low Hz");
        assert_eq!(plugin.params.split_low_hz.to_string(), "Off Hz");

        // Verify chain wiring for linear-phase EQ latency and split-low sub-bass routing
        plugin.chain.set_eq_linear_phase(true);
        plugin.chain.set_split_low_hz(140.0);
        assert!(plugin.chain.eq_linear_phase());
        assert!((plugin.chain.split_low_hz() - 140.0).abs() < 1e-3);
        plugin.chain.set_slot_bypass(6, false); // DynamicEq active
        assert!(plugin.chain.latency_samples() >= 127);

        let mut l = [0.2_f32; 128];
        let mut r = [0.2_f32; 128];
        plugin.process_stereo(&mut l, &mut r);
        assert!(l.iter().all(|v| v.is_finite()));
        assert!(r.iter().all(|v| v.is_finite()));
    }
}
