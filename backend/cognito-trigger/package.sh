#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-"$DIR/../../joy-inbox-cognito-trigger.zip"}"
test ! -e "$OUT" || rm -f "$OUT"
cd "$DIR"
npm install --omit=dev
zip -r "$OUT" index.js src package.json package-lock.json node_modules README.md
