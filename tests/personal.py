"""Exercise private-device storage with a real browser and disposable PostgreSQL."""
import os, secrets, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixtures import seed

assert os.environ.get('WB_TEST') == '1'
env = dict(x.split('=', 1) for x in Path(os.getenv('WB_ENV', '.env')).read_text().splitlines() if '=' in x)
url = env['APP_ORIGIN']
assert url.startswith('http://127.0.0.1:')
prefix = secrets.token_hex(4).upper()
errors = []

def login(w):
    p = browser.new_page(viewport={'width':w,'height':844}, reduced_motion='reduce', timezone_id='Asia/Shanghai')
    p.set_default_timeout(30000)
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    assert p.is_checked('#privateDevice')
    p.fill('#account','admin')
    p.fill('#pass',env['ADMIN_PASSWORD'])
    p.click('#login button[type=submit]')
    synced(p)
    return p

def synced(p):
    p.wait_for_selector('#syncIndicator[data-tone=ok]')

def go(p, name):
    p.evaluate("name=>document.querySelector(`#side .nav-item[data-id='${name}']`).click()",name)

def click(p, action):
    p.locator('[data-act="'+action+'"]:visible').last.click()

def enter(p, side, sn, price):
    go(p, 'out' if side=='out' else 'in')
    if side=='in':
        p.fill('#skuInput','MTP03')
        p.press('#skuInput','Enter')
    elif side=='ret':
        p.select_option('#subtype',label='退货入库')
    p.fill('#snInput',sn)
    p.press('#snInput','Enter')
    p.fill('[data-price]',str(price))

def finish(p, side):
    if side!='ret':
        click(p,'choosePartner')
        click(p,'usePartner')
    click(p,'review')
    click(p,'confirm')
    p.wait_for_selector('dialog',state='detached')

def order(p, side, sn, price):
    enter(p,side,sn,price)
    finish(p,side)

def head():
    return pc.request.get(url+'/api/state').json()

def rows(sn):
    return [r for r in head()['data']['records'] if sn in r['snPrices']]

