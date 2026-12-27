"""Verify the preview, privacy controls, adaptive layout and A4 printing offline."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

try:
    import fitz
except ImportError:
    fitz = None


def exercise(p):
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.context.set_offline(True)
    p.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=step')
    p.wait_for_selector('#insCanvas[data-display="surface"]')
    p.click('#criteriaOpen')
    p.click('#criteriaSurfaceExample')
    p.wait_for_function("document.querySelector('#criteriaMesh').value.length===64")
    p.click('#criteriaFreeze')
    p.click('[data-step=results]')
    p.click('[data-ins-view="XY"]')
    canvas = p.wait_for_selector('#insCanvas[data-display="surface"]')
    box = canvas.bounding_box()
    canvas.click(position=dict(x=box['width'] * .70, y=box['height'] * .50))
    p.click('#insPin')
    p.click('#insCompare')
    p.wait_for_selector('#insCompare[aria-pressed=true]')
    p.wait_for_selector('#insCanvas[data-display="surface"]')
    p.click('#toReview')
    p.fill('#reviewCode', 'SECRET17')
    p.fill('#reviewNote', 'SECRETMEMO <img src=x>')
    p.click('#reportOptions')
    paper = p.locator('#pdfPreview .rl-paper')
    dims = paper.locator('.paper-dims tbody tr')
    assert dims.count() == 4
    assert 'слева работа, справа CAD' in paper.inner_text()
    assert paper.locator('.paper-probe-list tbody tr').count() == 1
    assert 'Сокращённая копия' in paper.inner_text()
    assert 'из 32' in paper.inner_text() and 'Демонстрационный протокол' in paper.inner_text()
    assert 'SECRET' not in paper.inner_text() and 'plate-work.step' not in paper.inner_text()
    assert paper.locator('canvas').count() == 1
    assert paper.locator('.paper-score').count() == 1
    p.uncheck('#pdfChart')
    p.uncheck('#pdfRules')
    p.select_option('#pdfDims', 'counts')
    assert paper.locator('canvas,table').count() == 0
    assert 'Демонстрационный протокол' in paper.inner_text()
    p.check('#pdfChart')
    p.check('#pdfRules')
    p.select_option('#pdfDims', 'all')
    assert dims.count() == 32
    assert 'Сокращённая копия' not in paper.inner_text()
    p.uncheck('#pdfPrivate')
    p.fill('#pdfContest', 'SECRETCONTEST')
    p.fill('#pdfAuthor', 'SECRETAUTHOR')
    p.check('#pdfNames')
    source = p.locator('#sourceFiles').text_content()
    assert source and source in paper.inner_text(), source
    secrets = ['SECRET17', 'SECRETMEMO', 'SECRETCONTEST', 'SECRETAUTHOR']
    assert all(t in paper.inner_text() for t in secrets)
    assert not paper.locator('img').count()
    p.keyboard.press('Escape')

    def check_pdf(named):
        pdf = p.pdf(format='A4', print_background=True)
        assert pdf.startswith(b'%PDF')
        assert not p.locator('#pdfPages > *').count()
        if fitz is not None:
            with fitz.open(stream=pdf, filetype='pdf') as doc:
                text = ' '.join(page.get_text() for page in doc)
                assert all(page.get_text().strip() for page in doc)
                assert 'Замеры на карте' in text
                assert 'Reverse Lab' in text and 'Демонстрационный протокол' in text
                assert all((t in text) == named for t in secrets), text
                assert named or ('plate-work.step' not in text and source not in text)

    check_pdf(True)
    p.click('#print')
    p.check('#pdfPrivate')
    p.select_option('#pdfDims', 'flag')
    assert 'SECRET' not in paper.inner_text() and source not in paper.inner_text()
    for width in [320, 390, 768, 900, 1024, 1366]:
        p.set_viewport_size(dict(width=width, height=760))
        assert p.locator('#pdfStudio').evaluate('n=>n.scrollWidth<=n.clientWidth+1'), width
        if width <= 850:
            p.click('#pdfSwitch')
        assert paper.is_visible()
        assert p.locator('#pdfPreview').evaluate('n=>n.scrollWidth<=n.clientWidth+1'), width
        if width <= 850:
            p.click('#pdfSwitch')
    p.evaluate("""window.print=()=>{
        window.dispatchEvent(new Event('beforeprint'));
        window.pdfText=document.querySelector('#pdfPages').textContent;
        window.dispatchEvent(new Event('afterprint'));
    }""")
    p.click('#pdfRun')
    printed = p.evaluate('window.pdfText')
    assert 'SECRET' not in printed and 'из 32' in printed and 'Критерии задания' in printed
    check_pdf(False)
    p.click('#criteriaOpen')
    check_pdf(False)
    assert not errors, errors
    print('PASS print privacy, optional fields, sections, 320–1366 px, A4 PDF' +
          (' with text extraction' if fitz else ''))


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(viewport=dict(width=1366, height=920), reduced_motion='reduce')
        page.set_default_timeout(16000)
        exercise(page)
        browser.close()
