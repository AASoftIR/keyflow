#!/usr/bin/env bash
set -euo pipefail
cat /etc/os-release
node --version
npm --version
rustc --version
cargo --version
cargo tauri --version
pkg-config --modversion webkit2gtk-4.1
gst-inspect-1.0 --version
gst-inspect-1.0 appsrc >/dev/null
gst-inspect-1.0 autoaudiosink >/dev/null
if gst-inspect-1.0 pulsesink >/dev/null 2>&1; then
  echo "GStreamer output: pulsesink"
elif gst-inspect-1.0 alsasink >/dev/null 2>&1; then
  echo "GStreamer output: alsasink"
else
  echo "::error::No GStreamer audio sink is available on the build host."
  exit 1
fi
node -e 'const m=process.versions.node.split(".")[0]; if (m !== "22") throw new Error(`Expected Node 22 LTS, got ${process.versions.node}`)'
