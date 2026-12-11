"""Artist rig presets for VRIL Studio.

Builds one preset per entry of tools/data/artist-rig-memory.json, the artist rig database from
tlennon-ie/Tone3000-PresetBuilder (MIT, see tools/data/LICENSE-Tone3000-PresetBuilder.txt),
plus the genre signal chains from that project's tone recipes.

Each rig's gear is mapped onto VRIL modules:
  pedals    -> Drive (circuit models), Mod rack, Flanger, Tape echo
  amp       -> a bundled real-amp NAM capture (docs/vril-studio/nam) when one is a close
               match, otherwise the matching TubeAmp voicing
  cab       -> Cab IR
  outboard  -> Compressor topology (LA-2A = opto, 1176/Lin76 = FET, SSL/Distressor = VCA)
  reverb    -> Reverb mode and the wet mix the database gives
"""
import json
import math
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data", "artist-rig-memory.json")
NAM_INDEX = os.path.join(HERE, "..", "docs", "vril-studio", "nam", "index.json")
CREDIT = "Rig data: Tone3000-PresetBuilder artist rig database (MIT)."

# TubeAmp voicings (engine index, quantized as idx / 7)
CLEAN_TWIN, TWEED, BRIT, PLEXI, RECTO, STEALTH, BASS, FLAT = range(8)
VOICING_LABEL = ["Clean Twin", "Tweed / Boutique", "Brit Crunch", "Plexi Lead",
                 "Modern Hi-Gain", "Stealth Metal", "Bass", "Acoustic / Flat"]

# Amp rules: (regex, capture id or None, TubeAmp voicing, base gain 0..1)
AMP_RULES = [
    (r"\bjsx\b", "jsx-ultra", RECTO, 0.75),
    (r"5150|6505", "6505-red-channel", STEALTH, 0.75),
    (r"randall|century 200", "5150-block-letter-boosted", STEALTH, 0.8),
    (r"mark (i{1,3}|iic\+?|iv|v)\b|mark iic|jp-2c|triaxis|mesa boogie mark", "mesa-mark-iv-lead", RECTO, 0.7),
    (r"rectifier|recto|tremoverb|studio \.22", None, RECTO, 0.72),
    (r"diezel|bogner|friedman|uberschall|herbert|engl|vh4|rockerverb", "splawn-pro-mod-gear-2", RECTO, 0.75),
    (r"orange ad30|orange overdrive", "laney-gh100s-edge-of-breakup", PLEXI, 0.6),
    (r"jcm ?900", "jcm900-ch-a-gain-8", PLEXI, 0.6),
    (r"jcm ?800|jcm ?2000|silver jubilee|2555|jmp-1|peavey vtm|demeter|vht|6100", "jcm2000-crunch", PLEXI, 0.6),
    (r"plexi|super lead|\bjmp\b|jtm ?45|1959|1987|marshall major|super bass|marshall", "ceriatone-king-kong-ch1-60s", PLEXI, 0.6),
    (r"hiwatt|laney|sound city", "laney-gh100s-edge-of-breakup", PLEXI, 0.55),
    (r"vox|ac30|ac15|matchless|dc30|morgan ac20", "ac15-top-boost", BRIT, 0.45),
    (r"jc-120|jazz chorus", None, CLEAN_TWIN, 0.2),
    (r"polytone|standel|lab series|mcintosh", None, CLEAN_TWIN, 0.2),
    (r"dumble|two-rock|overdrive special|steel string singer", None, TWEED, 0.45),
    (r"tweed|bassman|5e3|5f6|5f8|\bchamp\b|gibson ga", None, TWEED, 0.5),
    (r"ampeg vt|supro|silvertone|selmer|magnatone", "magnatone-super-59-pushed", TWEED, 0.5),
    (r"twin|super reverb|deluxe|vibrolux|quad reverb|princeton|deville|fender", "twin-reverb-normal-bright", CLEAN_TWIN, 0.3),
    (r"kemper|axe-fx|fractal", None, PLEXI, 0.55),
]

