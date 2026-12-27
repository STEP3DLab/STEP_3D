"""Check the jury reconciliation against the real, downloaded and printed standings."""
import csv
import io
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


def layout(page):
    for width in (320, 360, 390, 568, 730, 768, 820, 980, 1024, 1152, 1280, 1440):
        page.set_viewport_size(dict(width=width, height=800))
        overflow = page.evaluate("""[document.documentElement,
            ...document.querySelectorAll('#juryCheck, #juryCheck *, #juryExportInfo')]
            .filter(e=>e.clientWidth && e.scrollWidth > e.clientWidth+1)
            .map(e=>[e.id || e.className, e.scrollWidth, e.clientWidth])""")
        assert not overflow, (width, overflow)


def download(page, selector):
    with page.expect_download() as e:
        page.click(selector)
    return e.value.path().read_bytes().decode('utf-8-sig')


def exports(page, final=False):
    data = json.loads(download(page, '#juryJson'))
    assert data['final'] == final
    rows = list(csv.reader(io.StringIO(download(page, '#juryCsv')), delimiter=';'))[1:]
    page.evaluate("""window.print=()=>window.printed=Array.from(
        document.querySelectorAll('#contestPrint tbody tr'),r=>Array.from(r.cells,c=>c.textContent))""")
    page.click('#juryPrint')
    printed = page.evaluate('window.printed')
    assert len(printed) == len(rows) == data['processed']
    assert 'private-draft' not in str([data, rows, printed])
    for entry, csv_row, paper in zip(data['rows'], rows, printed):
        expected = {'accept': 'В зачёте', 'pending': 'На проверке', 'exclude': 'Вне зачёта'}
        assert csv_row[1] == paper[1] == entry['id']
        assert csv_row[3] == paper[3] == expected[entry['decision']]
        assert csv_row[5] == entry['note'] and entry['note'] in paper[4]
    return data


def four(page):
    page.wait_for_selector('#jury-A004')
    page.click('#juryCheck summary')
    page.wait_for_selector('#juryCheckList button')
    assert page.inner_text('[data-group="pending"] b') == '4'
    page.select_option('#jury-A001 select', 'accept')
    assert page.input_value('#jury-A001 select') == 'pending'
    assert 'Для зачёта нужно обоснование' in page.inner_text('#juryCheckList [data-work=A001]')
    page.select_option('#jury-A002 select', 'exclude')
    assert 'Для исключения нужна причина' in page.inner_text('#juryCheckList [data-work=A002]')
    assert page.input_value('#jury-A002 select') == 'pending'
    page.click('#jury-A001 button')
    page.wait_for_selector('#quickChoice')
    page.select_option('#quickChoice', 'accept')
    page.click('#quickSave')
    assert page.is_visible('#quickExportInfo')
    page.click('#returnBatch')
    page.wait_for_selector('#juryExportInfo')
    page.click('#juryCheckGroups [data-group=draft]')
    assert 'Черновик не записан' in page.inner_text('#juryCheckList')
    assert 'На проверке' in page.inner_text('#juryCheckList')
    assert 'Для зачёта' in page.inner_text('#juryCheckList')
    assert exports(page)['pending'] == 4
    page.fill('#juryFind', 'A003')
    page.select_option('#juryFilter', 'review')
    page.click('#juryCheckList [data-work=A001]')
    assert not page.input_value('#juryFind')
    assert page.input_value('#juryFilter') == 'review'
    assert page.evaluate('document.activeElement.textContent') == 'A001'
    page.keyboard.press('Enter')
    page.wait_for_selector('#quickChoice')
    assert page.input_value('#quickChoice') == 'accept'
    page.fill('#quickNote', 'Сверено')
    page.click('#quickSave')
    page.click('#returnBatch')
    page.wait_for_selector('#juryCheck')
    assert page.is_hidden('#juryExportInfo')
    page.select_option('#juryFilter', 'all')
    for code in ('A002', 'A003', 'A004'):
        page.fill('#jury-' + code + ' input', 'Комментарий эксперта')
        page.select_option('#jury-' + code + ' select', 'accept')
    assert page.inner_text('#juryCheckStatus') == 'Итоговая'
    page.click('#juryCheckGroups [data-group=tie]')
    assert page.locator('#juryCheckList button').count() == 2
    assert 'Делят место 1' in page.inner_text('#juryCheckList')
    assert 'Комментарий эксперта' not in page.inner_text('#juryCheck')
    page.click('#jury-A001 button')
    page.wait_for_selector('#quickChoice')
    page.select_option('#quickChoice', 'exclude')
    page.fill('#quickNote', 'private-draft')
    page.click('#returnBatch')
    page.wait_for_selector('#juryExportInfo')
    assert 'Итоговая' in page.inner_text('#juryCheckStatus')
    layout(page)
    report = exports(page, True)
    assert [r['place'] for r in report['rows']] == [1, 1, 3, 4]
    assert page.get_attribute('#juryState', 'data-dirty') == 'true'
    assert page.inner_text('#juryCheckGroups [data-group=draft] b') == '1'
    # A decision edited outside the app must not become an acceptance by typing alone.
    next(r for r in report['rows'] if r['id'] == 'A001')['note'] = ''
    page.once('dialog', lambda d: d.accept())
    page.set_input_files('#juryImport', dict(name='edited.json', mimeType='application/json',
                                           buffer=json.dumps(report).encode()))
    page.wait_for_function("document.querySelector('#jury-A001 select').value === 'pending'")
    page.fill('#jury-A001 input', 'Комментарий')
    assert exports(page)['pending'] == 1


