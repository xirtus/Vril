#!/usr/bin/env python3
"""
VRIL Closed-Loop 365-Preset Auto-Polishing & DSP Audit Harness.

1. Parses docs/vril-studio/presets_bank.js (window.VRIL_PRESET_BANK = [...]).
2. Invokes target/release/vril-cli eval-batch <tmp_in.json> out/dsp_audit_report.json --autotune.
3. Writes calibrated tuned_master back into docs/vril-studio/presets_bank.js
   while preserving exact header, formatting, and window.VRIL_PRESET_BANK structure.
4. Prints a concise Before vs After DSP Scoreboard + worst-5 outliers.
"""

from __future__ import annotations

import json
import math
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parent.parent
PRESETS_JS = REPO_ROOT / "docs" / "vril-studio" / "presets_bank.js"
VRIL_CLI = REPO_ROOT / "target" / "release" / "vril-cli"
REPORT_JSON = REPO_ROOT / "out" / "dsp_audit_report.json"

ASSIGN_RE = re.compile(r"^(.*?window\.VRIL_PRESET_BANK\s*=\s*)(\[.*\])(\s*;?\s*)$", re.DOTALL)


def mean_std(vals: list[float]) -> tuple[float, float]:
    if not vals:
        return 0.0, 0.0
    m = sum(vals) / len(vals)
    var = sum((v - m) ** 2 for v in vals) / len(vals)
    return m, math.sqrt(var)


def load_presets_js(path: Path) -> tuple[str, list[dict], str]:
    text = path.read_text(encoding="utf-8")
    m = ASSIGN_RE.match(text)
    if not m:
        raise ValueError(f"Could not find `window.VRIL_PRESET_BANK = [...]` in {path}")
    prefix, array_src, suffix = m.group(1), m.group(2), m.group(3)
    presets = json.loads(array_src)
    if not isinstance(presets, list):
        raise ValueError("VRIL_PRESET_BANK must be a JSON array")
    return prefix, presets, suffix


def save_presets_js(path: Path, prefix: str, presets: list[dict], suffix: str) -> None:
    serialized = json.dumps(presets, indent=2, ensure_ascii=False)
    path.write_text(f"{prefix}{serialized}{suffix}", encoding="utf-8")


