"""Run after build-offline.py. Verify the expert's dimensional review in Chromium."""
import csv
import io
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

def check(page, url):
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto(url+'?start=step')
    panel=page.locator('#measurementsPanel')
    panel.wait_for(timeout=15000)
    assert 'Вне допуска 1' in panel.inner_text()
    assert 'Ø отверстия 3' in panel.inner_text()
    panel.locator('[data-me-filter="outside"]').click()
    panel.locator('[data-me-id]').click()
    assert 'контур' in panel.locator('.me-proof').inner_text()
    for w in [320,390,768,1024,1440]:
        page.set_viewport_size(dict(width=w,height=920))
        assert panel.evaluate('p=>p.scrollWidth <= p.clientWidth'), w
    page.evaluate("window.addEventListener('reverse-lab-focus', e => window.mapSelection = e.detail, {once:true})")
    panel.locator('#meFocus').click()
    selected=page.evaluate("window.mapSelection")
    assert selected['label']=='Ø отверстия 3'
    assert all(abs(n)<1e-6 for n in selected['center'])
    assert abs(selected['radius']-12)<1e-6
    with page.expect_download() as e: panel.locator('#meCSV').click()
    csv_data=e.value.path().read_bytes().decode('utf-8-sig')
    rows=list(csv.reader(io.StringIO(csv_data),delimiter=';'))
    assert len(rows)>30
    assert any(x[6]=='Проверить' and x[3]=='' for x in rows)
    panel.locator('.me-proof input').fill('-1')
    panel.locator('.me-proof form button').click()
    assert 'Вне допуска 1' in panel.inner_text()
    panel.locator('.me-proof input').fill('1,2')
    panel.locator('.me-proof form button').click()
    assert 'Вне допуска 0' in panel.inner_text()
    with page.expect_download() as e: page.locator('#download').click()
    results=json.loads(e.value.path().read_bytes())['measurements']
    assert results['modified_after_analysis'] and results['tolerance']==.15
    assert sum(x['tolerance']==1.2 for x in results['rows'])==1
    panel.locator('#meSettings').click()
    panel.get_by_role('button',name='Сбросить все').click()
    assert 'Вне допуска 1' in panel.inner_text()
    panel.locator('#meKind').select_option(label='Радиусы')
    assert panel.locator('[data-me-id]').count()==4
    assert not errors,errors
    print('PASS feature table, manual tolerance guard, CSV/JSON, filters, responsive layout')

if __name__=='__main__':
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page=browser.new_page(reduced_motion='reduce')
        check(page,Path(__file__).with_name('offline.html').resolve().as_uri())
        browser.close()
