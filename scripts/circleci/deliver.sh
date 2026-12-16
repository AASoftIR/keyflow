#!/usr/bin/env bash
# Build success remains success even if either transport fails.
set -uo pipefail
if [[ ${CI_DELIVERY_ENABLED:-true} != true ]]; then echo 'Delivery disabled for validation run'; exit 0; fi
shopt -s nullglob
images=(release/*.AppImage)
if (( ${#images[@]} != 1 )) || [[ ! -s release/SHA256SUMS.txt ]] || ! (cd release && sha256sum --check SHA256SUMS.txt); then
  echo 'WARNING: Delivery blocked because staged files are absent or corrupt'; exit 0
fi
files=("${images[0]}" release/SHA256SUMS.txt)
# Attempt both separately. A failed upload never suppresses the other.
serv=0; gitstatus=0
timeout --kill-after=30s 20m bash scripts/circleci/serv00.sh "${files[@]}" & serv_pid=$!
timeout --kill-after=30s 20m bash scripts/circleci/github-release.sh "${files[@]}" & github_pid=$!
wait "$serv_pid" || serv=$?
wait "$github_pid" || gitstatus=$?
printf '\nDelivery result (0=success): Serv00=%s GitHub Releases=%s\n' "$serv" "$gitstatus"
if ((serv||gitstatus)); then echo 'WARNING: Build succeeded but one or more destinations failed. See delivery step output.'; fi
exit 0
