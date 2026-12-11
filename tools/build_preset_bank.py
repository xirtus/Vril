#!/usr/bin/env python3
"""
VRIL Studio Preset & Device Deck Generator.
Builds /Users/xmacbookm5/Projects/vril/docs/vril-studio/presets_bank.js containing:
  - Top 12 Signature Showcase presets (indices 0..11)
  - 119+ additional Handcrafted Flagship VRIL Studio presets across 6 categories & 12 genres
  - All 234 Yamaha THR-II .thrl6p presets accurately mapped to VRIL's 11-slot WASM DSP contract

Total: 365 presets.
"""

import glob
import json
import math
import os
import re
from collections import Counter

THR_DIR = "/Users/xmacbookm5/Projects/symp/research/thr/Yamaha_THRII_presets/presets"
OUT_JS = "/Users/xmacbookm5/Projects/vril/docs/vril-studio/presets_bank.js"

GENRES = [
    "New Wave",
    "Funk / Disco",
    "90s Alternative",
    "Metal",
    "Classic Rock",
    "Blues",
    "Jazz",
    "Club / Techno",
    "Dub / Reggae",
    "Acoustic / Classical",
    "Bass",
    "Mastering",
]

THR_CAB_NAMES = {
    0: "British 4x12",
    1: "American 4x12",
    2: "Brown 4x12",
    3: "Vintage 4x12",
    4: "Fuel 4x12",
    5: "Juicy 4x12",
    6: "Mods 4x12",
    7: "American 2x12",
    8: "British 2x12",
    9: "British Blues 2x12",
    10: "Boutique 2x12",
    11: "Yamaha 2x12",
    12: "California 1x12",
    13: "American 1x12",
    14: "American 4x10",
    15: "Boutique 1x12",
    16: "Direct / Flat",
}

# THR Amp asset -> (vril_slot, vril_voicing_or_model_norm, friendly_amp_label, family_hint)
# Slot 2 = TubeAmp (voicing 0.0=Clean Twin, 0.25=Tweed, 0.50=British Crunch, 0.75=Plexi Lead, 1.0=Modern Hi-Gain)
# Slot 3 = NeuralAmp (model 0.0=Clean Boutique, 0.25=Edge, 0.50=British Crunch, 0.75=Modern Hi-Gain, 1.0=Bass SVT)
THR_AMP_MAP = {
    "THR10C_Deluxe":          (2, 0.00, "Classic Clean Deluxe", "clean"),
    "THR10C_BJunior2":        (2, 0.25, "Boutique Clean Tweed", "boutique"),
    "THR30_Carmen":           (2, 0.00, "Modern Clean Carmen",  "clean"),
    "THR10C_DC30":            (2, 0.50, "Classic Crunch DC30",  "crunch"),
    "THR30_SR101":            (2, 0.50, "Boutique Crunch SR101","crunch"),
    "THR10C_Mini":            (2, 0.50, "Modern Crunch Mini",   "crunch"),
    "THR10_Lead":             (2, 0.75, "Classic Lead Plexi",   "lead"),
    "THR30_Blondie":          (2, 0.75, "Boutique Lead Blondie","lead"),
    "THR10X_Brown1":          (2, 1.00, "Modern Lead Brown I",  "higain"),
    "THR10_Modern":           (2, 1.00, "Classic Hi-Gain",      "higain"),
    "THR30_FLead":            (2, 0.75, "Boutique Hi-Gain Lead","lead"),
    "THR10X_Brown2":          (2, 1.00, "Modern Hi-Gain Brown II","higain"),
    "THR10_Brit":             (2, 0.75, "Classic Special Brit", "lead"),
    "THR10X_South":           (2, 1.00, "Boutique Special South","higain"),
    "THR30_Stealth":          (2, 1.00, "Modern Stealth Hi-Gain","higain"),
    "THR10_Bass_Eden_Marcus": (3, 1.00, "Classic Bass Eden",    "bass"),
    "THR10_Bass_Mesa":        (3, 1.00, "Boutique Bass Mesa",   "bass"),
    "THR30_JKBass2":          (3, 1.00, "Modern Bass JK",       "bass"),
    "THR10_Aco_Condenser1":   (3, 0.00, "Acoustic Condenser",   "acoustic"),
    "THR10_Aco_Dynamic1":     (3, 0.00, "Acoustic Dynamic",     "acoustic"),
    "THR10_Aco_Tube1":        (3, 0.00, "Acoustic Tube Mic",    "acoustic"),
    "THR10_Aco_Nylon1":       (3, 0.00, "Acoustic Nylon",       "acoustic"),
    "THR10_Flat":             (3, 0.00, "Flat Studio Preamp",   "flat"),
    "THR10_Flat_A":           (3, 0.00, "Flat A Preamp",        "flat"),
    "THR10_Flat_B":           (3, 0.00, "Flat B Preamp",        "flat"),
    "THR10_Flat_V":           (3, 0.00, "Flat V Preamp",        "flat"),
}


def clamp(v, lo=0.0, hi=1.0):
    return max(lo, min(hi, float(v)))


def r3(v):
    return round(clamp(v), 3)


