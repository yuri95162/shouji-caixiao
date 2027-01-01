"""Provide browser tests their own fixtures, even on a freshly initialized test instance."""
def seed(page, url, tag, inventory=False):
    assert url.startswith('http://127.0.0.1:')
    api = page.request
    head = api.get(url + '/api/state').json()
    def write(kind, **args):
        res = api.post(url+'/api/write', headers={'Origin':url,'X-WB':'4'},
                       data=dict(actor='admin',rev=head['rev'],kind=kind,**args))
        assert res.ok, res.status
        return res.json()
    initial = head['rev']
    if not head['data']['contacts']:
        head = write('contacts',body={'contacts':[dict(id='fixture-'+tag,name='测试单位'+tag,type='客户')]})
    if inventory and not any(x['status']=='在库' for x in head['data']['inventory']):
        head = write('order',order=dict(side='in',subtype='采购入库',remark='',
                     contactId=head['data']['contacts'][0]['id'],
                     lines=[dict(sn='FIX'+tag.upper(),productId=head['data']['products'][0]['id'],price='10')]))
    if initial != head['rev']:
        page.reload()
        page.wait_for_selector('.profile')
