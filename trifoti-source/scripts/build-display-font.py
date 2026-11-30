"""Build the common-script home-page face from the shipped variable Unbounded.
Latin-1, Cyrillic, combining diacritics, and UI punctuation use the new face.
Existing full WOFF2 and TTF are not changed; remaining cmap entries use the full face.
Requires local fontTools and Node with Brotli. No network.
"""
from pathlib import Path
import os
os.chdir(Path(__file__).resolve().parents[2])
from types import SimpleNamespace
from fontTools import subset
from fontTools.ttLib import TTFont, woff2
import subprocess, io, re
def put(p,data):
    p=Path(p);q=p.with_suffix('.new');q.write_bytes(data if isinstance(data,bytes) else data.encode());os.replace(q,p)
def brotli(data,**kw):
    return subprocess.run(['node','-e', "const z=require('node:zlib');process.stdout.write(z.brotliCompressSync(require('node:fs').readFileSync(0),{params:{[z.constants.BROTLI_PARAM_MODE]:z.constants.BROTLI_MODE_FONT,[z.constants.BROTLI_PARAM_QUALITY]:11}}))"],input=data,stdout=subprocess.PIPE,check=True).stdout
woff2.brotli=SimpleNamespace(compress=brotli,MODE_FONT=2);woff2.haveBrotli=True
f=TTFont('trifoti/assets/fonts/unbounded.ttf',recalcTimestamp=False)
all_points=set(f.getBestCmap())
primary={c for c in all_points if c<=0xff or 0x0300<=c<=0x036f or 0x0400<=c<=0x052f or c>=0x2000 and not (0x2c00<=c<=0xabff)}
o=subset.Options();o.recalc_timestamp=False;o.name_IDs=['*'];o.name_languages=['*'];o.name_legacy=True;o.layout_features=['*']
s=subset.Subsetter(options=o);s.populate(unicodes=primary);s.subset(f)
assert set(f.getBestCmap())==primary
for n in f['name'].names:
    if n.nameID in (1,4,6,16):
        n.string={1:'Trifoti Display',4:'Trifoti Display',6:'TrifotiDisplay',16:'Trifoti Display'}[n.nameID].encode(n.getEncoding())
f.flavor='woff2';b=io.BytesIO();f.save(b);font=b.getvalue()
def ranges(values):
    runs=[]
    for n in sorted(values):
        if runs and runs[-1][1]+1==n:runs[-1][1]=n
        else:runs.append([n,n])
    return ','.join('U+%X'%lo+('-%X'%hi if hi>lo else '') for lo,hi in runs)
for root in ['trifoti','docs/trifoti','trifoti-source/dist']:
    put(root+'/assets/fonts/trifoti-display.woff2',font)
for name in ['trifoti/style.css','docs/trifoti/style.css','trifoti-source/dist/style.css','trifoti/warm/style.css','docs/trifoti/warm/style.css']:
    p=Path(name);data=p.read_text()
    data=re.sub(r";unicode-range:[^}]+(?=\})", '',data, count=1) if 'trifoti-display.woff2' in data else data
    data=re.sub(r'/\* Unbounded subset for common script coverage; exact outlines, SIL OFL\. \*/\n@font-face\{[^}]*trifoti-display\.woff2[^}]*\}\n', '', data, count=1)
    m=re.search(r"@font-face\{font-family:Unbounded;src:url\('([^']+)unbounded.woff2'\) format\('woff2'\);font-weight:200 900;font-display:swap\}",data)
    assert m
    base=m[1]
    patch=m[0][:-1]+';unicode-range:'+ranges(all_points-primary)+'}'
    patch+='\n/* Unbounded subset for common script coverage; exact outlines, SIL OFL. */\n'
    patch+=m[0][:-1].replace('unbounded.woff2','trifoti-display.woff2')+';unicode-range:'+ranges(primary)+'}'
    put(p,data.replace(m[0],patch,1))
for name in ['trifoti/index.html','docs/trifoti/index.html','trifoti-source/dist/index.html','trifoti/warm/index.html','docs/trifoti/warm/index.html']:
    p=Path(name);text=p.read_text().replace('&amp;font=20261130-common','')
    text,count=re.subn(r'(href="style\.css\?[^"]+)"',r'\1&amp;font=20261130-common"',text,count=1)
    assert count==1;put(p,text)
print('subset',len(primary),'of',len(all_points),'code points,',len(font),'bytes')

put('trifoti-source/warm/runtime/style.css',Path('trifoti/warm/style.css').read_text())
