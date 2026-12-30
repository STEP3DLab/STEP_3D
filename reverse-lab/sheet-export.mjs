// A small, offline OOXML writer. All formulas are built from trusted column names
// and row numbers. User text is always an inline string, never a formula.
export function exportJurySheet(data) {
  if (!globalThis.JSZip) throw Error('Для экспорта Excel нужен JSZip. Обновите страницу или автономную версию.');
  const zip = new globalThis.JSZip();
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml = (s) =>
    String(s ?? '')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF\uD800-\uDFFF]/gu, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const label = (s) =>
    xml(
      String(s ?? '')
        .slice(0, 32767)
        .replace(/_x([A-Fa-f0-9]{4})_/g, '_x005F_x$1_')
    );
  const part = (path, body) => zip.file(path, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body);
  const rounded = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const col = (i) => String.fromCharCode(65 + i);
  const notice = 'Рабочая ведомость для сверки. Официальный бланк выгружается из ЦСО.';
  const group = Array.from({ length: 4 }, (_, i) => String(data.groups?.[data.scope]?.[i] || data.experts?.[i] || ''));
  const role = (i) => (i ? 'Эксперт ' + i : 'Руководитель');
  const depth = (str, w) =>
    String(str ?? '')
      .split('\n')
      .reduce((n, t) => n + Math.max(1, Math.ceil(t.length / w)), 0);
  const scope = data.scope;
  const input = (data.rows || []).filter((r) => !scope || r.sub === scope);
  const criteria = !scope
    ? data.criteria || []
    : (data.criteria || [])
        .filter((c) => input.some((r) => r.criterion === c.code))
        .map((c) => ({
          ...c,
          name: scope + '   ' + (input.find((r) => r.criterion === c.code).subName || c.name),
          max: rounded(input.reduce((v, r) => v + (r.criterion === c.code ? r.max : 0), 0)),
        }));
  const evidence = data.blank ? [] : data.evidence || [];
  const isAmount = (v) => typeof v === 'number' && Number.isFinite(v) && rounded(v) === v;
  if (
    !criteria.length ||
    criteria.some((c) => !c.code || !isAmount(c.max) || c.max <= 0) ||
    new Set(criteria.map((c) => c.code.toUpperCase())).size !== criteria.length
  )
    throw Error('Проверьте коды и максимумы критериев.');
  const rows = criteria.flatMap((c) => input.filter((r) => r.criterion === c.code));
  if (
    rows.length !== input.length ||
    rows.some((r) => !['J', 'M'].includes(r.type) || !isAmount(r.max) || r.max <= 0 || r.max > 2)
  )
    throw Error('Укажите для каждого аспекта критерий, тип и максимум от 0,01 до 2 баллов.');
  const sheets = [];
  const fonts = [
    [10, '18334A'],
    [10, 'FFFFFF', true],
    [16, 'FFFFFF', true],
    [10, '0E6160', true],
    [9, '425C70'],
    [10, '0F3460', true],
    [10, '127651', true],
    [9, 'FFFFFF', true],
    [9, '8C4314', true],
    [9, '18334A'],
  ];
  const fills = ['none', 'gray125', '132E47', '0A6869', 'E5F4F2', 'F0F5F8', 'EAF2FF', 'FFFFFF', 'FFF0D6'];
  // Each style records font, fill, alignment, border and number format.
  const formats = {
    plain: [0, 7],
    hero: [2, 2],
    bar: [1, 3],
    light: [5, 5],
    caption: [4, 5],
    head: [7, 2, 'center', 1],
    body: [0, 7, 'left', 1],
    mid: [0, 7, 'center', 1],
    id: [5, 5, 'center', 1],
    num: [0, 7, 'center', 1, 164],
    output: [3, 4, 'center', 1, 164],
    state: [3, 4, 'center', 1],
    total: [1, 3, 'center', 1, 164],
    sum: [1, 3, 'center', 1],
    edit: [5, 6, 'center', 1],
    points: [5, 6, 'center', 1, 164],
    off: [4, 5, 'center', 1],
    note: [0, 6, 'left', 1],
    soft: [3, 4],
    hint: [4, 7],
    sign: [0, 7, 'left', 1],
    alert: [8, 8, 'left', 1],
    small: [9, 7, 'left', 1],
    warn: [8, 8, 'center', 1],
    group: [3, 4, 'left', 1],
  };
  const styles = Object.keys(formats);
  part(
    'xl/styles.xml',
    `<styleSheet xmlns="${ns}">
    <numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts>
    <fonts count="${fonts.length}">${fonts
      .map(
        ([size, color, bold]) =>
          `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`
      )
      .join('')}</fonts>
    <fills count="${fills.length}">${fills
      .map((fill, i) =>
        i < 2
          ? `<fill><patternFill patternType="${fill}"/></fill>`
          : `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`
      )
      .join('')}</fills>
    <borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>
    <border>${['left', 'right', 'top', 'bottom'].map((side) => `<${side} style="thin"><color rgb="FFD1DFE7"/></${side}>`).join('')}<diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${styles.length}">${Object.values(formats)
      .map(
        ([font, fill, align = 'left', border = 0, fmt = 0]) =>
          `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1" applyProtection="1"><alignment horizontal="${align}" vertical="center" wrapText="1" indent="${align === 'left' ? 1 : 0}"/><protection locked="${fill === 6 ? 0 : 1}"/></xf>`
      )
      .join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    <dxfs count="2"><dxf><font><b/><color rgb="FF962319"/></font><fill><patternFill><bgColor rgb="FFFFE9DF"/></patternFill></fill></dxf>
    <dxf><font><b/><color rgb="FF08613F"/></font><fill><patternFill><bgColor rgb="FFDAF5E9"/></patternFill></fill></dxf></dxfs>
  </styleSheet>`
  );

  function sheet(name, widths, landscape = false) {
    const lines = [],
      merges = [],
      validations = [],
      highlights = [];
    const last = col(widths.length - 1);
    const book = { name, last, lines, repeat: 0 };
    sheets.push(book);
    function row(height, cells) {
      const n = lines.length + 1;
      let i = 0;
      const body = cells
        .map(([value, style = 'body', span = 1, formula = '']) => {
          const addr = col(i) + n;
          i += span;
          if (span > 1) merges.push(`${addr}:${col(i - 1)}${n}`);
          const cell = `<c r="${addr}" s="${styles.indexOf(style)}"`;
          const number = Number.isFinite(value);
          if (formula) return `${cell} t="${number ? 'n' : 'str'}"><f>${xml(formula)}</f><v>${xml(value)}</v></c>`;
          if (value == null || value === '') return cell + '/>';
          if (number) return `${cell} t="n"><v>${value}</v></c>`;
          return `${cell} t="inlineStr"><is><t xml:space="preserve">${label(value)}</t></is></c>`;
        })
        .join('');
      if (i !== widths.length) throw Error('Проверьте ширину строки в ведомости.');
      lines.push(`<row r="${n}" ht="${Math.min(409, height)}" customHeight="1">${body}</row>`);
      return n;
    }
    const band = (message, style = 'caption', height = 22) => row(height, [[message, style, widths.length]]);
    const head = (names, height = 27) =>
      row(
        height,
        names.map((x) => [x, 'head'])
      );
    const status = (column, start, end) => {
      const ref = column + start;
      highlights.push(`<conditionalFormatting sqref="${ref}:${column + end}">
      <cfRule type="expression" dxfId="0" priority="1"><formula>OR(${ref}="Переоценка",${ref}="Проверьте",${ref}="Избыток")</formula></cfRule>
      <cfRule type="expression" dxfId="1" priority="2"><formula>${ref}="Готово"</formula></cfRule></conditionalFormatting>`);
    };
    const validate = (range, type, upper, error) => {
      const rule =
        type === 'custom'
          ? '<formula1>' + xml(upper) + '</formula1>'
          : '<formula1>0</formula1><formula2>' + upper + '</formula2>';
      validations.push(
        `<dataValidation type="${type}" allowBlank="1" showErrorMessage="1" errorStyle="stop" errorTitle="Проверьте балл" error="${xml(error)}" sqref="${range}">${rule}</dataValidation>`
      );
    };
    function finish(freeze, left = 0, filter = '') {
      book.repeat = freeze;
      const top = col(left) + (freeze + 1);
      const pane = left ? 'bottomRight' : 'bottomLeft';
      part(
        `xl/worksheets/sheet${sheets.length}.xml`,
        `<worksheet xmlns="${ns}" xmlns:r="${rel}">
        <sheetPr><tabColor rgb="${landscape ? 'FF0A6869' : 'FF144B71'}"/><pageSetUpPr fitToPage="1"/></sheetPr>
        <dimension ref="A1:${last}${lines.length}"/>
        <sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="${landscape ? 85 : 95}">
          <pane ${left ? 'xSplit="' + left + '"' : ''} ySplit="${freeze}" topLeftCell="${top}" activePane="${pane}" state="frozen"/>
          <selection pane="${pane}" activeCell="${top}" sqref="${top}"/>
        </sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>
        <cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
        <sheetData>${lines.join('')}</sheetData>
        ${name === 'Аспекты' && data.locked ? '<sheetProtection sheet="1" objects="1" scenarios="1" autoFilter="0"/>' : ''}
        ${filter ? '<autoFilter ref="' + filter + '"/>' : ''}
        <mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
        ${highlights.join('')}
        ${validations.length ? '<dataValidations count="' + validations.length + '">' + validations.join('') + '</dataValidations>' : ''}
        <printOptions horizontalCentered="1"/>
        <pageMargins left="0.36" right="0.36" top="0.42" bottom="0.52" header="0.19" footer="0.22"/>
        <pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="${name === 'Сводка' ? 1 : 0}"/>
        <headerFooter><oddFooter>&amp;LReverse Lab     /     &amp;A&amp;RСтраница &amp;P из &amp;N</oddFooter></headerFooter>
      </worksheet>`
      );
    }
    return { row, band, head, status, validate, finish };
  }

  const identity =
    'Работа  ' +
    (data.code || '____________') +
    '     /     ' +
    (data.date || '________________') +
    (scope ? '     /     ' + scope : '');
  const warnings = rows.filter((r) => r.warning).length;
  const title =
    [data.title, data.stage].filter(Boolean).join('   ·   ') || 'Конкурс  _________________________________________';
  const description = [data.skill, data.version && 'Схема ' + data.version].filter(Boolean).join('   ·   ');
  const measured = rows.map((r) => {
    const judging = r.type === 'J';
    const marks = Array.from({ length: 3 }, (_, i) => (data.blank ? null : (r.marks?.[i] ?? null)));
    const measurement = data.blank ? null : (r.score ?? null);
    let score = null,
      state = 'Ожидает';
    if (judging) {
      if (marks.some((v) => v != null && (!Number.isInteger(v) || v < 0 || v > 3))) state = 'Проверьте';
      else if (Math.max(...marks.filter((v) => v != null)) - Math.min(...marks.filter((v) => v != null)) > 1)
        state = 'Переоценка';
      else if (marks.every((v) => v != null)) score = rounded((r.max * marks.reduce((s, v) => s + v, 0)) / 9);
    } else if (measurement != null) {
      if (
        !isAmount(measurement) ||
        measurement < 0 ||
        measurement > r.max ||
        (r.steps?.length && !r.steps.includes(measurement))
      )
        state = 'Проверьте';
      else score = measurement;
    }
    if (score !== null) state = r.warning ? 'Сверить' : 'Готово';
    return { r, marks, measurement, score, state };
  });
  const first = 7,
    end = Math.max(first, first + rows.length - 1);
  const sum = (items, pick) => rounded(items.reduce((s, x) => s + pick(x), 0));
  const stats = criteria.map((c) => {
    const items = measured.filter((a) => a.r.criterion === c.code);
    const maximum = sum(items, (a) => a.r.max);
    const count = items.filter((a) => a.score !== null).length;
    const complete = maximum === c.max && count === items.length;
    const ready = items.some((a) => a.r.warning) ? 'Сверить' : 'Готово';
    return {
      c,
      maximum,
      count,
      points: complete ? sum(items, (a) => a.score) : null,
      ready,
      state: maximum < c.max ? 'Неполная схема' : maximum > c.max ? 'Избыток' : complete ? ready : 'Ожидает',
    };
  });

  // Overview. Numeric zero is a decision, a blank is pending. No provisional
  // result is presented as a total when even one criterion is incomplete.
  {
    const s = sheet('Сводка', [7, 49, 9, 9, 11, 10, 16]);
    s.band(data.blank ? 'Оценочный лист    /    Бланк' : 'Оценочный лист    /    Сводка', 'hero', 34);
    s.band(title, 'bar', Math.max(27, 8 + 14 * depth(title, 87)));
    s.band(description, 'light', Math.max(25, 8 + 14 * depth(description, 87)));
    s.row(24, [
      [identity, 'soft', 4],
      [data.locked ? 'Схема зафиксирована' : 'Схема редактируется', 'soft', 3],
    ]);
    s.band(notice, 'caption', 24);
    s.head(['Код', scope ? 'Субкритерий' : 'Критерий', 'План', 'Макс.', 'Оценено', 'Баллы', 'Статус']);
    const ref = (letter) => `'Аспекты'!$${letter}$${first}:$${letter}$${end}`;
    stats.forEach(({ c, maximum, count, points, state, ready }, i) => {
      const n = first + i;
      const match = `--(${ref('A')}=A${n})`;
      const limit = `ROUND(SUMPRODUCT(${match},${ref('G')}),2)`;
      const number = `SUMPRODUCT(${match},--ISNUMBER(${ref('L')}))`;
      const value = `IF(AND(D${n}=C${n},E${n}=SUMPRODUCT(${match})),ROUND(SUMPRODUCT(${match},${ref('L')}),2),"")`;
      const flag = `IF(D${n}<C${n},"Неполная схема",IF(D${n}>C${n},"Избыток",IF(ISNUMBER(F${n}),"${ready}","Ожидает")))`;
      s.row(Math.max(32, 13 * depth(c.name, 40) + 9), [
        [c.code, 'id'],
        [c.name, 'small'],
        [c.max, 'num'],
        [maximum, 'num', 1, limit],
        [count, 'mid', 1, number],
        [points, 'output', 1, value],
        [state, ready === 'Готово' ? 'state' : 'warn', 1, flag],
      ]);
    });
    const tail = first + stats.length - 1;
    const plan = sum(criteria, (c) => c.max);
    const complete = (scope || plan === 100) && stats.every((x) => x.points !== null);
    const ready = warnings ? 'Сверить' : 'Готово';
    const total = complete ? sum(stats, (x) => x.points) : null;
    const n = tail + 1;
    s.row(30, [
      [scope ? 'ИТОГО ПО СУБКРИТЕРИЮ' : 'ИТОГО', 'sum', 2],
      [plan, 'total', 1, `ROUND(SUM(C7:C${tail}),2)`],
      [sum(stats, (x) => x.maximum), 'total', 1, `ROUND(SUM(D7:D${tail}),2)`],
      [sum(stats, (x) => x.count), 'sum', 1, `SUM(E7:E${tail})`],
      [
        total,
        'total',
        1,
        `IF(AND(C${n}=${scope ? plan : 100},COUNT(F7:F${tail})=ROWS(F7:F${tail})),ROUND(SUM(F7:F${tail}),2),"")`,
      ],
      [complete ? ready : 'Не завершено', 'sum', 1, `IF(ISNUMBER(F${n}),"${ready}","Не завершено")`],
    ]);
    s.band(
      scope
        ? 'Выгружен только выбранный субкритерий. Итог относится к его аспектам.'
        : 'План — вес критерия. Макс. — сумма максимумов его аспектов. «Оценено» показывает число проверенных аспектов. Итог доступен при полном заполнении схемы на 100 баллов.',
      'caption',
      35
    );
    if (warnings)
      s.band(
        'Сверьте расхождения с документами этапа. Число отмеченных аспектов — ' + warnings + '. См. лист «Методика».',
        'alert',
        30
      );
    if (data.groups && !scope)
      s.band('Состав и подписи экспертов по субкритериям приведены на листе «Группы».', 'bar', 25);
    else {
      s.band('Экспертная группа    /    Подписи', 'bar', 24);
      s.row(21, [
        ['№', 'head'],
        ['Фамилия, имя, отчество', 'head', 3],
        ['Роль', 'head', 2],
        ['Подпись', 'head'],
      ]);
      group.forEach((name, i) =>
        s.row(Math.max(31, 8 + 14 * depth(name, 52)), [
          [i + 1, 'id'],
          [name, 'sign', 3],
          [role(i), 'mid', 2],
          ['', 'sign'],
        ])
      );
    }
    s.band('Перед подписанием сверьте коды, правила, оценки и состав группы с документами своего этапа.', 'hint', 25);
    s.status('G', first, tail);
    s.finish(6);
  }

  // The evaluator can fill the tinted cells in Excel or print a clean form.
  {
    const s = sheet('Аспекты', [6, 8, 10, 33, 27, 6, 8, 5, 5, 5, 8, 9, 18, 15], true);
    s.band('Аспекты оценки    /    ' + identity, 'hero', 32);
    s.band(
      title + '    /    ' + description,
      'bar',
      Math.max(26, 7 + 14 * depth(title + '    /    ' + description, 125))
    );
    s.band(
      'И — измеримый аспект. Введите баллы в столбец «И». С — судейский аспект. Эксперты 1–3 ставят от 0 до 3, четвёртый проверяет. Голубые ячейки предназначены для ввода.',
      'light',
      31
    );
    s.band(
      'С = максимум × сумма оценок / 9 с округлением до сотых. При разбросе больше 1 нужна повторная оценка. Пустая ячейка означает, что оценку ещё не внесли.',
      'caption',
      29
    );
    s.band(notice, 'soft', 21);
    s.head(
      [
        'Код',
        'Субкр.',
        'Аспект',
        'Что проверяем',
        'Правило оценки',
        'Тип',
        'Макс.',
        'Э1',
        'Э2',
        'Э3',
        'И',
        'Баллы',
        'Замечание',
        'Статус',
      ],
      26
    );
    measured.forEach(({ r, marks, measurement, score, state }, i) => {
      const n = first + i;
      const j = r.type === 'J',
        range = `H${n}:J${n}`;
      const validJ = `AND(COUNT(${range})=COUNTA(${range}),MIN(${range})>=0,MAX(${range})<=3,H${n}=INT(H${n}),I${n}=INT(I${n}),J${n}=INT(J${n}))`;
      const spread = `MAX(${range})-MIN(${range})>1`;
      const choices = (r.steps || []).filter((v) => isAmount(v) && v >= 0 && v <= r.max);
      const steps = choices.map((v) => String(v).replace('.', ',')).join(' / ');
      const allowed = choices.length ? ',OR(' + choices.map((v) => 'K' + n + '=' + v).join(',') + ')' : '';
      const validM = `AND(ISNUMBER(K${n}),K${n}>=0,K${n}<=G${n},ROUND(K${n},2)=K${n}${allowed})`;
      const result = j
        ? `IFERROR(IF(AND(COUNT(${range})=3,${validJ},NOT(${spread})),ROUND(G${n}*SUM(${range})/9,2),""),"")`
        : `IFERROR(IF(${validM},K${n},""),"")`;
      const pending = j
        ? `IFERROR(IF(${validJ},IF(${spread},"Переоценка","Ожидает"),"Проверьте"),"Проверьте")`
        : `IF(ISBLANK(K${n}),"Ожидает","Проверьте")`;
      const flag = `IF(ISNUMBER(L${n}),"${r.warning ? 'Сверить' : 'Готово'}",${pending})`;
      const note = data.blank ? '' : r.note || '';
      const guide = j ? 'Шкала 0–3 · см. лист «Методика»' : steps || r.requirement || r.rule;
      const rule = (r.warning ? 'Сверить · ' : '') + (String(guide).length > 90 ? 'См. лист «Методика»' : guide);
      const h = 10 + 13 * Math.max(2, depth(r.name, 27), depth(rule, 21), depth(note, 13));
      s.row(h, [
        [r.criterion, 'id'],
        [r.sub, 'mid'],
        [r.id, 'mid'],
        [r.name, 'small'],
        [rule, r.warning ? 'alert' : 'small'],
        [j ? 'С' : 'И', 'id'],
        [r.max, 'num'],
        ...marks.map((m) => (j ? [m, 'edit'] : [null, 'off'])),
        j ? [null, 'off'] : [measurement, 'points'],
        [score, 'output', 1, result],
        [note, 'note'],
        [state, r.warning ? 'warn' : 'state', 1, flag],
      ]);
      if (j) s.validate(range, 'whole', '3', 'Допустимы целые числа от 0 до 3.');
      else
        s.validate(
          'K' + n,
          'custom',
          validM,
          steps
            ? 'Допустимые баллы — ' + steps
            : 'Балл должен быть в пределах максимума аспекта, до двух знаков после запятой.'
        );
    });
    if (!rows.length) s.band('Добавьте аспекты в схему оценки.', 'hint', 28);
    s.band(
      data.groups && !scope
        ? 'Подписи экспертов по каждому субкритерию см. на листе «Группы».'
        : 'Руководитель   __________________        Эксперт 1   __________________        Эксперт 2   __________________        Эксперт 3   __________________',
      'light',
      32
    );
    if (rows.length) s.status('N', first, end);
    s.finish(6, 3, rows.length ? `A6:N${end}` : '');
  }

  // The regional criteria form uses columns A through I. Keep source row
  // references separate from the aspect code so discrepancies can be traced.
  {
    const s = sheet('Методика', [9, 12, 10, 35, 12, 36, 35, 10, 9], true);
    s.band('Методика проверки    /    ' + identity, 'hero', 31);
    s.row(Math.max(28, 8 + 14 * depth(title, 104)), [
      ['', 'light'],
      ['Мероприятие', 'light', 2],
      [title, 'light', 6],
    ]);
    s.row(Math.max(30, 8 + 14 * depth(description, 104)), [
      ['', 'light'],
      ['Наименование компетенции', 'light', 2],
      [description, 'light', 6],
    ]);
    s.band(notice + '   ·   № указывает на строку исходной схемы.', 'caption', 24);
    s.head(
      [
        'Код',
        'Субкритерий',
        'Тип аспекта',
        'Аспект',
        'Судейский балл',
        'Методика проверки аспекта',
        'Требование или номинальный размер',
        'Проф. задача',
        'Макс. балл',
      ],
      35
    );
    for (const c of criteria) {
      const source = data.criteria.find((x) => x.code === c.code);
      s.row(Math.max(26, 9 + 14 * depth(source.name, 103)), [
        [c.code, 'sum'],
        [source.name, 'bar', 7],
        [c.max, 'total'],
      ]);
      let prev = null;
      for (const r of rows.filter((x) => x.criterion === c.code)) {
        if (r.sub !== prev) {
          const subName = r.subName || r.sub;
          s.row(Math.max(23, 9 + 14 * depth(subName, 110)), [
            [r.sub, 'state'],
            [subName, 'group', 8],
          ]);
          prev = r.sub;
        }
        const method = r.method || (!r.requirement ? r.rule : '');
        const more = r.warning ? 'Сверить. ' + r.warning : '';
        const req = [r.requirement, more].filter(Boolean).join('\n');
        const h = 10 + 13 * Math.max(2, depth(r.name, 28), depth(method, 29), depth(req, 27), depth(r.task, 7));
        s.row(h, [
          [r.src ? '№ ' + r.src : '', 'off'],
          [r.id, 'id'],
          [r.type === 'J' ? 'С' : 'И', 'mid'],
          [r.name, 'small'],
          ['', 'off'],
          [method, 'small'],
          [req, more ? 'alert' : 'small'],
          [r.task, 'mid'],
          [r.max, 'num'],
        ]);
        if (r.type === 'J')
          for (let k = 0; k < 4; k++) {
            const detail = r.levels?.[k] || 'См. утверждённую шкалу.';
            s.row(Math.max(21, 8 + 13 * depth(detail, 73)), [
              [r.id, 'off', 4],
              [k, 'id'],
              [detail, 'small', 4],
            ]);
          }
      }
    }
    s.finish(5, 2);
  }

  {
    const s = sheet('Измерения', [7, 31, 34, 10, 18]);
    s.band('Измерения    /    ' + identity, 'hero', 34);
    s.band(title, 'bar', Math.max(27, 8 + 14 * depth(title, 77)));
    s.band(description, 'light', Math.max(25, 8 + 14 * depth(description, 77)));
    s.band(
      'Данные проверки служат для сверки. Решение по каждому аспекту эксперт вносит отдельно на листе «Аспекты».',
      'caption',
      33
    );
    s.head(['№', 'Показатель', 'Значение', 'Ед. изм.', 'Примечание']);
    const labels = [
      'Средство измерений и номер',
      'Сведения о калибровке',
      'Базы и метод совмещения',
      'Неопределённость U и k',
      'Работа и эталон',
      'Порог, мм',
      'Результат сверки',
      'Замечания',
    ];
    const count = evidence.length || labels.length;
    for (let i = 0; i < count; i++) {
      const item = evidence[i];
      const h = item ? Math.max(29, 8 + 14 * Math.max(depth(item.name, 23), depth(item.value, 25))) : 42;
      s.row(h, [
        [i + 1, 'id'],
        [item?.name || labels[i], 'body'],
        [item?.value, item ? 'mid' : 'edit'],
        [item?.unit, item ? 'mid' : 'edit'],
        ['', 'note'],
      ]);
    }
    s.band('Проверил   ____________________________________       Подпись   ________________________', 'light', 33);
    s.band(notice, 'caption', 25);
    s.finish(5);
  }

  if (data.groups && !scope) {
    const s = sheet('Группы', [10, 18, 50, 22]);
    s.band('Экспертные группы    /    ' + identity, 'hero', 34);
    s.band(title, 'bar', Math.max(27, 8 + 14 * depth(title, 77)));
    s.band(notice, 'caption', 24);
    s.head(['Код', 'Роль', 'Фамилия, имя, отчество', 'Подпись']);
    const subs = new Map(rows.map((r) => [r.sub, r.subName]));
    for (const [sub, name] of subs) {
      s.band([sub, name].filter(Boolean).join('     /     '), 'group', Math.max(24, 7 + 14 * depth(name, 70)));
      for (let i = 0; i < 4; i++) {
        const person = data.groups[sub]?.[i] || '';
        s.row(Math.max(26, 8 + 14 * depth(person, 41)), [
          [sub, 'id'],
          [role(i), 'mid'],
          [person, 'sign'],
          ['', 'sign'],
        ]);
      }
    }
    s.finish(4);
  }

  const rels = (links) =>
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    links
      .map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`)
      .join('') +
    '</Relationships>';
  part('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']]));
  part(
    'xl/_rels/workbook.xml.rels',
    rels([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']])
  );
  part(
    'xl/workbook.xml',
    `<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView/></bookViews>
    <sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
    <definedNames>${sheets
      .map(
        (s, i) =>
          `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${s.name}'!$1:$${s.repeat}</definedName>` +
          `<definedName name="_xlnm.Print_Area" localSheetId="${i}">'${s.name}'!$A$1:$${s.last}$${s.lines.length}</definedName>`
      )
      .join('')}</definedNames>
    <calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1"/></workbook>`
  );
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  part(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>
    ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${mime}worksheet+xml"/>`).join('')}</Types>`
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
