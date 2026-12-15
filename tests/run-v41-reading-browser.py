"""Actual UI modules in Chromium, mocked native bridge and storage (same as v3.9)."""
from pathlib import Path
import os,json
# Reuse the previous browser harness definitions, without executing its suite.
harness=Path(__file__).with_name('run-v39-mock-browser.py').read_text().split('\nimport json\nreport=')[0]
exec(compile(harness,'run-v39-mock-browser.py','exec'))
from playwright.sync_api import sync_playwright
if os.environ.get('KEYFLOW_SHORT_POOL')=='1':
 files['app/data/builtin-texts.js'] += "\nconst shortFixture=BUILTIN_TEXTS.find(x=>x.id==='fa-09');BUILTIN_TEXTS.splice(0,BUILTIN_TEXTS.length,...BUILTIN_TEXTS.filter(x=>x.language!=='fa'),shortFixture);"
errors=[];report={}
with sync_playwright() as p:
 b=p.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium') if Path(os.environ.get('CHROMIUM','/usr/bin/chromium')).exists() else None,args=['--no-sandbox','--disable-dev-shm-usage'])
 page=b.new_page(viewport={'width':1277,'height':850});page.on('pageerror',lambda e:errors.append(str(e)));page.set_content(html);page.evaluate(polyfill);page.evaluate(module_loader,files)
 # Exercise tall Arabic UI font metrics explicitly rather than relying on
 # the runner's fontconfig order. The passage still uses its independent font.
 ui_font=os.environ.get('KEYFLOW_UI_FONT')
 if ui_font:
  assert ui_font in ('Noto Sans Arabic','DejaVu Sans','Arial'),ui_font
  page.add_style_tag(content=f'body {{font-family:"{ui_font}",sans-serif!important}}')
 report['uiFontOverride']=ui_font
 page.locator('#setup-continue').wait_for(timeout=12000);page.locator('#setup-practice').select_option('fa');page.locator('#setup-continue').click();page.locator('#typing-text .typing-glyph-layer').wait_for(timeout=12000);page.locator('#typing-text').click();page.evaluate('document.fonts.ready');page.wait_for_timeout(150)
 def state():
  return page.evaluate('''()=>{const e=document.querySelector('#typing-text'),g=e.querySelector('.typing-glyph-layer'),m=e.querySelector('[data-current-index]'),idx=Number(m?.dataset.currentIndex),units=[...new Intl.Segmenter('fa',{granularity:'grapheme'}).segment(g.textContent)].flatMap(x=>x.segment.split(/([‌‍])/u).filter(Boolean)),r=document.createRange();const offset=units.slice(0,idx).join('').length;r.setStart(g.firstChild,offset);r.setEnd(g.firstChild,offset+(units[idx]||'').length);const a=r.getBoundingClientRect(),z=m?.getBoundingClientRect();return {idx,dx:z?Math.abs(a.left-z.left):null,dy:z?Math.abs(a.top-z.top):null,focus:document.activeElement.className,font:getComputedStyle(g).fontFamily,color:getComputedStyle(g).color,oneTextNode:g.childNodes.length===1&&g.firstChild.nodeType===3,passageTop:e.getBoundingClientRect().top,word:document.querySelector('#lens-current').textContent,clock:document.querySelector('#m-time').textContent}}''')
 before=state();assert before['oneTextNode'];assert 'Vazirmatn' in before['font'] and 'Noto Sans Arabic' in before['font'] and 'Noto Naskh Arabic' not in before['font'];assert before['color']=='rgb(225, 231, 238)',before;assert before['passageTop']<410,before
 if os.environ.get('KEYFLOW_SHORT_POOL')=='1':
  notice=page.locator('#passage-notices .fresh-notice');assert notice.is_visible();assert 'below the requested length' in notice.inner_text();assert notice.bounding_box()['y']>=page.locator('#typing-text').bounding_box()['y']+page.locator('#typing-text').bounding_box()['height']-1;assert page.locator('#typing-text').get_attribute('aria-describedby')=='passage-notices'
  report['shortPoolNotice']=notice.inner_text()
 # Determine actual font used, rather than only computed family list.
 cdp=page.context.new_cdp_session(page);cdp.send('DOM.enable');cdp.send('CSS.enable');doc=cdp.send('DOM.getDocument');node=cdp.send('DOM.querySelector',{'nodeId':doc['root']['nodeId'],'selector':'#typing-text .typing-glyph-layer'});report['actualFonts']=cdp.send('CSS.getPlatformFontsForNode',{'nodeId':node['nodeId']})['fonts'];print('platform fonts:',report['actualFonts'],flush=True)
 if os.environ.get('KEYFLOW_SHOT_WIDE'):page.screenshot(path=os.environ['KEYFLOW_SHOT_WIDE'])
 first=page.locator('#typing-text .typing-glyph-layer').text_content();units=page.evaluate("text=>[...new Intl.Segmenter('fa',{granularity:'grapheme'}).segment(text)].flatMap(x=>x.segment.split(/([‌‍])/u).filter(Boolean))",first)
 page.keyboard.insert_text(''.join(units[:20]));page.wait_for_timeout(150);typed=state();assert typed['idx']==20,typed
 # Wrong key must not move the passage.
 y=typed['passageTop'];wrong='Q';page.keyboard.insert_text(wrong);page.wait_for_timeout(160);bad=state();assert page.locator('#mistake-typed').inner_text()==wrong,(bad,page.locator('#mistake-typed').inner_text());assert abs(bad['passageTop']-y)<1,(bad,y)
 page.keyboard.press('Backspace');page.wait_for_timeout(100);typed=state()
 page.locator('#workspace-type').click();page.locator('#workspace-font').select_option('Noto Sans Arabic');page.locator('#workspace-spacing').select_option('airy');page.locator('#workspace-size').fill('1.3');page.locator('#workspace-size').dispatch_event('change');page.wait_for_timeout(150);changed=state();assert changed['idx']==typed['idx'] and changed['oneTextNode'],(typed,changed);assert changed['dx']<1 and changed['dy']<1,changed
 page.locator('#workspace-readable').click();page.locator('#workspace-type').click();page.wait_for_timeout(150);reset=state();assert reset['idx']==typed['idx'] and reset['dx']<1 and reset['dy']<1,reset
 page.locator('#practice-tools-toggle').click();assert page.locator('#practice-mode').is_visible();page.wait_for_timeout(100);opened=state();assert opened['idx']==reset['idx'] and opened['dy']<1,opened;page.locator('#practice-tools-toggle').click()
 page.locator('#practice-details-toggle').click();assert page.locator('.practice-insights').is_visible();page.locator('#practice-details-toggle').click();assert not page.locator('.practice-insights').is_visible()
 page.set_viewport_size({'width':480,'height':780});page.wait_for_timeout(220);compact=state();assert compact['idx']==reset['idx'] and compact['dx']<1 and compact['dy']<1,compact;assert compact['passageTop']<460,compact
 if os.environ.get('KEYFLOW_SHOT_NARROW'):page.screenshot(path=os.environ['KEYFLOW_SHOT_NARROW'])
 page.set_viewport_size({'width':1277,'height':850});page.wait_for_timeout(150);page.locator('#workspace-profiles').click();page.locator('#profile-name').fill('Persian evening');page.locator('#profile-save').click();page.wait_for_timeout(100);assert page.evaluate("JSON.parse(window.__keyflowFakeLocal.get('keyflow.settings')).practiceProfiles[0].name")=='Persian evening';page.locator('#workspace-profiles').click();assert page.get_by_text('Persian evening',exact=True).is_visible();page.keyboard.press('Escape')
 page.locator('[data-route=ai]').click();page.locator('#batch-external-prompt').wait_for(timeout=12000);page.locator('#gen-lang').select_option('en');page.locator('#gen-length').select_option('short');page.locator('#batch-count').fill('3');page.locator('#batch-external-prompt').click();assert '"count":3' in page.locator('#external-prompt-text').input_value();page.keyboard.press('Escape')
 texts=["A quiet workshop opened its doors before sunrise. The owner checked a row of wooden shelves and wrote a list of tools that needed repair. A visitor arrived carrying an old lamp with a loose switch. Together they examined the parts, discussed a safe way to replace the wire, and marked a date for the next visit. The morning ended with a clean bench and a useful plan for tomorrow.","A small coastal town built a new meeting room beside its public garden. Neighbors took turns choosing chairs, measuring the windows, and painting the walls. On the opening day, a teacher brought a box of books while a baker prepared bread for the visitors. The group agreed to keep the room open each week so that people could learn, exchange ideas, and arrange local events.","The museum guide prepared a route through three rooms before the visitors arrived. In the first room, everyone looked at a map showing the path of a river. The second display explained how builders tested different materials. At the final table, each visitor wrote a question on a card and left it beside a model bridge. The guide collected the cards to plan another lesson."]
 page.locator('#batch-external-import').click();page.locator('#external-json').fill(json.dumps({'passages':[{'title':'Workshop','text':texts[0],'language':'en'},{'title':'Invalid','text':'too short','language':'en'},{'title':'Museum','text':texts[2],'language':'en'}]}));page.locator('#external-import-confirm').click();page.wait_for_function('document.querySelector("#batch-status")?.textContent.includes("2/3 validated")',timeout=12000)
 page.locator('#batch-external-import').click();page.locator('#external-json').fill(json.dumps({'passages':[{'title':'Meeting room','text':texts[1],'language':'en'}]}));page.locator('#external-import-confirm').click();page.wait_for_function('document.querySelector("#batch-status")?.textContent.includes("3/3 validated")',timeout=12000)
 job=page.evaluate("JSON.parse(window.__keyflowFakeLocal.get('keyflow.batch-workspace.v1'))");assert [i['attempts'] for i in job['items']]==[1,2,1];assert page.locator('#batch-resume').is_disabled();report['externalBatch']={'attempts':[i['attempts'] for i in job['items']],'validated':3,'provider':job['provider']}
 if os.environ.get('KEYFLOW_SHOT_AI'):page.locator('#batch-status').scroll_into_view_if_needed();page.screenshot(path=os.environ['KEYFLOW_SHOT_AI'])
 report.update({'before':before,'typed':typed,'changed':changed,'reset':reset,'opened':opened,'compact':compact,'errors':errors});print(json.dumps(report,ensure_ascii=False,indent=2),flush=True);assert not errors,errors
 b.close()
if os.environ.get('KEYFLOW_REPORT'):Path(os.environ['KEYFLOW_REPORT']).write_text(json.dumps(report,ensure_ascii=False,indent=2))
