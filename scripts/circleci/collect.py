"""CircleCI API v2 workflow/job details and v1.1 step output, when exposed.
No secrets forwarded to presigned log URLs. Missing output is explicitly recorded.
"""
import json, os, pathlib, sys, urllib.request, urllib.parse, re
out=pathlib.Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True)
notes=[]; token=os.getenv('CIRCLE_TOKEN',''); base='https://circleci.com/api/'
secrets=[v for k in ['CIRCLE_TOKEN','SERV00_UPLOAD_TOKEN','CI_RELEASE_GITHUB_TOKEN'] if (v:=os.getenv(k))]
def scrub(data):
 if isinstance(data,dict):return {k:('[presigned URL omitted]' if k=='output_url' and v else scrub(v)) for k,v in data.items()}
 if isinstance(data,list):return [scrub(v) for v in data]
 if isinstance(data,str):
  for s in secrets:data=data.replace(s,'[REDACTED]')
 return data
def write(name,obj): (out/name).write_text(json.dumps(scrub(obj),ensure_ascii=False,indent=2))
def get(url,auth=True):
 if urllib.parse.urlsplit(url).scheme!='https':raise ValueError('non-HTTPS URL rejected')
 req=urllib.request.Request(url,headers={'Circle-Token':token} if auth and token else {})
 with urllib.request.urlopen(req,timeout=60) as r:return json.load(r)
if not token:notes.append('CIRCLE_TOKEN not available in existing context; authenticated CircleCI logs cannot be guaranteed. Public endpoints attempted.')
try:
 workflow=os.environ['CIRCLE_WORKFLOW_ID']; owner=os.environ['CIRCLE_PROJECT_USERNAME']; repo=os.environ['CIRCLE_PROJECT_REPONAME']
 slug=f'gh/{urllib.parse.quote(owner,safe="")}/{urllib.parse.quote(repo,safe="")}'
 jobs=[];cursor=None;page=0;seen=set()
 while True:
  data=get(base+f'v2/workflow/{workflow}/job'+('?' + urllib.parse.urlencode({'page-token':cursor}) if cursor else ''))
  write(f'workflow-jobs-{page}.json',data);jobs.extend(data.get('items',[]));cursor=data.get('next_page_token');page+=1
  if not cursor:break
  if cursor in seen:raise RuntimeError('Repeated API cursor')
  seen.add(cursor)
 if not any(job.get('name')=='appimage' and job.get('status')!='success' for job in jobs):notes.append('No failed appimage job found in the workflow response; no step output available.')
 for job in jobs:
  if job.get('name')!='appimage' or job.get('status')=='success':continue
  num=job.get('job_number');
  if not num:notes.append('Job never allocated a job number; no step output exposed.');continue
  try:write(f'job-{num}-v2.json',get(base+f'v2/project/{slug}/job/{num}'))
  except Exception as e:notes.append(f'Job {num}: v2 detail unavailable ({type(e).__name__})')
  try:
   build=get(base+f'v1.1/project/github/{urllib.parse.quote(owner,safe="")}/{urllib.parse.quote(repo,safe="")}/{num}')
   write(f'job-{num}-steps.json',build)
   for i,step in enumerate(build.get('steps',[])):
    for j,action in enumerate(step.get('actions',[])):
     url=action.get('output_url');name=f'job-{num}-step-{i}-action-{j}'
     if not url:notes.append(f'{name}: no output URL exposed');continue
     try:
      data=get(url,auth=False);write(name+'.json',data)
      if isinstance(data,list):(out/(name+'.txt')).write_text(''.join(scrub(str(x.get('message',''))) for x in data if isinstance(x,dict)))
     except Exception as e:notes.append(f'{name}: console output unavailable ({type(e).__name__})')
  except Exception as e:notes.append(f'Job {num}: v1.1 step API unavailable ({type(e).__name__})')
except Exception as e:notes.append(f'Workflow/job enumeration unavailable ({type(e).__name__})')
notes.append('CircleCI does not expose host-internal runner logs, configuration compilation failures before jobs exist, or logs lost before recording. A canceled entire workflow or failed collector may prevent this job from starting.')
(out/'collection-limitations.txt').write_text('\n'.join(notes)+'\n')
print('\n'.join(notes))
