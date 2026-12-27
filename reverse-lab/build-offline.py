"""Generate the classic web worker and self-contained offline HTML from public source.
Run from this directory: python build-offline.py. No external dependencies.
"""
from pathlib import Path
import base64
import json
import re

ROOT = Path(__file__).resolve().parent
def read(name): return (ROOT / name).read_text(encoding="utf-8")
def write(name, text): (ROOT / name).write_text(text, encoding="utf-8")
def strip_exports(text):
    return text.replace("export async function ", "async function ").replace("export function ", "function ")
def replace_once(text, old, new, n=1):
    if text.count(old) != n:
        raise ValueError(f"Expected {n} occurrence(s) of {old[:80]!r}")
    return text.replace(old, new)

core = strip_exports(read("core.mjs"))
view = strip_exports(read("expert-table.mjs"))
worker = core + "\n" + read("worker.mjs").split("\n", 1)[1]
write("worker.js", worker)
html = read("index.html")
version = re.search(r'<script type="module" src="\./app\.mjs\?v=([0-9]+)"></script>',html).group(1)
app = read("app.mjs").split("\n", 1)[1]
app = replace_once(app, f"new Worker('./worker.js?v={version}')",
    "(()=>{const url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));try{return new Worker(url)}finally{URL.revokeObjectURL(url)}})()",n=2)
app = replace_once(app,
    "const files=await Promise.all(paths.map(async path=>{const r=await fetch(path,{credentials:'same-origin'});if(!r.ok)throw Error('Не удалось загрузить тестовую деталь ('+r.status+').');return new File([await r.arrayBuffer()],path.split('/').pop())}));",
    "const files=paths.map(path=>new File([Uint8Array.from(atob(embeddedFiles[path]),c=>c.charCodeAt(0))],path.split('/').pop()));")
app = replace_once(app,
    "el('exampleScanLink').href=paths[0];el('exampleCADLink').href=paths[1];el('exampleMetaLink').href=info.meta;",
    "el('exampleScanLink').href='data:application/octet-stream;base64,'+embeddedFiles[paths[0]];el('exampleCADLink').href='data:application/octet-stream;base64,'+embeddedFiles[paths[1]];el('exampleMetaLink').href='data:application/json;base64,'+embeddedFiles[info.meta];")
app = replace_once(app, "&&typeof fetch==='function'","")
assets={f"./example/{p.name}":base64.b64encode(p.read_bytes()).decode("ascii") for p in sorted((ROOT/"example").iterdir()) if p.suffix in {".json",".ply",".stl"}}
emit=lambda obj:json.dumps(obj,ensure_ascii=False).replace("</script","<\\/script")
script = "const workerSource="+emit(worker)+";\nconst embeddedFiles="+emit(assets)+";\n"+core+"\n"+view+"\n"+app
html=replace_once(html,f'<script type="module" src="./app.mjs?v={version}"></script>',"<script>\n"+script+"\n</script>")
html=html.replace('href="./registration-template.csv"','href="data:text/csv;base64,'+base64.b64encode((ROOT/"registration-template.csv").read_bytes()).decode()+'"')
html=html.replace('href="./about.html"','href="https://step3dlab.github.io/STEP_3D/reverse-lab/about.html"')
write("offline.html",html)
print(f"Generated worker and offline HTML; {len(assets)} embedded demo files.")
