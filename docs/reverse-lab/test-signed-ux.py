"""Offline signed-map regression on the STEP plate, including touch and export parity."""
import csv
import hashlib
import json
import os
import struct
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
URL = (HERE / 'offline.html').as_uri()


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def download(button):
        with page.expect_download() as event:
            page.click(button)
        return event.value.path().read_bytes()

    page.goto(URL + '?start=signed')
    page.wait_for_selector('#signedTools[data-state=done]')
    expect(page.locator('#signedPeaks button')).to_have_count(9)
    page.tap('#signedPreset')
    page.tap('#signedPeaks button:first-child')
    selected = page.inner_text('#signedReadout')
    page.select_option('#signedDisplay', 'through')
    page.tap('[data-mt=sections]')
    expect(page.locator('#secPlane')).to_be_visible()
    expect(page.locator('#signedTools')).to_be_hidden()
    page.tap('[data-mt=signed]')
    expect(page.locator('#signedLimit')).to_have_value('0,1')
    expect(page.locator('#signedDisplay')).to_have_value('through')
    for width in (320, 390, 768, 1366):
        page.set_viewport_size(dict(width=width, height=800))
        bad = page.evaluate("""()=>[document.documentElement,...document.querySelectorAll('#signedTools,#signedTools *:not(input)')]
            .filter(n=>n.clientWidth && n.scrollWidth > n.clientWidth+1).map(n=>n.id||n.className||n.tagName)""")
        assert not bad, (width, bad)

    png = download('#signedPng')
    assert png.startswith(b'\x89PNG\r\n\x1a\n') and struct.unpack('>II', png[16:24]) == (1550, 980)
    rows = list(csv.DictReader(download('#signedCsv').decode('utf-8-sig').splitlines()))
    report = json.loads(download('#download'))
    for field, name in [('scan_sha256', 'plate-work.step'), ('mesh_sha256', 'plate.step')]:
        assert report['source'][field] == hashlib.sha256((HERE / 'example' / name).read_bytes()).hexdigest()
    d = report['signed_deviations']
    samples = report['surface_comparison']['source_samples']
    assert d['direction'] == 'source_to_reference' and d['contributes_to_score'] is False
    assert d['threshold_mm'] == 0.1 and d['min_mm'] < -0.49 and d['max_mm'] > 3.5
    assert len(d['peaks']) == 9 and f"№{d['peaks'][0]['sample']}" in selected
    assert len(samples) == len(rows) == len(d['sample_signs']) == 4096
    classes = {'+': 'OUTSIDE', '-': 'INSIDE', '0': 'ON_SURFACE', '~': 'NEAR_ZERO', '?': 'UNRESOLVED'}
    ranks = {peak['sample']: str(i) for i, peak in enumerate(d['peaks'], 1)}
    for i, (row, sign, sample) in enumerate(zip(rows, d['sample_signs'], samples), 1):
        assert int(row['sample']) == i and row['peak_rank'] == ranks.get(i, '')
        assert [float(row[k]) for k in ('x_mm', 'y_mm', 'z_mm', 'unsigned_mm')] == sample
        assert row['classification'] == classes[sign] and float(row['threshold_mm']) == d['threshold_mm']
        assert int(row['outside']) == (sample[3] > d['threshold_mm'])
        if sign in '~?':
            assert row['signed_mm'] == ''
        else:
            assert float(row['signed_mm']) == {'-': -1, '+': 1, '0': 0}[sign] * sample[3]

    page.goto(URL + '?start=tab')
    page.tap('[data-mt=signed]')
    expect(page.locator('#signedTools')).to_have_attribute('data-state', 'blocked')
    assert not errors, errors
    print('PASS signed STEP, sections, touch, 320–1366 px, PNG, CSV/JSON parity, open CAD blocked')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(viewport=dict(width=390, height=844), has_touch=True, is_mobile=True,
                                offline=True, reduced_motion='reduce')
        page.set_default_timeout(45000)
        exercise(page)
        browser.close()
