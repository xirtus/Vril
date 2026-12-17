//! Compare real-time blocks, offline blocks and repeated bounces after reset.
use vril::{chain::VolkerChain, effect::VoltEffect, prochannel::ProChannel};

fn probe(fx: &mut dyn VoltEffect, rate: f32, setting: &str) {
    fx.set_bypassed(false);
    let render = |fx: &mut dyn VoltEffect, size| {
        fx.reset();
        let mut l = vec![0.0; rate as usize / 2];
        let mut r = l.clone();
        for i in 0..l.len() / 2 {
            let t = std::f32::consts::TAU * i as f32 / rate;
            l[i] = 0.21 * (t * 147.0).sin() + 0.06 * (t * 3803.0).sin();
            r[i] = 0.16 * (t * 329.0).sin();
        }
        l[3] += 0.42;
        for (a, b) in l.chunks_mut(size).zip(r.chunks_mut(size)) {
            fx.process(a, b);
        }
        l.extend(r);
        l
    };
    let x = render(fx, 128);
    let y = render(fx, 128);
    let z = render(fx, 1024);
    let delta = |a: &[f32], b: &[f32]| {
        a.iter()
            .zip(b)
            .map(|(x, y)| (x - y).abs())
            .fold(0.0, f32::max)
    };
    let peak = x.iter().map(|v| v.abs()).fold(0.0, f32::max);
    let bad = x
        .iter()
        .chain(&y)
        .chain(&z)
        .filter(|v| !v.is_finite())
        .count();
    println!(
        "{},{setting},{rate},{peak:.8},{:.8},{:.8},{bad}",
        fx.id(),
        delta(&x, &y),
        delta(&y, &z)
    );
}
fn main() {
    println!("id,setting,rate,peak,reset_delta,block_delta,nonfinite");
    for sr in [44100.0, 48000.0, 96000.0] {
        let mut c = VolkerChain::new(sr);
        let mut p = ProChannel::new(sr);
        for i in 0..6 {
            c.drive.set_mode(i);
            probe(&mut c.drive, sr, &format!("mode{i}"));
        }
        let units: [&mut dyn VoltEffect; 11] = [
            &mut c.gate,
            &mut c.tube_amp,
            &mut c.neural_amp,
            &mut c.cab_ir,
            &mut c.comp,
            &mut c.eq,
            &mut c.flanger,
            &mut c.mod_rack,
            &mut c.tape_echo,
            &mut c.reverb,
            &mut p,
        ];
        for fx in units {
            let n = match fx.id() {
                "studio_compressor" => 5,
                "mod_rack" | "studio_reverb" => 4,
                _ => 1,
            };
            if n == 1 {
                probe(fx, sr, "initial");
            } else {
                for i in 0..n {
                    assert!(fx.set_control("mode", i as f32 / (n - 1) as f32));
                    probe(fx, sr, &format!("mode{i}"));
                }
            }
        }
    }
}
