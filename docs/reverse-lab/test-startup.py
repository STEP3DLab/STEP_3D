"""Start the app in a mobile Chromium viewport, including failed script delivery."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(browser, url):
    def mobile(width=390):
        page = browser.new_page(viewport=dict(width=width, height=800), has_touch=True, is_mobile=True)
        page.set_default_timeout(25000)
        return page

    def demo(page):
        page.wait_for_selector('#featureCheck[data-state="done"]')
        assert page.locator('#rlLaunch').count() == 0
        page.tap('#showFeatureMax')
        expect(page.locator('#insSiteValue')).to_contain_text('Δ 1 мм')

    query = '?start=tab&v=test#map'
    # No MIME handling or separate network requests for ES modules are required.
    p = mobile()
    requests = []
    errors = []
    p.on('request', lambda r: requests.append(urlsplit(r.url).path))
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.add_init_script('delete Object.hasOwn; delete Array.prototype.at')
    p.route('**/*.mjs*', lambda r: r.abort())
    p.goto(url + query)
    demo(p)
    assert requests.count('/app.js') == 1 and not any(path.endswith('.mjs') for path in requests)
    assert not errors, errors
    p.close()

    # A missing bundle must not leave the user staring at unresponsive controls.
    p = mobile(320)
    p.route('**/app.js*', lambda r: r.abort())
    p.goto(url + query)
    p.wait_for_selector('#rlLaunch[data-phase=failed]')
    assert p.url == url + query and not p.is_visible('#newCheck')
    assert p.locator('#rlLaunchBackup').evaluate('n=>n.href') == url + 'offline.html' + query
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    p.tap('#rlLaunchBackup')
    demo(p)
    p.close()

    # A stylesheet blocked by a filtering proxy cannot expose an unusable layout.
    p = mobile()
    p.route('**/app.css*', lambda r: r.abort())
    p.goto(url)
    p.wait_for_selector('#rlLaunch[data-phase=failed]')
    assert not p.is_visible('#newCheck')
    p.tap('#rlLaunchBackup')
    p.wait_for_selector('#quickExamples')
    p.tap('#quickExamples button')
    demo(p)
    p.close()

    # Simulate a WebView without native FileList construction or blob workers.
    p = mobile()
    p.add_init_script('''
        delete window.DataTransfer;
        delete AbortSignal.prototype.throwIfAborted;
        window.Worker = class extends window.Worker {
            constructor(url) {
                if (url.startsWith('blob:')) throw new Error('Unsupported Worker URL');
                super(url);
            }
        };
    ''')
    p.route('**/*.stl', lambda r: r.abort())
    p.goto(url + '?start=contest')
    p.wait_for_selector('#jury-A004', timeout=45000)
    p.tap('#jury-A002 button')
    p.wait_for_selector('#insCanvas[data-display=surface]', timeout=25000)
    assert 'A002' in p.inner_text('#quickCode')
    p.close()

    # A successful but empty response gives no script error or ready event.
    p = mobile()
    p.route('**/app.js*', lambda r: r.fulfill(
        status=200, content_type='application/javascript', body='/* incomplete deployment */'))
    p.goto(url + '?start=empty')
    p.wait_for_selector('#rlLaunch[data-phase=slow]')
    assert p.url == url + '?start=empty'
    assert p.is_visible('#rlLaunchRetry') and p.is_visible('#rlLaunchBackup')
    p.close()

    # No hashing means no trusted file comparison. Offer a secure URL.
    p = mobile()
    p.add_init_script("Object.defineProperty(window.crypto, 'subtle', {value: undefined})")
    p.goto(url + query)
    p.wait_for_selector('#rlLaunch[data-phase=crypto]')
    assert p.locator('#rlLaunchRetry').get_attribute('href').startswith('https://')
    assert not p.is_visible('#newCheck')
    p.close()

    # A downloaded offline build needs no sibling files, server or network.
    p = mobile()
    requests = []
    p.context.set_offline(True)
    p.on('request', lambda r: requests.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    p.goto((ROOT / 'offline.html').as_uri() + query)
    demo(p)
    assert not requests, requests
    p.close()
    print('PASS startup, classic bundle, legacy methods, load failure, timeout, Web Crypto and offline recovery')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=ROOT)) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
                try:
                    exercise(browser, 'http://127.0.0.1:' + str(server.server_port) + '/')
                finally:
                    browser.close()
        finally:
            server.shutdown()
