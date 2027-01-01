"""Run only against a disposable local Compose stack with a test .env file."""
import os, secrets, json, requests, concurrent.futures, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
assert os.environ.get('WB_TEST')=='1','Only use WB_TEST=1 on disposable data'
env=dict(x.split('=',1) for x in Path(os.getenv('WB_ENV','.env')).read_text().splitlines() if '=' in x)
url=env['APP_ORIGIN']
assert url.startswith('http://127.0.0.1:')
admin=env['ADMIN_PASSWORD']
uid=secrets.token_hex(5)
staff='staff'+uid
pwd=secrets.token_hex(12)
def client():
 s=requests.Session()
 s.trust_env=False
 s.headers.update({'Origin':url,'X-WB':'4'})
 return s
def post(s,path,data,code=200):
 r=s.post(url+'/api/'+path,json=data)
 assert r.status_code==code,(path,r.status_code,r.text[:140])
 return r.json()
def state(s):return s.get(url+'/api/state').json()
a,b=client(),client()
assert a.get(url+'/api/state').status_code==401
post(a,'login',dict(name='admin',password=admin))
post(a,'team',dict(actor='admin',name=staff,password=pwd))
post(b,'login',dict(name=staff,password=pwd))
assert b.get(url+'/api/team').status_code==403
post(b,'write',dict(actor=staff,kind='restore',rev=state(b)['rev']),403)
s=state(a)
d=s['data']
d['contacts'].append(dict(id=uid,name='单位'+uid,type='客户',initial='WB'))
post(a,'write',dict(actor='admin',kind='contacts',rev=s['rev'],body=d))
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
 errors=[]
 def ui(name,secret,width):
  p=browser.new_page(viewport={'width':width,'height':850},reduced_motion='reduce')
  p.set_default_timeout(9000)
  p.on('pageerror',lambda e:errors.append(str(e)))
  p.goto(url)
  p.fill('#account',name)
  p.fill('#pass',secret)
  p.uncheck('#privateDevice')  # exercise the retained online/legacy path
  p.click('#login button')
  p.wait_for_selector('.profile' if width>960 else '#skuInput')
  assert p.evaluate('document.body.scrollWidth<=innerWidth')
  return p
 manager=ui('admin',admin,1366)
 phone=ui(staff,pwd,390)
 prior=manager.inner_text('.metric.blue')
 phone.fill('#skuInput','MTP03')
 phone.press('#skuInput','Enter')
 phone.fill('#snInput',uid)
 phone.press('#snInput','Enter')
 phone.fill('[data-price]','1800.19')
 phone.click('[data-act=choosePartner]')
 phone.click('[data-act=usePartner][data-id="'+uid+'"]')
 phone.click('[data-act=review]')
 phone.click('[data-act=confirm]')
 phone.wait_for_selector('dialog',state='detached')
 manager.wait_for_function('v=>document.querySelector(".metric.blue").innerText!==v',arg=prior)
 assert not errors,errors
 print('Two browser logins, employee receipt and dashboard sync passed',flush=True)
 browser.close()
s=state(b)
assert 'purchasePrice' not in json.dumps(s) and not s['data']['records']
x=next(x for x in s['data']['inventory'] if x['sn']==uid.upper())
line=dict(sn=x['sn'],stockId=x['id'],price='2300.20',purchasePrice=0)
order=dict(side='out',subtype='销售出库',contactId=uid,remark='',lines=[line])
def submit(client_actor):
 session,name=client_actor
 return session.post(url+'/api/write',json=dict(kind='order',order=order,rev=s['rev'],actor=name)).status_code
with concurrent.futures.ThreadPoolExecutor() as ex:
 assert sorted(ex.map(submit,[(a,'admin'),(b,staff)]))==[200,409]
