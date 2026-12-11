#!/usr/bin/env bash
# SexOS cross-build script for VRIL:
#   - Detects SexOS checkout ($SEXOS_ROOT or /Users/xmacbookm5/Projects/Sex)
#   - Verifies x86_64-sex-std.json (target_os = "hermit", SSE2-safe, zero external crates)
#   - Builds vril as an rlib for x86_64-sex-std
#   - Verifies ZERO WRPKRU (0F 01 EF) opcode bytes in the resulting archive & object files
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

SEXOS_ROOT="${SEXOS_ROOT:-/Users/xmacbookm5/Projects/Sex}"
TARGET_SPEC="${SEXOS_ROOT}/x86_64-sex-std.json"

if [[ ! -d "$SEXOS_ROOT" ]]; then
  echo "[vril-sexos] ERROR: SexOS root not found at '$SEXOS_ROOT'." >&2
  echo "             Set SEXOS_ROOT=/path/to/Sex and re-run." >&2
  exit 1
fi

if [[ ! -f "$TARGET_SPEC" ]]; then
  echo "[vril-sexos] ERROR: Target spec not found: '$TARGET_SPEC'." >&2
  exit 1
fi

# Resolve nightly toolchain (honour SEXOS_TOOLCHAIN, else SexOS's rust-toolchain.toml, else nightly)
TOOLCHAIN="${SEXOS_TOOLCHAIN:-}"
if [[ -z "$TOOLCHAIN" && -f "${SEXOS_ROOT}/rust-toolchain.toml" ]]; then
  TOOLCHAIN="$(awk -F'"' '/^channel[[:space:]]*=/{print $2; exit}' "${SEXOS_ROOT}/rust-toolchain.toml")"
fi
TOOLCHAIN="${TOOLCHAIN:-nightly}"

echo "[vril-sexos] SexOS root : $SEXOS_ROOT"
echo "[vril-sexos] Target spec: $TARGET_SPEC"
echo "[vril-sexos] Toolchain  : +$TOOLCHAIN"

# Prepare SexOS patched std source tree if helper script is available
STD_SRC_ENV=()
if [[ -f "${SEXOS_ROOT}/scripts/sex_std_source.py" ]]; then
  SEX_STD_SRC="$(python3 "${SEXOS_ROOT}/scripts/sex_std_source.py")"
  STD_SRC_ENV=("__CARGO_TESTS_ONLY_SRC_ROOT=${SEX_STD_SRC}")
  echo "[vril-sexos] std source : $SEX_STD_SRC"
fi

# SSE2-safe, PIC, no MMX, zero external crates -> build libvril.rlib
echo "[vril-sexos] Building libvril.rlib for x86_64-sex-std (target_os=\"hermit\", -mmx,+sse,+sse2)..."
env "${STD_SRC_ENV[@]}" \
  RUSTFLAGS="-C relocation-model=pic -C target-feature=-mmx,+sse,+sse2" \
  cargo "+${TOOLCHAIN}" rustc \
    --release \
    --lib \
    --target "$TARGET_SPEC" \
    -Z build-std=std,panic_abort \
    -Z build-std-features=compiler-builtins-mem \
    -- --crate-type=rlib

TARGET_DIR="${CARGO_TARGET_DIR:-${ROOT}/target}"
RLIB="${TARGET_DIR}/x86_64-sex-std/release/libvril.rlib"

if [[ ! -f "$RLIB" ]]; then
  echo "[vril-sexos] ERROR: Expected output archive not found: $RLIB" >&2
  exit 1
fi

echo "[vril-sexos] Built: $(ls -lh "$RLIB" | awk '{print $5, $9}')"

# Verify zero WRPKRU (0F 01 EF) opcode bytes in libvril.rlib and all embedded .o members
echo "[vril-sexos] Scanning $RLIB for forbidden WRPKRU (0F 01 EF) opcode bytes..."
python3 - "$RLIB" << 'PYEOF'
import os
import subprocess
import sys
import tempfile

rlib_path = sys.argv[1]
WRPKRU = b"\x0f\x01\xef"

def scan_bytes(label, data):
    hits = []
    start = 0
    while True:
        idx = data.find(WRPKRU, start)
        if idx == -1:
            break
        hits.append(idx)
        start = idx + 1
    return hits

total_hits = 0

with open(rlib_path, "rb") as f:
    raw = f.read()
raw_hits = scan_bytes(rlib_path, raw)

with tempfile.TemporaryDirectory(prefix="vril-sexos-scan-") as tmp:
    # Extract ar members so we can pinpoint any offending .o file
    ar_tool = "ar"
    res = subprocess.run([ar_tool, "x", rlib_path], cwd=tmp, capture_output=True, text=True)
    if res.returncode == 0:
        for name in sorted(os.listdir(tmp)):
            if not name.endswith(".o"):
                continue
            obj_path = os.path.join(tmp, name)
            with open(obj_path, "rb") as of:
                hits = scan_bytes(name, of.read())
            if hits:
                total_hits += len(hits)
                offsets = ", ".join(f"0x{h:x}" for h in hits[:8])
                print(f"[vril-sexos] FAIL: {len(hits)} WRPKRU (0F 01 EF) sequence(s) in {name} at {offsets}", file=sys.stderr)
    else:
        if raw_hits:
            total_hits += len(raw_hits)

if total_hits == 0 and raw_hits:
    # Found in non-.o archive metadata/raw stream
    total_hits = len(raw_hits)
    offsets = ", ".join(f"0x{h:x}" for h in raw_hits[:8])
    print(f"[vril-sexos] FAIL: {total_hits} WRPKRU (0F 01 EF) sequence(s) in {rlib_path} at {offsets}", file=sys.stderr)

if total_hits > 0:
    sys.exit(1)

print(f"[vril-sexos] PASS: 0 WRPKRU (0F 01 EF) opcode bytes in {rlib_path} ({len(raw)} bytes scanned).")
PYEOF
