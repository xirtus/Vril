#!/usr/bin/env python3
"""Scan, verify, measure, and catalog pelennor2170/NAM_models captures for VRIL.

Runs VRIL's `nam_compare --measure` binary against every `.nam` capture in the
source repository to verify WaveNet/LSTM parsing and 5-second inference (no
NaN/Inf), measure exact `loudness_db` (RMS dBFS) and `hf_tilt_db` (5-10 kHz vs
0.3-1.2 kHz on the low-level log sweep), auto-categorize each capture, and write
a compact catalog manifest (`docs/vril-studio/nam/catalog_259.json`).

Usage:
  python3 tools/nam_ingest.py \
      --src /tmp/nam_models_src \
      --bin /tmp/vril-nam-scale/release/examples/nam_compare \
      --out docs/vril-studio/nam/catalog_259.json
"""

from __future__ import annotations

import argparse
import concurrent.futures
import glob
import json
import os
import re
import subprocess
import sys
import urllib.parse
from collections import Counter
from typing import Any

RAW_BASE = "https://raw.githubusercontent.com/pelennor2170/NAM_models/main/"
TARGET_LOUDNESS_DB = -18.0

# Ordered auto-categorization rules (first match wins).
BASS_RE = re.compile(
    r"\bbass\b|ampeg|svt|darkglass|sansamp|dp3x|dug|b7k|b3k|microtubes|gk\b|gallien|hartke|aguilar|ashdown|markbass|trace elliot",
    re.I,
)
PEDAL_RE = re.compile(
    r"\bpedal\b|tube ?screamer|\bts ?9\b|\bts ?808\b|\bts9\b|\bts808\b|\bklon|klone|centaur|"
    r"\bds-?1\b|\bhm-?2\b|\bos-?2\b|\bsd-?1\b|\bbd-?2\b|\bmt-?2\b|\brat\b|\bmuff\b|\bfuzz\b|"
    r"fortin grind|\bm77\b|mxr\b|od808|boss\b|ibanez\b|koko|horizon|precision drive|"
    r"jugendstil|wendigo|pp rot|boost(?:er)?\b(?!ed)|overdrive\b|distortion\b|preamp pedal|"
    r"revv g[234]|friedman be-od|be-od|angry charlie|king of tone|morning glory|timmy|"
    r"zen ?drive|ocd\b|plumes|tumnus|archer|soul food|bad monkey|metal zone|swedish chainsaw",
    re.I,
)
CLEAN_RE = re.compile(
    r"\bclean\b|\bcln\b|twin ?verb|twin reverb|deluxe reverb|princeton|jc-?120|jazz chorus|"
    r"hiwatt.*clean|top ?boost(?!.*push)|ac15.*topboost|vibrolux|super reverb|acoustic|direct|"
    r"ch ?1\b.*clean|green ch.*noboost|noboost.*clean|fender.*clean|fender.*norm",
    re.I,
)
HIGH_GAIN_RE = re.compile(
    r"5150|6505|6534|\bjsx\b.*ultra|mark ?iv|mark ?iic|mark ?v|recto|rectifier|dual rec|triple rec|"
    r"diezel|vh4|herbert|uberschall|engl|savage|powerball|fireball|invader|revv|omega|granophyre|"
    r"fortin|nameless|meshuggah|sigil|splawn|molecular|krankenstein|krank|soldano|slo ?100|"
    r"peavey.*(?:red|lead|ultra)|iii red|iii blue|evh|high ?gain|hi-?gain|metal|lead\b|"
    r"modern\b|heavy|brutal|chug|djent|gain@?(?:8|9|10)\b|g10\b|red ch|ultra\b|boosted|"
    r"m77 boost|805 boost|mxr drive|od808|ch ?3\b|ch ?4\b|channel 2 80s|80s mode",
    re.I,
)
CRUNCH_RE = re.compile(
    r"crunch|pushed|breakup|break-?up|edge|plexi|jcm ?800|jcm ?900|jcm ?2000|jmp|jtm|"
    r"marshall|ac15|ac30|vox|magnatone|laney|gh100|king kong|supro|tweed|bassman|orange|"
    r"rockerverb|or15|tiny terror|dirty shirley|friedman|bogner|suhr|countess|v4|"
    r"poweramp|ch ?2\b|chan2|channel 1|60s|70s|rock\b|blues|mid ?gain|od\b|drive\b",
    re.I,
)


def slugify(text: str) -> str:
    s = text.lower()
    s = re.sub(r"\.nam$", "", s)
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return s.strip("-")


