#!/usr/bin/env bash
set -euo pipefail
rm -rf release
mkdir -p release
mapfile -t IMAGES < <(find src-tauri/target/release/bundle/appimage -maxdepth 1 -type f -name '*.AppImage' -print | sort)
if (( ${#IMAGES[@]} != 1 )); then
  echo "::error::Expected exactly one AppImage, found ${#IMAGES[@]}"
  printf '%s\n' "${IMAGES[@]:-}"
  exit 1
fi

IMAGE="${IMAGES[0]}"
chmod +x "$IMAGE"
file "$IMAGE"

# Validate the image itself without starting the GUI. This catches a
# corrupt/incomplete AppImage before it reaches Serv00.
rm -rf .appimage-smoke
mkdir .appimage-smoke
(
  cd .appimage-smoke
  "$KEYFLOW_ROOT/$IMAGE" --appimage-extract >/dev/null
  test -x squashfs-root/AppRun
  test -d squashfs-root/usr/bin
  bash "$KEYFLOW_ROOT/scripts/appimage-runtime-audit.sh" squashfs-root
)
rm -rf .appimage-smoke

cp "$IMAGE" release/
(cd release && sha256sum *.AppImage > SHA256SUMS.txt)
ls -lh release
cat release/SHA256SUMS.txt
