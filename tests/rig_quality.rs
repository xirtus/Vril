use vril::{
    analog::{PedalDrive, TubeAmp},
    dynamics::StudioCompressor,
    effect::VoltEffect,
    modfx::BbdFlanger,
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
fn harmonic_residual(x: &[f32], sr: usize, f: usize) -> f64 {
    let total: f64 = x.iter().map(|&v| (v as f64).powi(2)).sum();
    let mut p = 0.;
    for hz in (0..=sr / 2).step_by(f) {
        let (mut c, mut s) = (0., 0.);
        for (j, &v) in x.iter().enumerate() {
            let a = std::f64::consts::TAU * j as f64 * hz as f64 / sr as f64;
            c += a.cos() * v as f64;
            s += a.sin() * v as f64;
        }
        p += (c * c + s * s) * if hz == 0 || hz == sr / 2 { 1. } else { 2. };
    }
    10. * (1. - p / (total * x.len() as f64)).max(1e-18).log10()
}
#[test]
fn amp_residual() {
    for mode in 0..8 {
        let y = apply(
            &mut TubeAmp::new(48000.),
            &[
                ("voicing", mode as f32 / 7.),
                ("gain", 0.85),
                ("master", 0.95),
            ],
            tone(48000, 7100., 0.3, 48000),
        );
        let residual = harmonic_residual(&y[36000..], 48000, 7100);
        eprintln!("amp {mode} {residual:.3}");
        assert!(db(&y[36000..]) > -55.);
        assert!(residual < [-76., -72., -74., -78., -77., -76., -76., -76.][mode]);
    }
}
#[test]
fn parallel_pedal() {
    for mode in 0..6 {
        let levels = [0., 0.5, 1.].map(|mix| {
            let mut pedal = PedalDrive::new(48000.);
            pedal.set_mode(mode);
            let y = apply(
                &mut pedal,
                &[("drive", 0.), ("level", 0.35), ("tone", 0.85), ("mix", mix)],
                tone(48000, 3200., 0.001, 4800),
            );
            db(&y[2400..])
        });
        let loss = levels[1]
            - 20. * ((10f64.powf(levels[0] / 20.) + 10f64.powf(levels[2] / 20.)) / 2.).log10();
        eprintln!("parallel {mode} {loss:.3}");
        assert!(loss > -3.);
    }
}
#[test]
fn flanger_stationary() {
    for tz in [0., 1.] {
        let [a, b] = [0., 1.].map(|rate| {
            apply(
                &mut BbdFlanger::new(48000.),
                &[("tzf", tz), ("depth", 0.), ("rate", rate), ("manual", 0.33)],
                tone(48000, 850., 0.2, 12000),
            )
        });
        let err = a
            .iter()
            .zip(&b)
            .map(|(u, v)| (u - v).abs())
            .fold(0f32, f32::max);
        eprintln!("static {tz} {err:.6}");
        assert!(db(&a) > -60.);
        assert_eq!(err, 0.);
    }
}
#[test]
fn limiter_sub() {
    let y = apply(
        &mut StudioCompressor::new(48000.),
        &[("mode", 1.), ("threshold", 0.75)],
        tone(48000, 25., 0.90, 48000),
    );
    let x = &y[24000..];
    let amp = |hz: f64| {
        let (mut a, mut b) = (0., 0.);
        for (i, &v) in x.iter().enumerate() {
            let p = std::f64::consts::TAU * hz * i as f64 / 48000.;
            a += p.cos() * v as f64;
            b += p.sin() * v as f64;
        }
        a.hypot(b)
    };
    let third = 20. * (amp(75.) / amp(25.)).log10();
    eprintln!("sub 3rd {third:.3}");
    assert!(third < -80.);
}
#[test]
fn amp_rate_tracking() {
    for mode in [0, 6, 7] {
        let dbs = [48000, 96000, 192000].map(|sr| {
            let y = apply(
                &mut TubeAmp::new(sr as f32),
                &[("voicing", mode as f32 / 7.), ("gain", 0.2)],
                tone(sr, 40., 0.01, sr / 2),
            );
            db(&y[sr / 4..])
        });
        eprintln!("amp {mode} bass {dbs:.3?}");
        assert!(dbs.iter().all(|db| (db - dbs[0]).abs() < 0.1));
    }
}
