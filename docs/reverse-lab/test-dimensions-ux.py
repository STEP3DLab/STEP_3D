"""Verify dimension review in a standalone build, including exact map return and full exports."""
import csv
import io
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.context.set_offline(True)
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=step')
    panel = page.locator('#measurementsPanel')
    panel.wait_for()
    search = panel.locator('#meFind')
    selected = panel.locator('[data-me-id][aria-expanded=true]')
    rows = panel.locator('[data-me-id]')
    ids = lambda: rows.evaluate_all('nodes=>nodes.map(node=>Number(node.dataset.meId))')

    def check_layout():
        for width in [320, 390, 590, 768, 970, 1024, 1366]:
            page.set_viewport_size(dict(width=width, height=920))
            assert panel.evaluate('p=>p.scrollWidth <= p.clientWidth'), width
            assert panel.locator('.me-tools,.me-proof,.me-line').evaluate_all(
                'nodes=>nodes.every(node=>node.scrollWidth<=node.clientWidth+1)'
            ), width

    page.click('#toDims')
    assert ids()[:4] == [10, 16, 25, 26]
    panel.locator('#meIssueNext').click()
    assert selected.get_attribute('data-me-id') == '10'
    assert '0,85 мм' in panel.locator('.me-gap').inner_text()
    check_layout()
    page.keyboard.press('Alt+ArrowDown')
    assert selected.get_attribute('data-me-id') == '16'
    assert 'Нет однозначной пары' in panel.locator('.me-proof').inner_text()
    page.keyboard.press('Alt+ArrowUp')
    assert selected.get_attribute('data-me-id') == '10'
    panel.locator('#meIssuePrev').click()
    assert selected.get_attribute('data-me-id') == '26'
    page.keyboard.press('Escape')
    assert selected.count() == 0
    page.keyboard.press('End')
    assert page.evaluate('document.activeElement.dataset.meId') == '32'
    page.keyboard.press('Home')
    assert page.evaluate('document.activeElement.dataset.meId') == '10'
    for query, matching in [
        ('Ø24', [10]), ('D 25', [10]), ('ф8,0 мм', [16, 4, 7, 13]),
        ('R5', [17, 18, 19, 20]), ('№ 3', [3]), ('ось 3', [11]), ('отверстие 3', [10, 11])
    ]:
        search.fill(query)
        assert ids() == matching, (query, ids())
    search.fill('Ø999')
    assert rows.count() == 0 and panel.locator('.me-empty').is_visible()
    panel.locator('#meClear').click()
    page.select_option('#meSort', 'id')
    assert ids() == list(range(1, 9))
    panel.locator('.me-pager button').last.click()
    assert ids() == list(range(9, 17))
    panel.locator('[data-me-id="16"]').click()
    page.set_viewport_size(dict(width=320, height=900))
    panel.locator('#meFocus').click()
    back = page.locator('#backToDimension')
    assert '16' in back.inner_text()
    assert 'Ø отверстия 5' in page.inner_text('#insSiteValue')
    back.click()
    assert selected.get_attribute('data-me-id') == '16'
    assert back.is_hidden() and page.evaluate('document.activeElement.dataset.meId') == '16'
    assert page.evaluate('document.activeElement.getBoundingClientRect().top > 60')
    page.select_option('#meSort', 'delta')
    assert ids()[0] == 10
    search.fill('#10')
    search.press('Enter')
    assert selected.get_attribute('data-me-id') == '10'
    assert panel.locator('.me-proof input').input_value() == '0,15'
    panel.locator('.me-proof input').fill('1,2')
    panel.locator('.me-proof input').press('Enter')
    assert selected.get_attribute('data-status') == 'within'
    check_layout()
    panel.locator('#meUndoTolerance').click()
    assert selected.get_attribute('data-status') == 'outside'
    assert panel.locator('.me-proof input').input_value() == '0,15'
    with page.expect_download() as e:
        panel.locator('#meCSV').click()
    data = list(csv.reader(io.StringIO(e.value.path().read_bytes().decode('utf-8-sig')), delimiter=';'))
    assert [int(r[0]) for r in data[1:]] == list(range(1, 33))
    page.locator('#watchList button:has-text("Требуют проверки")').click()
    assert search.input_value() == '' and ids() == [16, 25, 26]
    with page.expect_download() as e:
        page.click('#download')
    original = json.loads(e.value.path().read_bytes())['measurements']
    assert len(original['rows']) == 32 and not original.get('modified_after_analysis')
    assert not errors, errors
    print('PASS dimension review, flagged rows, search, ordering, keyboard, mobile map return, undo, exports')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(viewport=dict(width=1366, height=920), reduced_motion='reduce')
        page.set_default_timeout(16000)
        exercise(page)
        browser.close()
