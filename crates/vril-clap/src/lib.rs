//! Zero-dependency pure-Rust CLAP 1.2 stereo audio-effect plugin for VRIL.
//!
//! Exports `clap_entry` with `clap.audio-ports` (stereo in + stereo out, in-place capable),
//! `clap.params` (preset + key chain/amp/comp/flanger/echo/reverb/wear controls),
//! `clap.state` (binary state save/load), `clap.latency`, and `clap.tail`.

#![allow(non_camel_case_types)]

use core::ffi::{c_char, c_void, CStr};
use core::ptr;
use vril::chain::VolkerChain;
use vril::moan::VoicePreset;
use vril::restore::VoiceRack;

// ============================================================================
// Minimal CLAP 1.2 C ABI
// ============================================================================

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ClapVersion {
    pub major: u32,
    pub minor: u32,
    pub revision: u32,
}

pub const CLAP_VERSION: ClapVersion = ClapVersion {
    major: 1,
    minor: 2,
    revision: 0,
};

#[repr(C)]
pub struct ClapPluginEntry {
    pub clap_version: ClapVersion,
    pub init: extern "C" fn(plugin_path: *const c_char) -> bool,
    pub deinit: extern "C" fn(),
    pub get_factory: extern "C" fn(factory_id: *const c_char) -> *const c_void,
}

#[repr(C)]
pub struct ClapPluginDescriptor {
    pub clap_version: ClapVersion,
    pub id: *const c_char,
    pub name: *const c_char,
    pub vendor: *const c_char,
    pub url: *const c_char,
    pub manual_url: *const c_char,
    pub support_url: *const c_char,
    pub version: *const c_char,
    pub description: *const c_char,
    pub features: *const *const c_char,
}
unsafe impl Sync for ClapPluginDescriptor {}

#[repr(C)]
pub struct ClapHost {
    pub clap_version: ClapVersion,
    pub host_data: *mut c_void,
    pub name: *const c_char,
    pub vendor: *const c_char,
    pub url: *const c_char,
    pub version: *const c_char,
    pub get_extension: Option<extern "C" fn(*const ClapHost, *const c_char) -> *const c_void>,
    pub request_restart: Option<extern "C" fn(*const ClapHost)>,
    pub request_process: Option<extern "C" fn(*const ClapHost)>,
    pub request_callback: Option<extern "C" fn(*const ClapHost)>,
}

#[repr(C)]
pub struct ClapPluginFactory {
    pub get_plugin_count: extern "C" fn(*const ClapPluginFactory) -> u32,
    pub get_plugin_descriptor: extern "C" fn(*const ClapPluginFactory, u32) -> *const ClapPluginDescriptor,
    pub create_plugin: extern "C" fn(*const ClapPluginFactory, *const ClapHost, *const c_char) -> *const ClapPlugin,
}
unsafe impl Sync for ClapPluginFactory {}

#[repr(C)]
pub struct ClapAudioBuffer {
    pub data32: *mut *mut f32,
    pub data64: *mut *mut f64,
    pub channel_count: u32,
    pub latency: u32,
    pub constant_mask: u64,
}

#[repr(C)]
pub struct ClapEventHeader {
    pub size: u32,
    pub time: u32,
    pub space_id: u16,
    pub event_type: u16,
    pub flags: u32,
}

#[repr(C)]
pub struct ClapEventParamValue {
    pub header: ClapEventHeader,
    pub param_id: u32,
    pub cookie: *mut c_void,
    pub note_id: i32,
    pub port_index: i16,
    pub channel: i16,
    pub key: i16,
    pub value: f64,
}

#[repr(C)]
pub struct ClapEventTransport {
    pub header: ClapEventHeader,
    pub flags: u32,
    pub song_pos_beats: i64,
    pub song_pos_seconds: i64,
    pub tempo: f64,
    pub tempo_inc: f64,
    pub loop_start_beats: i64,
    pub loop_end_beats: i64,
    pub loop_start_seconds: i64,
    pub loop_end_seconds: i64,
    pub bar_start: i64,
    pub bar_number: i32,
    pub tsig_num: u16,
    pub tsig_denom: u16,
}

#[repr(C)]
pub struct ClapInputEvents {
    pub ctx: *mut c_void,
    pub size: extern "C" fn(*const ClapInputEvents) -> u32,
    pub get: extern "C" fn(*const ClapInputEvents, u32) -> *const ClapEventHeader,
}

#[repr(C)]
pub struct ClapOutputEvents {
    pub ctx: *mut c_void,
    pub try_push: extern "C" fn(*const ClapOutputEvents, *const ClapEventHeader) -> bool,
}

#[repr(C)]
pub struct ClapProcess {
    pub steady_time: i64,
    pub frames_count: u32,
    pub transport: *const ClapEventTransport,
    pub audio_inputs: *const ClapAudioBuffer,
    pub audio_outputs: *mut ClapAudioBuffer,
    pub audio_inputs_count: u32,
    pub audio_outputs_count: u32,
    pub in_events: *const ClapInputEvents,
    pub out_events: *const ClapOutputEvents,
}

