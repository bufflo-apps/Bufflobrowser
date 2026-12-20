#!/usr/bin/env bash
# Quick test run without packaging an AppImage.
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d node_modules/electron ]; then
  npm install
fi
exec npx electron . "$@"