def large(page):
    page.evaluate("""() => {
        const rows=Array.from({length:50},(_,i)=>({
          id:'A'+String(i+1).padStart(3,'0'), score:100-i, scan_sha256:'a'.repeat(64),
          error:i===49?'SIZE':i===48?'ALIGNMENT':null, critical_fail:i===40,
          icp:{status:'OK'}, measurements:{outside:2}
        }));
        mountContest({total:54,rows,complete:false,rubric_sha256:'b'.repeat(64)},()=>{});
    }""")
    page.click('#juryCheck summary')
    page.wait_for_selector('#juryCheckList button')
    assert 'Серия не завершена' in page.inner_text('#juryCheckStatus')
    assert '50 из 54' in page.inner_text('#juryCheckInfo')
    assert page.locator('#juryCheckList button').count() == 50
    assert page.inner_text('#juryCheckGroups [data-group=blocked] b') == '3'
    assert page.inner_text('#juryCheckGroups [data-group=error] b') == '1'
    layout(page)
    page.select_option('#juryFilter', 'clear')
    page.fill('#juryFind', 'A001')
    page.click('#juryCheckGroups [data-group=error]')
    page.click('#juryCheckList [data-work=A050]')
    assert page.input_value('#juryFilter') == 'all' and not page.input_value('#juryFind')
    assert page.evaluate("document.activeElement.closest('article').id") == 'jury-A050'
    page.select_option('#jury-A050 select', 'exclude')
    page.click('#juryCheckGroups [data-group=excluded]')
    assert 'Вне зачёта' in page.inner_text('#juryCheckList')
    page.fill('#jury-A001 input', 'проверено')
    page.select_option('#jury-A001 select', 'accept')
    data = exports(page)
    assert data['pending'] == 48 and all(r['place'] is None for r in data['rows'])
    page.evaluate("""mountContest({total:1,rows:[{id:'A001',error:'SIZE'}],complete:true,
                      rubric_sha256:'aa'},()=>{})""")
    page.select_option('#jury-A001 select', 'exclude')
    assert 'Нет работ в зачёте' in page.inner_text('#juryCheckStatus')
    assert not exports(page)['final']


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.context.set_offline(True)
        page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=contest')
        four(page)
        large(page)
        assert not errors, errors
        browser.close()
        print('PASS reconciliation, 4 and 50 works, 320–1440 px, drafts, filters, partial series, ties, CSV/JSON/print')