#[repr(C)]
pub struct ClapPlugin {
    pub desc: *const ClapPluginDescriptor,
    pub plugin_data: *mut c_void,
    pub init: extern "C" fn(*const ClapPlugin) -> bool,
    pub destroy: extern "C" fn(*const ClapPlugin),
    pub activate: extern "C" fn(*const ClapPlugin, f64, u32, u32) -> bool,
    pub deactivate: extern "C" fn(*const ClapPlugin),
    pub start_processing: extern "C" fn(*const ClapPlugin) -> bool,
    pub stop_processing: extern "C" fn(*const ClapPlugin),
    pub reset: extern "C" fn(*const ClapPlugin),
    pub process: extern "C" fn(*const ClapPlugin, *const ClapProcess) -> i32,
    pub get_extension: extern "C" fn(*const ClapPlugin, *const c_char) -> *const c_void,
    pub on_main_thread: extern "C" fn(*const ClapPlugin),
}

// CLAP process status & transport flags
const CLAP_PROCESS_CONTINUE: i32 = 1;
const CLAP_CORE_EVENT_SPACE_ID: u16 = 0;
const CLAP_EVENT_PARAM_VALUE: u16 = 5;
pub const CLAP_TRANSPORT_HAS_TEMPO: u32 = 1 << 0;

// Audio Ports extension
const CLAP_AUDIO_PORT_IS_MAIN: u32 = 1 << 0;

#[repr(C)]
pub struct ClapAudioPortInfo {
    pub id: u32,
    pub name: [c_char; 256],
    pub flags: u32,
    pub channel_count: u32,
    pub port_type: *const c_char,
    pub in_place_pair: u32,
}

#[repr(C)]
pub struct ClapPluginAudioPorts {
    pub count: extern "C" fn(*const ClapPlugin, bool) -> u32,
    pub get: extern "C" fn(*const ClapPlugin, u32, bool, *mut ClapAudioPortInfo) -> bool,
}
unsafe impl Sync for ClapPluginAudioPorts {}

// Params extension
const CLAP_PARAM_IS_AUTOMATABLE: u32 = 1 << 1;
const CLAP_PARAM_IS_STEPPED: u32 = 1 << 0;

#[repr(C)]
pub struct ClapParamInfo {
    pub id: u32,
    pub flags: u32,
    pub cookie: *mut c_void,
    pub name: [c_char; 256],
    pub module: [c_char; 1024],
    pub min_value: f64,
    pub max_value: f64,
    pub default_value: f64,
}

#[repr(C)]
pub struct ClapPluginParams {
    pub count: extern "C" fn(*const ClapPlugin) -> u32,
    pub get_info: extern "C" fn(*const ClapPlugin, u32, *mut ClapParamInfo) -> bool,
    pub get_value: extern "C" fn(*const ClapPlugin, u32, *mut f64) -> bool,
    pub value_to_text: extern "C" fn(*const ClapPlugin, u32, f64, *mut c_char, u32) -> bool,
    pub text_to_value: extern "C" fn(*const ClapPlugin, u32, *const c_char, *mut f64) -> bool,
    pub flush: extern "C" fn(*const ClapPlugin, *const ClapInputEvents, *const ClapOutputEvents),
}
unsafe impl Sync for ClapPluginParams {}

// State extension
#[repr(C)]
pub struct ClapIStream {
    pub ctx: *mut c_void,
    pub read: extern "C" fn(*const ClapIStream, *mut c_void, u64) -> i64,
}

#[repr(C)]
pub struct ClapOStream {
    pub ctx: *mut c_void,
    pub write: extern "C" fn(*const ClapOStream, *const c_void, u64) -> i64,
}

#[repr(C)]
pub struct ClapPluginState {
    pub save: extern "C" fn(*const ClapPlugin, *const ClapOStream) -> bool,
    pub load: extern "C" fn(*const ClapPlugin, *const ClapIStream) -> bool,
}
unsafe impl Sync for ClapPluginState {}

// Latency extension (clap.latency)
#[repr(C)]
pub struct ClapPluginLatency {
    pub get: extern "C" fn(*const ClapPlugin) -> u32,
}
unsafe impl Sync for ClapPluginLatency {}

// Tail extension (clap.tail)
#[repr(C)]
pub struct ClapPluginTail {
    pub get: extern "C" fn(*const ClapPlugin) -> u32,
}
unsafe impl Sync for ClapPluginTail {}

// ============================================================================
// Parameter Table (24 key DAW-automatable macros)
// ============================================================================

struct ParamDef {
    name: &'static str,
    module: &'static str,
    slot: usize,
    param_idx: usize,
    default: f64,
    stepped: bool,
    max: f64,
}

