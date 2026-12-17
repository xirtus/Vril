//! Stream 48 kHz stereo f32le into a VRIL insert. See tools/studio_phrases.py.
use std::io::{Read, Write};
use vril::{space::StudioReverb, VolkerChain, VoltEffect};
fn main() {
    let pick = std::env::args().nth(1).expect("room or wide");
    let wide = match pick.as_str() {
        "room" => false,
        "wide" => true,
        _ => panic!("room or wide"),
    };
    let mut bytes = Vec::new();
    std::io::stdin().read_to_end(&mut bytes).unwrap();
    assert!(bytes.len() % 8 == 0 && !bytes.is_empty());
    let mut l = Vec::new();
    let mut r = Vec::new();
    for x in bytes.chunks_exact(8) {
        l.push(f32::from_le_bytes(x[..4].try_into().unwrap()));
        r.push(f32::from_le_bytes(x[4..].try_into().unwrap()));
    }
    for x in [&mut l, &mut r] {
        x.resize(x.len() + 3 * 48000, 0.);
    }
    let mut rack = VolkerChain::new(48000.);
    let colour = if wide {
        [6. / 16., 0.26, 0.47, 0.76, 0.19, 0.84, 0.36]
    } else {
        [13. / 16., 0.18, 0.35, 0.54, 0.56, 0.64, 0.6]
    };
    let strip = if wide {
        [
            1. / 3.,
            0.58,
            0.,
            0.21,
            0.72,
            0.62,
            0.75,
            0.325,
            0.48,
            0.15,
            0.25,
            0.57,
            0.33,
        ]
    } else {
        [
            1., 0.56, 0., 0.29, 0.52, 0.6, 0., 0.32, 0.36, 0.2, 0.28, 0.72, 0.25,
        ]
    };
    for (i, v) in colour.into_iter().enumerate() {
        assert!(rack.colour.set(i, v))
    }
    for (i, v) in strip.into_iter().enumerate() {
        assert!(rack.strip.set(i, v))
    }
    rack.reset();
    let mut tank = StudioReverb::new(48000.);
    tank.set_control("mode", 1. / 3.);
    tank.set_control("mix", if wide { 0.2 } else { 0.13 });
    tank.reset();
    let started = std::time::Instant::now();
    let mut peak_gr = 0f32;
    for (a, b) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
        rack.process_insert(a, b);
        peak_gr = peak_gr.max(rack.strip.gain_reduction_db());
        tank.process(a, b);
    }
    eprintln!(
        "{pick}: {:.2} ms for {:.2} s, max block-end reduction {:.2} dB",
        started.elapsed().as_secs_f64() * 1000.,
        l.len() as f64 / 48000.,
        peak_gr
    );
    let mut stdout = std::io::BufWriter::new(std::io::stdout().lock());
    for (a, b) in l.into_iter().zip(r) {
        stdout.write_all(&a.to_le_bytes()).unwrap();
        stdout.write_all(&b.to_le_bytes()).unwrap();
    }
}
