#!/usr/bin/env bash
set -euo pipefail
# A separate VM can collect CircleCI-side logs even if the build runner never starts.
export KEYFLOW_CI_LOG_DIR=$(mktemp -d)
trap 'rm -rf "$KEYFLOW_CI_LOG_DIR"' EXIT
python3 scripts/circleci/collect.py "$KEYFLOW_CI_LOG_DIR"
bash scripts/circleci/failure.sh