# Drive pedal families -> engine mode (OD 0, TS 1/3, RAT 2/3, Fuzz 1)
OD, TS, RAT, FUZZ = 0.0, 1 / 3, 2 / 3, 1.0
PEDAL_RULES = [
    (r"klon|centaur|rangemaster|treble boost|booster|micro amp|power boost|katana|super hard-on|clean boost|fa-1|king of tone|overrated|double barrel", OD, "boost"),
    (r"tube screamer|\bts ?9\b|\bts ?808\b|\bts10\b|ts-9|sd-1|super overdrive|od-1|blues driver|bd-2|guv.?nor|overdriver|expandora|precision drive|jekyll|os-2|dod 250|yjm308|overdrive", TS, "od"),
    (r"ds-1|ds-2|\brat\b|rat 2|distortion\+|shredmaster|fx69|grunge|distortion", RAT, "dist"),
    (r"fuzz|muff|tone bender|octavia|axis|woolly|ultimate octave", FUZZ, "fuzz"),
]

CLEAN_WORDS = r"clean|jazz|headroom|pristine|bop|smooth|jangle"
HIGH_WORDS = r"metal|djent|thrash|high.gain|nu-metal|hardcore"


def r3(v):
    return round(float(v), 3)


def ms_to_norm(ms):
    return max(0.0, min(1.0, math.log(ms / 20.0) / math.log(60.0)))


def first_match(rules, text):
    best = None
    for rule in rules:
        m = re.search(rule[0], text, re.I)
        if m and (best is None or m.start() < best[0]):
            best = (m.start(), rule)
    return best[1] if best else None


def map_genre(genres, notes):
    g = " ".join(genres).lower()
    first = (genres[0] if genres else "").lower()
    for text in (first, g):
        if re.search(r"metal|djent|thrash", text):
            return "Metal"
        if re.search(r"grunge|alternative|punk|emo|indie|britpop|garage|noise|shoegaze|stoner|ska", text):
            return "90s Alternative"
        if re.search(r"post-punk|new wave|gothic|jangle|art rock", text):
            return "New Wave"
        if re.search(r"jazz|fusion|bop", text):
            return "Jazz"
        if re.search(r"blues", text):
            return "Blues"
        if re.search(r"funk|r&b|disco|soul", text):
            return "Funk / Disco"
        if text is first and re.search(r"rock|roll|jam", text):
            return "Classic Rock"
    return "Classic Rock"


def wet_from(text, default=0.22):
    m = re.search(r"(\d{1,2})\s*%\s*wet", text or "")
    return int(m.group(1)) / 100.0 if m else default


def cab_for(cab_text, amp_text, voicing):
    t = f"{cab_text} {amp_text}".lower()
    if re.search(r"8x10", t):
        return 1.0, "8x10 Classic Bass"
    if re.search(r"4x12|v30|greenback|g12|marshall|mesa|recto|diezel|bogner|orange|hiwatt|laney|5150|6505|jcm", t):
        return 0.5, "4x12 V30"
    if re.search(r"2x12|ac30|ac15|vox|twin|blue|alnico|matchless|jc-120", t):
        return 0.25, "2x12 British Blue"
    if re.search(r"1x12|1x10|deluxe|tweed|princeton|champ|combo", t):
        return 0.0, "1x12 Tweed"
    return (0.5, "4x12 V30") if voicing in (PLEXI, RECTO, STEALTH) else (0.25, "2x12 British Blue")


def load_captures():
    with open(NAM_INDEX, "r", encoding="utf-8") as f:
        return {m["id"]: m for m in json.load(f)["models"]}


LOW_GAIN_CAPS = ("ac15-top-boost", "twin-reverb-normal-bright", "magnatone-super-59-pushed",
                 "laney-gh100s-edge-of-breakup")


