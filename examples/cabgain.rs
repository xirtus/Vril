use vril::ir::CabIrProcessor;
use vril::effect::VoltEffect;
use vril::profiler::*;
fn main() {
    let sr = 48000.0;
    let (dl, dr) = generate_test_signal(96000, sr);
    for k in 0..5 {
        let mut c = CabIrProcessor::new(sr);
        c.set_control("cab_select", k as f32 / 5.0);
        let mut l = dl.clone(); let mut r = dr.clone();
        for i in (0..l.len()).step_by(128) { let e=(i+128).min(l.len()); c.process(&mut l[i..e], &mut r[i..e]); }
        let pi = analyze_stereo(&dl[48000..], &dr[48000..], sr); let po = analyze_stereo(&l[48000..], &r[48000..], sr);
        println!("cab {k}: gain {:+.1} dB  bands {:?}", po.rms_db - pi.rms_db, po.band_db.iter().zip(pi.band_db.iter()).map(|(a,b)| ((a-b)*10.0).round()/10.0).collect::<Vec<_>>());
    }
}
