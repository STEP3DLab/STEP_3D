// Display diagnostic measurements. Filters never alter exports; tolerance edits
// are recorded in the individual JSON and have no effect on a frozen rubric.
export function renderMeasurements(data) {
  const panel = document.getElementById('measurementsPanel');
  if (!panel) return;
  const back = document.getElementById('backToDimension');
  function clearBack() {
    if (!back) return;
    back.hidden = true;
    back.onclick = null;
  }
  clearBack();
  delete panel.dataset.mappable;
  const strip = document.getElementById('issueSteps');
  if (strip) {
    strip.replaceChildren();
    strip.hidden = true;
    strip.parentElement.classList.remove('dimension-mode');
  }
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
  const tools = ce('div', 'me-tools');
  const search = ce('input');
  search.id = 'meFind';
  search.type = 'search';
  search.autocomplete = 'off';
  search.placeholder = 'Элемент, № или Ø';
  search.setAttribute('aria-label', 'Найти по названию, номеру строки или размеру');
  search.title = 'Например, ось 3, №10, Ø24 или R5. Поиск по значениям эталона и работы.';
  const sort = ce('select');
  sort.id = 'meSort';
  sort.setAttribute('aria-label', 'Порядок измерений');
  for (const [key, caption] of [
    ...(compare
      ? [
          ['priority', 'По результату'],
          ['delta', 'По |Δ| ↓'],
          ['nominal', 'По эталону ↑'],
        ]
      : []),
    ['id', 'По номеру ↑'],
    ['actual', 'По работе ↑'],
    ['label', 'По названию'],
  ]) {
    const option = ce('option', '', caption);
    option.value = key;
    sort.append(option);
  }
  const clear = button('Сбросить фильтры', clearFilters, 'me-clear');
  clear.id = 'meClear';
  const review = ce('div', 'me-queue');
  review.setAttribute('role', 'group');
  review.setAttribute('aria-label', 'Замечания в текущем списке');
  review.title = 'Размеры вне допуска и элементы, требующие проверки';
  const position = ce('span');
  const previousIssue = button('←', () => stepIssue(-1)),
    nextIssue = button('→', () => stepIssue(1));
  previousIssue.id = 'meIssuePrev';
  nextIssue.id = 'meIssueNext';
  for (const [b, label, key] of [
    [previousIssue, 'Предыдущее замечание', '↑'],
    [nextIssue, 'Следующее замечание', '↓'],
  ]) {
    b.setAttribute('aria-label', label);
    b.title = label + ' (Alt + ' + key + ')';
  }
  review.append(previousIssue, position, nextIssue);
  const scope = ce('span', 'me-found');
  scope.id = 'meFound';
  scope.setAttribute('role', 'status');
  const toolbar = ce('div', 'me-toolbar');
  toolbar.append(scope, clear);

  const undoTol = button('Отменить правку', restoreTolerance, 'me-undo');
  undoTol.id = 'meUndoTolerance';
  undoTol.hidden = true;
  let undo = null;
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
  const prev = button('← Назад', () => goTo(visible()[(page - 1) * size], false));
  const next = button('Далее →', () => goTo(visible()[(page + 1) * size], false));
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
  const instruction = ce('span', 'me-keys', '↑ ↓ Строки · Enter Подробности · Alt + ↑ ↓ Замечания');
  if (!compare) instruction.textContent = '↑ ↓ Строки · Enter Подробности';
  instruction.setAttribute('aria-hidden', 'true');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Результат измерения');
  controls.append(filters);
  tools.append(search, types, sort);
  toolbar.append(summary, undoTol);
  section.append(review);
  toolbar.append(instruction);
  panel.append(section, sub, controls, tools, toolbar, bar, list, pager, foot, print);
  if (cloud) {
    toolbar.hidden = tools.hidden = true;
  }
  function restart() {
    page = 0;
    expanded = null;
    show();
  }
  function clearFilters() {
    filter = 'all';
    types.value = search.value = '';
    sort.selectedIndex = 0;
    restart();
    search.focus({ preventScroll: true });
  }
  types.onchange = sort.onchange = search.oninput = restart;
  search.onkeydown = (event) => {
    if (event.isComposing) return;
    if (['ArrowDown', 'Enter'].includes(event.key)) {
      event.preventDefault();
      goTo(visible()[0], event.key === 'Enter');
    }
  };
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
    toolbar.append(settings);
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
    controls.hidden = true;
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
  // Keep a single reversible snapshot of the tolerance fields, not copies of geometric evidence.
  function restoreTolerance() {
    if (!undo) return;
    for (const [row, saved] of undo.rows) {
      data.counts[row.status]--;
      row.tolerance = saved.tolerance;
      row.status = saved.status;
      if (saved.initial_status == null) delete row.initial_status;
      else row.initial_status = saved.initial_status;
      data.counts[row.status]++;
    }
    const row = undo.target;
    if (undo.default == null) delete data.default_tolerance;
    else data.default_tolerance = undo.default;
    if (undo.modified == null) delete data.modified_after_analysis;
    else data.modified_after_analysis = undo.modified;
    const input = bar.querySelector('input');
    input.value = String(data.default_tolerance ?? data.tolerance).replace('.', ',');
    input.setCustomValidity('');
    undo = null;
    undoTol.hidden = true;
    restart();
    refreshWalk();
    panel.dispatchEvent(new CustomEvent('reverse-lab-tolerance'));
    if (row && visible().includes(row)) goTo(row, true);
    else document.getElementById('meSettings').focus();
  }
  function change(v, row, reset = false) {
    undo = {
      target: row,
      default: data.default_tolerance,
      modified: data.modified_after_analysis,
      rows: (row ? [row] : rows).map((r) => [
        r,
        { tolerance: r.tolerance, status: r.status, initial_status: r.initial_status },
      ]),
    };
    undoTol.hidden = false;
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
    refreshWalk();
    panel.dispatchEvent(new CustomEvent('reverse-lab-tolerance'));
    if (row) focusRow(row, true);
  }
  const priority = { outside: 0, review: 1, within: 2, info: 3 };
  const names = new Intl.Collator('ru', { numeric: true });
  function normalize(text) {
    return text
      .toLowerCase()
      .replaceAll('ё', 'е')
      .replaceAll(',', '.')
      .replace(/[–—]/g, '-')
      .replace(/отверсти[еяй]/g, 'отв')
      .trim();
  }
  function matcher() {
    const term = normalize(search.value);
    const id = term.match(/^(?:№|#)\s*(\d+)$/);
    if (id) return (row) => row.id === Number(id[1]);
    // Match displayed sizes to avoid excluding a nominal Ø8 tessellated as 7.999999999999999.
    const sizeQuery = term.match(/^(ø|⌀|ф|d|диаметр|r|р)\s*(\d*(?:\.\d+)?)\s*(?:мм|mm)?$/i);
    const equalSize = (r, value) =>
      [r.nominal, r.actual].some(
        (v) => v != null && Number(normalize(fmt(v)).replace(/\s/g, '')) === Number(value)
      );
    if (sizeQuery) {
      const kind = ['r', 'р'].includes(sizeQuery[1]) ? 'radius' : 'hole';
      return (row) => row.kind === kind && (!sizeQuery[2] || equalSize(row, sizeQuery[2]));
    }
    const number = term.match(/^(\d+(?:\.\d+)?)\s*(?:мм|mm)$/);
    if (number) return (row) => equalSize(row, number[1]);
    const terms = term.split(/\s+/);
    return (row) => {
      const label = normalize(row.label);
      return terms.every((part) => {
        if (/^\d+(?:\.\d+)?$/.test(part)) {
          return (
            label.split(/[ \-]+/).includes(part) ||
            (terms.length === 1 && (row.id === Number(part) || equalSize(row, part)))
          );
        }
        return label.includes(part);
      });
    };
  }
  function visible() {
    const allowed = types.value.split(',');
    const include = matcher();
    function order(a, b) {
      switch (sort.value) {
        case 'priority':
          return priority[a.status] - priority[b.status];
        case 'label':
          return names.compare(a.label, b.label);
        case 'delta':
          return (b.delta == null ? -1 : Math.abs(b.delta)) - (a.delta == null ? -1 : Math.abs(a.delta));
        case 'actual':
        case 'nominal': {
          const x = a[sort.value],
            y = b[sort.value];
          return x == null || y == null ? Number(x == null) - Number(y == null) : x - y;
        }
        default:
          return a.id - b.id;
      }
    }
    return rows
      .filter(
        (r) =>
          (filter === 'all' || r.status === filter) &&
          (!types.value || allowed.includes(r.kind)) &&
          include(r)
      )
      .sort((a, b) => order(a, b) || a.id - b.id);
  }
  const marked = (r) => r.status === 'outside' || r.status === 'review';
  function focusRow(row, open) {
    const b = list.querySelector('[data-me-id="' + row.id + '"]');
    if (!b) return;
    b.focus({ preventScroll: true });
    const area = b.getBoundingClientRect();
    const proof = open && b.nextElementSibling?.classList.contains('me-proof') ? b.nextElementSibling : null;
    const bottom = proof ? proof.getBoundingClientRect().bottom : area.bottom;
    const style = getComputedStyle(document.documentElement);
    const topLimit = parseFloat(style.scrollPaddingTop) || 115,
      bottomLimit = innerHeight - (parseFloat(style.scrollPaddingBottom) || 20);
    if (area.top < topLimit || bottom > bottomLimit)
      b.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function goTo(row, open) {
    if (!row) return;
    const index = visible().indexOf(row);
    if (index < 0) return;
    page = Math.floor(index / size);
    expanded = open ? row.id : null;
    show();
    focusRow(row, open);
  }
  function stepIssue(step, from = expanded) {
    const items = visible(),
      index = items.findIndex((r) => r.id === from);
    const start = index < 0 ? (step > 0 ? -1 : items.length) : index;
    for (let n = 1; n <= items.length; n++) {
      const row = items[(start + n * step + items.length) % items.length];
      if (marked(row)) return goTo(row, true);
    }
  }
  panel.onkeydown = (event) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.target.closest('input,textarea,select,[contenteditable]')
    )
      return;
    const b = event.target.closest('[data-me-id]');
    const from = b ? Number(b.dataset.meId) : expanded;
    const dir = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (event.altKey && dir && compare) {
      event.preventDefault();
      stepIssue(dir, from);
      return;
    }
    if (event.altKey) return;
    if (!b && !(event.key === 'Escape' && expanded)) return;
    const items = visible(),
      index = items.findIndex((r) => r.id === from);
    if (index < 0) return;
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      goTo(items[index], false);
      return;
    }
    if (!dir && !['Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) return;
    event.preventDefault();
    const to = dir
      ? index + dir
      : event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : index + (event.key === 'PageUp' ? -size : size);
    goTo(items[Math.min(items.length - 1, Math.max(0, to))], expanded != null);
  };
  function show() {
    clearBack();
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
    page = Math.min(page, Math.max(0, Math.ceil(result.length / size) - 1));
    const issues = result.filter(marked);
    const index = issues.findIndex((row) => row.id === expanded);
    review.hidden = !compare || !issues.length;
    previousIssue.disabled = nextIssue.disabled = issues.length === 1 && index === 0;
    position.textContent =
      index < 0 ? 'Замечания · ' + issues.length : 'Замечание ' + (index + 1) + ' из ' + issues.length;
    clear.hidden = !(search.value || types.value || filter !== 'all' || sort.selectedIndex);
    scope.textContent = 'Найдено ' + result.length + ' из ' + rows.length;
    const first = size * page,
      last = Math.min(first + size, result.length);
    pager.hidden = result.length <= size;
    prev.disabled = !page;
    next.disabled = last >= result.length;
    count.textContent = result.length ? first + 1 + '–' + last + ' из ' + result.length : '';
    list.replaceChildren();
    if (!result.length) {
      list.append(
        ce('p', 'me-empty', 'Измерений по этим условиям нет. Попробуйте другой запрос или сбросьте фильтры.')
      );
    } else {
      const head = ce('div', 'me-line me-columns');
      for (const name of ['Элемент', 'Эталон', 'Работа', 'Разница', 'Допуск ±', 'Результат'])
        head.append(ce('span', '', name));
      list.append(head);
      for (const row of result.slice(first, last)) {
        const active = expanded === row.id;
        const b = button('', () => goTo(row, !active), 'me-line');
        b.dataset.meId = row.id;
        b.setAttribute('aria-expanded', String(active));
        b.dataset.status = row.status;
        const rowLabel = ce('span', 'me-name');
        rowLabel.append(ce('small', 'me-id', '№' + row.id), ce('span', '', row.label));
        b.append(rowLabel);
        if (active) b.setAttribute('aria-controls', 'meEvidence');
        if (compare) b.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
        for (const [value, label] of [
          [row.nominal, 'Эталон'],
          [row.actual, 'Работа'],
          [row.delta, 'Разница'],
          [row.tolerance, 'Допуск ±'],
        ]) {
          const cell = ce('span', 'me-value');
          const val = (label === 'Разница' && value > 1e-10 ? '+' : '') + fmt(value);
          cell.append(ce('span', 'me-cap', label), document.createTextNode(val));
          if (value != null) cell.title = String(value).replace('.', ',') + ' мм';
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
  // The walk only includes individual features with a known axis and
  // position. For a missing match we show the location on the reference.
  function featureOf(row) {
    const v = row.evidence.reference ?? row.evidence.source;
    return v?.center?.every(Number.isFinite) &&
      v.normal?.every(Number.isFinite) &&
      Number.isFinite(v.radius ?? v.area)
      ? v
      : null;
  }
  function issues() {
    return rows
      .filter((r) => marked(r) && featureOf(r))
      .sort((a, b) => priority[a.status] - priority[b.status] || a.id - b.id);
  }
  function refreshWalk() {
    delete panel.dataset.mappable;
    if (!strip) return;
    const total = compare ? issues().length : 0;
    if (total) panel.dataset.mappable = String(total);
    if (!strip.hidden) {
      document.getElementById('insClearSite').click();
      strip.hidden = true;
    }
  }
  // The panel is replaced between reports. Its own launch button is rebuilt
  // on each render to avoid retaining listeners from previous calculations.
  const walk = button('Открыть первое замечание на карте', () => inspectRow(issues()[0]));
  walk.id = 'meWalkFirst';
  walk.hidden = true;
  panel.append(walk);
  refreshWalk();
  function inspectRow(row) {
    if (!row) return;
    const feature = featureOf(row);
    if (!feature) return;
    const detail = {
      center: [...feature.center],
      normal: [...feature.normal],
      radius: feature.radius ?? Math.sqrt(feature.area / Math.PI),
      label: row.label,
    };
    function reveal() {
      if (document.getElementById('insViewer')?.open) document.getElementById('insExpand').click();
      clearBack();
      if (!visible().includes(row)) clearFilters();
      goTo(row, true);
    }
    if (back) {
      back.textContent = '← Размер №' + row.id;
      back.title = 'Вернуться к измерению «' + row.label + '»';
      back.setAttribute('aria-controls', 'measurementsPanel');
      back.hidden = false;
      back.onclick = reveal;
      back.parentElement.scrollLeft = 0;
    }
    const items = issues();
    const i = items.indexOf(row);
    if (strip) {
      strip.parentElement.classList.toggle('dimension-mode', i >= 0);
      strip.replaceChildren();
      strip.hidden = i < 0;
      if (i >= 0) {
        const info = ce('div', 'walk-details');
        const status = ce('span', 'walk-status', statusText[row.status]);
        status.dataset.state = row.status;
        const show = button('№' + row.id + ' · ' + row.label, reveal, 'walk-row');
        show.title = 'Перейти к строке и допуску';
        const summary = ce('div', 'walk-values');
        if (row.delta != null) {
          summary.append(
            ce('span', '', 'Эталон ' + fmt(row.nominal)),
            ce('span', '', 'Работа ' + fmt(row.actual)),
            ce('b', '', 'Δ ' + (row.delta > 1e-10 ? '+' : '') + fmt(row.delta)),
            ce('span', '', 'Допуск ±' + fmt(row.tolerance) + ' мм')
          );
        } else summary.append(ce('span', '', row.reason || 'Необходимо проверить элемент вручную.'));
        info.append(status, show, summary);
        const buttons = ce('div', 'walk-buttons');
        const step = (direction) => inspectRow(items[(i + direction + items.length) % items.length]);
        for (const [delta, text, hint] of [
          [-1, '‹', 'Предыдущее замечание на карте'],
          [1, '›', 'Следующее замечание на карте'],
        ]) {
          const arrow = button(text, () => step(delta));
          arrow.disabled = items.length < 2;
          arrow.setAttribute('aria-label', hint);
          arrow.title = hint;
          arrow.id = delta < 0 ? 'issuePrev' : 'issueNext';
          buttons.append(arrow);
          if (delta < 0) {
            const pos = ce('span', '', i + 1 + ' / ' + items.length);
            pos.title = 'Замечания с известным положением на карте';
            buttons.append(pos);
          }
        }
        strip.append(info, buttons);
      }
    }
    window.dispatchEvent(new CustomEvent('reverse-lab-focus', { detail }));
  }
  function detail(row) {
    const box = ce('div', 'me-proof'),
      content = ce('div', 'me-numbers'),
      e = row.evidence;
    box.id = 'meEvidence';
    if (compare && row.delta != null && row.tolerance > 0) {
      const gauge = ce('div', 'me-gauge');
      const d = Math.abs(row.delta),
        t = row.tolerance,
        u = row.uncertainty;
      const number = (x) =>
        x !== 0 && Math.abs(x) < 0.00001 ? x.toExponential(3).replace('.', ',') : fmt(x);
      const summary = ce('div', 'me-gap');
      summary.append(ce('b', '', '|Δ| ' + number(d) + ' мм'), ce('span', '', 'Допуск ±' + number(t) + ' мм'));
      if (row.status === 'outside') summary.append(ce('strong', '', 'Превышение ' + number(d - t) + ' мм'));
      if (row.status === 'within') summary.append(ce('b', '', 'Запас ' + number(t - d) + ' мм'));
      gauge.dataset.status = row.status;
      const track = ce('div', 'me-track');
      track.setAttribute('aria-hidden', 'true');
      track.title = 'Цветная полоса показывает модуль отклонения, чёрная метка отмечает предел допуска.';
      const fraction = 100 / Math.max(t * 1.35, d + u, t);
      track.style.setProperty('--me-limit', t * fraction + '%');
      track.style.setProperty('--me-value', d * fraction + '%');
      gauge.append(summary, track);
      if (u > 1e-10) gauge.append(ce('span', '', 'Остаток подгонки в расчёте · ±' + number(u) + ' мм'));
      content.append(gauge);
    }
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
            (e.vertices
              ? ' · ' + e.vertices + ' вершин · от ' + fmt(e.min) + ' до ' + fmt(e.max) + ' мм'
              : '')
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
        const focus = button('Показать на карте', () => inspectRow(row));
        focus.id = 'meFocus';
        focus.setAttribute('aria-controls', 'inspection');
        loc.append(focus);
      }
    }
    box.append(content);
    if (compare && visible().filter(marked).length > (marked(row) ? 1 : 0)) {
      const nearby = ce('div', 'me-nearby');
      nearby.append(
        button('← Предыдущее', () => stepIssue(-1)),
        button('Следующее замечание →', () => stepIssue(1))
      );
      content.append(nearby);
    }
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
        element('line', {
          x1: x(g[0]),
          y1: y(g[0]),
          x2: x(g[1]),
          y2: y(g[1]),
          stroke: tone,
          'stroke-width': 2,
        })
      );
    for (const p of row.kind === 'spacing' ? g : [g.center]) {
      svg.append(
        element('circle', { cx: x(p), cy: y(p), r: 7, stroke: tone, fill: 'none', 'stroke-width': 1.5 }),
        element('circle', { cx: x(p), cy: y(p), r: 3, fill: tone })
      );
    }
    figure.append(
      svg,
      ce(
        'span',
        '',
        'Центр · ' + 'XYZ'[i] + 'XYZ'[j] + ' · ' + (row.evidence.reference ? 'эталон' : 'работа')
      )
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
