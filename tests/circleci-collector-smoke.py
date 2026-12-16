"""Fixture-driven CircleCI API collector test; no real network."""
import io,json,os,pathlib,runpy,sys,tempfile,unittest.mock as mock,urllib.request
root=pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
 out=pathlib.Path(tmp);calls=[]
 def fake(req,timeout):
  url=req.full_url;headers=dict(req.header_items());calls.append((url,headers))
  if '/workflow/' in url:
   obj={'items':[{'name':'appimage','status':'failed','job_number':77}], 'next_page_token':None}
  elif '/v2/project/' in url:obj={'number':77,'status':'failed','executor':{'type':'machine'}}
  elif '/v1.1/project/' in url:obj={'steps':[{'name':'Spin up environment','actions':[{'output_url':'https://log.example.invalid/presigned?secret=signed','has_output':True},{'name':'unavailable'}]}]}
  else:obj=[{'message':'begin\n'},{'message':'full diagnostic\n'*5000},{'message':'end\n'}]
  return io.BytesIO(json.dumps(obj).encode())
 with mock.patch.dict(os.environ,{'CIRCLE_TOKEN':'fixture-token','CIRCLE_WORKFLOW_ID':'fixture-workflow','CIRCLE_PROJECT_USERNAME':'example','CIRCLE_PROJECT_REPONAME':'keyflow'}),mock.patch.object(sys,'argv',['collect.py',tmp]),mock.patch.object(urllib.request,'urlopen',fake):runpy.run_path(str(root/'scripts/circleci/collect.py'),run_name='__main__')
 assert (out/'job-77-step-0-action-0.txt').read_text().count('full diagnostic')==5000
 assert 'signed' not in (out/'job-77-steps.json').read_text().replace('presigned','')
 assert 'no output URL' in (out/'collection-limitations.txt').read_text()
 assert all(not any(k.lower()=='circle-token' for k in h) for u,h in calls if 'log.example.invalid' in u)
 assert all(any(k.lower()=='circle-token' for k in h) for u,h in calls if 'circleci.com' in u)
 print('PASS: separate collector saves full exposed step output, reports missing logs and never sends CircleCI token to presigned URL')
