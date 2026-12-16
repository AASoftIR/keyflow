"""Actual 4.2 library/batch UI with mock local/native storage; no provider requests."""
from pathlib import Path
import json, os
harness=Path(__file__).with_name('run-v39-mock-browser.py').read_text().split('\nimport json\nreport=')[0]
exec(compile(harness,'run-v39-mock-browser.py','exec'))
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium') if Path(os.environ.get('CHROMIUM','/usr/bin/chromium')).exists() else None,args=['--no-sandbox','--disable-dev-shm-usage'])
 page=browser.new_page(viewport={'width':480,'height':780},accept_downloads=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.set_content(html);page.evaluate(polyfill);page.evaluate(module_loader,files)
 page.locator('#setup-continue').wait_for(timeout=12000);page.locator('#setup-continue').click();page.locator('#typing-text').wait_for(timeout=12000)
 page.locator('[data-route=library]').click();page.locator('#lib-order').wait_for();page.wait_for_function('document.querySelector("#lib-history-status")?.textContent.startsWith("History:")',timeout=30000)
 page.locator('#lib-order').select_option('title');titles=page.locator('.text-card h3').all_text_contents();assert len(titles)>0
 assert page.evaluate('names=>{const c=new Intl.Collator("en",{numeric:true,sensitivity:"base"});return names.every((x,i)=>!i||c.compare(names[i-1],x)<=0)}',titles),titles
 page.locator('#lib-history').select_option('completed');assert page.locator('.text-card').count()==0
 page.locator('#lib-history').select_option('all');page.locator('#lib-order').select_option('shortest');assert page.locator('.text-card').count()>0
 # The new controls fit inside a compact viewport; no horizontal escape.
 assert page.evaluate('()=>{const el=document.querySelector(".library-toolbar"),r=el.getBoundingClientRect();return [...el.querySelectorAll("select,input")].every(e=>e.getBoundingClientRect().right<=r.right+1)}')
 if os.environ.get('KEYFLOW_SHOT_LIBRARY'):page.screenshot(path=os.environ['KEYFLOW_SHOT_LIBRARY'])
 page.locator('[data-route=ai]').click();page.locator('#batch-external-import').wait_for(timeout=12000)
 page.locator('#gen-lang').select_option('en');page.locator('#gen-length').select_option('short');page.locator('#batch-count').fill('3');page.locator('#batch-external-import').click()
 texts=["A quiet workshop opened its doors before sunrise. The owner checked a row of wooden shelves and wrote a list of tools that needed repair. A visitor arrived carrying an old lamp with a loose switch. Together they examined the parts, discussed a safe way to replace the wire, and marked a date for the next visit. The morning ended with a clean bench and a useful plan for tomorrow.","The museum guide prepared a route through three rooms before the visitors arrived. In the first room, everyone looked at a map showing the path of a river. The second display explained how builders tested different materials. At the final table, each visitor wrote a question on a card and left it beside a model bridge. The guide collected the cards to plan another lesson."]
 page.locator('#external-json').fill(json.dumps({'passages':[{'title':'Workshop','text':texts[0]},None,{'title':'Museum','text':texts[1]}]}));page.locator('#external-import-confirm').click();page.wait_for_function('document.querySelector("#batch-status")?.textContent.includes("2/3 validated")',timeout=12000)
 states=page.evaluate("JSON.parse(window.__keyflowFakeLocal.get('keyflow.batch-workspace.v1')).items.map(i=>i.state)");assert states==['ready','failed','ready'],states
 with page.expect_download() as dl: page.locator('#batch-export').click()
 data=json.loads(Path(dl.value.path()).read_text());assert [t['title'] for t in data['passages']]==['Workshop','Museum'];assert not errors,errors
 print('PASS 4.2: compact Library sorting and completed filter; malformed batch keeps its slot; two valid drafts downloaded; no page errors')
 browser.close()
