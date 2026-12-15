"""Real Chromium + IndexedDB + worker. Only native Tauri calls and audio are stubbed."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright
import json, os, time
ROOT=Path(__file__).resolve().parents[1]; APP=ROOT/'app'
class Server(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kw):super().__init__(*args,directory=str(APP),**kw)
    def log_message(self,*args):pass
    def do_GET(self):
        stubs={'/stub-window.js':'export function getCurrentWindow(){return {minimize:async()=>{},toggleMaximize:async()=>{},close:async()=>{},startDragging:async()=>{},startResizeDragging:async()=>{}}}', '/stub-core.js':'export async function invoke(){return {}}', '/stub-sound.js':'export const bind=()=>{},play=()=>{},setEnabled=()=>{},setTheme=()=>{},setVolume=()=>{};'}
        if self.path=='/':
            html=(APP/'index.html').read_text().replace('</head>','<script type="importmap">'+json.dumps({'imports':{'@tauri-apps/api/window':'/stub-window.js','@tauri-apps/api/core':'/stub-core.js','cuelume':'/stub-sound.js'}})+'</script></head>')
            body=html.encode();typ='text/html; charset=utf-8'
        elif self.path in stubs:body=stubs[self.path].encode();typ='text/javascript'
        else:return super().do_GET()
        self.send_response(200);self.send_header('Content-Type',typ);self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Server);Thread(target=server.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{server.server_port}/'
report={};errors=[]
# Serve exact bytes through Chromium request interception; this also allows an
# ordinary HTTPS origin in sandboxes which block loopback navigation.
from urllib.parse import urlparse
import mimetypes
local_base=base
base='https://keyflow.test/' if os.environ.get('KEYFLOW_INTERCEPT') else local_base
def fulfill(route):
    path=urlparse(route.request.url).path
    stubs={'/stub-window.js':'export function getCurrentWindow(){return {minimize:async()=>{},toggleMaximize:async()=>{},close:async()=>{},startDragging:async()=>{},startResizeDragging:async()=>{}}}', '/stub-core.js':'export async function invoke(){return {}}', '/stub-sound.js':'export const bind=()=>{},play=()=>{},setEnabled=()=>{},setTheme=()=>{},setVolume=()=>{};'}
    if path=='/':
        body=(APP/'index.html').read_text().replace('</head>','<script type="importmap">'+json.dumps({'imports':{'@tauri-apps/api/window':'/stub-window.js','@tauri-apps/api/core':'/stub-core.js','cuelume':'/stub-sound.js'}})+'</script></head>');route.fulfill(status=200,content_type='text/html',body=body)
    elif path in stubs:route.fulfill(status=200,content_type='text/javascript',body=stubs[path])
    else:
        f=APP/path.lstrip('/')
        if f.is_file():route.fulfill(status=200,content_type='text/javascript' if f.suffix=='.js' else mimetypes.guess_type(f)[0] or 'application/octet-stream',body=f.read_bytes())
        else:route.fulfill(status=404,body='Not found')

with sync_playwright() as p:
    exe=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium');browser=p.chromium.launch(headless=True,executable_path=exe if Path(exe).exists() else None,args=['--no-sandbox','--disable-dev-shm-usage'])
    for lang in ['en','fa','de']:
        ctx=browser.new_context(viewport={'width':1100,'height':750});ctx.route(base+'**',fulfill) if os.environ.get('KEYFLOW_INTERCEPT') else None;page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(base);page.locator('#setup-continue').wait_for(timeout=15000)
        page.locator('#setup-ui').select_option(lang);page.locator('#setup-practice').select_option(lang);page.locator('#setup-continue').click();page.locator('#typing-text .typing-glyph-layer').wait_for(timeout=15000)
        assert page.locator('#language-quick').inner_text() in ['EN','فا','DE'];page.locator('#typing-text').click()
        text=page.locator('.typing-glyph-layer').text_content();assert text
        # Use actual committed text via Chromium keyboard.insert_text (not a direct engine call).
        units=page.evaluate('''async text=>{const {graphemes}=await import('/core/normalization.js');return graphemes(text,document.documentElement.lang)}''',text)
        # Avoid unrealistic speed and exercise a composed commit on first key.
        page.evaluate('''unit=>{const input=document.querySelector('.practice-input-sink');input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Process',isComposing:true,bubbles:true}));input.dispatchEvent(new CompositionEvent('compositionend',{data:unit,bubbles:true}));input.dispatchEvent(new InputEvent('input',{data:unit,inputType:'insertCompositionText',bubbles:true}));}''',units[0]);page.wait_for_timeout(45)
        # keyboard text API is used for the rest; delays ensure real passage duration.
        for i,ch in enumerate(units[1:]):
            page.keyboard.press('Enter' if ch=='\n' else 'Tab') if ch in ('\n','\t') else page.keyboard.insert_text(ch)
            if i%8==0:page.wait_for_timeout(25)
        # very fast automated input can be flagged unreliable; completion remains valid evidence of input routing.
        page.wait_for_function('document.querySelector(".modal")&&document.querySelector(".modal").innerText.match(/WPM|Accuracy/i)',timeout=15000)
        summary=page.evaluate('''async lang=>{const {getRecentSessions}=await import('/core/storage.js');const rows=await getRecentSessions({language:lang,limit:2});return rows.at(-1)?{length:rows.at(-1).text.length,completed:rows.at(-1).completedChars,errors:rows.at(-1).summary.errors,renderDelay:rows.at(-1).renderDelay,events:rows.at(-1).events.length}:null}''',lang)
        assert summary and summary['errors']==0 and summary['completed']==len(units), (lang,summary,len(units));report[lang]=summary
        print('Complete practice',lang,summary,flush=True)
        if lang=='en':
            page.reload();page.locator('#typing-text').wait_for();assert page.locator('#setup-continue').count()==0
            # Seed a substantial history using actual database, including long raw event arrays.
            report['seed']=page.evaluate('''async()=>{const {getRecentSessions,saveSession}=await import('/core/storage.js');const s=(await getRecentSessions({language:'en',limit:1}))[0];const events=Array.from({length:1800},(_,i)=>({type:'key',key:'a',correct:true,t:i*160,index:i,interval:160,code:'KeyA'}));const now=Date.now();for(let i=0;i<1200;i++)await saveSession({...s,id:'benchmark-'+i,startedAt:now-i*60000,endedAt:now-i*60000+288000,events,intervals:events.map(e=>e.interval),activeDurationMs:288000,completedChars:1800,summary:{...s.summary,reliable:true,wpm:75,accuracy:99,durationMs:288000,typed:1800}});return {sessions:1200,eventsPerSession:1800};}''')
            page.locator('[data-route=progress]').click();page.locator('#stats-load-ms').wait_for(timeout=15000);page.wait_for_function('document.querySelector("#stats-load-ms").textContent.includes("ms to chart")');report['statsMs']=page.locator('#stats-load-ms').inner_text();report['statsRows']=page.locator('[data-replay]').count();assert report['statsRows']<=48
            page.locator('#stats-older').click();page.wait_for_function('document.querySelector("#stats-load-ms")?.textContent.includes("ms to chart")');report['olderMs']=page.locator('#stats-load-ms').inner_text();print('Stats',report['statsMs'],report['olderMs'],flush=True)
        ctx.close()
    browser.close()
server.shutdown();report['pageErrors']=errors;print(json.dumps(report,ensure_ascii=False,indent=2));assert not errors,errors
if os.environ.get('KEYFLOW_REPORT'):Path(os.environ['KEYFLOW_REPORT']).write_text(json.dumps(report,ensure_ascii=False,indent=2))
