// An independent reference and repeated readings of one measurand, all in mm.
function readVerificationNumber(x, field) {
  const s = String(x).trim();
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(s)) throw Error('Проверьте поле «' + field + '». Введите число в мм.');
  const n = Number(s.replace(',', '.'));
  if (!(n > 0 && n <= 1e9)) throw Error('«' + field + '» должно быть больше нуля и не превышать 10⁹ мм.');
  return n;
}
export function verifyReadings({ reference, readings, limit, uncertainty }) {
  const ref = readVerificationNumber(reference, 'Контрольное значение');
  const raw = String(readings)
    .trim()
    .split(/[\s;]+/)
    .filter(Boolean);
  if (raw.length < 2 || raw.length > 5000) throw Error('Нужно от 2 до 5000 повторных измерений одного размера.');
  const x = raw.map((v, i) => readVerificationNumber(v, 'Замер ' + (i + 1)));
  const tol = String(limit ?? '').trim() ? readVerificationNumber(limit, 'Предел') : null;
  const U = String(uncertainty ?? '').trim() ? readVerificationNumber(uncertainty, 'Неопределённость') : null;
  let mean = 0,
    ss = 0,
    squares = 0;
  x.forEach((v, i) => {
    const d = v - ref,
      step = d - mean;
    mean += step / (i + 1);
    ss += step * (d - mean);
    squares += d * d;
  });
  const e = Math.abs(mean);
  // Do not turn decimal round-off at an exact boundary into a hard failure.
  const eps = 8 * Number.EPSILON * Math.max(tol || 0, U || 0, ref, ...x);
  const result = !tol || !U ? 'info' : e + U <= tol + eps ? 'inside' : e - U > tol + eps ? 'outside' : 'overlap';
  return {
    reference_mm: ref,
    readings_mm: x,
    n: x.length,
    mean_mm: ref + mean,
    bias_mm: mean,
    sd_mm: Math.sqrt(Math.max(0, ss) / (x.length - 1)),
    rms_mm: Math.sqrt(squares / x.length),
    range_mm: Math.max(...x) - Math.min(...x),
    limit_mm: tol,
    expanded_difference_uncertainty_mm: U,
    result,
    rule: 'absolute mean difference +/- supplied expanded uncertainty vs limit',
    contributes_to_score: false,
  };
}
const verificationResult = {
  info: 'Без решения · нужны предел и U',
  inside: 'Среднее в пределах с учётом U',
  outside: 'Среднее за пределами с учётом U',
  overlap: 'Граница пересекается · требуется проверка',
};
function fmtVerification(x) {
  return x == null ? '—' : Number(x.toPrecision(8)).toString().replace('.', ',');
}
function verificationStats(v) {
  return [
    ['Среднее', v.mean_mm],
    ['Смещение', v.bias_mm],
    ['СКО', v.sd_mm],
    ['Размах', v.range_mm],
    ['RMS разностей', v.rms_mm],
  ];
}
export function verificationEvidence(report, privateMode = false) {
  const rows = [];
  for (const [idx, v] of (report.verification || []).entries()) {
    const head = 'Контроль ' + (idx + 1) + ' · ';
    const add = (name, value, unit = '') => rows.push({ name: head + name, value: String(value), unit });
    add(privateMode ? 'Серия' : v.label, verificationResult[v.result]);
    if (!privateMode) add('Источник', v.instrument);
    add('Независимый размер', fmtVerification(v.reference_mm), 'мм');
    add('Повторов', v.n);
    for (const [k, n] of verificationStats(v)) add(k, fmtVerification(n), 'мм');
    add(
      'Предел / U разности',
      fmtVerification(v.limit_mm) + ' / ' + fmtVerification(v.expanded_difference_uncertainty_mm),
      'мм'
    );
  }
  if (rows.length)
    rows.push({
      name: 'Правило для среднего',
      value:
        '|смещение| + U ≤ предел — внутри. |смещение| − U > предел — вне. Значения введены экспертом. Без поверки средства измерений.',
      unit: '',
    });
  return rows;
}
export function renderVerification({ root, report, changed }) {
  const $ = (id) => root.querySelector('#vc' + id);
  root.innerHTML =
    '<div class="vc-title"><div><h4>Повторяемость измерений</h4><p>Сравните один и тот же размер по нескольким сканам с независимым измерением. Все значения в мм.</p></div>' +
    (location.protocol === 'file:'
      ? ''
      : '<a href="./validation.html" target="_blank" rel="noopener">Проверка на 19 сканах ↗</a>') +
    '</div>' +
    '<div class="vc-columns"><div class="vc-data">' +
    '<label>Размер<input id="vcLabel" maxlength="96" placeholder="Например, диаметр отверстия"></label>' +
    '<label>Средство измерений и источник<input id="vcInstrument" maxlength="160" placeholder="Прибор, № протокола и дата"></label>' +
    '<label>Контрольное значение, мм<input id="vcRef" inputmode="decimal" placeholder="По независимому измерению"></label>' +
    '<div class="vc-pair"><label>Предел ±, мм<input id="vcLimit" inputmode="decimal" placeholder="Если задан"></label><label>U разности, мм<input id="vcU" inputmode="decimal" placeholder="Если известна"></label></div>' +
    '<label>Повторные измерения, мм<textarea id="vcReadings" rows="4" placeholder="Вставьте столбец из Excel или разделите замеры точкой с запятой" aria-describedby="vcHint"></textarea></label>' +
    '<p id="vcHint">От 2 замеров. Десятичный знак — точка или запятая.</p>' +
    '<div class="vc-select" hidden><label>Из текущей работы<select id="vcDim"></select></label><button type="button" class="ghost" id="vcAdd">Вставить замер</button></div>' +
    '</div><div class="vc-summary"><h4>Расчёт по серии</h4><div id="vcPreview" aria-live="polite"></div>' +
    '<details><summary>Как интерпретировать результат</summary><p>Смещение — среднее минус контрольное значение. СКО — выборочное стандартное отклонение с делителем n − 1. RMS учитывает смещение и разброс. Размах — максимум минус минимум.</p>' +
    '<p>Задайте предел для смещения и расширенную неопределённость U разности среднего и независимого значения. Программа не выводит U из разброса повторов.</p>' +
    '<p>Если |смещение| + U ≤ предел, интервал внутри. Если |смещение| − U > предел, интервал снаружи. В остальных случаях нужна проверка. Правило относится к среднему, не к каждому замеру.</p></details>' +
    '<p>Оценка серии не заменяет поверку прибора. На баллы не влияет.</p>' +
    '<label class="vc-confirm"><input id="vcConfirm" type="checkbox">Подтверждаю независимое измерение и одинаковые условия повторов</label>' +
    '<button id="vcSave" type="button" disabled>Добавить в отчёт</button><p id="vcMessage" role="status"></p></div></div>' +
    '<div id="vcSaved" hidden><div class="vc-title"><h4>Серии в отчёте</h4><button type="button" id="vcCsv" class="ghost">Выгрузить CSV ↓</button></div><div id="vcHistory"></div></div>';
  const typed = () =>
    verifyReadings({
      reference: $('Ref').value,
      limit: $('Limit').value,
      uncertainty: $('U').value,
      readings: $('Readings').value,
    });
  const required = () => $('Label').value.trim() && $('Instrument').value.trim();
  const node = (host, tag, t, cl = '') => {
    const el = document.createElement(tag);
    el.className = cl;
    el.textContent = t;
    host.append(el);
    return el;
  };
  const preview = () => {
    const dest = $('Preview');
    dest.replaceChildren();
    $('Save').disabled = true;
    $('Message').textContent = '';
    try {
      const s = typed();
      const grid = node(dest, 'div', '', 'vc-values');
      for (const [k, x] of [['Замеров', s.n], ...verificationStats(s)]) {
        const c = node(grid, 'div', '');
        node(c, 'span', k);
        node(c, 'strong', fmtVerification(x) + (k === 'Замеров' ? '' : ' мм'));
      }
      node(dest, 'p', verificationResult[s.result], 'vc-' + s.result);
      if (!required()) $('Message').textContent = 'Укажите размер и источник измерения.';
      else if (!$('Confirm').checked) $('Message').textContent = 'Проверьте данные и подтвердите условия.';
      else $('Save').disabled = false;
    } catch (err) {
      node(
        dest,
        'p',
        !$('Ref').value && !$('Readings').value
          ? 'Введите контрольное значение и повторные измерения. Здесь появятся смещение, разброс и вывод по серии.'
          : err.message,
        'vc-empty'
      );
    }
  };
  const refresh = () => {
    const records = report.verification || [];
    $('Saved').hidden = !records.length;
    const host = $('History');
    host.replaceChildren();
    records.forEach((v, i) => {
      const row = node(host, 'div', '', 'vc-row');
      const left = node(row, 'div', '');
      node(left, 'b', i + 1 + '. ' + v.label + ' · ' + v.n + ' замеров');
      node(left, 'p', v.instrument + ' · ' + verificationResult[v.result]);
      const detail = node(left, 'details', '');
      node(
        detail,
        'summary',
        'Смещение ' + fmtVerification(v.bias_mm) + ' мм · СКО ' + fmtVerification(v.sd_mm) + ' мм'
      );
      node(
        detail,
        'p',
        'Контроль ' +
          fmtVerification(v.reference_mm) +
          ' мм. Замеры, мм — ' +
          v.readings_mm.map(fmtVerification).join(' / ')
      );
      const remove = node(row, 'button', 'Удалить', 'ghost');
      remove.type = 'button';
      remove.onclick = () => {
        if (confirm('Удалить серию «' + v.label + '» из отчёта?')) {
          records.splice(i, 1);
          refresh();
          changed();
          $('Message').textContent = 'Серия удалена.';
        }
      };
    });
  };
  const edit = () => {
    $('Confirm').checked = false;
    preview();
  };
  root.querySelector('.vc-data').oninput = edit;
  $('Confirm').onchange = preview;
  const dims = (report.measurements?.rows || []).filter((d) => Number.isFinite(d.actual) && d.actual > 0);
  if (dims.length) {
    $('Dim').closest('.vc-select').hidden = false;
    let used = false;
    for (const d of dims) $('Dim').add(new Option(d.label + ' · ' + fmtVerification(d.actual) + ' мм', String(d.id)));
    $('Dim').onchange = () => {
      $('Add').disabled = used;
    };
    $('Add').onclick = () => {
      const d = dims[$('Dim').selectedIndex];
      if (used) return;
      if (!$('Label').value.trim()) $('Label').value = d.label;
      $('Readings').value = [$('Readings').value.trim(), String(d.actual).replace('.', ',')].filter(Boolean).join('\n');
      used = true;
      $('Dim').disabled = true;
      $('Add').textContent = 'Замер добавлен';
      $('Dim').onchange();
      edit();
    };
    $('Readings').addEventListener('input', () => {
      if (!$('Readings').value.trim()) {
        used = false;
        $('Dim').disabled = false;
        $('Add').textContent = 'Вставить замер';
        $('Dim').onchange();
      }
    });
  }
  $('Save').onclick = () => {
    if (!$('Confirm').checked || !required()) return;
    const entry = {
      ...typed(),
      label: $('Label').value.trim(),
      instrument: $('Instrument').value.trim(),
      confirmed: true,
      recorded_at: new Date().toISOString(),
    };
    (report.verification ??= []).push(entry);
    changed();
    refresh();
    for (const k of ['Label', 'Ref', 'Limit', 'U', 'Readings']) $(k).value = '';
    $('Readings').dispatchEvent(new Event('input', { bubbles: true }));
    $('Message').textContent = 'Серия добавлена в отчёт. Исходные замеры доступны в CSV и JSON.';
  };
  $('Csv').onclick = () => {
    const lines = [
      [
        'Серия',
        'Размер',
        'Источник',
        'UTC',
        'Контроль, мм',
        'Замер №',
        'Замер, мм',
        'Среднее, мм',
        'Смещение, мм',
        'СКО, мм',
        'Размах, мм',
        'RMS, мм',
        'Предел, мм',
        'U разности, мм',
        'Результат',
        'SHA-256 работы',
      ],
    ];
    report.verification.forEach((v, i) =>
      v.readings_mm.forEach((n, j) =>
        lines.push([
          i + 1,
          v.label,
          v.instrument,
          v.recorded_at,
          v.reference_mm,
          j + 1,
          n,
          v.mean_mm,
          v.bias_mm,
          v.sd_mm,
          v.range_mm,
          v.rms_mm,
          v.limit_mm,
          v.expanded_difference_uncertainty_mm,
          verificationResult[v.result],
          report.source?.scan_sha256,
        ])
      )
    );
    const cell = (x) =>
      typeof x === 'number'
        ? String(x).replace('.', ',')
        : '"' +
          String(x ?? '')
            .replace(/^\s*[=+@-]/, "'$&")
            .replace(/"/g, '""') +
          '"';
    const csv = '\ufeff' + lines.map((r) => r.map(cell).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'reverse-lab-control.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  preview();
  refresh();
}
