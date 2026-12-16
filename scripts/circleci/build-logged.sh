#!/usr/bin/env bash
set -euo pipefail
logdir=${KEYFLOW_CI_LOG_DIR:-$HOME/keyflow-ci-logs}
mkdir -p "$logdir"
# Child build and dependency scripts do not need delivery credentials.
set +e
env -u SERV00_UPLOAD_TOKEN -u SERV00_UPLOAD_URL -u CI_RELEASE_GITHUB_TOKEN -u CIRCLE_TOKEN -u GH_TOKEN -u GITHUB_TOKEN bash scripts/circleci/build.sh 2>&1 | tee "$logdir/build.log"
status=("${PIPESTATUS[@]}")
set -e
printf '%s\n' "${status[0]}" > "$logdir/build-exit-code.txt"
if (( status[0] != 0 )); then exit "${status[0]}"; fi
exit "${status[1]}"
