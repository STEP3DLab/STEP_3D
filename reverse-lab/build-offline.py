"""Generate the classic browser bundle, web worker and offline HTML from public source.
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

# Older Android WebViews can parse the application but lack these methods.
# Both the UI and worker run in independent globals.
compat = """if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', {
  configurable:true, writable:true,
  value:function (o,k) {return Object.prototype.hasOwnProperty.call(o,k);}
});
if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', {
  configurable:true, writable:true,
  value:function (index) {
    var i=Math.trunc(Number(index)) || 0;
    if (i<0) i+=this.length;
    return i<0 || i>=this.length ? undefined : this[i];
  }
});
"""
core = compat + "\n".join(module(name) for name in ("step", "icp", "measurements", "datum", "core", "heatmap", "signed"))
view = strip_exports(read("expert-table.mjs"))
worker = core + "\n" + module("supplemental") + "\n" + module("worker")
write("worker.js", worker)
html = read("index.html")
entry = re.search(r'<script defer src="\./app\.js\?v=([0-9]+)"[^>]*></script>',html)
version = entry.group(1)
app = read("app.mjs").split("\n", 1)[1]
styles = ("workspace", "inspection", "batch", "measurements", "contest", "rubric", "studio",
          "print-ui", "verdict-ui", "workbench", "distribution", "feature-ui", "modern", "jury", "metrology", "datum", "sections", "signed")
css = "\n".join(read(name + ".css") for name in styles) + "\n:root { --rl-ui-build: " + version + "; }\n"
write("app.css", css)
html = replace_once(html, f'<link rel="stylesheet" href="./app.css?v={version}" />',
                    "<style>\n" + css + "</style>")
for name in ("inspection", "contest", "batch", "measurements-ui", "rubric-ui", "desk", "print-ui", "verdict-ui", "workbench", "distribution", "feature-ui", "jury-scheme", "sheet-import", "sheet-export", "sections", "sections-ui", "datum-ui", "signed-ui", "volume", "verification", "metrology", "jury-ui"):
    view += "\n" + module(name)
if not all(key in app for key in ("workerSource", "embeddedFiles", f"worker.js?v={version}")):
    raise ValueError("Offline hooks and worker version must match index.html")
html = html.replace('href="./reverse-lab-mark.svg"', 'href="data:image/svg+xml;base64,' +
                    base64.b64encode((ROOT/"reverse-lab-mark.svg").read_bytes()).decode() + '"')
assets={f"./example/{p.name}":base64.b64encode(p.read_bytes()).decode("ascii") for p in sorted((ROOT/"example").iterdir()) if p.suffix in {".json",".ply",".stl",".step"}}
emit=lambda obj:json.dumps(obj,ensure_ascii=False).replace("</script","<\\/script")
# One classic script avoids dependency chains and server MIME issues with .mjs.
# The same bundle runs in the standalone file with its own local worker and examples.
bundle = "/*!\n" + read("vendor/NOTICES.md") + "\n*/\n" + read("vendor/jszip.min.js") + "\n;" + core + "\n" + view + "\n" + """
if (getComputedStyle(document.documentElement).getPropertyValue('--rl-ui-build').trim() !== '""" + version + """') {
  window.dispatchEvent(new Event('reverse-lab-load-error'));
} else if (!window.crypto || !window.crypto.subtle || !window.crypto.subtle.digest) {
  window.dispatchEvent(new Event('reverse-lab-no-crypto'));
} else {
""" + app + """
  window.dispatchEvent(new Event('reverse-lab-ready'));
}
"""
# The training series should run even if a network filters CAD files.
training = {name: data for name, data in assets.items() if name.endswith(("/icp-cad.stl","/icp-work.stl","/plate-work.step","/plate.step","/gigabot-cad.stl","/gigabot-scan.ply","/gigabot-sites.ply"))}
write("app.js", "const workerSource="+emit(worker)+";\nconst trainingFiles="+emit(training)+";\n"+bundle)
script = "const workerSource="+emit(worker)+";\nconst embeddedFiles="+emit(assets)+";\n"+bundle
html=replace_once(html,entry.group(0),"<script>\n"+script+"\n</script>")
html=replace_once(html,'id="rlLaunchBackup" href="./offline.html">Автономная версия',
                  'id="rlLaunchBackup" href="https://step3dlab.github.io/STEP_3D/reverse-lab/">Открыть сайт')
html=html.replace('href="./registration-template.csv"','href="data:text/csv;base64,'+base64.b64encode((ROOT/"registration-template.csv").read_bytes()).decode()+'"')
html=html.replace('href="./about.html"','href="https://step3dlab.github.io/STEP_3D/reverse-lab/about.html"')
html = re.sub(r'<a id="offlineLink"[^>]*>[^<]+</a>', '<span>Офлайн</span>', html)
html=html.replace('href="./validation.html"', 'href="https://step3dlab.github.io/STEP_3D/reverse-lab/validation.html"')
write("offline.html",html)
print(f"Generated worker and offline HTML; {len(assets)} embedded demo files.")
