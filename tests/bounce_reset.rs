//! Bouncing the same region twice should start with the same signal history.
use vril::{effect::VoltEffect, neural::NeuralAmpProcessor, restore::*, space::StudioReverb};

fn input() -> Vec<f32> {
    (0..24000)
        .map(|i| 0.24 * (i as f32 * 0.071).sin())
        .collect()
}

#[test]
fn reverbs_and_neural_amp_replay_after_reset() {
    let mut amp = NeuralAmpProcessor::new(48000.0);
    amp.set_control("mix", 0.42);
    let mut reverb = StudioReverb::new(48000.0);
    let check = |fx: &mut dyn VoltEffect| {
        fx.set_bypassed(false);
        let mut render = || {
            fx.reset();
            let mut l = input();
            let mut r = l.clone();
            fx.process(&mut l, &mut r);
            l.extend(r);
            l
        };
        let a = render();
        let b = render();
        assert!(a == b, "{} retained audio state", fx.id());
    };
    check(&mut amp);
    for mode in 0..4 {
        reverb.set_control("mode", mode as f32 / 3.0);
        check(&mut reverb);
    }
}

#[test]
fn voice_reset_clears_pending_audio_and_replays_the_take() {
    let mut rack = VoiceRack::new(48000.0);
    for k in [
        P_HPF_ON,
        P_HUM_ON,
        P_CLICK_ON,
        P_CLIP_ON,
        P_NR_ON,
        P_PLOSIVE_ON,
        P_DEESS_ON,
        P_RIDER_ON,
        P_CLARITY_ON,
        P_LOUD_ON,
    ] {
        rack.set_param(k, 1.0);
    }
    let render = |rack: &mut VoiceRack, mut l: Vec<f32>| {
        let mut r = l.clone();
        rack.process_pre(&mut l, &mut r);
        rack.process_post(&mut l, &mut r);
        l.extend(r);
        l
    };
    let a = render(&mut rack, input());
    rack.reset();
    let silence = render(&mut rack, vec![0.0; 4096]);
    let leak = silence.iter().map(|s| s.abs()).fold(0.0_f32, f32::max);
    assert!(leak == 0.0, "previous take leaked at {leak}");
    rack.reset();
    let b = render(&mut rack, input());
    assert!(a == b);
}
