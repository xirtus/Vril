//! Checks Vril's NAM WaveNet inference against a reference render.
//! Usage: nam_compare <model.nam> <out_dir>
//!   writes <out_dir>/in.wav (32-bit float, 48 kHz) and <out_dir>/vril.f32 (raw output).
//! Usage: nam_compare --diff <vril.f32> <ref.wav>   prints the null / error figures.
use vril::neural::json::{parse_json, JsonValue};
use vril::neural::rnn::RnnModel;
use vril::neural::wavenet::WaveNet;

fn write_wav_f32(path: &str, x: &[f32], sr: u32) {
    let mut b = Vec::new();
    let data = (x.len() * 4) as u32;
    b.extend_from_slice(b"RIFF"); b.extend_from_slice(&(36 + data).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt "); b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&3u16.to_le_bytes()); b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&sr.to_le_bytes()); b.extend_from_slice(&(sr * 4).to_le_bytes());
    b.extend_from_slice(&4u16.to_le_bytes()); b.extend_from_slice(&32u16.to_le_bytes());
    b.extend_from_slice(b"data"); b.extend_from_slice(&data.to_le_bytes());
    for v in x { b.extend_from_slice(&v.to_le_bytes()); }
    std::fs::write(path, b).unwrap();
}

fn read_wav(path: &str) -> Vec<f32> {
    let b = std::fs::read(path).unwrap();
    let mut i = 12;
    let (mut fmt, mut bits) = (1u16, 16u16);
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let n = u32::from_le_bytes(b[i + 4..i + 8].try_into().unwrap()) as usize;
        if id == b"fmt " {
            fmt = u16::from_le_bytes([b[i + 8], b[i + 9]]);
            bits = u16::from_le_bytes([b[i + 22], b[i + 23]]);
        } else if id == b"data" {
            let d = &b[i + 8..i + 8 + n];
            return match (fmt, bits) {
                (3, 32) => d.chunks(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect(),
                (_, 16) => d.chunks(2).map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0).collect(),
                (_, 24) => d.chunks(3).map(|c| ((i32::from_le_bytes([0, c[0], c[1], c[2]])) >> 8) as f32 / 8388608.0).collect(),
                (_, 32) => d.chunks(4).map(|c| i32::from_le_bytes(c.try_into().unwrap()) as f32 / 2147483648.0).collect(),
                _ => panic!("unsupported wav {fmt}/{bits}"),
            };
        }
        i += 8 + n + (n & 1);
    }
    panic!("no data chunk");
}

