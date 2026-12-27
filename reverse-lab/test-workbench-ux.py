"""Verify the review dashboard, stable dimension navigation and isolated pair intake."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).parent.resolve()
SAMPLES = HERE / 'example'

def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((HERE / 'offline.html').as_uri() + '?start=empty')
    loc=page.locator
    def check_layout(selectors):
        for w in (320,360,390,480,620,740,970,1024,1180,1366,1440):
            page.set_viewport_size(dict(width=w, height=800))
            bad=page.evaluate("""sel=>[document.documentElement,...document.querySelectorAll(sel)]
              .filter(n=>n.clientWidth && n.scrollWidth > n.clientWidth+1)
              .map(n=>[n.id || n.className,n.scrollWidth,n.clientWidth])""",selectors)
            assert not bad,(w,bad)
    def stage(names):
        page.set_input_files('#pairFiles',[SAMPLES/n for n in names])
        expect(loc('#pairDialog')).to_be_visible()
    def report():
        with page.expect_download() as e:page.click('#download')
        return json.loads(e.value.path().read_bytes())
    stage(['gigabot-sites.ply','gigabot-scan.ply'])
    expect(loc('#pairRun')).to_be_hidden()
    page.keyboard.press('Escape')
    stage(['icp-work.stl','icp-cad.stl'])
    page.select_option('#pairUnitA','10')
    page.select_option('#pairUnitB','1')
    page.check('#pairAligned')
    page.click('#pairSwap')
    expect(loc('#pairNameA')).to_have_text('icp-cad.stl')
    assert page.input_value('#pairUnitA')=='1' and page.input_value('#pairUnitB')=='10'
    assert page.is_disabled('#pairRun') and not page.is_checked('#pairAligned')
    page.click('#pairMm')
    page.check('#pairIcp')
    expect(loc('#pairRun')).to_be_enabled()
    check_layout('#pairDialog,#pairRoles,.pair-title,.pair-actions')
    page.click('#pairClose')
    expect(loc('#pairDialog')).to_be_hidden()
    assert not page.input_value('#scan') and not page.input_value('#mesh')
    # Drop both STEP files onto one card. The one-file handler must not run.
    page.evaluate("""files=>{
      const transfer=new DataTransfer();
      for(const [name,data] of files)transfer.items.add(new File([data],name));
      document.querySelector('[data-file=scan]').dispatchEvent(
        new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
      }""",[[name,(SAMPLES/name).read_text()] for name in ('plate-work.step','plate.step')])
    expect(loc('#pairUnitA')).to_be_disabled()
    expect(loc('#pairRun')).to_be_disabled()
    page.check('#pairAligned')
    page.click('#pairRun')
    page.wait_for_selector('#insCanvas[data-display="surface"]')
    initial=report()
    assert initial['measurements']['counts']['outside']==1
    assert not initial.get('registration')
    assert 'plate-work.step' in initial['input_label']
    page.click('[data-dir=insReverse]')
    expect(loc('#insReverse')).to_have_attribute('aria-pressed','true')
    page.click('[data-dir=insForward]')
    expect(loc('#insForward')).to_have_attribute('aria-pressed','true')
    page.click('#walkIssues')
    expect(loc('#issueSteps')).to_contain_text('Ø отверстия 3')
    expect(loc('#issueSteps')).to_contain_text('Эталон 24')
    expect(loc('#issueSteps')).to_contain_text('Работа 25')
    page.click('#issueNext')
    expect(loc('#issueSteps')).to_contain_text('№16')
    check_layout('#snapshot,.insight-item,#insSite,#issueSteps,#inspection,.topbar')
    page.click('#issuePrev')
    page.click('#issueSteps .walk-row')
    expect(loc('[data-me-id="10"]')).to_have_attribute('aria-expanded','true')
    page.click('[data-step=files]')
    stage(['gigabot-cad.stl','gigabot-scan.ply'])
    expect(loc('#pairNameA')).to_have_text('gigabot-scan.ply')
    assert page.is_disabled('#pairSwap') and page.is_visible('#pairReplace')
    page.click('#pairMm')
    page.check('#pairAligned')
    assert page.is_disabled('#pairRun')
    page.keyboard.press('Escape')
    page.click('[data-step=results]')
    assert page.evaluate('scrollY') > 300
    assert report()==initial
    assert not errors,errors
    print('PASS file roles and units, rejected input, drop, replace guard, map walk, intact report, 320–1440 px')

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page=browser.new_page(viewport=dict(width=1366,height=800),offline=True,reduced_motion='reduce')
        page.set_default_timeout(18000)
        exercise(page)
        browser.close()
