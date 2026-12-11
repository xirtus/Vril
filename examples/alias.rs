use vril::analog::TubeAmp;
use vril::effect::VoltEffect;
// Drive a 3.1 kHz sine through each amp voicing and report energy NOT on harmonics of 3.1 kHz
// (aliasing / inharmonic hash) relative to total, in dB.
fn main() {
    let sr = 48000.0f32;
    let f0 = 3100.0f32;
    let n = 1 << 15;
    for v in 0..8 {
        let mut amp = TubeAmp::new(sr);
        amp.set_control("voicing", v as f32 / 7.0);
        amp.set_control("gain", 0.85);
        let mut l: Vec<f32> = (0..n).map(|i| 0.3 * (2.0 * std::f32::consts::PI * f0 * i as f32 / sr).sin()).collect();
        let mut r = l.clone();
        for k in (0..n).step_by(128) { amp.process(&mut l[k..k + 128], &mut r[k..k + 128]); }
        let x = &l[8192..8192 + 16384];
        let m = x.len();
        let (mut harm, mut other) = (0f64, 0f64);
        let mut f = 20.0f32;
        while f < 20000.0 {
            let w = 2.0 * std::f32::consts::PI * f / sr;
            let (mut re, mut im) = (0f64, 0f64);
            for (i, &s) in x.iter().enumerate() {
                let win = 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / m as f32).cos();
                re += (s * win * (w * i as f32).cos()) as f64;
                im += (s * win * (w * i as f32).sin()) as f64;
            }
            let p = re * re + im * im;
            let h = (f / f0).round();
            if h >= 1.0 && (f - h * f0).abs() < 60.0 { harm += p } else if f > 250.0 { other += p }
            f += 25.0;
        }
        println!("voicing {v}: inharmonic {:.1} dB", 10.0 * (other / (harm + other)).log10());
    }
}