def amp_section(amp_text, notes, genre, captures, gain_mood):
    hits = sorted((m.start(), r) for r in AMP_RULES for m in [re.search(r[0], amp_text, re.I)] if m)
    rules = [r for _, r in hits]
    if gain_mood == "high":
        # a metal rig that lists a low-gain amp first: use the next, heavier amp it names
        heavy = [r for r in rules if r[1] not in LOW_GAIN_CAPS and r[2] != CLEAN_TWIN]
        rules = heavy or rules
    rule = rules[0] if rules else (None, None, PLEXI, 0.55)
    _, cap, voicing, gain = rule
    gain = {"clean": min(gain, 0.3), "high": max(gain, 0.75)}.get(gain_mood, gain)
    # Vox capture: pushed when the rig is driven
    if cap == "ac15-top-boost" and gain_mood != "clean" and re.search(r"cranked|dimed|pushed|crunch|saturat", amp_text + notes, re.I):
        cap = "ac15-pushed"
    # Clean genres on a Marshall: use the clean JCM capture instead of the 60s crunch
    if cap and cap.startswith(("ceriatone", "jcm2000-crunch")) and gain_mood == "clean":
        cap = "jcm2000-clean"
    if cap and cap in captures:
        m = captures[cap]
        out = 0.5 + (-16.0 - m["loudness_db"]) / 36.0  # bring every capture to about -16 dB
        in_g = {"clean": 0.44, "high": 0.58}.get(gain_mood, 0.5)
        # tame very bright heads with the capture's treble shelf (3.2 kHz, +/-8 dB)
        treble_db = max(-8.0, min(0.0, -3.0 - 0.3 * max(0.0, m.get("hf_tilt_db", 4.0) - 2.0)
                                  - (2.0 if gain_mood == "high" else 0.0)))
        params = {0: 1.0, 1: in_g, 2: max(0.0, min(1.0, out)), 3: 0.5, 4: 0.5,
                  5: 0.5 + treble_db / 16.0, 6: 0.0, 7: 1.0}
        return 3, params, cap, m["name"], voicing
    params = {0: voicing / 7.0, 1: gain, 2: 0.55, 3: 0.55 if voicing != RECTO else 0.42,
              4: 0.6, 5: 0.56, 6: 0.32, 7: 0.62}
    return 2, params, None, VOICING_LABEL[voicing], voicing


def drive_section(pedals, gain_mood):
    hits = []
    for p in pedals:
        r = first_match(PEDAL_RULES, p)
        if r:
            hits.append((r, p))
    if not hits:
        return None
    # A clean amp wants the dirt pedal; a driven amp wants the boost
    order = {"clean": ["fuzz", "dist", "od", "boost"], "crunch": ["fuzz", "dist", "od", "boost"],
             "high": ["boost", "od", "dist", "fuzz"]}[gain_mood]
    hits.sort(key=lambda h: order.index(h[0][2]))
    (_, mode, kind), name = hits[0]
    pedal_name = re.split(r"\s*\(", name)[0]
    if kind == "boost" or (kind == "od" and gain_mood == "high"):
        return {0: mode, 1: 0.18, 2: 0.6, 3: 0.82, 4: 1.0}, pedal_name
    drive = {"od": 0.45, "dist": 0.62, "fuzz": 0.7}[kind]
    if gain_mood == "crunch" and kind == "od":
        drive = 0.3
    return {0: mode, 1: drive, 2: 0.52, 3: 0.6, 4: 1.0}, pedal_name


