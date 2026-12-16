#!/usr/bin/env bash
set -euo pipefail
# Native runner is intentional: linuxdeploy is unreliable in a
# GitHub job container even after installing fuse2, because the
# container lacks the host's /dev/fuse/mount capabilities.
cargo tauri build -- --locked
