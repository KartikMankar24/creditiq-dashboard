#!/usr/bin/env bash
# Headless screenshot helper for local QA.
# usage: bash tools/shot.sh <url-path> <out-name> [height]
set -e
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
URLPATH="${1:-/}"
OUT="${2:-shot}"
H="${3:-1500}"
PROFILE="/tmp/crcc-chrome"
rm -rf "$PROFILE"
"$CHROME" --headless=new --disable-gpu --no-sandbox \
  --virtual-time-budget=15000 --window-size=1600,"$H" \
  --screenshot="/tmp/crcc-shot/${OUT}.png" \
  --user-data-dir="$PROFILE" \
  "http://localhost:4321${URLPATH}" 2>/dev/null
cp "/tmp/crcc-shot/${OUT}.png" "./_${OUT}.png"
stat -c%s "./_${OUT}.png"
