"""Exercise the browser's standalone XLSX writer with the bundled JSZip, Node and openpyxl."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from xml.etree import ElementTree as ET

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent

generate = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
globalThis.JSZip = require('./vendor/jszip.min.js');
(async () => {
  const {exportJurySheet} = await import('./sheet-export.mjs');
  const {regionalJuryScheme} = await import('./jury-scheme.mjs');
  const sample = regionalJuryScheme();
  const data = {...sample, stage:'Проверка', date:'30.12.2026', code:'0012', locked:true,
    version:'2026', experts:['Контролёр','Первый','Второй','Третий'],
    evidence:[{name:'RMS & P95',value:'0,0007',unit:'мм'}],
    rows:sample.rows.map(r => ({...r, marks:[3,3,3],score:r.max}))};
  const save = async(name, patch) => fs.writeFileSync(process.argv[1]+'/'+name+'.xlsx',
    await exportJurySheet({...data,...patch}));
  data.rows[0].note='=WEBSERVICE("не ссылка") <&>\x00';
  await save('all',{groups:{'А1':data.experts}});
  await save('part',{scope:'Б1'});
  await save('blank',{blank:true});
  const firstJ=data.rows.findIndex(r=>r.type==='J');
  data.rows[0].score=0;
  data.rows[firstJ].marks=[1,2,2];
  await save('partial',{});
  data.rows[1].score=0.1;                     // not an allowed step
  data.rows[firstJ].marks=[0,null,2];         // spread > 1, even before all three marks
  data.rows[firstJ+1].marks=[null,null,null];
  data.rows[firstJ+2].marks=[3,3,4];          // invalid mark
  data.rows[firstJ+3].marks=[0,0,0];          // valid low score
  await save('review',{});
  await save('incomplete',{rows:data.rows.slice(1)});
  assert.throws(()=>exportJurySheet({...data,rows:[{...data.rows[0],max:3}]}),/аспекта/);
  assert.throws(()=>exportJurySheet({...data,scope:'Я999'}),/критериев/);
})().catch(err=>{console.error(err);process.exit(1)});
"""


def check(folder):
    def book(stem, formulas=False):
        return load_workbook(folder / (stem + '.xlsx'), data_only=not formulas)

    with ZipFile(folder / 'all.xlsx') as z:
        assert not z.testzip()
        for path in z.namelist():
            if path.endswith(('.xml', '.rels')):
                ET.fromstring(z.read(path))
        assert not any('externalLink' in name or 'vbaProject' in name for name in z.namelist())
    wb = book('all')
    assert wb.sheetnames == ['Сводка', 'Аспекты', 'Методика', 'Измерения', 'Группы']
    assert [wb.active[f'F{i}'].value for i in range(7, 14)] == [12, 25, 25, 17, 10, 11, 100]
    assert wb.active['E13'].value == 159
    assert wb.active['G13'].value == 'Сверить'
    assert '0012' in wb.active['A4'].value
    assert 'ЦСО' in wb.active['A5'].value
    assert wb['Измерения']['B6'].value == 'RMS & P95'
    assert wb['Измерения']['C6'].value == '0,0007'
    assert wb['Группы']['C6'].value == 'Контролёр'
    assert wb['Группы']['C7'].value == 'Первый'
    assert len(wb['Аспекты'].data_validations.dataValidation) == 159
    assert wb['Аспекты'].freeze_panes == 'D7'
    assert wb['Аспекты'].auto_filter.ref == 'A6:N165'
    assert wb['Аспекты'].protection.sheet
    assert wb['Аспекты']['G7'].protection.locked and wb['Аспекты']['L7'].protection.locked
    assert not wb['Аспекты']['K7'].protection.locked and not wb['Аспекты']['H30'].protection.locked
    assert not wb['Аспекты']['M7'].protection.locked and wb['Аспекты']['H7'].protection.locked
    for s in wb:
        assert s.print_area and s.print_title_rows
        assert str(s.page_setup.paperSize) == '9' and s.page_setup.fitToWidth == 1
        assert s.page_setup.orientation in ('portrait', 'landscape')
    method = list(wb['Методика'].values)
    assert method[4] == ('Код', 'Субкритерий', 'Тип аспекта', 'Аспект', 'Судейский балл',
                         'Методика проверки аспекта', 'Требование или номинальный размер',
                         'Проф. задача', 'Макс. балл')
    assert sum(1 for r in method if r[2] == 'И') == 121
    assert sum(1 for r in method if r[2] == 'С') == 38
    assert [r[4] for r in method if r[4] is not None][1:] == [0, 1, 2, 3] * 38
    assert sum('Сверить.' in str(r[6]) for r in method) == 13
    wf = book('all', formulas=True)
    assert wf['Аспекты']['M7'].data_type == 's'
    assert wf['Аспекты']['M7'].value == '=WEBSERVICE("не ссылка") <&>'
    assert wf['Сводка']['F13'].value.startswith('=IF(')
    assert 'SUMPRODUCT' in wf['Сводка']['F7'].value
    assert 'OR(K7=0,K7=0.25)' in wf['Аспекты']['L7'].value
    assert 'ROUND' in wf['Аспекты']['L30'].value
    assert 'Переоценка' in wf['Аспекты']['N30'].value
    assert not any('WEBSERVICE' in str(c.value) for s in wf for row in s for c in row if c.data_type == 'f')
    part = book('part')
    assert part['Сводка']['F8'].value == part['Сводка']['C8'].value == 10.5
    assert part['Сводка']['G8'].value == 'Готово'
    assert all(r[1] == 'Б1' for r in list(part['Аспекты'].values)[6:-1])
    blank = book('blank')
    assert blank['Сводка']['F13'].value is None and blank['Сводка']['E13'].value == 0
    assert blank['Измерения']['C6'].value is None
    assert all(all(v is None for v in r[7:13]) for r in list(blank['Аспекты'].values)[6:-1])
    partial = book('partial')
    assert partial['Аспекты']['L7'].value == 0
    assert partial['Аспекты']['L30'].value == 0.28
    assert partial['Сводка']['F13'].value == 99.53
    review = book('review')
    assert review['Аспекты']['N8'].value == 'Проверьте'
    assert [review['Аспекты'][f'N{i}'].value for i in range(30, 34)] == [
        'Переоценка', 'Ожидает', 'Проверьте', 'Готово']
    assert [review['Аспекты'][f'L{i}'].value for i in range(30, 34)] == [None, None, None, 0]
    assert review['Сводка']['F13'].value is None
    incomplete = book('incomplete')
    assert incomplete['Сводка']['G7'].value == 'Неполная схема'
    assert incomplete['Сводка']['F13'].value is None


if __name__ == '__main__':
    with TemporaryDirectory() as work:
        subprocess.run(['node', '-e', generate, work], cwd=ROOT, check=True)
        check(Path(work))
    print('OK — Excel forms, formulas, signatures, scale validation and blank, scoped and complete summaries')
