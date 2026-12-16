"""Capture full available local diagnostics, excluding credentials and private environment."""
import os, sys, json, subprocess, pathlib, shutil
out=pathlib.Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True)
keys=['CIRCLE_PROJECT_USERNAME','CIRCLE_PROJECT_REPONAME','CIRCLE_SHA1','CIRCLE_BRANCH','CIRCLE_TAG','CIRCLE_BUILD_NUM','CIRCLE_BUILD_URL','CIRCLE_JOB','CIRCLE_WORKFLOW_ID','CIRCLE_WORKFLOW_JOB_ID','CIRCLE_PIPELINE_ID','KEYFLOW_PIPELINE_NUMBER']
(out/'run-metadata.json').write_text(json.dumps({k:os.getenv(k) for k in keys},indent=2))
with (out/'host-diagnostics.txt').open('w') as f:
 for cmd in [['uname','-a'],['cat','/etc/os-release'],['df','-h'],['free','-m'],['node','--version'],['npm','--version'],['rustc','--version'],['cargo','--version'],['git','rev-parse','HEAD'],['git','status','--short'],['pkg-config','--modversion','webkit2gtk-4.1'],['gst-inspect-1.0','--version']]:
  f.write('\n$ '+' '.join(cmd)+'\n'); f.flush()
  try: subprocess.run(cmd,stdout=f,stderr=subprocess.STDOUT,timeout=30,check=False)
  except Exception as e: f.write(str(e)+'\n')
# npm logs are useful when npm fails before the build command emits the detail.
for p in (pathlib.Path.home()/'.npm/_logs').glob('*.log'):
 dest=out/'npm';dest.mkdir(exist_ok=True);shutil.copyfile(p,dest/p.name)
# Defense in depth: known context secrets are never intentionally included in a diagnostic bundle.
secrets=[os.environ.get(k,'') for k in ['SERV00_UPLOAD_TOKEN','SERV00_UPLOAD_URL','CI_RELEASE_GITHUB_TOKEN','CIRCLE_TOKEN','GH_TOKEN','GITHUB_TOKEN']]
for p in out.rglob('*'):
 if p.is_file():
  b=p.read_bytes(); clean=b
  for secret in secrets:
   if secret:clean=clean.replace(secret.encode(),b'[REDACTED]')
  if clean!=b:p.write_bytes(clean)
