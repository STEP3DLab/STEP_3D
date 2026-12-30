"""Operational regression. Optional CRITERIA_XLSX names an original regional 2026 workbook on this device."""
import os
from pathlib import Path
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).parent.resolve()
def exercise(p):
    events=[]
    p.on('pageerror',lambda e:events.append(str(e)))
    p.on('dialog',lambda d:d.accept('A002') if d.type=='prompt' else d.accept())
    p.goto((ROOT/'offline.html').as_uri()+'?start=sheet')
    loc=p.locator
    expect(loc('#jurySheet')).to_be_visible()
    expect(loc('#jsOrigin')).to_contain_text('159 аспектов')
    expect(loc('#jsOrigin')).to_contain_text('13 расхождений')
    assert loc('#jsExport').is_disabled()
    for w in [320,360,390,630,680,720,980,1024,1440]:
        p.set_viewport_size(dict(width=w,height=810))
        assert not p.evaluate("""()=>[...document.querySelectorAll('#jurySheet,#jsBody,.js-row,.js-frame,.js-foot,.js-top,.js-line,#jsModules')].some(n=>n.scrollWidth>n.clientWidth+1)"""),w
    p.select_option('#jsFilter','J')
    assert loc('.js-row').count()==38
    p.select_option('#jsFilter','conflict')
    assert loc('.js-row').count()==13
    p.click('#jsClear')
    p.fill('#jsCode','A001')
    p.click('#jsLock')
    expect(loc('#jsLock')).to_be_hidden()
    p.click('#jsRow0 [data-value="0"]')
    expect(loc('#jsRow0 output')).to_have_text('0 б.')
    expect(loc('#jsCount')).to_contain_text('1 из 159')
    p.click('#jsRow0 summary')
    p.fill('#jsRow0 textarea','=1+1')
    p.click('#jsRow1 [data-value="0.25"]')
    p.click('[data-module="1"]')
    for i,mark in enumerate(['0','2','3']):
        p.select_option(f'#jsRow23 [data-mark="{i}"]',mark)
    expect(loc('#jsRow23 output')).to_have_text('Нужна переоценка')
    p.click('#jsExport')
    expect(loc('#jsMessage')).to_contain_text('переоценка')
    p.select_option('#jsRow23 [data-mark="0"]','2')
    expect(loc('#jsRow23 output')).to_have_text('0,39 б.')
    p.click('#jsSettings')
    p.fill('[data-expert="1"]','Э. Тест')
    p.fill('[data-meta="0"]','Микрометр 001')
    p.click('#jsSettings')
    def book(button):
        with p.expect_download(timeout=30000) as dl:p.click(button)
        with dl.value.path().open('rb') as stream:return load_workbook(stream,data_only=True)
    full=book('#jsExport')
    a=full['Аспекты']
    assert a['K7'].value==0 and a['K8'].value==.25 and a['L30'].value==.39
    assert full['Измерения']['C6'].value=='Микрометр 001'
    assert a['M7'].value=='=1+1' and a['M7'].data_type=='s'
    assert full['Сводка']['F13'].value is None
    assert 'Э. Тест' in [c.value for row in full['Группы'] for c in row]
    p.select_option('#jsScope','sub')
    blank=book('#jsBlank')
    assert 'Группы' not in blank.sheetnames
    assert blank['Аспекты']['H7'].value is None
    assert blank['Сводка']['C7'].value==10.5
    p.click('#jsNew')
    expect(loc('#jsCount')).to_contain_text('0 из 159')
    p.reload()
    p.select_option('#jsWorks','0')
    expect(loc('#jsCount')).to_contain_text('3 из 159')
    p.keyboard.press('Escape')
    expect(loc('#jurySheet')).to_be_hidden()
    # Compare a model, attach explicitly and verify that the measurement sheet belongs to only this work.
    p.goto((ROOT/'offline.html').as_uri()+'?start=tab')
    p.wait_for_selector('#featureCheck[data-state="done"]')
    p.click('#openSheet')
    p.click('#jsAttach')
    expect(loc('#jsEvidence')).to_be_visible()
    p.click('#jsAttach')
    expect(loc('#jsMessage')).to_contain_text('уже приложен')
    p.keyboard.press('Escape')
    p.goto((ROOT/'offline.html').as_uri()+'?start=step')
    p.wait_for_selector('#measurementsPanel')
    p.click('#openSheet')
    p.click('#jsAttach')
    expect(loc('#jsEvidenceTitle')).to_contain_text('2 из 3')
    full=book('#jsExport')
    assert [c.value for row in full['Измерения'] for c in row].count('SHA-256 работы')==2
    assert any('Номинал' in str(c.value) for row in full['Измерения'] for c in row)
    p.click('#jsDetach')
    expect(loc('#jsEvidenceTitle')).to_contain_text('1 из 3')
    assert 'SHA-256 работы' in [c.value for row in full['Измерения'] for c in row]
    p.select_option('#jsWorks','1')
    expect(loc('#jsEvidence')).to_be_hidden()
    p.click('#jsSettings')
    p.click('#jsReset')
    p.click('#jsSettings')
    p.set_input_files('#jsFile',{'name':'bad.xlsx','mimeType':'application/octet-stream','buffer':b'broken'})
    expect(loc('#jsMessage')).to_contain_text('Схема не изменена')
    if os.getenv('CRITERIA_XLSX'):
        p.set_input_files('#jsFile',Path(os.environ['CRITERIA_XLSX']))
        expect(loc('#jsMessage')).to_contain_text('159 аспектов',timeout=20000)
        expect(loc('#jsOrigin')).to_contain_text('13 расхождений')
        raw=book('#jsBlank')
        assert [raw['Сводка'].cell(i,3).value for i in range(7,13)]==[12,25,25,17,10,11]
        p.fill('#jsCode','003')
        p.click('#jsLock')
        p.fill('#jsRow0 input','0,26')
        expect(loc('#jsRow0')).to_have_attribute('data-result','error')
        p.fill('#jsRow0 input','0,25')
        expect(loc('#jsRow0 output')).to_have_text('0,25 б.')
    assert not events,events
    print('PASS 320–1440, blank, zero, conflict filter, 3 marks, scoped XLSX, notes, reload, evidence and isolation')
if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page=browser.new_page(offline=True,reduced_motion='reduce')
        page.set_default_timeout(20000)
        exercise(page)
        browser.close()
