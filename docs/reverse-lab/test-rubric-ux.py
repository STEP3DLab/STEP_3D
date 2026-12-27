"""Rubric editor checks. Build offline.html first, then run with Python and Playwright."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright


def exercise(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.context.set_offline(True)
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=step')
    page.wait_for_function("document.getElementById('status').textContent === 'Анализ завершён.'")
    page.click('#criteriaOpen')
    assert page.locator('.rb-empty').is_visible()
    page.click('#criteriaSurfaceExample')
    page.wait_for_function("document.querySelector('#criteriaMesh').value.length === 64")
    page.wait_for_selector('.rb-ready[data-state=good]')
    rules = page.locator('#criteriaRows .criteria-rule')
    assert rules.count() == 4
    assert page.locator('.rb-critical').count() == 1
    assert page.locator('#criteriaMesh').is_hidden()
    page.click('.rb-technical summary')
    assert page.locator('#criteriaMesh').is_visible()
    old_units = page.input_value('#criteriaMeshScale')
    page.select_option('#criteriaMeshScale', '10')
    assert 'Единицы файлов отличаются' in page.inner_text('.rb-hint')
    page.select_option('#criteriaMeshScale', old_units)
    tolerance = rules.nth(1).locator('input[data-rule-number=distance_threshold_mm]')
    old_tolerance = tolerance.input_value()
    tolerance.fill('0.175')
    assert 'разные пороги' in page.inner_text('.rb-hint')
    tolerance.fill(old_tolerance)
    assert page.locator('.rb-ready[data-state=good]').is_visible()

    def widths():
        for width in (320, 390, 540, 768, 1024, 1250, 1440):
            page.set_viewport_size(dict(width=width, height=920))
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), width
            assert page.locator('#criteriaCard,.rb-settings,.criteria-rule,.rb-progress,.rb-read').evaluate_all(
                'nodes => nodes.every(node=>node.scrollWidth<=node.clientWidth+1)'
            ), width

    widths()
    page.click('.rb-technical summary')
    weights = rules.locator('label:nth-child(4) input')
    weights.nth(1).fill('50')
    assert 'Сверх лимита 25' in page.inner_text('.rb-balance')
    page.click('#criteriaExample')
    assert page.locator('#rubricCancel').is_visible()
    page.keyboard.press('Escape')
    assert weights.nth(1).input_value() == '50' and page.locator('#rubricCancel').is_hidden()
    page.click('#rubricBalance')
    assert weights.nth(1).input_value() == '25'
    page.click('#rubricBalance')
    assert weights.nth(1).input_value() == '50'
    weights.nth(1).fill('25')
    page.click('#criteriaAdd')
    assert page.evaluate("document.activeElement===document.querySelector('.criteria-rule:last-child input')")
    rules.last.locator('select').select_option('surface_reverse_rms')
    assert page.evaluate("document.activeElement===document.querySelector('.criteria-rule:last-child select')")
    rules.last.locator('.remove').click()
    assert rules.count() == 4
    rules.first.locator('input[type=checkbox]').check()
    assert page.locator('.rb-critical').count() == 2

    limit = rules.nth(1).locator('input[data-rule-number=limit]')
    limit.fill('101')
    assert limit.get_attribute('aria-invalid') == 'true'
    page.click('#rubricFix')
    assert limit.evaluate('field => document.activeElement===field')
    page.click('#criteriaFreeze')
    assert page.inner_text('#criteriaLockState') == 'Черновик'
    limit.fill('80')
    assert limit.get_attribute('aria-invalid') is None
    assert page.locator('#criteriaStatus').is_hidden()
    page.click('#criteriaFreeze')
    page.locator('#criteriaUnlock').wait_for()
    assert page.locator('#criteriaRows').is_hidden()
    assert page.locator('.rb-read tbody tr').count() == 4
    assert page.locator('.rb-read tbody small').count() == 2
    assert page.locator('#packageExport').is_visible()
    widths()
    page.click('#rubricBatch')
    page.locator('#batchFiles').wait_for(state='attached')
    assert page.locator('#batchPanel').evaluate('node=>node.open')
    page.click('#criteriaOpen')
    page.click('#criteriaUnlock')
    assert rules.first.is_visible() and weights.first.input_value() == '25'
    page.fill('#criteriaName', 'Черновик для замены')
    page.click('#criteriaExample')
    page.click('#rubricReplace')
    assert rules.first.locator('select').input_value() == 'rms'
    assert 'нужен скан' in page.inner_text('.rb-hint')
    rules.last.locator('.remove').click()
    page.click('#rubricBalance')
    assert weights.evaluate_all('fields=>fields.map(field=>Number(field.value))') == [34, 33, 33]
    page.click('#rubricBalance')
    assert weights.evaluate_all('fields=>fields.map(field=>Number(field.value))') == [30, 20, 30]
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        exercise(browser.new_page(viewport=dict(width=1440, height=920), reduced_motion='reduce'))
        browser.close()
        print('Rubric editor OK')