def parse_author_and_title(filename: str) -> tuple[str, str]:
    stem = re.sub(r"\.nam$", "", filename).strip()
    # pelennor2170/NAM_models filenames typically start with "FirstName I <rest>"
    m = re.match(r"^([A-Z][a-zA-Z'-]+\s+[A-Z])\s+(.+)$", stem)
    if m:
        author = m.group(1).strip()
        title = re.sub(r"\s+", " ", m.group(2)).strip()
        return author, title
    return "NAM Community", re.sub(r"\s+", " ", stem)


def categorize(source_file: str, hf_tilt_db: float) -> str:
    # Check bass first (bass preamps/amps)
    if BASS_RE.search(source_file):
        return "bass"
    # Distinguish standalone pedals vs boosted amps (e.g. "6505+ Red ch - MXR Drive" is an amp!)
    is_amp_name = bool(
        re.search(
            r"5150|6505|6534|jsx|jcm|jmp|jtm|ac15|ac30|vox|fender|twin|mesa|mark|recto|"
            r"laney|splawn|ceriatone|king kong|molecular|magnatone|dirty shirley|bugera|"
            r"suhr|poweramp|countess|iii red|iii blue|marshall|orange|engl|diezel|soldano|bogner",
            source_file,
            re.I,
        )
    )
    if PEDAL_RE.search(source_file) and not is_amp_name:
        return "pedal"
    if CLEAN_RE.search(source_file):
        return "clean"
    if HIGH_GAIN_RE.search(source_file):
        return "high-gain"
    if CRUNCH_RE.search(source_file):
        return "crunch"
    # Fallback heuristic: very dark tilt often indicates a standalone pedal or cab-baked capture
    if hf_tilt_db < -12.0 and not is_amp_name:
        return "pedal"
    return "crunch"


def extract_model_meta(path: str) -> dict[str, Any]:
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    arch = data.get("architecture", "unknown")
    version = data.get("version", "unknown")
    sr = data.get("sample_rate")
    weights = data.get("weights", [])
    size_str = ""
    if arch == "WaveNet":
        layers = data.get("config", {}).get("layers", [])
        if layers:
            size_str = "/".join(str(l.get("channels", "?")) for l in layers)
    elif arch == "LSTM":
        cfg = data.get("config", {})
        size_str = f"L{cfg.get('num_layers', '?')}x{cfg.get('hidden_size', '?')}"
    return {
        "architecture": arch,
        "version": version,
        "sample_rate": float(sr) if isinstance(sr, (int, float)) else 48000.0,
        "size": size_str,
        "weights_count": len(weights) if isinstance(weights, list) else 0,
        "file_bytes": os.path.getsize(path),
    }


