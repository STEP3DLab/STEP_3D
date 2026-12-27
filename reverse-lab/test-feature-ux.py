"""Check supplemental distances, visible evidence, export and cancellation on a real worker."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

web = os.environ.get('REVERSE_LAB_TEST_URL')
url = web or Path(__file__).with_name('offline.html').resolve().as_uri()


def download(p):
    with p.expect_download() as e:
        p.click('#download')
    return json.loads(e.value.path().read_bytes())


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
    p = browser.new_page(viewport=dict(width=1366, height=800), reduced_motion='reduce', offline=not web)
    p.set_default_timeout(25000)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url + '?start=tab')
    f = p.locator
    p.wait_for_selector('#featureCheck[data-state=done]')
    expect(f('#featureStatus')).to_contain_text('пропустила выборка')
    info = download(p)
    assert 'map_geometry' not in info
    sc = info['surface_comparison']
    assert sc['source_to_reference']['within'] == sc['reference_to_source']['within'] == 1
    extra = info['feature_inspection']
    a, b = extra['directions']
    assert extra['threshold_mm'] == .15
    assert a['max_mm'] == 0 and not a['outside']
    assert b['max_mm'] == 1 and b['worst']['xyz_mm'] == [.5, -1, 0]
    assert b['vertices']['outside'] == 1 and b['midpoints']['outside'] == 2 and b['centroids']['outside'] == 1
    assert b['outside'] == 4
    for width in [320, 390, 768, 1024, 1366]:
        p.set_viewport_size(dict(width=width, height=800))
        p.click('#inspectionNav a[href="#featureCheck"]')
        expect(f('#featureTitle')).to_be_in_viewport()
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert f('#featureCheck').evaluate('el=>el.scrollWidth<=el.clientWidth+1'), width
        if os.environ.get('RL_TEST_SNAPSHOTS') and width in [390, 1366]:
            p.screenshot(path='../features-' + str(width) + '.png')
        expect(f('#featureRun')).to_have_text('На карте · Δ 1 мм')
        expect(f('#inspectionNav a[href="#featureCheck"]')).to_have_attribute('aria-current', 'location')
        p.click('#featureRun' if width < 500 else '#featureResults [data-direction="1"]')
        expect(f('#insReverse')).to_have_attribute('aria-pressed', 'true')
        expect(f('#insSiteValue')).to_contain_text('CAD → работа · вершина · Δ 1 мм')
        expect(f('#insSiteValue')).to_contain_text('0,5 / -1 / 0')
        expect(f('#insSiteValue')).to_be_in_viewport()
        expect(f('#issueSteps')).to_be_hidden()
        p.wait_for_selector('#insCanvas[data-display=surface]')
        if os.environ.get('RL_TEST_SNAPSHOTS') and width in [390, 1366]:
            p.screenshot(path='../on-map-' + str(width) + '.png')
    p.click('#featureResults [data-direction="0"]')
    expect(f('#insForward')).to_have_attribute('aria-pressed', 'true')
    expect(f('#insSiteValue')).to_contain_text('Работа → CAD')
    p.click('#showFeatureMax')
    expect(f('#insReverse')).to_have_attribute('aria-pressed', 'true')
    expect(f('#insSiteValue')).to_contain_text('Δ 1 мм')
    p.click('#print')
    expect(f('#pdfPreview .paper-feature-table tbody tr')).to_have_count(2)
    expect(f('#pdfPreview .paper-feature-table')).to_contain_text('0,5 / -1 / 0')
    p.click('#pdfCancel')
    p.click('#inspectionNav a[href="#distribution"]')
    expect(f('#dsThreshold')).to_be_visible()
    p.fill('#dsThreshold', '4')
    assert download(p) == info
    p.click('#stepDemo')
    p.wait_for_selector('#featureCheck[data-state=ready]')
    assert not f('#showFeatureMax').count()
    base = download(p)
    assert 'feature_inspection' not in base
    p.eval_on_selector('#featureRun', 'btn=>{btn.click();btn.click()}')
    expect(f('#featureCheck')).to_have_attribute('data-state', 'cancelled')
    assert download(p) == base
    p.click('#featureRun')
    expect(f('#featureCheck')).to_have_attribute('data-state', 'running')
    p.click('#tinyDemo')
    p.wait_for_selector('#featureCheck[data-state=done]')
    assert download(p)['feature_inspection'] == extra
    p.click('#surfaceDemo')
    p.wait_for_selector('#featureCheck[data-state=ready]')
    p.click('#featureRun')
    p.wait_for_selector('#featureCheck[data-state=done]')
    assert download(p)['feature_inspection']['directions'][1]['outside']
    p.click('#realDemo')
    p.wait_for_selector('#featureCheck', state='hidden')
    assert not f('#featureResults').count()
    # A calculation in progress must not silently authorize quick acceptance.
    p.goto(url + '?start=contest')
    p.wait_for_selector('#jury-A001')
    p.select_option('#juryFilter', 'pending')
    p.click('#jury-A002 button')
    p.wait_for_selector('#verdictAccept')
    unmodified = download(p)
    p.eval_on_selector('#featureRun', 'btn=>{btn.click();btn.click()}')
    assert p.is_hidden('#verdictAccept') and download(p) == unmodified
    p.click('#featureRun')
    p.wait_for_selector('#featureCheck[data-state=done]')
    clean = download(p)
    assert clean['criteria_report'] == unmodified['criteria_report']
    assert not any(d['outside'] for d in clean['feature_inspection']['directions'])
    p.click('#verdictAccept')
    p.wait_for_selector('#quickCode:has-text("A003")')
    assert 'feature_inspection' not in download(p)
    p.click('#featureRun')
    p.wait_for_selector('#featureCheck[data-state=done]')
    p.click('#verdictInsert')
    f('#verdictItems button:has-text("Мелкие детали")').first.click()
    comment = p.input_value('#quickNote')
    assert 'XYZ' in comment and 'порог' in comment and '0,5 мм' in comment
    assert p.input_value('#quickChoice') == 'pending'
    assert not errors, errors
    print('PASS 1 mm missing tab, both directions, 320–1366 px, PDF, JSON, cancel, retry, report isolation and jury evidence')
    browser.close()
