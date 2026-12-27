"""Verify native scrolling past the map on short phones and canvas gestures after rotation."""
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


def exercise(browser):
    p = browser.new_page(viewport=dict(width=780, height=360), offline=True,
                         is_mobile=True, has_touch=True, reduced_motion='reduce')
    p.set_default_timeout(20000)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=tab')
    p.wait_for_selector('#featureCheck[data-state=done]')
    p.tap('#insLocate')
    session = p.context.new_cdp_session(p)
    canvas = p.locator('#insCanvas')

    def swipe(x, y):
        for i in range(10):
            session.send('Input.dispatchTouchEvent', dict(type='touchStart' if not i else 'touchMove',
                         touchPoints=[dict(x=x, y=y-i*12, id=1)]))
        # Keep the finger still at the end so momentum cannot consume the next tap.
        p.wait_for_timeout(200)
        session.send('Input.dispatchTouchEvent', dict(type='touchEnd', touchPoints=[]))

    for w, h in [(780, 360), (640, 320), (915, 412), (320, 520), (360, 640), (393, 852)]:
        p.set_viewport_size(dict(width=w, height=h))
        for full in [False, True]:
            if full:
                p.tap('#insExpand')
            assert p.is_visible('#insViewer') == full, (w, full)
            p.tap('[data-ins-view="XY"]')
            canvas.evaluate('el=>el.scrollIntoView({block:"center",behavior:"instant"})')
            p.wait_for_selector('#insCanvas[data-display="surface"]')
            rect = p.locator('.ins-view').bounding_box()
            box = canvas.bounding_box()
            scroll = 'document.getElementById("insViewer").scrollTop' if full else 'scrollY'
            before = p.evaluate(scroll)

            y = h / 2 + 68
            x = rect['x'] + rect['width'] - 20
            if h <= 600:
                assert x > box['x'] + box['width']
                assert p.evaluate('([x,y])=>document.elementFromPoint(x,y).classList.contains("ins-stage")',
                                  [x, y]), (w, full)
                swipe(x, y)
                p.wait_for_function(scroll + ' > ' + str(before + 8), timeout=3000)
                assert p.locator('[data-ins-view="XY"]').get_attribute('aria-pressed') == 'true'
            else:
                # The normal portrait layout keeps its full canvas. Swiping rotates the model.
                assert abs(rect['width'] - box['width'] - 2) < 1
                swipe(x, y)
                p.wait_for_selector('[data-ins-view="XY"][aria-pressed="false"]', timeout=3000)
                assert abs(p.evaluate(scroll) - before) <= 1
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
            if full:
                p.tap('#insExpand')
    assert not errors, errors
    p.context.close()
    print('PASS native touch scrolling past inline and expanded maps, rotation, 320–915 px')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            exercise(browser)
        finally:
            browser.close()