def offline_reload(p):
    p.reload()
    p.wait_for_selector('#syncIndicator[data-tone=local]')

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
    pc=login(1350)
    seed(pc,url,prefix)
    synced(pc)
    phone=login(390)
    device=head()['user']['device']
    assert device
    sn=prefix+'A'
    phone.context.set_offline(True)
    offline_reload(phone)
    enter(phone,'in',sn,1000)
    phone.wait_for_timeout(900)
    offline_reload(phone)
    go(phone,'in')
    assert phone.input_value('[data-price]')=='1000'
    finish(phone,'in')
    order(phone,'out',sn,1500)
    order(phone,'ret',sn,1150)
    order(phone,'out',sn,1300)
    offline_reload(phone)
    assert '4 笔' in phone.inner_text('#syncIndicator') and not rows(sn)
    go(phone,'settings')
    for w in (320,360,390,768,1280):
        phone.set_viewport_size({'width':w,'height':844})
        assert phone.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
    phone.set_viewport_size({'width':390,'height':844})
    assert phone.evaluate("""async () => {
      const db=await new Promise(ok=>{const r=indexedDB.open('wenbin-personal');r.onsuccess=()=>ok(r.result)});
      const row=await new Promise(ok=>{const r=db.transaction('books').objectStore('books').get('admin');r.onsuccess=()=>ok(r.result)});
      db.close();
      return !row.key.extractable && row.bytes.byteLength>100 && !row.data &&
        (await caches.keys()).every(x=>x.startsWith('wenbin-shell-'));
    }""")
    phone.context.set_offline(False)
    synced(phone)
    r=rows(sn)
    assert len(r)==4 and len({x['localId'] for x in r})==4
    assert r[2]['items'][0]['originalId']==r[1]['id']
    assert sum(x.get('totalProfit',0) for x in r[1:])==650
    assert all(i['status']=='已出库' for i in head()['data']['inventory'] if i['sn']==sn)
    print('Encrypted drafts, offline reload, 4 linked orders, 650 gross profit, responsive sync panel OK',flush=True)
    sn=prefix+'B'
    order(phone,'in',sn,100)
    synced(phone)
    pc.reload()
    synced(pc)
    phone.context.set_offline(True)
    order(phone,'out',sn,160)
    order(pc,'out',sn,170)
    synced(pc)
    order(phone,'in',prefix+'C',111)
    phone.context.set_offline(False)
    phone.wait_for_selector('#syncIndicator[data-tone=danger]')
    phone.click('#syncIndicator')
    phone.wait_for_selector('#syncPanel')
    phone.wait_for_function("document.querySelectorAll('[data-act=reviewLocal]').length===1")
    assert len(rows(sn))==2 and rows(sn)[1]['snPrices'][sn]==170 and len(rows(prefix+'C'))==1
    phone.reload()
    phone.wait_for_selector('#syncIndicator[data-tone=danger]')
    go(phone,'settings')
    click(phone,'reviewLocal')
    assert sn in phone.inner_text('dialog')
    click(phone,'dropLocal')
    click(phone,'confirm')
    synced(phone)
    print('Concurrent sale isolated, unrelated purchase committed, conflict survived reload OK',flush=True)
    lost=[]
    def lose(route):
        result=route.fetch()
        lost.append(result.status)
        route.abort()
    phone.route('**/api/write',lose,times=1)
    order(phone,'in',prefix+'D',123)
    phone.wait_for_function("document.querySelector('#syncIndicator').dataset.tone!=='sending'")
    synced(phone)
    assert lost==[200] and len(rows(prefix+'D'))==1
    print('Committed response lost, automatic receipt recovery without duplicate OK',flush=True)
    # A stock correction modifies the original receipt. A dropped response must not replay it.
    lost.clear()
    before=head()['rev']
    phone.route('**/api/write',lose,times=1)
    click(phone,'search')
    phone.fill('#global',prefix+'D')
    click(phone,'stockDetail')
    click(phone,'editStock')
    phone.fill('#fixCost','133')
    click(phone,'confirm')
    phone.wait_for_selector('dialog',state='detached')
    synced(phone)
    assert lost==[200] and head()['rev']==before+1 and rows(prefix+'D')[0]['totalCost']==133
    phone.context.set_offline(True)
    go(phone,'contacts')
    click(phone,'search')
    phone.fill('#global','MTP03')
    click(phone,'modelDetail')
    click(phone,'editModel')
    phone.fill('#eColor',prefix)
    click(phone,'confirm')
    phone.wait_for_selector('dialog',state='detached')
    order(phone,'in',prefix+'F',77)
    offline_reload(phone)
    assert '2 笔' in phone.inner_text('#syncIndicator')
    phone.context.set_offline(False)
    synced(phone)
    assert head()['data']['products'][0]['color']==prefix and prefix in rows(prefix+'F')[0]['items'][0]['productInfo']
    print('Recovered stock correction exactly once, offline cross-page model edit and dependent order OK',flush=True)
    phone.context.set_offline(True)
    order(phone,'in',prefix+'E',120)
    old=head()
    def post(path,body):
        res=pc.request.post(url+'/api/'+path,headers={'Origin':url,'X-WB':'4'},data={'actor':'admin',**body})
        assert res.ok,res.status
        return res.json()
    restored=post('write',dict(kind='restore',rev=old['rev'],stamp=old['stamp'],body=old['data']))
    assert restored['epoch']!=old['epoch']
    phone.context.set_offline(False)
    phone.wait_for_selector('#syncIndicator[data-tone=danger]')
    assert not rows(prefix+'E')
    post('revoke',{'device':phone.evaluate("localStorage.getItem('wenbin:device:v5')")})
    phone.reload()
    phone.wait_for_selector('#account')
    assert not phone.evaluate("localStorage.getItem('wenbin:personal:v5')")
    assert not errors,errors
    print('Restore barrier, server-side device revocation and fresh login requirement OK',flush=True)
    browser.close()
