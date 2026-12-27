// A separate read-only view over the same samples as the surface map.
// Keep the two distributions independent, even when sample sizes differ.
export function renderDistribution(report) {
  const panel = document.getElementById('distribution');
  if (!panel) return;
  panel.hidden = true;
  panel.open = false;
  panel.replaceChildren();
  const data = report?.surface_comparison,
    limit = data?.source_to_reference?.threshold_mm;
  if (
    !data?.source_samples?.length ||
    !data.reference_samples?.length ||
    !(limit > 0) ||
    !Number.isFinite(limit) ||
    limit !== data.reference_to_source?.threshold_mm
  )
    return;
  const make = (tag, cls, label) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (label != null) node.textContent = label;
    return node;
  };
  const button = (cls, label, fn) => {
    const b = make('button', cls, label);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
  const format = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 6 });
  const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const fmt = (x) => format.format(x);
  const pct = (x) =>
    x > 0 && x < 0.00005 ? '<0,01 %' : x < 1 && x >= 0.99995 ? '>99,99 %' : percent.format(100 * x) + ' %';
  const exact = (x) => String(x).replace('.', ',');
  const plural = new Intl.PluralRules('ru-RU');
  const points = (x) =>
    x.toLocaleString('ru-RU') + ' ' + ({ one: 'точка', few: 'точки' }[plural.select(x)] || 'точек');
  // Upper bound (not lower bound): samples exactly at the limit count as within.
  function through(sorted, x) {
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid] <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function series(key, label, samples) {
    const values = samples.map((p) => p[3]).sort((a, b) => a - b),
      n = values.length;
    const median = (values[(n - 1) >> 1] + values[n >> 1]) / 2;
    return { key, label, values, n, median, p95: values[Math.ceil(0.95 * n) - 1], max: values[n - 1] };
  }
  const sets = [
    series('source_to_reference', 'Работа → CAD', data.source_samples),
    series('reference_to_source', 'CAD → работа', data.reference_samples),
  ];
  if (sets.some((s) => s.values.some((v) => !Number.isFinite(v) || v < 0))) return;
  function compare(t) {
    const counts = sets.map((s) => through(s.values, t)),
      fractions = counts.map((c, i) => c / sets[i].n);
    const [a, b] = fractions;
    return { counts, fractions, f: a + b === 0 ? 0 : (2 * a * b) / (a + b) };
  }
  const nominal = compare(limit);
  const summary = make('summary');
  summary.append(
    make('strong', '', 'Распределение отклонений'),
    make('span', 'ds-badge', 'F-мера ' + pct(nominal.f) + ' при ' + fmt(limit) + ' мм')
  );
  const box = make('div', 'ds-body');
  box.innerHTML =
    '<div class="ds-controls"><label>Пробный порог, мм <input type="text" inputmode="decimal" id="dsThreshold" autocomplete="off" maxlength="32" aria-describedby="dsNotice dsError"></label><button type="button" class="ghost" id="dsRestore">Порог отчёта</button><label>Интервалы <select id="dsSize"><option>8</option><option selected>16</option></select></label><button type="button" class="ghost" id="dsDownload" title="Выгрузить обе гистограммы и пробный расчёт">Гистограммы CSV</button></div><p id="dsError" role="alert" hidden></p><div id="dsReadout" role="status" aria-atomic="true"></div><div class="ds-pair"></div><p class="ds-help">Выберите столбец, чтобы задать порог по его правой границе. Пунктир — порог отчёта. Цвета совпадают с картой. Последний столбец собирает все отклонения выше двойного порога. При выборе он задаёт максимум двух выборок. Высота равна корню из доли точек, чтобы были видны редкие превышения. Средняя линия — 25 %, верхняя — 100 %.</p><p id="dsNotice">P95 — расстояние, в пределах которого лежат не менее 95 % точек. F-мера — среднее гармоническое двух долей точек с расстоянием ≤ порога. Пробный расчёт по выборкам не меняет карту, порог отчёта или баллы.</p>';
  panel.append(summary, box);
  const $ = (id) => box.querySelector('#ds' + id);
  const field = $('Threshold'),
    restore = $('Restore'),
    csv = $('Download'),
    size = $('Size'),
    output = $('Readout');
  const error = $('Error');
  const pair = box.querySelector('.ds-pair');
  const palette = ['#1773bd', '#0b9983', '#d88b0c', '#e54d32', '#ac1755'];
  const max = Math.max(...sets.map((s) => s.max));
  let intervals = [],
    selected = -1;
  for (const s of sets) {
    const chart = make('section', 'ds-chart');
    s.graph = make('div', 'ds-graph');
    s.graph.setAttribute('role', 'group');
    s.graph.setAttribute('aria-label', s.label + '. Расстояния по интервалам, стрелки перемещают выбор.');
    s.note = make('div', 'ds-note');
    const ticks = make('div', 'ds-ticks');
    for (const n of [0, limit, 2 * limit]) ticks.append(make('span', '', fmt(n)));
    const parts = make('div', 'ds-metrics');
    for (const [text, x] of [
      ['Медиана', s.median],
      ['P95', s.p95],
      ['Максимум', s.max],
    ]) {
      const v = make('span', '', text);
      const number = make('b', '', fmt(x) + ' мм');
      number.title = exact(x) + ' мм';
      v.append(number);
      parts.append(v);
    }
    chart.append(make('h4', '', s.label), s.graph, ticks, s.note, parts);
    pair.append(chart);
  }
  function apply(t, idx = -1) {
    const valid = Number.isFinite(t) && t >= 0;
    csv.disabled = !valid;
    field.setAttribute('aria-invalid', String(!valid));
    error.hidden = valid;
    error.textContent = valid ? '' : 'Введите расстояние в миллиметрах, например 0,15. Допустим ноль.';
    output.replaceChildren();
    restore.disabled = valid && t === limit && idx === -1;
    selected = valid ? idx : -1;
    for (const s of sets) {
      const buttons = Array.from(s.graph.children);
      for (const [i, b] of buttons.entries()) b.setAttribute('aria-pressed', String(i === selected));
      const over = valid ? s.n - through(s.values, t) : 0;
      s.defaultNote =
        selected >= 0
          ? buttons[selected].getAttribute('aria-label')
          : valid
            ? 'Выше порога · ' + points(over) + ' · ' + pct(over / s.n)
            : '';
      s.note.textContent = s.defaultNote;
    }
    if (!valid) return;
    const result = compare(t);
    const stats = sets.map((s, i) => [
      s.label,
      result.counts[i].toLocaleString('ru-RU') + ' из ' + s.n.toLocaleString('ru-RU'),
      pct(result.fractions[i]),
    ]);
    stats.push(['F-мера', t === limit ? 'Порог отчёта' : '≤ ' + fmt(t) + ' мм', pct(result.f)]);
    for (const [label, count, value] of stats) {
      const item = make('div');
      item.append(make('span', '', label), make('strong', '', value), make('small', '', count));
      output.append(item);
    }
  }
  function read() {
    const raw = field.value.trim().replace(',', '.');
    return /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?\d+)?$/i.test(raw) ? Number(raw) : NaN;
  }
  function inspect(i) {
    const upper = intervals[i];
    const t = upper ?? max;
    field.value = exact(t);
    apply(t, i);
  }
  function rebuild() {
    const number = Number(size.value);
    intervals = Array.from({ length: number }, (_, i) => limit * ((2 * (i + 1)) / number));
    intervals.push(null);
    const step = 100 / (number + 1);
    pair.style.setProperty('--ds-step', step + '%');
    for (const s of sets) {
      s.graph.replaceChildren();
      s.bins = [];
      let cumulative = 0;
      for (const [i, hi] of intervals.entries()) {
        const lo = i === 0 ? 0 : intervals[i - 1];
        const sum = hi == null ? s.n : through(s.values, hi);
        const count = sum - cumulative;
        cumulative = sum;
        const range = hi == null ? '> ' + fmt(lo) : i === 0 ? '≤ ' + fmt(hi) : fmt(lo) + ' < d ≤ ' + fmt(hi);
        const label = range + ' мм · ' + points(count) + ' · ' + pct(count / s.n);
        s.bins.push({ lo, hi, count, sum });
        const bar = button('ds-bin', '', () => inspect(i));
        bar.setAttribute('aria-label', label);
        bar.title = label;
        bar.tabIndex = i === number / 2 - 1 ? 0 : -1;
        const color = hi == null ? 4 : Math.floor((i * 4) / number);
        const fill = make('i');
        fill.style.backgroundColor = palette[color];
        fill.style.height = 100 * Math.sqrt(count / s.n) + '%';
        bar.append(fill);
        if (i === number / 2 - 1) bar.classList.add('ds-report');
        bar.onpointerenter = () => {
          for (const g of sets) g.note.textContent = g.graph.children[i].getAttribute('aria-label');
        };
        bar.onpointerleave = () => {
          for (const g of sets) g.note.textContent = g.defaultNote;
        };
        bar.onkeydown = (e) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const j =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? number
                : Math.min(number, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)));
          s.graph.children[j].focus({ preventScroll: true });
          inspect(j);
        };
        bar.onfocus = () => {
          for (const b of s.graph.children) b.tabIndex = b === bar ? 0 : -1;
        };
        s.graph.append(bar);
      }
    }
    apply(read());
  }
  csv.onclick = () => {
    const threshold = read();
    if (!Number.isFinite(threshold) || threshold < 0) return;
    const result = compare(threshold);
    const lines = [
      'direction,bin_lower_mm,lower_inclusive,bin_upper_mm,upper_inclusive,count,total_count,fraction,cumulative_count,report_threshold_mm,trial_threshold_mm,trial_within_count,trial_within_fraction,trial_f_measure,median_mm,p95_mm,max_mm',
    ];
    for (const [k, s] of sets.entries())
      for (const [i, b] of s.bins.entries()) {
        lines.push(
          [
            s.key,
            b.lo,
            Number(i === 0),
            b.hi ?? '',
            Number(b.hi !== null),
            b.count,
            s.n,
            b.count / s.n,
            b.sum,
            limit,
            threshold,
            result.counts[k],
            result.fractions[k],
            result.f,
            s.median,
            s.p95,
            s.max,
          ].join(',')
        );
      }
    const a = make('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    a.download = 'reverse-lab-distribution.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  field.oninput = () => apply(read());
  size.onchange = rebuild;
  restore.onclick = () => {
    field.value = exact(limit);
    apply(limit);
    field.focus();
  };
  field.value = exact(limit);
  rebuild();
  panel.hidden = false;
}
