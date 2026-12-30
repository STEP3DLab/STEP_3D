import { mountContest } from './contest.mjs?v=230';
// Serial processing. An optional, bounded preview buffer belongs to one active series.
// Keep the original file names out of the computation and all downloadable results.
const batchByteLimit = 64 * 1024 * 1024;
const batchErrors = {
  FORMAT: 'Нужен файл STL, STEP, CSV или PLY.',
  ALIGNMENT: 'ICP не подтверждён. Проверьте совмещение отдельно.',
  SIZE: 'Файл пуст или больше 64 МБ.',
  READ: 'Не удалось прочитать файл.',
  COMPUTE: 'Проверьте геометрию, формат и размер файла.',
  RESOURCE: 'Для этой работы нужен фоновый вычислитель.',
  INTEGRITY: 'Не удалось подтвердить исходные данные.',
};
function batchGuard(test, message) {
  if (!test) throw new Error(message);
}
async function batchHash(buffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('');
}
function batchFormat(file) {
  return file.name.match(/\.(stl|step|stp|csv|ply)$/i)?.[1].toUpperCase() ?? null;
}
function batchAbortCheck(signal) {
  if (signal.aborted) throw signal.reason || new DOMException('Проверка остановлена.', 'AbortError');
}
async function batchReference(file, hash, title, signal) {
  batchGuard(file?.size > 0 && file.size <= batchByteLimit, 'Выберите ' + title + ' размером до 64 МБ.');
  const bytes = await file.arrayBuffer();
  batchAbortCheck(signal);
  batchGuard(
    (await batchHash(bytes)) === hash,
    'С зафиксированным заданием не совпадает ' + title + '. Проверьте файл.'
  );
  return bytes;
}
// Reuse the locked threshold if it is unambiguous. Never select one of several
// conflicting thresholds silently. evaluateCriteria leaves other rules UNKNOWN.
function batchThreshold(rules, key, current) {
  const values = new Set(rules.map((rule) => rule[key]).filter(Number.isFinite));
  const result = values.size === 1 ? [...values][0] : current;
  batchGuard(Number.isFinite(result) && result > 0, 'Укажите положительный порог и радиус для проверки.');
  return result;
}
// A public worksheet must never contain the private mesh data. This buffer is
// local to mountBatch's current run. Re-read the files and match every digest
// and setting before a review. All edits happen on a fresh copy.
export function makeReviewBuffer() {
  const saved = new Map();
  let budget = 20 * 1048576;
  return {
    available: () => typeof structuredClone === 'function' && saved.size < 8 && budget >= 2 * 1048576,
    store(id, r) {
      if (!r.map_geometry?.length || !this.available()) return;
      const cost = 2 * 1048576 + r.map_geometry.reduce((n, a) => n + a.byteLength, 0);
      if (cost > budget) return;
      budget -= cost;
      saved.set(id, r);
    },
    async review(id, data) {
      const r = saved.get(id);
      if (!r) return null;
      const s = r.source;
      const icp = r.registration?.method === 'rigid_icp';
      batchGuard(
        !data.registration && !data.datums && !data.prepareDatums &&
        data.icp === icp && data.aligned === !icp &&
        data.scanName.split('.')[0] === id &&
        data.scale === s.scan_mm_per_unit && data.meshScale === s.mesh_mm_per_unit &&
        data.tol === r.comparison.threshold_mm &&
        !!data.ref === !!s.reference_sha256 &&
        (!data.ref || (data.refScale === s.reference_mm_per_unit &&
          data.radius === r.surface_comparison.control_sites?.reference_radius_mm)) &&
        (await batchHash(data.scan)) === s.scan_sha256 &&
        (await batchHash(data.mesh)) === s.mesh_sha256 &&
        (!data.ref || (await batchHash(data.ref)) === s.reference_sha256),
        batchErrors.INTEGRITY
      );
      return structuredClone(r);
    },
  };
}

