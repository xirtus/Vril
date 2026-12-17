# VRIL studio insert and commercial comparison

December 13, 2026 · [PMS phrase auditions](../out/studio-pass/phrases/index.html) · [16 Colour modes and tanks](../out/studio-pass/colour/index.html) · [26-product gap matrix](../../pms-education/docs/measurements/fx3.md) · [Local CLAP bundle](../out/studio-pass/VRIL.clap)

A player can combine a preamp, stereo dynamics, modulated delay and reverb within one instance. The amp and pedalboard can also run ahead of the strip. The signal paths cover many familiar controls. **No processor yet has a complete independent hardware or commercial plug-in match.** The comparison below distinguishes published design targets from measurements on VRIL.

## Two PMS performances

[Switch between dry, Room and Wide](../out/studio-pass/phrases/index.html) during the classical guitar or tenor sax phrase. Room runs Iron input, soft-knee RMS compression and a plate. Wide runs Dual ensemble, fast FET compression, ping pong delay and plate. Each starts with a single stereo PMS export. All three versions use the same notes, articulations and timing. RMS over the first 10.68 seconds matches at −20.95 dBFS for guitar and −16.93 dBFS for sax. A further three seconds let the effects decay. Equal RMS can still sound different in loudness.

The [renderer](../examples/studio_phrase.rs) uses the engine's insert path and a standalone plate in 128-frame blocks. Across two local runs, the 13.68-second takes took 124–394 ms to process excluding file I/O. All six files were byte-identical between runs. These timings exclude instrument synthesis, CLAP hosting, GUI load and the guitar rig. They do not measure worst-case callback deadlines.

## What the manuals informed

