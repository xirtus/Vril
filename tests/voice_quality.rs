use vril::{
    dsp::DelayLine,
    dynamics::StudioCompressor,
    effect::VoltEffect,
    modfx::{BbdFlanger, ModRack},
};
fn tone(sr: usize, f: f64, a: f64, n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| (a * (std::f64::consts::TAU * f * i as f64 / sr as f64).sin()) as f32)
        .collect()
}
fn db(s: &[f32]) -> f64 {
    10. * (s.iter().map(|x| f64::from(*x).powi(2)).sum::<f64>() / s.len() as f64).log10()
}
fn apply(fx: &mut dyn VoltEffect, controls: &[(&str, f32)], mut x: Vec<f32>) -> Vec<f32> {
    for &(k, v) in controls {
        assert!(fx.set_control(k, v));
    }
    fx.reset();
    let mut y = x.clone();
    fx.process(&mut x, &mut y);
    x
}
#[test]
fn tremolo_preserves_crossover() {
    for sr in [44100, 48000, 96000] {
        let x = tone(sr, 700., 0.3, sr);
        let y = apply(
            &mut ModRack::new(sr as f32),
            &[("mode", 1.), ("mix", 0.5), ("tone", 0.5), ("depth", 0.)],
            x.clone(),
        );
        let gain = db(&y[sr / 2..]) - db(&x[sr / 2..]);
        eprintln!("tremolo {sr} Hz gain {gain:.6} dB");
        assert!(gain.abs() < 0.01);
    }
}
#[test]
fn opto_sustained_ratio() {
    for sr in [44100, 48000, 96000] {
        let levels = [-20f64, -8.].map(|level| {
            let y = apply(
                &mut StudioCompressor::new(sr as f32),
                &[
                    ("mode", 0.5),
                    ("threshold", 0.375),
                    ("ratio", (4f32 / 1.5).ln() / (20f32 / 1.5).ln()),
                ],
                tone(sr, 1000., 10f64.powf(level / 20.), sr * 2),
            );
            db(&y[sr * 3 / 2..])
        });
        let rise = levels[1] - levels[0];
        eprintln!("opto {sr} Hz rise {rise:.5} dB");
        assert!((rise - 3.).abs() < 0.15);
    }
}
#[test]
fn zero_crossing_null() {
    for sr in [44100, 48000, 96000] {
        let mut fx = BbdFlanger::new(sr as f32);
        fx.set_rate_hz(1.);
        let y = apply(
            &mut fx,
            &[
                ("tzf", 1.),
                ("feedback", 0.5),
                ("manual", 0.5),
                ("stereo_width", 0.),
                ("grit", 0.8),
            ],
            tone(sr, 1000., 0.9, sr / 4),
        );
        let peak = y[sr / 4 - 1].abs();
        eprintln!("tzf {sr} Hz residual {peak:.9}");
        assert!(peak < 0.0001);
    }
}
#[test]
fn limiter_clean_tone() {
    for sr in [44100, 48000, 96000] {
        let y = apply(
            &mut StudioCompressor::new(sr as f32),
            &[("mode", 1.), ("threshold", 0.75)],
            tone(sr, 1000., 0.9, sr),
        );
        let amp = |f: f64| {
            let mut a = 0.;
            let mut b = 0.;
            for (i, v) in y[sr / 2..].iter().enumerate() {
                let p = std::f64::consts::TAU * f * i as f64 / sr as f64;
                a += *v as f64 * p.cos();
                b += *v as f64 * p.sin();
            }
            a.hypot(b)
        };
        let third = 20. * (amp(3000.) / amp(1000.)).log10();
        eprintln!("limiter {sr} Hz H3 {third:.4} dBc");
        assert!(third < -70.);
    }
}
#[test]
fn fractional_delay_air_band() {
    let mut d = DelayLine::new(128);
    let mut x = tone(48000, 12000., 0.5, 48000);
    let before = db(&x);
    for s in &mut x {
        d.push(*s);
        *s = d.read_lagrange(17.5);
    }
    let gain = db(&x[100..]) - before;
    eprintln!("delay 12 kHz gain {gain:.5} dB");
    assert!(gain.abs() < 0.3);
}
#[test]
fn clean_eq_nulls() {
    for linear in [false, true] {
        let mut fx = vril::eq::DynamicEq::new(48000.);
        fx.set_linear_phase(linear);
        let x = tone(48000, 7000., 0.99, 48000);
        let y = apply(&mut fx, &[], x.clone());
        let error: Vec<_> = y
            .iter()
            .skip(fx.latency_samples())
            .zip(x)
            .map(|(a, b)| a - b)
            .collect();
        let noise = db(&error);
        eprintln!("EQ linear={linear} residual {noise:.3} dBFS");
        assert!(noise < -110.);
    }
}
#[test]
fn gate_catches_short_picks() {
    for sr in [44100, 48000, 96000] {
        let mut x = vec![0.; sr / 10];
        let n = sr / 5000;
        x[0] = 0.8;
        x[100..100 + n].fill(0.25);
        let y = apply(
            &mut vril::analog::NoiseGate::new(sr as f32),
            &[("threshold", 0.75), ("attack", 0.)],
            x,
        );
        assert_eq!(y[0], 0.);
        eprintln!("gate {sr} Hz pick peak {}", y[100 + n - 1]);
        assert!(y[100 + n - 1] > 0.16);
    }
}

#[test]
fn automated_drive_matches_offline_bounce() {
    let mut worst = 0.0_f32;
    for mode in 0..6 {
        let render = |block: usize| {
            let mut effect = vril::analog::PedalDrive::new(48000.0);
            effect.set_mode(mode);
            assert!(effect.set_control("drive", 0.02));
            effect.reset();
            assert!(effect.set_control("drive", 0.96));
            let mut l = tone(48000, 1234.0, 0.24, 8192);
            let mut r = l.clone();
            for (a, b) in l.chunks_mut(block).zip(r.chunks_mut(block)) {
                effect.process(a, b);
            }
            l
        };
        let peak = render(32)
            .iter()
            .zip(render(1024))
            .map(|(a, b)| (a - b).abs())
            .fold(0.0, f32::max);
        eprintln!("pedal {mode} drive residual {peak:.7}");
        worst = worst.max(peak);
    }
    assert_eq!(worst, 0.0);
}