def measure_one(
    path: str, src_root: str, nam_compare_bin: str, bundled_by_source: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    rel = os.path.relpath(path, src_root)
    filename = os.path.basename(path)
    meta = extract_model_meta(path)

    proc = subprocess.run(
        [nam_compare_bin, "--measure", path],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        return {
            "source_file": rel,
            "verified": False,
            "error": (proc.stderr or proc.stdout).strip(),
            **meta,
        }

    parts = proc.stdout.strip().split()
    loudness_db = float(parts[0])
    hf_tilt_db = float(parts[1])

    bundled = bundled_by_source.get(filename)
    if bundled:
        entry_id = bundled["id"]
        name = bundled["name"]
        category = bundled["category"]
        author = bundled["author"]
        bundled_file = bundled["file"]
    else:
        author, title = parse_author_and_title(filename)
        entry_id = slugify(filename)
        name = title
        category = categorize(filename, hf_tilt_db)
        bundled_file = None

    raw_url = RAW_BASE + urllib.parse.quote(rel.replace(os.sep, "/"))
    entry: dict[str, Any] = {
        "id": entry_id,
        "name": name,
        "category": category,
        "author": author,
        "source_file": rel,
        "raw_url": raw_url,
        "architecture": meta["architecture"],
        "version": meta["version"],
        "sample_rate": meta["sample_rate"],
        "size": meta["size"],
        "weights_count": meta["weights_count"],
        "file_bytes": meta["file_bytes"],
        "loudness_db": round(loudness_db, 2),
        "auto_level_db": round(TARGET_LOUDNESS_DB - loudness_db, 2),
        "hf_tilt_db": round(hf_tilt_db, 1),
        "verified": True,
    }
    if bundled_file:
        entry["bundled_file"] = bundled_file
    return entry


def main() -> int:
    ap = argparse.ArgumentParser(description="Ingest and verify pelennor2170/NAM_models captures")
    ap.add_argument("--src", default="/tmp/nam_models_src", help="Path to pelennor2170/NAM_models clone")
    ap.add_argument(
        "--bin",
        default="/tmp/vril-nam-scale/release/examples/nam_compare",
        help="Path to compiled nam_compare binary",
    )
    ap.add_argument(
        "--index",
        default="docs/vril-studio/nam/index.json",
        help="Existing curated bundled index.json",
    )
    ap.add_argument(
        "--out",
        default="docs/vril-studio/nam/catalog_259.json",
        help="Output catalog JSON path",
    )
    ap.add_argument("--jobs", type=int, default=os.cpu_count() or 4, help="Parallel worker count")
    args = ap.parse_args()

    if not os.path.isdir(args.src):
        print(f"ERROR: source directory not found: {args.src}", file=sys.stderr)
        return 1
    if not os.path.isfile(args.bin):
        print(f"ERROR: nam_compare binary not found: {args.bin}", file=sys.stderr)
        return 1

    bundled_by_source: dict[str, dict[str, Any]] = {}
    if os.path.isfile(args.index):
        with open(args.index, "r", encoding="utf-8") as fh:
            idx_data = json.load(fh)
        for m in idx_data.get("models", []):
            bundled_by_source[m["source_file"]] = m

    nam_files = sorted(glob.glob(os.path.join(args.src, "**", "*.nam"), recursive=True))
    print(f"Scanning {len(nam_files)} .nam models with {args.jobs} workers...", flush=True)

    results: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futs = [
            pool.submit(measure_one, path, args.src, args.bin, bundled_by_source)
            for path in nam_files
        ]
        for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            res = fut.result()
            results.append(res)
            if i % 50 == 0 or i == len(nam_files):
                print(f"  Verified {i}/{len(nam_files)}", flush=True)

    # Deduplicate any colliding slug IDs deterministically
    results.sort(key=lambda r: r["source_file"].lower())
    seen_ids: dict[str, int] = {}
    for r in results:
        if not r.get("verified"):
            continue
        base_id = r["id"]
        if base_id in seen_ids:
            seen_ids[base_id] += 1
            r["id"] = f"{base_id}-{seen_ids[base_id]}"
        else:
            seen_ids[base_id] = 1

    verified = [r for r in results if r.get("verified")]
    failed = [r for r in results if not r.get("verified")]

    cat_order = {"clean": 0, "crunch": 1, "high-gain": 2, "pedal": 3, "bass": 4}
    verified.sort(key=lambda r: (cat_order.get(r["category"], 99), r["name"].lower()))

    loudnesses = [r["loudness_db"] for r in verified]
    tilts = [r["hf_tilt_db"] for r in verified]
    total_bytes = sum(r["file_bytes"] for r in verified)
    cat_counts = dict(Counter(r["category"] for r in verified))
    size_counts = dict(Counter(r["size"] for r in verified))

    catalog = {
        "license": "GPL-3.0-or-later",
        "source": "https://github.com/pelennor2170/NAM_models",
        "note": (
            "Complete verified catalog of all pelennor2170/NAM_models captures (GPL-3.0). "
            "24 curated captures are bundled locally in docs/vril-studio/nam/ (see index.json, 3.9 MB); "
            "all 259 captures are verified with VRIL's WaveNet engine and loadable on demand via raw_url "
            "(keeping the git repo free of 103 MB of uncompressed weight JSON). "
            "auto_level_db = -18.0 - loudness_db for runtime level matching via NeuralAmpProcessor::set_auto_level_db()."
        ),
        "stats": {
            "total_models": len(nam_files),
            "verified_models": len(verified),
            "failed_models": len(failed),
            "bundled_locally": sum(1 for r in verified if "bundled_file" in r),
            "uncompressed_total_bytes": total_bytes,
            "uncompressed_total_mb": round(total_bytes / (1024 * 1024), 2),
            "categories": cat_counts,
            "architectures": dict(Counter(r["architecture"] for r in verified)),
            "sizes": size_counts,
            "loudness_db_min": min(loudnesses) if loudnesses else None,
            "loudness_db_max": max(loudnesses) if loudnesses else None,
            "hf_tilt_db_min": min(tilts) if tilts else None,
            "hf_tilt_db_max": max(tilts) if tilts else None,
        },
        "models": verified,
    }
    if failed:
        catalog["failed"] = failed

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(catalog, fh, indent=1)
        fh.write("\n")

    out_kb = os.path.getsize(args.out) / 1024.0
    print(f"\nWrote {args.out} ({out_kb:.1f} KB)")
    print(f"Verified: {len(verified)}/{len(nam_files)} (failed: {len(failed)})")
    print(f"Categories: {cat_counts}")
    print(f"Sizes: {size_counts}")
    print(f"Loudness range: {min(loudnesses):.2f} .. {max(loudnesses):.2f} dBFS")
    print(f"HF tilt range:  {min(tilts):.1f} .. {max(tilts):.1f} dB")
    return 0 if not failed else 2


if __name__ == "__main__":
    raise SystemExit(main())
