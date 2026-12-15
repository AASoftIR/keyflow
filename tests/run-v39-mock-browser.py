"""Actual app modules in Chromium; native bridge, audio and persistence mocked to support restricted origins."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
root=Path(__file__).resolve().parents[1];app=root/'app'
files={f'app/{p.relative_to(app).as_posix()}':p.read_text() for p in app.rglob('*.js')}
files.update({
 '@tauri-apps/api/window': 'export function getCurrentWindow(){return {minimize:async()=>{},toggleMaximize:async()=>{},close:async()=>{},startDragging:async()=>{},startResizeDragging:async()=>{}}}',
 '@tauri-apps/api/core':'export async function invoke(){return {}}',
 'cuelume':'export const bind=()=>{};export const play=()=>{};export const setEnabled=()=>{};export const setTheme=()=>{};export const setVolume=()=>{};'
})
html=(app/'index.html').read_text()
html=html.replace('<link rel="stylesheet" href="/styles.css" />',f'<style>{(app/"styles.css").read_text()}</style>')
html=html.replace('<link rel="stylesheet" href="/studio.css" />',f'<style>{(app/"studio.css").read_text()}</style>')
html=html.replace('<script type="module" src="/main.js"></script>','')
polyfill=r'''() => {
 Object.defineProperty(window.crypto,'randomUUID',{configurable:true,value:()=> '12345678-1234-4567-89ab-'+Math.random().toString(16).slice(2).padEnd(12,'0').slice(0,12)});
 const values=new Map();
 Object.defineProperty(window,'localStorage',{configurable:true,value:{
  getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)
 }});
 const dataStores=new Map();
 Object.defineProperty(window,"IDBKeyRange",{configurable:true,value:{bound:(lower,upper)=>({lower,upper}),lowerBound:lower=>({lower})}});
 const meta=new Map();
 const request=(callback)=>{const req={result:null,error:null,onsuccess:null,onerror:null,transaction:null};queueMicrotask(()=>{
  try{req.result=callback();req.onsuccess?.({target:req});}catch(e){req.error=e;req.onerror?.({target:req});}
 });return req;};
 const makeStore=(name,tx)=>({
  indexNames:{contains:n=>meta.get(name)?.indexes.has(n)||false},
  createIndex(n){meta.get(name).indexes.add(n);},
  put(record){const key=record[meta.get(name).keyPath];const req=request(()=>{dataStores.get(name).set(key,structuredClone(record));return key});
   queueMicrotask(()=>queueMicrotask(()=>tx.oncomplete?.({target:tx})));return req;},
  delete(key){const req=request(()=>dataStores.get(name).delete(key));queueMicrotask(()=>queueMicrotask(()=>tx.oncomplete?.({target:tx})));return req;},
  get(key){return request(()=>structuredClone(dataStores.get(name).get(key)??null))},
  getAll(){return request(()=>[...dataStores.get(name).values()].map(x=>structuredClone(x)))},
  index(n){return {openCursor:(range)=>cursorRequest(name,tx,n,range)}},
  openCursor:()=>cursorRequest(name,tx)
 });
 const cursorRequest=(name,tx,indexName,range)=>{
  const req={result:null,onsuccess:null,onerror:null,transaction:tx};
  const entries=[...dataStores.get(name).values()].filter(x=>indexName!=="languageStartedAt"||x.language===range?.lower?.[0]).sort((a,b)=>(b.startedAt||0)-(a.startedAt||0));let index=0;
  const next=()=>queueMicrotask(()=>{const value=entries[index++];req.result=value?{value,continue:next,advance:n=>{index+=n-1;next();}}:null;req.onsuccess?.({target:req});});
  next();return req;
 };
 const db={
  objectStoreNames:{contains:name=>dataStores.has(name)},
  createObjectStore(name,{keyPath}={}){dataStores.set(name,new Map());meta.set(name,{keyPath:keyPath||'id',indexes:new Set()});return makeStore(name,{})},
  transaction(names,mode){const tx={oncomplete:null,onerror:null,onabort:null,abort(){tx.onabort?.({target:tx})},objectStore:name=>makeStore(name,tx)};return tx;},
  close(){}
 };
 Object.defineProperty(window,'indexedDB',{configurable:true,value:{open(){const req={result:db,onsuccess:null,onerror:null,onupgradeneeded:null,transaction:{objectStore:name=>makeStore(name,{})}};
  queueMicrotask(()=>{if(!dataStores.size)req.onupgradeneeded?.({target:req});req.onsuccess?.({target:req})});return req;}}});
 window.__keyflowFakeData=dataStores;
 window.__keyflowFakeLocal=values;
}'''
module_loader=r'''async files => {
 const urls=new Map(),inFlight=new Set();
 const make=id=>{
  if(urls.has(id))return urls.get(id);
  if(inFlight.has(id))throw Error('Circular blob dependency '+id);
  if(!(id in files))throw Error('Missing module '+id);
  inFlight.add(id);
  const src=files[id].replace(/(\bfrom\s*['"])([^'"]+)(['"])/g,(_match,pre,dep,post)=>{
   const target=dep.startsWith('.')?new URL(dep,'https://test.invalid/'+id).pathname.slice(1):dep;
   return pre+make(target)+post;
  });
  const url=URL.createObjectURL(new Blob([src],{type:'text/javascript'}));urls.set(id,url);inFlight.delete(id);return url;
 };
 await import(make('app/main.js'));
}'''

import json
report={};errors=[]
with sync_playwright() as p:
 b=p.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium') if Path(os.environ.get('CHROMIUM','/usr/bin/chromium')).exists() else None,args=['--no-sandbox','--disable-dev-shm-usage']);
 for lang in ['en','fa','de']:
  page=b.new_page(viewport={'width':1100,'height':750});page.on('pageerror',lambda e:errors.append(str(e)));page.set_content(html);page.evaluate(polyfill);page.evaluate(module_loader,files)
  page.locator('#setup-continue').wait_for(timeout=12000);page.locator('#setup-ui').select_option(lang);page.locator('#setup-practice').select_option(lang);page.locator('#setup-continue').click();page.locator('#typing-text .typing-glyph-layer').wait_for(timeout=12000);page.locator('#typing-text').click()
  text=page.locator('.typing-glyph-layer').text_content();units=page.evaluate("([text,lang])=>[...new Intl.Segmenter(lang,{granularity:'grapheme'}).segment(text)].flatMap(x=>lang==='fa'?x.segment.split(/([‌‍])/u).filter(Boolean):[x.segment])",[text,lang]);
  # Use one composition commit plus Chromium's native text insertion path.
  page.evaluate("""unit=>{const input=document.querySelector('.practice-input-sink');input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Process',isComposing:true,bubbles:true}));input.dispatchEvent(new CompositionEvent('compositionend',{data:unit,bubbles:true}));input.dispatchEvent(new InputEvent('input',{data:unit,inputType:'insertCompositionText',bubbles:true}));}""",units[0]);page.wait_for_timeout(55)
  for part in __import__('re').split(r'([\n\t])',''.join(units[1:])):
   if part in ('\n','\t'):page.keyboard.press('Enter' if part=='\n' else 'Tab')
   else:
    for i in range(0,len(part),12):page.keyboard.insert_text(part[i:i+12]);page.wait_for_timeout(15)
  print('status',lang,page.locator('#studio-completion-label').inner_text() if page.locator('#studio-completion-label').count() else 'no practice',page.locator('#m-errors').inner_text() if page.locator('#m-errors').count() else '',page.evaluate('document.activeElement.className'),errors,flush=True);page.locator('#finish-new').wait_for(timeout=4000)
  summary=page.evaluate("""()=>{const rows=[...window.__keyflowFakeData.get('sessions').values()];const s=rows.at(-1);return s&&{language:s.language,completed:s.completedChars,errors:s.summary.errors,renderDelay:s.renderDelay,events:s.events.length,firstErrors:s.events.filter(e=>!e.correct).slice(0,8)}}""");assert summary and summary['language']==lang and summary['completed']==len(units) and summary['errors']==0,(lang,summary,len(units));report[lang]=summary;print(lang,summary,flush=True)
  if lang=='en':
   page.keyboard.press('Escape');page.evaluate("""()=>{const store=window.__keyflowFakeData.get('sessions');const s=[...store.values()][0];const events=Array.from({length:1800},(_,i)=>({type:'key',key:'a',correct:true,t:i*160,index:i,interval:160,code:'KeyA'}));for(let i=0;i<1200;i++)store.set('bench-'+i,{...s,id:'bench-'+i,startedAt:Date.now()-i*60000,events,intervals:events.map(e=>e.interval),summary:{...s.summary,reliable:true,wpm:75,accuracy:99,durationMs:288000,typed:1800}});}""");page.locator('[data-route=progress]').click();page.wait_for_function('document.querySelector("#stats-load-ms")?.textContent.includes("ms to chart")',timeout=12000);report['stats']={'mockSessions':1200,'eventsEach':1800,'open':page.locator('#stats-load-ms').inner_text(),'rows':page.locator('[data-replay]').count()};assert report['stats']['rows']==48;print(report['stats'],flush=True);page.locator('#stats-older').click();page.wait_for_function('document.querySelector("#stats-load-ms")?.textContent.includes("ms to chart")');report['stats']['older']=page.locator('#stats-load-ms').inner_text()
   import time
   began=time.perf_counter();page.locator('[data-route=library]').click();page.locator('.text-card').first.wait_for(timeout=12000);report['library']={'firstCardsMs':round((time.perf_counter()-began)*1000),'cards':page.locator('.text-card').count()};assert report['library']['cards']==24
   page.wait_for_function('document.querySelector("#lib-history-status")?.textContent.startsWith("History:")',timeout=30000);report['library']['historyMs']=round((time.perf_counter()-began)*1000);report['library']['history']=page.locator('#lib-history-status').inner_text();page.locator('#lib-next').click();assert 'Page 2' in page.locator('#lib-page').inner_text();print(report['library'],flush=True)
  page.close()
 b.close()
report['pageErrors']=errors;print(json.dumps(report,indent=2));assert not errors,errors
if os.environ.get('KEYFLOW_REPORT'):Path(os.environ['KEYFLOW_REPORT']).write_text(json.dumps(report,indent=2))