const PARAM_COUNT: usize = 26;
const PARAMS: [ParamDef; PARAM_COUNT] = [
    ParamDef {
        name: "Preset",
        module: "Master",
        slot: 99,
        param_idx: 0,
        default: 0.0,
        stepped: true,
        max: (VolkerChain::preset_count() - 1) as f64,
    },
    ParamDef { name: "Master Gain", module: "Master", slot: 11, param_idx: 1, default: 0.5, stepped: false, max: 1.0 },
    ParamDef { name: "Analog Wear", module: "Master", slot: 11, param_idx: 0, default: 0.0, stepped: false, max: 1.0 },
    ParamDef { name: "Gate Threshold", module: "Gate", slot: 0, param_idx: 0, default: 0.35, stepped: false, max: 1.0 },
    ParamDef { name: "Drive Mode", module: "Pedal", slot: 1, param_idx: 0, default: 0.33, stepped: false, max: 1.0 },
    ParamDef { name: "Drive Amount", module: "Pedal", slot: 1, param_idx: 1, default: 0.30, stepped: false, max: 1.0 },
    ParamDef { name: "Tube Amp Gain", module: "Amp", slot: 2, param_idx: 1, default: 0.55, stepped: false, max: 1.0 },
    ParamDef { name: "Tube Amp Sag", module: "Amp", slot: 2, param_idx: 6, default: 0.40, stepped: false, max: 1.0 },
    ParamDef { name: "Neural Model", module: "Neural", slot: 3, param_idx: 0, default: 0.60, stepped: false, max: 1.0 },
    ParamDef { name: "Neural Input", module: "Neural", slot: 3, param_idx: 1, default: 0.55, stepped: false, max: 1.0 },
    ParamDef { name: "Cab Select", module: "Cab IR", slot: 4, param_idx: 0, default: 0.42, stepped: false, max: 1.0 },
    ParamDef { name: "Cab Mic Pos", module: "Cab IR", slot: 4, param_idx: 1, default: 0.40, stepped: false, max: 1.0 },
    ParamDef { name: "Comp Topology", module: "VM-COMP", slot: 5, param_idx: 0, default: 0.0, stepped: false, max: 1.0 },
    ParamDef { name: "Comp Threshold", module: "VM-COMP", slot: 5, param_idx: 1, default: 0.55, stepped: false, max: 1.0 },
    ParamDef { name: "Comp Attack", module: "VM-COMP", slot: 5, param_idx: 3, default: 0.35, stepped: false, max: 1.0 },
    ParamDef { name: "Comp Release", module: "VM-COMP", slot: 5, param_idx: 4, default: 0.40, stepped: false, max: 1.0 },
    ParamDef { name: "Comp Mix", module: "VM-COMP", slot: 5, param_idx: 7, default: 1.0, stepped: false, max: 1.0 },
    ParamDef { name: "EQ Voicing", module: "Pro-Q EQ", slot: 6, param_idx: 0, default: 0.0, stepped: false, max: 1.0 },
    ParamDef { name: "Flanger Rate", module: "Flanger", slot: 7, param_idx: 0, default: 0.28, stepped: false, max: 1.0 },
    ParamDef { name: "Flanger Feedback", module: "Flanger", slot: 7, param_idx: 3, default: 0.72, stepped: false, max: 1.0 },
    ParamDef { name: "Flanger Mix", module: "Flanger", slot: 7, param_idx: 7, default: 0.50, stepped: false, max: 1.0 },
    ParamDef { name: "Tape Echo Time", module: "Tape Echo", slot: 9, param_idx: 1, default: 0.40, stepped: false, max: 1.0 },
    ParamDef { name: "Tape Echo Mix", module: "Tape Echo", slot: 9, param_idx: 7, default: 0.30, stepped: false, max: 1.0 },
    ParamDef { name: "Reverb Mix", module: "Reverb", slot: 10, param_idx: 6, default: 0.20, stepped: false, max: 1.0 },
    ParamDef { name: "Voice Rack Enable", module: "Voice Rack", slot: 98, param_idx: 0, default: 0.0, stepped: true, max: 1.0 },
    ParamDef {
        name: "Voice Preset",
        module: "Voice Rack",
        slot: 98,
        param_idx: 1,
        default: 1.0,
        stepped: true,
        max: (VoicePreset::COUNT - 1) as f64,
    },
];

// ============================================================================
// Plugin Instance
// ============================================================================

struct VolkerInstance {
    chain: VolkerChain,
    voice_rack: VoiceRack,
    voice_rack_enabled: bool,
    voice_preset: VoicePreset,
    params: [f64; PARAM_COUNT],
    buf_l: Vec<f32>,
    buf_r: Vec<f32>,
}

impl VolkerInstance {
    fn new() -> Self {
        let mut params = [0.0; PARAM_COUNT];
        for (i, p) in PARAMS.iter().enumerate() {
            params[i] = p.default;
        }
        let voice_preset = VoicePreset::BroadcastPodcast;
        let mut voice_rack = VoiceRack::new(48000.0);
        voice_preset.apply_to(&mut voice_rack);
        Self {
            chain: VolkerChain::new(48000.0),
            voice_rack,
            voice_rack_enabled: false,
            voice_preset,
            params,
            buf_l: vec![0.0; 2048],
            buf_r: vec![0.0; 2048],
        }
    }

    fn apply_param(&mut self, id: u32, val: f64) {
        let idx = id as usize;
        if idx >= PARAM_COUNT {
            return;
        }
        let def = &PARAMS[idx];
        let clamped = val.clamp(0.0, def.max);
        self.params[idx] = clamped;
        if def.slot == 99 {
            self.chain.load_preset(clamped.round() as usize);
        } else if def.slot == 98 {
            match def.param_idx {
                0 => self.voice_rack_enabled = clamped >= 0.5,
                1 => {
                    self.voice_preset = VoicePreset::from_index(clamped.round() as usize);
                    self.voice_preset.apply_to(&mut self.voice_rack);
                }
                _ => {}
            }
        } else {
            self.chain.set_slot_param(def.slot, def.param_idx, clamped as f32);
        }
    }