def slugify(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s or "preset"


def freq_norm(hz):
    return r3(math.log10(max(20.0, min(20000.0, hz)) / 20.0) / 3.0)


def gain_norm(db):
    return r3((db + 18.0) / 36.0)


def dyn_norm(db):
    return r3((db + 12.0) / 24.0)


def q_norm(q):
    return r3(math.log(max(0.25, min(16.0, q)) / 0.25) / math.log(64.0))


def eq_params(voicing=0.0, ms_mode=0.0, out_gain=0.5, bands=None):
    """Build Slot 6 (DynamicEq) param dict.
    bands: list of tuples (band_idx, on, kind_norm, hz, gain_db, q, dyn_db, thresh, place_norm)
      kind_norm: 0.0=Bell, 0.2=LowShelf, 0.4=HighShelf, 0.6=LowCut, 0.8=HighCut, 1.0=Notch
      place_norm: 0.0=Stereo, 0.25=Mid, 0.5=Side, 0.75=Left, 1.0=Right
    """
    d = {"0": r3(voicing), "1": r3(ms_mode), "2": r3(out_gain)}
    # Default disable unused bands cleanly so presets don't inherit stale bands
    for b in range(8):
        base = 3 + b * 8
        d[str(base + 0)] = 0.0
    if bands:
        for b, on, kind, hz, gdb, q, ddb, thr, place in bands:
            base = 3 + b * 8
            d[str(base + 0)] = 1.0 if on else 0.0
            d[str(base + 1)] = r3(kind)
            d[str(base + 2)] = freq_norm(hz)
            d[str(base + 3)] = gain_norm(gdb)
            d[str(base + 4)] = q_norm(q)
            d[str(base + 5)] = dyn_norm(ddb)
            d[str(base + 6)] = r3(thr)
            d[str(base + 7)] = r3(place)
    return d


def norm_params(raw_params):
    out = {}
    for slot_k, pdict in raw_params.items():
        sk = str(slot_k)
        out[sk] = {str(pk): r3(pv) for pk, pv in pdict.items()}
    return out


def make_preset(
    name,
    genre,
    category,
    device,
    desc,
    active_slots,
    params,
    amp_label=None,
    cab_label=None,
    wear=0.08,
    master=0.52,
    source="VRIL",
    preset_id=None,
):
    obj = {
        "id": preset_id or slugify(name),
        "name": name,
        "genre": genre,
        "category": category,
        "source": source,
        "device": device,
        "desc": desc,
        "wear": r3(wear),
        "master": r3(master),
        "activeSlots": sorted(set(int(s) for s in active_slots if 0 <= int(s) <= 10)),
        "params": norm_params(params),
    }
    if amp_label:
        obj["ampLabel"] = amp_label
    if cab_label:
        obj["cabLabel"] = cab_label
    return obj


# ==============================================================================
# HANDCRAFTED FLAGSHIP VRIL STUDIO PRESETS (131 total)
# ==============================================================================

def build_handcrafted_presets():
    # Build by category first, then order Top 12 showcase at the very front!
    flangers = [
        make_preset(
            "Daft Punk Discovery Jet Flanger",
            "Funk / Disco", "Flangers & Mod", "BL-20 / ADA Jet Flanger",
            "Razor-sharp positive-feedback exponential BBD jet-plane comb sweep inspired by Discovery.",
            [3, 4, 7, 5],
            {
                3: {0: 0.0, 1: 0.46, 2: 0.58, 3: 0.50, 4: 0.54, 5: 0.62},
                4: {0: 0.25, 1: 0.35, 2: 0.16, 3: 0.84, 4: 0.14},
                5: {0: 0.75, 1: 0.48, 2: 0.38, 3: 0.28, 4: 0.36, 6: 0.54, 7: 0.85},
                7: {0: 0.26, 1: 0.78, 2: 0.18, 3: 0.92, 4: 0.0, 5: 0.85, 6: 0.15, 7: 0.52, 8: 0.32},
            },
            amp_label="Clean Boutique", cab_label="2x12 British Blue", wear=0.08, master=0.52,
            preset_id="daft-punk-discovery-flanger",
        ),
        make_preset(
            "Daft Punk Homework Acid Flange",
            "Club / Techno", "Flangers & Mod", "WDF OD + ADA Jet Flanger",
            "Saturated WDF silicon overdrive slammed into a resonant positive-feedback BBD jet sweep.",
            [1, 7, 5],
            {
                1: {0: 0.0, 1: 0.72, 2: 0.64, 3: 0.68, 4: 0.88},
                5: {0: 0.75, 1: 0.42, 2: 0.52, 3: 0.22, 4: 0.32, 6: 0.56, 7: 0.90},
                7: {0: 0.34, 1: 0.82, 2: 0.22, 3: 0.94, 4: 0.0, 5: 0.90, 6: 0.28, 7: 0.58, 8: 0.60},
            },
            amp_label="WDF Silicon OD", cab_label="Direct / Synth", wear=0.14, master=0.50,
        ),
        make_preset(
            "90s Grunge Flanger Grind",
            "90s Alternative", "Flangers & Mod", "Fuzz -> Brit Crunch -> Gritty BBD Flanger",
            "Sludgy Seattle lead: germanium fuzz into a cranked British crunch, then a dark, saturated BBD flanger with heavy positive regeneration.",
            [0, 1, 2, 4, 7],
            {
                0: {0: 0.30, 1: 0.10, 2: 0.30, 3: 0.85},
                1: {0: 1.0, 1: 0.62, 2: 0.42, 3: 0.58, 4: 1.0},
                2: {0: 0.50, 1: 0.58, 2: 0.58, 3: 0.56, 4: 0.48, 5: 0.46, 6: 0.42, 7: 0.62},
                4: {0: 0.50, 1: 0.44, 2: 0.16, 3: 0.62, 4: 0.12},
                7: {0: 0.16, 1: 0.74, 2: 0.36, 3: 0.86, 4: 0.0, 5: 0.35, 6: 0.0, 7: 0.50, 8: 0.95},
            },
            amp_label="Brit Crunch", cab_label="4x12 V30 Modern", wear=0.16, master=0.50,
            preset_id="90s-grunge-flanger-grind",
        ),
        make_preset(
            "A/DA Metallic Grind Flanger",
            "Classic Rock", "Flangers & Mod", "Plexi Crunch -> Gritty Negative BBD",
            "Late-70s rack-flanger grind on a crunchy Plexi: slow, throaty negative-feedback sweep with BBD hiss and bite.",
            [2, 4, 7, 10],
            {
                2: {0: 0.75, 1: 0.52, 2: 0.54, 3: 0.62, 4: 0.50, 5: 0.48, 6: 0.40, 7: 0.64},
                4: {0: 0.50, 1: 0.40, 2: 0.16, 3: 0.64, 4: 0.16},
                7: {0: 0.12, 1: 0.82, 2: 0.44, 3: 0.14, 4: 0.0, 5: 0.40, 6: 0.0, 7: 0.52, 8: 0.88},
                10: {0: 0.67, 1: 0.30, 2: 0.10, 3: 0.55, 4: 0.40, 5: 0.10, 6: 0.14},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.18, master=0.50,
            preset_id="ada-metallic-grind-flanger",
        ),
        make_preset(
            "Talking Heads Remain in Light BL-20",
            "New Wave", "Flangers & Mod", "Bel BL-20 Negative BBD",
            "Hollow, throaty negative-feedback BBD comb grinding on a pushed Tweed: gritty, metallic and dark rather than glassy.",
            [2, 4, 5, 7],
            {
                2: {0: 0.25, 1: 0.46, 2: 0.50, 3: 0.62, 4: 0.52, 5: 0.50, 6: 0.38, 7: 0.66},
                4: {0: 0.25, 1: 0.42, 2: 0.16, 3: 0.66, 4: 0.12},
                5: {0: 0.50, 1: 0.50, 2: 0.30, 6: 0.54, 7: 0.80},
                7: {0: 0.22, 1: 0.70, 2: 0.30, 3: 0.10, 4: 0.0, 5: 0.45, 6: 0.10, 7: 0.54, 8: 0.80},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.12, master=0.52,
            preset_id="talking-heads-remain-in-light-bl20",
        ),
        make_preset(
            "Talking Heads Liquid Comb Guitar",
            "New Wave", "Flangers & Mod", "Clean Twin + Negative BBD + LA-2A",
            "Choppy new-wave rhythm guitar through a gritty negative-feedback BBD: deep hollow notches with grind, Opto-leveled.",
            [2, 4, 5, 7],
            {
                2: {0: 0.25, 1: 0.40, 2: 0.46, 3: 0.62, 4: 0.56, 5: 0.52, 6: 0.30, 7: 0.68},
                4: {0: 0.0, 1: 0.40, 2: 0.18, 3: 0.70, 4: 0.12},
                5: {0: 0.50, 1: 0.46, 2: 0.35, 5: 0.54, 6: 0.56, 7: 0.90},
                7: {0: 0.26, 1: 0.66, 2: 0.26, 3: 0.12, 4: 0.0, 5: 0.50, 6: 0.22, 7: 0.50, 8: 0.70},
            },
            amp_label="Clean Twin", cab_label="1x12 Tweed", wear=0.10, master=0.52,
        ),
        make_preset(
            "The Cure Disintegration Flange",
            "New Wave", "Flangers & Mod", "Negative BBD + Plate-140",
            "Lush gothic post-punk shimmer pairing slow negative-feedback BBD flanging with huge Plate-140 tail.",
            [2, 4, 7, 10],
            {
                2: {0: 0.0, 1: 0.34, 2: 0.52, 3: 0.48, 4: 0.66, 5: 0.60, 6: 0.28, 7: 0.66},
                4: {0: 0.25, 1: 0.40, 2: 0.16, 3: 0.80, 4: 0.24},
                7: {0: 0.16, 1: 0.76, 2: 0.28, 3: 0.14, 4: 0.0, 5: 0.94, 6: 0.08, 7: 0.56, 8: 0.50},
                10: {0: 0.33, 1: 0.74, 2: 0.22, 3: 0.42, 4: 0.78, 5: 0.38, 6: 0.42},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.14, master=0.52,
        ),
        make_preset(
            "Van Halen Unchained TZF Jet",
            "Classic Rock", "Flangers & Mod", "Plexi Lead + Through-Zero BBD",
            "Cranked Brown-Sound Plexi roaring through a dramatic through-zero negative-feedback jet flanger.",
            [0, 2, 4, 7, 10],
            {
                0: {0: 0.34, 1: 0.10, 2: 0.30, 3: 0.85},
                2: {0: 0.75, 1: 0.78, 2: 0.60, 3: 0.68, 4: 0.74, 5: 0.72, 6: 0.58, 7: 0.74},
                4: {0: 0.50, 1: 0.34, 2: 0.16, 3: 0.76, 4: 0.20},
                7: {0: 0.20, 1: 0.82, 2: 0.38, 3: 0.12, 4: 1.0, 5: 0.86, 6: 0.10, 7: 0.56, 8: 0.72},
                10: {0: 0.33, 1: 0.42, 2: 0.14, 3: 0.46, 4: 0.58, 5: 0.18, 6: 0.22},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.16, master=0.50,
            preset_id="van-halen-unchained-tzf-jet",
        ),
        make_preset(
            "BL-20 Dual BBD Stereo Sweep",
            "New Wave", "Flangers & Mod", "Bel BL-20 Dual BBD",
            "Wide quadrature stereo BBD flanging with through-zero cancellation and glassy studio sheen.",
            [7],
            {7: {0: 0.22, 1: 0.74, 2: 0.42, 3: 0.82, 4: 1.0, 5: 1.0, 6: 0.12, 7: 0.54, 8: 0.40}},
            amp_label="Studio Insert", cab_label="Stereo Bus", wear=0.06, master=0.52,
        ),
        make_preset(
            "Electric Mistress Shimmer",
            "Classic Rock", "Flangers & Mod", "EHX Electric Mistress BBD",
            "Silvery, chimey 70s Gilmour/Summers filter-matrix flanger with gentle positive resonance.",
            [3, 4, 7, 10],
            {
                3: {0: 0.0, 1: 0.44, 2: 0.58, 3: 0.50, 4: 0.56, 5: 0.66},
                4: {0: 0.25, 1: 0.36, 2: 0.16, 3: 0.84, 4: 0.20},
                7: {0: 0.18, 1: 0.58, 2: 0.34, 3: 0.78, 4: 0.0, 5: 0.84, 6: 0.05, 7: 0.46, 8: 0.66},
                10: {0: 0.0, 1: 0.54, 2: 0.18, 3: 0.42, 4: 0.66, 5: 0.26, 6: 0.26},
            },
            amp_label="Clean Boutique", cab_label="2x12 British Blue", wear=0.10, master=0.52,
        ),
        make_preset(
            "Roland SBF-325 Studio Flange",
            "Funk / Disco", "Flangers & Mod", "Roland SBF-325 Rack BBD",
            "Crisp rackmount stereo BBD chorus-flanger for synths, Rhodes, and studio drum overheads.",
            [7],
            {7: {0: 0.28, 1: 0.62, 2: 0.52, 3: 0.74, 4: 0.0, 5: 0.96, 6: 0.08, 7: 0.48, 8: 0.12}},
            amp_label="Rack Insert", cab_label="Stereo Bus", wear=0.05, master=0.52,
        ),
        make_preset(
            "Envelope Funk Flanger",
            "Funk / Disco", "Flangers & Mod", "Envelope-Tracked BBD Flanger",
            "Pick-attack envelope follower drives the BBD comb frequency for rubbery funk sweeps.",
            [3, 4, 7],
            {
                3: {0: 0.0, 1: 0.48, 2: 0.58, 3: 0.50, 4: 0.56, 5: 0.64},
                4: {0: 0.25, 1: 0.34, 2: 0.18, 3: 0.82, 4: 0.12},
                7: {0: 0.08, 1: 0.36, 2: 0.24, 3: 0.86, 4: 0.0, 5: 0.76, 6: 0.88, 7: 0.56, 8: 0.48},
            },
            amp_label="Clean Boutique", cab_label="2x12 British Blue", wear=0.06, master=0.52,
        ),
        make_preset(
            "JUN-6 Lush Synth Chorus",
            "New Wave", "Flangers & Mod", "Roland JUN-6 Dual BBD Chorus",
            "Iconic warm analog Juno-60 dual-BBD stereo chorus for widening pads, keys, and clean guitars.",
            [8],
            {8: {0: 0.0, 1: 0.26, 2: 0.72, 3: 0.18, 4: 0.64, 5: 0.95, 6: 0.52}},
            amp_label="Mod Rack", cab_label="Stereo Bus", wear=0.08, master=0.52,
        ),
        make_preset(
            "JC-120 Stereo Clean Chorus",
            "90s Alternative", "Flangers & Mod", "JC-120 Stereo Chorus Rig",
            "Crystalline solid-state-style clean tone bathed in wide, liquid stereo BBD chorus.",
            [3, 4, 8, 10],
            {
                3: {0: 0.0, 1: 0.42, 2: 0.58, 3: 0.48, 4: 0.52, 5: 0.70},
                4: {0: 0.25, 1: 0.32, 2: 0.16, 3: 0.86, 4: 0.18},
                8: {0: 0.0, 1: 0.22, 2: 0.66, 3: 0.12, 4: 0.72, 5: 1.0, 6: 0.50},
                10: {0: 0.0, 1: 0.48, 2: 0.16, 3: 0.44, 4: 0.62, 5: 0.22, 6: 0.24},
            },
            amp_label="Clean Boutique", cab_label="2x12 British Blue", wear=0.04, master=0.52,
        ),
        make_preset(
            "BI-TRON 24-Stage Liquid Phaser",
            "Funk / Disco", "Flangers & Mod", "BI-TRON 24-Stage Phaser",
            "Deep 24-stage all-pass analog phase shifter with chewy vocal resonance and stereo motion.",
            [8],
            {8: {0: 0.33, 1: 0.28, 2: 0.76, 3: 0.74, 4: 0.62, 5: 0.88, 6: 0.55}},
            amp_label="Mod Rack", cab_label="Stereo Bus", wear=0.10, master=0.52,
        ),
        make_preset(
            "Hendrix Uni-Vibe Swirl",
            "Classic Rock", "Flangers & Mod", "Plexi + Optical Phaser Swirl",
            "Throbbing asymmetrical 1969 psychedelic swirl into a singing British Plexi stack.",
            [1, 2, 4, 8, 10],
            {
                1: {0: 1.0, 1: 0.58, 2: 0.56, 3: 0.66, 4: 0.85},
                2: {0: 0.75, 1: 0.62, 2: 0.58, 3: 0.64, 4: 0.66, 5: 0.60, 6: 0.54, 7: 0.72},
                4: {0: 0.50, 1: 0.42, 2: 0.14, 3: 0.72, 4: 0.24},
                8: {0: 0.33, 1: 0.42, 2: 0.78, 3: 0.56, 4: 0.54, 5: 0.72, 6: 0.54},
                10: {0: 0.67, 1: 0.44, 2: 0.12, 3: 0.48, 4: 0.52, 5: 0.15, 6: 0.24},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.22, master=0.50,
        ),
        make_preset(
            "Parliament Auto-Wah",
            "Funk / Disco", "Flangers & Mod", "Mutron Envelope Auto-Wah",
            "Quacky, vocal envelope-triggered resonant bandpass filter built for mothership funk riffs.",
            [3, 4, 5, 8],
            {
                3: {0: 0.0, 1: 0.48, 2: 0.58, 3: 0.54, 4: 0.58, 5: 0.64},
                4: {0: 0.25, 1: 0.34, 2: 0.16, 3: 0.82, 4: 0.14},
                5: {0: 0.25, 1: 0.46, 2: 0.45, 3: 0.25, 4: 0.35, 6: 0.54, 7: 0.88},
                8: {0: 0.67, 1: 0.52, 2: 0.82, 3: 0.68, 4: 0.66, 5: 0.55, 6: 0.78},
            },
            amp_label="Clean Boutique", cab_label="2x12 British Blue", wear=0.08, master=0.52,
        ),
        make_preset(
            "Bootsy Envelope Filter",
            "Bass", "Flangers & Mod", "Bass SVT + Envelope Filter",
            "Sub-heavy space-bass envelope filter with juicy resonance and punchy VCA compression.",
            [3, 4, 5, 8],
            {
                3: {0: 1.0, 1: 0.56, 2: 0.62, 3: 0.68, 4: 0.54, 5: 0.58},
                4: {0: 1.0, 1: 0.38, 2: 0.08, 3: 0.70, 4: 0.12},
                5: {0: 0.75, 1: 0.44, 2: 0.48, 3: 0.24, 4: 0.36, 6: 0.56, 7: 0.85},
                8: {0: 0.67, 1: 0.46, 2: 0.86, 3: 0.76, 4: 0.56, 5: 0.40, 6: 0.72},
            },
            amp_label="Bass SVT", cab_label="8x10 Classic Bass", wear=0.10, master=0.52,
        ),
        make_preset(
            "Twin Optical Harmonic Tremolo",
            "Blues", "Flangers & Mod", "Clean Twin + Optical Tremolo",
            "Warm tube-bias harmonic tremolo floating over a glassy Clean Twin and drippy Spring-636.",
            [2, 4, 8, 10],
            {
                2: {0: 0.0, 1: 0.38, 2: 0.56, 3: 0.50, 4: 0.64, 5: 0.56, 6: 0.34, 7: 0.68},
                4: {0: 0.0, 1: 0.40, 2: 0.14, 3: 0.76, 4: 0.22},
                8: {0: 1.0, 1: 0.36, 2: 0.68, 3: 0.20, 4: 0.58, 5: 0.64, 6: 0.74},
                10: {0: 0.67, 1: 0.52, 2: 0.10, 3: 0.44, 4: 0.56, 5: 0.16, 6: 0.34},
            },
            amp_label="Clean Twin", cab_label="1x12 Tweed", wear=0.18, master=0.52,
        ),
        make_preset(
            "60s Surf Chop Tremolo",
            "Classic Rock", "Flangers & Mod", "Hard Chop Trem + Spring-636",
            "Deep rhythmic chopper tremolo drenched in cavernous vintage surf spring reverb.",
            [2, 4, 8, 10],
            {
                2: {0: 0.0, 1: 0.34, 2: 0.50, 3: 0.46, 4: 0.74, 5: 0.68, 6: 0.26, 7: 0.68},
                4: {0: 0.25, 1: 0.34, 2: 0.16, 3: 0.84, 4: 0.22},
                8: {0: 1.0, 1: 0.58, 2: 0.90, 3: 0.15, 4: 0.66, 5: 0.50, 6: 0.88},
                10: {0: 0.67, 1: 0.66, 2: 0.14, 3: 0.36, 4: 0.64, 5: 0.22, 6: 0.48},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.16, master=0.52,
        ),
        make_preset(
            "Shoegaze Slow Flange Wash",
            "90s Alternative", "Flangers & Mod", "Slow BBD Flange + Hall Wash",
            "Hypnotic glacial BBD flanger melting into a modulated Concert Hall wall of sound.",
            [2, 4, 7, 9, 10],
            {
                2: {0: 0.25, 1: 0.50, 2: 0.56, 3: 0.54, 4: 0.60, 5: 0.54, 6: 0.44, 7: 0.66},
                4: {0: 0.25, 1: 0.42, 2: 0.14, 3: 0.78, 4: 0.28},
                7: {0: 0.09, 1: 0.84, 2: 0.32, 3: 0.80, 4: 1.0, 5: 0.96, 6: 0.10, 7: 0.60, 8: 0.58},
                9: {0: 0.67, 1: 0.54, 2: 0.56, 3: 0.46, 4: 0.48, 5: 0.52, 6: 0.85, 7: 0.38},
                10: {0: 0.0, 1: 0.84, 2: 0.26, 3: 0.48, 4: 0.86, 5: 0.52, 6: 0.52},
            },
            amp_label="Tweed Deluxe", cab_label="2x12 British Blue", wear=0.20, master=0.50,
        ),
        make_preset(
            "Techno Riser Jet Sweep",
            "Club / Techno", "Flangers & Mod", "TZF Jet Flanger + Plate",
            "High-resonance stereo through-zero jet flanger tuned for warehouse synth builds and percussion risers.",
            [7, 10],
            {
                7: {0: 0.14, 1: 0.92, 2: 0.26, 3: 0.96, 4: 1.0, 5: 1.0, 6: 0.20, 7: 0.64, 8: 0.35},
                10: {0: 0.33, 1: 0.64, 2: 0.20, 3: 0.38, 4: 0.76, 5: 0.30, 6: 0.34},
            },
            amp_label="Club FX Bus", cab_label="Stereo Bus", wear=0.04, master=0.50,
        ),
    ]

    compressors = [
        make_preset(
            "Pulsar VM-COMP Master Bus Glue",
            "Mastering", "Compressors", "Pulsar VM-COMP Vari-Mu",
            "Silky tube Vari-Mu bus glue with sidechain HPF and Pultec warmth for cohesive master mixes.",
            [5, 6],
            {
                5: {0: 0.0, 1: 0.52, 2: 0.32, 3: 0.38, 4: 0.44, 5: 0.58, 6: 0.54, 7: 0.88, 8: 0.0, 9: 1.0, 10: 0.28, 11: 0.55, 12: 0.60},
                6: eq_params(0.5, 0.0, 0.5, [
                    (0, 1, 0.6, 28, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (1, 1, 0.2, 65, 1.4, 0.75, 0.0, 0.5, 0.0),
                    (5, 1, 0.4, 12000, 1.8, 0.70, 0.0, 0.5, 0.0),
                ]),
            },
            amp_label="VM-COMP Tube", cab_label="Master Bus", wear=0.10, master=0.52,
            preset_id="pulsar-vm-comp-master-bus-glue",
        ),
        make_preset(
            "VM-COMP Vocal Silk",
            "Acoustic / Classical", "Compressors", "VM-COMP Vari-Mu Tube",
            "Creamy tube triode vocal leveling that thickens chest tone while smoothing sibilant peaks.",
            [5],
            {5: {0: 0.0, 1: 0.46, 2: 0.30, 3: 0.32, 4: 0.46, 5: 0.56, 6: 0.56, 7: 0.92, 8: 0.0, 9: 1.0, 10: 0.24, 11: 0.64, 12: 0.58}},
            amp_label="VM-COMP Tube", cab_label="Vocal Strip", wear=0.10, master=0.52,
        ),
        make_preset(
            "VM-COMP Drum Bus Punch",
            "Classic Rock", "Compressors", "VM-COMP Vari-Mu Punch",
            "Slow-attack tube drum bus compression that lets kick/snare transients snap while gluing room mics.",
            [5],
            {5: {0: 0.0, 1: 0.40, 2: 0.46, 3: 0.56, 4: 0.34, 5: 0.66, 6: 0.58, 7: 0.80, 8: 0.2, 9: 1.0, 10: 0.34, 11: 0.48, 12: 0.54}},
            amp_label="VM-COMP Tube", cab_label="Drum Bus", wear=0.14, master=0.52,
        ),
        make_preset(
            "VM-COMP Acoustic Warmth",
            "Acoustic / Classical", "Compressors", "VM-COMP Vari-Mu",
            "Gentle, musical Vari-Mu leveling that adds transformer body to fingerpicked acoustic instruments.",
            [5],
            {5: {0: 0.0, 1: 0.54, 2: 0.24, 3: 0.44, 4: 0.50, 5: 0.50, 6: 0.52, 7: 0.86, 8: 0.0, 9: 1.0, 10: 0.20, 11: 0.52, 12: 0.50}},
            amp_label="VM-COMP Tube", cab_label="Acoustic Bus", wear=0.08, master=0.52,
        ),
        make_preset(
            "FET 1176 All-Buttons Drum Smash",
            "90s Alternative", "Compressors", "FET 1176 All-Buttons",
            "Explosive 'British Mode' 1176 parallel room-mic smash with aggressive harmonic pumping.",
            [5],
            {5: {0: 0.25, 1: 0.26, 2: 0.92, 3: 0.14, 4: 0.18, 5: 0.78, 6: 0.62, 7: 0.62, 8: 1.0, 9: 1.0, 10: 0.32, 11: 0.50, 12: 0.56}},
            amp_label="FET 1176", cab_label="Parallel Drums", wear=0.14, master=0.50,
        ),
        make_preset(
            "FET 1176 Aggressive Rock Vocal",
            "Classic Rock", "Compressors", "FET 1176 Fast Grab",
            "Fast-attack, fast-release FET grab that pins lead vocals right at the front of loud guitar mixes.",
            [5],
            {5: {0: 0.25, 1: 0.38, 2: 0.48, 3: 0.18, 4: 0.22, 5: 0.62, 6: 0.58, 7: 0.94, 8: 0.0, 9: 1.0, 10: 0.26, 11: 0.68, 12: 0.58}},
            amp_label="FET 1176", cab_label="Vocal Strip", wear=0.08, master=0.52,
        ),
        make_preset(
            "FET 1176 Snare Crack",
            "Funk / Disco", "Compressors", "FET 1176 Transient",
            "Medium-slow attack lets the stick transient whip through before clamping the snare ring.",
            [5],
            {5: {0: 0.25, 1: 0.36, 2: 0.54, 3: 0.48, 4: 0.24, 5: 0.64, 6: 0.58, 7: 0.85, 8: 0.0, 9: 1.0, 10: 0.30, 11: 0.58, 12: 0.54}},
            amp_label="FET 1176", cab_label="Snare Bus", wear=0.08, master=0.52,
        ),
        make_preset(
            "FET 1176 Bass Grit",
            "Bass", "Compressors", "FET 1176 Bass Drive",
            "Punchy, growling FET compression with driven input transformer for locked-in rock/funk bass.",
            [5],
            {5: {0: 0.25, 1: 0.38, 2: 0.50, 3: 0.28, 4: 0.30, 5: 0.72, 6: 0.56, 7: 0.88, 8: 0.0, 9: 1.0, 10: 0.22, 11: 0.44, 12: 0.52}},
            amp_label="FET 1176", cab_label="Bass Strip", wear=0.10, master=0.52,
        ),
        make_preset(
            "Opto LA-2A Velvet Vocal",
            "Jazz", "Compressors", "Opto LA-2A T4B",
            "Effortless two-stage electro-optical T4B release curve for lush, intimate vocal sustain.",
            [5],
            {5: {0: 0.50, 1: 0.44, 2: 0.32, 3: 0.42, 4: 0.58, 5: 0.54, 6: 0.56, 7: 1.0, 8: 0.0, 9: 1.0, 10: 0.20, 11: 0.62, 12: 0.54}},
            amp_label="Opto LA-2A", cab_label="Vocal Strip", wear=0.10, master=0.52,
        ),
        make_preset(
            "Opto LA-2A Smooth Bass",
            "Dub / Reggae", "Compressors", "Opto LA-2A T4B",
            "Round, pillowy optical leveling that keeps deep reggae and Motown bass lines solid and warm.",
            [5],
            {5: {0: 0.50, 1: 0.42, 2: 0.36, 3: 0.46, 4: 0.62, 5: 0.56, 6: 0.56, 7: 0.94, 8: 0.0, 9: 1.0, 10: 0.16, 11: 0.40, 12: 0.50}},
            amp_label="Opto LA-2A", cab_label="Bass Strip", wear=0.12, master=0.52,
        ),
        make_preset(
            "Opto LA-2A Rhodes Glow",
            "Funk / Disco", "Compressors", "Opto LA-2A T4B",
            "Tames spiky electric piano bell attacks while bringing up warm tine sustain and harmonic bloom.",
            [5],
            {5: {0: 0.50, 1: 0.48, 2: 0.30, 3: 0.38, 4: 0.54, 5: 0.58, 6: 0.54, 7: 0.90, 8: 0.0, 9: 1.0, 10: 0.22, 11: 0.56, 12: 0.52}},
            amp_label="Opto LA-2A", cab_label="Keys Bus", wear=0.10, master=0.52,
        ),
        make_preset(
            "VCA SSL Bus Glue",
            "Mastering", "Compressors", "VCA 4000 G-Bus",
            "Classic 4:1 slow-attack, auto-release VCA mix bus glue for crisp punch and stereo cohesion.",
            [5],
            {5: {0: 0.75, 1: 0.52, 2: 0.34, 3: 0.58, 4: 0.28, 5: 0.48, 6: 0.54, 7: 0.92, 8: 0.0, 9: 1.0, 10: 0.32, 11: 0.50, 12: 0.50}},
            amp_label="VCA SSL", cab_label="Mix Bus", wear=0.04, master=0.52,
        ),
        make_preset(
            "VCA Parallel NY Drums",
            "Club / Techno", "Compressors", "VCA Parallel Smash",
            "Heavy New York-style parallel drum bus slam blended at 55% for massive weight without killing transients.",
            [5],
            {5: {0: 0.75, 1: 0.28, 2: 0.72, 3: 0.26, 4: 0.24, 5: 0.62, 6: 0.62, 7: 0.55, 8: 0.4, 9: 1.0, 10: 0.30, 11: 0.52, 12: 0.55}},
            amp_label="VCA SSL", cab_label="Drum Bus", wear=0.06, master=0.52,
        ),
        make_preset(
            "VCA Mix Cohesion",
            "New Wave", "Compressors", "VCA 2:1 Gentle Glue",
            "Transparent 2:1 VCA leveling that locks synths, guitars, and drums into one polished record.",
            [5],
            {5: {0: 0.75, 1: 0.58, 2: 0.22, 3: 0.52, 4: 0.34, 5: 0.46, 6: 0.53, 7: 0.88, 8: 0.0, 9: 1.0, 10: 0.28, 11: 0.50, 12: 0.50}},
            amp_label="VCA SSL", cab_label="Mix Bus", wear=0.04, master=0.52,
        ),
        make_preset(
            "Mastering Brickwall -0.3dB",
            "Mastering", "Compressors", "Mastering Brickwall Limiter",
            "Clean, zero-overshoot mastering peak limiter with fast transparent release for loud commercial masters.",
            [5],
            {5: {0: 1.0, 1: 0.74, 2: 1.0, 3: 0.04, 4: 0.26, 5: 0.58, 6: 0.56, 7: 1.0, 8: 0.0, 9: 1.0, 10: 0.14, 11: 0.50, 12: 0.50}},
            amp_label="Brickwall", cab_label="Master Bus", wear=0.0, master=0.52,
        ),
        make_preset(
            "Club Techno Pump Bus",
            "Club / Techno", "Compressors", "VCA Pumping Bus",
            "Aggressive fast-release club compressor tuned to breathe and pump in time with four-on-the-floor kicks.",
            [5],
            {5: {0: 0.75, 1: 0.34, 2: 0.64, 3: 0.22, 4: 0.20, 5: 0.60, 6: 0.58, 7: 0.90, 8: 0.2, 9: 1.0, 10: 0.12, 11: 0.46, 12: 0.56}},
            amp_label="VCA Pump", cab_label="Club Bus", wear=0.04, master=0.52,
        ),
        make_preset(
            "Jazz Ride & Upright Glue",
            "Jazz", "Compressors", "VM-COMP Gentle Glue",
            "Airy, open Vari-Mu dynamics preserving delicate brush strokes and acoustic bass micro-dynamics.",
            [5],
            {5: {0: 0.0, 1: 0.60, 2: 0.22, 3: 0.48, 4: 0.52, 5: 0.48, 6: 0.52, 7: 0.80, 8: 0.0, 9: 1.0, 10: 0.22, 11: 0.52, 12: 0.50}},
            amp_label="VM-COMP Tube", cab_label="Jazz Bus", wear=0.08, master=0.52,
        ),
        make_preset(
            "Classical Gentle Leveler",
            "Acoustic / Classical", "Compressors", "Opto Transparent Leveler",
            "Whisper-quiet 1.5:1 optical leveling for orchestral and chamber recordings with zero audible pumping.",
            [5],
            {5: {0: 0.50, 1: 0.66, 2: 0.16, 3: 0.58, 4: 0.66, 5: 0.44, 6: 0.51, 7: 0.75, 8: 0.0, 9: 1.0, 10: 0.16, 11: 0.50, 12: 0.50}},
            amp_label="Opto LA-2A", cab_label="Master Bus", wear=0.02, master=0.52,
        ),
    ]

    pedals = [
        make_preset(
            "TS808 Tube Screamer Tight Boost",
            "Metal", "Pedals & Drives", "WDF TS808 Overdrive",
            "Low drive, high level, 720 Hz mid-hump tighten-up boost for modern high-gain metal amps.",
            [1],
            {1: {0: 0.33, 1: 0.18, 2: 0.68, 3: 0.88, 4: 1.0}},
            amp_label="TS808 Boost", cab_label="Pedalboard", wear=0.06, master=0.52,
        ),
        make_preset(
            "TS808 Blues Grit",
            "Blues", "Pedals & Drives", "WDF TS808 + Tweed Deluxe",
            "Stevie-style asymmetric mid-hump overdrive pushing a warm Tweed Deluxe into singing sustain.",
            [1, 2, 4, 10],
            {
                1: {0: 0.33, 1: 0.54, 2: 0.58, 3: 0.72, 4: 1.0},
                2: {0: 0.25, 1: 0.48, 2: 0.56, 3: 0.58, 4: 0.58, 5: 0.54, 6: 0.48, 7: 0.68},
                4: {0: 0.0, 1: 0.40, 2: 0.14, 3: 0.74, 4: 0.24},
                10: {0: 0.67, 1: 0.42, 2: 0.10, 3: 0.46, 4: 0.52, 5: 0.14, 6: 0.24},
            },
            amp_label="Tweed Deluxe", cab_label="1x12 Tweed", wear=0.16, master=0.52,
        ),
        make_preset(
            "Silicon OD Transparent Push",
            "Blues", "Pedals & Drives", "WDF Symmetric Silicon OD",
            "Open, touch-sensitive 1N4148 symmetric silicon overdrive with natural clean blend.",
            [1, 2, 4],
            {
                1: {0: 0.0, 1: 0.42, 2: 0.60, 3: 0.72, 4: 0.88},
                2: {0: 0.0, 1: 0.36, 2: 0.54, 3: 0.54, 4: 0.62, 5: 0.56, 6: 0.30, 7: 0.68},
                4: {0: 0.25, 1: 0.38, 2: 0.14, 3: 0.78, 4: 0.20},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.10, master=0.52,
        ),
        make_preset(
            "Klon-Style Mid Honk",
            "Classic Rock", "Pedals & Drives", "WDF Clean-Blend OD",
            "Transparent harmonic boost with parallel clean-blend sparkle and articulate upper-mid bite.",
            [1, 2, 4],
            {
                1: {0: 0.0, 1: 0.34, 2: 0.66, 3: 0.82, 4: 0.72},
                2: {0: 0.50, 1: 0.46, 2: 0.52, 3: 0.62, 4: 0.62, 5: 0.58, 6: 0.36, 7: 0.68},
                4: {0: 0.25, 1: 0.36, 2: 0.14, 3: 0.76, 4: 0.18},
            },
            amp_label="British Crunch", cab_label="2x12 British Blue", wear=0.10, master=0.52,
        ),
        make_preset(
            "RAT 90s Grunge Distortion",
            "90s Alternative", "Pedals & Drives", "WDF Hard-Clip RAT",
            "Raw, snarling hard-clipping distortion with 1.4 kHz grind straight out of 1992 Seattle.",
            [1, 2, 4],
            {
                1: {0: 0.67, 1: 0.72, 2: 0.52, 3: 0.70, 4: 1.0},
                2: {0: 0.50, 1: 0.52, 2: 0.58, 3: 0.56, 4: 0.58, 5: 0.54, 6: 0.44, 7: 0.68},
                4: {0: 0.50, 1: 0.36, 2: 0.16, 3: 0.72, 4: 0.18},
            },
            amp_label="British Crunch", cab_label="4x12 V30 Modern", wear=0.16, master=0.50,
        ),
        make_preset(
            "DS-1 Hard-Clip Punk",
            "90s Alternative", "Pedals & Drives", "WDF Hard-Clip DS-1",
            "Buzzsaw hard-clipping diode distortion with bright scooped bite for fast power-chord punk.",
            [0, 1, 2, 4],
            {
                0: {0: 0.32, 1: 0.10, 2: 0.28, 3: 0.85},
                1: {0: 0.67, 1: 0.82, 2: 0.64, 3: 0.74, 4: 1.0},
                2: {0: 0.75, 1: 0.58, 2: 0.56, 3: 0.48, 4: 0.68, 5: 0.62, 6: 0.32, 7: 0.68},
                4: {0: 0.50, 1: 0.30, 2: 0.18, 3: 0.76, 4: 0.14},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.12, master=0.50,
        ),
        make_preset(
            "Germanium Fuzz Face Hendrix",
            "Classic Rock", "Pedals & Drives", "WDF Germanium Fuzz",
            "Singing, wooly germanium transistor fuzz that cleans up with dynamics and roars at full tilt.",
            [1, 2, 4, 10],
            {
                1: {0: 1.0, 1: 0.78, 2: 0.54, 3: 0.72, 4: 1.0},
                2: {0: 0.75, 1: 0.56, 2: 0.60, 3: 0.62, 4: 0.64, 5: 0.58, 6: 0.56, 7: 0.70},
                4: {0: 0.50, 1: 0.44, 2: 0.12, 3: 0.70, 4: 0.22},
                10: {0: 0.33, 1: 0.44, 2: 0.12, 3: 0.46, 4: 0.56, 5: 0.16, 6: 0.22},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.24, master=0.50,
        ),
        make_preset(
            "Big Muff Shoegaze Wall",
            "90s Alternative", "Pedals & Drives", "WDF Germanium Wall Fuzz",
            "Infinite violin-like sustain fuzz wall flowing into huge Plate-140 reverb for shoegaze chords.",
            [1, 2, 4, 10],
            {
                1: {0: 1.0, 1: 0.90, 2: 0.62, 3: 0.70, 4: 1.0},
                2: {0: 0.0, 1: 0.42, 2: 0.62, 3: 0.44, 4: 0.64, 5: 0.58, 6: 0.38, 7: 0.68},
                4: {0: 0.50, 1: 0.38, 2: 0.14, 3: 0.74, 4: 0.26},
                10: {0: 0.33, 1: 0.78, 2: 0.22, 3: 0.44, 4: 0.80, 5: 0.40, 6: 0.44},
            },
            amp_label="Clean Twin", cab_label="4x12 V30 Modern", wear=0.18, master=0.50,
        ),
        make_preset(
            "Octave Doom Fuzz",
            "Metal", "Pedals & Drives", "WDF Crushed Doom Fuzz",
            "Seismic sub-heavy stoner/doom fuzz saturating a sagging tube power stage.",
            [1, 2, 4],
            {
                1: {0: 1.0, 1: 0.96, 2: 0.38, 3: 0.78, 4: 1.0},
                2: {0: 0.75, 1: 0.74, 2: 0.76, 3: 0.58, 4: 0.48, 5: 0.44, 6: 0.78, 7: 0.74},
                4: {0: 0.50, 1: 0.48, 2: 0.08, 3: 0.64, 4: 0.22},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.22, master=0.50,
        ),
        make_preset(
            "Club Acid 303 Overdrive",
            "Club / Techno", "Pedals & Drives", "WDF Acid 303 Clipper",
            "Squelchy asymmetric WDF diode overdrive sculpted for acid basslines and techno synth leads.",
            [1, 6, 5],
            {
                1: {0: 0.67, 1: 0.76, 2: 0.70, 3: 0.72, 4: 0.92},
                6: eq_params(0.0, 0.0, 0.5, [
                    (0, 1, 0.6, 38, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (2, 1, 0.0, 950, 3.8, 1.4, 0.0, 0.5, 0.0),
                    (4, 1, 0.0, 2800, 2.5, 1.2, -2.5, 0.48, 0.0),
                ]),
                5: {0: 0.75, 1: 0.42, 2: 0.50, 3: 0.20, 4: 0.28, 6: 0.56, 7: 0.90},
            },
            amp_label="WDF 303 Clip", cab_label="Club Synth", wear=0.10, master=0.50,
            preset_id="club-acid-303-overdrive",
        ),
        make_preset(
            "Industrial Techno Shred",
            "Club / Techno", "Pedals & Drives", "WDF Hard-Clip + FET Smash",
            "Brutal Berlin-warehouse hard-clip distortion slammed into an 1176 FET compressor.",
            [1, 5],
            {
                1: {0: 0.67, 1: 0.92, 2: 0.74, 3: 0.74, 4: 0.95},
                5: {0: 0.25, 1: 0.30, 2: 0.82, 3: 0.14, 4: 0.20, 5: 0.74, 6: 0.58, 7: 0.88, 8: 0.8, 9: 1.0, 10: 0.26, 11: 0.54, 12: 0.56},
            },
            amp_label="WDF Shred", cab_label="Direct Bus", wear=0.14, master=0.48,
        ),
        make_preset(
            "Lo-Fi Tape Saturation",
            "Dub / Reggae", "Pedals & Drives", "WDF Warm OD + Tape Wear",
            "Gentle low-drive diode warmth paired with analog tape wow, flutter, and iron inductor tone.",
            [1, 6, 9],
            {
                1: {0: 0.0, 1: 0.26, 2: 0.38, 3: 0.62, 4: 0.62},
                6: eq_params(1.0, 0.0, 0.5, [
                    (0, 1, 0.6, 85, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (5, 1, 0.8, 6200, 0.0, 0.71, 0.0, 0.5, 0.0),
                ]),
                9: {0: 0.0, 1: 0.16, 2: 0.18, 3: 0.68, 4: 0.76, 5: 0.36, 6: 0.25, 7: 0.28},
            },
            amp_label="Tape Preamp", cab_label="Lo-Fi Bus", wear=0.48, master=0.52,
        ),
        make_preset(
            "Bass SansAmp Grit",
            "Bass", "Pedals & Drives", "WDF Blend OD + Bass SVT",
            "Parallel-blended tube/silicon bass overdrive keeping sub-fundamental intact with clanky top grit.",
            [1, 3, 4],
            {
                1: {0: 0.0, 1: 0.58, 2: 0.64, 3: 0.70, 4: 0.58},
                3: {0: 1.0, 1: 0.56, 2: 0.62, 3: 0.64, 4: 0.52, 5: 0.66},
                4: {0: 1.0, 1: 0.34, 2: 0.08, 3: 0.72, 4: 0.12},
            },
            amp_label="Bass SVT", cab_label="8x10 Classic Bass", wear=0.10, master=0.52,
        ),
        make_preset(
            "Funky Clean Boost",
            "Funk / Disco", "Pedals & Drives", "WDF Transparent Clean Boost",
            "Sparkling low-gain preamp boost that adds glassy snap and harmonic presence to rhythm chords.",
            [1, 5],
            {
                1: {0: 0.0, 1: 0.16, 2: 0.70, 3: 0.78, 4: 0.65},
                5: {0: 0.75, 1: 0.48, 2: 0.36, 3: 0.24, 4: 0.32, 6: 0.54, 7: 0.88},
            },
            amp_label="Clean Boost", cab_label="Pedalboard", wear=0.04, master=0.52,
        ),
        make_preset(
            "Metal Tight Gate + OD",
            "Metal", "Pedals & Drives", "Hysteresis Gate + TS808",
            "Djent-tight front-end noise gate feeding a 320 Hz high-passed Tube Screamer boost.",
            [0, 1],
            {
                0: {0: 0.46, 1: 0.06, 2: 0.22, 3: 0.96, 4: 0.10},
                1: {0: 0.33, 1: 0.22, 2: 0.72, 3: 0.86, 4: 1.0},
            },
            amp_label="Gate + TS808", cab_label="Front End", wear=0.04, master=0.52,
        ),
        make_preset(
            "Blues Edge of Breakup",
            "Blues", "Pedals & Drives", "WDF Silicon OD + Tweed",
            "Dynamic touch-responsive crunch that purrs clean on soft picking and barks when you dig in.",
            [1, 2, 4, 10],
            {
                1: {0: 0.0, 1: 0.32, 2: 0.54, 3: 0.68, 4: 0.82},
                2: {0: 0.25, 1: 0.44, 2: 0.54, 3: 0.58, 4: 0.56, 5: 0.52, 6: 0.50, 7: 0.68},
                4: {0: 0.0, 1: 0.42, 2: 0.14, 3: 0.74, 4: 0.24},
                10: {0: 0.67, 1: 0.40, 2: 0.10, 3: 0.46, 4: 0.50, 5: 0.12, 6: 0.22},
            },
            amp_label="Tweed Deluxe", cab_label="1x12 Tweed", wear=0.18, master=0.52,
        ),
        make_preset(
            "New Wave Post-Punk Bite",
            "New Wave", "Pedals & Drives", "WDF Bright OD + Crunch",
            "Angular, wiry post-punk overdrive with tight low end and metallic upper-mid snap.",
            [1, 2, 4, 8],
            {
                1: {0: 0.33, 1: 0.44, 2: 0.74, 3: 0.72, 4: 0.90},
                2: {0: 0.50, 1: 0.42, 2: 0.42, 3: 0.62, 4: 0.74, 5: 0.68, 6: 0.22, 7: 0.66},
                4: {0: 0.25, 1: 0.30, 2: 0.20, 3: 0.84, 4: 0.16},
                8: {0: 0.0, 1: 0.28, 2: 0.46, 3: 0.16, 4: 0.72, 5: 0.86, 6: 0.34},
            },
            amp_label="British Crunch", cab_label="2x12 British Blue", wear=0.10, master=0.52,
        ),
        make_preset(
            "Dub Preamp Saturation",
            "Dub / Reggae", "Pedals & Drives", "WDF Console Preamp + Spring",
            "Warm overdriven console preamp grit feeding a dark dub spring tank.",
            [1, 6, 10],
            {
                1: {0: 0.0, 1: 0.38, 2: 0.44, 3: 0.68, 4: 0.76},
                6: eq_params(1.0, 0.0, 0.5, [
                    (1, 1, 0.2, 120, 2.8, 0.75, 0.0, 0.5, 0.0),
                    (4, 1, 0.4, 5500, -2.5, 0.70, 0.0, 0.5, 0.0),
                ]),
                10: {0: 0.67, 1: 0.62, 2: 0.12, 3: 0.56, 4: 0.62, 5: 0.18, 6: 0.36},
            },
            amp_label="Dub Preamp", cab_label="Console Bus", wear=0.28, master=0.52,
        ),
    ]

    dynamic_eqs = [
        make_preset(
            "Pro-Q 4 Mastering Polish",
            "Mastering", "Dynamic EQ", "Pro-Q 4 Dynamic EQ + Limiter",
            "Surgical 8-band mastering polish with sub cleanup, dynamic mud control, air shelf, and brickwall ceiling.",
            [6, 5],
            {
                6: eq_params(0.0, 1.0, 0.52, [
                    (0, 1, 0.6, 28, 0.0, 0.71, 0.0, 0.50, 0.50),
                    (1, 1, 0.2, 72, 1.6, 0.72, 0.0, 0.50, 0.25),
                    (2, 1, 0.0, 290, -1.4, 1.3, -2.2, 0.52, 0.0),
                    (3, 1, 0.0, 1400, 0.8, 0.9, 0.0, 0.50, 0.0),
                    (4, 1, 0.0, 3600, -0.6, 1.8, -2.4, 0.54, 0.0),
                    (5, 1, 0.4, 11500, 2.2, 0.68, 0.0, 0.50, 0.50),
                ]),
                5: {0: 1.0, 1: 0.76, 2: 1.0, 3: 0.05, 4: 0.28, 5: 0.54, 6: 0.54, 7: 1.0},
            },
            amp_label="Pro-Q 4 M/S", cab_label="Master Bus", wear=0.0, master=0.52,
            preset_id="pro-q-4-mastering-polish",
        ),
        make_preset(
            "Pro-Q Vocal Air & Presence",
            "Acoustic / Classical", "Dynamic EQ", "Pro-Q 4 Vocal Strip",
            "HPF rumble removal, dynamic 260 Hz proximity tamer, 3.2 kHz presence lift, and silky 12 kHz air.",
            [6],
            {
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 85, 0.0, 0.71, 0.0, 0.50, 0.0),
                    (1, 1, 0.0, 260, -1.8, 1.4, -3.2, 0.48, 0.0),
                    (2, 1, 0.0, 3200, 2.6, 1.1, 0.0, 0.50, 0.0),
                    (3, 1, 0.0, 6800, -0.8, 2.6, -4.5, 0.44, 0.0),
                    (4, 1, 0.4, 12500, 3.2, 0.70, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 Clean", cab_label="Vocal Strip", wear=0.0, master=0.52,
        ),
        make_preset(
            "Pro-Q Dynamic Mud Cleanup",
            "Mastering", "Dynamic EQ", "Pro-Q 4 Dynamic De-Mud",
            "Transparent dynamic dips at 180 Hz and 340 Hz that only engage when low-mid buildup swells.",
            [6],
            {
                6: eq_params(0.0, 0.0, 0.50, [
                    (0, 1, 0.6, 32, 0.0, 0.71, 0.0, 0.50, 0.0),
                    (1, 1, 0.0, 180, -0.5, 1.5, -4.0, 0.46, 0.0),
                    (2, 1, 0.0, 340, -0.8, 1.6, -4.5, 0.48, 0.0),
                    (3, 1, 0.0, 620, -0.4, 1.8, -2.5, 0.52, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 Clean", cab_label="Mix Bus", wear=0.0, master=0.52,
        ),
        make_preset(
            "Pro-Q Mid-Side Stereo Width",
            "Mastering", "Dynamic EQ", "Pro-Q 4 M/S Widener",
            "Monos sub bass below 110 Hz on Side while adding 2.8 dB glossy Side air above 4 kHz.",
            [6],
            {
                6: eq_params(0.0, 1.0, 0.50, [
                    (0, 1, 0.6, 110, 0.0, 0.71, 0.0, 0.50, 0.50),
                    (1, 1, 0.2, 70, 1.8, 0.75, 0.0, 0.50, 0.25),
                    (2, 1, 0.0, 320, -1.6, 1.2, 0.0, 0.50, 0.50),
                    (3, 1, 0.4, 4800, 2.8, 0.70, 0.0, 0.50, 0.50),
                ]),
            },
            amp_label="Pro-Q 4 M/S", cab_label="Stereo Bus", wear=0.0, master=0.52,
        ),
        make_preset(
            "Pro-Q Harshness Tamer (3.5kHz)",
            "Classic Rock", "Dynamic EQ", "Pro-Q 4 Dynamic De-Harsh",
            "Targeted dynamic bells at 2.8 kHz, 3.5 kHz, and 5.4 kHz smooth out fizzy guitars and cymbals.",
            [6],
            {
                6: eq_params(0.0, 0.0, 0.50, [
                    (0, 1, 0.0, 2800, -0.6, 2.2, -3.5, 0.46, 0.0),
                    (1, 1, 0.0, 3500, -1.2, 2.4, -5.0, 0.44, 0.0),
                    (2, 1, 0.0, 5400, -0.8, 2.0, -3.5, 0.48, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 Clean", cab_label="Guitar / OH", wear=0.0, master=0.52,
        ),
        make_preset(
            "Pultec Low-End Kick Trick",
            "Club / Techno", "Dynamic EQ", "Pultec EQP-1A Tube",
            "Classic simultaneous 60 Hz low-shelf boost and 160 Hz dip for massive, clean low-end punch.",
            [6],
            {
                6: eq_params(0.5, 0.0, 0.50, [
                    (0, 1, 0.6, 26, 0.0, 0.71, 0.0, 0.50, 0.0),
                    (1, 1, 0.2, 60, 4.8, 0.72, 0.0, 0.50, 0.0),
                    (2, 1, 0.0, 165, -3.4, 1.1, 0.0, 0.50, 0.0),
                    (3, 1, 0.0, 4200, 1.8, 1.0, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pultec Tube", cab_label="Kick / Bass", wear=0.10, master=0.52,
        ),
        make_preset(
            "Pultec Silky 12k Air",
            "Mastering", "Dynamic EQ", "Pultec EQP-1A Air",
            "Tube-warmed 12 kHz broad high-shelf shimmer with gentle 80 Hz weight for effortless polish.",
            [6],
            {
                6: eq_params(0.5, 0.0, 0.50, [
                    (0, 1, 0.2, 80, 1.6, 0.70, 0.0, 0.50, 0.0),
                    (1, 1, 0.4, 12000, 3.8, 0.62, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pultec Tube", cab_label="Master Bus", wear=0.10, master=0.52,
        ),
        make_preset(
            "Iron Inductor Neve Warmth",
            "Classic Rock", "Dynamic EQ", "1073 Iron Inductor EQ",
            "Thick transformer-coupled 110 Hz low shelf, creamy 1.6 kHz mid push, and classic 12 kHz shelf.",
            [6],
            {
                6: eq_params(1.0, 0.0, 0.52, [
                    (0, 1, 0.6, 50, 0.0, 0.71, 0.0, 0.50, 0.0),
                    (1, 1, 0.2, 110, 2.8, 0.75, 0.0, 0.50, 0.0),
                    (2, 1, 0.0, 1600, 2.2, 0.9, 0.0, 0.50, 0.0),
                    (3, 1, 0.4, 12000, 2.4, 0.70, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Iron Inductor", cab_label="Console Strip", wear=0.14, master=0.52,
        ),
        make_preset(
            "Metal Fizz & Sub Tightener",
            "Metal", "Dynamic EQ", "Pro-Q 4 Metal Guitar EQ",
            "HPF at 85 Hz, dynamic palm-mute choke control at 165 Hz, and 9.5 kHz high cut to kill cab fizz.",
            [6],
            {
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 85, 0.0, 0.75, 0.0, 0.50, 0.0),
                    (1, 1, 0.0, 165, -0.6, 1.8, -5.5, 0.42, 0.0),
                    (2, 1, 0.0, 1450, 2.0, 1.0, 0.0, 0.50, 0.0),
                    (3, 1, 0.0, 4100, -2.2, 3.6, -3.0, 0.46, 0.0),
                    (4, 1, 0.8, 9500, 0.0, 0.75, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 Clean", cab_label="Metal Bus", wear=0.0, master=0.52,
        ),
        make_preset(
            "Acoustic Guitar Studio Sheen",
            "Acoustic / Classical", "Dynamic EQ", "Pro-Q 4 Acoustic Strip",
            "Cleans 190 Hz soundhole boom dynamically while highlighting 5 kHz string detail and 12 kHz air.",
            [6],
            {
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 75, 0.0, 0.71, 0.0, 0.50, 0.0),
                    (1, 1, 0.0, 195, -2.0, 1.8, -3.5, 0.48, 0.0),
                    (2, 1, 0.0, 5000, 2.4, 1.1, 0.0, 0.50, 0.0),
                    (3, 1, 0.4, 12000, 3.0, 0.70, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 Clean", cab_label="Acoustic Strip", wear=0.0, master=0.52,
        ),
        make_preset(
            "Bass Sub Anchor & Clarity",
            "Bass", "Dynamic EQ", "Pro-Q 4 Bass Sculpt",
            "Locks 55 Hz sub weight, scoops 240 Hz wooliness, and boosts 900 Hz / 2.2 kHz finger articulation.",
            [6],
            {
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 32, 0.0, 0.71, 0.0, 0.50, 0.0),
                    (1, 1, 0.0, 58, 3.0, 1.1, 0.0, 0.50, 0.0),
                    (2, 1, 0.0, 240, -2.6, 1.4, -2.0, 0.50, 0.0),
                    (3, 1, 0.0, 920, 2.2, 1.2, 0.0, 0.50, 0.0),
                    (4, 1, 0.0, 2200, 2.0, 1.3, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 Clean", cab_label="Bass Strip", wear=0.0, master=0.52,
        ),
        make_preset(
            "Club Kick & Sub Sculpt",
            "Club / Techno", "Dynamic EQ", "Pro-Q 4 Club Low-End",
            "Tight 30 Hz sub-cut, 52 Hz chest thump, 280 Hz boxiness scoop, and crisp 3.8 kHz beater click.",
            [6],
            {
                6: eq_params(0.0, 1.0, 0.52, [
                    (0, 1, 0.6, 30, 0.0, 0.80, 0.0, 0.50, 0.0),
                    (1, 1, 0.6, 120, 0.0, 0.71, 0.0, 0.50, 0.50),
                    (2, 1, 0.0, 54, 3.4, 1.2, 0.0, 0.50, 0.25),
                    (3, 1, 0.0, 280, -3.2, 1.5, 0.0, 0.50, 0.0),
                    (4, 1, 0.0, 3800, 2.4, 1.3, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 M/S", cab_label="Club Bus", wear=0.0, master=0.52,
        ),
        make_preset(
            "Classical Transparent Balance",
            "Acoustic / Classical", "Dynamic EQ", "Pro-Q 4 Mastering Clean",
            "Ultra-gentle broad tilt and subtle room-mode control preserving natural concert-hall timbre.",
            [6],
            {
                6: eq_params(0.0, 0.0, 0.50, [
                    (0, 1, 0.6, 24, 0.0, 0.71, 0.0, 0.50, 0.0),
                    (1, 1, 0.0, 220, -0.8, 1.2, -1.2, 0.56, 0.0),
                    (2, 1, 0.4, 10000, 1.2, 0.65, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Pro-Q 4 Clean", cab_label="Concert Bus", wear=0.0, master=0.52,
        ),
        make_preset(
            "Telephone / Radio Lo-Fi EQ",
            "90s Alternative", "Dynamic EQ", "Bandpass Lo-Fi Radio",
            "Steep 420 Hz HPF + 3.1 kHz LPF with resonant 1.3 kHz nasal peak for vintage AM radio intros.",
            [6, 1],
            {
                1: {0: 0.0, 1: 0.34, 2: 0.48, 3: 0.64, 4: 0.55},
                6: eq_params(1.0, 0.0, 0.56, [
                    (0, 1, 0.6, 420, 0.0, 1.1, 0.0, 0.50, 0.0),
                    (1, 1, 0.0, 1350, 5.5, 1.6, 0.0, 0.50, 0.0),
                    (2, 1, 0.8, 3100, 0.0, 1.1, 0.0, 0.50, 0.0),
                ]),
            },
            amp_label="Iron Radio", cab_label="FX Strip", wear=0.35, master=0.52,
        ),
    ]

    echo_reverbs = [
        make_preset(
            "RE-201 Dub Space Echo",
            "Dub / Reggae", "Echo & Reverb", "RE-201 Tape Echo + Spring-636",
            "Multi-head dub tape delay with warm tape saturation, flutter, and drippy Spring-636 tank.",
            [9, 10],
            {
                9: {0: 0.83, 1: 0.48, 2: 0.72, 3: 0.52, 4: 0.64, 5: 0.44, 6: 0.85, 7: 0.52},
                10: {0: 0.67, 1: 0.58, 2: 0.12, 3: 0.50, 4: 0.60, 5: 0.18, 6: 0.34},
            },
            amp_label="RE-201 Space", cab_label="Dub Send", wear=0.32, master=0.52,
            preset_id="re-201-dub-space-echo",
        ),
        make_preset(
            "RE-201 Rockabilly Slapback",
            "Blues", "Echo & Reverb", "RE-201 Single-Head Slap",
            "Tight 95 ms single-head Sun Studios tape slapback with gentle magnetic warmth.",
            [9],
            {9: {0: 0.0, 1: 0.16, 2: 0.14, 3: 0.24, 4: 0.46, 5: 0.62, 6: 0.0, 7: 0.36}},
            amp_label="RE-201 Slap", cab_label="Guitar Send", wear=0.22, master=0.52,
        ),
        make_preset(
            "RE-201 Pink Floyd Dotted-8th",
            "Classic Rock", "Echo & Reverb", "RE-201 Multi-Head + Hall",
            "Atmospheric dotted-8th stereo ping-pong tape repeats melting into a spacious Concert Hall.",
            [9, 10],
            {
                9: {0: 0.67, 1: 0.44, 2: 0.56, 3: 0.34, 4: 0.48, 5: 0.58, 6: 1.0, 7: 0.42},
                10: {0: 0.0, 1: 0.66, 2: 0.24, 3: 0.44, 4: 0.76, 5: 0.32, 6: 0.32},
            },
            amp_label="RE-201 Echo", cab_label="Stereo Send", wear=0.18, master=0.52,
        ),
        make_preset(
            "RE-201 Dub Techno Chords",
            "Club / Techno", "Echo & Reverb", "RE-201 Ping-Pong + Hall",
            "Hypnotic Basic Channel-style filtered stereo tape echo for dub techno stabs and chords.",
            [9, 10],
            {
                9: {0: 0.50, 1: 0.38, 2: 0.74, 3: 0.38, 4: 0.58, 5: 0.38, 6: 1.0, 7: 0.54},
                10: {0: 0.0, 1: 0.72, 2: 0.20, 3: 0.56, 4: 0.80, 5: 0.34, 6: 0.36},
            },
            amp_label="RE-201 Dub", cab_label="Club Send", wear=0.20, master=0.52,
        ),
        make_preset(
            "RE-201 Ambient Self-Osc",
            "Dub / Reggae", "Echo & Reverb", "RE-201 High-Feedback Wash",
            "Edge-of-oscillation magnetic tape feedback blooming into psychedelic dub clouds.",
            [9, 10],
            {
                9: {0: 1.0, 1: 0.56, 2: 0.88, 3: 0.62, 4: 0.76, 5: 0.40, 6: 0.90, 7: 0.58},
                10: {0: 0.0, 1: 0.78, 2: 0.28, 3: 0.52, 4: 0.84, 5: 0.42, 6: 0.42},
            },
            amp_label="RE-201 Osc", cab_label="Ambient Send", wear=0.38, master=0.50,
        ),
        make_preset(
            "Plate-140 Classic Vocal",
            "Classic Rock", "Echo & Reverb", "EMT Plate-140 Studio",
            "Dense, bright mechanical steel plate tail with 35 ms pre-delay so vocals stay clear and upfront.",
            [10],
            {10: {0: 0.33, 1: 0.54, 2: 0.24, 3: 0.38, 4: 0.66, 5: 0.22, 6: 0.32}},
            amp_label="Plate-140", cab_label="Vocal Send", wear=0.08, master=0.52,
        ),
        make_preset(
            "Plate-140 Lush Synth",
            "New Wave", "Echo & Reverb", "EMT Plate-140 Modulated",
            "Long, glossy modulated steel plate reverb crafted for 80s poly-synths and arpeggios.",
            [10],
            {10: {0: 0.33, 1: 0.74, 2: 0.20, 3: 0.34, 4: 0.78, 5: 0.44, 6: 0.44}},
            amp_label="Plate-140", cab_label="Synth Send", wear=0.08, master=0.52,
        ),
        make_preset(
            "Plate-140 Shoegaze Wall",
            "90s Alternative", "Echo & Reverb", "EMT Plate-140 Infinite",
            "Enormous swirling plate wash that turns single guitar chords into dense orchestral haze.",
            [10],
            {10: {0: 0.33, 1: 0.88, 2: 0.16, 3: 0.42, 4: 0.88, 5: 0.54, 6: 0.58}},
            amp_label="Plate-140", cab_label="Guitar Send", wear=0.12, master=0.50,
        ),
        make_preset(
            "Spring-636 Surf Drip",
            "Classic Rock", "Echo & Reverb", "Spring-636 Vintage Tank",
            "Splashy, dispersive 1963 outboard spring tank with authentic metallic chirp and surf drip.",
            [10],
            {10: {0: 0.67, 1: 0.64, 2: 0.10, 3: 0.34, 4: 0.62, 5: 0.18, 6: 0.48}},
            amp_label="Spring-636", cab_label="Surf Tank", wear=0.20, master=0.52,
        ),
        make_preset(
            "Spring-636 Dub Tank",
            "Dub / Reggae", "Echo & Reverb", "Spring-636 King Tubby Tank",
            "Dark, resonant Kingston-style spring tank built for rimshot splashes and off-beat skanks.",
            [10],
            {10: {0: 0.67, 1: 0.70, 2: 0.14, 3: 0.58, 4: 0.68, 5: 0.24, 6: 0.50}},
            amp_label="Spring-636", cab_label="Dub Tank", wear=0.28, master=0.52,
        ),
        make_preset(
            "Spring-636 Blues Combo",
            "Blues", "Echo & Reverb", "Spring-636 Combo Tank",
            "Warm, understated combo-amp spring reverb that adds natural room depth without washing out notes.",
            [10],
            {10: {0: 0.67, 1: 0.42, 2: 0.08, 3: 0.48, 4: 0.48, 5: 0.12, 6: 0.26}},
            amp_label="Spring-636", cab_label="Combo Tank", wear=0.14, master=0.52,
        ),
        make_preset(
            "80s Gated Snare Phil Verb",
            "New Wave", "Echo & Reverb", "Non-Linear Gated Reverb",
            "Massive 1982 stone-room snare explosion cut abruptly by a tight non-linear gate.",
            [10],
            {10: {0: 1.0, 1: 0.46, 2: 0.12, 3: 0.32, 4: 0.76, 5: 0.14, 6: 0.52}},
            amp_label="Gated 80s", cab_label="Drum Send", wear=0.10, master=0.52,
        ),
        make_preset(
            "Concert Hall Classical",
            "Acoustic / Classical", "Echo & Reverb", "FDN Concert Hall",
            "Rich, natural Viennese-style concert hall acoustic with smooth early reflections and warm air decay.",
            [10],
            {10: {0: 0.0, 1: 0.68, 2: 0.28, 3: 0.46, 4: 0.84, 5: 0.20, 6: 0.36}},
            amp_label="Concert Hall", cab_label="Acoustic Send", wear=0.04, master=0.52,
        ),
        make_preset(
            "Dark Ambient Cathedral",
            "Club / Techno", "Echo & Reverb", "FDN Dark Cathedral",
            "Cavernous, heavily damped cathedral reverb with deep lush modulation for cinematic drones.",
            [10],
            {10: {0: 0.0, 1: 0.92, 2: 0.34, 3: 0.68, 4: 0.96, 5: 0.46, 6: 0.56}},
            amp_label="Concert Hall", cab_label="Ambient Send", wear=0.10, master=0.50,
        ),
        make_preset(
            "Small Studio Room",
            "Jazz", "Echo & Reverb", "Tight Wood Studio Room",
            "Intimate live-room ambience that glues dry DI guitars and drums into a real physical space.",
            [10],
            {10: {0: 0.0, 1: 0.26, 2: 0.08, 3: 0.52, 4: 0.34, 5: 0.10, 6: 0.22}},
            amp_label="Studio Room", cab_label="Room Send", wear=0.06, master=0.52,
        ),
    ]

    # 46 Full Guitarist & Producer Multi-Block Combo Rigs across all 12 genres!
    combo_rigs = [
        # --- METAL (5) ---
        make_preset(
            "Modern Metal NAM Rig",
            "Metal", "Combo Rigs", "Gate -> TS808 -> Neural Hi-Gain -> 4x12 V30",
            "Flagship djent & modern metal rig: tight gate, TS808 mid-push, Neural High-Gain, V30 cab, and surgical EQ.",
            [0, 1, 3, 4, 6, 10],
            {
                0: {0: 0.42, 1: 0.08, 2: 0.26, 3: 0.95},
                1: {0: 0.33, 1: 0.24, 2: 0.68, 3: 0.80, 4: 1.0},
                3: {0: 0.75, 1: 0.64, 2: 0.64, 3: 0.54, 4: 0.48, 5: 0.64},
                4: {0: 0.50, 1: 0.28, 2: 0.18, 3: 0.72, 4: 0.12},
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 85, 0.0, 0.75, 0.0, 0.5, 0.0),
                    (1, 1, 0.0, 165, -0.8, 1.8, -4.5, 0.44, 0.0),
                    (4, 1, 0.8, 9800, 0.0, 0.75, 0.0, 0.5, 0.0),
                ]),
                10: {0: 0.0, 1: 0.28, 2: 0.12, 3: 0.50, 4: 0.42, 5: 0.12, 6: 0.14},
            },
            amp_label="Neural Hi-Gain", cab_label="4x12 V30 Modern", wear=0.04, master=0.52,
            preset_id="modern-metal-nam-rig",
        ),
        make_preset(
            "80s Thrash Bay Area Crunch",
            "Metal", "Combo Rigs", "Gate -> Tube Hi-Gain -> 4x12 V30",
            "Razor-sharp scooped-mid 1986 thrash rhythm machine with tight palm-mute attack.",
            [0, 1, 2, 4, 6],
            {
                0: {0: 0.40, 1: 0.08, 2: 0.24, 3: 0.92},
                1: {0: 0.33, 1: 0.30, 2: 0.70, 3: 0.78, 4: 1.0},
                2: {0: 1.0, 1: 0.76, 2: 0.64, 3: 0.34, 4: 0.76, 5: 0.72, 6: 0.22, 7: 0.72},
                4: {0: 0.50, 1: 0.26, 2: 0.18, 3: 0.74, 4: 0.10},
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 80, 0.0, 0.75, 0.0, 0.5, 0.0),
                    (2, 1, 0.0, 750, -3.5, 1.3, 0.0, 0.5, 0.0),
                    (4, 1, 0.0, 2600, 2.2, 1.1, 0.0, 0.5, 0.0),
                ]),
            },
            amp_label="Modern Hi-Gain", cab_label="4x12 V30 Modern", wear=0.08, master=0.50,
        ),
        make_preset(
            "Prog Metal Liquid Lead",
            "Metal", "Combo Rigs", "TS808 -> Neural Hi-Gain -> Stereo Echo + Plate",
            "Smooth, vocal high-gain shred lead with singing sustain, stereo tape echo, and studio plate.",
            [0, 1, 3, 4, 9, 10],
            {
                0: {0: 0.36, 1: 0.10, 2: 0.30, 3: 0.88},
                1: {0: 0.33, 1: 0.36, 2: 0.62, 3: 0.76, 4: 1.0},
                3: {0: 0.75, 1: 0.72, 2: 0.66, 3: 0.52, 4: 0.64, 5: 0.60},
                4: {0: 0.50, 1: 0.36, 2: 0.16, 3: 0.70, 4: 0.16},
                9: {0: 0.50, 1: 0.44, 2: 0.42, 3: 0.20, 4: 0.34, 5: 0.54, 6: 0.90, 7: 0.30},
                10: {0: 0.33, 1: 0.54, 2: 0.20, 3: 0.44, 4: 0.68, 5: 0.22, 6: 0.26},
            },
            amp_label="Neural Hi-Gain", cab_label="4x12 V30 Modern", wear=0.06, master=0.50,
        ),
        make_preset(
            "Djent 8-String Precision",
            "Metal", "Combo Rigs", "Gate -> TS808 -> Hi-Gain -> Dynamic EQ",
            "Ultra-articulate extended-range rhythm tone with aggressive low-mid gating and pick-attack sparkle.",
            [0, 1, 3, 4, 5, 6],
            {
                0: {0: 0.52, 1: 0.05, 2: 0.18, 3: 0.98},
                1: {0: 0.33, 1: 0.16, 2: 0.78, 3: 0.88, 4: 1.0},
                3: {0: 0.75, 1: 0.60, 2: 0.66, 3: 0.44, 4: 0.62, 5: 0.70},
                4: {0: 0.50, 1: 0.24, 2: 0.22, 3: 0.76, 4: 0.08},
                5: {0: 0.75, 1: 0.52, 2: 0.38, 3: 0.30, 4: 0.28, 6: 0.54, 7: 0.82},
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 100, 0.0, 0.80, 0.0, 0.5, 0.0),
                    (1, 1, 0.0, 220, -2.0, 1.6, -4.0, 0.44, 0.0),
                    (3, 1, 0.0, 1800, 2.8, 1.1, 0.0, 0.5, 0.0),
                ]),
            },
            amp_label="Neural Hi-Gain", cab_label="4x12 V30 Modern", wear=0.02, master=0.50,
        ),
        make_preset(
            "Stoner Sludge Orange Wall",
            "Metal", "Combo Rigs", "Germanium Fuzz -> Plexi Sag -> 4x12",
            "Massive fuzzed-out down-tuned riff wall with spongy power-tube sag and dark room ambience.",
            [1, 2, 4, 10],
            {
                1: {0: 1.0, 1: 0.84, 2: 0.44, 3: 0.74, 4: 1.0},
                2: {0: 0.75, 1: 0.72, 2: 0.72, 3: 0.62, 4: 0.52, 5: 0.46, 6: 0.76, 7: 0.74},
                4: {0: 0.50, 1: 0.46, 2: 0.10, 3: 0.66, 4: 0.24},
                10: {0: 0.0, 1: 0.44, 2: 0.14, 3: 0.56, 4: 0.58, 5: 0.14, 6: 0.20},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.22, master=0.50,
        ),

        # --- BLUES (4) ---
        make_preset(
            "Vintage Tweed Blues",
            "Blues", "Combo Rigs", "Silicon OD -> Tweed Deluxe -> 1x12 -> Spring",
            "Warm, woody 1957 Tweed Deluxe breakup with spongy tube sag, silicon push, and spring drip.",
            [1, 2, 4, 5, 9, 10],
            {
                1: {0: 0.0, 1: 0.42, 2: 0.52, 3: 0.72, 4: 0.90},
                2: {0: 0.25, 1: 0.56, 2: 0.58, 3: 0.62, 4: 0.54, 5: 0.52, 6: 0.62, 7: 0.68},
                4: {0: 0.0, 1: 0.42, 2: 0.12, 3: 0.68, 4: 0.28},
                5: {0: 0.50, 1: 0.48, 2: 0.30, 5: 0.54, 6: 0.54, 7: 0.82},
                9: {0: 0.0, 1: 0.28, 2: 0.24, 3: 0.26, 4: 0.42, 5: 0.56, 6: 0.0, 7: 0.20},
                10: {0: 0.67, 1: 0.46, 2: 0.10, 3: 0.46, 4: 0.54, 5: 0.14, 6: 0.26},
            },
            amp_label="Tweed Deluxe", cab_label="1x12 Tweed", wear=0.22, master=0.52,
            preset_id="vintage-tweed-blues",
        ),
        make_preset(
            "Texas Flood SRV Strat",
            "Blues", "Combo Rigs", "TS808 -> Clean Twin -> 2x12 -> Spring",
            "Thick, glassy Texas blues lead tone with cranked Clean Twin headroom pushed by a TS808.",
            [1, 2, 4, 10],
            {
                1: {0: 0.33, 1: 0.46, 2: 0.58, 3: 0.82, 4: 1.0},
                2: {0: 0.0, 1: 0.52, 2: 0.62, 3: 0.64, 4: 0.66, 5: 0.58, 6: 0.46, 7: 0.74},
                4: {0: 0.25, 1: 0.38, 2: 0.12, 3: 0.74, 4: 0.22},
                10: {0: 0.67, 1: 0.50, 2: 0.10, 3: 0.44, 4: 0.56, 5: 0.14, 6: 0.28},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.18, master=0.52,
        ),
        make_preset(
            "Chicago Electric Blues",
            "Blues", "Combo Rigs", "Tweed Crunch -> Slapback -> Spring",
            "Raw Chess Records Chicago blues combo bark with subtle tape slapback and warm cabinet sag.",
            [2, 4, 9, 10],
            {
                2: {0: 0.25, 1: 0.64, 2: 0.54, 3: 0.66, 4: 0.58, 5: 0.54, 6: 0.66, 7: 0.72},
                4: {0: 0.0, 1: 0.46, 2: 0.14, 3: 0.68, 4: 0.26},
                9: {0: 0.0, 1: 0.18, 2: 0.16, 3: 0.32, 4: 0.50, 5: 0.48, 6: 0.0, 7: 0.24},
                10: {0: 0.67, 1: 0.42, 2: 0.10, 3: 0.50, 4: 0.50, 5: 0.12, 6: 0.24},
            },
            amp_label="Tweed Deluxe", cab_label="1x12 Tweed", wear=0.26, master=0.52,
        ),
        make_preset(
            "British Bluesbreaker Beano",
            "Blues", "Combo Rigs", "British Crunch -> 2x12 -> Room",
            "Creamy 1966 Clapton-style British combo overdrive with singing sustain and woody midrange.",
            [1, 2, 4, 10],
            {
                1: {0: 0.0, 1: 0.30, 2: 0.56, 3: 0.72, 4: 0.85},
                2: {0: 0.50, 1: 0.62, 2: 0.58, 3: 0.68, 4: 0.60, 5: 0.56, 6: 0.54, 7: 0.72},
                4: {0: 0.25, 1: 0.42, 2: 0.14, 3: 0.72, 4: 0.26},
                10: {0: 0.0, 1: 0.34, 2: 0.10, 3: 0.50, 4: 0.44, 5: 0.12, 6: 0.22},
            },
            amp_label="British Crunch", cab_label="2x12 British Blue", wear=0.20, master=0.52,
        ),

        # --- 90s ALTERNATIVE (4) ---
        make_preset(
            "90s Grunge Fuzz & Chorus",
            "90s Alternative", "Combo Rigs", "Hard-Clip / Fuzz -> Clean Twin -> JUN-6 Chorus",
            "Signature Seattle quiet-verse/loud-chorus rig pairing snarling grunge drive with swirly analog chorus.",
            [1, 2, 4, 8, 10],
            {
                1: {0: 0.67, 1: 0.74, 2: 0.56, 3: 0.72, 4: 1.0},
                2: {0: 0.0, 1: 0.44, 2: 0.58, 3: 0.54, 4: 0.62, 5: 0.58, 6: 0.36, 7: 0.68},
                4: {0: 0.50, 1: 0.36, 2: 0.16, 3: 0.74, 4: 0.20},
                8: {0: 0.0, 1: 0.30, 2: 0.64, 3: 0.22, 4: 0.64, 5: 0.88, 6: 0.46},
                10: {0: 0.33, 1: 0.46, 2: 0.14, 3: 0.46, 4: 0.58, 5: 0.22, 6: 0.24},
            },
            amp_label="Clean Twin", cab_label="4x12 V30 Modern", wear=0.16, master=0.50,
            preset_id="90s-grunge-fuzz-chorus",
        ),
        make_preset(
            "Smashing Pumpkins Muff Stack",
            "90s Alternative", "Combo Rigs", "Big Muff Fuzz -> Plexi -> 4x12 V30",
            "Colossal Siamese-Dream-inspired op-amp fuzz wall roaring through a cranked 4x12 stack.",
            [1, 2, 4, 6, 10],
            {
                1: {0: 1.0, 1: 0.88, 2: 0.60, 3: 0.74, 4: 1.0},
                2: {0: 0.75, 1: 0.58, 2: 0.64, 3: 0.52, 4: 0.64, 5: 0.60, 6: 0.44, 7: 0.72},
                4: {0: 0.50, 1: 0.34, 2: 0.16, 3: 0.74, 4: 0.20},
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 80, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (2, 1, 0.0, 1100, 2.4, 1.0, 0.0, 0.5, 0.0),
                ]),
                10: {0: 0.33, 1: 0.52, 2: 0.16, 3: 0.44, 4: 0.64, 5: 0.20, 6: 0.24},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.18, master=0.50,
        ),
        make_preset(
            "Britpop AC30 Chime",
            "90s Alternative", "Combo Rigs", "British Crunch -> 2x12 Blue -> Tape Echo",
            "Jangly, swaggering Manchester Britpop crunch with shimmering 2x12 British Blue chime.",
            [1, 2, 4, 9, 10],
            {
                1: {0: 0.0, 1: 0.34, 2: 0.64, 3: 0.70, 4: 0.80},
                2: {0: 0.50, 1: 0.56, 2: 0.50, 3: 0.62, 4: 0.70, 5: 0.66, 6: 0.38, 7: 0.70},
                4: {0: 0.25, 1: 0.36, 2: 0.16, 3: 0.80, 4: 0.22},
                9: {0: 0.33, 1: 0.36, 2: 0.34, 3: 0.28, 4: 0.42, 5: 0.60, 6: 0.70, 7: 0.26},
                10: {0: 0.33, 1: 0.48, 2: 0.16, 3: 0.44, 4: 0.60, 5: 0.20, 6: 0.26},
            },
            amp_label="British Crunch", cab_label="2x12 British Blue", wear=0.14, master=0.52,
        ),
        make_preset(
            "Radiohead Art-Rock Delay",
            "90s Alternative", "Combo Rigs", "Edge of Breakup -> Phaser -> Tape Echo -> Hall",
            "Textural Oxford art-rock clean-crunch layered with slow phaser, stereo tape repeats, and hall tail.",
            [3, 4, 8, 9, 10],
            {
                3: {0: 0.25, 1: 0.52, 2: 0.60, 3: 0.52, 4: 0.58, 5: 0.62},
                4: {0: 0.25, 1: 0.38, 2: 0.16, 3: 0.80, 4: 0.24},
                8: {0: 0.33, 1: 0.18, 2: 0.58, 3: 0.52, 4: 0.60, 5: 0.84, 6: 0.36},
                9: {0: 0.67, 1: 0.46, 2: 0.54, 3: 0.38, 4: 0.48, 5: 0.54, 6: 0.90, 7: 0.38},
                10: {0: 0.0, 1: 0.70, 2: 0.24, 3: 0.46, 4: 0.78, 5: 0.34, 6: 0.36},
            },
            amp_label="Edge of Breakup", cab_label="2x12 British Blue", wear=0.16, master=0.52,
        ),

        # --- CLASSIC ROCK (4) ---
        make_preset(
            "1969 Plexi Arena Stack",
            "Classic Rock", "Combo Rigs", "Plexi Lead -> 4x12 V30 -> Plate-140",
            "Roaring cranked British 100W Plexi stack with natural power-tube bloom and arena plate tail.",
            [2, 4, 10],
            {
                2: {0: 0.75, 1: 0.70, 2: 0.58, 3: 0.66, 4: 0.68, 5: 0.64, 6: 0.52, 7: 0.76},
                4: {0: 0.50, 1: 0.38, 2: 0.14, 3: 0.74, 4: 0.22},
                10: {0: 0.33, 1: 0.48, 2: 0.16, 3: 0.44, 4: 0.62, 5: 0.16, 6: 0.24},
            },
            amp_label="Plexi Lead", cab_label="4x12 V30 Modern", wear=0.18, master=0.50,
        ),
        make_preset(
            "AC/DC Back in Black Crunch",
            "Classic Rock", "Combo Rigs", "British Crunch -> 4x12 -> Tight Room",
            "Punchy, dry, mid-forward rock rhythm crunch with zero fluff—all dynamics and right-hand attack.",
            [0, 2, 4, 5, 10],
            {
                0: {0: 0.30, 1: 0.10, 2: 0.28, 3: 0.85},
                2: {0: 0.50, 1: 0.66, 2: 0.50, 3: 0.70, 4: 0.72, 5: 0.66, 6: 0.36, 7: 0.72},
                4: {0: 0.50, 1: 0.32, 2: 0.16, 3: 0.76, 4: 0.16},
                5: {0: 0.25, 1: 0.52, 2: 0.34, 3: 0.32, 4: 0.30, 6: 0.54, 7: 0.82},
                10: {0: 0.0, 1: 0.26, 2: 0.08, 3: 0.52, 4: 0.36, 5: 0.10, 6: 0.14},
            },
            amp_label="British Crunch", cab_label="4x12 V30 Modern", wear=0.12, master=0.52,
        ),
        make_preset(
            "Gilmour Comfortably Numb Lead",
            "Classic Rock", "Combo Rigs", "Fuzz -> Clean Twin -> BBD Flange -> Tape Echo -> Hall",
            "Soaring violin-sustain lead tone bathed in subtle Electric Mistress shimmer and lush stereo echo.",
            [1, 2, 4, 7, 9, 10],
            {
                1: {0: 1.0, 1: 0.74, 2: 0.58, 3: 0.72, 4: 1.0},
                2: {0: 0.0, 1: 0.44, 2: 0.58, 3: 0.56, 4: 0.62, 5: 0.58, 6: 0.34, 7: 0.70},
                4: {0: 0.50, 1: 0.40, 2: 0.14, 3: 0.74, 4: 0.22},
                7: {0: 0.18, 1: 0.46, 2: 0.36, 3: 0.72, 4: 0.0, 5: 0.82, 6: 0.06, 7: 0.30, 8: 0.55},
                9: {0: 0.67, 1: 0.48, 2: 0.52, 3: 0.30, 4: 0.44, 5: 0.58, 6: 0.90, 7: 0.38},
                10: {0: 0.0, 1: 0.66, 2: 0.24, 3: 0.44, 4: 0.76, 5: 0.28, 6: 0.32},
            },
            amp_label="Clean Twin", cab_label="4x12 V30 Modern", wear=0.16, master=0.50,
        ),
        make_preset(
            "Led Zep Jimmy Page Studio",
            "Classic Rock", "Combo Rigs", "Tweed Cranked -> 1x12 -> Slapback -> Plate",
            "Small cranked vintage studio combo roaring into a room mic with tape slap and classic plate.",
            [2, 4, 9, 10],
            {
                2: {0: 0.25, 1: 0.72, 2: 0.54, 3: 0.66, 4: 0.64, 5: 0.60, 6: 0.68, 7: 0.74},
                4: {0: 0.0, 1: 0.46, 2: 0.14, 3: 0.70, 4: 0.30},
                9: {0: 0.0, 1: 0.20, 2: 0.22, 3: 0.34, 4: 0.52, 5: 0.52, 6: 0.0, 7: 0.26},
                10: {0: 0.33, 1: 0.46, 2: 0.14, 3: 0.46, 4: 0.56, 5: 0.14, 6: 0.26},
            },
            amp_label="Tweed Deluxe", cab_label="1x12 Tweed", wear=0.26, master=0.52,
        ),

        # --- NEW WAVE (4) ---
        make_preset(
            "The Police Synchronicity Clean",
            "New Wave", "Combo Rigs", "Clean Twin -> Opto Comp -> BBD Flange -> Tape Echo",
            "Sparkling Andy Summers compressed clean arpeggios with glassy flanger and stereo tape echo.",
            [2, 4, 5, 7, 9, 10],
            {
                2: {0: 0.0, 1: 0.28, 2: 0.46, 3: 0.54, 4: 0.72, 5: 0.66, 6: 0.18, 7: 0.68},
                4: {0: 0.25, 1: 0.34, 2: 0.18, 3: 0.86, 4: 0.18},
                5: {0: 0.50, 1: 0.46, 2: 0.34, 6: 0.56, 7: 0.90},
                7: {0: 0.20, 1: 0.56, 2: 0.34, 3: 0.76, 4: 0.0, 5: 0.88, 6: 0.08, 7: 0.42, 8: 0.45},
                9: {0: 0.50, 1: 0.40, 2: 0.44, 3: 0.24, 4: 0.38, 5: 0.62, 6: 0.95, 7: 0.34},
                10: {0: 0.33, 1: 0.50, 2: 0.18, 3: 0.40, 4: 0.64, 5: 0.26, 6: 0.26},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.10, master=0.52,
        ),
        make_preset(
            "New Order Substance Chorus Rig",
            "New Wave", "Combo Rigs", "British Crunch -> JUN-6 Chorus -> Plate-140",
            "Driving Manchester synth-rock guitar and bass hook tone drenched in lush JUN-6 stereo chorus.",
            [2, 4, 8, 10],
            {
                2: {0: 0.50, 1: 0.38, 2: 0.48, 3: 0.58, 4: 0.70, 5: 0.64, 6: 0.22, 7: 0.68},
                4: {0: 0.25, 1: 0.34, 2: 0.18, 3: 0.84, 4: 0.18},
                8: {0: 0.0, 1: 0.28, 2: 0.74, 3: 0.18, 4: 0.68, 5: 0.96, 6: 0.52},
                10: {0: 0.33, 1: 0.62, 2: 0.20, 3: 0.38, 4: 0.72, 5: 0.34, 6: 0.34},
            },
            amp_label="British Crunch", cab_label="2x12 British Blue", wear=0.10, master=0.52,
        ),
        make_preset(
            "The Smiths Jangle 2x12",
            "New Wave", "Combo Rigs", "Clean Boutique -> Opto Comp -> Tremolo + Chorus",
            "Chiming Johnny Marr Rickenbacker jangle with sparkling compression and subtle stereo chorus.",
            [3, 4, 5, 8, 10],
            {
                3: {0: 0.0, 1: 0.44, 2: 0.60, 3: 0.46, 4: 0.58, 5: 0.74},
                4: {0: 0.25, 1: 0.32, 2: 0.18, 3: 0.86, 4: 0.20},
                5: {0: 0.50, 1: 0.44, 2: 0.36, 6: 0.56, 7: 0.90},
                8: {0: 0.0, 1: 0.24, 2: 0.54, 3: 0.14, 4: 0.74, 5: 0.92, 6: 0.42},
                10: {0: 0.67, 1: 0.44, 2: 0.12, 3: 0.42, 4: 0.54, 5: 0.18, 6: 0.24},
            },
            amp_label="Clean Boutique", cab_label="2x12 British Blue", wear=0.12, master=0.52,
        ),
        make_preset(
            "80s Synthwave Lead Bus",
            "New Wave", "Combo Rigs", "VM-COMP -> BBD Flange -> Ping-Pong -> Plate",
            "Retro neon synthwave bus chain turning any mono synth or guitar into a widescreen 1984 soundtrack.",
            [5, 7, 9, 10],
            {
                5: {0: 0.0, 1: 0.48, 2: 0.32, 3: 0.36, 4: 0.42, 5: 0.56, 6: 0.54, 7: 0.86},
                7: {0: 0.20, 1: 0.60, 2: 0.38, 3: 0.76, 4: 1.0, 5: 0.94, 6: 0.10, 7: 0.40, 8: 0.30},
                9: {0: 0.67, 1: 0.44, 2: 0.46, 3: 0.34, 4: 0.44, 5: 0.60, 6: 1.0, 7: 0.34},
                10: {0: 0.33, 1: 0.70, 2: 0.22, 3: 0.36, 4: 0.78, 5: 0.40, 6: 0.40},
            },
            amp_label="Synthwave Bus", cab_label="Stereo Bus", wear=0.14, master=0.52,
        ),

        # --- FUNK / DISCO (4) ---
        make_preset(
            "Nile Rodgers Chic Clean",
            "Funk / Disco", "Combo Rigs", "Clean Boutique -> VCA Snap -> Pro-Q Sparkle",
            "Ultra-crisp, tight direct-studio funk rhythm tone with snappy VCA compression and 5 kHz gloss.",
            [3, 4, 5, 6],
            {
                3: {0: 0.0, 1: 0.42, 2: 0.60, 3: 0.44, 4: 0.54, 5: 0.72},
                4: {0: 0.25, 1: 0.30, 2: 0.22, 3: 0.88, 4: 0.10},
                5: {0: 0.75, 1: 0.44, 2: 0.44, 3: 0.22, 4: 0.28, 6: 0.56, 7: 0.92},
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 110, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (3, 1, 0.0, 4800, 2.8, 1.0, 0.0, 0.5, 0.0),
                    (5, 1, 0.4, 10000, 2.2, 0.70, 0.0, 0.5, 0.0),
                ]),
            },
            amp_label="Clean Boutique", cab_label="2x12 British Blue", wear=0.04, master=0.52,
        ),
        make_preset(
            "Prince Purple Funk Rig",
            "Funk / Disco", "Combo Rigs", "Clean Twin -> FET 1176 -> BI-TRON Phaser",
            "Minneapolis-sound razor-tight funk rhythm with snappy 1176 bite and liquid analog phaser.",
            [2, 4, 5, 8],
            {
                2: {0: 0.0, 1: 0.34, 2: 0.46, 3: 0.58, 4: 0.70, 5: 0.64, 6: 0.22, 7: 0.68},
                4: {0: 0.25, 1: 0.32, 2: 0.18, 3: 0.84, 4: 0.14},
                5: {0: 0.25, 1: 0.42, 2: 0.46, 3: 0.20, 4: 0.26, 6: 0.56, 7: 0.90},
                8: {0: 0.33, 1: 0.34, 2: 0.70, 3: 0.64, 4: 0.64, 5: 0.86, 6: 0.48},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.08, master=0.52,
        ),
        make_preset(
            "French House Filter Bus",
            "Funk / Disco", "Combo Rigs", "VCA Pump -> BBD Jet -> Pultec Air",
            "Pumping Parisian disco-house master bus with subtle positive BBD sheen and Pultec sparkle.",
            [5, 6, 7],
            {
                5: {0: 0.75, 1: 0.36, 2: 0.56, 3: 0.26, 4: 0.22, 5: 0.56, 6: 0.58, 7: 0.88, 10: 0.22},
                6: eq_params(0.5, 0.0, 0.52, [
                    (1, 1, 0.2, 65, 2.4, 0.72, 0.0, 0.5, 0.0),
                    (5, 1, 0.4, 11000, 2.6, 0.68, 0.0, 0.5, 0.0),
                ]),
                7: {0: 0.24, 1: 0.52, 2: 0.24, 3: 0.84, 4: 0.0, 5: 0.88, 6: 0.16, 7: 0.34, 8: 0.38},
            },
            amp_label="French House", cab_label="Disco Bus", wear=0.08, master=0.52,
        ),
        make_preset(
            "Cory Wong Studio Clean",
            "Funk / Disco", "Combo Rigs", "Clean Boutique -> VCA -> Room",
            "Hyper-compressed modern funk Strat tone with percussive palm-mute pop and studio clarity.",
            [3, 4, 5, 10],
            {
                3: {0: 0.0, 1: 0.40, 2: 0.60, 3: 0.46, 4: 0.58, 5: 0.70},
                4: {0: 0.0, 1: 0.32, 2: 0.20, 3: 0.86, 4: 0.12},
                5: {0: 0.75, 1: 0.38, 2: 0.54, 3: 0.20, 4: 0.26, 6: 0.58, 7: 0.92},
                10: {0: 0.0, 1: 0.24, 2: 0.08, 3: 0.48, 4: 0.34, 5: 0.10, 6: 0.14},
            },
            amp_label="Clean Boutique", cab_label="1x12 Tweed", wear=0.04, master=0.52,
        ),

        # --- JAZZ (4) ---
        make_preset(
            "Boutique Clean Jazz",
            "Jazz", "Combo Rigs", "Clean Twin -> 1x12 -> LA-2A -> Chorus -> Hall",
            "Warm, velvety archtop jazz tone with smooth Opto leveling, subtle chorus, and studio hall.",
            [2, 4, 5, 8, 10],
            {
                2: {0: 0.0, 1: 0.28, 2: 0.62, 3: 0.54, 4: 0.46, 5: 0.44, 6: 0.25, 7: 0.68},
                4: {0: 0.0, 1: 0.52, 2: 0.12, 3: 0.64, 4: 0.30},
                5: {0: 0.50, 1: 0.52, 2: 0.26, 6: 0.54, 7: 0.78},
                8: {0: 0.0, 1: 0.22, 2: 0.32, 3: 0.12, 4: 0.54, 5: 0.74, 6: 0.24},
                10: {0: 0.0, 1: 0.52, 2: 0.16, 3: 0.50, 4: 0.62, 5: 0.16, 6: 0.28},
            },
            amp_label="Clean Twin", cab_label="1x12 Tweed", wear=0.12, master=0.52,
            preset_id="boutique-clean-jazz",
        ),
        make_preset(
            "Wes Montgomery Warm Archtop",
            "Jazz", "Combo Rigs", "Clean Twin -> 1x12 -> Iron EQ -> Room",
            "Dark, buttery thumb-picked hollowbody tone with rolled-off highs and intimate wood-room depth.",
            [2, 4, 6, 10],
            {
                2: {0: 0.0, 1: 0.24, 2: 0.66, 3: 0.58, 4: 0.36, 5: 0.34, 6: 0.28, 7: 0.68},
                4: {0: 0.0, 1: 0.58, 2: 0.10, 3: 0.56, 4: 0.28},
                6: eq_params(1.0, 0.0, 0.52, [
                    (1, 1, 0.2, 160, 2.0, 0.75, 0.0, 0.5, 0.0),
                    (5, 1, 0.4, 5200, -3.2, 0.70, 0.0, 0.5, 0.0),
                ]),
                10: {0: 0.0, 1: 0.34, 2: 0.10, 3: 0.56, 4: 0.46, 5: 0.12, 6: 0.22},
            },
            amp_label="Clean Twin", cab_label="1x12 Tweed", wear=0.18, master=0.52,
        ),
        make_preset(
            "Fusion Smooth Lead (Holdsworth)",
            "Jazz", "Combo Rigs", "Edge of Breakup -> Stereo Chorus -> Tape Echo -> Hall",
            "Liquid legato jazz-fusion lead tone floating in wide stereo chorus and lush modulated hall.",
            [3, 4, 8, 9, 10],
            {
                3: {0: 0.50, 1: 0.64, 2: 0.62, 3: 0.54, 4: 0.64, 5: 0.50},
                4: {0: 0.25, 1: 0.46, 2: 0.14, 3: 0.66, 4: 0.22},
                8: {0: 0.0, 1: 0.26, 2: 0.58, 3: 0.20, 4: 0.56, 5: 0.94, 6: 0.40},
                9: {0: 0.50, 1: 0.42, 2: 0.44, 3: 0.22, 4: 0.36, 5: 0.52, 6: 0.90, 7: 0.32},
                10: {0: 0.0, 1: 0.68, 2: 0.22, 3: 0.48, 4: 0.78, 5: 0.32, 6: 0.34},
            },
            amp_label="British Crunch", cab_label="2x12 British Blue", wear=0.10, master=0.52,
        ),
        make_preset(
            "Neo-Soul Fender Rhodes & Guitar",
            "Jazz", "Combo Rigs", "Clean Boutique -> LA-2A -> Optical Trem -> Tape",
            "Lush modern neo-soul clean rig with velvet optical compression, slow stereo tremolo, and tape glow.",
            [3, 4, 5, 8, 9, 10],
            {
                3: {0: 0.0, 1: 0.42, 2: 0.58, 3: 0.56, 4: 0.54, 5: 0.58},
                4: {0: 0.0, 1: 0.44, 2: 0.14, 3: 0.72, 4: 0.22},
                5: {0: 0.50, 1: 0.46, 2: 0.32, 6: 0.54, 7: 0.86},
                8: {0: 1.0, 1: 0.28, 2: 0.52, 3: 0.14, 4: 0.56, 5: 0.78, 6: 0.58},
                9: {0: 0.33, 1: 0.34, 2: 0.32, 3: 0.38, 4: 0.52, 5: 0.48, 6: 0.75, 7: 0.24},
                10: {0: 0.33, 1: 0.50, 2: 0.16, 3: 0.48, 4: 0.62, 5: 0.24, 6: 0.26},
            },
            amp_label="Clean Boutique", cab_label="1x12 Tweed", wear=0.18, master=0.52,
        ),

        # --- CLUB / TECHNO (4) ---
        make_preset(
            "Berlin Warehouse Techno Bus",
            "Club / Techno", "Combo Rigs", "WDF Grit -> VCA Pump -> Pro-Q Sub Sculpt",
            "Dark, pounding Berghain-style club bus with subtle diode grit, pumping VCA, and mono sub anchor.",
            [1, 5, 6],
            {
                1: {0: 0.0, 1: 0.28, 2: 0.54, 3: 0.64, 4: 0.38},
                5: {0: 0.75, 1: 0.36, 2: 0.60, 3: 0.24, 4: 0.20, 5: 0.60, 6: 0.58, 7: 0.88, 10: 0.16},
                6: eq_params(0.0, 1.0, 0.52, [
                    (0, 1, 0.6, 30, 0.0, 0.80, 0.0, 0.5, 0.0),
                    (1, 1, 0.6, 120, 0.0, 0.71, 0.0, 0.5, 0.50),
                    (2, 1, 0.0, 55, 2.8, 1.1, 0.0, 0.5, 0.25),
                    (4, 1, 0.4, 8500, 1.8, 0.70, 0.0, 0.5, 0.50),
                ]),
            },
            amp_label="Techno Bus", cab_label="Club Master", wear=0.06, master=0.52,
        ),
        make_preset(
            "Dub Techno Chord Machine",
            "Club / Techno", "Combo Rigs", "Tape Echo -> Dark Cathedral -> VCA Glue",
            "Hypnotic Moritz von Oswald-style minor chord wash with ping-pong tape echo and dark hall.",
            [5, 9, 10],
            {
                5: {0: 0.75, 1: 0.48, 2: 0.38, 3: 0.30, 4: 0.28, 6: 0.54, 7: 0.85},
                9: {0: 0.67, 1: 0.42, 2: 0.72, 3: 0.42, 4: 0.60, 5: 0.38, 6: 1.0, 7: 0.54},
                10: {0: 0.0, 1: 0.76, 2: 0.24, 3: 0.60, 4: 0.84, 5: 0.34, 6: 0.42},
            },
            amp_label="Dub Techno", cab_label="Synth Send", wear=0.18, master=0.52,
        ),
        make_preset(
            "Electro Breaks Phaser & Comp",
            "Club / Techno", "Combo Rigs", "FET 1176 -> BI-TRON Phaser -> Tape Slap",
            "Snappy Detroit electro drum/synth break processor with aggressive FET punch and stereo phase sweep.",
            [5, 8, 9],
            {
                5: {0: 0.25, 1: 0.36, 2: 0.58, 3: 0.24, 4: 0.22, 5: 0.64, 6: 0.58, 7: 0.84},
                8: {0: 0.33, 1: 0.38, 2: 0.74, 3: 0.68, 4: 0.66, 5: 0.92, 6: 0.48},
                9: {0: 0.0, 1: 0.22, 2: 0.26, 3: 0.22, 4: 0.44, 5: 0.58, 6: 0.65, 7: 0.24},
            },
            amp_label="Electro Bus", cab_label="Club FX", wear=0.08, master=0.52,
        ),
        make_preset(
            "Deep House Warmth & Air",
            "Club / Techno", "Combo Rigs", "VM-COMP -> Pultec Low-End -> JUN-6 Chorus",
            "Silky Chicago deep house chord & pad processor with tube glue, Pultec warmth, and wide chorus.",
            [5, 6, 8],
            {
                5: {0: 0.0, 1: 0.48, 2: 0.32, 3: 0.40, 4: 0.42, 5: 0.58, 6: 0.54, 7: 0.86, 10: 0.26},
                6: eq_params(0.5, 0.0, 0.52, [
                    (1, 1, 0.2, 62, 2.6, 0.72, 0.0, 0.5, 0.0),
                    (5, 1, 0.4, 11500, 2.2, 0.68, 0.0, 0.5, 0.0),
                ]),
                8: {0: 0.0, 1: 0.22, 2: 0.56, 3: 0.14, 4: 0.64, 5: 0.94, 6: 0.38},
            },
            amp_label="Deep House", cab_label="Stereo Bus", wear=0.12, master=0.52,
        ),

        # --- DUB / REGGAE (3) ---
        make_preset(
            "King Tubby Dub Skank Rig",
            "Dub / Reggae", "Combo Rigs", "Clean Twin -> RE-201 Dub Echo -> Spring-636",
            "Crisp off-beat reggae skank guitar exploding into oscillating RE-201 tape repeats and spring tank.",
            [2, 4, 9, 10],
            {
                2: {0: 0.0, 1: 0.32, 2: 0.44, 3: 0.58, 4: 0.72, 5: 0.64, 6: 0.26, 7: 0.68},
                4: {0: 0.25, 1: 0.34, 2: 0.20, 3: 0.82, 4: 0.18},
                9: {0: 0.83, 1: 0.48, 2: 0.70, 3: 0.50, 4: 0.62, 5: 0.44, 6: 0.85, 7: 0.50},
                10: {0: 0.67, 1: 0.64, 2: 0.12, 3: 0.54, 4: 0.64, 5: 0.20, 6: 0.42},
            },
            amp_label="Clean Twin", cab_label="2x12 British Blue", wear=0.30, master=0.52,
        ),
        make_preset(
            "Lee Perry Black Ark Dub Chain",
            "Dub / Reggae", "Combo Rigs", "Console Grit -> Phaser -> Tape Echo -> Spring",
            "Psychedelic 1977 Black Ark sound-system chain with chewy phaser, saturated tape, and spring splash.",
            [1, 8, 9, 10],
            {
                1: {0: 0.0, 1: 0.36, 2: 0.46, 3: 0.66, 4: 0.70},
                8: {0: 0.33, 1: 0.24, 2: 0.68, 3: 0.66, 4: 0.52, 5: 0.80, 6: 0.44},
                9: {0: 1.0, 1: 0.52, 2: 0.74, 3: 0.58, 4: 0.70, 5: 0.40, 6: 0.80, 7: 0.52},
                10: {0: 0.67, 1: 0.68, 2: 0.14, 3: 0.56, 4: 0.66, 5: 0.22, 6: 0.44},
            },
            amp_label="Black Ark", cab_label="Dub Send", wear=0.38, master=0.50,
        ),
        make_preset(
            "Roots Reggae Sub Bass Rig",
            "Dub / Reggae", "Combo Rigs", "Bass SVT -> 8x10 -> Opto LA-2A -> Pultec Sub",
            "Earth-shaking Kingston roots bass with pillowy optical sustain and deep 60 Hz Pultec weight.",
            [3, 4, 5, 6],
            {
                3: {0: 1.0, 1: 0.48, 2: 0.62, 3: 0.74, 4: 0.46, 5: 0.38},
                4: {0: 1.0, 1: 0.52, 2: 0.06, 3: 0.54, 4: 0.14},
                5: {0: 0.50, 1: 0.42, 2: 0.38, 6: 0.56, 7: 0.92},
                6: eq_params(0.5, 0.0, 0.52, [
                    (1, 1, 0.2, 62, 3.8, 0.72, 0.0, 0.5, 0.0),
                    (4, 1, 0.8, 3200, 0.0, 0.71, 0.0, 0.5, 0.0),
                ]),
            },
            amp_label="Bass SVT", cab_label="8x10 Classic Bass", wear=0.16, master=0.52,
        ),

        # --- ACOUSTIC / CLASSICAL (3) ---
        make_preset(
            "Acoustic Fingerpicking Concert",
            "Acoustic / Classical", "Combo Rigs", "Clean Pre -> Opto LA-2A -> Pro-Q Sheen -> Hall",
            "Pristine studio acoustic guitar rig with natural optical sustain, de-boomed lows, and concert hall.",
            [5, 6, 10],
            {
                5: {0: 0.50, 1: 0.52, 2: 0.26, 6: 0.54, 7: 0.82},
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 75, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (1, 1, 0.0, 190, -2.0, 1.8, -3.0, 0.50, 0.0),
                    (4, 1, 0.4, 11500, 2.8, 0.70, 0.0, 0.5, 0.0),
                ]),
                10: {0: 0.0, 1: 0.58, 2: 0.22, 3: 0.46, 4: 0.74, 5: 0.18, 6: 0.30},
            },
            amp_label="Acoustic Pre", cab_label="Direct / Mic", wear=0.04, master=0.52,
        ),
        make_preset(
            "Nylon Classical Hall Rig",
            "Acoustic / Classical", "Combo Rigs", "VM-COMP Gentle -> Pro-Q -> Viennese Hall",
            "Warm, expressive nylon-string and chamber instrument chain with natural Concert Hall bloom.",
            [5, 6, 10],
            {
                5: {0: 0.0, 1: 0.60, 2: 0.20, 3: 0.48, 4: 0.56, 5: 0.46, 6: 0.52, 7: 0.76},
                6: eq_params(0.0, 0.0, 0.50, [
                    (0, 1, 0.6, 65, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (1, 1, 0.0, 240, -1.4, 1.4, -2.0, 0.52, 0.0),
                    (4, 1, 0.4, 9500, 1.6, 0.68, 0.0, 0.5, 0.0),
                ]),
                10: {0: 0.0, 1: 0.68, 2: 0.26, 3: 0.48, 4: 0.84, 5: 0.18, 6: 0.36},
            },
            amp_label="Classical Pre", cab_label="Concert Hall", wear=0.04, master=0.52,
        ),
        make_preset(
            "Folk Strummer Studio Strip",
            "Acoustic / Classical", "Combo Rigs", "FET 1176 Light -> Iron EQ -> Studio Room",
            "Punchy, sitting-in-the-mix strummed acoustic guitar strip with Neve warmth and tight studio room.",
            [5, 6, 10],
            {
                5: {0: 0.25, 1: 0.52, 2: 0.30, 3: 0.36, 4: 0.34, 5: 0.52, 6: 0.54, 7: 0.80},
                6: eq_params(1.0, 0.0, 0.52, [
                    (0, 1, 0.6, 95, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (2, 1, 0.0, 4800, 2.2, 1.0, 0.0, 0.5, 0.0),
                    (4, 1, 0.4, 12000, 2.4, 0.70, 0.0, 0.5, 0.0),
                ]),
                10: {0: 0.0, 1: 0.32, 2: 0.10, 3: 0.48, 4: 0.44, 5: 0.12, 6: 0.20},
            },
            amp_label="Iron Strip", cab_label="Studio Room", wear=0.08, master=0.52,
        ),

        # --- BASS (4) ---
        make_preset(
            "Bass SVT Funk Slap Rig",
            "Bass", "Combo Rigs", "Bass SVT -> 4x10 Bass -> VCA -> Pro-Q",
            "Snappy, hi-fi slap & pop bass rig with deep 55 Hz anchor, tight 4x10 punch, and glassy pop highs.",
            [3, 4, 5, 6],
            {
                3: {0: 1.0, 1: 0.54, 2: 0.62, 3: 0.64, 4: 0.44, 5: 0.68},
                4: {0: 0.75, 1: 0.30, 2: 0.08, 3: 0.78, 4: 0.10},
                5: {0: 0.75, 1: 0.42, 2: 0.48, 3: 0.22, 4: 0.28, 6: 0.56, 7: 0.90},
                6: eq_params(0.0, 0.0, 0.52, [
                    (0, 1, 0.6, 32, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (1, 1, 0.0, 58, 2.8, 1.1, 0.0, 0.5, 0.0),
                    (2, 1, 0.0, 340, -2.8, 1.3, 0.0, 0.5, 0.0),
                    (4, 1, 0.0, 3200, 3.0, 1.1, 0.0, 0.5, 0.0),
                ]),
            },
            amp_label="Bass SVT", cab_label="4x10 Bass", wear=0.06, master=0.52,
            preset_id="bass-svt-funk-slap-rig",
        ),
        make_preset(
            "Rock SVT 8x10 Fridge Growl",
            "Bass", "Combo Rigs", "WDF Blend OD -> Bass SVT -> 8x10 -> FET 1176",
            "Classic arena rock Ampeg fridge growl with parallel grit and chest-thumping 8x10 authority.",
            [1, 3, 4, 5],
            {
                1: {0: 0.0, 1: 0.48, 2: 0.60, 3: 0.68, 4: 0.48},
                3: {0: 1.0, 1: 0.62, 2: 0.64, 3: 0.66, 4: 0.56, 5: 0.62},
                4: {0: 1.0, 1: 0.36, 2: 0.08, 3: 0.70, 4: 0.12},
                5: {0: 0.25, 1: 0.40, 2: 0.50, 3: 0.26, 4: 0.30, 5: 0.64, 6: 0.56, 7: 0.88},
            },
            amp_label="Bass SVT", cab_label="8x10 Classic Bass", wear=0.14, master=0.52,
        ),
        make_preset(
            "Motown Jamerson P-Bass",
            "Bass", "Combo Rigs", "Bass SVT Warm -> Opto LA-2A -> Pultec",
            "Thick, woody 1966 Detroit flatwound P-Bass tone with warm tube compression and round lows.",
            [3, 4, 5, 6],
            {
                3: {0: 1.0, 1: 0.46, 2: 0.62, 3: 0.70, 4: 0.56, 5: 0.38},
                4: {0: 1.0, 1: 0.52, 2: 0.08, 3: 0.56, 4: 0.16},
                5: {0: 0.50, 1: 0.44, 2: 0.34, 6: 0.56, 7: 0.92},
                6: eq_params(0.5, 0.0, 0.52, [
                    (1, 1, 0.2, 85, 2.8, 0.72, 0.0, 0.5, 0.0),
                    (4, 1, 0.8, 3600, 0.0, 0.71, 0.0, 0.5, 0.0),
                ]),
            },
            amp_label="Bass SVT", cab_label="8x10 Classic Bass", wear=0.20, master=0.52,
        ),
        make_preset(
            "Modern Metal Darkglass Bass",
            "Bass", "Combo Rigs", "Gate -> WDF Dist Blend -> Bass SVT -> 4x10",
            "Clanky, aggressive modern metal bass with clean sub-lows and razor-sharp 1.8 kHz distortion bite.",
            [0, 1, 3, 4, 5],
            {
                0: {0: 0.36, 1: 0.08, 2: 0.24, 3: 0.90},
                1: {0: 0.67, 1: 0.68, 2: 0.70, 3: 0.72, 4: 0.55},
                3: {0: 1.0, 1: 0.60, 2: 0.64, 3: 0.62, 4: 0.52, 5: 0.72},
                4: {0: 0.75, 1: 0.28, 2: 0.08, 3: 0.78, 4: 0.10},
                5: {0: 0.75, 1: 0.40, 2: 0.52, 3: 0.22, 4: 0.26, 6: 0.56, 7: 0.90},
            },
            amp_label="Bass SVT", cab_label="4x10 Bass", wear=0.06, master=0.52,
        ),

        # --- MASTERING (3) ---
        make_preset(
            "Analog Vinyl Mastering Chain",
            "Mastering", "Combo Rigs", "VM-COMP -> Pultec M/S -> Subtle Wear",
            "Warm analog lacquer-cut mastering chain with Vari-Mu glue, mono-sub M/S EQ, and subtle tape warmth.",
            [5, 6],
            {
                5: {0: 0.0, 1: 0.54, 2: 0.28, 3: 0.42, 4: 0.46, 5: 0.56, 6: 0.54, 7: 0.88, 10: 0.26},
                6: eq_params(0.5, 1.0, 0.52, [
                    (0, 1, 0.6, 28, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (1, 1, 0.6, 100, 0.0, 0.71, 0.0, 0.5, 0.50),
                    (2, 1, 0.2, 65, 1.5, 0.72, 0.0, 0.5, 0.25),
                    (5, 1, 0.4, 12000, 2.0, 0.68, 0.0, 0.5, 0.50),
                ]),
            },
            amp_label="Vinyl Master", cab_label="Master Bus", wear=0.16, master=0.52,
        ),
        make_preset(
            "Streaming Loudness Master (-14 LUFS)",
            "Mastering", "Combo Rigs", "Pro-Q 4 M/S -> Brickwall Limiter",
            "Clean, punchy modern streaming master with dynamic low-mid control and transparent peak limiting.",
            [6, 5],
            {
                6: eq_params(0.0, 1.0, 0.52, [
                    (0, 1, 0.6, 26, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (1, 1, 0.0, 280, -1.0, 1.4, -2.0, 0.52, 0.0),
                    (3, 1, 0.0, 3400, -0.5, 1.8, -2.0, 0.54, 0.0),
                    (5, 1, 0.4, 11000, 1.8, 0.70, 0.0, 0.5, 0.50),
                ]),
                5: {0: 1.0, 1: 0.72, 2: 1.0, 3: 0.04, 4: 0.26, 5: 0.58, 6: 0.56, 7: 1.0},
            },
            amp_label="Loudness Master", cab_label="Master Bus", wear=0.0, master=0.52,
        ),
        make_preset(
            "Full Studio Channel Strip",
            "Classic Rock", "Combo Rigs", "Gate -> Crunch -> 4x12 -> FET -> Pro-Q -> Echo -> Verb",
            "Complete flagship VRIL studio rig engaging dynamics, EQ, modulation, tape echo, and reverb.",
            [0, 2, 4, 5, 6, 7, 9, 10],
            {
                0: {0: 0.28, 1: 0.12, 2: 0.32, 3: 0.85},
                2: {0: 0.50, 1: 0.46, 2: 0.54, 3: 0.56, 4: 0.62, 5: 0.58, 6: 0.34, 7: 0.68},
                4: {0: 0.50, 1: 0.36, 2: 0.14, 3: 0.78, 4: 0.18},
                5: {0: 0.25, 1: 0.48, 2: 0.34, 3: 0.30, 4: 0.36, 6: 0.54, 7: 0.82},
                6: eq_params(0.0, 0.0, 0.50, [
                    (0, 1, 0.6, 60, 0.0, 0.71, 0.0, 0.5, 0.0),
                    (2, 1, 0.0, 320, -1.2, 1.4, -2.0, 0.50, 0.0),
                    (5, 1, 0.4, 10000, 1.6, 0.70, 0.0, 0.5, 0.0),
                ]),
                7: {0: 0.18, 1: 0.36, 2: 0.44, 3: 0.64, 4: 0.0, 5: 0.78, 6: 0.08, 7: 0.22, 8: 0.55},
                9: {0: 0.50, 1: 0.42, 2: 0.36, 3: 0.24, 4: 0.38, 5: 0.58, 6: 0.85, 7: 0.24},
                10: {0: 0.0, 1: 0.48, 2: 0.18, 3: 0.44, 4: 0.62, 5: 0.22, 6: 0.22},
            },
            amp_label="British Crunch", cab_label="4x12 V30 Modern", wear=0.10, master=0.52,
        ),
    ]

    all_hc = flangers + compressors + pedals + dynamic_eqs + echo_reverbs + combo_rigs

    # Promote Top 12 Signature Showcase Presets to indices 0..11!
    showcase_ids = [
        "daft-punk-discovery-flanger",
        "talking-heads-remain-in-light-bl20",
        "modern-metal-nam-rig",
        "pulsar-vm-comp-master-bus-glue",
        "pro-q-4-mastering-polish",
        "vintage-tweed-blues",
        "90s-grunge-fuzz-chorus",
        "re-201-dub-space-echo",
        "van-halen-unchained-tzf-jet",
        "boutique-clean-jazz",
        "club-acid-303-overdrive",
        "bass-svt-funk-slap-rig",
    ]
    by_id = {p["id"]: p for p in all_hc}
    ordered = []
    seen = set()
    for sid in showcase_ids:
        assert sid in by_id, f"Missing showcase preset {sid}"
        ordered.append(by_id[sid])
        seen.add(sid)
    for p in all_hc:
        if p["id"] not in seen:
            ordered.append(p)
            seen.add(p["id"])
    return ordered


# ==============================================================================
# YAML / JSON THR-II .thrl6p PARSER (ALL 234 PRESETS)
# ==============================================================================

def classify_thr_genre(name, amp_asset, family, drive):
    n = name.lower()
    if family == "bass" or any(k in n for k in ["bass", "svt", "slap", "motown"]):
        return "Bass"
    if family == "acoustic" or any(k in n for k in ["acoustic", "aco ", "nylon", "classical", "fingerpick", "folk", "unplugged", "strum"]):
        return "Acoustic / Classical"
    if any(k in n for k in ["dub", "reggae", "ska", "jamaica", "marley"]):
        return "Dub / Reggae"
    if any(k in n for k in ["funk", "disco", "chic", "nile", "prince", "daft", "motown", "soul", "r&b", "rnb", "wah"]):
        return "Funk / Disco"
    if any(k in n for k in ["new wave", "cure", "smiths", "police", "talking", "80s", "80's", "synth", "chorus", "shoegaze", "dream", "u2", "edge", "ambient", "flange"]):
        return "New Wave"
    if any(k in n for k in ["grunge", "nirvana", "90s", "90's", "pearl jam", "smashing", "pumpkin", "radiohead", "oasis", "britpop", "alt", "punk", "green day", "weezer", "foo", "rhcp", "chili", "frusciante", "alice in chains", "soundgarden"]):
        return "90s Alternative"
    if any(k in n for k in ["jazz", "wes", "archtop", "hollow", "fusion", "holdsworth", "benson", "metheny", "neo soul", "neo-soul", "lofi", "lo-fi"]):
        return "Jazz"
    if any(k in n for k in ["blues", "srv", "stevie", "bb king", "clapton", "mayer", "hendrix", "tweed", "texas", "delta", "country", "tele", "twang", "rockabilly"]):
        return "Blues"
    if any(k in n for k in [
        "metal", "djent", "thrash", "metallica", "megadeth", "slayer", "pantera", "iron maiden",
        "maiden", "sabbath", "ozzy", "zakk", "tool", "slipknot", "meshuggah", "gojira", "lamb",
        "doom", "stoner", "7str", "8str", "chug", "shred", "modern hi", "brown", "stealth",
        "5150", "recto", "mesa", "engle", "engl", "peavey", "riffs", "riff", "heavy", "brutal",
        "prog", "petrucci", "dream theater", "avenged", "bullet", "trivium", "deftones", "korn",
        "rammstein", "system", "soad", "in flames", "opeth", "mastodon", "high gain", "hi gain", "hi-gain"
    ]):
        return "Metal"
    if any(k in n for k in ["techno", "club", "acid", "house", "edm", "electro", "industrial"]):
        return "Club / Techno"
    if any(k in n for k in [
        "acdc", "ac_dc", "ac/dc", "van halen", "evh", "zeppelin", "page", "floyd", "gilmour",
        "queen", "brian may", "gnr", "slash", "guns", "jimi", "marshall", "plexi", "crunch",
        "classic", "rock", "lead", "solo", "santana", "gary moore", "thin lizzy", "deep purple",
        "stones", "beatles", "dire straits", "knopfler", "eagles", "boston", "journey", "rush",
        "lifeson", "zz top", "lynyrd", "aero", "kiss", "bon jovi", "def leppard", "surf", "twang"
    ]):
        return "Classic Rock"

    # Fallback by amp family & gain
    if family == "higain":
        return "Metal" if drive >= 0.55 else "Classic Rock"
    if family == "lead":
        return "Classic Rock"
    if family == "crunch":
        return "Classic Rock" if drive >= 0.45 else "Blues"
    if family == "boutique":
        return "Blues"
    if family == "flat":
        return "Mastering"
    return "Jazz" if drive < 0.25 else "Blues"


def map_thr_cab_to_vril(spk_type, family):
    if spk_type == 16:
        return None  # bypassed
    if family == "bass":
        return 0.75 if spk_type == 14 else 1.0  # 4x10 Bass or 8x10 Classic Bass
    if spk_type in (0, 1, 2, 3, 4, 5, 6):
        return 0.50  # 4x12 V30 Modern
    if spk_type in (7, 8, 9, 10, 11):
        return 0.25  # 2x12 British Blue
    if spk_type == 14:
        return 0.75  # 4x10
    return 0.0  # 1x12 Tweed (12, 13, 15)


def parse_thr_presets():
    files = sorted(glob.glob(os.path.join(THR_DIR, "*.thrl6p")))
    presets = []
    used_ids = set()

    for path in files:
        with open(path, "r", encoding="utf-8-sig") as f:
            raw = json.load(f)

        data = raw.get("data", {})
        meta = data.get("meta", {})
        tone = data.get("tone", {})

        name = (meta.get("name") or os.path.splitext(os.path.basename(path))[0]).strip()
        thr_src = (meta.get("source") or "THR-II Community").strip()

        amp = tone.get("THRGroupAmp", {})
        amp_asset = amp.get("@asset", "THR10C_Deluxe")
        amp_slot, amp_voicing, amp_label, family = THR_AMP_MAP.get(
            amp_asset, (2, 0.50, amp_asset, "crunch")
        )

        drive = clamp(amp.get("Drive", 0.5))
        bass = clamp(amp.get("Bass", 0.5))
        mid = clamp(amp.get("Mid", 0.5))
        treble = clamp(amp.get("Treble", 0.5))
        master = clamp(amp.get("Master", 0.6))

        cab = tone.get("THRGroupCab", {})
        spk_type = int(cab.get("SpkSimType", 0))
        cab_label = THR_CAB_NAMES.get(spk_type, f"Cab #{spk_type}")
        vril_cab = map_thr_cab_to_vril(spk_type, family)

        active_slots = []
        params = {}

        # Slot 0: NoiseGate
        gate = tone.get("THRGroupGate", {})
        if gate.get("@enabled"):
            active_slots.append(0)
            thresh_db = float(gate.get("Thresh", -40.0))
            # Map [-96, 0] dB to VRIL gate threshold [0.0, 0.85]
            thr_norm = clamp((thresh_db + 96.0) / 96.0 * 0.75, 0.10, 0.75)
            decay = clamp(gate.get("Decay", 0.25))
            params[0] = {0: thr_norm, 1: 0.08, 2: decay, 3: 0.90}

        # Slot 2 (TubeAmp) or Slot 3 (NeuralAmp)
        active_slots.append(amp_slot)
        if amp_slot == 2:
            sag = 0.24 if family == "higain" else (0.48 if family == "boutique" else 0.34)
            pres = clamp(0.45 + treble * 0.25)
            params[2] = {
                0: amp_voicing,
                1: drive,
                2: bass,
                3: mid,
                4: treble,
                5: pres,
                6: sag,
                7: clamp(0.45 + master * 0.45),
            }
        else:
            params[3] = {
                0: amp_voicing,
                1: clamp(0.30 + drive * 0.55),
                2: clamp(0.45 + master * 0.35),
                3: bass,
                4: mid,
                5: treble,
            }

        # Slot 4: CabIr
        if vril_cab is not None:
            active_slots.append(4)
            params[4] = {
                0: vril_cab,
                1: 0.36,
                2: 0.14 if family != "bass" else 0.08,
                3: 0.76 if family != "bass" else 0.70,
                4: 0.18,
                5: 1.0,
            }

        # Slot 5: Compressor (RedComp -> Opto/VCA)
        comp = tone.get("THRGroupFX1Compressor", {})
        if comp.get("@enabled"):
            active_slots.append(5)
            sustain = clamp(comp.get("Sustain", 0.5))
            level = clamp(comp.get("Level", 0.5))
            params[5] = {
                0: 0.50,  # Opto LA-2A style smooth guitar comp
                1: clamp(0.70 - sustain * 0.42),
                2: clamp(0.25 + sustain * 0.35),
                3: 0.30,
                4: 0.42,
                5: 0.50,
                6: clamp(0.42 + level * 0.28),
                7: 0.92,
            }

        # Slot 7 (BbdFlanger) or Slot 8 (ModRack)
        fx2 = tone.get("THRGroupFX2Effect", {})
        if fx2.get("@enabled"):
            fx2_asset = fx2.get("@asset", "StereoSquareChorus")
            mix2 = clamp(fx2.get("@wetDry", 0.4), 0.08, 0.85)
            depth2 = clamp(fx2.get("Depth", 0.5))
            freq2 = clamp(fx2.get("Freq", fx2.get("Speed", 0.35)))
            fb2 = clamp(fx2.get("Feedback", 0.5))
            if fx2_asset == "L6Flanger":
                active_slots.append(7)
                params[7] = {
                    0: freq2,
                    1: depth2,
                    2: 0.34,
                    3: clamp(0.55 + fb2 * 0.35),
                    4: 0.0,
                    5: 0.80,
                    6: 0.10,
                    7: mix2,
                    8: 0.50,
                }
            else:
                active_slots.append(8)
                mode_map = {
                    "StereoSquareChorus": 0.0,
                    "L6SineChorus": 0.0,
                    "Phaser": 0.33,
                    "BiasTremolo": 1.0,
                }
                m_val = mode_map.get(fx2_asset, 0.0)
                params[8] = {
                    0: m_val,
                    1: freq2,
                    2: depth2,
                    3: fb2 * 0.7,
                    4: 0.62,
                    5: 0.82,
                    6: mix2,
                }

        # Slot 9: TapeEcho
        fx3 = tone.get("THRGroupFX3EffectEcho", {})
        if fx3.get("@enabled"):
            active_slots.append(9)
            fx3_asset = fx3.get("@asset", "TapeEcho")
            is_digital = fx3_asset == "L6DigitalDelay"
            params[9] = {
                0: 0.0 if is_digital else 0.50,
                1: clamp(fx3.get("Time", 0.42)),
                2: clamp(fx3.get("Feedback", 0.40)),
                3: 0.08 if is_digital else 0.34,
                4: 0.18 if is_digital else 0.48,
                5: clamp(fx3.get("Treble", 0.55)),
                6: 0.75,
                7: clamp(fx3.get("@wetDry", 0.32), 0.08, 0.80),
            }

        # Slot 10: StudioReverb
        fx4 = tone.get("THRGroupFX4EffectReverb", {})
        if fx4.get("@enabled"):
            active_slots.append(10)
            fx4_asset = fx4.get("@asset", "ReallyLargeHall")
            rev_mode = {
                "ReallyLargeHall": 0.0,
                "SmallRoom1": 0.0,
                "LargePlate1": 0.33,
                "StandardSpring": 0.67,
            }.get(fx4_asset, 0.0)
            decay4 = clamp(fx4.get("Decay", fx4.get("Time", 0.45)))
            if fx4_asset == "SmallRoom1":
                decay4 = min(decay4, 0.36)
            params[10] = {
                0: rev_mode,
                1: decay4,
                2: clamp(fx4.get("PreDelay", 0.18)),
                3: clamp(1.0 - fx4.get("Tone", 0.5) * 0.6),
                4: 0.38 if fx4_asset == "SmallRoom1" else 0.66,
                5: 0.20,
                6: clamp(fx4.get("@wetDry", 0.28), 0.08, 0.75),
            }

        genre = classify_thr_genre(name, amp_asset, family, drive)
        base_id = "thr-" + slugify(name)
        pid = base_id
        suffix = 2
        while pid in used_ids:
            pid = f"{base_id}-{suffix}"
            suffix += 1
        used_ids.add(pid)

        fx_tags = []
        if 0 in active_slots:
            fx_tags.append("Gate")
        if 5 in active_slots:
            fx_tags.append("Comp")
        if 7 in active_slots:
            fx_tags.append("Flanger")
        if 8 in active_slots:
            fx_tags.append("Mod")
        if 9 in active_slots:
            fx_tags.append("Echo")
        if 10 in active_slots:
            fx_tags.append("Reverb")
        fx_summary = (" + " + ", ".join(fx_tags)) if fx_tags else ""

        thr_preset = make_preset(
                name=name,
                genre=genre,
                category="THR-II Amps",
                device=f"{amp_label} / {cab_label}",
                desc=f"THR-II {amp_label} into {cab_label}{fx_summary} ({thr_src}).",
                active_slots=active_slots,
                params=params,
                amp_label=amp_label,
                cab_label=cab_label,
                wear=0.10,
                master=0.52,
                source="THR-II",
                preset_id=pid,
            )
        if amp_slot == 2 and amp_asset in ("THR30_Stealth", "THR10X_South"):
            thr_preset["_amp_idx"] = 5  # Special Extreme / Stealth voicing
        presets.append(thr_preset)

    return presets


# ------------------------------------------------------------------------------
# Engine enum quantization.
# The handcrafted tables above use a "quarter-step" shorthand for amp voicing,
# neural capture and cab selection (0, 0.25, 0.5, 0.75, 1.0). The Rust engine
# quantizes these as round(v * 7) (TubeAmp, 8 voicings), round(v * 5) (Neural,
# 5 captures + custom) and round(v * 5) (Cab, 5 IRs + custom). Without this
# remap "British Crunch" presets landed on the Modern Hi-Gain voicing, hi-gain
# presets landed on the Acoustic/Flat preamp, and 4x12 guitar presets used the
# 4x10 bass cab.
# ------------------------------------------------------------------------------
AMP_SHORTHAND_TO_IDX = {0.0: 0, 0.25: 1, 0.5: 2, 0.75: 3, 1.0: 4}
NEURAL_SHORTHAND_TO_IDX = {0.0: 0, 0.25: 1, 0.5: 2, 0.75: 3, 1.0: 4}
CAB_SHORTHAND_TO_IDX = {0.0: 0, 0.25: 1, 0.5: 2, 0.75: 3, 1.0: 4}


def _snap(v, table):
    key = min(table, key=lambda k: abs(k - float(v)))
    return table[key]


def apply_engine_quantization(preset):
    prm = preset.get("params", {})
    amp_idx_override = preset.pop("_amp_idx", None)
    if "2" in prm and "0" in prm["2"]:
        idx = amp_idx_override if amp_idx_override is not None else _snap(prm["2"]["0"], AMP_SHORTHAND_TO_IDX)
        prm["2"]["0"] = round(idx / 7.0, 4)
    if "3" in prm and "0" in prm["3"] and not preset.get("capture"):
        prm["3"]["0"] = round(_snap(prm["3"]["0"], NEURAL_SHORTHAND_TO_IDX) / 5.0, 4)
    if "4" in prm and "0" in prm["4"]:
        prm["4"]["0"] = round(_snap(prm["4"]["0"], CAB_SHORTHAND_TO_IDX) / 5.0, 4)
    return preset


def main():
    handcrafted = build_handcrafted_presets()
    from artist_rigs import build_artist_presets, build_genre_chain_presets
    artist = build_artist_presets(make_preset) + build_genre_chain_presets(make_preset)
    thr = parse_thr_presets()

    # Ensure globally unique IDs
    seen_ids = set()
    all_presets = []
    for p in handcrafted + artist + thr:
        pid = p["id"]
        if pid in seen_ids:
            k = 2
            while f"{pid}-{k}" in seen_ids:
                k += 1
            p["id"] = f"{pid}-{k}"
        seen_ids.add(p["id"])
        all_presets.append(p)

    for p in all_presets:
        apply_engine_quantization(p)

    # Loudness-matched output levels measured by tools/render_harness.mjs --level
    levels_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "preset_levels.json")
    if os.path.exists(levels_path):
        with open(levels_path, "r", encoding="utf-8") as f:
            levels = json.load(f)
        for p in all_presets:
            if p["id"] in levels:
                p["master"] = round(float(levels[p["id"]]), 4)

    # Validate genres & slot ranges
    for p in all_presets:
        assert p["genre"] in GENRES, f"Unknown genre: {p['genre']} in {p['name']}"
        assert len(p["activeSlots"]) > 0, f"No activeSlots in {p['name']}"

    os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
    header = (
        "/**\n"
        f" * VRIL Studio Preset & Device Deck ({len(all_presets)} presets)\n"
        f" * Generated by /Users/xmacbookm5/Projects/vril/tools/build_preset_bank.py\n"
        f" * Handcrafted VRIL Flagship Presets: {len(handcrafted)} | Artist Rigs: {len(artist)} | THR-II Amps: {len(thr)}\n"
        " */\n"
        "window.VRIL_PRESET_BANK = "
    )
    js_body = json.dumps(all_presets, indent=2, ensure_ascii=False)
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write(header)
        f.write(js_body)
        f.write(";\n")

    cat_counts = Counter(p["category"] for p in all_presets)
    genre_counts = Counter(p["genre"] for p in all_presets)
    print(f"Wrote {OUT_JS}")
    print(f"Total presets: {len(all_presets)} (Handcrafted: {len(handcrafted)}, THR-II: {len(thr)})")
    print("Categories:", dict(cat_counts))
    print("Genres:", dict(genre_counts))
    print("Top 12 Showcase:")
    for i, p in enumerate(all_presets[:12]):
        print(f"  [{i}] {p['name']} ({p['genre']} / {p['category']})")


if __name__ == "__main__":
    main()