s=state(a)
assert s['data']['records'][-1]['totalProfit']==500.01
assert s['data']['records'][-2]['operator']==staff
post(a,'write',dict(actor='admin',kind='restore',rev=s['rev'],body=s['data']))
post(a,'team',dict(actor='admin',name=staff,enabled=False))
assert b.get(url+'/api/state').status_code==401
assert any('销售出库' in l['event'] for l in a.get(url+'/api/team').json()['logs'])
print('Staff isolation, contention, server price, restore, audit and session revocation passed')
s=state(a)
packet=dict(actor='admin',kind='order',order=dict(side='in',subtype='采购入库',contactId=uid,remark='',lines=[dict(sn='RE'+uid,productId=1,price='19.28')]),requestId=secrets.token_hex(16),rev=s['rev'])
first=post(a,'write',packet)
again=post(a,'write',packet)
assert again['replayed'] and first['receipt']==again['receipt'] and first['rev']==again['rev']==s['rev']+1
packet['order']['remark']='changed'
post(a,'write',packet,409)
s=state(a)
row=s['data']['inventory'][-1]
assert len(s['data']['records'])==len(d['records'])+3
post(a,'write',dict(kind='stock',actor='admin',rev=s['rev'],edit=dict(id=row['id'],sn=row['sn'],cost='-1')),400)
post(a,'write',dict(kind='restore',actor='admin',rev=s['rev'],body={**s['data'],'inventory':[]}),400)
assert state(a)==s
fixed=post(a,'write',dict(kind='stock',actor='admin',rev=s['rev'],edit=dict(id=row['id'],sn=row['sn'],cost='19.29')))
assert fixed['data']['records'][-1]['totalCost']==19.29
print('Idempotent order, rejected restore rollback and stock correction OK')
contacts=fixed['data']['contacts']
sales_id=fixed['data']['records'][-2]['id']
post(a,'write',dict(actor='admin',kind='contacts',rev=fixed['rev'],body=dict(contacts=[x for x in contacts if x['id']!=uid])),400)
next(x for x in contacts if x['id']==uid)['name']='改名'+uid
renamed=post(a,'write',dict(actor='admin',kind='contacts',rev=fixed['rev'],body=dict(contacts=contacts)))
refund=dict(side='in',subtype='退货入库',contactId=uid,remark='',lines=[dict(sn=uid,originalId=sales_id,price='2300.20')])
returned=post(a,'write',dict(actor='admin',kind='order',rev=renamed['rev'],order=refund))
assert returned['data']['records'][-1]['totalProfit']==-500.01
post(a,'write',dict(actor='admin',kind='restore',rev=returned['rev'],body=returned['data']))
print('Referenced customer deletion blocked, rename, refund and reimport passed')
s=state(a)
linked=s['data']['inventory'][-1]
r=post(a,'write',dict(actor='admin',kind='stock',rev=s['rev'],edit=dict(id=linked['id'],remove=True)),400)
assert '退货' in r['error'] and s==state(a)
assert '1000' in post(a,'write',dict(actor='admin',kind='order',rev=s['rev'],order={**order,'lines':[line]*1001}),400)['error']
assert '品牌' in post(a,'write',dict(actor='admin',kind='products',rev=s['rev'],body=dict(products=[{**s['data']['products'][0],'brand':'A'*81}])),400)['error']
last=s['data']['settings']['lastOrderNumber']
old={**s['data'],'inventory':[],'records':[],'settings':{'lastOrderNumber':0}}
for _ in range(6):
 t=post(a,'write',dict(actor='admin',kind='restore',rev=s['rev'],body=old))
 assert t['data']['settings']['lastOrderNumber']==last
 rows=a.get(url+'/api/prior').json()
 assert rows[0]['rev']==s['rev']
 prev=a.get(url+'/api/prior/'+str(s['rev'])).json()
 assert prev['records']==s['data']['records']
 s=post(a,'write',dict(actor='admin',kind='restore',rev=t['rev'],body=prev))
assert s['data']['settings']['lastOrderNumber']==last
post(a,'team',dict(actor='admin',name=staff,enabled=True))
post(b,'login',dict(name=staff,password=pwd))
assert b.get(url+'/api/prior').status_code==403
post(a,'team',dict(actor='admin',name=staff,reset=True,password=secrets.token_hex(12)))
assert b.get(url+'/api/state').status_code==401
post(a,'team',dict(actor='admin',name=staff,enabled=False))
print('Protected refunds, line/field limits, historical snapshots, numbering and reset passed',flush=True)
