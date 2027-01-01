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
 seed(p,url,tag,False)
 go('contacts')
 click('search')
 p.fill('#global','MTP03')
 click('modelDetail')
 click('editModel')
 p.fill('#eColor',tag)
 click('confirm')
 closed()
 result=state()['products'][0]['color']
 print('Edit model via global search on contacts screen:',p.inner_text('#status'),result==tag,flush=True)
 assert result==tag
 import json
 for width in (320,390,768,1024,1440):
  p.set_viewport_size(dict(width=width,height=844))
  for screen in ('home','in','out','stock','records','products','contacts','finance','backup','settings'):
   go(screen)
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,screen)
 assert not errors,errors
 print('50 screen width checks passed',flush=True)
 go('in')
 p.fill('#skuInput','MTP03')
 p.press('#skuInput','Enter')
 p.fill('#snInput','B'+tag)
 p.press('#snInput','Enter')
 p.fill('[data-price]','102.71')
 click('choosePartner')
 click('usePartner')
 # A separate writer changes an unrelated contact while this draft is open.
 session=p.request
 remote=session.get(url+'/api/state').json()
 contacts=remote['data']['contacts']
 contacts.append(dict(id=tag,name='同步'+tag,type='客户'))
 response=session.post(url+'/api/write',headers={'Origin':url,'X-WB':'4'},data=dict(actor='admin',kind='contacts',rev=remote['rev'],body=dict(contacts=contacts)))
 assert response.ok
 p.wait_for_selector('#syncStatus .btn',timeout=10000)
 click('syncNow')
 p.wait_for_selector('#syncStatus',state='hidden')
 assert p.input_value('[data-price]')=='102.71'
 print('Draft kept after concurrent edit',flush=True)
 click('review')
 before=len(state()['records'])
 def lose_response(route):
  response=route.fetch()
  assert response.ok,response.status
  route.abort()
 p.route('**/api/write',lose_response,times=1)
 click('confirm')
 closed()
 data=state()
 assert len(data['records'])==before+1 and data['records'][-1]['totalCost']==102.71
 go('backup')
 with p.expect_download() as dl:click('backupFile')
 assert json.loads(dl.value.path().read_text())['data']==data
 assert not errors,errors
 print('Simulated lost response committed once and exported matching JSON',flush=True)
 p.evaluate('''()=>{
     const canvas=document.createElement('canvas');canvas.width=480;canvas.height=360;
     const ctx=canvas.getContext('2d');
     window.putLabel=text=>{
         ctx.fillStyle='#fff';ctx.fillRect(0,0,480,360);
         const pixels=new ZXing.QRCodeWriter().encode(text,ZXing.BarcodeFormat.QR_CODE,300,300,new Map());
         ctx.fillStyle='#000';
         for(let y=0;y<300;y++)for(let x=0;x<300;x++)if(pixels.get(x,y))ctx.fillRect(90+x,30+y,1,1)
     };
     window.stream=canvas.captureStream(24);
     navigator.mediaDevices.getUserMedia=async()=>window.stream;
     window.BarcodeDetector=class {async detect(){return []}};
     putLabel('MYLN3')
 }''')
 def click(act):p.locator(f'[data-act="{act}"]:visible').first.click()
 p.locator('#side [data-id="in"]').click()
 click('openScan')
 try:
     p.wait_for_function("()=>document.querySelector('#readout').textContent.includes('已选')")
     p.evaluate("putLabel('CAMERA99')")
     p.wait_for_function("()=>document.querySelector('#readout').textContent.includes('已添加')")
     p.wait_for_timeout(500)
     assert p.locator('[data-price]').count()==1
     click('close')
     assert p.evaluate("stream.getTracks()[0].readyState")=='ended'
     assert 'CAMERA99' in p.inner_text('#main')
     print('offline QR decoding / camera shutdown OK',flush=True)
 except Exception:
     print(errors,p.inner_text('body')[-500:]);raise
 p.reload()
 p.wait_for_selector('.profile')
 p.evaluate("""()=>{window.uploads={};const network=window.fetch;window.fetch=async(url,opts)=>{
     if(!url.startsWith('https://dav.invalid/')) return network(url,opts)
     const name=url.split('/').pop();
     if(opts.method==='PROPFIND')return new Response('<d:multistatus xmlns:d="DAV:"><d:response><d:href>/test/latest.json</d:href></d:response></d:multistatus>',{status:207});
     if(opts.method==='PUT'){window.uploads[name]=opts.body;return new Response(null,{status:201})}
     if(opts.method==='GET')return new Response(window.uploads[name]);
     throw Error(opts.method)
 }}""")
 p.locator('#side [data-id="backup"]').click()
 p.fill('#cloudUrl','https://dav.invalid/test')
 p.fill('#cloudUser','test@example.invalid')
 p.fill('#cloudPass','EXAMPLE_TEST_VALUE')
 click('cloudSave')
 assert 'EXAMPLE_TEST_VALUE' not in p.evaluate('JSON.stringify(localStorage)')
 click('cloudTest'); assert '连接成功' in p.inner_text('#cloudLog')
 click('cloudBackup')
 p.wait_for_function('()=>Object.keys(window.uploads).length===2')
 data=p.evaluate('window.uploads')
 assert len(data)==2 and 'EXAMPLE_TEST_VALUE' not in data['latest.json']
 assert len(json.loads(data['latest.json'])['data']['records'])==before+1
 click('cloudList');click('cloudRestore')
 assert '台' in p.inner_text('dialog')
 click('close')
 print("WebDAV mock upload, listing, preview, password exclusion OK",flush=True)
 assert not errors,errors
 browser.close()
