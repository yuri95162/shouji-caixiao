from pathlib import Path
import re, json
root=Path(__file__).resolve().parent
src=root/'src'
lib=root/'node_modules'
def read(p): return p.read_text(encoding="utf8")
js="\n".join(read(src/(s+'.js')) for s in ['core','ui','dashboard','lists','orders','files','camera','app','offline','projection','personal','sync-view','cloud'])
js="const WORKER_SOURCE="+json.dumps(read(src/'worker.js'))+";\n"+js
icons={}
for p in (lib/'lucide-static/icons').glob('*.svg'):
    if re.search("['\"]"+p.stem+"['\"]",js):
        icons[p.stem]=re.search(r'<svg[^>]*>(.*)</svg>',read(p),re.S).group(1).strip()
zxing=read(lib/'@zxing/library/umd/index.min.js').split('//# sourceMappingURL=')[0]
licenses='\n'.join(n+'\n'+read(lib/n/'LICENSE') for n in ['lucide-static','@zxing/library'])
app_version=json.loads(read(root/'package.json'))['version']
html=read(src/'template.html').replace('/*STYLE*/',read(src/'style.css')).replace('/*ICONS*/',json.dumps(icons,sort_keys=True)).replace('/*APP*/',js).replace('/*LIBRARY*/',zxing).replace('LICENSES', licenses).replace('__APP_VERSION__',app_version)
(root/'web').mkdir(exist_ok=True)
(root/'web/index.html').write_text(html,encoding="utf8")
print('Cloud client:',len(html.encode()),'bytes;',len(icons),'icons')

from urllib.parse import unquote
icon=unquote(re.search(r'data:image/svg\+xml,([^"]+)',html).group(1))
(root/'web/icon.svg').write_text(icon)
# Render the two white polygon layers of the app mark on an opaque mask-safe background.
import struct, zlib
def png_icon(size):
    def chunk(kind, data):
        return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
    raw=bytearray()
    for j in range(size):
        raw.append(0)
        y=(j+.5)*32/size
        for i in range(size):
            x=abs((i+.5)*32/size-16)
            d=max(min(12-x,y-5-x/2,17-x/2-y),min(12-x,y-20+x/2,27-x/2-y))
            alpha=min(1,max(0,.5+d*size/32))
            raw.extend(round(c+(255-c)*alpha) for c in (37,105,255))
    return (bytes.fromhex('89504e470d0a1a0a')+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,2,0,0,0))+
            chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b''))
for size in (180,192,512):
    (root/f'web/icon-{size}.png').write_bytes(png_icon(size))
(root/'web/manifest.webmanifest').write_text(json.dumps({
    'name':'手机采销系统','short_name':'手机采销','version':app_version,'description':'支持手机与电脑、离线开单和自动同步的采销管理系统。','display':'standalone','start_url':'/',
    'theme_color':'#246df8','background_color':'#f5f7fb',
    'icons':[{'src':f'/icon-{n}.png','sizes':f'{n}x{n}','type':'image/png','purpose':purpose} for n,purpose in ((192,'any'),(512,'any'),(512,'maskable'))]
}))
import hashlib
worker=read(src/'sw.js')
version=hashlib.sha256((html+worker).encode()).hexdigest()[:16]
(root/'web/sw.js').write_text(worker.replace('__BUILD__',version),encoding='utf8')
