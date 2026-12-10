#!/usr/bin/env bash
# Real-browser tests (Edge on Windows, driven from WSL). Unit tests cannot cover IndexedDB or the real UI.
#   bash scripts/browser-test.sh smoke   # IndexedDB contract + v1->v2 upgrade
#   bash scripts/browser-test.sh e2e     # drives the whole UI with synthetic data in a throwaway browser profile
#   bash scripts/browser-test.sh viewonly  # view-only mode, against a fake cloud
#   bash scripts/browser-test.sh connect   # ordinary connect + restore: the app must restart, not freeze
#   bash scripts/browser-test.sh cancel    # failed sign-in, then closing the panel
#   bash scripts/browser-test.sh expected | tabs | colors  # expected expenses, statement tabs, home split and colours
# Exit code 1 if any line starts with FAIL. Uses ports 5173 (vite) and 5174 (result collector).
set -uo pipefail
cd "$(dirname "$0")/.."
PAGE="${1:-e2e}"
OUT="$(mktemp -d)/result.txt"
EDGE="/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
PROFILE='D:\lumet-browser-test-profile'

pid_on() { ss -ltnp 2>/dev/null | awk -v p=":$1" '$4 ~ p"$" {match($0,/pid=[0-9]+/); print substr($0,RSTART+4,RLENGTH-4)}' | head -1; }
stop_port() { local p; p="$(pid_on "$1")"; [ -n "$p" ] && kill "$p" 2>/dev/null; return 0; }
cleanup() {
  stop_port 5173; stop_port 5174
  powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { \$_.CommandLine -like '*lumet-browser-test-profile*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 1; Remove-Item -Recurse -Force '$PROFILE' -ErrorAction SilentlyContinue" >/dev/null 2>&1
}
trap cleanup EXIT

(pnpm exec vite --host 0.0.0.0 --port 5173 --strictPort >/dev/null 2>&1 &)
(node tests/browser/logger.mjs "$OUT" >/dev/null 2>&1 &)
sleep 4
(timeout 90 "$EDGE" --headless=new --disable-gpu --window-size=500,1000 --user-data-dir="$PROFILE" "http://localhost:5173/tests/browser/$PAGE.html" >/dev/null 2>&1 &)
for _ in $(seq 1 80); do
  sleep 1
  if [ "$PAGE" = "smoke" ]; then grep -q 'database version' "$OUT" 2>/dev/null && break; else grep -q '^DONE' "$OUT" 2>/dev/null && break; fi
done
cat "$OUT"
if grep -q '^FAIL' "$OUT" || ! grep -qE '^PASS' "$OUT"; then echo "RESULT: FAILED"; exit 1; fi
echo "RESULT: ok ($(grep -c '^PASS' "$OUT") passed)"
