"""Simultaneous offline tabs must share one order queue and one sending owner."""
import os, secrets, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixtures import seed

assert os.environ.get('WB_TEST') == '1'
env = dict(x.split('=', 1) for x in Path(os.getenv('WB_ENV','.env')).read_text().splitlines() if '=' in x)
url = env['APP_ORIGIN']
assert url.startswith('http://127.0.0.1:')
sn = 'TABS'+secrets.token_hex(5).upper()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
    context = browser.new_context(reduced_motion='reduce')
    errors, sent = [], []
    context.on('weberror',lambda e: errors.append(str(e.error)))
    context.on('request',lambda r: sent.append(r) if r.url.endswith('/api/write') else None)
    p = context.new_page()
    p.goto(url)
    p.fill('#account','admin')
    p.fill('#pass',env['ADMIN_PASSWORD'])
    p.click('#login button')
    p.wait_for_selector('#syncIndicator[data-tone=ok]')
    seed(p,url,sn)
    p.wait_for_selector('#syncIndicator[data-tone=ok]')
    context.set_offline(True)
    p.locator('#side [data-id=in]').first.click()
    p.fill('#skuInput','MTP03')
    p.press('#skuInput','Enter')
    p.fill('#snInput',sn)
    p.press('#snInput','Enter')
    p.fill('[data-price]','12.34')
    for action in ('choosePartner','usePartner','review','confirm'):
        p.locator('[data-act='+action+']:visible').first.click()
    p.wait_for_selector('dialog',state='detached')
    other = context.new_page()
    other.goto(url)
    other.wait_for_selector('#syncIndicator[data-tone=local]')
    assert '1 笔' in other.inner_text('#syncIndicator')
    sent.clear()
    context.set_offline(False)
    for tab in (p,other):
        tab.wait_for_selector('#syncIndicator[data-tone=ok]')
        assert '保存异常' not in tab.inner_text('body')
    data = p.request.get(url+'/api/state').json()['data']
    assert len([r for r in data['records'] if sn in r['snPrices']])==1
    assert len(sent)==1, len(sent)
    assert not errors, errors
    print('Two tabs reconnected with one pending order, one POST, one cloud receipt, both synced')
    browser.close()
