# VRIL — Modular Signal Chain, Neural Amp & Virtual Rig Engine

**One zero-dependency, 100% pure-Rust (`GPL-3.0-or-later`) modular signal chain, neural amp (`.nam` + `.aidax`), THR-II amp deck, zero-latency Cab IR convolver, analog pedalboard, dynamics, dynamic EQ, and mastering engine** — the effects counterpart to **PMS** and **SYMP** for **Moan** and any CLAP/WebAudio DAW.

Ships with **365 built-in presets** (**131 handcrafted VRIL device & guitarist combo rigs** + **234 Yamaha THR-II `.thrl6p` rigs**) organized across **12 genres** (`New Wave`, `Funk / Disco`, `90s Alternative`, `Metal`, `Classic Rock`, `Blues`, `Jazz`, `Club / Techno`, `Dub / Reggae`, `Acoustic / Classical`, `Bass`, `Mastering`) and **7 device categories**.

---

## Quick Start

### 1. Launch VRIL Studio in Your Browser (314 KB WASM AudioWorklet + 365 Presets)
```bash
python3 -m http.server 8765 -d docs/vril-studio
# Open http://localhost:8765
```
- Hit **Play** to audition with built-in riffs (`Funk / Disco Guitar` for Daft Punk / Talking Heads flanging, `Metal Chug`, `New Wave Arpeggio`, `Blues Lead`, `Studio Drums`, `Club Techno Synth`) or switch to **Live Input (Mic / Guitar)**.
- Click **PRESET DECK (365)** in the top bar to browse by **Genre**, **Device Category**, or live search.
- Drag and drop **`.nam`**, **`.aidax` / `.json`**, **`.wav` Cab IR**, or **`.thrl6p` THR-II** files directly onto the Amp Deck.

### 2. Build & Install Native Pure-Rust CLAP 1.2 Plugin (`VRIL.clap`)
```bash
cargo build --manifest-path crates/vril-clap/Cargo.toml --release
cp -R out/VRIL.clap ~/Library/Audio/Plug-Ins/CLAP/
```

### 3. Run Tests & CLI Benchmarks
```bash
cargo test --release
cargo test --manifest-path crates/vril-clap/Cargo.toml --release
cargo run --release -- bench --preset 4
```

### 4. Preset Pipeline: Build, Level-Match & Audit
```bash
python3 tools/build_preset_bank.py                     # regenerate docs/vril-studio/presets_bank.js
node tools/render_harness.mjs --level                  # loudness-match every preset (writes tools/preset_levels.json)
python3 tools/build_preset_bank.py                     # bake the measured levels back in
node tools/render_harness.mjs --sort harsh             # audit: peak, clipping, brightness tilt, fizz per preset
node tools/render_harness.mjs --filter flang --wav out/renders   # render WAVs to listen
```
`render_harness.mjs` drives the real `volt_rt.wasm` with the Studio's own test riffs and applies presets
exactly like the Studio does, so its numbers match what you hear. Rebuild the WASM after DSP changes:
`cargo build --release --lib --target wasm32-unknown-unknown && cp target/wasm32-unknown-unknown/release/vril.wasm docs/vril-studio/volt_rt.wasm`.

Preset tables use shorthand selectors (amp voicing / neural capture / cab: 0, 0.25, 0.5, 0.75, 1.0);
`build_preset_bank.py` converts them to the engine's quantization (amp `i/7`, neural `i/5`, cab `i/5`).

---

## License

`GPL-3.0-or-later`
