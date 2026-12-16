"""Test the real delivery scripts with mocked network tools. Never use real credentials."""
from pathlib import Path
import hashlib,json,os,shutil,subprocess,tempfile
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
 p=Path(tmp);(p/'bin').mkdir();(p/'release').mkdir();(p/'scripts').mkdir()
 shutil.copytree(root/'scripts/circleci',p/'scripts/circleci');shutil.copy(root/'package.json',p/'package.json')
 app=p/'release/Keyflow_fixture.AppImage';sums=p/'release/SHA256SUMS.txt';app.write_bytes(b'test artifact only');sums.write_text(f'{hashlib.sha256(app.read_bytes()).hexdigest()}  {app.name}\n')
 def mock(name,source):
  f=p/'bin'/name;f.write_text(source);f.chmod(0o755)
 mock('curl','''#!/usr/bin/env bash
set -eu
f= receipt=
while (($#)); do case "$1" in --output) receipt=$2;shift;; file=@*) f=${1#file=@};; esac;shift;done
printf '%s\\n' "$(basename "$f")" >> "$MOCK_SERV_LOG"
if [[ ${MOCK_SERV_FAIL:-0} == 1 ]]; then exit 22;fi
hash=$(sha256sum "$f"|cut -d' ' -f1)
if [[ ${MOCK_BAD_HASH:-0} == 1 ]];then hash=wrong;fi
jq -n --arg name "$(basename "$f")" --arg hash "$hash" --arg repo "$CIRCLE_PROJECT_USERNAME/$CIRCLE_PROJECT_REPONAME" --argjson size "$(stat -c %s "$f")" '{ok:true,artifact:{name:$name,sha256:$hash,repository:$repo,size:$size}}' > "$receipt"
''')
 mock('gh','''#!/usr/bin/env bash
set -eu
printf '%s\\n' "$*" >> "$MOCK_GH_LOG"
[[ ${GH_TOKEN:-} == test-github-token ]] || exit 9
if [[ ${MOCK_GH_FAIL:-0} == 1 ]];then exit 12;fi
case "$2" in
view)
 if [[ "$*" == *'--json isDraft'* ]];then echo true
 elif [[ "$*" == *'--json assets'* ]];then jq -n --arg n 'Keyflow_fixture.AppImage' --argjson a "$(stat -c %s release/Keyflow_fixture.AppImage)" --argjson b "$(stat -c %s release/SHA256SUMS.txt)" '[{name:$n,size:$a},{name:"SHA256SUMS.txt",size:$b}]'
 else exit 1;fi;;
create|upload|edit) exit 0;;
*) exit 1;; esac
''')
 env=dict(os.environ,PATH=str(p/'bin')+os.pathsep+os.environ['PATH'],SERV00_UPLOAD_URL='https://example.invalid/ci.php?api=old',SERV00_UPLOAD_TOKEN='test-serv-token',CI_RELEASE_GITHUB_TOKEN='test-github-token',CIRCLE_PROJECT_USERNAME='example',CIRCLE_PROJECT_REPONAME='keyflow',CIRCLE_SHA1='a'*40,CIRCLE_BRANCH='main',CIRCLE_BUILD_NUM='42',CIRCLE_WORKFLOW_ID='fixture',CIRCLE_JOB='appimage',MOCK_SERV_LOG=str(p/'serv.log'),MOCK_GH_LOG=str(p/'gh.log'),CI_DELIVERY_ENABLED='true')
 def run(label,expect_serv,expect_gh,**kw):
  for n in ['serv.log','gh.log']:(p/n).unlink(missing_ok=True)
  r=subprocess.run(['bash','scripts/circleci/deliver.sh'],cwd=p,env=env|kw,capture_output=True,text=True,timeout=20)
  assert r.returncode==0,(label,r.stdout,r.stderr)
  serv=(p/'serv.log').read_text().splitlines() if (p/'serv.log').exists() else []
  gh=(p/'gh.log').read_text() if (p/'gh.log').exists() else ''
  assert bool(serv)==expect_serv and bool(gh)==expect_gh,(label,serv,gh,r.stdout,r.stderr)
  if expect_serv:assert serv==[app.name,sums.name],serv
  if expect_gh and not kw.get('MOCK_GH_FAIL'):
   assert 'upload ' in gh and f'release/{app.name} release/{sums.name}' in gh and 'edit ' in gh,gh
  print('PASS:',label,r.stdout.strip().splitlines()[-1]);return r
 run('both destinations receive identical staged files',True,True)
 assert 'Serv00=0 GitHub Releases=0' in run('independent successful receipts',True,True).stdout
 assert 'Serv00=1 GitHub Releases=0' in run('Serv00 failure does not suppress GitHub or fail build',True,True,MOCK_SERV_FAIL='1').stdout
 assert 'Serv00=0 GitHub Releases=12' in run('GitHub failure does not suppress Serv00 or fail build',True,True,MOCK_GH_FAIL='1').stdout
 assert 'Serv00=1 GitHub Releases=0' in run('wrong Serv00 checksum rejected',True,True,MOCK_BAD_HASH='1').stdout
 run('missing Serv00 credential still attempts GitHub',False,True,SERV00_UPLOAD_TOKEN='')
 run('missing GitHub credential still attempts Serv00',True,False,CI_RELEASE_GITHUB_TOKEN='')
 run('dry run disables delivery',False,False,CI_DELIVERY_ENABLED='false')
 app.write_bytes(b'corrupt');run('corrupted staged artifact blocks both',False,False)
 # Failure path: no GitHub invocation, preserve nontruncated log and redact known credentials.
 (p/'serv.log').unlink(missing_ok=True);(p/'gh.log').unlink(missing_ok=True)
 logs=p/'logs';logs.mkdir();(logs/'build.log').write_text('first\n'+('diagnostic line\n'*5000)+'last\ntest-serv-token\n')
 # Copy uploaded archives from fake curl for validation before cleanup.
 curl=p/'bin/curl';src=curl.read_text().replace('printf \'%s\\n\' "$(basename "$f")" >> "$MOCK_SERV_LOG"','printf \'%s\\n\' "$(basename "$f")" >> "$MOCK_SERV_LOG"\ncp "$f" "$MOCK_CAPTURE/$(basename "$f")"');curl.write_text(src)
 captures=p/'captures';captures.mkdir();r=subprocess.run(['bash','scripts/circleci/failure.sh'],cwd=p,env=env|{'KEYFLOW_CI_LOG_DIR':str(logs),'MOCK_CAPTURE':str(captures),'HOME':str(p)},capture_output=True,text=True,timeout=40)
 assert r.returncode==0,(r.stdout,r.stderr);assert not (p/'gh.log').exists()
 import tarfile
 with tarfile.open(next(captures.glob('*.tar.gz'))) as t:
  content=t.extractfile('./build.log').read().decode();assert content.count('diagnostic line')==5000 and content.startswith('first') and 'last' in content and 'test-serv-token' not in content
  assert json.load(t.extractfile('./run-metadata.json'))['CIRCLE_BUILD_NUM']=='42'
 print('PASS: complete failed-build log and metadata uploaded only to Serv00; known secret redacted')
