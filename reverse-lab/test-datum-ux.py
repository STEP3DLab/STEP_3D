"""Offline end-to-end checks for A/B/C intake, cancellation, re-registration and undo."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).parent.resolve()
SAMPLES = HERE / 'example'
URL = (HERE / 'offline.html').as_uri()
FIXTURE = json.loads((SAMPLES / 'icp-source.json').read_text(encoding='utf-8'))
TOOLS = '#datumTools,.dt-grid,.dt-view,.dt-top,.dt-bar,.dt-legend,.dt-bottom,.dt-detail,.dt-data'


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    loc = page.locator

    def layout(selectors):
        for width in (320, 360, 390, 480, 620, 740, 820, 1024, 1180, 1366):
            page.set_viewport_size(dict(width=width, height=800))
            bad = page.evaluate("""sel=>[document.documentElement,...document.querySelectorAll(sel)]
                .filter(n=>n.clientWidth && n.scrollWidth > n.clientWidth+1)
                .map(n=>[n.id || n.className,n.scrollWidth,n.clientWidth])""", selectors)
            assert not bad, (width, bad)

    def report():
        with page.expect_download() as e:
            page.click('#download')
        r = json.loads(e.value.path().read_bytes())
        assert 'map_geometry' not in r
        assert r['source']['scan_sha256'] == FIXTURE['work_sha256']
        assert r['source']['mesh_sha256'] == FIXTURE['cad_sha256']
        return r

    def wait_for_result(title):
        page.wait_for_function(
            "title=>document.getElementById('regTitle')?.textContent.includes(title)", arg=title)
        page.wait_for_selector('#insCanvas[data-display="surface"]')

    def apply():
        expect(loc('#datumApply')).to_be_disabled()
        page.check('#datumConfirm')
        page.click('#datumApply')
        wait_for_result('Базирование')
        page.wait_for_selector('#datumWrap #datumTools .dt-result')
        expect(loc('#regStatus')).to_have_text('Проверьте выбор баз')
        expect(loc('#datumConfirm')).not_to_be_checked()
        expect(loc('#datumApply')).to_be_disabled()
        r = report()
        reg = r['registration']
        assert reg['method'] == 'datum_planes' and reg['status'] == 'OK'
        assert reg['expert_review_required'] and not reg['scale_fitted']
        assert r['source']['prealignment_status'] == 'datum_planes_requires_review'
        assert [p['id'] for p in reg['planes']] == ['A', 'B', 'C']
        assert abs(reg['determinant'] - 1) < 1e-10
        assert reg['fit']['max'] < 1e-4
        assert 0.39 < r['comparison']['max'] < 0.41, r['comparison']['max']
        return reg

    page.goto(URL + '?start=empty')
    # A point cloud cannot define three mesh patches.
    page.set_input_files('#pairFiles', [SAMPLES / 'gigabot-scan.ply', SAMPLES / 'gigabot-cad.stl'])
    expect(loc('#pairDialog')).to_be_visible()
    expect(loc('#pairDatumLine')).to_be_hidden()
    page.keyboard.press('Escape')

    page.set_input_files('#pairFiles', [SAMPLES / 'icp-work.stl', SAMPLES / 'icp-cad.stl'])
    expect(loc('#pairNameA')).to_have_text('icp-work.stl')
    page.check('#pairDatum')
    expect(loc('#pairRun')).to_be_disabled()
    page.click('#pairMm')
    expect(loc('#pairRun')).to_have_text('Выбрать базы')
    layout('#pairDialog,#pairRoles,.pair-title,.pair-actions,#pairDatumLine')
    page.click('#pairRun')
    page.wait_for_selector('#datumDialog #datumConfirm')
    expect(loc('#results')).to_be_hidden()
    expect(loc('#datumApply')).to_be_disabled()
    expect(loc('.dt-view canvas')).to_have_count(2)
    expect(loc('.dt-choice select')).to_have_count(6)
    page.click('.dt-detail summary')
    expect(loc('.dt-data')).to_have_count(3)
    layout('#datumDialog,' + TOOLS)

    # A new choice must invalidate the previous confirmation.
    page.check('#datumConfirm')
    expect(loc('#datumApply')).to_be_enabled()
    loc('.dt-choice select').first.select_option('-1')
    expect(loc('#datumConfirm')).not_to_be_checked()
    expect(loc('#datumConfirm')).to_be_disabled()
    expect(loc('#datumApply')).to_be_disabled()
    expect(loc('.dt-error')).to_be_visible()
    page.click('.dt-top button')
    expect(loc('#datumConfirm')).to_be_enabled()
    expect(loc('#datumApply')).to_be_disabled()
    page.click('#ddClose')
    expect(loc('#datumDialog')).to_be_hidden()
    expect(loc('#results')).to_be_hidden()
    assert page.input_value('#scan').endswith('icp-work.stl')
    assert page.input_value('#mesh').endswith('icp-cad.stl')
    assert not page.is_checked('#aligned') and not page.is_checked('#icp')
    expect(loc('#chooseDatums')).to_be_visible()
    page.set_viewport_size(dict(width=360, height=720))
    page.click('#chooseDatums')
    page.wait_for_selector('#datumDialog #datumConfirm')
    page.keyboard.press('Escape')
    expect(loc('#datumDialog')).to_be_hidden()
    expect(loc('#results')).to_be_hidden()
    page.click('#chooseDatums')
    page.wait_for_selector('#datumDialog #datumConfirm')
    expect(loc('#datumConfirm')).not_to_be_checked()
    page.set_viewport_size(dict(width=1366, height=800))
    direct = apply()
    expect(loc('#datumDialog')).to_be_hidden()
    expect(loc('#undoDatum')).to_be_hidden()

    # Start from an ICP result. Fitting must use original triangle IDs and coordinates.
    page.goto(URL + '?start=datums')
    wait_for_result('ICP')
    page.wait_for_selector('#datumWrap #datumTools .dt-result')
    original = report()
    assert original['registration']['method'] == 'rigid_icp'
    page.click('.dt-detail summary')
    layout('#metrologyPanel,#datumWrap,' + TOOLS)
    after_icp = apply()
    assert direct['spec'] == after_icp['spec']
    assert direct['translation_mm'] == after_icp['translation_mm']
    expect(loc('#undoDatum')).to_be_visible()
    page.click('#undoDatum')
    wait_for_result('ICP')
    restored = report()
    assert restored['registration']['method'] == 'rigid_icp'
    assert restored['registration']['after_rms_mm'] == original['registration']['after_rms_mm']
    assert restored['comparison']['max'] == original['comparison']['max']
    assert not errors, errors
    print('PASS datum STL pair, confirmation, cancel and retry, ICP to A/B/C, undo, JSON, 320–1366 px')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(viewport=dict(width=1366, height=800), offline=True, reduced_motion='reduce')
        page.set_default_timeout(45000)
        exercise(page)
        browser.close()
