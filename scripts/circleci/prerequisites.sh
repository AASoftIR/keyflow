#!/usr/bin/env bash
set -euo pipefail
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  build-essential curl wget file jq pkg-config fonts-noto-core python3-pip python3-venv ca-certificates \
  libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf xdg-utils \
  libfuse2 \
  gstreamer1.0-tools gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
  gstreamer1.0-pulseaudio gstreamer1.0-alsa

# Regression guard: AppImage packaging must run on the host VM, not
# inside a job-level Docker container where linuxdeploy loses the
# kernel/device capabilities it needs.
if [[ -f /.dockerenv ]]; then
  echo "::error::AppImage packaging is running inside Docker. Use the CircleCI machine executor."
  exit 1
fi