def mod_section(pedals_text):
    t = pedals_text.lower()
    if re.search(r"chorus|ce-1|ce-2|ch-1|small clone|corona", t):
        return {0: 0.0, 1: 0.3, 2: 0.5, 3: 0.1, 4: 0.55, 5: 0.7, 6: 0.5}, "Chorus"
    if re.search(r"uni-?vibe|rotary|leslie", t):
        return {0: 1 / 3, 1: 0.42, 2: 0.62, 3: 0.2, 4: 0.5, 5: 0.5, 6: 0.6}, "Uni-Vibe"
    if re.search(r"phase|phaser|small stone", t):
        return {0: 1 / 3, 1: 0.32, 2: 0.7, 3: 0.3, 4: 0.55, 5: 0.4, 6: 0.5}, "Phaser"
    if re.search(r"mu-tron|q-tron|envelope", t):
        return {0: 2 / 3, 1: 0.4, 2: 0.65, 3: 0.4, 4: 0.5, 5: 0.3, 6: 0.7}, "Envelope filter"
    if re.search(r"trem|tr-2|pn-2", t):
        return {0: 1.0, 1: 0.48, 2: 0.55, 3: 0.2, 4: 0.5, 5: 0.3, 6: 1.0}, "Tremolo"
    if re.search(r"vb-2|vibrato", t):
        return {0: 0.0, 1: 0.45, 2: 0.4, 3: 0.0, 4: 0.6, 5: 0.2, 6: 0.85}, "Vibrato"
    return None


def flanger_section(pedals_text):
    if re.search(r"flanger|bf-2|mistress", pedals_text, re.I):
        return {0: 0.18, 1: 0.58, 2: 0.34, 3: 0.72, 4: 0.0, 5: 0.84, 6: 0.05, 7: 0.42, 8: 0.5}
    return None


def echo_section(text):
    t = text.lower()
    if not re.search(r"echoplex|space echo|re-201|delay|memory man|dd-\d|carbon copy|replica|dl4|aqua puss|sdd-3000|slap", t):
        return None
    if re.search(r"slap", t):
        return {0: 0.0, 1: ms_to_norm(110), 2: 0.12, 3: 0.24, 4: 0.46, 5: 0.6, 6: 0.0, 7: 0.3}, "Slapback"
    if re.search(r"sdd-3000|memory man|dotted", t):
        return {0: 0.0, 1: ms_to_norm(375), 2: 0.45, 3: 0.2, 4: 0.4, 5: 0.6, 6: 1.0, 7: 0.34}, "Dotted-8th delay"
    return {0: 0.0, 1: ms_to_norm(340), 2: 0.32, 3: 0.3, 4: 0.48, 5: 0.52, 6: 0.0, 7: 0.2}, "Tape echo"


def comp_section(outboard, pedals_text):
    t = f"{outboard} {pedals_text}".lower()
    if re.search(r"1176|lin76|\bfet\b|ross|orange squeezer|dyna", t):
        return {0: 0.25, 1: 0.48, 2: 0.38, 3: 0.28, 4: 0.36, 6: 0.54, 7: 0.85}, "1176 FET"
    if re.search(r"la-2a|optical|opto", t):
        return {0: 0.5, 1: 0.5, 2: 0.3, 6: 0.54, 7: 0.8}, "LA-2A Opto"
    if re.search(r"ssl|distressor|dbx|vca|bus comp|mix bus", t):
        return {0: 0.75, 1: 0.5, 2: 0.3, 3: 0.3, 4: 0.4, 6: 0.52, 7: 0.85}, "VCA bus"
    if re.search(r"limit|brickwall", t):
        return {0: 0.75, 1: 0.46, 2: 0.45, 3: 0.2, 4: 0.35, 6: 0.54, 7: 0.9}, "Studio limiter"
    if re.search(r"tape", t):
        return {0: 0.0, 1: 0.52, 2: 0.25, 6: 0.52, 7: 0.7}, "Tape compression"
    return None


def reverb_section(text, wet):
    t = text.lower()
    if re.search(r"shimmer|cloud|ambient|space", t):
        mode, decay, size, label = 0.0, 0.74, 0.82, "Ambient hall"
    elif re.search(r"spring", t):
        mode, decay, size, label = 2 / 3, 0.44, 0.5, "Spring"
    elif re.search(r"plate", t):
        mode, decay, size, label = 1 / 3, 0.52, 0.64, "Plate"
    elif re.search(r"hall|chamber", t):
        mode, decay, size, label = 0.0, 0.58, 0.7, "Hall / chamber"
    else:
        mode, decay, size, label = 0.0, 0.3, 0.3, "Room"
    return {0: mode, 1: decay, 2: 0.12, 3: 0.45, 4: size, 5: 0.16, 6: r3(min(0.45, wet * 1.1))}, label


