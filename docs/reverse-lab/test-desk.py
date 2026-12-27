"""Verify navigation, local guardrails and keyboard access. Build offline.html first."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
SAMPLES = ROOT / 'example'


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.context.set_offline(True)
    page.goto((ROOT / 'offline.html').as_uri() + '?start=empty')
    view = lambda: page.get_attribute('#start', 'data-view')
    assert view() == 'files'
    assert page.get_attribute('[data-step=results]', 'aria-disabled') == 'true'
    assert page.is_hidden('#run')
    page.set_input_files('#scan', SAMPLES / 'icp-work.stl')
    page.set_input_files('#mesh', SAMPLES / 'icp-cad.stl')
    page.click('#fixInput')
    assert page.evaluate('document.activeElement.id') == 'scale'
    page.click('#setMM')
    assert page.input_value('#scale') == page.input_value('#meshScale') == '1'
    page.click('#fixInput')
    assert page.evaluate('document.activeElement.id') == 'aligned'
    page.check('#icp')
    assert not page.is_checked('#aligned')
    page.fill('#tol', '0')
    assert page.is_hidden('#run')
    page.fill('#tol', '0.15')
    page.click('#run')
    page.wait_for_selector('#insCanvas[data-display="surface"]')
    assert view() == 'results'
    page.click('#railToggle')
    assert not page.is_visible('#navigation')
    page.keyboard.press('Control+k')
    page.fill('#findQuery', 'заключ')
    page.keyboard.press('Enter')
    assert page.is_visible('#reviewNote')
    page.fill('#reviewNote', 'Комментарий эксперта')
    page.click('#newCheck')
    assert page.is_visible('#replaceDialog')
    page.keyboard.press('Escape')
    page.wait_for_selector('#replaceDialog', state='hidden')
    assert page.input_value('#reviewNote') == 'Комментарий эксперта'
    page.click('#railToggle')
    page.click('#criteriaOpen')
    assert view() == 'criteria'
    page.click('[data-step=results]')
    assert page.input_value('#reviewNote') == 'Комментарий эксперта'
    page.click('#nextWork')
    with page.expect_download() as e:
        page.click('#saveBefore')
    previous = json.loads(e.value.path().read_bytes())
    assert previous['expert_review']['comment'] == 'Комментарий эксперта'
    page.wait_for_selector('#inputCard')
    assert view() == 'files'
    assert page.is_hidden('#results') and page.is_hidden('[data-clear=scan]')
    assert page.is_visible('[data-clear=mesh]') and page.input_value('#meshScale') == '1'
    assert not page.is_checked('#icp') and not page.is_checked('#aligned')
    page.click('#newCheck')
    page.click('#replaceDialog [value=replace]')
    page.wait_for_selector('[data-clear=mesh]', state='hidden')
    page.click('#stepDemo')
    page.wait_for_selector('#insCanvas[data-display="surface"]')
    page.click('#watchList button:has-text("вне допуска")')
    assert page.get_attribute('[data-me-filter=outside]', 'aria-pressed') == 'true'
    assert page.locator('[data-me-id]').count() == 1
    page.click('#toReview')
    page.fill('#reviewNote', 'Черновик')
    page.click('[data-step=files]')
    page.fill('#tol', '0.16')
    page.keyboard.press('Tab')
    with page.expect_download() as e:
        page.click('button:has-text("Скачать прошлый отчёт")')
    assert json.loads(e.value.path().read_bytes())['expert_review']['comment'] == 'Черновик'
    page.set_input_files('#scan', SAMPLES / 'plate-work.step')
    assert page.is_visible('#demoWarning')
    page.set_input_files('#mesh', SAMPLES / 'plate.step')
    assert not page.is_visible('#demoWarning')
    page.check('#aligned')
    page.click('#run')
    page.wait_for_selector('#insCanvas[data-display="surface"]')
    for w in [320, 390, 610, 721, 960, 971, 1024, 1366]:
        page.set_viewport_size(dict(width=w, height=800))
        for key in ['files', 'results']:
            selector = f'[data-go={key}]' if w <= 970 else f'[data-desk={key}]'
            page.click(selector)
            assert view() == key
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), w
    page.set_viewport_size(dict(width=390, height=844))
    page.click('#examplesToggle')
    assert page.is_visible('#navigation')
    page.keyboard.press('Escape')
    page.wait_for_selector('#navigation', state='hidden')
    page.click('#examplesToggle')
    page.click('#criteriaOpen')
    assert view() == 'criteria' and page.is_hidden('#navigation')
    page.click('[data-go=batch]')
    assert view() == 'batch'
    page.click('[data-go=results]')
    assert page.is_visible('#results')
    assert not errors, errors
    print('PASS uploads, preflight, ICP, keyboard, report recovery, protected reset, '
          'next participant, dimension filter, mixed demo, menu and mobile tabs')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(viewport=dict(width=1366, height=768), reduced_motion='reduce')
        page.set_default_timeout(20000)
        exercise(page)
        browser.close()
