"""Receipt and backup regressions. Run only on the dedicated test database."""
import copy
import os
import secrets
from pathlib import Path
import requests

assert os.environ.get('WB_TEST') == '1'
env = dict(x.split('=', 1) for x in Path(os.getenv('WB_ENV', '.env')).read_text().splitlines() if '=' in x)
base = env['APP_ORIGIN']
assert base.startswith('http://127.0.0.1:')
uid = secrets.token_hex(6)
staff, password = 'audit' + uid, secrets.token_hex(14)


def post(client, endpoint, packet, status=200):
    r = client.post(base + '/api/' + endpoint, json=packet, timeout=30)
    assert r.status_code == status, (endpoint, r.status_code, r.text[:130])
    return r.json()


def session(name, key):
    client = requests.Session()
    client.headers.update({'Origin': base, 'X-WB': '4'})
    post(client, 'login', dict(name=name, password=key))
    return client


def state():
    return admin.get(base + '/api/state', timeout=20).json()


def write(kind, status=200, **fields):
    latest = state()
    return post(admin, 'write', dict(actor='admin', kind=kind, rev=latest['rev'], **fields), status)


admin = session('admin', env['ADMIN_PASSWORD'])
post(admin, 'team', dict(actor='admin', name=staff, password=password))
employee = session(staff, password)
before = state()
data = before['data']
for field in ['contacts', 'products', 'records', 'inventory']:
    write('restore', 400, body={**data, field: [None]})
for bad in [{'settings': None}, {'book': 'demo'}, {'version': 4},
            {'settings': {'lastOrderNumber': 9007199254740991}},
            {'settings': {'lastOrderNumber': 999999999999}},
            {'settings': {'lastOrderNumber': '1e9'}}]:
    write('restore', 400, body={**data, **bad})
write('restore', 400, body=data, book='demo')
write('restore', 400, body=data, version=4)
write('restore', 409, body=data, stamp='old-branch')
assert state()['rev'] == before['rev']
print('Malformed rows, metadata, sequence and stale branch rejected without advancing rev')
contact = dict(id=uid, name='复核' + uid, type='客户')
current = write('contacts', body=dict(contacts=data['contacts'] + [contact]))
sn = 'QA' + uid.upper()
model = current['data']['products'][0]['id']
line = dict(sn=sn, price='100.05', productId=model)
purchase = write('order', order=dict(side='in', subtype='采购入库', contactId=uid, lines=[line], remark=''))
x = next(row for row in purchase['data']['inventory'] if row['sn'] == sn)
req = secrets.token_hex(16)
sale = dict(side='out', subtype='销售出库', lines=[dict(sn=sn, stockId=x['id'], price='120.01')],
            contactId=uid, remark='回执复核')
packet = dict(actor=staff, rev=purchase['rev'], stamp=purchase['stamp'], requestId=req, kind='order', order=sale)
result = post(employee, 'write', packet)
assert post(employee, 'write', packet)['replayed']
url = base + '/api/receipt/' + req
confirmed = employee.get(url).json()
assert confirmed['receipt'] == result['receipt'] and confirmed['data']['records'] == []
assert admin.get(url).json()['receipt'] is None
saved = state()['data']
# Removing the sale by JSON recovery must never acknowledge the original receipt.
write('restore', body=purchase['data'])
assert employee.get(url).status_code == 409
post(employee, 'write', packet, 409)
changed = copy.deepcopy(saved)
changed['records'][-1]['remark'] = '另一笔业务'
write('restore', body=changed)
assert employee.get(url).status_code == 409
post(employee, 'write', packet, 409)
assert state()['data']['records'][-1]['remark'] == '另一笔业务'
write('restore', body=data)
print('Employee sale confirmed once, restored missing/changed receipt and replay blocked')
