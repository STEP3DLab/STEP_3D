"""Make uncropped homepage previews from the two unchanged concept images."""
from pathlib import Path
from shutil import copyfile
from PIL import Image

root = Path(__file__).resolve().parents[2]
primary = root / 'trifoti/warm/concepts'
mirror = root / 'docs/trifoti/warm/concepts'
for name in ('atlas', 'wolves'):
    with Image.open(primary / f'{name}.webp') as original:
        for width in (480, 800):
            preview = original.resize((width, round(original.height * width / original.width)), Image.Resampling.LANCZOS)
            dest = primary / f'{name}-{width}.webp'
            tmp = dest.with_suffix('.tmp')
            preview.save(tmp, format='WEBP', quality=85, method=6)
            tmp.replace(dest)
            mirror_tmp = (mirror / dest.name).with_suffix('.tmp')
            copyfile(dest, mirror_tmp)
            mirror_tmp.replace(mirror / dest.name)
