"""Preserve independent warm runtime sources before inline header rendering."""
from pathlib import Path
import shutil
# The homepage uses existing, uncropped case previews; case figures and
# downloaded originals are not rewritten. The img remains the full fallback.
PROJECT_COVERS = {
    'std-awards/award-series.webp': (1536, (480, 800)),
    'restoration/result.webp': (960, (480, 800)),
    'rto-traveling-cup/trophy.webp': (1152, (480,)),
    'feather-award/feather-front.jpg': (1280, (480, 800)),
    'vmeste-prize/vmeste-prize.jpg': (720, (480,)),
    'two-figure-composition/two-figure-composition.jpg': (1280, (480, 800)),
}

def responsive_project_covers(html):
    import re
    assets = '/STEP_3D/trifoti/assets/'
    def cover(match):
        tag, path = match[0], match[1]
        if path not in PROJECT_COVERS or ' srcset=' in tag or ' loading="lazy"' not in tag:
            return tag
        width, previews = PROJECT_COVERS[path]
        stem = path.rsplit('.', 1)[0]
        candidates = [f'{assets}responsive/{stem}-{w}.webp {w}w' for w in previews]
        candidates.append(f'{assets}projects/{path} {width}w')
        source = ', '.join(candidates)
        addition = f' srcset="{source}" sizes="auto, (max-width: 650px) 92vw, 760px"'
        original = f'src="{assets}projects/{path}"'
        return tag.replace(original, original + addition, 1)
    return re.sub(r'<img\b[^>]*\bsrc="/STEP_3D/trifoti/assets/projects/([^"]+)"[^>]*>', cover, html)


def responsive_concept_covers(html):
    import re
    widths = {'atlas': 1024, 'wolves': 1774}
    def cover(match):
        tag, name = match[0], match[1]
        if ' srcset=' in tag or ' loading="lazy"' not in tag:
            return tag
        candidates = ', '.join(f'concepts/{name}-{width}.webp {width}w' for width in (480, 800))
        source = f'src="concepts/{name}.webp"'
        return tag.replace(source, source + f' srcset="{candidates}, concepts/{name}.webp {widths[name]}w" sizes="auto, (max-width: 800px) 92vw, 600px"', 1)
    return re.sub(r'<img\b[^>]*\bsrc="concepts/(atlas|wolves)\.webp"[^>]*>', cover, html)

def apply(target):
    for source in Path(__file__).parent.iterdir():
        if source.suffix not in ('.js','.css'): continue
        shutil.copyfile(source,Path(target)/source.name)

    import re
    p=Path(target)/'index.html';h=p.read_text()
    h=h.replace('<div class="catalog-filters-row" id="portfolio-filters" hidden>','<div class="catalog-filters-row">')
    # Base and warm controllers must never attach concurrently.
    h=re.sub(r'<!-- header-navigation:inline:start -->.*?<!-- header-navigation:inline:end -->\n?', '',h,flags=re.S)
    # Native playback stays available if the independent module fails.
    h=h.replace('<video id="bear-video" controls loop muted playsinline preload="metadata"', '<video id="bear-video" controls loop muted playsinline preload="none"')
    h=re.sub(r'(src="app\.js\?)([^"]+)"', lambda m: m[1]+re.sub(r'&amp;bear-recovery=[^&"]+', '', m[2])+'&amp;bear-recovery=20261130-native"', h, count=1)
    if '&amp;bear=20261130-native' not in h:
        h=re.sub(r'(href="warm-theme\.css\?[^"]+)"', r'\1&amp;bear=20261130-native"', h, count=1)
    if '&amp;photo-viewport=20261130' not in h:
        h=re.sub(r'(src="app\.js\?[^"]+)"', r'\1&amp;photo-viewport=20261130"', h, count=1)
    if '&amp;photo-center=20261201' not in h:
        h=re.sub(r'(src="app\.js\?[^"]+)"', r'\1&amp;photo-center=20261201"', h, count=1)
    if '&amp;video-lifecycle=20261130' not in h:
        h=re.sub(r'(src="app\.js\?[^"]+)"', r'\1&amp;video-lifecycle=20261130"', h, count=1)
    h=h.replace('\n\n  <script type="importmap">', '\n    <script type="importmap">')
    h=h.replace('\n\n<details class="premium-categories">', '\n<details class="premium-categories">')
    if '&amp;font=20261130-common' not in h:
        h=re.sub(r'(href="style\.css\?[^"]+)"', r'\1&amp;font=20261130-common"', h, count=1)
    h=responsive_concept_covers(responsive_project_covers(h))
    h=h.rstrip()+'\n\n'
    p.write_text(h)

    # Match the module version after the RED7 resource renderer rewrites URLs.
    light = Path(target) / 'light.html'
    html = light.read_text()
    html = re.sub(r'(src="light-view\.js\?v=20261104-red7)(?:&amp;preview=20261124)?(?:&amp;original=20261124)?(?:&amp;one-video=20261130)?(?:&amp;player-focus=20261130)?(")', r'\1&amp;preview=20261124&amp;original=20261124&amp;one-video=20261130&amp;player-focus=20261130\2', html)
    light.write_text(html)

    # Pair the blue recovery markup with its matching independent runtime.
    meeting = Path(target) / 'meeting.html'
    html = meeting.read_text()
    html = re.sub(r'(src="meeting\.js\?v=)[^"]+', r'\g<1>20261130-blue-recovery&amp;player=20261201', html)
    meeting.write_text(html)
