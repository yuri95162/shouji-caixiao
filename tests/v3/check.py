"""Run against the single built HTML in a temporary in-memory browser session."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json,os,shutil
from datetime import datetime

url="http://localhost:3000/"
html=Path(__file__).resolve().parents[2]/'public/index.html'
shots=os.getenv("WB_SCREENSHOTS")
def shot(name,full=False):
    if shots:
        p.wait_for_timeout(230)
        p.screenshot(path=str(Path(shots)/(name+'.png')),full_page=full)
def sel(act,id=None):
    return '[data-act="'+act+'"]'+('' if id is None else '[data-id="'+str(id)+'"]')
def click(act,id=None,root=''):
    p.locator(root+sel(act,id)).filter(visible=True).first.click()
    if act in ["operator","confirm","switchBook"]:p.wait_for_timeout(150)
def goto(page):
    if p.viewport_size['width']<=960:
        if page in ['home','stock','records']:click('go',page,'#dock ')
        else:
            click('more')
            click('go',page,'dialog ')
    else:click('go',page,'#side ')
def fill(id,text):p.fill('#'+id,text)
def enter(id,text):
    fill(id,text)
    p.press('#'+id,"Enter")
def db(mode='live'):return p.evaluate("mode=>JSON.parse(localStorage.getItem('wenbin:v3:'+mode))",mode)
def submit():
    click('review');click('confirm')
    p.wait_for_selector('#query')
def no_error():
    assert not errors,errors
    assert p.locator('svg.ico:empty').count()==0,p.locator('svg.ico:empty').evaluate_all("els=>els.map(el=>el.parentElement.outerHTML)")
def choose_file(action,content,name='backup.json'):
    with p.expect_file_chooser() as chooser:click(action)
    chooser.value.set_files(dict(name=name,mimeType="text/csv" if name.endswith('.csv') else "application/json",buffer=content))
    p.wait_for_timeout(150)
def notice(text):
    p.wait_for_function("(text)=>document.querySelector('#status').textContent.includes(text)",arg=text)
    assert text in p.inner_text('#status'),(text,p.inner_text('#status'))
def verify_sizes():
    for w,h in [(320,640),(360,780),(390,844),(430,932),(680,800),(768,1024),(820,1180),(960,740),(1024,768),(1181,800),(1280,720),(1440,920),(1920,1080)]:
        p.set_viewport_size({"width":w,"height":h})
        for key in ['home','in','out','stock','products','contacts','records','finance','settings','backup']:
            p.locator('#side .nav-item[data-id="'+key+'"]').evaluate('el=>el.click()')
            issues=p.evaluate("""()=>[document.body,...document.querySelectorAll('#main, .grid-row, .card:not(.metric), .bar-inner, .page-title, .ring-and-key,.metric, .card-head, .totals, .filterbar, #dock')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.id || el.className,el.scrollWidth-el.clientWidth])""")
            assert not issues,(w,key,issues)
            no_error()
            if w in [390,1280]:
                shot(key+str(w))
        print('layout OK',w,flush=True)

def flow():
    assert "128" in p.inner_text('.metric.blue')
    no_error()
    click('theme');shot('dark');click('theme')
    for prd in ['month','quarter','year','7']:
        click('period',prd)
        assert p.locator('.plot circle').count()>0
    for group in ['brand','storage','color','model']:
        p.select_option('#group',group)
        assert p.locator('.legend button').count()>=2
    click('slice','0','.legend ')
    assert '42 台' in p.inner_text('.totals')
    goto('home');click('metric','out');assert '共 2 条' in p.inner_text('#rows')
    goto('home');click('search');fill('global','OUT00119');click('detail','OUT00119','dialog ')
    shot('recordDialog');click('close',root='dialog:last-of-type ');click('close')
    click('mode');click('switchBook','live')
    p.wait_for_selector('.blank')
    assert '正式账本' in p.inner_text('#bar')
    shot('empty')
    goto('in');p.check('#repeat')
    enter('skuInput','mtp03');enter('snInput','abc100')
    enter('snInput','ABC100');notice('重复')
    enter('snInput','abc200');assert len(p.locator('[data-price]').all())==2
    click('batchPrice');fill('batchPrice','1680.09');click('confirm')
    p.locator('[data-price="0"]').fill("0.005");click("review");notice("有效单价")
    p.locator('[data-price="0"]').fill("1700.01");fill('remark','备注 <测试>')
    click('choosePartner');click('addFromPicker','contacts')
    fill('eName','数字科技 & <样品>');fill('eInitial','szkj');click('confirm')
    p.wait_for_selector('dialog',state='detached');shot('orderReady');submit()
    d=db()
    assert d['records'][0]['totalCost']==3380.10 and d['contacts'][0]['useCount']==1
    assert '数字科技 & <样品>' in p.inner_text('#rows')
    goto('stock');click('stockDetail',d['inventory'][0]['id']);click('editStock')
    fill('fixSn','abc200');click('confirm');notice('已存在')
    fill('fixSn','NewSN01');fill('fixCost','1720.03');click('confirm')
    d=db()
    assert d['records'][0]['snPrices']==dict(NEWSN01=1720.03,ABC200=1680.09)
    assert d['records'][0]['totalCost']==3400.12
    click('stockDetail',d['inventory'][1]['id']);click('deleteStock');click('confirm')
    assert db()['records'][0]['totalCost']==1720.03
    p.reload(); goto("out");enter('snInput','newsn01')
    p.locator('[data-price]').fill('2000.04');click('choosePartner');click('usePartner')
    submit();d=db()
    assert d['records'][-1]['totalProfit']==280.01
    goto('finance');click('range','day')
    assert '¥280.01' in p.inner_text('.totals')
    goto('out');enter('snInput','NEWSN01');notice('不在库')
    goto('in');p.select_option('#subtype','退货入库');enter('snInput','NeWSN01')
    assert p.locator('[data-price]').input_value()=='2000.04'
    submit();p.reload();goto("finance")
    assert '¥0' in p.inner_text('.totals') and '¥280.01' not in p.inner_text('.totals')
    goto('stock');assert '¥1,720.03' in p.inner_text('.totals')
    click('stockDetail');click('outOne');p.select_option('#subtype','调拨出库')
    p.locator('[data-price]').fill('2222');click('choosePartner');click('usePartner');submit()
    goto('finance')
    assert '共 2 条' in p.inner_text('.pager') and '2,222' not in p.inner_text('.totals')
    print('orders / reconciliation OK',flush=True)
    goto('products');click('newItem');fill('eSku','a123CH/A');fill('eBrand','Apple');fill('eModel','测试');fill('eStorage','256GB');click('confirm')
    fill('query','a123ch/a');assert '共 1 条' in p.inner_text('.pager')
    with p.expect_download() as ex: click('exportFile')
    csv=ex.value.path().read_text(encoding='utf-8-sig')
    assert 'A123CH/A' in csv and 'MTP03' not in csv
    goto('contacts');click('importFile')
    choose_file('readCSV','单位名称,首字母,单位类型,联系人,联系电话,详细地址,使用次数\n"测试,单位",CS,客户,王,13800000000,"地址\n二行",3\n"测试,单位",CS,客户,王,,,0\n'.encode(),'c.csv')
    click('confirm')
    assert len(db()['contacts'])==2 and db()['contacts'][1]['address']=='地址\n二行'
    goto('backup')
    with p.expect_download() as ex:click('backupFile')
    dump=ex.value.path().read_bytes()
    old=json.loads(dump)
    assert old['book']=='live' and len(old['data']['inventory'])==2
    invalid=json.loads(dump);invalid['data']['inventory'][0]['status']='??'
    choose_file('restore',json.dumps(invalid).encode());notice('无效')
    choose_file('restore',dump);click('confirm');p.wait_for_selector('.graph')
    assert len(db()['records'])==4
    no_error()
    print('CSV & JSON import and export OK',flush=True)
    p.set_viewport_size(dict(width=390,height=844))
    goto('in');click('chooseModel');click('useModel','1');enter('snInput','SN2026');p.locator('[data-price]').fill('123.18')
    click('choosePartner');click('usePartner');shot('orderMobile');submit();assert len(db()['records'])==5
    goto('home');click('quick');click('quickScan','out')
    p.wait_for_selector('#readout');p.wait_for_timeout(250)
    shot('cameraFallback');click('close',root='dialog ')
    no_error()
    print('mobile order and camera fallback OK',flush=True)

def migration():
    v2={'inventory':[dict(id=42,productId=1,sn='newkey',inboundId='IN00101',status='在库',purchasePrice=85.99,inboundDate='2024/7/11 00:00:00')],
        'products':[dict(id=1,sku='MTP03',brand='Apple',model='iPhone 15',storage='128GB',color='黑色')],
        'records':[dict(id='IN00101',date='2024/7/11 00:00:00',supplier='A',snPrices={'OLDKEY':77},quantity=1,totalCost=77,type='入库',subtype='采购入库',items=[dict(sn='newkey',productId='1',productInfo='Apple iPhone 15 128GB 黑色')])],
        'settings':{'operator':'管理员','lastOrderNumber':1},'contacts':[]}
    p.evaluate("""v=>{localStorage.clear();for(const [k,data] of Object.entries(v))localStorage.setItem('phone_'+k,JSON.stringify(data))}""",v2)
    p.reload();goto('stock')
    assert '¥85.99' in p.inner_text('#rows')
    goto('settings');fill('operator','小明');click('operator')
    d=db()
    assert d['settings']['lastOrderNumber']==101 and d['records'][0]['snPrices']=={'NEWKEY':85.99}
    assert p.evaluate('JSON.parse(localStorage.phone_records)[0].totalCost')==77
    goto('backup');choose_file('restore',json.dumps(dict(app='手机采销系统',version=2,data=v2)).encode())
    assert '修正' in p.inner_text('dialog')
    click('confirm');p.wait_for_selector('.graph')
    goto('records');fill('from','2024-07-11');fill('to','2024-07-11')
    assert 'IN00101' in p.inner_text('#rows')
    print('V2 migration and repair OK',flush=True)
    p.evaluate("""()=>{const old=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){ if(k==='wenbin:v3:live')throw new DOMException('full','QuotaExceededError');old.call(this,k,v)}}""")
    goto('settings');fill('operator','不保存');click('operator');notice('未保存')
    assert db()['settings']['operator']=='管理员'
    p.reload()
    p.evaluate("""()=>{localStorage.setItem('wenbin:v3:live','bad json')}""")
    p.reload();p.wait_for_selector('.failed')
    assert p.evaluate("""()=>localStorage.getItem('wenbin:v3:live')""")=='bad json'
    choose_file('restore',json.dumps(dict(version=2,data=v2)).encode());click('confirm');p.wait_for_selector('.graph')
    assert db()['inventory'][0]['sn']=='NEWKEY'
    print('storage failures and recovery OK',flush=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which("chromium"),args=["--no-sandbox"])
    def new_page():
        page=browser.new_page(reduced_motion='reduce',locale='zh-CN',viewport=dict(width=1440,height=900),timezone_id='Asia/Shanghai')
        page.set_default_timeout(3000)
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.route(url,lambda route:route.fulfill(path=str(html),content_type='text/html; charset=utf-8'))
        page.goto(url)
        return page
    errors=[]
    p=new_page()
    try:
        if not os.getenv("QUICK"):flow()
        migration()
        p.close()
        p=new_page()
        verify_sizes()
    except Exception as e:
        print('Failed',errors, p.inner_text("body")[-640:])
        shot('failed',True)
        raise
    finally:browser.close()
