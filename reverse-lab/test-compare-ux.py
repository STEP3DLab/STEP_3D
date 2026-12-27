"""Verify the split map against the known missing bore and inspect both exports."""
import json
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def ready(page):
    expect(page.locator('#insCanvas')).to_have_attribute('data-display', 'surface', timeout=20000)
    expect(page.locator('#insSave')).to_be_enabled(timeout=20000)


def download(page):
    with page.expect_download() as e:
        page.click('#download')
    return json.loads(e.value.path().read_bytes())


def check(browser, touch):
    page = browser.new_page(viewport=dict(width=360 if touch else 1366, height=800),
                            has_touch=touch, is_mobile=touch, offline=True)
    loc = page.locator
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=step')
    ready(page)
    initial = download(page)
    page.click('[data-ins-view="XY"]')
    ready(page)
    c = loc('#insCanvas')
    if touch:
        loc('#insCompare').tap()
    else:
        c.press('c')
    ready(page)
    bar = loc('#insDivider')
    expect(bar).to_have_attribute('aria-valuenow', '50')
    box = c.bounding_box()
    width, height = box['width'], box['height']
    k = min((width - 42) / 80, (height - 42) / 60)
    if not touch:
        bar.scroll_into_view_if_needed()
        box = c.bounding_box()
        x, y = box['x'] + width/2, box['y'] + height/2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x+.2*width, y, steps=4)
        page.mouse.up()
        expect(bar).to_have_attribute('aria-valuenow', '70')
    bar.press('Enter')
    bar.press('Shift+ArrowLeft')
    expect(bar).to_have_attribute('aria-valuenow', '40')

    def at(x, y):
        ready(page)
        pos = dict(x=width/2 + x*k, y=height/2 - y*k)
        (c.tap if touch else c.click)(position=pos)

    at(18, 0)
    expect(loc('#insProbe')).to_contain_text('CAD · XYZ')
    page.click('#insPin')
    expect(loc('#insPin')).to_be_disabled()
    # Reference is empty at (29,19). After moving the divider the identical
    # pixel on the work surface must show a gap of nearly 4 mm.
    at(29, 19)
    expect(loc('#insPin')).to_be_hidden()
    bar.press('End')
    at(29, 19)
    expect(loc('#insProbe')).to_contain_text('Работа · XYZ')
    expect(loc('#insProbe')).to_have_attribute('data-state', 'outside')
    page.click('#insPin')
    expect(loc('#insMarks [data-revisit]')).to_have_count(2)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    with page.expect_download() as shot:
        page.click('#insSave')
    assert shot.value.path().read_bytes().startswith(b'\x89PNG')
    page.click('#print')
    rows = loc('#pdfPreview .paper-probe-list tbody tr')
    expect(rows).to_have_count(2)
    page.uncheck('#pdfChart')
    expect(rows).to_have_count(0)
    page.check('#pdfChart')
    page.keyboard.press('Escape')
    report = download(page)
    a, b = report.pop('surface_probes')
    assert report == initial, 'the inspection tools must leave the calculation intact'
    assert a['direction'] == 'reference_to_source' and a['within_threshold']
    assert b['direction'] == 'source_to_reference' and not b['within_threshold']
    assert 3.4 < b['distance_mm'] <= 4.001 and b['pixel_pitch_mm'] > 0, b
    assert all(abs(p-q) < 0.6 for p,q in zip(b['xyz_mm'], [29,19,5])), b
    page.click('[data-ins-view="XZ"]')
    page.click('#insMarks [data-revisit="2"]')
    ready(page)
    expect(loc('#insForward')).to_have_attribute('aria-pressed', 'true')
    expect(loc('#insProbe')).to_contain_text('Замер №2')
    expect(loc('#insPin')).to_be_disabled()
    page.click('#insMarks [data-remove="2"]')
    page.click('#insMarks [data-remove="1"]')
    expect(loc('#insRecords')).to_be_hidden()
    assert download(page) == initial
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                check(browser, touch)
        finally:
            browser.close()
