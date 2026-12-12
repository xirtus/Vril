use vril_tonestack::*;

const FS: f64 = 48_000.0;

fn db(c: &Coeffs, f: f64) -> f64 {
    20.0 * c.magnitude(f, FS).log10()
}

#[test]
fn every_model_is_stable_and_passive() {
    for m in MODELS.iter() {
        for &(b, mi, t) in &[(0.0, 0.0, 0.0), (0.5, 0.5, 0.5), (1.0, 1.0, 1.0), (1.0, 0.0, 1.0)] {
            let c = Coeffs::design(&m.parts, &Knobs { bass: b, middle: mi, treble: t }, FS);
            // A passive network never gains level.
            for f in [40.0, 100.0, 400.0, 1000.0, 3000.0, 8000.0] {
                assert!(db(&c, f) < 0.5, "{} gains {} dB at {f} Hz", m.id, db(&c, f));
            }
            // Impulse response decays.
            let mut ts = ToneStack::new(MODELS.iter().position(|x| x.id == m.id).unwrap(), FS);
            ts.set_knobs(Knobs { bass: b, middle: mi, treble: t });
            let mut tail = 0.0f32;
            for n in 0..48_000 {
                let y = ts.tick(if n == 0 { 1.0 } else { 0.0 });
                assert!(y.is_finite());
                if n > 40_000 {
                    tail = tail.max(y.abs());
                }
            }
            assert!(tail < 1e-6, "{} rings: {tail}", m.id);
        }
    }
}

#[test]
fn bassman_has_the_classic_mid_scoop_and_knobs_act() {
    let p = find("bassman").unwrap().parts;
    let noon = Coeffs::design(&p, &Knobs::default(), FS);
    // The FMV stack scoops the mids relative to bass and treble.
    assert!(db(&noon, 500.0) < db(&noon, 60.0));
    assert!(db(&noon, 500.0) < db(&noon, 5000.0));

    let more_bass = Coeffs::design(&p, &Knobs { bass: 1.0, ..Knobs::default() }, FS);
    let no_bass = Coeffs::design(&p, &Knobs { bass: 0.0, ..Knobs::default() }, FS);
    assert!(db(&more_bass, 40.0) > db(&noon, 40.0) + 2.0);
    assert!(db(&more_bass, 80.0) > db(&no_bass, 80.0) + 5.0);
    let more_treble = Coeffs::design(&p, &Knobs { treble: 1.0, ..Knobs::default() }, FS);
    assert!(db(&more_treble, 5000.0) > db(&noon, 5000.0) + 2.0);
    let more_mid = Coeffs::design(&p, &Knobs { middle: 1.0, ..Knobs::default() }, FS);
    assert!(db(&more_mid, 600.0) > db(&noon, 600.0) + 2.0);
}

#[test]
fn makeup_puts_noon_at_unity() {
    let mut ts = ToneStack::new(0, FS);
    ts.auto_makeup();
    // A 1 kHz sine through the stack comes out near unity.
    let mut peak = 0.0f32;
    for n in 0..48_000 {
        let x = (2.0 * std::f64::consts::PI * 1000.0 * n as f64 / FS).sin() as f32;
        let y = ts.tick(x);
        if n > 24_000 {
            peak = peak.max(y.abs());
        }
    }
    assert!((peak - 1.0).abs() < 0.05, "peak {peak}");
}
