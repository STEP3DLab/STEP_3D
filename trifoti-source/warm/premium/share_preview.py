"""Publish static link cards on the studio's overview pages."""
from html import escape, unescape
from pathlib import Path
import re
import shutil

BASE_URL = 'https://step3dlab.github.io/STEP_3D/trifoti/warm/'
COVER = 'trifoti-blue-share-20261115.jpg'
ALT = 'ТРИФОТИ. Бело-голубой знак творческого объединения на синем фоне.'


def apply_red7_card(text):
    head, body = text.split('</head>', 1)
    title = escape('Объёмные панно RED7 — Step3D / X.Lab')
    description = escape('Кейс из портфолио Step3D / X.Lab: объёмные панно в общественных интерьерах RED7. Фотографии установленных работ и процесса изготовления.')
    head = re.sub(r'<title>[^<]*</title>', lambda _: f'<title>{title}</title>', head, count=1)
    head = re.sub(r'(<meta (?:property="og:title"|name="twitter:title") content=")[^"]*(">)',
                  lambda m: m[1] + title + m[2], head)
    head = re.sub(r'(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*(">)',
                  lambda m: m[1] + description + m[2], head)
    return head + '</head>' + body


def apply(target):
    target = Path(target)
    shutil.copyfile(Path(__file__).with_name(COVER), target / 'brand' / COVER)
    # Case studies keep their own photographs. RED7's credit also belongs in
    # link previews, where the on-page attribution is not visible.
    red7 = target / 'cases' / 'red7-panels.html'
    if red7.is_file():
        red7.write_text(apply_red7_card(red7.read_text()))
    for page in sorted(target.glob('*.html')):
        home = page.name == 'index.html'
        head, body = page.read_text().split('</head>', 1)
        title = ('ТРИФОТИ — скульптура, интерьеры и арт-объекты' if home else
                 unescape(re.search(r'<title>(.*?)</title>', head).group(1)))
        description = ('Творческое объединение «ТРИФОТИ»: дизайн интерьеров, скульптура, сувениры и призы, арт-объекты.' if home else
                       unescape(re.search(r'<meta name="description" content="([^"]*)"', head).group(1)))
        page_url = BASE_URL if home else BASE_URL + page.name
        image_url = BASE_URL + 'brand/' + COVER
        fields = {
            'og:type': 'website', 'og:locale': 'ru_RU', 'og:site_name': 'ТРИФОТИ',
            'og:title': title, 'og:description': description, 'og:url': page_url,
            'og:image': image_url, 'og:image:type': 'image/jpeg',
            'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': ALT,
            'twitter:card': 'summary_large_image', 'twitter:title': title,
            'twitter:description': description, 'twitter:image': image_url, 'twitter:image:alt': ALT,
        }
        tags = []
        for key, value in fields.items():
            attr = 'property' if key.startswith('og:') else 'name'
            tags.append(f'<meta {attr}="{key}" content="{escape(value, quote=True)}">')
        head = re.sub(r'[ \t]*<meta (?:name="twitter:|property="og:)[^>]*>\n?', '', head)
        # Keep the card near the start, ahead of the gallery's inline styles.
        head = re.sub(r'</title>\s*', lambda _: '</title>\n' + '\n'.join(tags) + '\n', head, count=1)
        page.write_text(head + '</head>' + body)