def main() -> int:
    if not VRIL_CLI.exists():
        print(f"Error: {VRIL_CLI} not found. Run `cargo build --release` first.", file=sys.stderr)
        return 1

    prefix, presets, suffix = load_presets_js(PRESETS_JS)
    print(f"Loaded {len(presets)} presets from {PRESETS_JS.relative_to(REPO_ROOT)}")

    REPORT_JSON.parent.mkdir(parents=True, exist_ok=True)

    tmp_in_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            suffix=".json",
            prefix="vril_presets_",
            delete=False,
            encoding="utf-8",
        ) as tmp:
            json.dump(presets, tmp, ensure_ascii=False)
            tmp_in_path = tmp.name

        cmd = [
            str(VRIL_CLI),
            "eval-batch",
            tmp_in_path,
            str(REPORT_JSON),
            "--autotune",
        ]
        res = subprocess.run(cmd, cwd=str(REPO_ROOT), check=True, text=True, capture_output=True)
        if res.stdout.strip():
            print(res.stdout.strip())
        if res.stderr.strip():
            print(res.stderr.strip(), file=sys.stderr)
    finally:
        if tmp_in_path and os.path.exists(tmp_in_path):
            os.unlink(tmp_in_path)

    report = json.loads(REPORT_JSON.read_text(encoding="utf-8"))
    results = report["presets"]
    if len(results) != len(presets):
        raise RuntimeError(f"Mismatch: {len(results)} report entries vs {len(presets)} presets")

    # Apply calibrated tuned_master back into presets_bank.js
    updated_count = 0
    for preset, entry in zip(presets, results):
        if preset.get("id") != entry.get("id"):
            raise RuntimeError(f"Preset ID mismatch: {preset.get('id')} != {entry.get('id')}")
        tuned_master = entry.get("tuned_master")
        if tuned_master is not None:
            new_master = round(float(tuned_master), 4)
            if abs(float(preset.get("master", 0.5)) - new_master) > 1e-6:
                updated_count += 1
            preset["master"] = new_master

    save_presets_js(PRESETS_JS, prefix, presets, suffix)
    print(f"Updated {updated_count}/{len(presets)} presets in {PRESETS_JS.relative_to(REPO_ROOT)}")

    # Compute Before vs After DSP Scoreboard
    b_rms = [r["before"]["rms_db"] for r in results]
    a_rms = [r["after"]["rms_db"] for r in results]
    b_peak = [r["before"]["peak_db"] for r in results]
    a_peak = [r["after"]["peak_db"] for r in results]
    b_err = [r["before"]["spectral_error_db"] for r in results]
    a_err = [r["after"]["spectral_error_db"] for r in results]

    b_rms_mean, b_rms_std = mean_std(b_rms)
    a_rms_mean, a_rms_std = mean_std(a_rms)
    b_err_mean, _ = mean_std(b_err)
    a_err_mean, _ = mean_std(a_err)

    # Clipping: peak > 0.0 dBFS (hard digital clip) and peak > -0.5 dBFS (headroom ceiling)
    b_clip_0 = sum(1 for p in b_peak if p > 0.0)
    a_clip_0 = sum(1 for p in a_peak if p > 0.0)
    b_clip_ceil = sum(1 for p in b_peak if p > -0.5)
    a_clip_ceil = sum(1 for p in a_peak if p > -0.5)

    # Flanger comb depth (presets with slot 7 active or Flanger category)
    flanger_indices = [
        i
        for i, p in enumerate(presets)
        if (7 in p.get("activeSlots", [])) or ("flanger" in p.get("category", "").lower())
    ]
    b_flanger_comb = [results[i]["before"]["comb_depth_db"] for i in flanger_indices]
    a_flanger_comb = [results[i]["after"]["comb_depth_db"] for i in flanger_indices]
    flanger_comb_before, _ = mean_std(b_flanger_comb)
    flanger_comb_after, _ = mean_std(a_flanger_comb)

    all_comb_after, _ = mean_std([r["after"]["comb_depth_db"] for r in results])

    # Worst-5 outliers (ranked by spectral error + RMS deviation from -14.5 dBFS)
    scored = []
    for r in results:
        after = r["after"]
        rms_dev = abs(after["rms_db"] - (-14.5))
        spec_err = after["spectral_error_db"]
        score = spec_err + rms_dev
        scored.append((score, rms_dev, spec_err, r))
    scored.sort(key=lambda x: x[0], reverse=True)

    print()
    print("=" * 72)
    print("  VRIL 365-PRESET DSP AUDIT & AUTO-POLISH SCOREBOARD")
    print("=" * 72)
    print(f"  Total Presets Evaluated : {len(results)}  ({report.get('elapsed_ms', 0.0):.1f} ms)")
    print(f"  Target Calibration      : RMS = -14.5 dBFS | Peak <= -0.5 dBFS")
    print("-" * 72)
    print(f"  {'Metric':<34} {'BEFORE':>16} {'AFTER':>16}")
    print("-" * 72)
    print(f"  {'Average RMS (dBFS)':<34} {b_rms_mean:>16.2f} {a_rms_mean:>16.2f}")
    print(f"  {'RMS Std-Dev (dB)':<34} {b_rms_std:>16.2f} {a_rms_std:>16.2f}")
    print(f"  {'Max Peak (dBFS)':<34} {max(b_peak):>16.2f} {max(a_peak):>16.2f}")
    print(f"  {'Clipping (> 0.0 dBFS)':<34} {b_clip_0:>16d} {a_clip_0:>16d}")
    print(f"  {'Over Ceiling (> -0.5 dBFS)':<34} {b_clip_ceil:>16d} {a_clip_ceil:>16d}")
    print(f"  {'Avg Spectral Error (dB)':<34} {b_err_mean:>16.2f} {a_err_mean:>16.2f}")
    print(
        f"  {f'Avg Flanger Comb Depth (n={len(flanger_indices)})':<34} "
        f"{flanger_comb_before:>13.2f} dB {flanger_comb_after:>13.2f} dB"
    )
    print(f"  {'Avg Overall Comb Depth (dB)':<34} {'':>16} {all_comb_after:>16.2f}")
    print("-" * 72)
    print("  Worst-5 Outliers (for future AI speedrun EQ/gain tuning):")
    for rank, (score, rms_dev, spec_err, r) in enumerate(scored[:5], 1):
        af = r["after"]
        print(
            f"    {rank}. {r['name']} [{r['id']}] ({r['genre']}) | "
            f"RMS {af['rms_db']:+.2f} dBFS | Peak {af['peak_db']:+.2f} dBFS | "
            f"SpecErr {spec_err:.2f} dB | Master {r['master']:.3f} -> {r['tuned_master']:.4f}"
        )
    print("=" * 72)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
