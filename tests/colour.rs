use vril::colour::{Colour, NAMES};

fn configure(sr: f32, mode: usize, knobs: f32) -> Colour {
    let mut c = Colour::new(sr);
    c.set(0, mode as f32 / (NAMES.len() - 1) as f32);
    for k in 1..=5 {
        assert!(c.set(k, knobs));
    }
    c.set(6, 1.);
    c.reset();
    c
}

#[test]
fn every_colour_has_audible_output_and_reproducible_state() {
    for sr in [44100., 48000., 96000.] {
        for (m, name) in NAMES.iter().enumerate().skip(1) {
            let mut c = configure(sr, m, 0.46);
            let x: Vec<f32> = (0..(sr * 0.7) as usize)
                .map(|j| 0.4 * (j as f32 * 0.0321).sin())
                .collect();
            let (mut a, mut b) = (x.clone(), x.clone());
            c.process(&mut a, &mut b);
            let e: f32 = a.iter().map(|v| v * v).sum();
            let diff: f32 = a.iter().zip(&x).map(|(y, x)| (x - y).abs()).sum();
            assert!(e > 0.001 && diff > 0.1, "{name} {e} {diff}");
            c.reset();
            let (mut l, mut r) = (x.clone(), x.clone());
            for (p, q) in l.chunks_mut(113).zip(r.chunks_mut(113)) {
                c.process(p, q);
            }
            assert!(l == a && r == b, "{name} block mismatch");
            c.reset();
            l.fill(0.);
            r.fill(0.);
            c.process(&mut l, &mut r);
            assert!(l.iter().chain(&r).all(|x| *x == 0.), "{name} stale tail");
        }
    }
}

#[test]
fn bounded_under_maximum_drive_resonance_and_engine_changes() {
    for sr in [8000., 44100., 192000.] {
        let mut c = configure(sr, 0, 1.);
        let mut worst = 0.0f32;
        for i in 1..=NAMES.len() {
            c.set(0, (i % NAMES.len()) as f32 / 16.);
            let mut a: Vec<f32> = (0..(sr * 1.1) as usize)
                .map(|j| (0.011 * j as f32).sin())
                .collect();
            let mut b: Vec<f32> = a.iter().map(|x| -x).collect();
            c.process(&mut a, &mut b);
            for v in a.iter().chain(&b) {
                assert!(v.is_finite() && v.abs() < 12., "{sr} {i} {v}");
                worst = worst.max(v.abs());
            }
        }
        eprintln!("rate {sr} peak {worst}");
    }
}

#[test]
fn frozen_grains_retain_sound_until_released() {
    let mut c = configure(48000., 1, 0.5);
    let mut a: Vec<f32> = (0..60000).map(|i| (0.04 * i as f32).sin()).collect();
    let mut b = a.clone();
    c.process(&mut a, &mut b);
    c.set(4, 1.);
    assert_eq!(c.tail_samples(), i32::MAX as usize);
    for _ in 0..3 {
        a.fill(0.);
        b.fill(0.);
        c.process(&mut a, &mut b);
        assert!(a.iter().map(|x| x * x).sum::<f32>() > 10.);
    }
    c.set(4, 0.2);
    a.fill(0.);
    b.fill(0.);
    c.process(&mut a, &mut b);
    assert!(a[56000..].iter().all(|x| x.abs() < 1e-5));
}
