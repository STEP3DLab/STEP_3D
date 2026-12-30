import { metrologyEvidence } from './metrology.mjs?v=230';
import { getCriteriaMetrics } from './core.mjs?v=230';
// Build the preview and A4 pages from the same whitelisted fields. Never clone
// application markup into the report: hidden panels can contain personal data.
export function mountPrintUX({ getReport }) {
  const $ = (id) => document.getElementById(id);
  const read = (id) => $(id)?.textContent.trim() || '';
  const shown = (id) => !!$(id) && !$(id).hidden;
  const active = (id) => $(id)?.getAttribute('aria-pressed') === 'true';
  const create = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  if (!$('print') || $('pdfStudio')) return;
  const dlg = create('dialog');
  dlg.id = 'pdfStudio';
  dlg.setAttribute('aria-labelledby', 'pdfTitle');
  dlg.innerHTML =
    '<header><div><h2 id="pdfTitle">Печатный отчёт</h2><p id="pdfSubtitle"></p></div><button type="button" aria-label="Закрыть" id="pdfClose">×</button></header>' +
    '<div class="pdf-layout"><form id="pdfSetup" autocomplete="off">' +
    '<div class="pdf-shield"><label><input id="pdfPrivate" type="checkbox" checked> Без личных данных</label><p>Скрыты имена файлов, введённые вручную коды и тексты. Коды серии и контрольные суммы остаются.</p></div>' +
    '<div id="pdfPersonal" hidden><label>Конкурс и модуль<input id="pdfContest" type="text" maxlength="120" placeholder="Например, модуль Б"></label>' +
    '<label>Эксперт<input id="pdfAuthor" type="text" maxlength="80" placeholder="Фамилия или код"></label>' +
    '<label><input id="pdfNotes" type="checkbox" checked> Код, комментарий и названия</label>' +
    '<label><input id="pdfNames" type="checkbox"> Имена файлов</label></div>' +
    '<fieldset><legend>Разделы</legend>' +
    '<label><input id="pdfChart" type="checkbox" checked> <span id="pdfChartLabel">Карта отклонений</span></label>' +
    '<label><input id="pdfRules" type="checkbox" checked> Таблица критериев</label>' +
    '<label><input id="pdfMesh" type="checkbox" checked> Подробности сетки</label>' +
    '<label><input id="pdfSign" type="checkbox" checked> Строка для подписи</label>' +
    '<label>Размеры, мм<select id="pdfDims"><option value="flag">Вне допуска и спорные</option><option value="all">Все измерения</option><option value="counts">Только сводка</option></select></label>' +
    '</fieldset><p>Настройки действуют для текущего отчёта. Результаты расчёта, баллы и JSON сохраняются без изменений.</p>' +
    '<p>Для PDF выберите «Сохранить как PDF» в окне печати. Отключите колонтитулы браузера, если в них есть путь к файлу.</p></form>' +
    '<section tabindex="0" aria-label="Предпросмотр отчёта" id="pdfPreview"></section></div>' +
    '<footer><button type="button" class="ghost" id="pdfCancel">Назад</button><button type="button" class="ghost" id="pdfSwitch" aria-controls="pdfPreview">Предпросмотр</button><button type="button" class="button" id="pdfRun"><svg class="icon" aria-hidden="true"><use href="#i-print"/></svg> Печатать</button></footer>';
  const sheet = create('div');
  sheet.id = 'pdfPages';
  document.body.append(dlg, sheet);
  const num = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
  const fmt = (n) =>
    !Number.isFinite(n)
      ? '—'
      : n && Math.abs(n) < 1e-6
        ? n.toExponential(3).replace('.', ',')
        : num.format(n);
  const state = { within: 'В допуске', outside: 'Вне допуска', review: 'Проверить', info: 'Справочно' };
  const checked = (id) => $(id).checked;
  const value = (id) => $(id).value.trim();
  const privateMode = () => checked('pdfPrivate');
  const useNotes = () => !privateMode() && checked('pdfNotes');
  const sameReport = new WeakMap();
  function configure(r) {
    // Reset on a new calculation even when two participants have the same code.
    if (!sameReport.has(r)) {
      $('pdfSetup').reset();
      sameReport.set(r, true);
      $('pdfDims').value = r.measurements?.rows.some((x) => x.status === 'outside' || x.status === 'review')
        ? 'flag'
        : 'all';
    }
    $('pdfChartLabel').textContent = shown('inspection')
      ? shown('probePrint')
        ? 'Карта и закладки замеров'
        : 'Карта в текущем ракурсе'
      : r.site_coverage
        ? '3D-вид и покрытие'
        : '3D-вид';
    $('pdfRules').closest('label').hidden = !r.criteria_report;
    $('pdfMesh').closest('label').hidden = !(r.source_topology || r.mesh_topology);
    $('pdfDims').closest('label').hidden = !r.measurements?.rows.length;
    $('pdfDims').options[0].disabled = r.measurements?.mode !== 'comparison';
    $('pdfPersonal').hidden = privateMode();
    $('pdfSubtitle').textContent = read('resultHeading') + ' · A4';
  }
  function section(dest, title, cls = '') {
    const s = create('section', 'paper-section ' + cls);
    s.append(create('h3', null, title));
    dest.append(s);
    return s;
  }
  function table(dest, labels, rows, cls) {
    if (!rows.length) return;
    const t = create('table', cls),
      head = t.createTHead().insertRow(),
      body = t.createTBody();
    for (const l of labels) head.append(create('th', null, l));
    for (const [cells, status] of rows) {
      const tr = body.insertRow();
      tr.dataset.status = status || '';
      for (const field of cells) tr.insertCell().textContent = field;
    }
    dest.append(t);
  }
  function note(dest, text, attention = false) {
    if (text) dest.append(create('p', attention ? 'paper-warn' : '', text));
  }
  function metrics(dest, id) {
    const cards = create('div', 'paper-cards');
    for (const metric of $(id).querySelectorAll('.metric')) {
      const cell = create('div');
      cell.append(
        create('span', '', metric.querySelector('span').textContent),
        create('b', '', metric.querySelector('b').textContent)
      );
      cards.append(cell);
    }
    if (cards.children.length) dest.append(cards);
  }
  function picture(dest, source) {
    const canvas = $(source);
    if (!canvas?.width || !canvas.height) return;
    const image = create('canvas');
    const scale = Math.min(1, 1450 / Math.max(canvas.width, canvas.height));
    image.width = Math.round(canvas.width * scale);
    image.height = Math.round(canvas.height * scale);
    image.getContext('2d').drawImage(canvas, 0, 0, image.width, image.height);
    dest.append(image);
  }
  function plot(dest) {
    if (!checked('pdfChart')) return;
    if (!shown('inspection')) {
      const view = section(dest, read('orbitTitle'), 'paper-card');
      picture(view, 'orbitPlot');
      note(view, read('orbitLegend'));
      return;
    }
    const mode = $('insCanvas').dataset.display;
    const split = active('insCompare') && mode === 'surface';
    const which = active('insReverse') ? 'CAD → работа' : 'Работа → CAD';
    const map = section(
      dest,
      'Карта отклонений · ' + (split ? 'слева работа, справа CAD' : which),
      'paper-card'
    );
    const layout = create('div', 'paper-map'),
      frame = create('div'),
      legend = create('div', 'paper-key');
    map.append(layout);
    layout.append(frame, legend);
    picture(frame, 'insCanvas');
    legend.append(create('b', '', which + ' · мм'));
    for (const band of $('insBands').children) {
      const line = create('div'),
        swatch = create('i');
      swatch.style.backgroundColor = band.style.getPropertyValue('--tone');
      line.append(
        swatch,
        create('span', '', band.childNodes[1].textContent),
        create('b', '', band.querySelector('b').textContent)
      );
      legend.append(line);
    }
    note(legend, 'Вне порога ' + read('insLimit') + ' · ' + read('insCount'));
    if (mode === 'rendering') note(map, 'Поверхность ещё строится. На рисунке показаны точки выборки.', true);
    else if (!split) note(map, read('insModeNote'));
    if (shown('insResolution')) note(map, read('insResolution'), true);
    if (checked('insExcess'))
      note(map, 'Фильтр «Только превышения» включён. Статистика относится ко всей выборке.');
    if (mode === 'points' && read('insVisible')) note(map, read('insVisible'));
    if (split)
      note(
        map,
        'Обе модели показаны в одном масштабе. Количество точек в легенде относится к направлению «' +
          which +
          '».'
      );
    if (shown('probePrint')) {
      const root = $('probePrint');
      const saved = section(
        dest,
        root.querySelector('h3')?.textContent || 'Закладки на карте',
        'paper-probes'
      );
      const cells = (node) => Array.from(node.cells, (cell) => cell.textContent);
      const head = root.querySelector('thead tr');
      if (head)
        table(
          saved,
          cells(head),
          Array.from(root.querySelectorAll('tbody tr'), (tr) => [cells(tr)]),
          'paper-probe-list'
        );
      for (const p of root.querySelectorAll('p')) note(saved, p.textContent);
    }
  }
  function dimensions(dest, data) {
    if (!data?.rows.length) return;
    const compare = data.mode === 'comparison',
      mode = value('pdfDims');
    const rows = data.rows.filter(
      (row) => mode === 'all' || (mode === 'flag' && ['outside', 'review'].includes(row.status))
    );
    const s = section(
      dest,
      'Размеры и элементы · мм' +
        (rows.length !== data.rows.length ? ' · строки ' + rows.length + ' из ' + data.rows.length : '')
    );
    const intro = create('div', 'paper-note');
    s.append(intro);
    note(
      intro,
      Object.entries(data.counts)
        .filter(([, n]) => n)
        .map(([k, n]) => state[k] + ' ' + n)
        .join('  ·  ')
    );
    note(
      intro,
      data.mode === 'cloud'
        ? 'Размах точек зависит от полноты скана.'
        : 'Измерения по сетке. Контур отверстия не подтверждает сквозной проход. Размеры не изменяют баллы.'
    );
    if (data.truncated)
      note(intro, 'Достигнут предел распознавания. Часть элементов не вошла в анализ.', true);
    if (data.modified_after_analysis)
      note(
        intro,
        'Допуски менялись после расчёта. Первоначальный допуск ±' + fmt(data.tolerance) + ' мм.',
        true
      );
    if (rows.length < data.rows.length)
      note(intro, 'Сокращённая таблица. Все полученные измерения доступны в CSV и JSON.');
    table(
      s,
      compare
        ? ['Элемент', 'Эталон', 'Работа', 'Разность', '± допуск', 'Результат']
        : ['Элемент', 'Значение', 'Статус'],
      rows.map((row) => {
        const label = row.label + (row.reason ? ' · ' + row.reason : '');
        return [
          compare
            ? [
                label,
                fmt(row.nominal),
                fmt(row.actual),
                fmt(row.delta),
                fmt(row.tolerance),
                state[row.status],
              ]
            : [label, fmt(row.actual), state[row.status]],
          row.status,
        ];
      }),
      'paper-dims'
    );
  }
  function compose(r) {
    configure(r);
    const page = create('article', 'rl-paper' + (r.site_coverage ? ' paper-coverage' : ''));
    const serial = shown('returnBatch') ? read('returnBatch').match(/\bA\d{3,}\b/)?.[0] : null;
    const src = r.source || {},
      review = r.expert_review,
      grade = r.criteria_report;
    const code = serial || (useNotes() && review?.work_code) || '';
    const time = new Date(r.generated_at).toLocaleString('ru-RU');
    const banner = create('header');
    banner.append(create('b', '', 'Reverse Lab ' + r.software.version), create('span', '', time));
    page.append(banner);
    if (!privateMode() && value('pdfContest')) page.append(create('p', 'paper-event', value('pdfContest')));
    page.append(create('h2', '', read('resultHeading') + (code ? ' · ' + code : '')));
    const omissions = [];
    if (!checked('pdfChart')) omissions.push(shown('probePrint') ? 'карта и замеры на ней' : 'иллюстрации');
    if (grade && !checked('pdfRules')) omissions.push('таблица критериев');
    if ((r.source_topology || r.mesh_topology) && !checked('pdfMesh')) omissions.push('подробности сетки');
    if (r.measurements?.rows.length && value('pdfDims') !== 'all') {
      if (value('pdfDims') === 'counts') omissions.push('таблица размеров');
      else if (r.measurements.rows.some((row) => !['outside', 'review'].includes(row.status)))
        omissions.push('часть размеров');
    }
    const edition = [];
    if (privateMode()) edition.push('Без личных данных');
    if (omissions.length) edition.push('Сокращённая копия. Исключено — ' + omissions.join(', '));
    if (edition.length) note(page, edition.join(' · '));
    const demo =
      shown('exampleBanner') ||
      shown('fixtureInfo') ||
      src.type?.startsWith('synthetic_') ||
      (serial && shown('trainingSeries')) ||
      shown('demoWarning');
    if (demo)
      note(
        page,
        shown('fixtureInfo') ? 'Учебный пример · ' + read('fixtureName') : 'Использованы учебные данные.',
        true
      );
    if (!privateMode() && checked('pdfNames')) note(page, r.input_label);
    if (src.geometry_comparison_blocked)
      note(page, 'Совмещение не подтверждено. Сравнение остановлено.', true);
    if (r.comparison) {
      const per = r.surface_comparison?.sample_count_per_direction;
      note(
        page,
        'Порог ' +
          fmt(r.comparison.threshold_mm) +
          ' мм' +
          (per ? ' · по ' + fmt(per) + ' точек на каждой сетке' : '')
      );
    }
    if (r.surface_comparison?.reference_to_source) {
      const cards = create('div', 'paper-insights');
      for (const [label, m] of [
        ['Работа → CAD', r.comparison],
        ['CAD → работа', r.surface_comparison.reference_to_source],
      ]) {
        const cell = create('div');
        cell.append(
          create('b', '', label),
          create('strong', '', fmt(Math.round(m.within * 10000) / 100) + ' %')
        );
        note(
          cell,
          'В допуске по выборке · RMS ' +
            fmt(m.rms) +
            ' · P95 ' +
            fmt(m.p95) +
            ' · макс. ' +
            fmt(m.max) +
            ' мм'
        );
        cards.append(cell);
      }
      page.append(cards);
    } else metrics(page, 'metrics');
    if (r.registration) {
      const reg = section(page, read('regTitle') + ' · ' + read('regStatus'), 'paper-card');
      metrics(reg, 'regMetrics');
      note(reg, read('regInterpret'), r.registration.status !== 'OK');
    }
    plot(page);
    if (r.feature_inspection) {
      const extra = section(page, 'Мелкие детали · дополнительная проверка', 'paper-card');
      table(
        extra,
        ['Направление', 'Проверок', 'Вне порога', 'Макс., мм', 'X / Y / Z, мм'],
        r.feature_inspection.directions.map((d, i) => [
          [
            i ? 'CAD → работа' : 'Работа → CAD',
            d.count,
            d.outside,
            fmt(d.max_mm),
            d.worst.xyz_mm.map(fmt).join(' / '),
          ],
          d.outside ? 'outside' : 'within',
        ]),
        'paper-feature-table'
      );
      note(
        extra,
        'Порог ' +
          fmt(r.feature_inspection.threshold_mm) +
          ' мм. Вершины, середины рёбер и центры граней. Число проверок вне порога не равно числу дефектов. На баллы не влияет.'
      );
    }
    if (!r.cad_only) {
      const final = section(
        page,
        'Заключение эксперта · ' + $('reviewDecision').selectedOptions[0].textContent,
        'paper-card'
      );
      if (review?.comment) note(final, useNotes() ? review.comment : 'Комментарий скрыт в этой копии.');
      note(final, 'Индивидуальное заключение не изменяет решение в ведомости.');
    }
    if (grade) {
      const rules = section(page, 'Критерии задания · ' + read('criteriaScore'), 'paper-rules');
      if (useNotes()) note(rules, grade.rubric.name);
      note(
        rules,
        read('criteriaDisposition'),
        !grade.fixed_before_analysis || grade.critical_fail || grade.unknown
      );
      if (checked('pdfRules')) {
        table(
          rules,
          ['Критерий', 'Требование', 'Измерение', 'Результат', 'Баллы'],
          grade.rows.map((rule, i) => {
            const cells = Array.from($('criteriaOutcomeRows').rows[i].cells, (cell) => cell.textContent);
            if (!useNotes())
              cells[0] =
                i +
                1 +
                '. ' +
                (getCriteriaMetrics()[rule.metric]?.label || rule.metric) +
                (rule.critical ? ' · критический' : '');
            return [
              cells,
              rule.status === 'FAIL' ? 'outside' : rule.status === 'UNKNOWN' ? 'review' : 'within',
            ];
          }),
          'paper-score'
        );
      } else note(rules, 'Показана только сводка по критериям.');
    }
    if (shown('controlSummary')) {
      const ctrl = section(page, 'Контрольные точки', 'paper-card');
      note(ctrl, read('controlMessage'));
      note(ctrl, read('controlNote'));
    }
    if (r.site_coverage) {
      const cov = section(page, 'Покрытие эталонных точек', 'paper-card');
      metrics(cov, 'coverageMetrics');
      note(cov, read('coverageText'));
      if (checked('pdfChart') && shown('coveragePlot')) {
        picture(cov, 'coveragePlot');
        note(cov, read('coverageLegend'));
      }
      note(
        cov,
        'Доля относится к уникальным точкам. Соседняя точка может находиться на другой стороне тонкой стенки.'
      );
    }
    if (shown('expertResults') && $('expertStats').children.length && !shown('inspection')) {
      const extra = section(page, read('expertResultTitle'), 'paper-card');
      note(extra, Array.from($('expertStats').children, (c) => c.textContent).join(' · '));
      note(extra, read('expertDistanceNote'));
    }
    const additional = metrologyEvidence(r, privateMode());
    if (additional.length) {
      if (checked('pdfChart') && r.sections && $('sectionTools')?.sectionFigures) {
        for (const [i, svg] of $('sectionTools').sectionFigures().entries()) {
          const plane = r.sections.planes[i];
          const chart = section(page, 'Сечение ' + plane.id + ' · ' + plane.plane, 'paper-card paper-sections');
          chart.append(svg);
          note(chart, 'Сплошная линия — работа, пунктир — CAD. Все координаты и размеры в мм.');
        }
      }
      if (checked('pdfChart') && r.signed_deviations?.sample_signs && $('signedMap')) {
        const view = section(page, 'Знаковые отклонения · работа → CAD', 'paper-card');
        picture(view, 'signedMap');
        note(view, 'Снаружи +, внутри −. Порог ±' + fmt(r.signed_deviations.threshold_mm) + ' мм. Показаны точки выборки.');
      }
      const m = section(page, 'Метрология · материалы для эксперта');
      table(m, ['Показатель', 'Значение', 'Ед.'], additional.map(({name, value, unit}) => [[name, value, unit]]), 'paper-metrology-table');
      note(m, 'Эти данные не влияют на баллы автоматически. Проверьте соответствие заданию.');
    }
    dimensions(page, r.measurements);
    const meta = section(page, 'Основания и ограничения');
    note(meta, read('interpret'));
    if (shown('cadInfo')) for (const node of $('cadInfo').children) note(meta, node.textContent);
    if (r.source_topology) {
      if (checked('pdfMesh')) metrics(meta, 'sourceSurfaceMetrics');
      note(meta, read('sourceSurfaceNote'));
    }
    if (r.mesh_topology) {
      if (checked('pdfMesh')) metrics(meta, 'topologyMetrics');
      note(
        meta,
        read('topologyStatus') + ' ' + read('topologyNote'),
        !r.mesh_topology.closed_oriented_edge_and_link_conditions
      );
    }
    note(
      meta,
      'Физическая точность и квалификация участника этим отчётом не подтверждаются. Итог утверждает жюри.'
    );
    const foot = create('footer');
    for (const [name, sha] of [
      ['Работа', src.scan_sha256],
      ['Эталон', src.mesh_sha256],
      ['Точки', src.reference_sha256],
      ['Задание', grade?.rubric_sha256],
    ]) {
      if (sha) foot.append(create('div', '', name + ' · SHA-256  ' + sha));
    }
    if (!privateMode() && value('pdfAuthor')) note(foot, 'Эксперт · ' + value('pdfAuthor'));
    if (checked('pdfSign'))
      foot.append(
        create('div', 'paper-sign', 'Подпись эксперта ________________________     Дата __________________')
      );
    page.append(foot);
    return page;
  }
  function preview() {
    const report = getReport();
    if (report) $('pdfPreview').replaceChildren(compose(report));
  }
  function open() {
    if (!getReport() || dlg.open) return;
    preview();
    dlg.classList.remove('pdf-show');
    $('pdfSwitch').textContent = 'Предпросмотр';
    dlg.showModal();
    $('pdfSetup').scrollTop = $('pdfPreview').scrollTop = 0;
  }
  $('print').onclick = open;
  if ($('reportOptions')) $('reportOptions').onclick = open;
  $('pdfSetup').onsubmit = (e) => e.preventDefault();
  $('pdfSetup').oninput = preview;
  $('pdfClose').onclick = $('pdfCancel').onclick = () => dlg.close();
  $('pdfSwitch').onclick = () => {
    const visible = dlg.classList.toggle('pdf-show');
    $('pdfSwitch').textContent = visible ? 'Настройки' : 'Предпросмотр';
    if (visible) $('pdfPreview').focus();
  };
  $('pdfRun').onclick = () => {
    dlg.close();
    window.print();
  };
  dlg.onclose = () => {
    if (!dlg.open) $('pdfPreview').replaceChildren();
  };
  const refresh = new MutationObserver(() => {
    if (dlg.open) preview();
  });
  refresh.observe($('insCanvas'), { attributes: true, attributeFilter: ['data-display'] });
  window.addEventListener('beforeprint', () => {
    // The default print stylesheet also shows the last analysis on the files
    // and criteria tabs. Apply the same privacy controls when using Ctrl+P.
    if ($('start').dataset.view === 'batch' || document.body.classList.contains('printing-contest')) return;
    const r = getReport();
    if (!r || !shown('results')) return;
    document.body.classList.add('printing-individual');
    sheet.replaceChildren(compose(r));
  });
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-individual');
    sheet.replaceChildren();
  });
}
