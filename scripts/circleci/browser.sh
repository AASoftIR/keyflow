#!/usr/bin/env bash
set -euo pipefail
python3 -m venv "$HOME/.keyflow-ci/playwright"
source "$HOME/.keyflow-ci/playwright/bin/activate"
python3 -m pip install 'playwright==1.56.0'
python3 -m playwright install --with-deps chromium
python3 tests/run-highlight-browser.py
python3 tests/run-practice-2.7-browser.py
python3 tests/run-arena-browser.py
python3 tests/run-v39-mock-browser.py
python3 tests/run-v39-reflow.py . after
python3 tests/run-v39-reflow.py . after en
python3 tests/run-v39-reflow.py . after mixed
python3 tests/run-v39-public-browser.py
python3 tests/run-v41-reading-browser.py
KEYFLOW_SHORT_POOL=1 python3 tests/run-v41-reading-browser.py
KEYFLOW_UI_FONT="Noto Sans Arabic" python3 tests/run-v41-reading-browser.py
KEYFLOW_UI_FONT="Noto Sans Arabic" KEYFLOW_SHORT_POOL=1 python3 tests/run-v41-reading-browser.py

python3 tests/run-v42-library-batch-browser.py
