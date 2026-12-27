"""Exercise the anonymous jury queue in the generated standalone application."""
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


def active_code(page):
    return page.evaluate("document.activeElement.closest('article')?.dataset.code")


def guard_active(page):
    return page.evaluate("!dispatchEvent(new Event('beforeunload', {cancelable: true}))")


def check_width(page):
    for width in (320, 360, 390, 568, 730, 768, 820, 980, 1024, 1152, 1280, 1440):
        page.set_viewport_size(dict(width=width, height=860))
        clipping = page.evaluate("""[document.documentElement,
            ...document.querySelectorAll('#batchPanel,#juryList,#juryList article,.batch-scroll,.jury-tools,#batchSetup')]
            .filter(e=>e.clientWidth && e.scrollWidth > e.clientWidth+1)
            .map(e=>[e.id || e.className, e.scrollWidth, e.clientWidth])""")
        assert not clipping, (width, clipping)


def check_jury(page):
    page.wait_for_selector('#jury-A004')
    assert page.is_hidden('#batchSetup')
    page.click('#juryNext')
    assert active_code(page) == 'A001'
    page.select_option('#jury-A001 select', 'accept')
    assert page.locator('#jury-A001 input').get_attribute('aria-invalid') == 'true'
    assert page.locator('#jury-A001 em').is_visible()
    page.fill('#jury-A001 input', 'Проверены все размеры')
    page.press('#jury-A001 input', 'Enter')
    assert page.evaluate('document.activeElement.tagName') == 'SELECT'
    page.select_option('#juryFilter', 'pending')
    page.select_option('#jury-A001 select', 'accept')
    assert active_code(page) == 'A002'
    assert page.input_value('#juryFilter') == 'pending'
    assert page.locator('#juryProgress').evaluate('e=>e.value') == 1
    assert guard_active(page)
    page.click('#juryUndo')
    assert active_code(page) == 'A001'
    assert page.input_value('#jury-A001 input') == 'Проверены все размеры'
    page.select_option('#jury-A001 select', 'accept')
    page.select_option('#juryFilter', 'accept')
    page.fill('#jury-A001 input', '')
    assert page.input_value('#jury-A001 select') == 'pending'
    assert page.locator('#jury-A001 input').get_attribute('aria-invalid') == 'true'
    page.click('#juryUndo')
    assert page.input_value('#jury-A001 select') == 'accept'
    assert page.input_value('#jury-A001 input') == 'Проверены все размеры'
    page.select_option('#juryFilter', 'review')
    assert page.locator('#juryList article').count() == 2
    page.fill('#juryFind', 'а 003')
    assert page.locator('#juryList article').count() == 1
    page.click('#jury-A003 button')
    page.wait_for_selector('#returnBatch')
    page.click('#returnBatch')
    assert active_code(page) == 'A003'
    assert page.input_value('#juryFind') == 'а 003'
    assert page.input_value('#juryFilter') == 'review'
    page.fill('#juryFind', 'A099')
    page.click('#juryList .jury-empty button')
    assert page.locator('#juryList article').count() == 4
    page.click('#batchEdit')
    check_width(page)
    # Reject all ways of replacing the worksheet, including a new file chooser selection.
    prompts = []
    def cancel(dialog):
        prompts.append(dialog.type)
        dialog.dismiss()
    page.on('dialog', cancel)
    page.click('#batchClear')
    page.click('#batchStart')
    page.select_option('#batchScale', '10')
    page.set_input_files('#batchFiles', dict(name='private_name.stp', mimeType='application/step', buffer=b'x'))
    assert prompts == ['confirm'] * 4, prompts
    assert page.locator('#batchFiles').evaluate("e=>e.files.length") == 4
    assert page.input_value('#batchScale') == '1'
    assert page.input_value('#jury-A001 select') == 'accept'
    with page.expect_download() as downloaded:
        page.click('#juryJson')
    saved = downloaded.value.path().read_bytes()
    assert json.loads(saved)['approved'] == 1
    assert b'training-' not in saved and b'private_name' not in saved
    assert not guard_active(page)
    page.fill('#juryExpert','E15')
    assert guard_active(page)
    page.fill('#juryExpert','')
    assert not guard_active(page)
    page.click('#batchClear')
    assert page.is_visible('#batchSetup')
    page.set_input_files('#batchFiles', dict(name='private_name.stp', mimeType='application/step', buffer=b'x'))
    assert page.input_value('#batchScale') == '1' and page.is_disabled('#batchScale')
    assert 'private_name' not in page.inner_text('#batchPanel')
    page.click('#batchClear')
    assert not page.is_disabled('#batchScale')
    assert not page.input_value('#batchScale')


def check_long_queue(page):
    # Synthetic results exercise layout and navigation without executing 50 geometry jobs.
    page.evaluate("""() => {
        const rows=Array.from({length:50},(_,i)=>({
          id:'A'+String(i+1).padStart(3,'0'), score:100-i, scan_sha256:'a'.repeat(64),
          icp:{status:'OK'}, measurements:{outside:2}, critical_fail:i===40
        }));
        document.getElementById('batchOutput').hidden=false;
        mountContest({total:50,rows,complete:true,rubric_sha256:'b'.repeat(64)},()=>{});
    }""")
    check_width(page)
    page.select_option('#juryFilter','blocked')
    assert page.locator('#juryList article').count() == 1
    assert page.is_disabled('#jury-A041 option[value="accept"]')
    page.select_option('#juryFilter','pending')
    for width, n in [(320, 33), (768, 38), (1440, 44)]:
        page.set_viewport_size(dict(width=width, height=800))
        row = page.locator('#jury-A0' + str(n))
        row.locator('input').fill('Контроль выполнен')
        row.locator('select').select_option('accept')
        assert active_code(page) == 'A0' + str(n + 1)
        assert page.evaluate("""() => {
            const box=document.activeElement.getBoundingClientRect();
            const parent=document.querySelector('#juryList').getBoundingClientRect();
            return box.top >= Math.max(0,parent.top) && box.bottom <= Math.min(innerHeight,parent.bottom);
        }""")
    page.click('#juryNext')
    assert active_code(page) == 'A046'


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(reduced_motion='reduce')
        page.set_default_timeout(60000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.context.set_offline(True)
        page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=contest')
        check_jury(page)
        check_long_queue(page)
        assert not errors, errors
        browser.close()
        print('PASS jury UX: inline validation, undo, filters, review return, dirty guard, anonymity, layout and 50-row queue')
