// Display diagnostic measurements. Filters never alter exports; tolerance edits
// are recorded in the individual JSON and have no effect on a frozen rubric.
export function renderMeasurements(data) {
  const panel = document.getElementById('measurementsPanel');
  if (!panel) return;
  panel.replaceChildren();
  panel.hidden = !data?.rows?.length;
  if (panel.hidden) return;
  const compare = data.mode === 'comparison',
    cloud = data.mode === 'cloud',
    rows = data.rows;
  const statusText = { within: 'В допуске', outside: 'Вне допуска', review: 'Проверить', info: 'Справочно' };
  const nfmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 5 });
  const fmt = (x) =>
    x == null
      ? '—'
      : Math.abs(x) < 1e-10
        ? '0'
        : Math.abs(x) < 0.00001
          ? x.toExponential(2).replace('.', ',')
          : nfmt.format(x);
  const xyz = (p) => p.map(fmt).join(' / ');
  const ce = (tag, cls = '', text = null) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (label, fn, cls = '') => {
    const b = ce('button', cls, label);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
  const section = ce('div', 'me-head'),
    title = ce('h3', '', 'Размеры и элементы');
  title.id = 'meTitle';
  panel.setAttribute('aria-labelledby', title.id);
  const exportBtn = button('CSV ↓', exportCsv, 'me-export');
  exportBtn.id = 'meCSV';
  exportBtn.title = 'Скачать все измерения, включая скрытые фильтром';
  section.append(title, ce('span', 'me-unit', 'мм'), exportBtn);
  const sub = ce(
    'p',
    'me-sub',
    compare
      ? 'По вершинам сеток. Выберите строку, чтобы проверить расчёт и задать допуск.'
      : cloud
        ? 'Размах точек зависит от полноты скана. Для проверки отверстий, радиусов и плоскостей загрузите две поверхности.'
        : 'Измерения по одной сетке. Добавьте эталон, чтобы сравнить размеры и положение элементов.'
  );
  const controls = ce('div', 'me-controls');
  const filters = ce('div', 'me-filters'),
    types = ce('select');
  types.id = 'meKind';
  types.setAttribute('aria-label', 'Тип измерения');
  const groups = [
    ['Все элементы', null],
    ['Габариты', ['dimension']],
    ['Отверстия', ['hole', 'length', 'position']],
    ['Радиусы', ['radius']],
    ['Межосевые', ['spacing']],
    ['Плоскости', ['plane']],
  ];
  for (const [title, ids] of groups) {
    if (ids && !rows.some((r) => ids.includes(r.kind))) continue;
    const o = ce('option', '', title);
    o.value = ids?.join(',') ?? '';
    types.append(o);
  }
  let filter = 'all',
    page = 0,
    expanded = null;
  const size = 8;
  const bar = ce('div', 'me-settings');
  const summary = ce('p', 'me-summary');
  const list = ce('div', 'me-list');
  const pager = ce('div', 'me-pager'),
    count = ce('span');
  count.setAttribute('aria-live', 'polite');
  const prev = button('← Назад', () => {
    page--;
    expanded = null;
    show();
  });
  const next = button('Далее →', () => {
    page++;
    expanded = null;
    show();
  });
  pager.append(count, prev, next);
  const foot = ce(
    'p',
    'me-foot',
    compare
      ? 'Диагностика не меняет баллы. Ø и R рассчитаны по контурам, сквозной проход не подтверждён. Плоскость показывает наибольшее расстояние от вершин участка до плоскости эталона.'
      : 'Результаты приведены для справки и не влияют на баллы.'
  );
  if (data.truncated)
    foot.textContent += ' Показана часть элементов. Предел на модель составляет 80 контуров и 24 плоскости.';
  const print = ce('div', 'me-print');
  controls.append(filters, types);
  panel.append(section, sub, controls, bar, summary, list, pager, foot, print);
  function restart() {
    page = 0;
    expanded = null;
    show();
  }
  types.onchange = restart;
  const choices = new Map();
  if (compare) {
    for (const id of ['all', 'outside', 'review', 'within']) {
      const b = button('', () => {
        filter = id;
        restart();
      });
      b.dataset.meFilter = id;
      choices.set(id, b);
      filters.append(b);
    }
    const settings = button('Допуски', () => {
      bar.hidden = !bar.hidden;
      settings.setAttribute('aria-expanded', String(!bar.hidden));
      if (!bar.hidden) {
        editGlobal.value = String(data.default_tolerance ?? data.tolerance).replace('.', ',');
        editGlobal.focus();
      }
    });
    settings.id = 'meSettings';
    settings.setAttribute('aria-expanded', 'false');
    bar.id = 'meApply';
    bar.hidden = true;
    settings.setAttribute('aria-controls', bar.id);
    controls.append(settings);
    const editGlobal = editor(bar, 'Общий допуск ±', null);
    const reset = button('Сбросить все', () => {
      change(data.tolerance, null, true);
      editGlobal.value = String(data.tolerance).replace('.', ',');
    });
    bar.append(
      reset,
      ce(
        'p',
        '',
        'Общий допуск заменяет все индивидуальные значения. Изменения сохраняются в отчёте этой работы.'
      )
    );
  } else {
    controls.hidden = cloud;
    bar.hidden = true;
  }
  function editor(box, label, row) {
    const form = ce('form'),
      wrap = ce('label', '', label),
      input = ce('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.required = true;
    input.autocomplete = 'off';
    input.value = String(row?.tolerance ?? data.default_tolerance ?? data.tolerance).replace('.', ',');
    input.oninput = () => input.setCustomValidity('');
    wrap.append(input, document.createTextNode('мм'));
    const ok = ce('button', '', 'Применить');
    ok.type = 'submit';
    form.append(wrap, ok);
    form.onsubmit = (e) => {
      e.preventDefault();
      const raw = input.value.trim(),
        v = Number(raw.replace(',', '.'));
      if (!/^([0-9]+([.,][0-9]*)?|[.,][0-9]+)(e[+-]?[0-9]+)?$/i.test(raw) || !(v >= 1e-9 && v <= 1e9)) {
        input.setCustomValidity('Введите положительное число от 0,000000001 до 1 000 000 000 мм.');
        input.reportValidity();
        return;
      }
      change(v, row);
    };
    box.append(form);
    return input;
  }
  function change(v, row, reset = false) {
    data.default_tolerance = row ? (data.default_tolerance ?? data.tolerance) : v;
    for (const r of row ? [row] : rows) {
      if (r.initial_status === undefined) r.initial_status = r.status;
      data.counts[r.status]--;
      r.tolerance = v;
      const d = Math.abs(r.delta);
      r.status =
        r.delta == null || r.reason
          ? 'review'
          : d + r.uncertainty <= v
            ? 'within'
            : d - r.uncertainty > v
              ? 'outside'
              : 'review';
      if (r.status === 'within' && r.chord_guard_mm > v) r.status = 'review';
      data.counts[r.status]++;
      if (reset) delete r.initial_status;
    }
    data.modified_after_analysis = rows.some((r) => r.tolerance !== data.tolerance);
    if (!row) {
      page = 0;
      expanded = null;
    }
    if (row && filter !== 'all' && filter !== row.status) filter = 'all';
    if (row) page = Math.floor(visible().indexOf(row) / size);
    show();
    panel.dispatchEvent(new CustomEvent('reverse-lab-tolerance'));
    if (row) panel.querySelector('[data-me-id="' + row.id + '"]')?.focus({ preventScroll: true });
  }
  function visible() {
    const allowed = types.value.split(',');
    const priority = { outside: 0, review: 1, within: 2, info: 3 };
    return rows
      .filter((r) => (filter === 'all' || r.status === filter) && (!types.value || allowed.includes(r.kind)))
      .sort((a, b) => priority[a.status] - priority[b.status] || a.id - b.id);
  }
  function show() {
    for (const [id, b] of choices) {
      const qty = id === 'all' ? rows.length : data.counts[id];
      b.textContent = (id === 'all' ? 'Все' : statusText[id]) + ' ' + qty;
      b.setAttribute('aria-pressed', String(filter === id));
      b.disabled = !qty && filter !== id;
    }
    summary.hidden = !compare;
    if (compare) {
      const t = data.default_tolerance ?? data.tolerance,
        n = rows.filter((r) => r.tolerance !== t).length;
      summary.textContent =
        'Допуск ±' +
        fmt(t) +
        ' мм' +
        (n ? ' · Индивидуальных значений ' + n : '') +
        (data.modified_after_analysis
          ? ' · Изменено после расчёта. Исходный допуск ±' + fmt(data.tolerance) + ' мм'
          : '');
    }
    const result = visible();
    const first = size * page,
      last = Math.min(first + size, result.length);
    pager.hidden = result.length <= size;
    prev.disabled = !page;
    next.disabled = last >= result.length;
    count.textContent = first + 1 + '–' + last + ' из ' + result.length;
    list.replaceChildren();
    if (!result.length) {
      list.append(
        ce('p', 'me-empty', 'Нет измерений с выбранными условиями.'),
        button('Все элементы', () => {
          types.value = '';
          filter = 'all';
          restart();
        })
      );
    } else {
      const head = ce('div', 'me-line me-columns');
      for (const name of ['Элемент', 'Эталон', 'Работа', 'Разница', 'Допуск ±', 'Результат'])
        head.append(ce('span', '', name));
      list.append(head);
      for (const row of result.slice(first, last)) {
        const active = expanded === row.id;
        const b = button(
          '',
          () => {
            expanded = active ? null : row.id;
            show();
            panel.querySelector('[data-me-id="' + row.id + '"]')?.focus({ preventScroll: true });
          },
          'me-line'
        );
        b.dataset.meId = row.id;
        b.setAttribute('aria-expanded', String(active));
        b.dataset.status = row.status;
        b.append(ce('span', 'me-name', row.label));
        for (const [value, label] of [
          [row.nominal, 'Эталон'],
          [row.actual, 'Работа'],
          [row.delta, 'Разница'],
          [row.tolerance, 'Допуск ±'],
        ]) {
          const cell = ce('span', 'me-value');
          const val = (label === 'Разница' && value > 1e-10 ? '+' : '') + fmt(value);
          cell.append(ce('span', 'me-cap', label), document.createTextNode(val));
          if (value != null) cell.title = String(value) + ' мм';
          b.append(cell);
        }
        b.append(ce('span', 'me-status', statusText[row.status]));
        list.append(b);
        if (active) list.append(detail(row));
      }
    }
    print.replaceChildren(
      ce(
        'p',
        '',
        Object.keys(data.counts)
          .filter((k) => data.counts[k])
          .map((k) => statusText[k] + ' ' + data.counts[k])
          .join(' · ')
      )
    );
    const featured = compare
      ? rows.filter(
          (r) =>
            r.status === 'outside' || r.kind === 'dimension' || (r.status === 'review' && r.kind === 'hole')
        )
      : rows.slice(0, 3);
    for (const r of featured.slice(0, 12)) {
      print.append(
        ce(
          'p',
          '',
          r.label +
            ' · ' +
            fmt(r.nominal) +
            ' → ' +
            fmt(r.actual) +
            (compare ? ' мм (±' + fmt(r.tolerance) + ')' : ' мм') +
            ' · ' +
            statusText[r.status]
        )
      );
    }
    if (featured.length < rows.length || featured.length > 12)
      print.append(ce('p', '', 'Полный список измерений доступен в CSV и JSON.'));
  }
  function detail(row) {
    const box = ce('div', 'me-proof'),
      content = ce('div', 'me-numbers'),
      e = row.evidence;
    const why =
      row.reason ||
      (row.status === 'review' && row.chord_guard_mm > row.tolerance
        ? 'Для этого допуска контур слишком грубый. Уточните разбиение дуги.'
        : null) ||
      (row.status === 'review'
        ? 'Отклонение близко к допуску с учётом остатка подгонки. Проверьте элемент вручную.'
        : '');
    if (why) content.append(ce('strong', '', why));
    const descriptions = {
      dimension: 'Крайние координаты по оси ' + e.axis + ' в общей системе координат.',
      plane: compare
        ? 'Наибольшее абсолютное отклонение вершин от плоскости эталона.'
        : 'Наибольшее отклонение вершин от плоскости участка.',
      hole: 'Диаметр по вершинам внутреннего круглого контура. Форма стенки по глубине требует отдельной проверки.',
      position: e.end_offsets_mm
        ? 'Наибольшее расстояние от центров двух кромок до оси эталона. Смещения ' +
          e.end_offsets_mm.map(fmt).join(' и ') +
          ' мм.'
        : 'Смещение центра в плоскости эталонного контура.',
      radius: 'Радиус по вершинам круглого контура или его дуги.',
      spacing: 'Расстояние между центрами в плоскости эталонных отверстий.',
      length: 'Расстояние между центрами двух ободков, соединённых стенкой.',
    };
    content.append(ce('p', '', descriptions[row.kind]));
    for (const [side, v] of [
      ['Эталон', e.reference],
      ['Работа', e.source],
    ]) {
      if (!v) continue;
      let text = '';
      if (row.kind === 'dimension') text = fmt(v[0]) + ' … ' + fmt(v[1]) + ' мм';
      else if (row.kind === 'spacing') text = 'XYZ (' + xyz(v[0]) + ') и (' + xyz(v[1]) + ') мм';
      else {
        text = 'XYZ (' + xyz(v.center) + ') мм · нормаль (' + xyz(v.normal) + ')';
        if (v.support)
          text +=
            ' · ' +
            v.support +
            ' вершин · дуга ' +
            fmt(v.sweep) +
            '° · стрела хорды до ' +
            fmt(v.sagitta) +
            ' мм';
        if (v.faces) text += ' · ' + v.faces + ' граней · ' + fmt(v.area) + ' мм²';
        text += ' · остаток до ' + fmt(v.residual) + ' мм';
      }
      const line = ce('p');
      line.append(ce('b', '', side + '  '), document.createTextNode(text));
      content.append(line);
    }
    if (e.angle_deg != null)
      content.append(
        ce(
          'p',
          '',
          'Угол нормалей ' +
            fmt(e.angle_deg) +
            '°' +
            (e.vertices ? ' · ' + e.vertices + ' вершин · от ' + fmt(e.min) + ' до ' + fmt(e.max) + ' мм' : '')
        )
      );
    if (compare && row.delta != null) {
      const input = editor(content, 'Допуск строки ±', row);
      input.setAttribute('aria-label', 'Допуск для «' + row.label + '», мм');
      if (row.tolerance !== (data.default_tolerance ?? data.tolerance)) {
        content.append(button('Общий допуск', () => change(data.default_tolerance ?? data.tolerance, row)));
      }
    }
    const loc = locator(row);
    if (loc) {
      box.append(loc);
      const feature = e.reference ?? e.source;
      if (compare && feature?.center?.every(Number.isFinite) && feature.normal?.every(Number.isFinite)) {
        const focus = button('Показать на карте', () => {
          const detail = {
            center: [...feature.center],
            normal: [...feature.normal],
            radius: feature.radius ?? Math.sqrt(feature.area / Math.PI),
            label: row.label,
          };
          window.dispatchEvent(new CustomEvent('reverse-lab-focus', { detail }));
        });
        focus.id = 'meFocus';
        focus.setAttribute('aria-controls', 'inspection');
        loc.append(focus);
      }
    }
    box.append(content);
    return box;
  }
  // Schematic projected positions, not a reconstruction of the part.
  function locator(row) {
    const g = row.evidence.reference ?? row.evidence.source;
    if (!g || row.kind === 'dimension') return;
    const box = data.bounds.reference ?? data.bounds.source;
    const n = g.normal ?? [0, 0, 1],
      drop = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
    const [i, j] = [0, 1, 2].filter((k) => k !== drop);
    const scale = 146 / Math.max(box.span[i], box.span[j], 1e-9);
    const x = (p) => 88 + (p[i] - (box.min[i] + box.max[i]) / 2) * scale,
      y = (p) => 86 - (p[j] - (box.min[j] + box.max[j]) / 2) * scale;
    const element = (tag, props = {}) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(props)) e.setAttribute(k, String(v));
      return e;
    };
    const figure = ce('div', 'me-loc'),
      svg = element('svg', { viewBox: '0 0 176 172', 'aria-hidden': 'true' });
    svg.append(
      element('rect', {
        x: x(box.min),
        y: y(box.max),
        width: box.span[i] * scale,
        height: box.span[j] * scale,
        rx: 1,
        fill: '#fff',
        stroke: '#9cafbc',
      })
    );
    for (const r of rows.filter((r) => r.kind === 'hole')) {
      const f = r.evidence.reference ?? r.evidence.source;
      if (f && Math.abs(f.normal[drop]) > 0.999)
        svg.append(
          element('circle', {
            cx: x(f.center),
            cy: y(f.center),
            r: f.radius * scale,
            fill: 'none',
            stroke: '#98b2c2',
          })
        );
    }
    const tone = row.status === 'outside' ? '#ad351e' : row.status === 'review' ? '#9b5800' : '#087565';
    if (row.kind === 'spacing')
      svg.append(
        element('line', { x1: x(g[0]), y1: y(g[0]), x2: x(g[1]), y2: y(g[1]), stroke: tone, 'stroke-width': 2 })
      );
    for (const p of row.kind === 'spacing' ? g : [g.center]) {
      svg.append(
        element('circle', { cx: x(p), cy: y(p), r: 7, stroke: tone, fill: 'none', 'stroke-width': 1.5 }),
        element('circle', { cx: x(p), cy: y(p), r: 3, fill: tone })
      );
    }
    figure.append(
      svg,
      ce('span', '', 'Центр · ' + 'XYZ'[i] + 'XYZ'[j] + ' · ' + (row.evidence.reference ? 'эталон' : 'работа'))
    );
    return figure;
  }
  function exportCsv() {
    const line = (values) =>
      values
        .map((v) =>
          v == null
            ? ''
            : typeof v === 'number'
              ? String(v).replace('.', ',')
              : '"' + String(v).replaceAll('"', '""') + '"'
        )
        .join(';');
    const lines = [
      line([
        '№',
        'Элемент',
        'Эталон, мм',
        'Работа, мм',
        'Разница, мм',
        'Допуск, мм',
        'Результат',
        'Примечание',
        'Исходный допуск, мм',
        'Изменён после расчёта',
        'Данные измерения, JSON',
      ]),
    ];
    for (const r of rows)
      lines.push(
        line([
          r.id,
          r.label,
          r.nominal,
          r.actual,
          r.delta,
          r.tolerance,
          statusText[r.status],
          r.reason,
          data.tolerance,
          r.tolerance !== data.tolerance ? 'Да' : 'Нет',
          JSON.stringify(r.evidence),
        ])
      );
    const a = ce('a');
    a.download = 'Reverse-Lab-measurements.csv';
    a.href = URL.createObjectURL(
      new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  show();
}
