from pathlib import Path
from playwright.sync_api import sync_playwright
import base64,json,sys,time
root=Path(sys.argv[1]); mode=sys.argv[2]; lang=sys.argv[3] if len(sys.argv)>3 else 'fa'; out=Path(__import__('os').environ.get('KEYFLOW_REFLOW_DIR','/tmp/keyflow-reflow'))/(mode if lang=='fa' else mode+'-'+lang);out.mkdir(parents=True,exist_ok=True)
core=root/'app/core';uri=lambda s:'data:text/javascript;base64,'+base64.b64encode(s.encode()).decode()
source=(core/'typing-engine.js').read_text()
for dep in ['normalization','stats','viewport']:
 source=source.replace(f"from './{dep}.js'",f"from '{uri((core/(dep+'.js')).read_text())}'")
html='''<!DOCTYPE html><html><head><meta charset=utf-8><style>'''+(root/'app/styles.css').read_text()+'''\nhtml,body{margin:0;background:#141719;overflow:hidden}#demo{padding:24px;height:100vh;overflow:hidden}#typing-text{height:230px!important;width:100%;font-size:29px!important;}#toolbar{height:40px;background:#232833;border-radius:8px;padding:8px;box-sizing:border-box}#title{color:#fff;font:20px sans-serif;margin:0 0 12px}#readout{color:#ddd;font:15px monospace;white-space:pre-wrap;margin:16px 0}.typing-card{padding:20px!important}</style></head><body><main id=demo><h1 id=title></h1><section class="typing-card panel"><div id=toolbar>Practice options / active session</div><div id=typing-text class="typing-text rtl" dir=rtl></div></section><div id=readout></div></main></body></html>'''
with sync_playwright() as p:
 b=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None,args=['--no-sandbox','--disable-dev-shm-usage']); page=b.new_page(viewport={'width':1000,'height':650}); page.set_content(html)
 page.evaluate('''async ([url,text,lang])=>{const {TypingEngine}=await import(url);const e=new TypingEngine({language:lang==='mixed'?'fa':lang});e.setText(text);e.mount(document.querySelector('#typing-text'));window.e=e;window.type=async n=>{for(let i=0;i<n;i++){document.dispatchEvent(new KeyboardEvent('keydown',{key:e.chars[e.index],bubbles:true,cancelable:true}));if(i%5===0)await new Promise(requestAnimationFrame)}};window.measure=()=>{const r=e._rangeFor(e.index).getBoundingClientRect();const m=e.markerLayer.querySelector('[data-current-index]');const cr=e.useHighlights?[...e.currentHighlight][0]:null;const s=cr?cr.getBoundingClientRect():m?.getBoundingClientRect();return {index:e.index,dx:s?+(s.left-r.left).toFixed(2):null,dy:s?+(s.top-r.top).toFixed(2):null,highlightOffset:cr?.startOffset??null,expectedOffset:e.offsets?.[e.index]??null,focus:document.activeElement===e.input,elapsed:e._activeDuration(),scroll:e.container.scrollTop}};}''',[uri(source),({'fa':'یک برنامه خوب باید با تغییر اندازه پنجره پایدار بماند و بازخورد تایپ را به موقع نشان دهد. ','en':'A responsive typing workspace keeps the current character aligned as the window changes shape. ','mixed':'متن فارسی و English در یک برنامه می‌تواند با نیم‌فاصله درست نمایش داده شود. ' }[lang])*30,lang]); page.evaluate('type(175)');page.wait_for_timeout(120)
 rows=[]
 def shot(label):
  r=page.evaluate('measure()'); rows.append({'step':label,**r});page.locator('#title').evaluate('(el,s)=>el.textContent=s',mode+' | '+label);page.locator('#readout').evaluate('(el,s)=>el.textContent=s',json.dumps(r));page.screenshot(path=str(out/f'{len(rows):02}.png'));return r
 shot('Active typing')
 # Position-only shift outside observed card: same glyph width and height, no scroll/resize.
 page.locator('#demo').evaluate("el=>el.style.paddingTop='92px'");page.wait_for_timeout(180);shot('Header above passage expanded (+68px)')
 page.locator('#demo').evaluate("el=>el.style.paddingTop='24px'");page.wait_for_timeout(180);shot('Header collapsed')
 for w,h in [(610,540),(450,510),(900,620)]:
  page.set_viewport_size({'width':w,'height':h});page.wait_for_timeout(180);shot(f'Resize {w}x{h}')
 page.locator('#typing-text').evaluate("el=>el.style.setProperty('font-size','37px','important')");page.wait_for_timeout(180);shot('Font size 37px')
 page.locator('#demo').evaluate("el=>{el.style.transform='scale(.85)';el.style.transformOrigin='top left'}");page.wait_for_timeout(180);shot('Scaled ancestor 85 percent')
 page.locator('#demo').evaluate("el=>el.style.transform='none'");page.wait_for_timeout(180);shot('Restore scale')
 page.evaluate('type(12)');page.wait_for_timeout(100);shot('Continue typing')
 print(json.dumps(rows,ensure_ascii=False));(out/'measurements.json').write_text(json.dumps(rows,indent=2));b.close()
 if mode=='after':assert all(r['dx'] is not None and abs(r['dx'])<2 and abs(r['dy'])<2 for r in rows),rows;assert all(r['index']==175 for r in rows[:-1]) and rows[-1]['index']==187,rows;assert all(r['focus'] for r in rows),rows
