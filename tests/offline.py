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
 from fixtures import seed
 seed(p,url,tag,True)
 pin=secrets.token_hex(12)
 before=state()
 go('settings')
 click('device')
 p.fill('#localPass',pin)
 p.fill('#localRepeat',pin)
 click('confirm')
 closed()
 p.wait_for_function('()=>navigator.serviceWorker.controller!==null')
 p.set_viewport_size(dict(width=390,height=844))
 p.context.set_offline(True)
 def reopen(wrong=False):
  p.reload()
  p.fill('#account','admin')
  click('device')
  if wrong:
   p.fill('#localPass','invalid-secret')
   click('confirm')
   p.wait_for_function("()=>document.querySelector('#status').innerText.includes('口令错误')")
  p.fill('#localPass',pin)
  click('confirm')
  closed()
  p.wait_for_selector('#dock')
 reopen(True)
 def record(side,sn):
  go(side)
  if side=='in':
   p.fill('#skuInput','MTP03')
   p.press('#skuInput','Enter')
  p.fill('#snInput',sn)
  p.press('#snInput','Enter')
  p.fill('[data-price]','100.05')
  click('choosePartner')
  click('usePartner')
  click('review')
  assert '暂存本机' in p.inner_text('dialog')
  click('confirm')
  closed()
 record('in','LOCAL'+tag)
 stock=next(x for x in before['inventory'] if x['status']=='在库')
 record('out',stock['sn'])
 reopen()
 assert '待同步 2 笔' in p.inner_text('#deviceBar')
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
 print('Offline reload, wrong key rejection, scan entry, encrypted queue persistence passed',flush=True)
 p.context.set_offline(False)
 p.wait_for_function("()=>!document.querySelector('#deviceBar').innerText.includes('离线')")
 assert len(state()['records'])==len(before['records'])
 click('outbox')
 p.locator('[data-act=inspectPending]').first.click()
 click('submitPending')
 p.wait_for_function("()=>document.querySelector('#deviceBar').innerText.includes('待同步 1 笔')")
 assert state()['records'][-1]['items'][0]['sn']=='LOCAL'+tag.upper()
 head=p.request.get(url+'/api/state').json()
 order=dict(side='out',subtype='销售出库',contactId=head['data']['contacts'][0]['id'],remark='',lines=[dict(sn=stock['sn'],stockId=stock['id'],price='98.10')])
 response=p.request.post(url+'/api/write',headers={'Origin':url,'X-WB':'4'},data=dict(actor='admin',kind='order',rev=head['rev'],order=order))
 assert response.ok
 click('inspectPending')
 click('submitPending')
 p.wait_for_function("()=>document.querySelector('#status').innerText.includes('设备已售')")
 assert len(state()['records'])==len(before['records'])+2
 assert '待同步 1 笔' in p.inner_text('#deviceBar')
 assert not errors,errors
 print('Reconnection, manual confirmation and concurrent sale conflict retained OK')
 browser.close()
