#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-"$DIR/../../joy-inbox-cognito-trigger.zip"}"
if [ -e "$OUT" ]; then
  printf 'Refusing to overwrite existing package: %s\n' "$OUT" >&2
  exit 1
fi
cd "$DIR"
npm install --omit=dev
zip -r "$OUT" index.js src package.json package-lock.json node_modules README.md
