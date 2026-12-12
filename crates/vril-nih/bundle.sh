#!/bin/bash
# Builds the plugin and wraps the dylib as macOS .clap and .vst3 bundles in target/bundled.
# (nih_plug_xtask looks for the outermost Cargo.toml, which is the parent crate here, so this
# small script does the same job.)
set -euo pipefail
cd "$(dirname "$0")"
LIB=${LIB:-vril_nih}
NAME=${NAME:-"VRIL"}
ID=${ID:-org.xirtus.vril.nih}
cargo build --release --lib
TARGET=$(cargo metadata --format-version 1 --no-deps | python3 -c 'import json,sys;print(json.load(sys.stdin)["target_directory"])')
case "$(uname)" in
  Darwin) DYLIB="$TARGET/release/lib$LIB.dylib" ;;
  Linux) DYLIB="$TARGET/release/lib$LIB.so" ;;
  *) DYLIB="$TARGET/release/$LIB.dll" ;;
esac
OUT="$TARGET/bundled"
mkdir -p "$OUT"
for EXT in clap vst3; do
  if [ "$(uname)" = Darwin ]; then
    B="$OUT/$NAME.$EXT"
    rm -rf "$B"
    mkdir -p "$B/Contents/MacOS"
    cp "$DYLIB" "$B/Contents/MacOS/$NAME"
    printf 'BNDL????' > "$B/Contents/PkgInfo"
    cat > "$B/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>$NAME</string>
<key>CFBundleIdentifier</key><string>$ID</string>
<key>CFBundleName</key><string>$NAME</string>
<key>CFBundlePackageType</key><string>BNDL</string>
<key>CFBundleSignature</key><string>????</string>
<key>CFBundleVersion</key><string>0.1.0</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
</dict></plist>
PLIST
    codesign --force --sign - "$B" >/dev/null 2>&1 || true
  elif [ "$EXT" = clap ]; then
    cp "$DYLIB" "$OUT/$NAME.clap"
  else
    mkdir -p "$OUT/$NAME.vst3/Contents/x86_64-linux"
    cp "$DYLIB" "$OUT/$NAME.vst3/Contents/x86_64-linux/$NAME.so"
  fi
  echo "$OUT/$NAME.$EXT"
done
