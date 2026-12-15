"""Exercise the real workflow upload shell block without network or credentials."""
from pathlib import Path
import hashlib
import os
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
yml = (root / '.github/workflows/linux.yml').read_text()
step = yml.split('      - name: Upload AppImage to AASoft Serv00\n', 1)[1]
script = '\n'.join(line[10:] for line in step.split('        run: |\n', 1)[1].splitlines() if not line or line.startswith('          ')) + '\n'
assert 'curl' in script
assert 'success()' in step and "github.event_name == 'push'" in step
with tempfile.TemporaryDirectory() as tmp:
    folder = Path(tmp)
    (folder / 'release').mkdir()
    (folder / 'bin').mkdir()
    app = folder / 'release' / 'Keyflow_3.9.0_amd64.AppImage'
    sums = folder / 'release' / 'SHA256SUMS.txt'
    app.write_bytes(b'fixture only, not an actual binary')
    sums.write_text(f'{hashlib.sha256(app.read_bytes()).hexdigest()}  {app.name}\n')
    mock = folder / 'bin' / 'curl'
    mock.write_text("""#!/bin/bash
set -eu
file='' receipt=''
while (( $# )); do
  case "$1" in
    --output) receipt="$2"; shift ;;
    file=@*) file="${1#file=@}"; printf '%s\\n' "$1" >> "$UPLOAD_LOG" ;;
  esac
  shift
done
if [[ "${MOCK_CURL_EXIT:-0}" != 0 ]]; then exit "$MOCK_CURL_EXIT"; fi
hash=$(sha256sum "$file" | cut -d' ' -f1)
if [[ "${MOCK_BAD_HASH:-0}" == 1 ]]; then hash=wrong; fi
jq -n --arg hash "$hash" --arg name "$(basename "$file")" --arg repo "$GITHUB_REPOSITORY" --argjson size "$(stat -c %s "$file")" --argjson ok "${MOCK_OK:-true}" '{ok:$ok,artifact:{sha256:$hash,name:$name,repository:$repo,size:$size}}' > "$receipt"
""")
    mock.chmod(0o755)
    log = folder / 'uploads.log'
    env = dict(os.environ, PATH=str(folder / 'bin') + os.pathsep + os.environ['PATH'],
               SERV00_UPLOAD_TOKEN='test-only-token', SERV00_UPLOAD_URL='https://example.invalid/ci.php',
               GITHUB_REPOSITORY='example/keyflow', GITHUB_REF_NAME='main', GITHUB_SHA='test',
               GITHUB_RUN_ID='1', GITHUB_RUN_NUMBER='1', GITHUB_WORKFLOW='test', GITHUB_JOB='test', UPLOAD_LOG=str(log))
    def run(label, expected, calls, **overrides):
        log.unlink(missing_ok=True)
        result = subprocess.run(['bash', '-c', script], cwd=folder, env=env | overrides, capture_output=True, text=True)
        recorded = log.read_text().splitlines() if log.exists() else []
        assert (result.returncode == 0) == expected, (label, result.stdout, result.stderr)
        assert len(recorded) == calls, (label, recorded)
        if calls == 2:
            assert recorded == [f'file=@release/{app.name}', 'file=@release/SHA256SUMS.txt'], recorded
        print('PASS:', label)
    run('valid AppImage and checksum upload together', True, 2)
    run('missing secret fails before network request', False, 0, SERV00_UPLOAD_TOKEN='')
    run('failed transport produces failed step', False, 2, MOCK_CURL_EXIT='22')
    run('HTTP 200 but incorrect server hash fails', False, 2, MOCK_BAD_HASH='1')
    run('HTTP 200 but server reports failure', False, 2, MOCK_OK='false')
    app.write_bytes(b'corrupt fixture')
    run('checksum mismatch fails before network request', False, 0)
    app.unlink()
    run('missing AppImage fails before network request', False, 0)
    app.write_bytes(b'fixture only, not an actual binary')
    sums.unlink()
    run('missing checksum fails before network request', False, 0)
