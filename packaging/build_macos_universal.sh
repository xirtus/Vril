#!/usr/bin/env bash
# One-command local macOS Universal builder for VRIL:
#   - Universal VRIL.clap (arm64 + x86_64 via lipo + ad-hoc codesign) -> out/VRIL.clap
#   - Universal vril-cli  (arm64 + x86_64 via lipo)                   -> out/vril-cli
#   - WASM AudioWorklet   (wasm32-unknown-unknown)                    -> docs/vril-studio/volt_rt.wasm
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VER="${VRIL_VERSION:-$(awk -F'"' '/^version[[:space:]]*=/{print $2; exit}' Cargo.toml)}"
VER="${VER:-0.1.0}"

ensure_target() {
  local t="$1"
  if ! rustup target list --installed | grep -qx "$t"; then
    echo "[vril] installing rust target: $t"
    rustup target add "$t"
  fi
}

echo "[vril] Building VRIL v${VER} (macOS Universal + WASM)..."
ensure_target aarch64-apple-darwin
ensure_target x86_64-apple-darwin
ensure_target wasm32-unknown-unknown

export RUSTFLAGS="${RUSTFLAGS:--D warnings}"

echo "[vril] Compiling vril-clap (aarch64-apple-darwin & x86_64-apple-darwin)..."
cargo build --manifest-path crates/vril-clap/Cargo.toml --release --target aarch64-apple-darwin
cargo build --manifest-path crates/vril-clap/Cargo.toml --release --target x86_64-apple-darwin

echo "[vril] Compiling vril-cli (aarch64-apple-darwin & x86_64-apple-darwin)..."
cargo build --release --bin vril-cli --target aarch64-apple-darwin
cargo build --release --bin vril-cli --target x86_64-apple-darwin

echo "[vril] Compiling WASM AudioWorklet (wasm32-unknown-unknown)..."
cargo build --release --lib --target wasm32-unknown-unknown

# 1. Universal VRIL.clap bundle
rm -rf out/VRIL.clap
mkdir -p out/VRIL.clap/Contents/MacOS

lipo -create \
  crates/vril-clap/target/aarch64-apple-darwin/release/libvril_clap.dylib \
  crates/vril-clap/target/x86_64-apple-darwin/release/libvril_clap.dylib \
  -output out/VRIL.clap/Contents/MacOS/VRIL

cat << EOF > out/VRIL.clap/Contents/Info.plist
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>English</string>
  <key>CFBundleExecutable</key><string>VRIL</string>
  <key>CFBundleIdentifier</key><string>org.xirtus.vril.clap</string>
  <key>CFBundleName</key><string>VRIL Modular FX &amp; Neural Amp Engine</string>
  <key>CFBundlePackageType</key><string>BNDL</string>
  <key>CFBundleShortVersionString</key><string>${VER}</string>
  <key>CFBundleSignature</key><string>????</string>
  <key>CFBundleVersion</key><string>${VER}</string>
</dict>
</plist>
EOF
printf 'BNDL????' > out/VRIL.clap/Contents/PkgInfo
codesign --force --deep --sign - out/VRIL.clap

# 2. Universal vril-cli binary
lipo -create \
  target/aarch64-apple-darwin/release/vril-cli \
  target/x86_64-apple-darwin/release/vril-cli \
  -output out/vril-cli
chmod +x out/vril-cli

# 3. WASM AudioWorklet
mkdir -p docs/vril-studio
cp target/wasm32-unknown-unknown/release/vril.wasm docs/vril-studio/volt_rt.wasm

echo ""
echo "[vril] Build complete:"
echo "  CLAP: $(lipo -info out/VRIL.clap/Contents/MacOS/VRIL)"
echo "  CLI:  $(lipo -info out/vril-cli)"
echo "  WASM: $(ls -lh docs/vril-studio/volt_rt.wasm | awk '{print $5, $9}')"
echo ""
echo "Install CLAP plugin locally with:"
echo "  cp -R out/VRIL.clap ~/Library/Audio/Plug-Ins/CLAP/"