    fn handle_events(&mut self, in_events: *const ClapInputEvents) {
        if in_events.is_null() {
            return;
        }
        unsafe {
            let evs = &*in_events;
            let count = (evs.size)(in_events);
            for i in 0..count {
                let hdr = (evs.get)(in_events, i);
                if hdr.is_null() {
                    continue;
                }
                let h = &*hdr;
                if h.space_id == CLAP_CORE_EVENT_SPACE_ID && h.event_type == CLAP_EVENT_PARAM_VALUE {
                    let pv = &*(hdr as *const ClapEventParamValue);
                    self.apply_param(pv.param_id, pv.value);
                }
            }
        }
    }
}

fn copy_cstr(dst: &mut [c_char], s: &str) {
    let bytes = s.as_bytes();
    let len = bytes.len().min(dst.len().saturating_sub(1));
    for i in 0..len {
        dst[i] = bytes[i] as c_char;
    }
    if !dst.is_empty() {
        dst[len] = 0;
    }
}

// ============================================================================
// CLAP Callbacks
// ============================================================================

extern "C" fn plugin_init(_plugin: *const ClapPlugin) -> bool {
    true
}

extern "C" fn plugin_destroy(plugin: *const ClapPlugin) {
    if !plugin.is_null() {
        unsafe {
            let p = Box::from_raw(plugin as *mut ClapPlugin);
            if !p.plugin_data.is_null() {
                let _ = Box::from_raw(p.plugin_data as *mut VolkerInstance);
            }
        }
    }
}

extern "C" fn plugin_activate(
    plugin: *const ClapPlugin,
    sample_rate: f64,
    _min_frames: u32,
    max_frames: u32,
) -> bool {
    unsafe {
        let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
        inst.chain.set_sample_rate(sample_rate as f32);
        inst.voice_rack = VoiceRack::new(sample_rate as f32);
        inst.voice_preset.apply_to(&mut inst.voice_rack);
        let cap = (max_frames as usize).max(256);
        if inst.buf_l.len() < cap {
            inst.buf_l.resize(cap, 0.0);
            inst.buf_r.resize(cap, 0.0);
        }
    }
    true
}

extern "C" fn plugin_deactivate(_plugin: *const ClapPlugin) {}
extern "C" fn plugin_start_processing(_plugin: *const ClapPlugin) -> bool {
    true
}
extern "C" fn plugin_stop_processing(_plugin: *const ClapPlugin) {}
extern "C" fn plugin_reset(plugin: *const ClapPlugin) {
    unsafe {
        let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
        inst.chain.reset();
        inst.voice_rack.reset();
    }
}
extern "C" fn plugin_on_main_thread(_plugin: *const ClapPlugin) {}

extern "C" fn plugin_process(plugin: *const ClapPlugin, process: *const ClapProcess) -> i32 {
    unsafe {
        let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
        let proc = &*process;
        if !proc.transport.is_null() {
            let transport = &*proc.transport;
            if (transport.flags & CLAP_TRANSPORT_HAS_TEMPO) != 0
                && transport.tempo.is_finite()
                && transport.tempo > 0.0
            {
                inst.chain.set_host_bpm(transport.tempo as f32);
            }
        }
        inst.handle_events(proc.in_events);

        let frames = proc.frames_count as usize;
        if frames == 0 || proc.audio_outputs_count == 0 || proc.audio_outputs.is_null() {
            return CLAP_PROCESS_CONTINUE;
        }
        let n = frames.min(inst.buf_l.len());

        // Copy input audio (or silence if no input connected)
        if proc.audio_inputs_count > 0 && !proc.audio_inputs.is_null() {
            let in_bus = &*proc.audio_inputs;
            if !in_bus.data32.is_null() && in_bus.channel_count >= 1 {
                let in_l = *in_bus.data32;
                let in_r = if in_bus.channel_count >= 2 {
                    *in_bus.data32.add(1)
                } else {
                    in_l
                };
                if !in_l.is_null() {
                    ptr::copy_nonoverlapping(in_l, inst.buf_l.as_mut_ptr(), n);
                } else {
                    inst.buf_l[..n].fill(0.0);
                }
                if !in_r.is_null() {
                    ptr::copy_nonoverlapping(in_r, inst.buf_r.as_mut_ptr(), n);
                } else {
                    inst.buf_r[..n].fill(0.0);
                }
            } else {
                inst.buf_l[..n].fill(0.0);
                inst.buf_r[..n].fill(0.0);
            }
        } else {
            inst.buf_l[..n].fill(0.0);
            inst.buf_r[..n].fill(0.0);
        }

        if inst.voice_rack_enabled {
            inst.voice_rack
                .process_pre(&mut inst.buf_l[..n], &mut inst.buf_r[..n]);
        }
        inst.chain.process(&mut inst.buf_l[..n], &mut inst.buf_r[..n]);
        if inst.voice_rack_enabled {
            inst.voice_rack
                .process_post(&mut inst.buf_l[..n], &mut inst.buf_r[..n]);
        }

        let out_bus = &*proc.audio_outputs;
        if !out_bus.data32.is_null() && out_bus.channel_count >= 1 {
            let out_l = *out_bus.data32;
            if !out_l.is_null() {
                ptr::copy_nonoverlapping(inst.buf_l.as_ptr(), out_l, n);
            }
            if out_bus.channel_count >= 2 {
                let out_r = *out_bus.data32.add(1);
                if !out_r.is_null() {
                    ptr::copy_nonoverlapping(inst.buf_r.as_ptr(), out_r, n);
                }
            }
        }
    }
    CLAP_PROCESS_CONTINUE
}

