#!/usr/bin/env bash
set -euo pipefail
npm run check
python3 tests/serv00-upload-smoke.py

python3 tests/circleci-delivery-smoke.py

python3 tests/circleci-collector-smoke.py
