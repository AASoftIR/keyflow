#!/usr/bin/env bash
set -euo pipefail
rm -rf node_modules
npm install --no-audit --no-fund
if npm ls @tauri-apps/cli --depth=0 >/dev/null 2>&1; then
  echo "::error::@tauri-apps/cli must not be installed from npm."
  exit 1
fi
