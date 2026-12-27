"""One deliberate acceptance, recoverable undo and opt-in evidence for jury notes."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def exercise(p):
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(Path(__file__).with_name('offline.html').resolve().as_uri()+'?start=contest')
    loc = p.locator

    def layout():
        for width in (320, 360, 390, 480, 540, 766, 960, 1024, 1366):
            p.set_viewport_size(dict(width=width,height=820))
            assert not p.evaluate("""[document.documentElement,...document.querySelectorAll(
            '#quickJury,.q-main,.q-title,.q-actions,.q-feedback,#quickJury button,#verdictFacts,#verdictItems')]
            .filter(n=>n.clientWidth && n.scrollWidth > n.clientWidth+1).map(n=>n.id||n.className)"""),width

    def save():
        with p.expect_download() as e:
            p.click('#verdictExport')
        return json.loads(e.value.path().read_bytes())['rows']

    p.wait_for_selector('#jury-A001')
    p.select_option('#juryFilter','pending')
    p.click('#jury-A002 button')
    p.wait_for_selector('#verdictAccept')
    assert p.input_value('#quickChoice')=='pending'
    assert p.is_hidden('#verdictInsert')
    layout()
    p.fill('#quickNote','Комментарий к проверке')
    assert p.is_hidden('#verdictAccept')
    p.click('#quickDiscard')
    p.select_option('#quickChoice','exclude')
    assert p.is_hidden('#verdictAccept')
    p.click('#quickDiscard')
    p.click('#verdictAccept')
    expect(loc('#quickCode')).to_have_text('A003', timeout=20000)
    assert p.input_value('#quickChoice')=='pending'
    assert p.input_value('#reviewDecision')==''
    assert not p.input_value('#quickNote')
    expect(loc('#verdictUndo')).to_contain_text('A002')
    assert p.is_hidden('#verdictAccept') and p.is_visible('#verdictInsert')
    assert loc('#juryState').get_attribute('data-dirty')=='true'
    layout()
    saved = save()
    assert [r['id'] for r in saved if r['decision']=='accept']==['A002']
    assert loc('#juryState').get_attribute('data-dirty')=='false'
    p.click('#verdictUndo')
    assert p.input_value('#jury-A002 select')=='pending'
    assert p.input_value('#juryFilter')=='pending'
    assert loc('#juryState').get_attribute('data-dirty')=='true'
    assert p.inner_text('#quickCode')=='A003'
    assert p.is_hidden('#verdictUndo')
    p.click('#verdictInsert')
    expect(loc('#verdictItems')).to_contain_text('Габарит Z')
    layout()
    item=loc('#verdictItems button').first
    fact=item.locator('span').inner_text()
    assert 'мм' in fact
    item.click()
    assert p.input_value('#quickNote')==fact
    assert p.input_value('#quickChoice')=='pending'
    p.click('#verdictInsert')
    assert item.is_disabled()
    p.keyboard.press('Escape')
    p.select_option('#quickChoice','exclude')
    draft=save()
    assert all(r['decision']=='pending' and not r['note'] for r in draft)
    assert loc('#juryState').get_attribute('data-dirty')=='true'
    p.fill('#quickNote',fact+' · По регламенту')
    p.click('#quickSave')
    accepted=save()
    assert [r['id'] for r in accepted if r['decision']=='exclude']==['A003']
    assert next(r['note'] for r in accepted if r['id']=='A003')==fact+' · По регламенту'
    assert not errors,errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            page = browser.new_page(viewport=dict(width=1366,height=820), reduced_motion='reduce',offline=True)
            exercise(page)
            print('PASS one-step acceptance, worksheet undo, measured evidence, drafts and JSON, 320–1366 px')
        finally:
            browser.close()
