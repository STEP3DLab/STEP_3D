"""One-click two-way sample review, occlusion warnings and history restoration."""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def ready(page):
    expect(page.locator('#insCanvas')).to_have_attribute('data-display', 'surface', timeout=20000)
    expect(page.locator('#insSave')).to_be_enabled(timeout=20000)


def report(page):
    with page.expect_download() as e:
        page.click('#download')
    return json.loads(e.value.path().read_bytes())


def review(browser, width, demo):
    touch = width < 600
    page = browser.new_page(viewport=dict(width=width,height=820), has_touch=touch,
                            is_mobile=touch, offline=True, reduced_motion='reduce')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri()+'?start='+demo)
    ready(page)
    loc = page.locator
    initial = report(page)
    data = initial['surface_comparison']
    groups = [data['source_samples'],data['reference_samples']]
    before = page.inner_text('#insNumber')
    area = loc('#insAreas')
    def coords():
        g = int(page.get_attribute('#insReverse','aria-pressed') == 'true')
        i = int(page.inner_text('#insNumber').split('№')[1])-1
        return groups[g][i]
    def width_ok():
        assert area.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    width_ok()
    if touch:
        loc('#insLocate').tap()
    else:
        page.click('#insLocate')
    ready(page)
    width_ok()
    point = coords()
    assert point[3] == max(p[3] for group in groups for p in group)
    assert int(page.inner_text('#insZoom')[:-1]) >= 250
    if demo=='step':
        expect(loc('#insReverse')).to_have_attribute('aria-pressed','true')
        expect(loc('#insOcclusion')).to_be_hidden()
        page.click('#insFlip')
        ready(page)
        expect(loc('#insOcclusion')).to_be_visible()
        page.click('#insAreaNext')
        ready(page)
        second = coords()
        assert math.dist(point[:3],second[:3]) >= 7.99
        assert point[3] >= second[3] > data['source_to_reference']['threshold_mm']
        loc('#insCanvas').press('[')
        assert coords()==point
        page.click('#insAreaBack')
        ready(page)
        expect(loc('#insNumber')).to_have_text(before)
        expect(loc('#insZoom')).to_have_text('100%')
        expect(loc('#insForward')).to_have_attribute('aria-pressed','true')
        page.click('[data-ins-view="XY"]')
        page.click('#insCompare')
        ready(page)
        loc('#insDivider').press('Shift+ArrowRight')
        page.click('#insPlus')
        ready(page)
        loc('#insCanvas').press(']')
        ready(page)
        expect(loc('#insDivider')).to_have_attribute('aria-valuenow','28')
        assert coords()==point
        page.click('#insAreaBack')
        ready(page)
        expect(loc('#insCompare')).to_have_attribute('aria-pressed','true')
        expect(loc('#insDivider')).to_have_attribute('aria-valuenow','60')
        expect(loc('[data-ins-view="XY"]')).to_have_attribute('aria-pressed','true')
        expect(loc('#insZoom')).to_have_text('125%')
    else:
        page.click('#insAreaBack')
    assert report(page) == initial
    assert not errors,errors
    page.close()
    print('PASS sample review',demo,width,flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            for width,demo in [(1366,'step'),(320,'step'),(1024,'tlessSurface')]:
                review(browser,width,demo)
        finally:
            browser.close()
