"""Verify the complete metrology workflow in the generated standalone version."""
from pathlib import Path
import csv, io, json, os
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright, expect

def exercise(p):
    events = []
    p.on('pageerror', lambda e: events.append(str(e)))
    p.on('dialog', lambda d: d.accept())
    p.context.set_offline(True)
    url = Path(__file__).with_name('offline.html').resolve().as_uri()+'?start='
    p.goto(url+'sections')
    loc = p.locator
    def layout():
        for w in [320,360,390,540,680,820,1024,1366]:
            p.set_viewport_size(dict(width=w,height=850))
            bad=p.evaluate("""()=>[document.documentElement,...document.querySelectorAll(
              '#metrologyPanel, .mt-tabs, #checkTools,.vc-summary,.vc-data,.vc-row,#sectionTools,#secView')]
              .filter(n=>n.clientWidth && n.scrollWidth > n.clientWidth+1)
              .map(n=>[n.id || n.className,n.scrollWidth,n.clientWidth])""")
            assert not bad,(w,bad)
    def get(button):
        with p.expect_download() as dl:
            p.click(button)
        return dl.value.path().read_bytes()
    p.wait_for_selector('#secView svg')
    layout()
    print('Sections',loc('#secMetrics').inner_text()[:250])
    assert 'отверстий 4' in loc('#secMetrics').inner_text()
    assert 'отверстий 5' in loc('#secMetrics').inner_text()
    assert b'<svg' in get('#secSvg')
    p.click('#mtVolume summary')
    expect(loc('#mtVolumeData')).to_contain_text('Объём CAD')
    assert len(get('#secCsv').splitlines())>30
    p.click('#secB')
    expect(loc('#secPlane')).to_have_value('XZ')
    p.select_option('#secPlane','UV')
    p.click('#secApply')
    p.click('#secA')
    expect(loc('#secPlane')).to_have_value('XY')
    p.click('[data-mt=signed]')
    p.wait_for_selector('#signedTools[data-state=done]')
    p.click('[data-mt=control]')
    layout()
    for key, text in [('Label','=SECRET_DIM'),('Instrument','SECRET_CMM'),('Ref','20,00'),
                      ('Limit','0,10'),('U','0.005'),('Readings','20,01')]:
        p.fill('#vc'+key,text)
    p.check('#vcConfirm')
    expect(loc('#vcSave')).to_be_disabled()
    p.fill('#vcReadings','19,99\n20\n20,01')
    expect(loc('#vcConfirm')).not_to_be_checked()
    expect(loc('#vcPreview')).to_contain_text('Среднее в пределах')
    p.check('#vcConfirm')
    p.click('#vcSave')
    expect(loc('#vcHistory')).to_contain_text('SECRET_CMM')
    layout()
    csv_data=list(csv.reader(io.StringIO(get('#vcCsv').decode('utf-8-sig')),delimiter=';'))
    assert len(csv_data)==4 and csv_data[1][1]=="'=SECRET_DIM" and csv_data[2][6]=='20'
    r=json.loads(get('#download'))
    assert r['verification'][0]['readings_mm']==[19.99,20,20.01]
    assert len(r['sections']['planes'])==2 and r['sections']['planes'][1]['plane']=='UV'
    assert 117 < r['volumes']['delta_mm3'] < 118
    assert len(r['signed_deviations']['sample_signs'])==4096
    print('CSV and JSON OK')
    p.click('#toReview')
    p.click('#reportOptions')
    paper=loc('#pdfPreview .rl-paper')
    assert 'SECRET' not in paper.inner_text()
    assert 'Повторов' in paper.inner_text() and 'Порог карты' in paper.inner_text()
    assert paper.locator('.paper-sections svg').count()==2
    p.uncheck('#pdfPrivate')
    expect(paper).to_contain_text('SECRET_CMM')
    p.check('#pdfPrivate')
    assert p.pdf(format='A4',print_background=True).startswith(b'%PDF')
    p.keyboard.press('Escape')
    p.click('#openSheet')
    p.fill('#jsCode','T001')
    p.click('#jsLock')
    p.click('#jsAttach')
    expect(loc('#jsEvidenceTitle')).to_contain_text('1 из 3')
    book=load_workbook(io.BytesIO(get('#jsExport')),data_only=False)
    grid=book['Измерения']
    evidence='\n'.join(str(c.value) for row in grid for c in row)
    for k in ['Сечение А','Сечение Б','Порог карты','Объём работы','SECRET_CMM','Повторов']:
        assert k in evidence, k
    assert not any(c.data_type=='f' and 'SECRET' in c.value for row in grid for c in row)
    p.keyboard.press('Escape')
    p.click('#vcHistory button')
    expect(loc('#vcSaved')).to_be_hidden()
    p.click('#openSheet')
    p.click('#jsAttach')
    expect(loc('#jsEvidenceTitle')).to_contain_text('1 из 3')
    grid=load_workbook(io.BytesIO(get('#jsExport')),data_only=True)['Измерения']
    assert 'SECRET_CMM' not in str(list(grid.values))
    print('A4, privacy and XLSX add/refresh OK')
    p.keyboard.press('Escape')
    p.goto(url+'control')
    p.wait_for_selector('#vcRef')
    expect(loc('[data-mt=sections]')).to_be_hidden()
    layout()
    assert not events, events
    print('Single cloud and mobile layouts OK')

if __name__ == '__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        page=browser.new_page(viewport=dict(width=1366,height=850),reduced_motion='reduce')
        page.set_default_timeout(45000)
        exercise(page)
        browser.close()
