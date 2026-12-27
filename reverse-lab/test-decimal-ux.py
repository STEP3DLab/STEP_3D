"""Russian keyboard/paste in the actual file picker, report and competition rubric."""
import json
import os
import struct
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def sheet(name, z):
    # The 0.0625 mm separation is representable exactly in an STL float32.
    triangle = struct.pack('<12fH', 0, 0, 1, 0, 0, z, 10, 0, z, 0, 10, z, 0)
    return dict(name=name, mimeType='application/octet-stream',
                buffer=bytes(80) + struct.pack('<I', 1) + triangle)


def exercise(page, mobile):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=empty')
    page.set_default_timeout(25000)
    click = page.tap if mobile else page.click
    loc = page.locator

    def download(selector):
        with page.expect_download() as e:
            click(selector)
        return json.loads(e.value.path().read_bytes())

    def typed(selector, text):
        field = loc(selector)
        field.fill('')
        field.press_sequentially(text)
        expect(field).to_have_value(text)

    def paste(selector, text):
        field = loc(selector)
        field.fill('')
        page.evaluate('value => navigator.clipboard.writeText(value)', text)
        field.press('Control+v')
        expect(field).to_have_value(text)

    with page.expect_file_chooser() as picker:
        click('#openPair')
    picker.value.set_files([sheet('work.stl', .0625), sheet('cad.stl', 0)])
    click('#pairMm')
    click('#pairAligned')
    for invalid in ['0', '1,', '0x1', '1,5.3', '1e500', '1 2', '1e-500', '']:
        page.fill('#pairTol', invalid)
        expect(loc('#pairRun')).to_be_disabled()
        expect(loc('#pairLimitError')).to_be_visible()
    typed('#pairTol', '0,05')
    expect(loc('#pairLimitError')).to_be_hidden()
    click('#pairRun')
    page.wait_for_selector('#insCanvas')
    sc = download('#download')['surface_comparison']
    for direction in ['source_to_reference', 'reference_to_source']:
        assert sc[direction]['threshold_mm'] == .05 and sc[direction]['within'] == 0
    click('[data-go=files]' if mobile else '[data-step=files]')
    for invalid in ['1,5.3', '0x1', '-1', '1e500', '']:
        page.fill('#tol', invalid)
        expect(loc('#run')).to_be_hidden()
    paste('#tol', '0,075')
    click('#run')
    page.wait_for_selector('#insCanvas')
    sc = download('#download')['surface_comparison']
    for direction in ['source_to_reference', 'reference_to_source']:
        assert sc[direction]['threshold_mm'] == .075 and sc[direction]['within'] == 1
    click('[data-go=criteria]' if mobile else '#criteriaOpen')
    click('#criteriaSurfaceExample')
    page.wait_for_selector('.rb-ready[data-state=good]')
    rules = loc('#criteriaRows .criteria-rule')
    for i in [1, 3]:
        field = rules.nth(i).locator('[data-rule-number=distance_threshold_mm]')
        expect(field).to_have_value('0.075')
        field.fill('0,075')
    typed('#criteriaRows .criteria-rule:first-child [data-rule-number=limit]', '0,05')
    weight = rules.first.locator('[data-rule-number=weight]')
    weight.fill('2,5')
    expect(weight).to_have_attribute('aria-invalid', 'true')
    weight.fill('25')
    click('#criteriaFreeze')
    page.wait_for_selector('#criteriaUnlock')
    rubric = download('#criteriaExport')
    assert rubric['rules'][0]['limit'] == .05
    assert rubric['rules'][1]['distance_threshold_mm'] == .075
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for mobile in [False, True]:
            context = browser.new_context(viewport=dict(width=390 if mobile else 1366, height=820),
                                          locale='ru-RU', reduced_motion='reduce', is_mobile=mobile,
                                          has_touch=mobile, permissions=['clipboard-read', 'clipboard-write'])
            exercise(context.new_page(), mobile)
            context.close()
        browser.close()
        print('PASS 0,05 vs 0,075 mm, desktop and touch, keyboard, clipboard, invalid input and rubric JSON')