async function batchAnalyze(data, services, signal) {
  batchAbortCheck(signal);
  let worker;
  try {
    worker = services.createWorker?.();
  } catch {
    /* local fallback below */
  }
  if (worker) {
    const reply = await new Promise((resolve, reject) => {
      function finish(result) {
        signal.removeEventListener('abort', cancel);
        worker.terminate();
        resolve(result);
      }
      function cancel() {
        worker.terminate();
        reject(signal.reason);
      }
      signal.addEventListener('abort', cancel, { once: true });
      worker.onmessage = (event) => finish(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        finish(null);
      };
      worker.onmessageerror = () => finish(null);
      try {
        worker.postMessage(data);
      } catch {
        finish(null);
      }
    });
    if (reply) {
      batchGuard(!reply.error && reply.report, reply.error || 'Расчёт не завершён.');
      return reply.report;
    }
  }
  if (
    data.scan.byteLength > 16 * 1048576 ||
    data.mesh.byteLength > 8 * 1048576 ||
    data.ref?.byteLength > 8 * 1048576
  )
    throw Object.assign(new Error(batchErrors.RESOURCE), { code: 'RESOURCE' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  batchAbortCheck(signal);
  return services.analyzeSubmission(data);
}
function batchMetrics(value) {
  if (!value) return null;
  const { rms, p95, max, within } = value;
  return { rms_mm: rms, p95_mm: p95, max_mm: max, within_percent: 100 * within };
}
function batchAssessment(report, evaluated) {
  const { score, score_interval, critical_fail, critical_unknown, unknown, disposition } = evaluated;
  const rules = evaluated.rows.map(
    ({
      metric,
      limit,
      op,
      unit,
      weight,
      critical,
      status,
      points,
      interval,
      reason,
      distance_threshold_mm,
      radius_mm,
      surface_method,
      surface_samples,
    }) => ({
      metric,
      limit,
      op,
      unit,
      weight,
      critical,
      status,
      points,
      interval,
      reason,
      distance_threshold_mm,
      radius_mm,
      surface_method,
      surface_samples,
    })
  );
  return {
    status: disposition,
    score,
    score_interval,
    unknown,
    critical_fail,
    critical_unknown,
    rules,
    forward: batchMetrics(report.comparison),
    reverse: batchMetrics(report.surface_comparison?.reference_to_source),
    sample_count_per_direction: report.surface_comparison?.sample_count_per_direction ?? null,
    point_count: report.point_count,
    surface_sites_status: evaluated.surface_sites_status,
    control_sites: evaluated.surface_sites_summary,
    critical_region_evidence: report.surface_comparison?.critical_region_evidence,
    physical_accuracy: 'UNKNOWN',
    final_conformity: 'UNKNOWN',
  };
}

// Files and settings are captured before asynchronous reads. A later edit to
// the single-run form cannot change the reference halfway through a series.
export async function runBatch(
  input,
  services,
  { signal = new AbortController().signal, onProgress = () => {}, previews } = {}
) {
  const { mesh, ref, meshScale, refScale, tol, radius, scale, aligned, frozen } = input;
  const files = Array.from(input.files);
  batchGuard(frozen, 'Сначала зафиксируйте задание в конструкторе критериев.');
  const { config, sha } = JSON.parse(JSON.stringify(frozen));
  batchGuard(files.length > 0 && files.length <= 50, 'Выберите от 1 до 50 работ.');
  const formats = files.map(batchFormat);
  const hasStep = formats.some((f) => f === 'STEP' || f === 'STP');
  const surface = formats.includes('STL') || hasStep;
  batchGuard(!hasStep || scale === 1, 'Для STEP выберите мм. Сетки в других единицах проверяйте отдельно.');
  const icp = input.icp === true;
  batchGuard(
    !(surface && formats.some((f) => f === 'PLY' || f === 'CSV')),
    'Проверяйте сетки STL и облака PLY/CSV отдельными сериями.'
  );
  batchGuard([1, 10, 1000].includes(scale), 'Укажите общие единицы работ.');
  batchGuard((aligned === true) !== icp, 'Подтвердите совмещение работ или выберите ICP.');
  batchGuard(
    config.mesh_sha256 && meshScale === config.mesh_mm_per_unit,
    'Привяжите эталон STL и проверьте его единицы.'
  );
  batchGuard(
    (await services.criteriaFingerprint(config)) === sha,
    'Задание изменено. Зафиксируйте критерии еще раз.'
  );
  batchAbortCheck(signal);
  const coverage = surface ? config.surface_sites : config.rules.find((r) => r.metric === 'coverage');
  const source = {
    mesh: await batchReference(mesh, config.mesh_sha256, 'эталон STL', signal),
    meshScale,
    scale,
    aligned: !icp,
    icp,
    compareGeometry: surface,
    tol: batchThreshold(config.rules, 'distance_threshold_mm', tol),
  };
  if (coverage) {
    batchGuard(
      refScale === coverage.reference_mm_per_unit && ['CSV', 'PLY'].includes(ref && batchFormat(ref)),
      'Проверьте файл контрольных точек и его единицы.'
    );
    source.ref = await batchReference(ref, coverage.reference_sha256, 'набор контрольных точек', signal);
    source.refName = 'sites.' + batchFormat(ref).toLowerCase();
    source.refScale = refScale;
    source.radius = surface ? coverage.radius_mm : batchThreshold(config.rules, 'radius_mm', radius);
  }
  const output = {
    schema: 'reverse-lab-batch-1',
    total: files.length,
    complete: false,
    rubric_sha256: sha,
    fixed_before_analysis: true,
    alignment: icp ? 'icp_requires_review' : 'declared_by_user_not_verified',
    mesh_sha256: config.mesh_sha256,
    mesh_mm_per_unit: meshScale,
    reference_sha256: source.ref ? coverage.reference_sha256 : null,
    reference_mm_per_unit: source.refScale ?? null,
    scan_mm_per_unit: scale,
    distance_threshold_mm: source.tol,
    radius_mm: source.radius ?? null,
    rows: [],
  };
  const seen = new Map(),
    seenMesh = new Map();
  for (const [i, file] of files.entries()) {
    batchAbortCheck(signal);
    const id = 'A' + String(i + 1).padStart(3, '0'),
      format = formats[i];
    const row = { id, format, scan_sha256: null, status: 'ERROR', score: null, score_interval: null };
    let error = 'READ',
      detail = '';
    try {
      if (!format) row.error = 'FORMAT';
      else if (file.size < 1 || file.size > batchByteLimit) row.error = 'SIZE';
      else {
        const scan = await file.arrayBuffer();
        batchAbortCheck(signal);
        const hash = (row.scan_sha256 = await batchHash(scan));
        batchAbortCheck(signal);
        if (seen.has(hash)) {
          row.status = 'DUPLICATE';
          row.duplicate_of = seen.get(hash);
        } else {
          error = 'COMPUTE';
          const report = await batchAnalyze(
            { ...source, scan, scanName: id + '.' + format.toLowerCase(), includeMap: !!(surface && previews?.available()) },
            services,
            signal
          );
          batchAbortCheck(signal);
          if (icp && report.registration?.method === 'rigid_icp') {
            const { status, before_rms_mm, after_rms_mm, iterations, reason } = report.registration;
            row.icp = { status, before_rms_mm, after_rms_mm, iterations, reason };
            if (status !== 'OK') {
              error = 'ALIGNMENT';
              throw Error(batchErrors.ALIGNMENT);
            }
          }
          error = 'INTEGRITY';
          const s = report.source;
          batchGuard(
            s?.scan_sha256 === hash &&
              s.scan_mm_per_unit === scale &&
              s.mesh_sha256 === config.mesh_sha256 &&
              s.mesh_mm_per_unit === meshScale &&
              !s.registration_sha256 &&
              (icp ? row.icp?.status === 'OK' : !report.registration) &&
              s.geometry_comparison_blocked === false &&
              (!source.ref ||
                (s.reference_sha256 === coverage.reference_sha256 && s.reference_mm_per_unit === refScale)) &&
              report.comparison?.threshold_mm === source.tol,
            batchErrors.INTEGRITY
          );
          Object.assign(row, batchAssessment(report, services.evaluateCriteria(config, report)));
          if (report.measurements?.counts) row.measurements = report.measurements.counts;
          const chord = Math.max(report.cad?.chord_mm ?? 0, report.work_cad?.chord_mm ?? 0);
          if (chord && source.tol <= 2 * chord) row.tessellation_warning = true;
          row.matches_reference = hash === config.mesh_sha256;
          if (report.mesh_signature) {
            row.mesh_equivalent_to = seenMesh.get(report.mesh_signature) ?? null;
            row.mesh_matches_reference = !!report.same_mesh_as_reference;
            if (!row.mesh_equivalent_to) seenMesh.set(report.mesh_signature, id);
          }
          seen.set(hash, id);
          if (surface) previews?.store(id, report);
        }
      }
    } catch (e) {
      batchAbortCheck(signal);
      row.error = e.code === 'RESOURCE' ? 'RESOURCE' : error;
      // Only show parser diagnostics locally. Native file errors may contain names.
      if (row.error === 'COMPUTE') detail = e.message;
    }
    output.rows.push(row);
    onProgress(output, detail);
  }
  batchAbortCheck(signal);
  output.complete = true;
  return output;
}

// Positive numbers, hashes and enumerated status codes only. No raw metadata.
export function batchCsvText(result) {
  const header = [
    'id',
    'format',
    'status',
    'error',
    'duplicate_of',
    'matches_reference',
    'score',
    'min',
    'max',
    'unknown',
    'critical_fail',
    'critical_unknown',
    'forward_rms_mm',
    'forward_p95_mm',
    'forward_max_mm',
    'forward_within_pct',
    'reverse_rms_mm',
    'reverse_p95_mm',
    'reverse_max_mm',
    'reverse_within_pct',
    'threshold_mm',
    'radius_mm',
    'scan_mm_per_unit',
    'mesh_mm_per_unit',
    'reference_mm_per_unit',
    'scan_sha256',
    'mesh_sha256',
    'reference_sha256',
    'rubric_sha256',
    'series_complete',
    'processed',
    'total',
    'surface_sites_status',
    'sites_count',
    'sites_within',
    'sites_outside',
    'sites_off_reference',
    'mesh_equivalent_to',
    'mesh_matches_reference',
    'alignment',
    'icp_status',
    'icp_before_rms_mm',
    'icp_after_rms_mm',
    'dimensions_outside',
    'dimensions_review',
  ];
  const metrics = (v) => [v?.rms_mm, v?.p95_mm, v?.max_mm, v?.within_percent];
  const lines = result.rows.map((row) => [
    row.id,
    row.format,
    row.status,
    row.error,
    row.duplicate_of,
    row.matches_reference,
    row.score,
    row.score_interval?.[0],
    row.score_interval?.[1],
    row.unknown,
    row.critical_fail,
    row.critical_unknown,
    ...metrics(row.forward),
    ...metrics(row.reverse),
    result.distance_threshold_mm,
    result.radius_mm,
    result.scan_mm_per_unit,
    result.mesh_mm_per_unit,
    result.reference_mm_per_unit,
    row.scan_sha256,
    result.mesh_sha256,
    result.reference_sha256,
    result.rubric_sha256,
    result.complete,
    result.rows.length,
    result.total,
    row.surface_sites_status,
    row.control_sites?.count,
    row.control_sites?.within,
    row.control_sites?.outside,
    row.control_sites?.off_reference,
    row.mesh_equivalent_to,
    row.mesh_matches_reference,
    result.alignment,
    row.icp?.status,
    row.icp?.before_rms_mm,
    row.icp?.after_rms_mm,
    row.measurements?.outside,
    row.measurements?.review,
  ]);
  const quote = (value) => {
    let str = String(value ?? '');
    if (/^\s*[=+@-]/.test(str)) str = "'" + str;
    return '"' + str.replace(/"/g, '""') + '"';
  };
  return '\uFEFF' + [header, ...lines].map((line) => line.map(quote).join(',')).join('\r\n') + '\r\n';
}

export function mountBatch(services) {
  const ui = (name) => document.getElementById('batch' + name);
  if (!ui('Panel')) return;
  let hasDecisions = null;
  let controller = null,
    result = null;
  const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
  const metricNames = {
    rms: 'RMS',
    p95: 'P95',
    max: 'Максимум',
    max_sampled: 'Максимум выборки',
    within: 'Доля в пороге',
    point_count: 'Число точек',
    duplicates: 'Повторные точки',
    registration: 'Остаток по реперам',
    coverage: 'Наблюдаемость точек',
  };
  function metricLabel(metric) {
    const direction = metric.startsWith('surface_forward_')
      ? 'Работа → CAD · '
      : metric.startsWith('surface_reverse_')
        ? 'CAD → работа · '
        : '';
    const key = metric.replace(/^surface_(forward|reverse)_/, '');
    return direction + (metricNames[key] || 'Критерий');
  }
  const fmt = (number) => (number > 0 && number < 0.0001 ? '<0,0001' : format.format(number));
  const text = (tag, value) => {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  };
  // Keep the locked assignment separate from the captured settings of a completed run.
  const panel = ui('Panel');
  const body = panel.querySelector('.batch-body');
  const controls = ui('Start').parentElement;
  const inputs = body.querySelector('.batch-inputs');
  const picker = ui('Files').closest('label');
  const training = document.getElementById('trainingSeries');
  const setup = text('div', '');
  setup.id = 'batchSetup';
  const briefing = text('div', '');
  briefing.className = 'batch-brief';
  briefing.innerHTML = `
    <div><strong id="batchTask"></strong><span id="batchTaskInfo"></span></div>
    <button id="batchCriteria" type="button" class="ghost">К критериям</button>`;
  body.querySelector(':scope > p:first-child:not(#trainingSeries)')?.remove();
  controls.before(setup);
  setup.append(briefing, inputs);
  ui('Criteria').onclick = () => document.getElementById('criteriaOpen').click();
  picker.replaceChildren(ui('Files'));
  picker.insertAdjacentHTML(
    'beforeend',
    `
    <svg class="icon" aria-hidden="true"><use href="#i-upload"></use></svg>
    <span><b id="batchChoice">Выбрать работы</b><small id="batchTypes">STL, STEP, STP, PLY или CSV</small></span>`
  );
  const modes = text('fieldset', '');
  modes.className = 'batch-modes';
  modes.append(text('legend', 'Совмещение с эталоном'));
  for (const [id, label, help] of [
    ['Aligned', 'Работы уже совмещены', 'Подтверждаю общее положение с CAD. Реперы не используются.'],
    ['ICP', 'Совместить по ICP', 'Каждое совмещение нужно проверить вручную.'],
  ]) {
    const input = ui(id),
      option = input.closest('label');
    const copy = text('span', '');
    copy.append(text('b', label), text('small', help));
    option.replaceChildren(input, copy);
    modes.append(option);
  }
  setup.append(modes);
  const help = text('details', '');
  help.className = 'batch-info';
  help.append(text('summary', 'Форматы, ограничения и пороги'), ui('Help'));
  setup.append(help);
  const toggle = text('button', 'Настройки серии');
  toggle.type = 'button';
  toggle.id = 'batchEdit';
  toggle.className = 'ghost';
  toggle.setAttribute('aria-controls', setup.id);
  toggle.hidden = true;
  controls.prepend(toggle);
  const outcome = text('div', '');
  outcome.className = 'batch-outcome';
  controls.before(outcome);
  outcome.append(ui('Status'), controls);
  const protocol = text('div', '');
  protocol.className = 'batch-protocol';
  ui('Protocol').before(protocol);
  protocol.append(ui('Protocol'), ui('Csv').parentElement);
  const toList = text('button', 'К ведомости ↑');
  toList.type = 'button';
  toList.className = 'ghost';
  toList.hidden = true;
  ui('Csv').parentElement.append(toList);
  toList.onclick = () => {
    const contest = document.getElementById('contest');
    contest.scrollIntoView({ block: 'start', behavior: 'instant' });
    document.getElementById('juryFilter')?.focus({ preventScroll: true });
  };
  function showSetup(open) {
    setup.hidden = !open;
    toggle.hidden = !result?.rows.length || !!controller;
    toggle.textContent = open ? 'Свернуть настройки' : 'Настройки серии';
    toggle.setAttribute('aria-expanded', String(open));
    ui('Start').hidden = !open;
    ui('Start').textContent = result?.rows.length && !controller ? 'Повторить проверку' : 'Проверить серию';
    toList.hidden = !result?.rows.length || !!controller;
  }
  toggle.onclick = () => {
    showSetup(setup.hidden);
    if (!setup.hidden) setup.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    else toggle.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  };
  function describeTask() {
    const { frozen, mesh, meshScale } = services.getContext();
    const bound = frozen?.config.mesh_sha256 && mesh && meshScale === frozen.config.mesh_mm_per_unit;
    const previous = result?.rows?.length && result.rubric_sha256 !== frozen?.sha;
    briefing.dataset.ready = String(!!bound && !previous);
    ui('Task').textContent = previous
      ? 'Задание изменилось'
      : bound
        ? 'Задание зафиксировано'
        : frozen
          ? 'Проверьте эталон'
          : 'Сначала зафиксируйте задание';
    ui('TaskInfo').textContent = previous
      ? 'Для просмотра работ восстановите задание этой серии. При повторном запуске серия заменится.'
      : bound
        ? [frozen.config.name, frozen.sha.slice(0, 12)].filter(Boolean).join(' · ')
        : 'Привяжите эталон CAD и зафиксируйте общие критерии для всех работ.';
  }
  const lockState = document.getElementById('criteriaLockState');
  if (lockState)
    new MutationObserver(describeTask).observe(lockState, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  panel.addEventListener('toggle', describeTask);
  panel.addEventListener('reverse-lab-batch-open', describeTask);
  for (const id of ['mesh', 'meshScale'])
    document.getElementById(id)?.addEventListener('change', describeTask);
  describeTask();
  let selectedFiles = ui('Files').files;
  let stepOnly = false;
  function describeSelection() {
    const files = Array.from(selectedFiles);
    const formats = files.map(batchFormat);
    const count = files.length;
    const counts = new Map();
    for (const format of formats) counts.set(format, (counts.get(format) || 0) + 1);
    const wasStep = stepOnly;
    stepOnly = !!count && formats.every((f) => f === 'STEP' || f === 'STP');
    if (stepOnly) ui('Scale').value = '1';
    else if (wasStep) ui('Scale').value = '';
    ui('Count').textContent = count ? 'Выбрано ' + count : 'До 50 файлов';
    ui('Choice').textContent = count ? 'Выбрано ' + count + ' · Изменить' : 'Выбрать работы';
    ui('Types').textContent = count
      ? [...counts].map(([format, number]) => (format || 'Другой формат') + ' × ' + number).join('  ·  ') +
        (stepOnly ? '  ·  только мм' : '')
      : 'STL, STEP, STP, PLY или CSV';
    const mixed =
      formats.some((f) => ['STL', 'STEP', 'STP'].includes(f)) &&
      formats.some((f) => ['CSV', 'PLY'].includes(f));
    const warning =
      count > 50
        ? 'В серии не больше 50 работ. Уменьшите выбор.'
        : mixed
          ? 'Разделите модели STL/STEP и облака PLY/CSV на две серии.'
          : formats.includes(null)
            ? 'Есть неподдерживаемые форматы. Такие работы получат отметку об ошибке.'
            : '';
    picker.dataset.selected = String(count > 0);
    status(warning, !!warning);
  }
  function status(message, warning = false) {
    ui('Status').dataset.warning = String(warning);
    ui('Status').textContent = message;
  }
  function setBusy(busy) {
    for (const id of ['Files', 'Aligned', 'ICP', 'Scale', 'Start']) ui(id).disabled = busy;
    ui('Scale').disabled = busy || stepOnly;
    ui('Cancel').hidden = !busy;
    ui('Clear').hidden = busy || !selectedFiles.length;
    ui('Progress').hidden = !busy;
    ui('Csv').disabled = ui('Json').disabled = busy || !result?.rows.length;
  }
  function reset(files = selectedFiles) {
    hasDecisions = null;
    services.onReset?.();
    mountContest(null);
    ui('ICP').checked = false;
    result = null;
    ui('Names').checked = ui('Aligned').checked = false;
    ui('Rows').replaceChildren();
    ui('Output').hidden = true;
    selectedFiles = files;
    describeSelection();
    describeTask();
    showSetup(true);
    setBusy(false);
  }
  function updateName(node, index) {
    node.hidden = !ui('Names').checked;
    node.textContent = node.hidden ? '' : selectedFiles[index]?.name;
  }
  function appendRow(row, index, detail) {
    const tr = document.createElement('tr');
    function cell(title, value) {
      const td = text('td', value);
      td.dataset.label = title;
      tr.append(td);
      return td;
    }
    const filename = text('small', '');
    filename.className = 'batch-filename';
    updateName(filename, index);
    cell('Работа', row.id).append(text('small', row.format || '—'), filename);
    const pair = (key) =>
      row.forward ? fmt(row.forward[key]) + (row.reverse ? ' / ' + fmt(row.reverse[key]) : '') : '—';
    cell('RMS, мм', pair('rms_mm'));
    cell('В пороге', row.forward ? pair('within_percent') + ' %' : '—');
    cell('Баллы', row.score ?? row.score_interval?.join('–') ?? '—');
    const notes = cell('Протокол', '');
    if (row.error) {
      tr.dataset.flag = 'error';
      notes.textContent = detail || batchErrors[row.error];
    } else if (row.duplicate_of) {
      tr.dataset.flag = 'review';
      notes.textContent = 'Копия ' + row.duplicate_of;
    } else {
      const review =
        row.status === 'REVIEW_REQUIRED' ||
        row.matches_reference ||
        (row.surface_sites_status && row.surface_sites_status !== 'MATCH');
      tr.dataset.flag = row.critical_fail ? 'error' : review ? 'review' : 'normal';
      const box = document.createElement('details'),
        list = document.createElement('ol');
      const verdict = row.critical_fail ? 'Критерий не пройден ⚑' : review ? 'Нужен эксперт' : 'Рассчитано';
      box.append(text('summary', verdict + (row.unknown ? ' · без данных ' + row.unknown : '')));
      if (row.icp)
        notes.append(
          text('small', 'ICP · RMS ' + fmt(row.icp.before_rms_mm) + ' → ' + fmt(row.icp.after_rms_mm) + ' мм')
        );
      if (row.matches_reference) notes.append(text('small', 'Файл совпадает с CAD.'));
      else if (row.mesh_matches_reference) notes.append(text('small', 'Треугольники совпадают с эталоном.'));
      if (row.mesh_equivalent_to)
        notes.append(text('small', 'Та же сетка, что в ' + row.mesh_equivalent_to + '.'));
      if (row.control_sites) {
        const c = row.control_sites;
        notes.append(
          text(
            'small',
            'Точки в пороге — ' +
              c.within +
              ' из ' +
              c.count +
              '. Вне порога — ' +
              c.outside +
              '. Вне эталона — ' +
              c.off_reference +
              '.'
          )
        );
      }
      if (row.surface_sites_status && row.surface_sites_status !== 'MATCH')
        notes.append(text('small', 'Проверьте контрольные точки.'));
      const labels = { PASS: 'Выполнен', FAIL: 'Не выполнен', UNKNOWN: 'Без оценки' };
      for (const rule of row.rules) {
        const value = rule.interval
          ? ' · ' + [...new Set(rule.interval)].map(fmt).join('–') + ' ' + rule.unit
          : '';
        const reason = rule.status === 'UNKNOWN' ? '. ' + rule.reason : '';
        const score = [...new Set(rule.points)].join('–') + ' из ' + rule.weight;
        const goal = (rule.op === 'max' ? ' ≤ ' : ' ≥ ') + fmt(rule.limit) + ' ' + rule.unit;
        list.append(
          text(
            'li',
            metricLabel(rule.metric) +
              goal +
              (rule.critical ? ' ⚑' : '') +
              '. ' +
              labels[rule.status] +
              value +
              ' · ' +
              score +
              reason
          )
        );
      }
      box.append(list);
      notes.append(box);
    }
    ui('Rows').append(tr);
  }
  function progress(output, detail) {
    result = output;
    const count = result.rows.length;
    if (count === 1) {
      ui('Output').hidden = false;
      const units = { 1: 'мм', 10: 'см', 1000: 'м' };
      ui('Settings').textContent =
        'Задание ' +
        result.rubric_sha256.slice(0, 12) +
        (result.alignment === 'icp_requires_review' ? ' · ICP' : ' · исходные координаты') +
        ' · единицы работ ' +
        units[result.scan_mm_per_unit] +
        ' · порог ' +
        fmt(result.distance_threshold_mm) +
        ' мм' +
        (result.radius_mm ? ' · радиус ' + fmt(result.radius_mm) + ' мм' : '');
    }
    appendRow(result.rows[count - 1], count - 1, detail);
    ui('Progress').value = count;
    status('Обработано ' + count + ' из ' + result.total + '…');
  }
  function summary() {
    const rows = result.rows,
      errors = rows.filter((r) => r.error).length;
    const copies = rows.filter((r) => r.duplicate_of).length;
    return (
      'Обработано ' +
      rows.length +
      ' из ' +
      result.total +
      ' · проверено ' +
      (rows.length - errors - copies) +
      ' · копий ' +
      copies +
      ' · ошибок ' +
      errors +
      '.'
    );
  }
  function save(csv) {
    if (!result?.rows.length || controller) return;
    const data = csv ? batchCsvText(result) : JSON.stringify(result, null, 2);
    const blob = new Blob([data], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download =
      'reverse-lab-batch-' +
      result.rubric_sha256.slice(0, 10) +
      (result.complete ? '' : '-partial') +
      (csv ? '.csv' : '.json');
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  ui('ICP').onchange = () => {
    if (ui('ICP').checked) ui('Aligned').checked = false;
  };
  ui('Aligned').onchange = () => {
    if (ui('Aligned').checked) ui('ICP').checked = false;
  };
  function canDiscard() {
    return (
      !hasDecisions?.() ||
      window.confirm('Очистить текущую ведомость и решения? Сохраните JSON, если они понадобятся.')
    );
  }
  ui('Files').title = 'Выбрать файлы работ';
  ui('Files').onchange = () => {
    if (!canDiscard()) {
      if (Array.isArray(selectedFiles)) ui('Files').value = '';
      else ui('Files').files = selectedFiles;
      return;
    }
    if (training) training.hidden = true;
    reset(ui('Files').files);
  };
  ui('Scale').onchange = () => {
    if (!canDiscard()) {
      ui('Scale').value = String(result.scan_mm_per_unit);
      return;
    }
    reset();
  };
  ui('Names').onchange = () => ui('Rows').querySelectorAll('.batch-filename').forEach(updateName);
  ui('Clear').onclick = () => {
    if (!canDiscard()) return;
    if (training) training.hidden = true;
    ui('Files').value = '';
    ui('Scale').value = '';
    reset(ui('Files').files);
  };
  ui('Csv').onclick = () => save(true);
  ui('Json').onclick = () => save(false);
  ui('Cancel').onclick = () => controller?.abort();
  ui('Start').onclick = async () => {
    if (controller || !canDiscard()) return;
    services.onReset?.();
    mountContest(null);
    hasDecisions = null;
    controller = new AbortController();
    const files = Array.from(selectedFiles);
    const context = services.getContext();
    const previews = makeReviewBuffer();
    const signal = controller.signal;
    result = null;
    ui('Rows').replaceChildren();
    ui('Output').hidden = true;
    ui('Progress').max = files.length || 1;
    ui('Progress').value = 0;
    showSetup(true);
    setBusy(true);
    status('Проверяю задание и эталон…');
    try {
      result = await runBatch(
        {
          ...context,
          files,
          icp: ui('ICP').checked,
          scale: Number(ui('Scale').value),
          aligned: ui('Aligned').checked,
        },
        services,
        { signal, onProgress: progress, previews }
      );
      status(
        summary(),
        result.rows.some((r) => r.error)
      );
    } catch (e) {
      status(
        signal.aborted
          ? 'Проверка остановлена. ' + (result ? summary() + ' Можно сохранить частичный протокол.' : '')
          : e.message,
        true
      );
    } finally {
      controller = null;
      setBusy(false);
      showSetup(!result?.rows.length || !result.complete);
      describeTask();
      if (result?.rows.length) {
        hasDecisions = mountContest(
          result,
          (r) => {
            if (services.getContext().frozen?.sha !== result.rubric_sha256) {
              showSetup(true);
              describeTask();
              ui('Criteria').focus();
              return;
            }
            services.inspect(files[r.index], context, result, r.id, (data) => previews.review(r.id, data));
          },
          () => services.getContext().frozen?.sha === result.rubric_sha256
        );
      }
    }
  };
  // Some embedded browsers cannot construct a FileList from in-memory examples.
  return (files) => reset(files);
}