// Audio ports callbacks
extern "C" fn audio_ports_count(_plugin: *const ClapPlugin, _is_input: bool) -> u32 {
    1
}

extern "C" fn audio_ports_get(
    _plugin: *const ClapPlugin,
    index: u32,
    is_input: bool,
    info: *mut ClapAudioPortInfo,
) -> bool {
    if index != 0 || info.is_null() {
        return false;
    }
    unsafe {
        let out = &mut *info;
        out.id = 0;
        copy_cstr(&mut out.name, if is_input { "Stereo In" } else { "Stereo Out" });
        out.flags = CLAP_AUDIO_PORT_IS_MAIN;
        out.channel_count = 2;
        out.port_type = c"stereo".as_ptr();
        out.in_place_pair = 0;
    }
    true
}

static AUDIO_PORTS_EXT: ClapPluginAudioPorts = ClapPluginAudioPorts {
    count: audio_ports_count,
    get: audio_ports_get,
};

// Params callbacks
extern "C" fn params_count(_plugin: *const ClapPlugin) -> u32 {
    PARAM_COUNT as u32
}

extern "C" fn params_get_info(
    _plugin: *const ClapPlugin,
    param_index: u32,
    info: *mut ClapParamInfo,
) -> bool {
    let idx = param_index as usize;
    if idx >= PARAM_COUNT || info.is_null() {
        return false;
    }
    let def = &PARAMS[idx];
    unsafe {
        let out = &mut *info;
        out.id = param_index;
        out.flags = CLAP_PARAM_IS_AUTOMATABLE | if def.stepped { CLAP_PARAM_IS_STEPPED } else { 0 };
        out.cookie = ptr::null_mut();
        copy_cstr(&mut out.name, def.name);
        copy_cstr(&mut out.module, def.module);
        out.min_value = 0.0;
        out.max_value = def.max;
        out.default_value = def.default;
    }
    true
}

extern "C" fn params_get_value(
    plugin: *const ClapPlugin,
    param_id: u32,
    out_value: *mut f64,
) -> bool {
    let idx = param_id as usize;
    if idx >= PARAM_COUNT || out_value.is_null() {
        return false;
    }
    unsafe {
        let inst = &*((*plugin).plugin_data as *const VolkerInstance);
        *out_value = inst.params[idx];
    }
    true
}

extern "C" fn params_value_to_text(
    _plugin: *const ClapPlugin,
    param_id: u32,
    value: f64,
    out_buf: *mut c_char,
    out_cap: u32,
) -> bool {
    if out_buf.is_null() || out_cap == 0 {
        return false;
    }
    let text = if param_id == 0 {
        let p = (value.round() as usize).min(VolkerChain::preset_count() - 1);
        VolkerChain::preset_name(p).to_string()
    } else if param_id == 24 {
        if value >= 0.5 { "On".to_string() } else { "Off".to_string() }
    } else if param_id == 25 {
        VoicePreset::from_index(value.round() as usize).name().to_string()
    } else {
        format!("{:.1}%", value * 100.0)
    };
    let slice = unsafe { core::slice::from_raw_parts_mut(out_buf, out_cap as usize) };
    copy_cstr(slice, &text);
    true
}

extern "C" fn params_text_to_value(
    _plugin: *const ClapPlugin,
    param_id: u32,
    text: *const c_char,
    out_value: *mut f64,
) -> bool {
    if text.is_null() || out_value.is_null() {
        return false;
    }
    let s = unsafe { CStr::from_ptr(text) }.to_string_lossy();
    let trimmed = s.trim().trim_end_matches('%');
    if let Ok(v) = trimmed.parse::<f64>() {
        unsafe {
            *out_value = if param_id == 0 { v } else { v / 100.0 };
        }
        true
    } else {
        false
    }
}

extern "C" fn params_flush(
    plugin: *const ClapPlugin,
    in_events: *const ClapInputEvents,
    _out_events: *const ClapOutputEvents,
) {
    unsafe {
        let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
        inst.handle_events(in_events);
    }
}

static PARAMS_EXT: ClapPluginParams = ClapPluginParams {
    count: params_count,
    get_info: params_get_info,
    get_value: params_get_value,
    value_to_text: params_value_to_text,
    text_to_value: params_text_to_value,
    flush: params_flush,
};

// State callbacks
const STATE_MAGIC: [u8; 4] = *b"VLK1";

extern "C" fn state_save(plugin: *const ClapPlugin, stream: *const ClapOStream) -> bool {
    if stream.is_null() {
        return false;
    }
    unsafe {
        let inst = &*((*plugin).plugin_data as *const VolkerInstance);
        let mut bytes = Vec::with_capacity(4 + PARAM_COUNT * 8);
        bytes.extend_from_slice(&STATE_MAGIC);
        for &v in &inst.params {
            bytes.extend_from_slice(&v.to_le_bytes());
        }
        let s = &*stream;
        let written = (s.write)(stream, bytes.as_ptr() as *const c_void, bytes.len() as u64);
        written == bytes.len() as i64
    }
}

extern "C" fn state_load(plugin: *const ClapPlugin, stream: *const ClapIStream) -> bool {
    if stream.is_null() {
        return false;
    }
    let need = 4 + PARAM_COUNT * 8;
    let mut bytes = vec![0u8; need];
    unsafe {
        let s = &*stream;
        let read = (s.read)(stream, bytes.as_mut_ptr() as *mut c_void, need as u64);
        if read != need as i64 || bytes[..4] != STATE_MAGIC {
            return false;
        }
        let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
        for i in 0..PARAM_COUNT {
            let off = 4 + i * 8;
            let v = f64::from_le_bytes(bytes[off..off + 8].try_into().unwrap());
            inst.apply_param(i as u32, v);
        }
    }
    true
}

