#!/usr/bin/env bash
set -euo pipefail
node scripts/tauri-version-contract.mjs

rm -f src-tauri/Cargo.lock
cargo generate-lockfile --manifest-path src-tauri/Cargo.toml

check_pkg() {
  local pkg="$1" expected="$2"
  local line
  line="$(cargo tree --locked --manifest-path src-tauri/Cargo.toml -p "$pkg" --depth 0 | head -n1)"
  echo "$line"
  [[ "$line" == "$pkg v$expected"* ]] || {
    echo "::error::Resolved $pkg is not the tested $expected (got: $line)"
    exit 1
  }
}

check_pkg tauri 2.12.0
check_pkg tauri-runtime 2.12.0
check_pkg tauri-runtime-wry 2.12.0
check_pkg tauri-utils 2.10.0
check_pkg tauri-macros 2.7.0
check_pkg tauri-codegen 2.7.0
check_pkg tauri-build 2.7.0
cargo tree --locked --manifest-path src-tauri/Cargo.toml -p wry --depth 0 | grep -Eq '^wry v0\.57\.'
cargo tree --locked --manifest-path src-tauri/Cargo.toml -p tao --depth 0 | grep -Eq '^tao v0\.37\.'

cargo check --locked --manifest-path src-tauri/Cargo.toml
