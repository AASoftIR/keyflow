#!/usr/bin/env bash
set -uo pipefail
logdir=${KEYFLOW_CI_LOG_DIR:-$HOME/keyflow-ci-logs}
mkdir -p "$logdir"
python3 scripts/circleci/diagnostics.py "$logdir" || echo 'Warning: some diagnostics could not be captured'
# Build log, selected test reports and host diagnostics (no environment dump).
archive=$(mktemp -d)/"keyflow-failed-${CIRCLE_BUILD_NUM:-local}.tar.gz"
tar -czf "$archive" -C "$logdir" . || exit 1
(cd "$(dirname "$archive")"; sha256sum "$(basename "$archive")" > "$(basename "$archive").sha256")
bash scripts/circleci/serv00.sh "$archive" "${archive}.sha256"
rc=$?
rm -rf "$(dirname "$archive")"
exit "$rc"
