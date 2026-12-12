//! Bundled community NAM captures (GPL-3.0, from `docs/vril-studio/nam/index.json`).
//!
//! Each entry embeds its `.nam` JSON payload and measured `loudness_db` so native
//! VST3/CLAP bundles work self-contained without requiring external asset paths.

/// Nominal target output RMS (dBFS) used for auto-leveling bundled NAM captures.
pub const TARGET_LOUDNESS_DB: f32 = -18.0;

pub struct BundledNam {
    pub id: &'static str,
    pub name: &'static str,
    pub loudness_db: f32,
    pub json: &'static str,
}

macro_rules! nam_entry {
    ($id:literal, $name:literal, $loudness:literal, $file:literal) => {
        BundledNam {
            id: $id,
            name: $name,
            loudness_db: $loudness,
            json: include_str!(concat!("../../../docs/vril-studio/nam/", $file)),
        }
    };
}

pub const BUNDLED_NAMS: &[BundledNam] = &[
    nam_entry!("twin-reverb-normal-bright", "Twin Reverb - Normal, bright", -17.57, "twin-reverb-normal-bright.nam"),
    nam_entry!("ac15-top-boost", "AC15 - Top Boost", -24.40, "ac15-top-boost.nam"),
    nam_entry!("bugera-333-clean", "Bugera 333 - Clean", -15.57, "bugera-333-clean.nam"),
    nam_entry!("jcm2000-clean", "JCM2000 - Clean", -13.55, "jcm2000-clean.nam"),
    nam_entry!("dirty-shirley-mini-clean", "Dirty Shirley Mini - Clean", -16.41, "dirty-shirley-mini-clean.nam"),
    nam_entry!("jcm2000-crunch", "JCM2000 - Crunch", -12.15, "jcm2000-crunch.nam"),
    nam_entry!("ac15-pushed", "AC15 - Pushed", -20.09, "ac15-pushed.nam"),
    nam_entry!("magnatone-super-59-pushed", "Magnatone Super 59 - Pushed", -14.89, "magnatone-super-59-pushed.nam"),
    nam_entry!("ceriatone-king-kong-ch1-60s", "Ceriatone King Kong - Ch1 60s", -18.34, "ceriatone-king-kong-ch1-60s.nam"),
    nam_entry!("laney-gh100s-edge-of-breakup", "Laney GH100S - Edge of breakup", -15.39, "laney-gh100s-edge-of-breakup.nam"),
    nam_entry!("jcm900-ch-a-gain-8", "JCM900 - Ch A gain 8", -19.76, "jcm900-ch-a-gain-8.nam"),
    nam_entry!("6505-red-channel", "6505+ - Red channel", -20.45, "6505-red-channel.nam"),
    nam_entry!("5150-block-letter-boosted", "5150 Block Letter - Boosted", -24.41, "5150-block-letter-boosted.nam"),
    nam_entry!("mesa-mark-iv-lead", "Mesa Mark IV - Lead", -9.28, "mesa-mark-iv-lead.nam"),
    nam_entry!("jsx-ultra", "JSX - Ultra", -19.34, "jsx-ultra.nam"),
    nam_entry!("splawn-pro-mod-gear-2", "Splawn Pro Mod - Gear 2", -13.53, "splawn-pro-mod-gear-2.nam"),
    nam_entry!("ceriatone-molecular-50", "Ceriatone Molecular 50", -19.92, "ceriatone-molecular-50.nam"),
    nam_entry!("tube-screamer-mini-all-at-5", "Tube Screamer Mini - all at 5", -22.93, "tube-screamer-mini-all-at-5.nam"),
    nam_entry!("klon-clone-gain-6", "Klon clone - gain 6", -9.66, "klon-clone-gain-6.nam"),
    nam_entry!("ds-1-gain-6", "DS-1 - gain 6", -11.59, "ds-1-gain-6.nam"),
    nam_entry!("hm-2-swedish-chainsaw", "HM-2 - Swedish chainsaw", -14.04, "hm-2-swedish-chainsaw.nam"),
    nam_entry!("fortin-grind-knob-5", "Fortin Grind - knob 5", -15.75, "fortin-grind-knob-5.nam"),
    nam_entry!("mxr-m77-boost-bump-on", "MXR M77 - boost, bump on", -17.62, "mxr-m77-boost-bump-on.nam"),
    nam_entry!("tech21-dug-dp3x-bass-preamp", "Tech21 dUg DP3X - bass preamp", -11.82, "tech21-dug-dp3x-bass-preamp.nam"),
];
