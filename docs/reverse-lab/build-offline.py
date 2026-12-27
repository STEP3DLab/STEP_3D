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

def module(name):
    source = re.sub(r"^import .*?$", "", read(name + ".mjs"), flags=re.M)
    return strip_exports(source)

core = "\n".join(module(name) for name in ("step", "icp", "measurements", "core", "heatmap"))
view = strip_exports(read("expert-table.mjs"))
worker = core + "\n" + module("supplemental") + "\n" + module("worker")
write("worker.js", worker)
html = read("index.html")
version = re.search(r'<script type="module" src="\./app\.mjs\?v=([0-9]+)"></script>',html).group(1)
app = read("app.mjs").split("\n", 1)[1]
for name in ("workspace", "inspection", "batch", "measurements", "contest", "rubric", "studio", "print-ui", "verdict-ui", "workbench", "distribution", "feature-ui"):
    pattern = rf'<link\s+rel="stylesheet"\s+href="\./{name}\.css\?v={version}"\s*/?>'
    tag = re.search(pattern, html)
    if not tag:
        raise ValueError(f"Missing stylesheet {name}")
    html = replace_once(html, tag.group(), "<style>\n" + read(name + ".css") + "\n</style>")
for name in ("inspection", "contest", "batch", "measurements-ui", "rubric-ui", "desk", "print-ui", "verdict-ui", "workbench", "distribution", "feature-ui"):
    view += "\n" + module(name)
if not all(key in app for key in ("workerSource", "embeddedFiles", f"worker.js?v={version}")):
    raise ValueError("Offline hooks and worker version must match index.html")
html = html.replace('href="./reverse-lab-mark.svg"', 'href="data:image/svg+xml;base64,' +
                    base64.b64encode((ROOT/"reverse-lab-mark.svg").read_bytes()).decode() + '"')
assets={f"./example/{p.name}":base64.b64encode(p.read_bytes()).decode("ascii") for p in sorted((ROOT/"example").iterdir()) if p.suffix in {".json",".ply",".stl",".step"}}
emit=lambda obj:json.dumps(obj,ensure_ascii=False).replace("</script","<\\/script")
script = "const workerSource="+emit(worker)+";\nconst embeddedFiles="+emit(assets)+";\n"+core+"\n"+view+"\n"+app
html=replace_once(html,f'<script type="module" src="./app.mjs?v={version}"></script>',"<script>\n"+script+"\n</script>")
html=html.replace('href="./registration-template.csv"','href="data:text/csv;base64,'+base64.b64encode((ROOT/"registration-template.csv").read_bytes()).decode()+'"')
html=html.replace('href="./about.html"','href="https://step3dlab.github.io/STEP_3D/reverse-lab/about.html"')
html = re.sub(r'<a id="offlineLink"[^>]*>[^<]+</a>', '<span>Офлайн</span>', html)
write("offline.html",html)
print(f"Generated worker and offline HTML; {len(assets)} embedded demo files.")