static STATE_EXT: ClapPluginState = ClapPluginState {
    save: state_save,
    load: state_load,
};

// Latency callback
extern "C" fn latency_get(plugin: *const ClapPlugin) -> u32 {
    if plugin.is_null() {
        return 0;
    }
    unsafe {
        let data = (*plugin).plugin_data;
        if data.is_null() {
            return 0;
        }
        let inst = &*(data as *const VolkerInstance);
        let mut lat = inst.chain.latency_samples();
        if inst.voice_rack_enabled {
            lat += inst.voice_rack.latency_samples();
        }
        lat as u32
    }
}

static LATENCY_EXT: ClapPluginLatency = ClapPluginLatency { get: latency_get };

// Tail callback
extern "C" fn tail_get(plugin: *const ClapPlugin) -> u32 {
    if plugin.is_null() {
        return 0;
    }
    unsafe {
        let data = (*plugin).plugin_data;
        if data.is_null() {
            return 0;
        }
        let inst = &*(data as *const VolkerInstance);
        inst.chain.tail_samples() as u32
    }
}

static TAIL_EXT: ClapPluginTail = ClapPluginTail { get: tail_get };

extern "C" fn plugin_get_extension(_plugin: *const ClapPlugin, id: *const c_char) -> *const c_void {
    if id.is_null() {
        return ptr::null();
    }
    let name = unsafe { CStr::from_ptr(id) }.to_bytes();
    match name {
        b"clap.audio-ports" => &AUDIO_PORTS_EXT as *const _ as *const c_void,
        b"clap.params" => &PARAMS_EXT as *const _ as *const c_void,
        b"clap.state" => &STATE_EXT as *const _ as *const c_void,
        b"clap.latency" => &LATENCY_EXT as *const _ as *const c_void,
        b"clap.tail" => &TAIL_EXT as *const _ as *const c_void,
        _ => ptr::null(),
    }
}

// ============================================================================
// Descriptor, Factory & Entry Point
// ============================================================================

#[allow(dead_code)]
struct SyncPtr(*const c_char);
unsafe impl Sync for SyncPtr {}

static FEATURES: [SyncPtr; 5] = [
    SyncPtr(c"audio-effect".as_ptr()),
    SyncPtr(c"multi-effects".as_ptr()),
    SyncPtr(c"compressor".as_ptr()),
    SyncPtr(c"equalizer".as_ptr()),
    SyncPtr(ptr::null()),
];

static DESCRIPTOR: ClapPluginDescriptor = ClapPluginDescriptor {
    clap_version: CLAP_VERSION,
    id: c"org.xirtus.vril".as_ptr(),
    name: c"VRIL".as_ptr(),
    vendor: c"Xirtus".as_ptr(),
    url: c"https://github.com/xirtus/Vril".as_ptr(),
    manual_url: c"https://github.com/xirtus/Vril".as_ptr(),
    support_url: c"https://github.com/xirtus/Vril".as_ptr(),
    version: c"0.1.0".as_ptr(),
    description: c"Modular Signal Chain, Neural Amp (.nam/.aidax), THR-II Amp Deck, IR Cab, Analog Pedalboard, VM-COMP & Pro-Q Dynamic EQ".as_ptr(),
    features: FEATURES.as_ptr() as *const *const c_char,
};

extern "C" fn factory_get_plugin_count(_factory: *const ClapPluginFactory) -> u32 {
    1
}

extern "C" fn factory_get_plugin_descriptor(
    _factory: *const ClapPluginFactory,
    index: u32,
) -> *const ClapPluginDescriptor {
    if index == 0 {
        &DESCRIPTOR
    } else {
        ptr::null()
    }
}

extern "C" fn factory_create_plugin(
    _factory: *const ClapPluginFactory,
    _host: *const ClapHost,
    plugin_id: *const c_char,
) -> *const ClapPlugin {
    if plugin_id.is_null() {
        return ptr::null();
    }
    let req = unsafe { CStr::from_ptr(plugin_id) }.to_bytes();
    if req != b"org.xirtus.vril" {
        return ptr::null();
    }
    let inst = Box::into_raw(Box::new(VolkerInstance::new()));
    let plugin = Box::new(ClapPlugin {
        desc: &DESCRIPTOR,
        plugin_data: inst as *mut c_void,
        init: plugin_init,
        destroy: plugin_destroy,
        activate: plugin_activate,
        deactivate: plugin_deactivate,
        start_processing: plugin_start_processing,
        stop_processing: plugin_stop_processing,
        reset: plugin_reset,
        process: plugin_process,
        get_extension: plugin_get_extension,
        on_main_thread: plugin_on_main_thread,
    });
    Box::into_raw(plugin)
}

static PLUGIN_FACTORY: ClapPluginFactory = ClapPluginFactory {
    get_plugin_count: factory_get_plugin_count,
    get_plugin_descriptor: factory_get_plugin_descriptor,
    create_plugin: factory_create_plugin,
};

extern "C" fn entry_init(_path: *const c_char) -> bool {
    true
}

extern "C" fn entry_deinit() {}

