#!/usr/bin/env bash
set -euo pipefail
export KEYFLOW_ROOT="$PWD"
export PATH="$HOME/.keyflow-ci/node/bin:$HOME/.cargo/bin:$PATH"
run_stage() { printf '\n=== %s | %s ===\n' "$1" "$(date -u +%FT%TZ)"; bash "scripts/circleci/$1.sh"; }
run_stage prerequisites
if [[ $(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true) != 22 ]]; then
  tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
  curl -fsS --retry 3 https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt -o "$tmp/SHASUMS256.txt"
  name=$(awk '$2 ~ /^node-v22\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz$/ {print $2;exit}' "$tmp/SHASUMS256.txt")
  [[ -n $name ]]
  curl -fsS --retry 3 "https://nodejs.org/dist/latest-v22.x/$name" -o "$tmp/$name"
  (cd "$tmp"; grep -F "  $name" SHASUMS256.txt | sha256sum -c -)
  mkdir -p "$HOME/.keyflow-ci/node"
  tar -xJf "$tmp/$name" --strip-components=1 -C "$HOME/.keyflow-ci/node"
fi
if ! command -v rustup >/dev/null; then
  curl -fsS --retry 3 https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
fi
rustup toolchain install stable --profile minimal
rustup default stable
cargo install tauri-cli --version 2.12.0 --locked
run_stage versions
run_stage frontend
run_stage checks
run_stage browser
run_stage rust-check
run_stage compile
run_stage stage
run_stage verify
