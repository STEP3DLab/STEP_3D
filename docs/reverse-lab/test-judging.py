"""Card and worksheet must share one validated decision map. Run after building offline.html."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright


def exercise(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.context.set_offline(True)
    page.goto(Path(__file__).with_name('offline.html').resolve().as_uri() + '?start=contest')
    page.wait_for_selector('#jury-A004')
    page.select_option('#juryFilter', 'pending')
    page.click('#jury-A001 button')
    page.wait_for_selector('#quickChoice')
    assert page.inner_text('#quickCode') == 'A001'
    assert page.inner_text('#quickScore') == '50 / 100'
    page.click('#goJudge')
    assert page.evaluate("document.activeElement.id === 'quickChoice'")
    assert page.is_disabled('#quickSave')
    page.select_option('#quickChoice', 'accept')
    page.click('#quickNext')
    assert page.get_attribute('#quickNote','aria-invalid') == 'true'
    assert page.input_value('#jury-A001 select') == 'pending'
    assert page.input_value('#reviewDecision') == ''
    page.fill('#quickNote','Проверены допуски')
    for w in [320,360,390,540,640,768,960,1024,1180,1366,1440]:
        page.set_viewport_size(dict(width=w,height=820))
        assert not page.evaluate("""[document.documentElement,...document.querySelectorAll(
            '#quickJury,.q-main,.q-title,.q-actions,.q-feedback,#quickJury button')]
            .filter(n=>n.clientWidth && n.scrollWidth > n.clientWidth+1).map(n=>n.id||n.className)"""),w
    page.click('#returnBatch')
    assert page.is_visible('#juryDraft') and page.is_disabled('#jury-A001 select')
    assert page.get_attribute('#juryState','data-dirty') == 'true'
    with page.expect_download() as e:
        page.click('#juryJson')
    data=json.loads(e.value.path().read_bytes())
    assert data['approved']==0 and data['rows'][0]['note']==''
    assert page.get_attribute('#juryState','data-dirty')=='true'
    page.click('#jury-A001 button')
    page.wait_for_selector('#quickChoice')
    assert page.input_value('#quickNote')=='Проверены допуски'
    page.click('#quickSave')
    assert page.locator('#jury-A001').count()==0
    assert page.get_attribute('#quickState','data-choice')=='accept'
    page.click('#quickUndo')
    assert page.input_value('#quickChoice')=='pending'
    assert page.input_value('#quickNote')==''
    page.select_option('#quickChoice','accept')
    page.fill('#quickNote','Согласовано')
    page.click('#toReview')
    page.fill('#reviewNote', 'Отдельное заключение по A001')
    page.press('#quickNote','Control+Enter')
    page.wait_for_selector('#replaceDialog[open]')
    page.click('#replaceDialog [value="cancel"]')
    assert page.inner_text('#quickCode') == 'A001'
    assert page.input_value('#reviewNote') == 'Отдельное заключение по A001'
    assert page.get_attribute('#quickState','data-choice') == 'accept'
    page.click('#quickNext')
    with page.expect_download() as e:
        page.click('#saveBefore')
    previous=json.loads(e.value.path().read_bytes())
    assert 'Отдельное заключение по A001' in str(previous['expert_review'])
    page.wait_for_selector('#quickCode:text("A002")')
    assert not page.input_value('#reviewNote')
    assert page.input_value('#quickNote')==''
    assert page.input_value('#juryFilter')=='pending'
    page.select_option('#quickChoice','exclude')
    page.click('#quickSave')
    assert page.get_attribute('#quickNote','aria-invalid')=='true'
    page.click('#quickDiscard')
    assert page.input_value('#quickChoice')=='pending'
    page.select_option('#quickChoice','accept')
    page.click('#quickSave')
    page.click('#quickCount')
    assert page.input_value('#juryFilter')=='all'
    assert page.input_value('#jury-A002 select')=='accept'
    page.click('#juryUndo')
    assert page.input_value('#jury-A002 select')=='pending'
    page.select_option('#juryFilter', 'review')
    page.click('#jury-A003 button')
    page.wait_for_selector('#quickCode:text("A003")')
    page.select_option('#quickChoice','exclude')
    page.fill('#quickNote','Габариты вне допуска')
    page.click('#quickNext')
    page.wait_for_selector('#jury-A003')
    assert page.input_value('#juryFilter')=='review'
    with page.expect_download() as e:
        page.click('#juryJson')
    data=json.loads(e.value.path().read_bytes())
    assert data['approved']==1 and data['excluded']==1 and data['pending']==2
    assert data['rows'][0]['note']=='Согласовано'
    page.click('#batchClear')
    assert page.is_hidden('#quickJury')
    assert page.locator('#quickChoice').count()==0
    # Blocked work can be excluded or kept pending. No automatic decision.
    page.evaluate("""()=>{
      const rows=[{id:'A001',score:40,critical_fail:true},{id:'A002',error:'SIZE'}];
      mountContest({rows,total:2,complete:true,rubric_sha256:'aa'},()=>{});
      document.getElementById('quickJury').dispatchEvent(new CustomEvent(
        'reverse-lab-open-judge',{detail:{id:'A001'}}));
    }""")
    page.click('[data-step="results"]')
    page.wait_for_selector('#quickChoice')
    assert page.is_disabled('#quickChoice option[value=accept]')
    assert 'К ведомости' in page.inner_text('#quickNext')
    page.select_option('#quickChoice','exclude')
    page.click('#quickSave')
    assert page.input_value('#jury-A001 select')=='exclude'
    assert not errors,errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page=browser.new_page(viewport=dict(width=1366,height=768), reduced_motion='reduce')
        page.set_default_timeout(30000)
        exercise(page)
        browser.close()
        print('PASS in-report jury validation, filters, drafts, undo, next work, JSON and blocked entries')