extern "C" fn entry_get_factory(factory_id: *const c_char) -> *const c_void {
    if factory_id.is_null() {
        return ptr::null();
    }
    let id = unsafe { CStr::from_ptr(factory_id) }.to_bytes();
    if id == b"clap.plugin-factory" {
        &PLUGIN_FACTORY as *const _ as *const c_void
    } else {
        ptr::null()
    }
}

#[no_mangle]
pub static clap_entry: ClapPluginEntry = ClapPluginEntry {
    clap_version: CLAP_VERSION,
    init: entry_init,
    deinit: entry_deinit,
    get_factory: entry_get_factory,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clap_host_lifecycle_and_audio_process() {
        assert!((clap_entry.init)(c"/tmp/VRIL.clap".as_ptr()));
        let factory = (clap_entry.get_factory)(c"clap.plugin-factory".as_ptr()) as *const ClapPluginFactory;
        assert!(!factory.is_null());

        unsafe {
            let f = &*factory;
            assert_eq!((f.get_plugin_count)(factory), 1);
            let desc = (f.get_plugin_descriptor)(factory, 0);
            assert!(!desc.is_null());
            let plugin = (f.create_plugin)(factory, ptr::null(), (*desc).id);
            assert!(!plugin.is_null());
            let p = &*plugin;
            assert!((p.init)(plugin));
            assert!((p.activate)(plugin, 48000.0, 64, 512));
            assert!((p.start_processing)(plugin));

            // Audio ports check
            let ap = (p.get_extension)(plugin, c"clap.audio-ports".as_ptr()) as *const ClapPluginAudioPorts;
            assert!(!ap.is_null());
            assert_eq!(((*ap).count)(plugin, true), 1);
            assert_eq!(((*ap).count)(plugin, false), 1);

            // Process 128 stereo frames
            let mut in_l = [0.25_f32; 128];
            let mut in_r = [-0.25_f32; 128];
            let mut out_l = [0.0_f32; 128];
            let mut out_r = [0.0_f32; 128];
            let mut in_ptrs = [in_l.as_mut_ptr(), in_r.as_mut_ptr()];
            let mut out_ptrs = [out_l.as_mut_ptr(), out_r.as_mut_ptr()];
            let in_bus = ClapAudioBuffer {
                data32: in_ptrs.as_mut_ptr(),
                data64: ptr::null_mut(),
                channel_count: 2,
                latency: 0,
                constant_mask: 0,
            };
            let mut out_bus = ClapAudioBuffer {
                data32: out_ptrs.as_mut_ptr(),
                data64: ptr::null_mut(),
                channel_count: 2,
                latency: 0,
                constant_mask: 0,
            };
            let transport = ClapEventTransport {
                header: ClapEventHeader {
                    size: core::mem::size_of::<ClapEventTransport>() as u32,
                    time: 0,
                    space_id: CLAP_CORE_EVENT_SPACE_ID,
                    event_type: 9, // CLAP_EVENT_TRANSPORT
                    flags: 0,
                },
                flags: CLAP_TRANSPORT_HAS_TEMPO,
                song_pos_beats: 0,
                song_pos_seconds: 0,
                tempo: 140.0,
                tempo_inc: 0.0,
                loop_start_beats: 0,
                loop_end_beats: 0,
                loop_start_seconds: 0,
                loop_end_seconds: 0,
                bar_start: 0,
                bar_number: 0,
                tsig_num: 4,
                tsig_denom: 4,
            };
            let proc = ClapProcess {
                steady_time: 0,
                frames_count: 128,
                transport: &transport,
                audio_inputs: &in_bus,
                audio_outputs: &mut out_bus,
                audio_inputs_count: 1,
                audio_outputs_count: 1,
                in_events: ptr::null(),
                out_events: ptr::null(),
            };
            assert_eq!((p.process)(plugin, &proc), CLAP_PROCESS_CONTINUE);
            assert!(out_l.iter().all(|x| x.is_finite()));
            assert!(out_r.iter().all(|x| x.is_finite()));

            // Verify host tempo sync from ClapEventTransport
            {
                let inst = &*((*plugin).plugin_data as *const VolkerInstance);
                assert_eq!(inst.chain.host_bpm(), 140.0);
            }

            // Params check
            let pm = (p.get_extension)(plugin, c"clap.params".as_ptr()) as *const ClapPluginParams;
            assert!(!pm.is_null());
            assert_eq!(((*pm).count)(plugin), PARAM_COUNT as u32);
            let mut val = -1.0;
            assert!(((*pm).get_value)(plugin, 1, &mut val));
            assert!((val - 0.5).abs() < 1e-6);

            // Latency extension check (0 when non-limiter/bypassed, lookahead samples when Limiter enabled)
            let lat_ext =
                (p.get_extension)(plugin, c"clap.latency".as_ptr()) as *const ClapPluginLatency;
            assert!(!lat_ext.is_null());
            assert_eq!(((*lat_ext).get)(plugin), 0);

            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.chain.set_slot_bypass(5, false);
                inst.apply_param(12, 1.0); // Comp Topology = Limiter
            }
            let lim_lat = ((*lat_ext).get)(plugin);
            assert!(lim_lat > 0, "Limiter mode should report non-zero lookahead latency");
            assert_eq!(lim_lat, (0.0015_f32 * 48000.0) as u32);

            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.chain.set_slot_bypass(5, true);
            }
            assert_eq!(((*lat_ext).get)(plugin), 0);

            // Tail extension check (reverb/delay tail length when space slots are active, 0 when bypassed)
            let tail_ext =
                (p.get_extension)(plugin, c"clap.tail".as_ptr()) as *const ClapPluginTail;
            assert!(!tail_ext.is_null());
            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.chain.set_slot_bypass(9, true);
                inst.chain.set_slot_bypass(10, true);
            }
            assert_eq!(((*tail_ext).get)(plugin), 0);

            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.chain.set_slot_bypass(10, false); // Enable Reverb
                inst.apply_param(23, 0.35); // Reverb Mix
            }
            let rev_tail = ((*tail_ext).get)(plugin);
            assert!(rev_tail > 0, "Active Reverb should report non-zero tail length");

            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.chain.set_slot_bypass(9, false); // Enable Tape Echo as well
                inst.apply_param(22, 0.40); // Tape Echo Mix
            }
            let combined_tail = ((*tail_ext).get)(plugin);
            assert!(
                combined_tail > rev_tail,
                "Active Tape Echo + Reverb should report longer tail ({combined_tail} > {rev_tail})"
            );

            (p.stop_processing)(plugin);
            (p.deactivate)(plugin);
            (p.destroy)(plugin);
        }
        (clap_entry.deinit)();
    }

    #[test]
    fn clap_voice_rack_audio_and_latency_reporting() {
        assert!((clap_entry.init)(c"/tmp/VRIL.clap".as_ptr()));
        let factory = (clap_entry.get_factory)(c"clap.plugin-factory".as_ptr()) as *const ClapPluginFactory;
        assert!(!factory.is_null());

        unsafe {
            let f = &*factory;
            let desc = (f.get_plugin_descriptor)(factory, 0);
            let plugin = (f.create_plugin)(factory, ptr::null(), (*desc).id);
            let p = &*plugin;
            assert!((p.init)(plugin));
            assert!((p.activate)(plugin, 48000.0, 64, 512));
            assert!((p.start_processing)(plugin));

            let lat_ext =
                (p.get_extension)(plugin, c"clap.latency".as_ptr()) as *const ClapPluginLatency;
            assert!(!lat_ext.is_null());
            assert_eq!(((*lat_ext).get)(plugin), 0);

            // Enable VoiceRack with BroadcastPodcast (De-Click + STFT Denoise + EBU R128)
            let expected_lat = {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.apply_param(25, 1.0); // BroadcastPodcast
                inst.apply_param(24, 1.0); // Enable VoiceRack
                inst.voice_rack.latency_samples() as u32
            };
            assert!(expected_lat >= 1024, "expected VoiceRack STFT/declick latency, got {expected_lat}");
            assert_eq!(((*lat_ext).get)(plugin), expected_lat);

            // Process multiple 128-frame stereo blocks with VoiceRack active
            let mut in_l = [0.0_f32; 128];
            let mut in_r = [0.0_f32; 128];
            let mut out_l = [0.0_f32; 128];
            let mut out_r = [0.0_f32; 128];
            for i in 0..128 {
                let s = 0.25 * (2.0 * core::f32::consts::PI * 300.0 * i as f32 / 48000.0).sin();
                in_l[i] = s;
                in_r[i] = s;
            }
            let mut in_ptrs = [in_l.as_mut_ptr(), in_r.as_mut_ptr()];
            let mut out_ptrs = [out_l.as_mut_ptr(), out_r.as_mut_ptr()];
            let in_bus = ClapAudioBuffer {
                data32: in_ptrs.as_mut_ptr(),
                data64: ptr::null_mut(),
                channel_count: 2,
                latency: 0,
                constant_mask: 0,
            };
            let mut out_bus = ClapAudioBuffer {
                data32: out_ptrs.as_mut_ptr(),
                data64: ptr::null_mut(),
                channel_count: 2,
                latency: 0,
                constant_mask: 0,
            };
            let proc = ClapProcess {
                steady_time: 0,
                frames_count: 128,
                transport: ptr::null(),
                audio_inputs: &in_bus,
                audio_outputs: &mut out_bus,
                audio_inputs_count: 1,
                audio_outputs_count: 1,
                in_events: ptr::null(),
                out_events: ptr::null(),
            };
            for _ in 0..8 {
                assert_eq!((p.process)(plugin, &proc), CLAP_PROCESS_CONTINUE);
                assert!(out_l.iter().all(|x| x.is_finite() && x.abs() < 4.0));
                assert!(out_r.iter().all(|x| x.is_finite() && x.abs() < 4.0));
            }

            // Switch to CleanDialogue (0 latency) and verify clap.latency drops to 0
            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.apply_param(25, 0.0); // CleanDialogue
            }
            assert_eq!(((*lat_ext).get)(plugin), 0);

            // Re-select StudioRestore (>0 latency), then disable VoiceRack -> 0 latency
            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.apply_param(25, 2.0); // StudioRestore
            }
            assert!(((*lat_ext).get)(plugin) >= 1024);
            {
                let inst = &mut *((*plugin).plugin_data as *mut VolkerInstance);
                inst.apply_param(24, 0.0); // Disable VoiceRack
            }
            assert_eq!(((*lat_ext).get)(plugin), 0);

            (p.stop_processing)(plugin);
            (p.deactivate)(plugin);
            (p.destroy)(plugin);
        }
        (clap_entry.deinit)();
    }
}
