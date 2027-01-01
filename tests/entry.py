"""Real browser regression cases. Only use a disposable review database."""
import os, secrets, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
assert os.environ.get('WB_TEST')=='1'
env=dict(x.split('=',1) for x in Path(os.getenv('WB_ENV','.env')).read_text().splitlines() if '=' in x)
url=env['APP_ORIGIN']
assert url.startswith('http://127.0.0.1:')
tag=secrets.token_hex(4)
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
 errors=[]
 p=browser.new_page(viewport={'width':1366,'height':850},reduced_motion='reduce')
 p.set_default_timeout(10000)
 p.on('pageerror',lambda e:errors.append(str(e)))
 def click(key,root=''):
  p.locator(root+'[data-act="'+key+'"]:visible').last.click()
 def go(page):
  p.locator('#side .nav-item[data-id="'+page+'"]').evaluate('e=>e.click()')
 def closed():p.wait_for_selector('dialog',state='detached')
 def state():return p.evaluate("async()=> (await (await fetch('/api/state')).json()).data")
 p.goto(url)
 p.fill('#account','admin')
 p.fill('#pass',env['ADMIN_PASSWORD'])
 p.uncheck('#privateDevice')  # exercise the retained online/legacy path
 p.click('#login button')
 p.wait_for_selector('.profile')
 go('in')
 p.check('#repeat')
 p.fill('#skuInput','MTP03')
 p.press('#skuInput','Enter')
 p.set_default_timeout(30000)
 count=p.evaluate("""()=>{const field=document.querySelector('#snInput');
 for(let i=1;i<=1001;i++){
  const el=document.querySelector('#snInput');el.value='RANGE'+i;
  el.dispatchEvent(new Event('input',{bubbles:true}));
  document.querySelector('[data-act=addLine]').click()
 }
 return document.querySelectorAll('[data-price]').length}""")
 assert count==1000,count
 assert '1000' in p.inner_text('#status')
 print('1000 entry rows rendered, row 1001 blocked',flush=True)
 p.reload()
 p.wait_for_selector('.profile')
 go('in')
 p.check('#repeat')
 p.fill('#skuInput','MTP03')
 p.press('#skuInput','Enter')
 p.evaluate("""()=>{
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=200;
 const c=canvas.getContext('2d');setInterval(()=>c.fillRect(0,0,320,200),100);
 navigator.mediaDevices.getUserMedia=async()=>canvas.captureStream(10);
 window.code='HOLDABC';window.BarcodeDetector=class {async detect(){return window.code?[{rawValue:window.code}]:[]}}
 }""")
 click('openScan')
 p.wait_for_function("()=>document.querySelector('#readout').className==='up'")
 p.wait_for_timeout(2400)
 p.evaluate("window.code=''")
 p.wait_for_timeout(450)
 p.evaluate("window.code='HOLDABC'")
 p.wait_for_timeout(600)
 assert p.locator('#readout').get_attribute('class')=='up'
 p.evaluate("window.code=''")
 p.wait_for_timeout(2600)
 p.evaluate("window.code='HOLDABC'")
 p.wait_for_function("()=>document.querySelector('#readout').className==='down'")
 assert p.locator('[data-price]').count()==1
 click('close')
 print('Continuous camera absence timer and duplicate guard passed',flush=True)
 go('settings')
 click('team')
 click('addStaff')
 p.fill('#staffName','click'+tag)
 p.fill('#staffPass',secrets.token_hex(12))
 seen=[]
 p.on('request',lambda req: seen.append(req.url) if req.url.endswith('/api/team') and req.method=='POST' else None)
 p.locator('dialog [data-act=confirm]').last.evaluate('e=>{e.click();e.click();e.click()}')
 p.wait_for_selector('[data-act=disable][data-id="click'+tag+'"]')
 assert len(seen)==1 and p.locator('dialog').count()==1
 assert not errors,errors
 print('Repeated staff create clicks produced one request and one dialog')
 browser.close()
