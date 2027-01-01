"""Use an in-memory WebDAV endpoint and an offline canvas camera to exercise the real browser code."""
from pathlib import Path
import shutil, json
from playwright.sync_api import sync_playwright

url="http://localhost:3000/"
html=Path(__file__).resolve().parents[2]/'public/index.html'

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
    ctx=browser.new_context(reduced_motion='reduce')
    ctx.route(url,lambda route:route.fulfill(path=str(html),content_type='text/html; charset=utf-8'))
    p=ctx.new_page()
    p.set_default_timeout(4500)
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.goto(url)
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
        window.BarcodeDetector=undefined;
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
    p.evaluate("""()=>{window.uploads={};window.fetch=async(url,opts)=>{
        if(!url.startsWith('https://dav.invalid/')) throw Error('unexpected request')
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
    data=p.evaluate('window.uploads')
    assert len(data)==2 and 'EXAMPLE_TEST_VALUE' not in data['latest.json']
    assert len(json.loads(data['latest.json'])['data']['records'])==119
    click('cloudList');click('cloudRestore')
    assert '128 台' in p.inner_text('dialog')
    click('close')
    print("WebDAV mock upload, listing, preview, password exclusion OK",flush=True)
    p.locator('#side .nav-item[data-id="settings"]').click()
    p.fill('#operator','窗口一')
    other=ctx.new_page()
    other.goto(url)
    other.locator('#side .nav-item[data-id="settings"]').click()
    other.fill('#operator','窗口二')
    other.locator('[data-act="operator"]').click()
    other.wait_for_function("()=>document.querySelector('#status').textContent.includes('已保存')")
    click("operator")
    p.wait_for_function("()=>document.querySelector('#status').textContent.includes('其他窗口')")
    assert p.evaluate("JSON.parse(localStorage.getItem('wenbin:v3:demo')).settings.operator")=='窗口二'
    assert not errors,errors
    print("Stale write rejected OK",flush=True)
    browser.close()
