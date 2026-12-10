#!/usr/bin/env bash
# Exports PNG icons from design/icon/lumet-icon.svg using Edge headless (ships with Windows; no extra dependency).
# Run from WSL: bash scripts/export-icons.sh
set -euo pipefail
cd "$(dirname "$0")/.."
EDGE="/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
[ -x "$EDGE" ] || EDGE="/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe"
WIN_ROOT="D:/development/Lumet"
TMP="design/icon/.tmp"; mkdir -p "$TMP" public/icons
render() { # size outfile
  cat > "$TMP/r-$1.html" <<HTML
<!doctype html><html><body style="margin:0"><img src="file:///$WIN_ROOT/design/icon/lumet-icon.svg" width="$1" height="$1" style="display:block"></body></html>
HTML
  "$EDGE" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size="$1,$1" --screenshot="${WIN_ROOT//\//\\}\\public\\icons\\$2" \
    "file:///$WIN_ROOT/$TMP/r-$1.html" >/dev/null 2>&1
}
render 180 apple-touch-icon.png
render 192 icon-192.png
render 512 icon-512.png
cp public/icons/icon-512.png public/icons/icon-maskable-512.png
cp design/icon/lumet-icon.svg public/icons/icon.svg
rm -rf "$TMP"
