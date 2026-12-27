"""A new pair must open its own report, even while the example is loading."""
import os
import struct
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def part(name, z):
    facet = struct.pack('<12fH', 0, 0, 1, 0, 0, z, 10, 0, z, 0, 10, z, 0)
    return dict(name=name, mimeType='application/octet-stream',
                buffer=bytes(80) + struct.pack('<I', 1) + facet)


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # Park the example's first job to avoid relying on a slow CPU or a network.
    # All later jobs, including the uploaded files, run in real Web Workers.
    page.add_init_script("""(() => {
        if (innerWidth <= 420) delete window.DataTransfer;
        let first = true;
        window.Worker = class extends window.Worker {
            postMessage(data, ...args) {
                if (first && data.scan && data.scanName.includes('tless19')) {
                    first = false;
                    return;
                }
                super.postMessage(data, ...args);
            }
        };
    })()""")
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=tlessSurface')
    page.wait_for_selector('#status.busy')
    with page.expect_file_chooser() as picker:
        page.click('#openPair')
    picker.value.set_files([part('user.stl', .5), part('reference.stl', 0)])
    page.click('#pairMm')
    if page.is_visible('#pairReplace'):
        page.check('#pairReplace')
    page.check('#pairAligned')
    page.click('#pairRun')
    page.wait_for_selector('#status.done', state='attached', timeout=20000)
    expect(page.locator('#name')).to_contain_text('user.stl + reference.stl')
    expect(page.locator('#start')).to_have_attribute('data-view', 'results')
    expect(page.locator('#results')).to_be_visible()
    expect(page.locator('#insCanvas')).to_be_visible()
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in (1366, 390):
            exercise(browser.new_page(viewport=dict(width=width, height=820), offline=True, reduced_motion='reduce',
                                      is_mobile=width<600, has_touch=width<600))
        browser.close()
        print('PASS pair upload supersedes in-progress T-LESS and opens the new map')
