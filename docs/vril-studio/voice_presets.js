/**
 * VRIL Voice, Post & Game-Audio presets.
 *
 * Slot 12 is the Voice & Restoration rack (src/restore.rs). Index map:
 *  0 HPF on · 1 HPF freq (20–300 Hz log) · 2 De-hum on · 3 hum base (0=50 Hz, 1=60 Hz) · 4 hum depth
 *  5 De-click on · 6 click sensitivity · 7 De-clip on · 8 clip threshold (0.5–1.0 FS)
 *  9 Denoise on · 10 reduction (6–36 dB) · 11 sensitivity
 * 12 Plosive on · 13 amount · 14 De-ess on · 15 freq (3–10 kHz log) · 16 amount
 * 17 Rider on · 18 target (-36…-12 dBFS) · 19 range (±3…18 dB) · 20 Clarity on · 21 amount
 * 22 Worldizer mode (k/6: off, phone, AM radio, walkie, megaphone, gramophone, wall) · 23 mix
 * 24 Loudness on · 25 target (-31…-9 LUFS) · 26 TP ceiling (-6…0 dBTP)
 */
(() => {
  const ALL_BYPASSED = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  const OPTO_ONLY = [1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1];
  const lufs = (l) => +((l + 31) / 22).toFixed(4);
  const ceil = (db) => +((db + 6) / 6).toFixed(4);
  const hpf = (hz) => +(Math.log(hz / 20) / Math.log(15)).toFixed(4);
  const essHz = (hz) => +(Math.log(hz / 3000) / Math.log(10 / 3)).toFixed(4);
  const rider = (db) => +((db + 36) / 24).toFixed(4);
  const OPTO = { 0: 0.5, 1: 0.5, 2: 0.25, 3: 0.3, 4: 0.45, 6: 0.5, 7: 0.85 };

  const voice = (o) => ({ genre: 'Podcast / Voice', category: 'Voice & Repair', view: 'repair', ...o });
  const post = (o) => ({ genre: 'Film / Post', category: 'Voice & Repair', view: 'repair', ...o });
  const world = (o) => ({ genre: 'Game Audio', category: 'Worldizer', view: 'repair', bypass: ALL_BYPASSED, ...o });

  window.VRIL_VOICE_PRESETS = [
    voice({
      name: 'Podcast Voice · Clean & Present (-16 LUFS)',
      device: 'Rumble HPF · Denoise · Plosive · De-Ess · Rider · Opto · Clarity · R128',
      desc: 'All-round spoken-word chain: gentle denoise, plosive and sibilance control, auto-levelling and Apple Podcasts loudness.',
      bypass: OPTO_ONLY,
      patch: {
        5: OPTO,
        12: { 0: 1, 1: hpf(80), 9: 1, 10: 0.4, 11: 0.45, 12: 1, 13: 0.5, 14: 1, 15: essHz(6000), 16: 0.5,
          17: 1, 18: rider(-22), 19: 0.45, 20: 1, 21: 0.5, 24: 1, 25: lufs(-16), 26: ceil(-1) },
      },
    }),
    voice({
      name: 'Podcast · Spotify / YouTube (-14 LUFS)',
      device: 'Denoise · De-Ess · Rider · Opto · Clarity · -14 LUFS / -1 dBTP',
      desc: 'Louder streaming delivery for talk shows and video podcasts.',
      bypass: OPTO_ONLY,
      patch: {
        5: { ...OPTO, 1: 0.45 },
        12: { 0: 1, 1: hpf(90), 9: 1, 10: 0.45, 11: 0.5, 12: 1, 13: 0.5, 14: 1, 15: essHz(6500), 16: 0.55,
          17: 1, 18: rider(-20), 19: 0.5, 20: 1, 21: 0.6, 24: 1, 25: lufs(-14), 26: ceil(-1) },
      },
    }),
    voice({
      name: 'Journalist · Interview in a Noisy Café',
      device: 'Strong Denoise · Clarity · De-Ess · Rider · -16 LUFS',
      desc: 'Pulls a voice out of cafe chatter, HVAC and street rumble. Learn a noise print from a pause for best results.',
      bypass: ALL_BYPASSED,
      patch: {
        12: { 0: 1, 1: hpf(110), 9: 1, 10: 0.8, 11: 0.65, 12: 1, 13: 0.6, 14: 1, 15: essHz(6000), 16: 0.45,
          17: 1, 18: rider(-22), 19: 0.6, 20: 1, 21: 0.65, 24: 1, 25: lufs(-16), 26: ceil(-1) },
      },
    }),
    voice({
      name: 'Journalist · Field Report (Wind & Traffic)',
      device: '150 Hz HPF · Plosive/Wind Tamer · Denoise · De-Clip · -16 LUFS',
      desc: 'For phone or handheld recorders outdoors: kills wind thumps, low rumble, clipped peaks and traffic hiss.',
      bypass: ALL_BYPASSED,
      patch: {
        12: { 0: 1, 1: hpf(150), 7: 1, 8: 0.85, 9: 1, 10: 0.75, 11: 0.6, 12: 1, 13: 0.85, 14: 1, 15: essHz(6000), 16: 0.4,
          17: 1, 18: rider(-22), 19: 0.6, 20: 1, 21: 0.55, 24: 1, 25: lufs(-16), 26: ceil(-1) },
      },
    }),
    voice({
      name: 'Phone / Zoom Call Rescue',
      device: 'Denoise · De-Clip · Clarity+ · Wide Rider',
      desc: 'Evens out remote guests: repairs clipped laptop mics, adds intelligibility and rides level swings.',
      bypass: ALL_BYPASSED,
      patch: {
        12: { 0: 1, 1: hpf(100), 7: 1, 8: 0.8, 9: 1, 10: 0.6, 11: 0.55, 14: 1, 15: essHz(5500), 16: 0.45,
          17: 1, 18: rider(-21), 19: 0.85, 20: 1, 21: 0.85, 24: 1, 25: lufs(-16), 26: ceil(-1) },
      },
    }),
    voice({
      name: 'Audiobook · ACX Ready',
      device: 'Gentle Denoise · Plosive · De-Ess · Opto · -20 LUFS / -3 dBTP',
      desc: 'Targets ACX/Audible specs: RMS in the -18 to -23 dB window, peaks under -3 dB, quiet noise floor.',
      bypass: OPTO_ONLY,
      patch: {
        5: { ...OPTO, 1: 0.55 },
        12: { 0: 1, 1: hpf(70), 9: 1, 10: 0.55, 11: 0.4, 12: 1, 13: 0.5, 14: 1, 15: essHz(6500), 16: 0.45,
          17: 1, 18: rider(-21), 19: 0.35, 20: 1, 21: 0.35, 24: 1, 25: lufs(-20), 26: ceil(-3) },
      },
    }),
    voice({
      name: 'Streamer Mic · Live',
      device: 'HPF · De-Ess · Rider · Clarity · -14 LUFS',
      desc: 'Live-safe broadcast voice for Twitch/YouTube with fast levelling and no heavy spectral processing.',
      bypass: OPTO_ONLY,
      patch: {
        5: { ...OPTO, 1: 0.48 },
        12: { 0: 1, 1: hpf(90), 12: 1, 13: 0.5, 14: 1, 15: essHz(6500), 16: 0.55,
          17: 1, 18: rider(-20), 19: 0.5, 20: 1, 21: 0.7, 24: 1, 25: lufs(-14), 26: ceil(-1) },
      },
    }),
    post({
      name: 'Film Dialogue · Boom & Lav Cleanup',
      device: 'HPF · 60 Hz De-Hum · De-Click · Denoise · De-Ess · -24 LUFS (A/85)',
      desc: 'Production dialogue cleanup with ATSC A/85 / Netflix-style -24 LKFS and -2 dBTP delivery.',
      bypass: ALL_BYPASSED,
      patch: {
        12: { 0: 1, 1: hpf(70), 2: 1, 3: 1, 4: 0.5, 5: 1, 6: 0.45, 9: 1, 10: 0.5, 11: 0.5, 14: 1, 15: essHz(6000), 16: 0.4,
          20: 1, 21: 0.35, 24: 1, 25: lufs(-24), 26: ceil(-2) },
      },
    }),
    post({
      name: 'EBU R128 Broadcast Delivery (-23 LUFS)',
      device: 'Rider · R128 Normaliser · -1 dBTP',
      desc: 'European broadcast spec: integrated -23 LUFS, true peak -1 dBTP. Watch the integrated meter settle.',
      bypass: ALL_BYPASSED,
      patch: { 12: { 17: 1, 18: rider(-24), 19: 0.3, 24: 1, 25: lufs(-23), 26: ceil(-1) } },
    }),
    post({
      name: 'Vinyl & Tape Restoration',
      device: 'Subsonic HPF · De-Click · 50 Hz De-Hum · Hiss Reduction',
      desc: 'Removes crackle, pops, turntable rumble and tape hiss while keeping the music open.',
      genre: 'Film / Post',
      bypass: ALL_BYPASSED,
      patch: { 12: { 0: 1, 1: hpf(28), 2: 1, 3: 0, 4: 0.3, 5: 1, 6: 0.65, 9: 1, 10: 0.35, 11: 0.35 } },
    }),
    post({
      name: 'Clipped Recorder Rescue',
      device: 'De-Clip (cubic reconstruction) · Look-ahead Ceiling',
      desc: 'Rebuilds squared-off peaks from an overloaded preamp, then catches the restored peaks with a -1 dBTP ceiling.',
      bypass: ALL_BYPASSED,
      patch: { 12: { 7: 1, 8: 0.75, 24: 1, 25: lufs(-16), 26: ceil(-1) } },
    }),
    post({
      name: 'Hum Killer · 50 Hz (EU / Asia)',
      device: '50 Hz + 8 harmonics notch comb',
      desc: 'Ground-loop / mains hum removal for 50 Hz countries.',
      bypass: ALL_BYPASSED,
      patch: { 12: { 2: 1, 3: 0, 4: 1.0 } },
    }),
    post({
      name: 'Hum Killer · 60 Hz (Americas)',
      device: '60 Hz + 8 harmonics notch comb',
      desc: 'Ground-loop / mains hum removal for 60 Hz countries.',
      bypass: ALL_BYPASSED,
      patch: { 12: { 2: 1, 3: 1, 4: 1.0 } },
    }),
    world({
      name: 'Worldizer · Telephone Call',
      device: '300–3400 Hz band-limit · line saturation',
      desc: 'Classic phone-line voice for film, radio drama and game dialogue.',
      patch: { 12: { 0: 1, 1: hpf(80), 22: 1 / 6, 23: 1 } },
    }),
    world({
      name: 'Worldizer · AM Radio Broadcast',
      device: 'AM band-pass · tube grit · hiss',
      desc: 'Vintage broadcast radio voice or music bed.',
      patch: { 12: { 22: 2 / 6, 23: 1 } },
    }),
    world({
      name: 'Worldizer · Walkie-Talkie',
      device: 'Narrow band · hard clip · squelch noise',
      desc: 'Military / police radio chatter for games and film.',
      patch: { 12: { 22: 3 / 6, 23: 1 } },
    }),
    world({
      name: 'Worldizer · Megaphone / PA',
      device: 'Horn resonance · driven cone',
      desc: 'Bullhorn and stadium PA announcer.',
      patch: { 12: { 22: 4 / 6, 23: 1 } },
    }),
    world({
      name: 'Worldizer · 1920s Gramophone',
      device: 'Acoustic horn band · surface noise',
      desc: 'Shellac-era playback for period scenes.',
      patch: { 12: { 22: 5 / 6, 23: 1 } },
    }),
    world({
      name: 'Worldizer · Voice Through the Wall',
      device: 'Muffled low-pass occlusion',
      desc: 'Neighbours, next-room arguments and occluded game dialogue.',
      patch: { 12: { 22: 1, 23: 1 } },
    }),
    world({
      name: 'Worldizer · Radio in a Big Hall',
      device: 'AM radio voice → FDN hall reverb',
      desc: 'Announcement echoing through a hangar or station.',
      bypass: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0],
      patch: { 10: { 0: 0.0, 1: 0.7, 6: 0.42 }, 12: { 22: 2 / 6, 23: 1 } },
    }),
  ];
})();
