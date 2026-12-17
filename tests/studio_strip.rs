use vril::{dsp::DelayLine, moan::VrilMoanEffect, studio_strip::StudioStrip};

#[test]
fn onset_keeps_impulse_and_hides_stale_history() {
    let mut line = DelayLine::new(256);
    for _ in 0..256 {
        line.push(0.8);
    }
    for i in 0..100 {
        assert_eq!(line.read_since_reset(19., i), if i == 20 { 1. } else { 0. });
        line.push(if i == 0 { 1. } else { 0. });
    }
}
#[test]
fn time_constants_and_ratio() {
    for sr in [44100., 48000., 96000., 192000.] {
        let mut s = StudioStrip::new(sr);
        s.set(0, 1. / 3.);
        for (i, ratio) in [4., 8., 12., 20.].iter().enumerate() {
            s.set(2, i as f32 / 3.);
            s.reset();
            s.process(&mut [1.; 4096], &mut [1.; 4096]);
            assert!((s.gain_reduction_db() - 24. * (1. - 1. / ratio)).abs() < 0.002);
        }
        s.set(2, 0.);
        for (v, ms) in [(0., 0.8), (1., 0.02)] {
            s.set(3, v);
            s.reset();
            let mut n = 0;
            while s.gain_reduction_db() < 18. * (1. - (-1f32).exp()) {
                s.process(&mut [1.], &mut [1.]);
                n += 1;
                assert!(n < 500);
            }
            assert!((n as f32 - ms * sr / 1000.).abs() <= 1.01);
            eprintln!("FET {ms} ms at {sr}: {n} samples");
        }
        s.set(0, 2. / 3.);
        s.set(3, 0.5);
        s.set(1, 1. - 40. / 60.);
        for (target, ms) in [(10., 15.), (20., 5.), (30., 3.)] {
            s.reset();
            let x = 10f32.powf((target / 0.75 - 40.) / 20.);
            let mut n = 0;
            while s.gain_reduction_db() < target * 0.90 {
                s.process(&mut [x], &mut [x]);
                n += 1;
                assert!(n < sr as usize);
            }
            let measured = n as f32 * 1000. / sr;
            eprintln!("RMS {target} dB at {sr}: {measured:.2} ms to 90%");
            assert!((measured - ms).abs() < 0.65);
        }
        s.process(&mut [0.; 1024], &mut [0.; 1024]);
        let gr = s.gain_reduction_db();
        s.process(&mut [0.; 1024], &mut [0.; 1024]);
        let speed = (gr - s.gain_reduction_db()) * sr / 1024.;
        assert!((speed - 125.).abs() < 0.3, "{speed}");
    }
}
#[test]
fn delay_ms_phase_and_stereo_routing() {
    for sr in [8000., 44100., 48000., 96000., 192000.] {
        for route in 1..=4 {
            let mut s = StudioStrip::new(sr);
            s.set(6, route as f32 / 4.);
            s.set(7, (0.099f32 / 2.999).sqrt());
            s.set(8, 0.6);
            s.set(9, 0.);
            s.set(11, 1.);
            s.set(12, 1.);
            s.reset();
            let index = (sr / 10.) as usize;
            let mut l = vec![0.; index * 3];
            let mut r = l.clone();
            l[0] = 1.;
            s.process(&mut l, &mut r);
            assert!(l[index].abs() > 0.4, "{sr} {}", l[index]);
            assert_eq!(l[index] < 0., route == 4);
            let b = if route == 3 { &r } else { &l };
            assert_eq!(b[index * 2] < 0., matches!(route, 2 | 4));
            assert!(b[index * 2].abs() > 0.04);
            if route == 3 {
                assert!(l[index * 2].abs() < 1e-6)
            }
            let mut a = l.clone();
            a.fill(0.);
            a[0] = 1.;
            let mut b = vec![0.; r.len()];
            s.reset();
            for (i, j) in a.chunks_mut(113).zip(b.chunks_mut(113)) {
                s.process(i, j);
            }
            assert!(a == l && b == r);
        }
    }
}
#[test]
fn independent_pms_racks_bypass_and_compress() {
    let mut a = VrilMoanEffect::new(48000.);
    let mut b = VrilMoanEffect::new(48000.);
    a.set_param(31, 1.);
    b.set_param(31, 1.);
    a.set_param(32, 1. / 3.);
    let l = [0.5; 4096];
    let r = [-0.25; 4096];
    let mut o = [0.; 4096];
    let mut p = o;
    b.process(&l, &r, &mut o, &mut p);
    assert_eq!(l, o);
    assert_eq!(r, p);
    a.process(&l, &r, &mut o, &mut p);
    assert!(o[4095] < 0.2 && o[4095] > 0.08);
    assert_eq!(p[4095], -o[4095] / 2.);
}
