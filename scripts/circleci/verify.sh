#!/usr/bin/env bash
set -euo pipefail
test -n "$(find release -maxdepth 1 -name '*.AppImage' -print -quit)"
if find src-tauri/target/release/bundle -type f \( -name '*.deb' -o -name '*.rpm' \) | grep -q .; then
  echo "::error::Keyflow must emit AppImage only; deb/rpm are forbidden."
  exit 1
fi
