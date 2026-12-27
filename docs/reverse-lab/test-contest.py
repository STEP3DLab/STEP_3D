"""Verify the jury workflow, live surface view and review persistence in Chromium."""
import csv
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import threading
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

def download(p, selector):
    with p.expect_download() as e:
        p.locator(selector).click()
    return e.value.path().read_bytes()

def ready(p):
    p.wait_for_selector('#insCanvas[data-display="surface"]')
    p.wait_for_function("!document.getElementById('insSave').disabled")

def run(page, url, offline):
    errors, requests = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.on('request', lambda r: requests.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    if offline:
        page.context.set_offline(True)
    page.goto(url + '?start=contest')
    page.wait_for_selector('#jury-A004')
    assert 'Предварительная' in page.inner_text('#juryStage')
    for w in [320, 390, 768, 1024, 1440]:
        page.set_viewport_size(dict(width=w, height=920))
        assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
        assert page.locator('#juryList').evaluate('e=>e.scrollWidth<=e.clientWidth')
    page.fill('#juryExpert', 'E12')
    page.fill('#juryTitle', 'Реверсивный инжиниринг')
    page.select_option('#jury-A001 select', 'accept')
    assert page.input_value('#jury-A001 select') == 'pending'
    assert page.evaluate('document.activeElement.getAttribute("aria-label")').endswith('A001')
    page.select_option('#juryFilter', 'pending')
    for i in range(1, 5):
        row = page.locator('#jury-A00' + str(i))
        row.locator('input').fill('Контроль ' + str(i))
        row.locator('select').select_option('accept')
        assert row.count() == 0
    assert page.inner_text('#juryStage') == 'Итоговая'
    page.select_option('#juryFilter', 'all')
    saved = download(page, '#juryJson')
    report = json.loads(saved)
    assert report['final'] and report['expert'] == 'E12'
    assert [r['place'] for r in report['rows']] == [1, 1, 3, 4]
    assert [r['score'] for r in report['rows']] == [100, 100, 50, 0]
    assert 'training-' not in saved.decode()
    rows = list(csv.reader(io.StringIO(download(page, '#juryCsv').decode('utf-8-sig')), delimiter=';'))
    assert [row[0] for row in rows[1:]] == ['1', '1', '3', '4']
    page.select_option('#jury-A001 select', 'pending')
    page.set_input_files('#juryImport', dict(name='final.json', mimeType='application/json', buffer=saved))
    page.wait_for_function('document.querySelector("#juryStage").textContent==="Итоговая"')
    page.evaluate("""window.print=()=>{
        window.printCheck=[document.body.classList.contains("printing-contest"),
        document.querySelectorAll("#contestPrint tbody tr").length,
        document.querySelector("#contestPrint").textContent]}""")
    page.click('#juryPrint')
    printing, count, text = page.evaluate('window.printCheck')
    assert printing and count == 4 and 'Итоговая конкурсная ведомость' in text and 'E12' in text
    page.click('#jury-A002 button')
    ready(page)
    assert page.input_value('#reviewCode') == 'A002'
    assert page.inner_text('#juryStage') == 'Итоговая'
    page.click('#returnBatch')
    page.click('#batchClear')
    assert not page.locator('#returnBatch').is_visible()
    page.goto(url + '?start=step')
    ready(page)
    assert page.is_disabled('#scale') and page.is_disabled('#meshScale')
    page.click('#insDots')
    page.wait_for_selector('#insCanvas[data-display="points"]')
    page.click('#insFace')
    ready(page)
    page.click('[data-ins-view="XY"]')
    page.wait_for_timeout(120)
    ready(page)
    c = page.locator('#insCanvas')
    box = c.bounding_box()
    c.click(position={'x': box['width'] * .7, 'y': box['height'] * .5})
    assert 'XYZ' in page.inner_text('#insProbe')
    assert download(page,'#insSave').startswith(b'\x89PNG')
    page.click('[data-me-filter="outside"]')
    page.click('[data-me-id]')
    page.click('#meFocus')
    assert 'Ø отверстия 3' in page.inner_text('#insSiteValue')
    ready(page)
    assert 'map_geometry' not in json.loads(download(page, '#download'))
    page.goto(url + '?start=icp')
    ready(page)
    report = json.loads(download(page, '#download'))
    fit = report['registration']
    assert fit['status']=='OK' and fit['before_rms_mm'] > 80 and fit['after_rms_mm'] < .11
    assert not errors, errors
    assert not requests if offline else all(a.startswith(url) for a in requests)
    print('PASS', 'offline' if offline else 'web', '4 real runs, decisions, ranked ties, CSV, restore, print, return, STEP, map, probe, PNG and ICP')

if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(ROOT))) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            for source, standalone in [(f'http://127.0.0.1:{server.server_port}/',False), ((ROOT/'offline.html').as_uri(),True)]:
                page = browser.new_page(viewport=dict(width=1440,height=920),reduced_motion='reduce')
                page.set_default_timeout(30000)
                run(page,source,standalone)
                page.close()
            browser.close()
        server.shutdown()
