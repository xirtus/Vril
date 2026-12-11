//! VRIL CLI — List modules & presets, process WAV files through any rig/NAM/IR, and benchmark CPU.

use std::env;
use std::fmt::Write as FmtWrite;
use std::fs;
use std::time::Instant;
use vril::chain::{SlotId, VolkerChain, NUM_SLOTS, PRESET_NAMES};
use vril::ir::parse_wav_bytes;
use vril::neural::json::{parse_json, JsonValue};
use vril::profiler::{
    analyze_stereo, auto_tune_to_profile, generate_test_signal, genre_target_curve,
    spectral_error_db, AudioProfile, BAND_FREQS,
};

fn write_wav_f32(path: &str, sr: u32, left: &[f32], right: &[f32]) -> Result<(), String> {
    let n = left.len().min(right.len());
    let data_bytes = (n * 2 * 4) as u32;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16_u32.to_le_bytes());
    out.extend_from_slice(&3_u16.to_le_bytes()); // IEEE float
    out.extend_from_slice(&2_u16.to_le_bytes()); // stereo
    out.extend_from_slice(&sr.to_le_bytes());
    out.extend_from_slice(&(sr * 8).to_le_bytes());
    out.extend_from_slice(&8_u16.to_le_bytes());
    out.extend_from_slice(&32_u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for i in 0..n {
        out.extend_from_slice(&left[i].to_le_bytes());
        out.extend_from_slice(&right[i].to_le_bytes());
    }
    fs::write(path, out).map_err(|e| e.to_string())
}

fn print_profile(label: &str, p: &AudioProfile) {
    println!("--- {label} ---");
    println!(
        "  RMS: {:6.2} dBFS | Peak: {:6.2} dBFS | Crest: {:5.2} dB | Comb Depth: {:5.2} dB",
        p.rms_db, p.peak_db, p.crest_db, p.comb_depth_db
    );
    let mean_db = p.band_db.iter().sum::<f32>() / 8.0;
    println!("  8-Band Spectrum (abs dB / rel dB):");
    for b in 0..8 {
        let freq = BAND_FREQS[b];
        let freq_lbl = if freq >= 1000.0 {
            format!("{:>4.1} kHz", freq / 1000.0)
        } else {
            format!("{:>5.0} Hz", freq)
        };
        println!(
            "    B{b} ({freq_lbl}): {:6.2} dB  ({:+5.2} dB rel)",
            p.band_db[b],
            p.band_db[b] - mean_db
        );
    }
}

