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
 const values=new Map([["keyflow.settings",JSON.stringify({settingsSchema:17,onboardingDone:true})]]);
 Object.defineProperty(window,'localStorage',{configurable:true,value:{
  getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)
 }});
 const dataStores=new Map();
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
  index(n){return {openCursor:()=>cursorRequest(name,tx)}},
  openCursor:()=>cursorRequest(name,tx)
 });
 const cursorRequest=(name,tx)=>{
  const req={result:null,onsuccess:null,onerror:null,transaction:tx};
  const entries=[...dataStores.get(name).values()].reverse();let index=0;
  const next=()=>queueMicrotask(()=>{const value=entries[index++];req.result=value?{value,continue:next}:null;req.onsuccess?.({target:req});});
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
with sync_playwright() as p:
    b=p.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium') if Path(os.environ.get('CHROMIUM','/usr/bin/chromium')).exists() else None,args=['--no-sandbox','--disable-dev-shm-usage'])
    page=b.new_page(viewport={'width':1440,'height':900},accept_downloads=True)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content(html,wait_until='domcontentloaded');page.evaluate(polyfill);page.evaluate(module_loader,files)
    page.locator('#typing-text').wait_for(timeout=15000)
    page.locator('[data-route=arena]').click();page.locator('[data-arena-play="0"]').wait_for()
    page.wait_for_function("document.querySelector('#arena-sample').textContent.includes('distinct')")
    out=Path(os.environ.get('KEYFLOW_SCREENSHOT_DIR','/tmp'));out.mkdir(exist_ok=True,parents=True)
    page.screenshot(path=str(out/'KeyFlow-3.8-Arena-Desktop.png'))
    page.set_viewport_size({'width':480,'height':850});page.wait_for_timeout(150)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    page.screenshot(path=str(out/'KeyFlow-3.8-Arena-Compact.png'))
    page.set_viewport_size({'width':1440,'height':900})
    page.locator('#arena-create').click();page.locator('#arena-build-title').fill('Browser challenge')
    text='The quick brown fox jumps over the lazy dog. Practice calmly and keep every keystroke precise.'
    page.locator('#arena-build-text').fill(text);page.locator('#arena-build-share').click();code=page.locator('#arena-code').input_value()
    assert 'Browser challenge' in code
    page.keyboard.press('Escape');page.locator('#arena-create').click();page.locator('#arena-import-code').fill(code);page.locator('#arena-import-play').click()
    page.locator('#time-trial-clock').wait_for();assert page.locator('#accuracy-lock').is_disabled();assert page.locator('#practice-time-trial').is_disabled()
    page.locator('#typing-text').click();page.keyboard.press('x');assert page.locator('#mistake-feedback').get_attribute('data-state')=='error'
    page.keyboard.type(text,delay=55)
    page.locator('#finish-arena').wait_for(timeout=15000)
    assert '100% coverage' in page.locator('.arena-result').inner_text(),page.locator('.arena-result').inner_text()
    with page.expect_download() as d:page.locator('#finish-card').click()
    card=Path(d.value.path()).read_text();assert '<svg' in card and text not in card
    page.locator('#finish-arena').click();page.locator('[data-arena-card="0"]').wait_for()
    page.set_content(html,wait_until='domcontentloaded');page.evaluate(module_loader,files);page.locator('[data-route=arena]').click();page.locator('[data-arena-card="0"]').wait_for(timeout=15000)
    assert 'Browser challenge' in page.locator('#arena-history').inner_text()
    print('✓ Actual Arena navigation, narrow layout, challenge share/import, strict typing, result export, and mock IndexedDB remount persistence')
    page.locator('[data-arena-lang=fa]').click();page.locator('[data-arena-play="0"]').click();page.locator('#typing-text').wait_for()
    assert page.locator('#typing-text').get_attribute('dir')=='rtl' or page.locator('#typing-text').evaluate('(el)=>getComputedStyle(el).direction')=='rtl'
    print('✓ Persian Arena starts the existing RTL typing engine')
    assert not errors,errors
    b.close()