def gate_for(gain_mood):
    return {0: 0.34, 1: 0.1, 2: 0.3, 3: 0.85} if gain_mood == "high" else None


def mood_of(entry):
    amp = entry.get("amp") or ""
    blob = " ".join([amp, entry.get("notes") or "", " ".join(entry.get("genres") or [])])
    if re.search(HIGH_WORDS, blob, re.I) or re.search(r"rectifier|5150|6505|diezel|uberschall|mark iic", amp, re.I):
        return "high"
    if re.search(CLEAN_WORDS, blob, re.I) and not re.search(r"cranked|dimed|crunch|distort|fuzz", amp, re.I):
        return "clean"
    return "crunch"


def short_title(entry):
    artist = entry["artist"].split(" / ")[0].strip()
    song = (entry.get("song") or "").split(" / ")[0].strip()
    return f"{artist} – {song}" if song else artist


def build_artist_presets(make_preset):
    with open(DATA, "r", encoding="utf-8") as f:
        rigs = json.load(f)
    captures = load_captures()
    out = []
    for e in rigs:
        pedals = [p for p in (e.get("pedals") or []) if not re.match(r"none", p, re.I)]
        pedals_text = ", ".join(pedals)
        amp_text = e.get("amp") or ""
        notes = e.get("notes") or ""
        genre = map_genre(e.get("genres") or [], notes)
        mood = mood_of(e)

        params, active, chain = {}, [], []
        g = gate_for(mood)
        if g:
            params[0] = g
            active.append(0)
        d = drive_section(pedals, mood)
        if d:
            params[1], name = d
            active.append(1)
            chain.append(name)
        slot, amp_p, cap, amp_label, voicing = amp_section(amp_text, notes, genre, captures, mood)
        params[slot] = amp_p
        active.append(slot)
        chain.append(amp_label + (" (NAM capture)" if cap else ""))
        cab_v, cab_label = cab_for(e.get("cab") or "", amp_text, voicing)
        # a guitar speaker rolls off hard above 5-6 kHz; keep the cab's high cut there
        params[4] = {0: cab_v, 1: 0.42, 2: 0.16, 3: 0.52 if cap else 0.62, 4: 0.14, 5: 1.0}
        active.append(4)
        c = comp_section(e.get("outboard") or "", pedals_text)
        if c:
            params[5], name = c
            active.append(5)
            chain.append(name)
        if re.search(r"jc-120|jazz chorus", amp_text, re.I) and not re.search(r"chorus", pedals_text, re.I):
            pedals_text += ", JC-120 chorus"
        fl = flanger_section(pedals_text)
        if fl:
            params[7] = fl
            active.append(7)
            chain.append("Flanger")
        m = mod_section(pedals_text)
        if m:
            params[8], name = m
            active.append(8)
            chain.append(name)
        ech = echo_section(" ".join([pedals_text, e.get("outboard") or "", e.get("reverb") or ""]))
        if ech:
            params[9], name = ech
            active.append(9)
            chain.append(name)
        wet = wet_from(e.get("reverb"))
        for step in e.get("t3k_chain") or []:
            if step.get("gear") == "space" and isinstance(step.get("mix"), (int, float)):
                wet = float(step["mix"])
        params[10], rv = reverb_section(e.get("reverb") or "", wet)
        active.append(10)
        chain.append(f"{rv} {int(round(wet * 100))}%")

        desc = f"{notes} Signal chain: {' → '.join(chain)}. {CREDIT}".strip()
        p = make_preset(
            short_title(e), genre, "Artist Rigs", " → ".join(chain[:4]), desc, active, params,
            amp_label=amp_label, cab_label=cab_label, wear=0.08 if mood == "clean" else 0.12,
            master=0.5, preset_id="artist-" + e["id"],
        )
        if cap:
            p["capture"] = cap
        else:
            p["_amp_idx"] = voicing
        p["rigSource"] = "Tone3000-PresetBuilder (MIT)"
        out.append(p)
    return out


