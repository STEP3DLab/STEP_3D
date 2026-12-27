"""One-click filters must preserve work, anonymisation and the complete export."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri()+'?start=contest')
    page.wait_for_selector('#jury-A004')
    cut = lambda key: page.locator('#juryCuts [data-cut='+key+']')
    ids = lambda: page.locator('#juryList article').evaluate_all('rows=>rows.map(r=>r.dataset.code)')
    for w in (320, 360, 390, 448, 568, 730, 768, 820, 980, 1024, 1152, 1280, 1440):
        page.set_viewport_size(dict(width=w,height=810))
        clipped = page.evaluate("""[document.documentElement, ...document.querySelectorAll(
            '#contest,#juryCuts,#juryCuts button,.jury-progress,.jury-tools,#juryList article')]
            .filter(e=>e.clientWidth && e.scrollWidth > e.clientWidth+1)
            .map(e=>[e.id || e.className, e.scrollWidth, e.clientWidth])""")
        assert not clipped, (w,clipped)
    assert cut('blocked').is_hidden()
    cut('review').click()
    assert ids() == ['A001','A003'] and page.input_value('#juryFilter') == 'review'
    page.fill('#jury-A003 input','Размеры требуют уточнения')
    cut('clear').click()
    assert ids() == ['A002','A004']
    page.click('#juryOpenNext')
    expect(page.locator('#quickCode')).to_have_text('A002')
    page.fill('#quickNote','Не записано')
    page.click('#returnBatch')
    expect(page.locator('#juryDraft')).to_contain_text('A002')
    cut('review').click()
    assert page.input_value('#jury-A003 input') == 'Размеры требуют уточнения'
    page.select_option('#jury-A003 select','accept')
    expect(cut('accept').locator('b')).to_have_text('1')
    page.select_option('#juryFilter','priority')
    assert ids() == ['A001']
    page.fill('#juryFind','А001')
    page.press('#juryFind','Enter')
    expect(page.locator('#quickCode')).to_have_text('A001')
    page.click('#returnBatch')
    cut('all').click()
    assert len(ids()) == 4 and not page.input_value('#juryFind')
    assert page.is_disabled('#jury-A002 select')
    cut('accept').click()
    assert ids() == ['A003']
    with page.expect_download() as e:
        page.click('#juryJson')
    data=json.loads(e.value.path().read_bytes())
    assert len(data['rows']) == 4 and data['approved'] == 1
    assert 'Не записано' not in str(data) and 'Размеры требуют уточнения' in str(data)
    cut('pending').click()
    page.click('#jury-A002 button.ghost')
    expect(page.locator('#quickNote')).to_have_value('Не записано')
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            page = browser.new_page(offline=True, reduced_motion='reduce')
            exercise(page)
            print('PASS one-click queue filters, direct analysis, draft preservation, 320–1440 px, full export')
        finally:
            browser.close()