fn test_signal(sr: f32) -> Vec<f32> {
    // 1 s log sweep 40 Hz..12 kHz at three levels, then plucked-like bursts and noise
    let mut x = Vec::new();
    for amp in [0.05f32, 0.3, 0.9] {
        let n = sr as usize;
        let (f0, f1) = (40.0f32, 12000.0f32);
        let k = (f1 / f0).ln();
        for i in 0..n {
            let t = i as f32 / sr;
            let ph = 2.0 * core::f32::consts::PI * f0 * (((k * t).exp() - 1.0) / k);
            x.push(amp * ph.sin());
        }
    }
    let mut s = 12345u32;
    for burst in 0..8 {
        let n = (sr * 0.25) as usize;
        for i in 0..n {
            s = s.wrapping_mul(1664525).wrapping_add(1013904223);
            let r = (s >> 8) as f32 / 16777216.0 - 0.5;
            let env = (-(i as f32) / (sr * 0.08)).exp();
            let f = 82.4 * (1 + burst % 4) as f32;
            let tone = (2.0 * core::f32::consts::PI * f * i as f32 / sr).sin();
            x.push(0.7 * env * (0.8 * tone + 0.4 * r));
        }
    }
    x
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.get(1).map(|s| s.as_str()) == Some("--diff") {
        let v: Vec<f32> = std::fs::read(&a[2]).unwrap().chunks(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
        let r = read_wav(&a[3]);
        let n = v.len().min(r.len());
        let (mut e, mut p, mut pk) = (0f64, 0f64, 0f32);
        for i in 0..n {
            if i < 4800 { continue; } // skip 100 ms of start-up
            let d = v[i] - r[i];
            e += (d as f64).powi(2); p += (r[i] as f64).powi(2); pk = pk.max(d.abs());
        }
        println!("null depth {:.1} dB  (ESR {:.2e}, max abs err {:.2e}, ref rms {:.1} dBFS)",
            10.0 * (e / p).log10(), e / p, pk, 10.0 * (p / n as f64).log10());
        return;
    }
    if a.get(1).map(|s| s.as_str()) == Some("--level") {
        // output RMS (dBFS) of a model on the test signal, for level matching
        let root = parse_json(&std::fs::read_to_string(&a[2]).unwrap()).unwrap();
        let mut wn = WaveNet::from_json(&root).unwrap();
        wn.prewarm();
        let x = test_signal(48000.0);
        let mut y = vec![0f32; x.len()];
        for (xi, yi) in x.chunks(256).zip(y.chunks_mut(256)) { wn.process_block(xi, yi); }
        let p = y.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / y.len() as f64;
        println!("{:.2}", 10.0 * p.log10());
        return;
    }
    if a.get(1).map(|s| s.as_str()) == Some("--measure") {
        // Verify load + inference (WaveNet or LSTM) and report loudness_db + hf_tilt_db
        let raw = std::fs::read_to_string(&a[2]).unwrap();
        let root = parse_json(&raw).unwrap();
        let arch = root
            .get("architecture")
            .and_then(JsonValue::as_str)
            .unwrap_or("unknown");
        let sr = 48000.0f32;
        let x = test_signal(sr);
        let mut y = vec![0f32; x.len()];
        match arch {
            "WaveNet" => {
                let mut wn = WaveNet::from_json(&root).unwrap();
                wn.prewarm();
                for (xi, yi) in x.chunks(256).zip(y.chunks_mut(256)) {
                    wn.process_block(xi, yi);
                }
            }
            "LSTM" => {
                let mut rnn = RnnModel::from_nam_lstm_json(&root).unwrap();
                rnn.prewarm();
                for (xi, yi) in x.chunks(256).zip(y.chunks_mut(256)) {
                    rnn.process_block(xi, yi);
                }
            }
            other => panic!("Unsupported architecture: {}", other),
        }
        assert!(
            y.iter().all(|v| v.is_finite()),
            "Non-finite output in {}",
            a[2]
        );
        let p = y.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / y.len() as f64;
        let loudness_db = 10.0 * p.max(1e-24).log10();

        // Low-level sweep (first 1.0 s, 40 Hz..12 kHz log sweep):
        // hf_tilt_db = RMS(5-10 kHz) - RMS(0.3-1.2 kHz) in dB
        let (f0, f1) = (40.0f64, 12000.0f64);
        let ln_span = (f1 / f0).ln();
        let idx_for_hz = |hz: f64| -> usize {
            let t = (hz / f0).ln() / ln_span;
            ((t * sr as f64).round() as usize).min(sr as usize - 1)
        };
        let rms_band = |i0: usize, i1: usize| -> f64 {
            let s = &y[i0..i1];
            let mean_sq = s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len().max(1) as f64;
            10.0 * mean_sq.max(1e-24).log10()
        };
        let lo_db = rms_band(idx_for_hz(300.0), idx_for_hz(1200.0));
        let hi_db = rms_band(idx_for_hz(5000.0), idx_for_hz(10000.0));
        let hf_tilt_db = hi_db - lo_db;

        println!("{:.2} {:.1}", loudness_db, hf_tilt_db);
        return;
    }
    let root = parse_json(&std::fs::read_to_string(&a[1]).unwrap()).unwrap();
    let mut wn = WaveNet::from_json(&root).unwrap();
    let x = test_signal(48000.0);
    write_wav_f32(&format!("{}/in.wav", a[2]), &x, 48000);
    wn.prewarm(); // NAM Core prewarms on Reset(), so match it
    let mut y = vec![0f32; x.len()];
    for (xi, yi) in x.chunks(256).zip(y.chunks_mut(256)) { wn.process_block(xi, yi); }
    let bytes: Vec<u8> = y.iter().flat_map(|v| v.to_le_bytes()).collect();
    std::fs::write(format!("{}/vril.f32", a[2]), bytes).unwrap();
}