| Reference | VRIL implementation and check | Outstanding |
|---|---|---|
| [dbx 160/161 manual](https://adn.harmanpro.com/product_documents/documents/604_1324058562/160-161%20Owners%20Manual_original.pdf) and [160A specifications, p.18](https://adn.harmanpro.com/product_documents/documents/721_1602283220/dbx160A_Manual_18-2040V-E_original.pdf#page=18) | Linked stereo power detector with hard and soft knees. At 48 kHz, 10, 20 and 30 dB reduction steps reached 90% in 15.21, 5.33 and 3.19 ms against nominal times of 15, 5 and 3 ms. Recovery tested within 0.3 dB/s of 125 dB/s. | The 90% endpoint is our test convention. Four ratios, an 8 dB soft knee and digital reference levels simplify the hardware controls. Need measured crest-factor sweeps, VCA distortion and stereo coupling data. |
| [Universal Audio 1176LN manual, p.8](https://media.uaudio.com/assetlibrary/1/1/1176ln_manual.pdf#page=8) | Fast FET uses 4, 8, 12 and 20 to one compression. Attack runs from 800 to 20 μs and release from 1100 to 50 ms. Endpoint attack tests reached one time constant in 39 and 1 samples at 48 kHz. | This is an envelope approximation. The saturation and transformers are separate Colour choices. No original transistor bias, feedback topology or all-buttons behavior is claimed. |
| [Roland SDE-3000 manual, p.5](https://manuals.plus/m/1b369f28590866a96d9d57dd3601159beac40ed90c4e577bdf5fff7201f211f4.pdf#page=5) and [BOSS reference manual](https://static.roland.com/assets/media/pdf/SDE-3000D_ReferenceManual_eng01_W.pdf#page=3) | 1–3000 ms, opposing stereo modulation, sign reversal of wet or feedback, stereo or crossed repeats and adjustable low-pass bandwidth. The 100 ms impulse test preserved the first transient, repeated with expected polarity and crossed to the other channel as selected. | Original bandwidth switching, converters, simultaneous polarity switches, feedback loop I/O and dual independent delays remain open. |
| [Lexicon PCM 80 user guide, pp.64–65](https://umlsrt.com/wp-content/uploads/Studio%20Documents/Lexicon_PCM80_Reverb.pdf#page=64) | Existing dispersive plate/spring and hall/gated algorithms address ambience. | Independently controlled low and mid decay, crossover, early-reflection shape, diffusion and matching decay spectra need work. |

## High-gain and modulation changes

The [amp preamp](../src/analog.rs) now applies 8× oversampling to voicings 3, 4 and 5 at host rates up to 48 kHz. The other modes and higher rates keep 4× processing. Cathode time constants, interstage filters and Miller rolloff follow the actual internal sample rate. The extra halfband costs more CPU on those three sounds. A separate trial increasing only power-stage oversampling failed to remove the dominant residual.

At 48 kHz, a 7.1 kHz test tone at 0.3 peak, gain 0.85 and master 0.95 gave the following nonharmonic residual power relative to output power over the final quarter second. This probe includes aliasing and other nonharmonic content. It cannot establish the response to arbitrary music.

| Voicing | Before | After |
|---|---:|---:|
| 3 Classic Lead | −71.94 dB | −82.26 dB |
| 4 Modern Hi-Gain | −64.41 dB | −80.65 dB |
| 5 Special Extreme | −61.58 dB | −79.64 dB |

Double phase now computes two sets of all-pass coefficients per channel per sample instead of repeating the same calculation across twelve stages. Colour's fractional delay previously discarded the start of a transient while its interpolation window filled. The reader now masks only samples older than reset and corrects the one-sample offset of a read before write. The stationary flanger was invariant to LFO rate at zero depth. The six existing drive models still show up to 2.78 dB cancellation at the 3.2 kHz parallel test point.

## Using the rack

In Moan's CLAP controls enable **Insert Only** for a clean starting point on piano, reeds or drums. Leave Voice Rack off for a transparent bypass. Select Colour, then Studio strip dynamics and delay. Add Insert Only Tank for ambience. Leave headroom because this path skips the main guitar rig, master trim and safety limiter. The Studio web version exposes the two new sections under Pedals after Colour. The native Moan adapter uses macro 31 for Insert Only and 32–44 for the strip.

| CLAP ID | Purpose |
|---|---|
| 26–32 | Colour and its six controls |
| 33–34 | Insert Only and standalone tank. Reverb mix remains ID 23. |
| 35–40 | Dynamics, threshold, ratio, attack speed, release speed, makeup |
| 41–47 | Delay routing, time, regeneration, modulation depth, rate, bandwidth, mix |

Both strip modules default off. Attack and release speed increase clockwise. The two RMS controls at midpoint select nominal program response. CLAP now uses the [automatable flag specified by CLAP](https://github.com/free-audio/clap/blob/main/include/clap/ext/params.h) and splits processing at parameter event sample offsets. VLK4 state accepts VLK1, VLK2 and VLK3 records. The signed local build was verified without installing it.

## Release criteria

For each title, record identical dry phrases, excitation sweeps, steps and automation on a named hardware revision or licensed target. Match level, gain staging, sample rate and delay. Keep fresh instruments and settings outside the fitting set. Compare transfer magnitude and phase, envelope timing, distortion versus level and frequency, intermodulation, feedback decay, noise and stereo behavior. Document these separately from the PMS instrument tone metric.

Before declaring parity, compare control coverage and recall including bypass, MIDI, tempo, sidechains, routing, sample-rate changes, sustained automation and offline bounce. Verify 32–1024 frame workloads with worst-case CPU and memory measurements across multiple instances. Run randomized level-matched listening trials on held-out phrases. Superiority requires a reproducible advantage on stated metrics or listener preference with uncertainty and regressions reported.

## Reproduction

Run from VRIL with the two PMS WAVs in the sibling project's out/showcase directory.

```sh
cargo test --release --lib --tests -- --nocapture
cargo test --release --manifest-path crates/vril-clap/Cargo.toml
cargo build --release --example studio_phrase
uv run --with numpy python tools/studio_phrases.py
```

[Strip tests](../tests/studio_strip.rs) exercise 44.1, 48, 96 and 192 kHz compressor response, five delay rates including 8 kHz, reset, polarity, stereo routing, block-size repeatability and two isolated native inserts. [Rig probes](../tests/rig_quality.rs) cover amplifier residuals, sample-rate tracking, flanger, limiting and parallel drive. The browser checks selected both new controls, validated WASM and played all six comparisons.

Release verification passed 105 library, 43 integration and five CLAP tests.
