"""Integration checks with real Chromium, including local file:// with no network.
Run python build-offline.py first. Install Playwright and its Chromium,
or set CHROMIUM_PATH to an installed executable for this optional test.
"""
import json
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
SAMPLE = ROOT / 'example' / 'tless19-reconstructed.stl'


def download(page, selector):
    with page.expect_download() as event:
        page.locator(selector).click()
    return event.value.path().read_bytes()


def ready(page):
    page.wait_for_function("document.getElementById('status').textContent === 'Анализ завершён.'")
    page.locator('#results').wait_for()


def check_width(page):
    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), page.viewport_size


def exercise(page, base, offline):
    errors = []
    requests = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: requests.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    if offline:
        page.context.set_offline(True)
    page.goto(base)
    page.wait_for_selector('#quickExamples')
    assert page.get_attribute('#start', 'data-view') == 'files'
    assert page.is_hidden('#results') and not page.is_visible('#cancelBusy')
    page.click('#tlessSurfaceDemo')
    ready(page)
    assert '60,69' in page.inner_text('#insight')
    assert '78,78' in page.inner_text('#insight')
    assert '17,7798' in page.inner_text('#insDistance')
    assert page.locator('#insReverse').get_attribute('aria-pressed') == 'true'
    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        check_width(page)
    page.click('#insForward')
    page.check('#insExcess')
    assert page.inner_text('#insCount').startswith('869 ')
    page.click('#insNext')
    page.click('#insPlus')
    page.click('[data-ins-view="XY"]')
    assert len(download(page, '#insCSV').splitlines()) == 8193
    page.click('#reviewPanel summary')
    page.fill('#reviewCode', 'A-07')
    page.select_option('#reviewDecision', 'repeat')
    page.fill('#reviewNote', 'Проверить выступ')
    report = json.loads(download(page, '#download'))
    assert report['source_topology']['triangles'] == 23304
    assert report['expert_review']['work_code'] == 'A-07'
    assert report['expert_review']['decision'] == 'repeat'
    assert report['expert_review']['comment'] == 'Проверить выступ'
    page.click('#criteriaOpen')
    page.click('#criteriaSurfaceExample')
    page.wait_for_function("document.querySelector('#criteriaMesh').value.length===64")
    limit = page.locator('.criteria-rule').nth(3).locator('input[data-rule-number=limit]')
    limit.fill('')
    page.click('#criteriaFreeze')
    assert page.inner_text('#criteriaLockState') == 'Черновик'
    limit.fill('80')
    page.click('#criteriaFreeze')
    page.locator('#criteriaUnlock').wait_for()
    assert '25 / 100' in page.inner_text('#criteriaScore')
    page.click('#criteriaRerun')
    ready(page)
    assert not page.input_value('#reviewCode')
    assert json.loads(download(page,'#criteriaReportExport'))['fixed_before_analysis']
    page.click('#batchOpen')
    bad = {'name':'wrong.stl','mimeType':'application/octet-stream','buffer':b'broken'}
    good = {**bad, 'name':'user_name.stl','buffer':SAMPLE.read_bytes()}
    page.set_input_files('#batchFiles', [good,{**good,'name':'duplicate_name.stl'},bad])
    page.select_option('#batchScale','1')
    page.check('#batchAligned')
    page.click('#batchStart')
    page.wait_for_function("!document.getElementById('batchJson').disabled")
    exported = download(page, '#batchJson')
    series = json.loads(exported)
    assert series['complete'] and len(series['rows']) == 3
    assert [r['status'] for r in series['rows']] == ['CRITICAL_FAIL','DUPLICATE','ERROR']
    assert series['rows'][0]['score'] == 25
    csv = download(page,'#batchCsv')
    assert len(csv.splitlines()) == 4
    for name in (b'user_name.stl',b'duplicate_name.stl',b'wrong.stl'):
        assert name not in csv and name not in exported
    for width in (320,390,800,1024,1440):
        page.set_viewport_size(dict(width=width,height=920))
        check_width(page)
    page.click('#criteriaOpen')
    page.click('#criteriaUnlock')
    assert not page.is_checked('#batchAligned')
    page.click('#tinyDemo')
    ready(page)
    assert '1 мм' in page.inner_text('#controlMessage')
    page.click('[data-site="1"]')
    assert 'К1' in page.inner_text('#insSite')
    assert len(download(page,'#controlCsv').splitlines()) == 4
    page.click('#criteriaOpen')
    page.click('#criteriaSurfaceExample')
    page.wait_for_function("document.querySelector('#criteriaRef').value.length===64")
    assert page.is_checked('#includeSites')
    page.click('#criteriaFreeze')
    page.locator('#criteriaUnlock').wait_for()
    page.click('[data-step="results"]')
    proto = json.loads(download(page, '#criteriaReportExport'))
    assert proto['score'] == 100
    assert proto['surface_sites_status'] == 'MATCH'
    assert proto['surface_sites_summary']['outside'] == 1
    page.click('#criteriaOpen')
    package = download(page, '#packageExport')
    assert json.loads(package)['files']['ref']['name'] == 'control.csv'
    page.click('#criteriaUnlock')
    page.click('#newCheck')
    page.click('#criteriaOpen')
    page.set_input_files('#packageImport', {'name':'test.json','mimeType':'application/json','buffer':package})
    page.wait_for_function("document.querySelector('#criteriaStatus').textContent.includes('Пакет проверен')")
    assert page.input_value('#tol') == '0.15'
    assert page.input_value('#radius') == '0.05'
    assert page.is_checked('#includeSites')
    page.click('#realDemo')
    ready(page)
    assert page.locator('#orbitPlot').is_visible()
    assert not page.locator('#inspection').is_visible()
    page.click('#expertManual')
    assert page.locator('#expertManual').get_attribute('aria-pressed') == 'true'
    assert not errors, errors
    if offline:
        assert not requests, requests
    else:
        assert all(req.startswith(base) for req in requests), requests
    print('PASS', 'offline' if offline else 'web', 'map, controls, package, batch, privacy, viewport widths, cloud')


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(ROOT))) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            for source, standalone in [(f'http://127.0.0.1:{server.server_port}/',False), ((ROOT/'offline.html').as_uri(),True)]:
                page = browser.new_page(viewport=dict(width=1440,height=920),reduced_motion='reduce')
                page.set_default_timeout(25000)
                exercise(page,source,standalone)
                page.close()
            browser.close()
        server.shutdown()