# Genre signal chains from the same project's tone recipes (ideas, rebuilt with VRIL modules)
GENRE_CHAINS = [
    ("Classic Rock (70s Brit)", "Classic Rock", "Lin76 → Klon → Plexi/JCM800 → room 25%",
     dict(pedals=["Klon Centaur"], amp="Marshall Plexi Super Lead cranked", outboard="Lin76 FET", reverb="room (25% wet)")),
    ("Grunge", "90s Alternative", "DS-1 → Fender → room 28%",
     dict(pedals=["Boss DS-1 Distortion"], amp="Fender Twin Reverb", outboard="", reverb="live room (28% wet)")),
    ("Grunge Muff", "90s Alternative", "Big Muff → Mesa → room 28%",
     dict(pedals=["Big Muff"], amp="Mesa Boogie Mark IIC+", outboard="", reverb="live room (28% wet)")),
    ("Punk / Pop-Punk", "90s Alternative", "Lin76 8:1 → SD-1 → JCM800 → small room 15%",
     dict(pedals=["Boss SD-1 Super Overdrive"], amp="Marshall JCM800", outboard="Lin76 FET 8:1", reverb="small room (15% wet)")),
    ("Thrash / Modern Metal", "Metal", "TS9 → Mark IIC+ → small room 12%",
     dict(pedals=["Ibanez TS9"], amp="Mesa Boogie Mark IIC+", outboard="", reverb="small room (12% wet)", genres=["Thrash Metal"])),
    ("Modern Metal 5150", "Metal", "TS9 → 5150 → small room 12%",
     dict(pedals=["Ibanez TS9"], amp="Peavey 5150", outboard="", reverb="small room (12% wet)", genres=["Metal"])),
    ("Indie / Britpop", "90s Alternative", "LA-2A → Klon → AC30 → plate 30%",
     dict(pedals=["Klon Centaur"], amp="Vox AC30 pushed", outboard="LA-2A", reverb="plate (30% wet)", genres=["Britpop"])),
    ("Clean Studio / Worship", "Funk / Disco", "LA-2A → Twin → plate 32%",
     dict(pedals=[], amp="Fender Twin Reverb clean headroom", outboard="LA-2A", reverb="plate (32% wet)", genres=["Pop", "clean"])),
    ("Blues", "Blues", "TS9 → Bassman → spring 30%",
     dict(pedals=["Ibanez TS9"], amp="Fender Tweed Bassman", outboard="", reverb="spring (30% wet)", genres=["Blues"])),
    ("Post-Grunge", "90s Alternative", "Rectifier → small room 15%",
     dict(pedals=[], amp="Mesa Boogie Dual Rectifier", outboard="", reverb="small room (15% wet)", genres=["Post-Grunge"])),
]


def build_genre_chain_presets(make_preset):
    entries = []
    for title, genre, chain, spec in GENRE_CHAINS:
        e = {"id": "genre-" + re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-"),
             "artist": f"Genre Chain: {title}", "song": "", "notes": f"Genre default chain: {chain}.",
             "pedals": spec["pedals"], "amp": spec["amp"], "cab": "", "outboard": spec["outboard"],
             "reverb": spec["reverb"], "genres": spec.get("genres", [genre])}
        entries.append((e, genre))
    # reuse the artist builder on synthetic entries
    global DATA
    tmp = os.path.join(HERE, "data", ".genre_chains.tmp.json")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump([e for e, _ in entries], f)
    old, DATA = DATA, tmp
    try:
        presets = build_artist_presets(make_preset)
    finally:
        DATA = old
        os.remove(tmp)
    for p, (_, genre) in zip(presets, entries):
        p["genre"] = genre
        p["id"] = p["id"].replace("artist-genre-", "genre-chain-")
        p["name"] = p["name"].replace("Genre Chain: ", "") + " Chain"
    return presets