fn render_chain(chain: &mut VolkerChain, dry_l: &[f32], dry_r: &[f32]) -> (Vec<f32>, Vec<f32>) {
    let mut l = dry_l.to_vec();
    let mut r = dry_r.to_vec();
    chain.reset();
    let block = 128;
    let mut pos = 0;
    while pos < l.len() {
        let end = (pos + block).min(l.len());
        chain.process(&mut l[pos..end], &mut r[pos..end]);
        pos = end;
    }
    (l, r)
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn json_f32(v: f32, decimals: usize) -> String {
    if v.is_finite() {
        format!("{v:.decimals$}")
    } else {
        "null".to_string()
    }
}

fn append_profile_json(out: &mut String, p: &AudioProfile, spec_err: f32) {
    let _ = write!(
        out,
        "{{\"rms_db\":{},\"peak_db\":{},\"crest_db\":{},\"comb_depth_db\":{},\"spectral_error_db\":{},\"band_db\":[",
        json_f32(p.rms_db, 3),
        json_f32(p.peak_db, 3),
        json_f32(p.crest_db, 3),
        json_f32(p.comb_depth_db, 3),
        json_f32(spec_err, 3),
    );
    for b in 0..8 {
        if b > 0 {
            out.push(',');
        }
        out.push_str(&json_f32(p.band_db[b], 3));
    }
    out.push_str("]}");
}

fn print_help() {
    println!("VRIL — Modular Signal Chain & Virtual Rig Engine (GPL-3.0-or-later)");
    println!();
    println!("USAGE:");
    println!("  vril-cli list");
    println!("  vril-cli bench [--preset N]");
    println!("  vril-cli analyze [--preset N]");
    println!("  vril-cli tune [--preset N] [--genre \"Mastering\"] [--rms -14.0]");
    println!("  vril-cli eval-batch <input.json> <output.json> [--autotune]");
    println!("  vril-cli process <in.wav> <out.wav> [--preset N] [--nam model.nam|.aidax] [--ir cab.wav]");
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        print_help();
        return;
    }

    match args[1].as_str() {
        "list" => {
            println!("=== VRIL Modules ({NUM_SLOTS}) ===");
            for i in 0..NUM_SLOTS {
                if let Some(s) = SlotId::from_usize(i) {
                    println!("  [{i:2}] {}", s.name());
                }
            }
            println!("\n=== Curated Studio Presets ({}) ===", PRESET_NAMES.len());
            for (i, name) in PRESET_NAMES.iter().enumerate() {
                println!("  [{i}] {name}");
            }
        }
        "bench" => {
            let mut preset = 7usize;
            let mut i = 2;
            while i + 1 < args.len() {
                if args[i] == "--preset" {
                    preset = args[i + 1].parse().unwrap_or(7);
                    i += 2;
                } else {
                    i += 1;
                }
            }
            let sr = 48000.0;
            let mut chain = VolkerChain::new(sr);
            chain.load_preset(preset);
            let total_samples = 48000 * 5; // 5 seconds of stereo audio
            let block = 128;
            let mut l = vec![0.0_f32; block];
            let mut r = vec![0.0_f32; block];
            let t0 = Instant::now();
            let mut done = 0;
            while done < total_samples {
                for j in 0..block {
                    let s = ((done + j) as f32 * 0.05).sin() * 0.35;
                    l[j] = s;
                    r[j] = s;
                }
                chain.process(&mut l, &mut r);
                done += block;
            }
            let elapsed = t0.elapsed().as_secs_f64();
            let rt_factor = 5.0 / elapsed.max(1e-9);
            println!(
                "Preset [{}] '{}': rendered 5.0s stereo @ 48 kHz in {:.2} ms ({:.1}x real-time)",
                preset % PRESET_NAMES.len(),
                PRESET_NAMES[preset % PRESET_NAMES.len()],
                elapsed * 1000.0,
                rt_factor
            );
        }
        "process" => {
            if args.len() < 4 {
                eprintln!("Error: process requires <in.wav> <out.wav>");
                return;
            }
            let in_path = &args[2];
            let out_path = &args[3];
            let mut preset = 0usize;
            let mut nam_path: Option<String> = None;
            let mut ir_path: Option<String> = None;
            let mut i = 4;
            while i + 1 < args.len() {
                match args[i].as_str() {
                    "--preset" => {
                        preset = args[i + 1].parse().unwrap_or(0);
                        i += 2;
                    }
                    "--nam" => {
                        nam_path = Some(args[i + 1].clone());
                        i += 2;
                    }
                    "--ir" => {
                        ir_path = Some(args[i + 1].clone());
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            let bytes = fs::read(in_path).expect("failed to read input WAV");
            let wav = parse_wav_bytes(&bytes).expect("failed to parse input WAV");
            let mut chain = VolkerChain::new(wav.info.sample_rate as f32);
            chain.load_preset(preset);
            if let Some(ref np) = nam_path {
                let json = fs::read_to_string(np).expect("failed to read neural model");
                let info = chain.load_neural_model_json(&json).expect("failed to load neural model");
                println!("Loaded Neural Model: {} ({:?})", info.name, info.format);
            }
            if let Some(ref ip) = ir_path {
                let ir_bytes = fs::read(ip).expect("failed to read IR WAV");
                let info = chain.load_cab_ir_wav(&ir_bytes).expect("failed to load IR WAV");
                println!("Loaded Cab IR: {} ({} samples @ {} Hz)", info.name, info.length_samples, info.sample_rate);
            }
            let mut l = wav.left;
            let mut r = wav.right;
            let block = 128;
            let mut pos = 0;
            while pos < l.len() {
                let end = (pos + block).min(l.len());
                chain.process(&mut l[pos..end], &mut r[pos..end]);
                pos = end;
            }
            write_wav_f32(out_path, wav.info.sample_rate, &l, &r).expect("failed to write output WAV");
            println!("Wrote {} ({} samples @ {} Hz)", out_path, l.len(), wav.info.sample_rate);
        }
        "analyze" => {
            let mut preset = 0usize;
            let mut i = 2;
            while i + 1 < args.len() {
                if args[i] == "--preset" {
                    preset = args[i + 1].parse().unwrap_or(0);
                    i += 2;
                } else {
                    i += 1;
                }
            }
            let sr = 48000.0;
            let mut chain = VolkerChain::new(sr);
            chain.load_preset(preset);
            let p_idx = preset % PRESET_NAMES.len();
            let (dry_l, dry_r) = generate_test_signal(48000, sr);
            let (wet_l, wet_r) = render_chain(&mut chain, &dry_l, &dry_r);
            let prof = analyze_stereo(&wet_l, &wet_r, sr);
            println!("=== VRIL Spectral & Loudness Analysis ===");
            println!("Preset [{p_idx}] '{}'", PRESET_NAMES[p_idx]);
            print_profile("Output Profile", &prof);
        }
        "tune" => {
            let mut preset = 0usize;
            let mut genre = "Mastering".to_string();
            let mut target_rms = -14.0_f32;
            let mut i = 2;
            while i + 1 < args.len() {
                match args[i].as_str() {
                    "--preset" => {
                        preset = args[i + 1].parse().unwrap_or(0);
                        i += 2;
                    }
                    "--genre" => {
                        genre = args[i + 1].clone();
                        i += 2;
                    }
                    "--rms" => {
                        target_rms = args[i + 1].parse().unwrap_or(-14.0);
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            let sr = 48000.0;
            let mut chain = VolkerChain::new(sr);
            chain.load_preset(preset);
            let p_idx = preset % PRESET_NAMES.len();
            let target_curve = genre_target_curve(&genre);
            let (dry_l, dry_r) = generate_test_signal(48000, sr);

            let (before_l, before_r) = render_chain(&mut chain, &dry_l, &dry_r);
            let before = analyze_stereo(&before_l, &before_r, sr);
            let err_before = spectral_error_db(&before.band_db, &target_curve);

            let after = auto_tune_to_profile(&mut chain, &dry_l, &dry_r, &target_curve, target_rms);
            let err_after = spectral_error_db(&after.band_db, &target_curve);

            println!("=== VRIL Auto-Tune Calibration ===");
            println!(
                "Preset [{p_idx}] '{}' -> Genre '{}' (Target RMS: {:.1} dBFS)",
                PRESET_NAMES[p_idx], genre, target_rms
            );
            print_profile("Before Auto-Tune", &before);
            print_profile("After Auto-Tune", &after);
            println!(
                "Summary: Spectral Error {:.2} dB -> {:.2} dB | RMS {:.2} -> {:.2} dBFS | Master Trim: {:+.2} dB",
                err_before,
                err_after,
                before.rms_db,
                after.rms_db,
                (chain.master_gain_norm - 0.5) * 48.0
            );
        }
        "eval-batch" => {
            if args.len() < 4 {
                eprintln!("Error: eval-batch requires <input.json> <output.json> [--autotune]");
                std::process::exit(1);
            }
            let in_path = &args[2];
            let out_path = &args[3];
            let autotune = args[4..].iter().any(|a| a == "--autotune");

            let raw = fs::read_to_string(in_path).unwrap_or_else(|e| {
                eprintln!("Failed to read {}: {}", in_path, e);
                std::process::exit(1);
            });
            let parsed = parse_json(&raw).unwrap_or_else(|e| {
                eprintln!("Failed to parse JSON {}: {}", in_path, e);
                std::process::exit(1);
            });
            let items = parsed.as_array().unwrap_or_else(|| {
                eprintln!("Expected top-level JSON array in {}", in_path);
                std::process::exit(1);
            });

            let sr = 48000.0_f32;
            let signal_seconds = 1.5_f32;
            let num_samples = (sr * signal_seconds) as usize;
            let target_rms_db = -14.5_f32;
            let max_peak_db = -0.5_f32;
            let (dry_l, dry_r) = generate_test_signal(num_samples, sr);

            let t0 = Instant::now();
            let mut entries_json = String::with_capacity(items.len() * 512);

            for (idx, item) in items.iter().enumerate() {
                let id = item.get("id").and_then(JsonValue::as_str).unwrap_or("");
                let name = item.get("name").and_then(JsonValue::as_str).unwrap_or("");
                let genre = item.get("genre").and_then(JsonValue::as_str).unwrap_or("Mastering");
                let category = item.get("category").and_then(JsonValue::as_str).unwrap_or("");
                let wear = item
                    .get("wear")
                    .and_then(JsonValue::as_f32)
                    .unwrap_or(0.0)
                    .clamp(0.0, 1.0);
                let master = item
                    .get("master")
                    .and_then(JsonValue::as_f32)
                    .unwrap_or(0.5)
                    .clamp(0.0, 1.0);

                let mut chain = VolkerChain::new(sr);
                for s in 0..NUM_SLOTS {
                    chain.set_slot_bypass(s, true);
                }
                if let Some(active) = item.get("activeSlots").and_then(JsonValue::as_array) {
                    for slot_val in active {
                        if let Some(slot_idx) = slot_val.as_usize() {
                            chain.set_slot_bypass(slot_idx, false);
                        }
                    }
                }
                if let Some(params_obj) = item.get("params").and_then(JsonValue::as_object) {
                    for (slot_key, slot_params) in params_obj {
                        if let (Ok(slot_idx), Some(param_entries)) =
                            (slot_key.parse::<usize>(), slot_params.as_object())
                        {
                            for (param_key, param_val) in param_entries {
                                if let (Ok(param_idx), Some(norm)) =
                                    (param_key.parse::<usize>(), param_val.as_f32())
                                {
                                    chain.set_slot_param(slot_idx, param_idx, norm);
                                }
                            }
                        }
                    }
                }
                chain.wear.set_global(wear);
                chain.master_gain_norm = master;

                let target_curve = genre_target_curve(genre);
                let (before_l, before_r) = render_chain(&mut chain, &dry_l, &dry_r);
                let before = analyze_stereo(&before_l, &before_r, sr);
                let err_before = spectral_error_db(&before.band_db, &target_curve);

                let (tuned_master_opt, after_opt) = if autotune {
                    let mut cur_prof = before;
                    let mut cur_master = master;
                    for _ in 0..4 {
                        if cur_prof.rms_db <= -119.0 {
                            break;
                        }
                        let delta_rms = target_rms_db - cur_prof.rms_db;
                        let max_delta_peak = (max_peak_db - 0.02) - cur_prof.peak_db;
                        let delta_db = delta_rms.min(max_delta_peak);

                        if cur_prof.peak_db <= max_peak_db && delta_db.abs() < 0.05 {
                            break;
                        }

                        let cur_master_db = (cur_master - 0.5) * 48.0;
                        let new_master_db = (cur_master_db + delta_db).clamp(-24.0, 24.0);
                        let raw_norm = (new_master_db / 48.0 + 0.5).clamp(0.0, 1.0);
                        let new_master = if delta_rms > max_delta_peak {
                            (raw_norm * 10000.0).floor() / 10000.0
                        } else {
                            (raw_norm * 10000.0).round() / 10000.0
                        };

                        if (new_master - cur_master).abs() < 1e-5 {
                            break;
                        }
                        cur_master = new_master;
                        chain.master_gain_norm = cur_master;
                        let (al, ar) = render_chain(&mut chain, &dry_l, &dry_r);
                        cur_prof = analyze_stereo(&al, &ar, sr);
                    }
                    let err_after = spectral_error_db(&cur_prof.band_db, &target_curve);
                    (Some(cur_master), Some((cur_prof, err_after)))
                } else {
                    (None, None)
                };

                if idx > 0 {
                    entries_json.push_str(",\n");
                }
                let _ = write!(
                    entries_json,
                    "    {{\"id\":{},\"name\":{},\"genre\":{},\"category\":{},\"master\":{},\"tuned_master\":",
                    json_escape(id),
                    json_escape(name),
                    json_escape(genre),
                    json_escape(category),
                    json_f32(master, 4),
                );
                match tuned_master_opt {
                    Some(tm) => entries_json.push_str(&json_f32(tm, 4)),
                    None => entries_json.push_str("null"),
                }
                entries_json.push_str(",\"before\":");
                append_profile_json(&mut entries_json, &before, err_before);
                entries_json.push_str(",\"after\":");
                match after_opt {
                    Some((after_prof, err_after)) => {
                        append_profile_json(&mut entries_json, &after_prof, err_after);
                    }
                    None => entries_json.push_str("null"),
                }
                entries_json.push('}');
            }

            let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
            let mut out_json = String::with_capacity(entries_json.len() + 256);
            let _ = writeln!(out_json, "{{");
            let _ = writeln!(out_json, "  \"sample_rate\": {},", sr as u32);
            let _ = writeln!(out_json, "  \"signal_seconds\": {:.2},", signal_seconds);
            let _ = writeln!(out_json, "  \"autotune\": {},", autotune);
            let _ = writeln!(out_json, "  \"target_rms_db\": {:.2},", target_rms_db);
            let _ = writeln!(out_json, "  \"max_peak_db\": {:.2},", max_peak_db);
            let _ = writeln!(out_json, "  \"elapsed_ms\": {:.2},", elapsed_ms);
            let _ = writeln!(out_json, "  \"count\": {},", items.len());
            let _ = writeln!(out_json, "  \"presets\": [");
            out_json.push_str(&entries_json);
            let _ = writeln!(out_json, "\n  ]");
            let _ = writeln!(out_json, "}}");

            if let Some(parent) = std::path::Path::new(out_path).parent() {
                if !parent.as_os_str().is_empty() {
                    let _ = fs::create_dir_all(parent);
                }
            }
            fs::write(out_path, out_json).unwrap_or_else(|e| {
                eprintln!("Failed to write {}: {}", out_path, e);
                std::process::exit(1);
            });
            println!(
                "Evaluated {} presets (autotune={}) in {:.1} ms -> {}",
                items.len(),
                autotune,
                elapsed_ms,
                out_path
            );
        }
        _ => print_help(),
    }
}
