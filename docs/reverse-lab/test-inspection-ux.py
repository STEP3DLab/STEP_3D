"""Exercise the embedded map on desktop and a touch phone after build-offline.py."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


DEMO = Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=step'


def ready(page):
    expect(page.locator('#insCanvas')).to_have_attribute('data-display', 'surface', timeout=15000)
    expect(page.locator('#insSave')).to_be_enabled()


def exercise(browser, touch):
    page = browser.new_page(viewport=dict(width=320 if touch else 1366, height=768),
                            has_touch=touch, is_mobile=touch, offline=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(DEMO)
    ready(page)
    loc = page.locator
    canvas = loc('#insCanvas')
    expect(loc('.ins-band').first).to_contain_text('0,075')
    expect(loc('#insPercent')).to_contain_text('6,88')
    first = page.inner_text('#insNumber')
    page.check('#insExcess')
    loc('.ins-band').first.click()
    expect(loc('#insExcess')).not_to_be_checked()
    assert page.inner_text('#insNumber') != first
    page.click('#insMax')
    expect(loc('#insNumber')).to_have_text(first)
    page.click('#insSpot')
    expect(loc('#insZoom')).to_have_text('250%')
    page.click('#insExpand')
    expect(loc('#insViewer')).to_be_visible()
    expect(canvas).to_be_focused()
    expect(loc('#insZoom')).to_have_text('250%')
    ready(page)
    page.click('#insHelp')
    expect(loc('#insKeys')).to_be_visible()
    page.keyboard.press('Escape')
    expect(loc('#insKeys')).to_be_hidden()
    expect(loc('#insViewer')).to_be_visible()
    page.click('#insReset')
    expect(loc('#insZoom')).to_have_text('100%')
    page.click('[data-ins-view="XY"]')
    ready(page)
    box = canvas.bounding_box()
    pos = dict(x=box['width']*.7, y=box['height']*.5)
    if touch:
        canvas.tap(position=pos)
    else:
        canvas.hover(position=pos)
        expect(loc('#insTip')).to_contain_text('мм')
        canvas.click(position=pos)
    expect(loc('#insProbe')).to_contain_text('XYZ')
    probe = page.inner_text('#insProbe')
    page.keyboard.press('Escape')
    expect(loc('#insViewer')).to_be_hidden()
    expect(loc('#insExpand')).to_be_focused()
    ready(page)
    expect(loc('#insProbe')).to_have_text(probe)
    page.click('#insClearProbe')
    expect(loc('#insProbe')).not_to_contain_text('XYZ')
    page.click('#insPan')
    expect(loc('#insPan')).to_have_attribute('aria-pressed', 'true')
    canvas.scroll_into_view_if_needed()
    box = canvas.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    if touch:
        cdp = page.context.new_cdp_session(page)

        def gesture(event, points):
            cdp.send('Input.dispatchTouchEvent', dict(type=event,
                     touchPoints=[dict(x=x+d, y=y, id=i+1) for i, d in enumerate(points)]))

        gesture('touchStart', [0])
        gesture('touchMove', [26])
        gesture('touchEnd', [])
        gesture('touchStart', [-20, 20])
        gesture('touchMove', [-40, 40])
        gesture('touchEnd', [])
        expect(loc('#insZoom')).not_to_have_text('100%')
    else:
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 26, y + 26, steps=4)
        page.mouse.up()
        canvas.press('PageDown')
        assert page.inner_text('#insNumber') != first
        canvas.press('PageUp')
        expect(loc('#insNumber')).to_have_text(first)
    expect(loc('[data-ins-view="XY"]')).to_have_attribute('aria-pressed', 'true')
    page.click('#insRotate')
    expect(loc('#insPan')).to_have_attribute('aria-pressed', 'false')
    page.click('#insFlip')
    expect(loc('[data-ins-view="XY"]')).to_have_attribute('aria-pressed', 'false')
    canvas.press('Home')
    expect(loc('#insZoom')).to_have_text('100%')
    canvas.press('f')
    expect(loc('#insViewer')).to_be_visible()
    assert loc('#insViewer').evaluate('el => el.scrollWidth <= el.clientWidth')
    page.click('#insExpand')
    expect(loc('#insViewer')).to_be_hidden()
    assert loc('#inspection').evaluate('el => el.scrollWidth <= el.clientWidth')
    assert not errors, errors
    page.emulate_media(media='print')
    assert all(row.is_visible() for row in loc('.ins-band').all())
    page.context.close()
    print('PASS', 'touch' if touch else 'desktop', 'legend, probe, dialog, camera and focus')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                exercise(browser, touch)
        finally:
            browser.close()
