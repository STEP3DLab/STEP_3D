import {analyzeSubmission,pickProjectedTriangle,getCriteriaMetrics,normalizeCriteria,evaluateCriteria,criteriaFingerprint,makeAssignmentPackage,readAssignmentPackage} from './core.mjs?v=230'; import {expertPageView} from './expert-table.mjs?v=230'; import {renderInspection} from './inspection.mjs?v=230'; import {mountBatch} from './batch.mjs?v=230'; import {renderMeasurements} from './measurements-ui.mjs?v=230'; import {mountDesk} from './desk.mjs?v=230'; import {mountRubricUX} from './rubric-ui.mjs?v=230'; import {mountPrintUX} from './print-ui.mjs?v=230'; import {mountVerdictTools} from './verdict-ui.mjs?v=230'; import {mountWorkbench} from './workbench.mjs?v=230'; import {renderDistribution} from './distribution.mjs?v=230'; import {renderFeatureCheck} from './feature-ui.mjs?v=230'; import {mountJurySheet} from './jury-ui.mjs?v=230'; import {renderMetrology,previewDatumSelection} from './metrology.mjs?v=230';
let desk, pendingMetroTab;
// Chromium can discard a decimal comma during keyboard input in type=number,
// silently turning 0,05 into 005. Keep the text until it passes a strict parse.
function decimalValue(field) {
  const raw = String(field.value).trim().replace(',', '.');
  if (!/^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i.test(raw)) return NaN;
  const value = Number(raw);
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(raw.split(/e/i)[0]))) return NaN;
  return value;
}
const el = (id) => document.getElementById(id);
const formatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const fmt = (x) =>
  x == null
    ? '—'
    : x !== 0 && Math.abs(x) < 0.0001
      ? x.toExponential(3).replace('.', ',')
      : formatter.format(x);
const percent = (x) => fmt(Math.round(x * 10000) / 100) + ' %';
const preciseDistance = (x) => (x > 0 && x < 0.0001 ? '<0,0001' : fmt(x));

const fmtResidual = (n) => (n > 0 && n < 0.0001 ? '<0,0001' : fmt(n));
const bytes = (n) => (n < 1024 ? n + ' Б' : n < 1048576 ? fmt(n / 1024) + ' КБ' : fmt(n / 1048576) + ' МБ');
const fileIds = ['scan', 'mesh', 'ref'];
const initialText = { scan: 'Выбрать работу', mesh: 'Выбрать эталон', ref: 'Выбрать точки' };
const selectIds = ['scale', 'meshScale', 'refScale', 'tol', 'radius', 'aligned'];
const planes = { XY: [0, 1], XZ: [0, 2], YZ: [1, 2] };
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
let worker = null,
  report = null,
  generation = 0,
  scanPlane = 'XY',
  covPlane = 'XY';
let criteriaDraft = [],
  criteriaFrozen = null,
  criteriaSeq = 0,
  criteriaRunSeq = 0,
  criteriaPending = 0,
  criteriaId = 0;
let lastInput = null,
  expertWorker = null,
  expertSerial = 0,
  expertMode = 'auto',
  expertPicks = [],
  expertLabels = [],
  expertReport = null,
  orbitProjection = null;
let expertPage = 1,
  expertFilter = 'all',
  expertPointUid = 0;
let builtIn = {},
  exampleReady = false,
  orbitYaw = 0.62,
  orbitPitch = -0.38,
  orbitLayer = 'both',
  orbitDrag = null;
const selected = (id) => el(id).files?.[0] ?? builtIn[id];
function clearExample() {
  batchReviewFile = null;
  el('icp').checked = false;
  markExample(null);
  builtIn = {};
  exampleReady = false;
  document.querySelector('.main').classList.remove('example-ready');
  el('exampleBanner').hidden = true;
}
function drawOrbit() {
  if (!report) return;

  const canvas = el('orbitPlot');
  if (typeof matchMedia === 'function') {
    const mobile = matchMedia('(max-width:620px)').matches;
    const cw = mobile ? 600 : 820,
      ch = mobile ? 450 : 360;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
  }
  const ctx = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height,
    mesh = report.mesh_preview ?? [],
    pts = report.preview,
    hasMesh = mesh.length > 0;
  el('orbitCard').hidden = !pts.length && !hasMesh;
  if (!pts.length && !hasMesh) return;
  if (report.cad_only) orbitLayer = 'cad';
  else if (!hasMesh && orbitLayer === 'cad') orbitLayer = 'scan';
  for (const b of document.querySelectorAll('[data-layer]')) {
    b.disabled = report.cad_only ? b.dataset.layer !== 'cad' : b.dataset.layer === 'cad' && !hasMesh;
    b.setAttribute('aria-pressed', String(b.dataset.layer === orbitLayer));
  }
  const mn = [...report.minimum],
    mx = [...report.maximum];
  for (const t of mesh)
    for (let i = 0; i < 9; i++) {
      let k = i % 3;
      mn[k] = Math.min(mn[k], t[i]);
      mx[k] = Math.max(mx[k], t[i]);
    }
  const center = mn.map((q, i) => (q + mx[i]) / 2),
    extent = Math.max(1e-12, Math.hypot(...mx.map((q, i) => q - mn[i]))),
    k = (Math.min(w, h) * 0.82) / extent;
  const cy = Math.cos(orbitYaw),
    sy = Math.sin(orbitYaw),
    cp = Math.cos(orbitPitch),
    sp = Math.sin(orbitPitch);
  const project = (p) => {
    let x = p[0] - center[0],
      y = p[1] - center[1],
      z = p[2] - center[2];
    let a = cy * x - sy * y,
      b = sy * x + cy * y;
    return [w / 2 + k * a, h / 2 - k * (cp * z - sp * b), cp * b + sp * z];
  };
  orbitProjection = {
    project,
    mesh,
    projected: mesh.map((t) => [project(t.slice(0, 3)), project(t.slice(3, 6)), project(t.slice(6, 9))]),
  };
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#f3f6fa';
  ctx.fillRect(0, 0, w, h);
  if (hasMesh && orbitLayer !== 'scan') {
    let tris = orbitProjection.projected.slice();
    tris.sort((a, b) => a.reduce((v, p) => v + p[2], 0) - b.reduce((v, p) => v + p[2], 0));
    for (let t of tris) {
      ctx.beginPath();
      ctx.moveTo(t[0][0], t[0][1]);
      ctx.lineTo(t[1][0], t[1][1]);
      ctx.lineTo(t[2][0], t[2][1]);
      ctx.lineTo(t[0][0], t[0][1]);
      if (ctx.fill) {
        ctx.fillStyle = orbitLayer === 'cad' ? '#9aaec3' : '#d6e0e9';
        ctx.fill();
      }
      ctx.strokeStyle = orbitLayer === 'cad' ? '#788da3' : '#a2b3c4';
      ctx.lineWidth = 0.4;
      ctx.stroke();
    }
  }
  if (orbitLayer !== 'cad') {
    const p = pts.map((q) => ({ v: project(q), d: q[3] })).sort((a, b) => a.v[2] - b.v[2]);
    for (const q of p) {
      ctx.fillStyle = q.d == null ? '#2869a8' : q.d <= report.comparison.threshold_mm ? '#108978' : '#ce4140';
      ctx.fillRect(q.v[0] - 1.4, q.v[1] - 1.4, 2.8, 2.8);
    }
  }
  if (el('showExpertMarkers').checked && (expertPicks.length || expertReport?.rows?.length)) {
    const marks =
      expertMode === 'manual'
        ? expertPicks.map((p, i) => ({ xyz: p.xyz, status: expertReport?.rows?.[i]?.status, id: i + 1 }))
        : expertReport.rows;
    for (const m of marks) {
      let q = project(m.xyz);
      ctx.strokeStyle =
        m.status === 'missing'
          ? '#d08b07'
          : m.status === 'observed'
            ? '#245ab4'
            : m.status === 'boundary'
              ? '#8a4bb8'
              : '#64748b';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(q[0] - 3, q[1] - 3, 6, 6);
      if (expertMode === 'manual') {
        ctx.fillStyle = '#203856';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(String(m.id), q[0] + 5, q[1] - 5);
      }
    }
  }
  if (report.scan_representation === 'stl_sampled_surface') {
    text(
      'orbitLegend',
      fmt(pts.length) +
        ' отображаемых выборочных точек STL и ' +
        fmt(mesh.length) +
        ' граней эталона. ' +
        (report.comparison ? 'Цвет — расстояние от выборки исходной сетки к эталону. ' : '') +
        'Это точки поверхности, а не измерения.'
    );
    return;
  }
  if (report.cad_only) {
    text(
      'orbitLegend',
      fmt(mesh.length) +
        ' граней для визуализации. Нет скана: серые маркеры только назначены, не проверены. Вращайте CAD.'
    );
    return;
  }
  text(
    'orbitLegend',
    fmt(pts.length) +
      ' точек и ' +
      fmt(mesh.length) +
      ' граней для визуализации. ' +
      (report.comparison
        ? 'Зелёный ≤ ' + fmt(report.comparison.threshold_mm) + ' мм; красный — вне порога. '
        : '') +
      ' Контуры контрольных точек: синий — найдена, янтарный — нет, фиолетовый — граница, серый — не проверена. Метрики по всем загруженным точкам. Вращайте модель.'
  );
}
function orbitMove(y, p) {
  orbitYaw += y;
  orbitPitch = Math.max(-1.5, Math.min(1.5, orbitPitch + p));
  drawOrbit();
}

const text = (id, value) => {
  el(id).textContent = value;
};
function state(msg = '', kind = '') {
  el('status').className = 'status' + (kind ? ' ' + kind : '');
  text('status', msg);
  desk?.status(kind);
}
function currentStep(step) {
  if (desk) return desk.sync();
  for (const a of document.querySelectorAll('[data-step]')) {
    if (a.dataset.step === step) a.setAttribute('aria-current', 'step');
    else a.removeAttribute('aria-current');
    a.dataset.complete = String(
      (a.dataset.step === 'files' && !!(selected('scan') || selected('mesh'))) ||
        (a.dataset.step === 'settings' && !!report)
    );
    if (a.dataset.step === 'results') a.setAttribute('aria-disabled', String(!report));
  }
}
function metric(label, value, emphasis) {
  let card = document.createElement('div'),
    b = document.createElement('b'),
    s = document.createElement('span');
  card.className = 'metric';
  if (emphasis) card.dataset.emphasis = emphasis;
  b.textContent = value;
  s.textContent = label;
  card.append(b, s);
  return card;
}
function metrics(id, values) {
  el(id).replaceChildren(...values.map((v) => metric(...v)));
}
function setActivePlane(kind, p) {
  const key = kind === 'scan' ? 'plane' : 'covPlane';
  for (const b of document.querySelectorAll(kind === 'scan' ? '[data-plane]' : '[data-cov-plane]'))
    b.setAttribute('aria-pressed', String(b.dataset[key] === p));
}
const safeAxis = (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? Math.max(0, y - x) : 0);
function draw(canvas, points, min, max, plane, color) {
  const [a, b] = planes[plane],
    ctx = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#fbfcfe';
  ctx.fillRect(0, 0, w, h);
  // Use one physical scale for both axes; a line or point stays centered.
  const left = 50,
    right = 18,
    top = 18,
    bottom = 37,
    ww = w - left - right,
    hh = h - top - bottom,
    dx = safeAxis(min[a], max[a]),
    dy = safeAxis(min[b], max[b]);
  const k = Math.min(ww / Math.max(dx, 1e-12), hh / Math.max(dy, 1e-12)),
    rx = left + (ww - dx * k) / 2,
    ry = top + (hh - dy * k) / 2;
  ctx.strokeStyle = '#e3eaf3';
  ctx.lineWidth = 1;
  for (let j = 0; j <= 4; j++) {
    let x = left + (j * ww) / 4,
      y = top + (j * hh) / 4;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + hh);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + ww, y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#becbdc';
  ctx.strokeRect(left, top, ww, hh);
  ctx.fillStyle = '#65768b';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(plane[0] + ' ' + fmt(min[a]), left, h - 14);
  ctx.textAlign = 'right';
  ctx.fillText(fmt(max[a]), left + ww, h - 14);
  ctx.textAlign = 'left';
  ctx.fillText(plane[1], 8, top + 11);
  ctx.fillText(fmt(max[b]), 8, top + 25);
  ctx.fillText(fmt(min[b]), 8, top + hh);
  for (const p of points) {
    ctx.fillStyle = color(p);
    let x = rx + (p[a] - min[a]) * k,
      y = ry + (max[b] - p[b]) * k;
    ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
  }
}
function drawScan() {
  if (!report) return;
  let r = report,
    c = r.comparison;
  draw(el('plot'), r.preview, r.minimum, r.maximum, scanPlane, (p) =>
    p[3] == null ? '#4374b5' : p[3] <= c.threshold_mm ? '#108978' : '#c53c3a'
  );
  text(
    'plotLegend',
    scanPlane +
      ' · Точек для экрана: ' +
      fmt(r.preview.length) +
      (r.scan_representation === 'stl_sampled_surface'
        ? '. Метрики по выборке поверхности, не по измерениям. '
        : '. Метрики по всем точкам. ') +
      (c ? 'Зелёный: в пороге; красный: вне порога.' : 'Синий: точки скана.')
  );
  setActivePlane('scan', scanPlane);
}
function drawCoverage() {
  const c = report?.site_coverage;
  if (!c || c.unique_sites == null) return;
  draw(el('coveragePlot'), c.preview, c.minimum, c.maximum, covPlane, (p) =>
    p[3] === 'observed' ? '#108978' : p[3] === 'boundary' ? '#d1901a' : '#c53c3a'
  );
  text(
    'coverageLegend',
    covPlane +
      ' · Зелёный: найдены; красный: нет близкой точки; оранжевый: граница. ' +
      'Точек на экране: ' +
      fmt(c.preview.length) +
      '.'
  );
  setActivePlane('coverage', covPlane);
}
function renderCoverage(cov) {
  el('coveragePanel').hidden = !cov;
  el('coverageMetrics').replaceChildren();
  text('coverageLegend', '');
  if (!cov) return;
  if (cov.unique_sites == null) {
    text('coverageText', 'Недостаточно данных: ' + cov.reason + '. Частичный результат не используется.');
    el('coveragePlot').hidden = true;
    return;
  }
  el('coveragePlot').hidden = false;
  metrics('coverageMetrics', [
    ['Уникальные точки', fmt(cov.unique_sites)],
    ['Наблюдаемые', fmt(cov.detected)],
    ['Не найдены', fmt(cov.missing), cov.missing ? 'red' : undefined],
    ['На границе', fmt(cov.borderline)],
    [
      'Доля наблюдаемых',
      cov.fraction == null
        ? fmt(cov.interval[0] * 100) + '–' + fmt(cov.interval[1] * 100) + '%'
        : fmt(cov.fraction * 100) + '%',
    ],
  ]);
  text(
    'coverageText',
    'Радиус: ' +
      fmt(cov.threshold_mm) +
      ' мм. ' +
      (cov.status === 'UNKNOWN'
        ? 'У границы порога есть численно неопределённые точки; указана диагностическая вилка.'
        : 'Все заданные точки классифицированы.') +
      (cov.duplicate_sites ? ' Повторы эталона исключены: ' + fmt(cov.duplicate_sites) + '.' : '')
  );
  drawCoverage();
}
function renderInsight(r) {
  const root = el('insight');
  root.replaceChildren();
  let items = [];
  function bar(label, value, fraction, note, kind) {
    const card = document.createElement('div'),
      head = document.createElement('div'),
      l = document.createElement('span'),
      v = document.createElement('strong'),
      meter = document.createElement('div'),
      fill = document.createElement('span'),
      foot = document.createElement('div');
    card.className = 'insight-item';
    card.dataset.kind = kind;
    head.className = 'insight-head';
    l.textContent = label;
    if (r.scan_representation === 'stl_sampled_surface' && desk) {
      const hint = document.createElement('small');
      hint.textContent = 'Точек в допуске';
      l.append(hint);
    }
    v.textContent = value;
    head.append(l, v);
    meter.className = 'meter';
    meter.setAttribute('aria-hidden', 'true');
    fill.style.width = Math.max(0, Math.min(100, fraction * 100)) + '%';
    meter.append(fill);
    foot.className = 'insight-foot';
    foot.textContent = note;
    card.append(head, meter, foot);
    return card;
  }
  const c = r.comparison,
    cv = r.site_coverage,
    reverse = r.surface_comparison?.reference_to_source;
  if (r.scan_representation === 'stl_sampled_surface') {
    for (const [label, metrics, kind] of [
      ['Работа → CAD', c, 'distance'],
      ['CAD → работа', reverse, 'reverse'],
    ]) {
      if (!metrics) continue;
      const foot =
        'RMS ' +
        preciseDistance(metrics.rms) +
        ' · P95 ' +
        preciseDistance(metrics.p95) +
        ' · Макс. ' +
        preciseDistance(metrics.max) +
        ' мм';
      const item = bar(label, percent(metrics.within), metrics.within, foot, kind);
      item.setAttribute(
        'aria-label',
        label + '. В допуске по выборке ' + percent(metrics.within) + '. ' + foot
      );
      items.push(item);
    }
    root.hidden = !items.length;
    root.classList.toggle('one', items.length === 1);
    root.replaceChildren(...items);
    return;
  }
  if (c)
    items.push(
      bar(
        'Точки в пределах порога',
        percent(c.within),
        c.within,
        'Скан → STL · порог ' + fmt(c.threshold_mm) + ' мм',
        'distance'
      )
    );
  if (cv && cv.unique_sites != null)
    items.push(
      bar(
        'Наблюдаемость загруженного эталона',
        cv.fraction == null
          ? fmt(cv.interval[0] * 100) + '–' + fmt(cv.interval[1] * 100) + '%'
          : percent(cv.fraction),
        cv.interval[0],
        fmt(cv.detected) + ' из ' + fmt(cv.unique_sites) + ' · ' + fmt(cv.missing) + ' не найдены',
        'coverage'
      )
    );
  root.hidden = !items.length;
  root.classList.toggle('one', items.length === 1);
  root.replaceChildren(...items);
  if (c && cv?.unique_sites != null && cv.missing > 0) {
    const note = document.createElement('div');
    note.className = 'insight-note';
    note.textContent =
      'За пределами радиуса поиска остались ' +
      fmt(cv.missing) +
      ' из ' +
      fmt(cv.unique_sites) +
      ' контрольных точек. ';
    const a = document.createElement('a');
    a.href = '#coveragePanel';
    a.textContent = 'Открыть карту';
    note.append(a);
    root.append(note);
  }
}
function renderRegistration(reg) {
  el('registrationPanel').hidden = !reg;
  if (!reg) return;
  const ok = reg.status === 'OK',
    s = el('regStatus');
  if (reg.method === 'datum_planes') {
    text('regTitle','Базирование по трём плоскостям');
    text('regDetail','Площадки, матрица и невязки');
    s.className='uncertain';
    s.textContent='Проверьте выбор баз';
    metrics('regMetrics',[
      ...reg.planes.map(p=>['База '+p.id+' · максимум',fmtResidual(p.max_mm)+' мм']),
      ['RMS баз',fmtResidual(reg.fit.rms)+' мм']
    ]);
    text('regInterpret','Невязки рассчитаны по выбранным плоскостям. Проверьте незадействованные элементы отдельно. Масштаб сохранён.');
    text('regResid',JSON.stringify(reg,null,2));
    return;
  }
  const icp = reg.method === 'rigid_icp';
  text('regTitle', icp ? 'Автосовмещение ICP' : 'Совмещение по реперам');
  text('regDetail', icp ? 'Преобразование и параметры расчёта' : 'Остатки отдельных реперов');
  if (icp) {
    s.className = ok ? 'reg-ok' : 'uncertain';
    s.textContent = ok ? 'Проверьте ориентацию' : 'Сравнение остановлено';
    metrics('regMetrics', [
      ['RMS до', fmtResidual(reg.before_rms_mm) + ' мм'],
      ['RMS после', fmtResidual(reg.after_rms_mm) + ' мм'],
      ['Итераций', fmt(reg.iterations)],
      [
        'В пределах ' + fmt(reg.capture_mm) + ' мм',
        Number.isFinite(reg.inlier_fraction) ? percent(reg.inlier_fraction) : '—',
      ],
    ]);
    text(
      'regInterpret',
      [reg.reason, 'RMS по отложенным точкам. Для симметричных деталей проверьте положение отверстий и баз.']
        .filter(Boolean)
        .join(' ')
    );
    text('regResid', JSON.stringify(reg, null, 2));
    return;
  }
  s.textContent = ok ? 'В пределах порога' : reg.status === 'FAIL' ? 'Вне порога' : 'На границе порога';
  s.className = ok ? 'reg-ok' : 'uncertain';
  metrics('regMetrics', [
    ['Расчётных реперов', fmt(reg.fit.count)],
    ['Проверочных реперов', fmt(reg.check.count)],
    ['RMS расчёта', fmtResidual(reg.fit.rms) + ' мм'],
    ['Максимум проверки', fmtResidual(reg.check.max) + ' мм'],
  ]);
  text(
    'regInterpret',
    ok
      ? 'Жёсткое преобразование выполнено. Остатки расчётных и проверочных реперов в заданном пороге ' +
          fmt(reg.threshold_mm) +
          ' мм. Это не метрологическая аттестация; независимость соответствий не подтверждена.'
      : 'Совмещение не подтверждено по заданным точкам, сравнение со STL и эталонными точками не выполнялось. Порог ' +
          fmt(reg.threshold_mm) +
          ' мм. Показана исходная геометрия скана.'
  );
  text(
    'regResid',
    reg.fit.values
      .map((r) => 'fit · ' + r.id + ': ' + fmt(r.mm) + ' мм')
      .concat(reg.check.values.map((r) => 'check · ' + r.id + ': ' + fmt(r.mm) + ' мм'))
      .join('\n')
  );
}
function renderTopology(r) {
  const t = r.mesh_topology;
  el('topologyPanel').hidden = !t;
  if (!t) return;
  metrics('topologyMetrics', [
    ['Граней сетки', fmt(t.triangles)],
    ['Повторных граней', fmt(t.duplicate_faces)],
    ['Вырожденных граней', fmt(t.degenerate_faces)],
    ['Открытых ребер', fmt(t.boundary_edges)],
    ['Неманифолдных ребер', fmt(t.nonmanifold_edges)],
    ['Конфликтов ориентации', fmt(t.orientation_conflicts)],
    ['Неманифолдных вершин', fmt(t.nonmanifold_vertices)],
    ['Компонентов по ребрам / вершинам', fmt(t.edge_components) + ' / ' + fmt(t.vertex_components)],
  ]);
  text(
    'topologyStatus',
    t.closed_oriented_edge_and_link_conditions
      ? 'Проверенные локальные условия замкнутости и ориентации соблюдены.'
      : 'Обнаружены отклонения от условий замкнутой ориентированной сетки.'
  );
  text(
    'topologyNote',
    'Диагностика эталонной сетки, не работа участника. Точное совпадение исходных координат, без ремонта; при подсчете ребер исключены повторные и вырожденные грани. Самопересечения и валидность твердого тела не проверены.' +
      (r.mesh_invalid_for_distance
        ? ' ' +
          fmt(r.mesh_invalid_for_distance) +
          ' граней непригодны для расчета расстояний; назначение точек заблокировано.'
        : '')
  );
  text('topologyEvidence', JSON.stringify(t.examples_raw_coordinates, null, 2));
}
function renderSourceSurface(r) {
  const x = r.surface_comparison;
  el('sourceSurfacePanel').hidden = !x;
  if (!x) return;
  const t = r.source_topology,
    back = x.reference_to_source;
  metrics('sourceSurfaceMetrics', [
    ['Граней работы', fmt(t.triangles)],
    ['Открытых ребер', fmt(t.boundary_edges)],
    ['Неманифолдных ребер / вершин', fmt(t.nonmanifold_edges) + ' / ' + fmt(t.nonmanifold_vertices)],
    ['Конфликтов ориентации', fmt(t.orientation_conflicts)],
    [
      'Граней с выборочными точками',
      fmt(x.source_sampling.sampled_facets) + ' / ' + fmt(x.source_sampling.total_facets),
    ],
  ]);
  metrics(
    'reverseMetrics',
    back
      ? [
          ['RMS', fmt(back.rms) + ' мм'],
          ['P95', fmt(back.p95) + ' мм'],
          ['Максимум выборки', fmt(back.max) + ' мм'],
          ['В допуске по выборке', fmt(back.within * 100) + '%'],
        ]
      : []
  );
  el('reverseTitle').hidden = !back;
  text(
    'sourceSurfaceNote',
    (x.control_sites
      ? 'Проверены заданные точки. Проверка не охватывает участок целиком. '
      : 'Критические участки отдельно не проверены. ') +
      ' Даже 100% выборки не исключают небольшую пропущенную деталь. Точное совпадение исходных координат, без ремонта. Сеточные выборки не доказывают видимость при сканировании, точное расстояние Хаусдорфа, валидность твердого тела или физическую точность. ' +
      (r.source?.reference_sites_status === 'NOT_EVALUATED_FOR_MESH'
        ? 'Загруженные контрольные точки не оцениваются для сетки STL.'
        : '')
  );
}
function render(r, name) {
  if(r.datum_preview){
    const original=lastInput;
    state('Выберите плоскости для совмещения.');
    previewDatumSelection(r.map_geometry,spec=>{
      if(original===lastInput) applyDatumRegistration(original, name, spec);
    },()=>state('Выбор баз отменён. Измените способ совмещения или выберите базы повторно.'));
    return;
  }
  r.input_label = name;
  r.software = { name: 'Reverse Lab', version: '0.23' };
  r.generated_at = new Date().toISOString();
  if (
    selected('scan')?.name === 'tab-panel.stl' &&
    builtIn.scan === selected('scan') &&
    builtIn.mesh === selected('mesh') &&
    r.source &&
    !r.cad_only &&
    lastInput?.scan
  ) {
    r.source.type = 'synthetic_tab_example';
    el('fixtureInfo').hidden = false;
    text(
      'fixtureName',
      'На работе нет выступа высотой 1 мм. Обе выборки пропустили его. Проверьте точку №1 на вершине.'
    );
  } else if (lastInput?.surfaceDemo) {
    el('fixtureInfo').hidden = false;
    text('fixtureName', 'Половина плоскости отсутствует. Сравните результаты в двух направлениях.');
  }

  if (r.cad_only) {
    renderCAD(r, name);
    return;
  }
  const surface = r.scan_representation === 'stl_sampled_surface';
  el('scanPlotCard').hidden = false;
  text('orbitTitle', surface ? '3D · Выборка и эталон' : '3D · Скан и CAD');
  text('scanPlotTitle', surface ? 'Проекция выборки' : 'Проекция скана');
  text(
    'resultHeading',
    surface
      ? r.comparison
        ? r.cad || r.work_cad
          ? 'Сравнение моделей'
          : 'Сравнение двух STL'
        : r.work_cad
          ? 'Диагностика STEP'
          : 'Диагностика STL'
      : 'Проверка скана'
  );
  text('resultEyebrow', '03 · Отчёт');
  report = r;
  document.querySelector('.main').classList.add('has-result');
  scanPlane = 'XY';
  covPlane = 'XY';
  text('name', name);
  el('results').hidden = false;
  desk?.displayResult();
  let data = [
    [surface ? 'Точек выборки' : 'Точек', fmt(surface ? r.sample_count : r.point_count)],
    [
      surface ? 'Треугольников работы' : 'Дубликатов',
      fmt(surface ? r.source_topology.triangles : r.duplicate_count),
    ],
    ['Габарит X', fmt(r.span[0]) + ' ' + r.units],
    ['Габарит Y / Z', fmt(r.span[1]) + ' / ' + fmt(r.span[2]) + ' ' + r.units],
  ];
  if (r.comparison) {
    let c = r.comparison;
    data.push(
      ['RMS', fmt(c.rms) + ' мм'],
      ['P95', fmt(c.p95) + ' мм'],
      [surface ? 'Максимум выборки' : 'Максимум', fmt(c.max) + ' мм'],
      [surface ? 'В допуске по выборке' : 'В пороге', fmt(c.within * 100) + '%']
    );
  }
  renderRegistration(r.registration);
  renderTopology(r);
  renderSourceSurface(r);
  renderInsight(r);
  metrics('metrics', data);
  arrangeResult(r);
  resetExpert(r);
  orbitYaw = 0.62;
  orbitPitch = -0.38;
  orbitLayer = 'both';
  drawOrbit();
  drawScan();
  text(
    'interpret',
    surface
      ? (r.source?.geometry_comparison_blocked
          ? 'Совмещение не подтверждено; сравнение не выполнялось.'
          : r.comparison
            ? 'Две направленные выборки по поверхности сетки. Большая обратная ошибка может выявить геометрический пропуск, даже если исходная сетка близка к эталону. Ни один показатель не представляет наблюдаемость физического скана.'
            : 'Диагностика сетки работы без эталона. Для сравнения загрузите вторую поверхность.') +
          ' Сеточные данные не оцениваются по критериям измеренного облака.'
      : r.source?.dataset === 'GigaBot N46 v1'
        ? 'Суммарные отклонения измеренных точек от CAD после опубликованного оценочного совмещения. ' +
          (r.source.reference_independence?.startsWith('CAD triangle centroids')
            ? 'Контрольные точки — центры граней CAD, не независимый эталон и не процент всей поверхности.'
            : 'Наблюдаемость относится к выбранному контрольному набору, не ко всей площади поверхности.')
        : r.source?.geometry_comparison_blocked
          ? 'Сравнение остановлено. Совмещение не подтверждено. Диагностические сведения относятся к исходному скану.'
          : r.comparison
            ? 'Односторонние расстояния до CAD. Это диагностический показатель, не метрологически сертифицированный результат. Пропуски проверяются отдельно по эталонным точкам.'
            : 'Проверены структура и координаты скана. Без поверхности сравнения нельзя оценить отклонения от CAD.'
  );
  const c = r.comparison;
  text(
    'detail',
    'Диапазон координат: ' +
      r.minimum.map(fmt).join(' / ') +
      ' … ' +
      r.maximum.map(fmt).join(' / ') +
      ' (' +
      r.units +
      '). ' +
      (surface
        ? 'Площадь сетки работы: ' +
          fmt(r.surface_comparison.source_sampling.area_mm2) +
          ' мм²; ' +
          fmt(r.sample_count) +
          ' детерминированных точек. '
        : r.duplicate_count == null
          ? 'Дубликаты не вычислены из-за объема данных. '
          : '') +
      (c
        ? 'BVH: ' +
          fmt(c.evaluated_pairs) +
          ' из ' +
          fmt(c.possible_pairs) +
          ' возможных пар; ' +
          fmt(c.node_visits) +
          ' посещений узлов. ' +
          (surface
            ? 'Показатели только по явно заданной выборке.'
            : 'Без скрытой выборки или частичного результата.')
        : '')
  );
  const provenance = {
    schema: r.schema,
    source: r.source,
    units: r.units,
    comparison: r.comparison
      ? {
          method: c.method,
          threshold_mm: c.threshold_mm,
          evaluated_pairs: c.evaluated_pairs,
          possible_pairs: c.possible_pairs,
          numerical_certification: c.numerical_certification,
        }
      : null,
    registration: r.registration ?? null,
    mesh_topology: r.mesh_topology ?? null,
    source_topology: r.source_topology ?? null,
    surface_comparison: surfaceMetadata(r.surface_comparison),
    physical_accuracy: r.physical_accuracy,
    competence: r.competence,
  };
  text('provenance', JSON.stringify(provenance, null, 2));
  renderCoverage(r.site_coverage);
  renderCriteriaOutcome();
  if (desk && r.source?.geometry_comparison_blocked)
    state(
      'Сравнение остановлено. Совмещение не подтверждено. Показана диагностика исходной геометрии.',
      'warn'
    );
  else state('Анализ завершён.', r.source?.geometry_comparison_blocked ? 'warn' : 'done');
  currentStep('results');
  desk?.summary();
  if (!surface && r.comparison && r.point_count <= 100000 && lastInput) runExpert();
}
function renderCAD(r, name) {
  report = r;
  document.querySelector('.main').classList.add('has-result');
  text('name', name);
  el('results').hidden = false;
  desk?.displayResult();
  el('scanPlotCard').hidden = true;
  text('orbitTitle', '3D · Подготовка эталона');
  text('resultHeading', 'Подготовка задания');
  text('resultEyebrow', 'ЭТАЛОН · БЕЗ СКАНА');
  renderRegistration(null);
  renderTopology(r);
  renderSourceSurface(r);
  renderCoverage(null);
  el('insight').hidden = true;
  el('criteriaOutcome').hidden = true;
  metrics('metrics', [
    ['Треугольников', fmt(r.mesh_triangles)],
    ['Габарит X', fmt(r.span[0]) + ' мм'],
    ['Габарит Y / Z', fmt(r.span[1]) + ' / ' + fmt(r.span[2]) + ' мм'],
    ['Измерения', 'Не выполнены'],
  ]);
  arrangeResult(r);
  resetExpert(r);
  orbitYaw = 0.62;
  orbitPitch = -0.38;
  orbitLayer = 'cad';
  drawOrbit();
  text(
    'interpret',
    'Эталон CAD открыт без анализа скана участника. Назначьте контрольные точки и зафиксируйте критерии до проверки. Баллы и наблюдаемость не рассчитываются.'
  );
  text(
    'detail',
    'Диапазон CAD: ' +
      r.minimum.map(fmt).join(' / ') +
      ' … ' +
      r.maximum.map(fmt).join(' / ') +
      ' мм. SHA-256 CAD: ' +
      r.source.mesh_sha256
  );
  text(
    'provenance',
    JSON.stringify(
      {
        schema: r.schema,
        source: r.source,
        mesh_topology: r.mesh_topology,
        physical_accuracy: r.physical_accuracy,
        competence: r.competence,
      },
      null,
      2
    )
  );
  state(
    r.mesh_invalid_for_distance
      ? 'Эталон открыт: требуется исправить дефекты сетки.'
      : 'Эталон открыт. Назначьте точки.',
    r.mesh_invalid_for_distance ? 'warn' : 'done'
  );
  currentStep('results');
  desk?.summary();
  runExpert();
}
function stop() {
  generation++;
  if (worker) worker.terminate();
  worker = null;
  el('run').disabled = false;
  el('cadOnly').disabled = false;
  el('cancel').disabled = true;
}
function busy(msg) {
  state(msg, 'busy');
  el('run').disabled = true;
  el('cadOnly').disabled = true;
  el('cancel').disabled = false;
}
function clearReport() {
  desk?.beforeReset();
  el('fixtureInfo').hidden = true;
  el('returnBatch').hidden = true;
  el('quickJury').hidden = true;
  el('judgeJump').hidden = true;

  if (typeof renderInspection === 'function') renderInspection(null);
  if (typeof renderDistribution === 'function') renderDistribution(null);
  if (typeof renderFeatureCheck === 'function') renderFeatureCheck(null);
  if (typeof renderMetrology === 'function') renderMetrology(null);
  resetReview();
  el('controlSummary').hidden = true;
  el('geometryDetails').open = false;
  el('criteriaOutcome').hidden = true;
  cancelExpert();
  lastInput = null;
  expertPicks = [];
  expertLabels = [];
  expertReport = null;
  report = null;
  document.querySelector('.main').classList.remove('has-result');
  el('results').hidden = true;
  el('coveragePanel').hidden = true;
  el('registrationPanel').hidden = true;
  el('topologyPanel').hidden = true;
  el('sourceSurfacePanel').hidden = true;
  desk?.sync();
}
function createAnalysisWorker() {
  // Start from the exact code shipped in this build. If the browser disallows
  // blob workers, try the same-origin script before using local fallbacks.
  const path = './worker.js?v=230';
  if (typeof workerSource === 'undefined') return new Worker(path);
  const external = typeof embeddedFiles === 'undefined' && location.protocol !== 'file:';
  let active,
    timer,
    objectURL,
    ready = false,
    closed = false,
    remote = false;
  const waiting = [];
  function release() {
    clearTimeout(timer);
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = null;
  }
  function stopCurrent() {
    release();
    active?.terminate();
    active = null;
  }
  const proxy = {
    terminate() {
      closed = true;
      waiting.length = 0;
      stopCurrent();
    },
    postMessage(data) {
      if (closed) return;
      if (!ready) waiting.push(data);
      else active.postMessage(data);
    },
  };
  function fail() {
    if (closed) return;
    stopCurrent();
    if (!remote && external && !ready) {
      try {
        start(true);
        return;
      } catch {
        stopCurrent();
      }
    }
    proxy.terminate();
    proxy.onerror?.(new Event('error', { cancelable: true }));
  }
  function start(useScript) {
    remote = useScript;
    if (!remote) objectURL = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    const current = (active = new Worker(remote ? path : objectURL));
    current.onerror = current.onmessageerror = (event) => {
      event.preventDefault();
      if (current === active) fail();
    };
    current.onmessage = (event) => {
      if (current !== active || closed) return;
      if (!ready) {
        if (!event.data?.ready) return fail();
        release();
        ready = true;
        try {
          while (waiting.length) current.postMessage(waiting.shift());
        } catch {
          fail();
        }
      } else proxy.onmessage?.(event);
    };
    // Only the handshake times out. Large models may legitimately take longer.
    timer = setTimeout(fail, 8000);
    current.postMessage({ boot: true });
  }
  try {
    start(false);
  } catch (error) {
    stopCurrent();
    if (!external) throw error;
    try {
      start(true);
    } catch (err) {
      stopCurrent();
      throw err;
    }
  }
  return proxy;
}
function exampleAsset(path) {
  return typeof embeddedFiles === 'undefined'
    ? path
    : 'data:application/octet-stream;base64,' + embeddedFiles[path];
}
async function exampleFile(path) {
  const name = path.split('/').pop();
  const local = typeof embeddedFiles !== 'undefined' ? embeddedFiles :
    typeof trainingFiles !== 'undefined' ? trainingFiles : null;
  if (local?.[path])
    return new File([Uint8Array.from(atob(local[path]), (c) => c.charCodeAt(0))], name);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(path, { credentials: 'same-origin', signal: controller.signal });
    if (!res.ok) throw Error();
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength) throw Error();
    return new File([bytes], name);
  } catch {
    throw Error(
      'Не удалось загрузить пример. Проверьте соединение или откройте «Карту отклонений» без загрузки файлов.'
    );
  } finally {
    clearTimeout(timer);
  }
}
function begin(data, name, cached=null) {
  stop();
  clearReport();
  if (!data.cadOnly) data.includeMap = true;
  lastInput = data;
  if (!data.cadOnly) criteriaRunSeq = ++criteriaSeq;
  if (cached) {
    render(cached, name);
    return;
  }
  busy(
    batchReviewFile
      ? 'Проверяем работу ' + batchReviewFile.name.split('.')[0] + '…'
      : 'Идёт расчёт на устройстве…'
  );
  let w;
  try {
    w = createAnalysisWorker();
  } catch (e) {
    fallback(data, name, generation);
    return;
  }
  worker = w;
  w.onmessage = (e) => {
    if (worker !== w) return;
    stop();
    if (e.data.error) {
      state(e.data.error, 'warn');
    } else {
      try {
        render(e.data.report, name);
      } catch (error) {
        clearReport();
        state('Не удалось отобразить результат. ' + error.message, 'warn');
      }
    }
  };
  w.onerror = (e) => {
    e.preventDefault();
    if (worker !== w) return;
    w.terminate();
    worker = null;
    fallback(data, name, generation);
  };
  try {
    w.postMessage(data);
  } catch {
    w.terminate();
    worker = null;
    fallback(data, name, generation);
  }
}
let batchMesh, batchUnits, batchReviewFile;
function detachJury() {
  batchReviewFile = null;
  el('returnBatch').hidden = true;
  el('quickJury').hidden = true;
  el('judgeJump').hidden = true;
  desk?.sync();
}
function syncFiles() {
  for (const [id, unit] of [
    ['mesh', 'meshScale'],
    ['scan', 'scale'],
  ]) {
    const auto = /\.(step|stp)$/i.test(selected(id)?.name ?? '');
    el(unit).disabled = auto;
    if (auto) el(unit).value = '1';
    el(unit).title = auto ? 'Единицы прочитаны из STEP. Пересчёт в мм.' : '';
  }
  if (batchMesh !== selected('mesh') || batchUnits !== el('meshScale').value) {
    el('batchAligned').checked = el('batchICP').checked = false;
    batchMesh = selected('mesh');
    batchUnits = el('meshScale').value;
  }
  el('criteriaRerun').hidden = !criteriaFrozen || !selected('scan');
  el('controlSummary').hidden = true;

  let n = 0;
  for (const id of fileIds) {
    const f = selected(id),
      card = document.querySelector('[data-file="' + id + '"]'),
      nm = document.querySelector('[data-name="' + id + '"]'),
      btn = document.querySelector('[data-clear="' + id + '"]'),
      upload = document.querySelector('[data-upload-text="' + id + '"]');
    if (f) n++;
    card.classList.toggle('selected', !!f);
    nm.textContent = f ? f.name + ' · ' + bytes(f.size) : 'Файл не выбран';
    nm.classList.toggle('loaded', !!f);
    btn.hidden = !f;
    upload.textContent = f ? 'Заменить файл' : initialText[id];
  }
  document.querySelector('.main').classList.toggle('has-input', !!(selected('scan') || selected('mesh')));
  const reg = el('regFile').files?.[0];
  text('regFilename', reg ? reg.name + ' · ' + bytes(reg.size) : 'Файл не выбран');
  text('regUploadText', reg ? 'Заменить реперы' : 'Выбрать реперы');
  el('regClear').hidden = !reg;
  const box = el('runCaption');
  box.replaceChildren();
  let strong = document.createElement('b'),
    sub = document.createElement('span');
  const scan = selected('scan'),
    mesh = selected('mesh'),
    ref = selected('ref');
  strong.textContent =
    !scan && mesh
      ? 'Готов эталон CAD'
      : !scan
        ? 'Добавьте работу участника'
        : n === 1
          ? 'Готов к диагностике скана'
          : 'Выбрано файлов: ' + n;
  sub.textContent =
    !scan && mesh
      ? 'Подготовьте задание без скана участника.'
      : !scan
        ? 'Выберите собственные файлы или готовый пример.'
        : mesh || ref
          ? 'Проверьте единицы, пороги и совмещение.'
          : 'Без эталона будет выполнена проверка структуры облака.';
  box.append(strong, sub);
  desk?.preflight();
}
// The user has reviewed both names and units in the pair dialog. Apply them
// together so no data or registration from the previous report survives.
const pickedWithoutTransfer = new WeakSet();
function assignFiles(input, files) {
  try {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
    return input.files?.length === files.length;
  } catch {
    return false;
  }
}
function applyPair(pair, units, tolerance, icp, datums=false) {
  stop();
  clearReport();
  clearExample();
  for (const id of [...fileIds, 'regFile']) el(id).value = '';
  for (const [i, id] of ['scan', 'mesh'].entries()) {
    if (!assignFiles(el(id), [pair[i]])) {
      builtIn[id] = pair[i];
      pickedWithoutTransfer.add(pair[i]);
    }
  }
  el('refScale').value = '';
  el('scale').value = units[0];
  el('meshScale').value = units[1];
  el('regOptions').open = false;
  el('aligned').checked = !icp && !datums;
  el('icp').checked = icp;
  el('tol').value = tolerance;
  el('radius').value = '0.15';
  el('regTol').value = '0.1';
  syncFiles();
  state();
  desk.show('files');
  el('run').onclick(false,datums);
}
function changeInput(step = 'files') {
  batchReviewFile = null;
  stop();
  clearReport();
  syncFiles();
  state();
  currentStep(step);
}
for (const id of fileIds)
  el(id).addEventListener('change', () => {
    if (id === 'ref') {
      el('refScale').value = '';
      el('aligned').checked = false;
    }
    if (exampleReady) {
      exampleReady = false;
      el('exampleBanner').hidden = true;
      document.querySelector('.main').classList.remove('example-ready');
      markExample(null);
    }
    delete builtIn[id];
    if (id === 'scan' || id === 'mesh') {
      exampleReady = false;
      document.querySelector('.main').classList.remove('example-ready');
      el('exampleBanner').hidden = true;
      el('aligned').checked = false;
      el(id === 'scan' ? 'scale' : 'meshScale').value = '';
    }
    changeInput();
  });
for (const id of selectIds) el(id).addEventListener('change', () => changeInput('settings'));
el('icp').addEventListener('change', () => {
  if (el('icp').checked) {
    el('aligned').checked = false;
    el('regOptions').open = !!el('regFile').files?.length;
  }
  changeInput('settings');
});
el('aligned').addEventListener('input', () => {
  if (el('aligned').checked) el('icp').checked = false;
});
el('regTol').addEventListener('change', () => changeInput('settings'));
el('regFile').addEventListener('change', () => {
  if (el('regFile').files?.[0]) el('aligned').checked = el('icp').checked = false;
  changeInput('settings');
});
el('regClear').onclick = () => {
  el('regFile').value = '';
  changeInput('settings');
};
for (const b of document.querySelectorAll('[data-clear]'))
  b.addEventListener('click', () => {
    el(b.dataset.clear).value = '';
    delete builtIn[b.dataset.clear];
    markExample(null);
    el('exampleBanner').hidden = true;
    if (b.dataset.clear === 'scan' || b.dataset.clear === 'mesh') {
      exampleReady = false;
      document.querySelector('.main').classList.remove('example-ready');
      el('exampleBanner').hidden = true;
      el('aligned').checked = false;
    }
    changeInput();
  });
for (const a of document.querySelectorAll('[data-step]'))
  a.addEventListener('click', (e) => {
    if (a.getAttribute('aria-disabled') === 'true') {
      e.preventDefault();
      return;
    }
    currentStep(a.dataset.step);
  });
for (const b of document.querySelectorAll('[data-plane]'))
  b.addEventListener('click', () => {
    scanPlane = b.dataset.plane;
    drawScan();
  });
for (const b of document.querySelectorAll('[data-cov-plane]'))
  b.addEventListener('click', () => {
    covPlane = b.dataset.covPlane;
    drawCoverage();
  });
el('newCheck').onclick = () => {
  clearExample();
  stop();
  clearReport();
  for (const id of fileIds) el(id).value = '';
  for (const id of ['scale', 'meshScale', 'refScale']) el(id).value = '';
  el('tol').value = '0.15';
  el('radius').value = '0.15';
  el('icp').checked = false;
  el('aligned').checked = false;
  el('regFile').value = '';
  el('regTol').value = '0.1';
  el('regOptions').open = false;
  syncFiles();
  state();
  currentStep('files');
  desk?.show('files');
};
function applyDatumRegistration(input, name, spec) {
  if (batchReviewFile || isRubricBusy()) {
    alert('Изменение баз недоступно для серии и зафиксированного задания. Откройте самостоятельную проверку.');
    return;
  }
  const run=()=>{
    if(lastInput!==input || batchReviewFile || isRubricBusy())return;
    const prev=input.previousMode || (input.icp?'icp':input.aligned?'aligned':'');
    if(!spec && !prev)return;
    const data={...input,previousMode:prev,datums:spec||null,prepareDatums:false,aligned:!spec && prev==='aligned',icp:!spec && prev==='icp',registration:null};
    el('icp').checked=data.icp;
    el('aligned').checked=data.aligned;
    pendingMetroTab=spec?'datums':'sections';
    begin(data,name);
  };
  if(!desk?.guardInspection('нового базирования',run))run();
}
el('chooseDatums').onclick=()=>{
  if(isRubricBusy()||batchReviewFile){
    alert('Сначала завершите работу с серией или зафиксированным заданием.');
    return;
  }
  const run=()=>el('run').onclick(false,true);
  if(!desk?.guardInspection('выбора баз',run))run();
};
el('run').onclick = async (fromQueue,prepareDatums=false,reuse=null) => {
  if (fromQueue !== true) batchReviewFile = null;
  stop();
  const gen = generation;
  clearReport();
  let scan = selected('scan'),
    mesh = selected('mesh'),
    ref = selected('ref'),
    reg = el('regFile').files[0],
    regTol = decimalValue(el('regTol')),
    scale = el('scale').value ? Number(el('scale').value) : null,
    meshScale = Number(el('meshScale').value),
    refScale = Number(el('refScale').value),
    tol = decimalValue(el('tol')),
    radius = decimalValue(el('radius')),
    aligned = el('aligned').checked,
    icp = el('icp').checked;
  if(prepareDatums){icp=false;aligned=false;}
  try {
    if(prepareDatums&&(isRubricBusy()||batchReviewFile||reg))throw Error('Для выбора баз откройте отдельную пару без реперов и зафиксированного задания.');
    if (!scan) throw Error('Выберите работу в формате STL, STEP, PLY или CSV.');
    if (icp && !mesh) throw Error('Для ICP загрузите эталон CAD.');
    if ([scan, mesh].some((f) => f && /\.(step|stp)$/i.test(f.name) && f.size > 16 * 1048576))
      throw Error('Размер STEP не должен превышать 16 МБ.');
    if (icp && reg) throw Error('Для ICP удалите файл реперов или снимите флажок ICP.');
    if (/\.(stl|step|stp)$/i.test(scan.name) && ref && !mesh)
      throw Error('Для проверки точек на модели добавьте эталон CAD.');
    if (/\.(stl|step|stp)$/i.test(scan.name) && !scale) throw Error('Укажите единицы исходной STL.');
    if ([scan, mesh, ref].some((f) => f && f.size > 67108864)) throw Error('Ограничение 64 МБ на файл.');
    if ((mesh || ref) && ((!aligned && !reg && !icp && !prepareDatums) || !scale))
      throw Error('Подтвердите совмещение и единицы скана.');
    if (reg && aligned) throw Error('Выберите один способ совмещения: реперы или готовое совмещение.');
    if (reg && (!scale || reg.size > 262144 || !(regTol >= 1e-6 && regTol <= 1e6)))
      throw Error('Реперы: укажите единицы скана, порог от 0,000001 до 1 000 000 мм и файл до 256 КБ.');
    if (mesh && (!meshScale || !Number.isFinite(tol) || tol <= 0))
      throw Error('Укажите единицы CAD и порог.');
    if (ref && (!refScale || !Number.isFinite(radius) || radius <= 0))
      throw Error('Укажите единицы эталонных точек и радиус.');
    busy(batchReviewFile ? 'Открываем работу ' + batchReviewFile.name.split('.')[0] + '…' : 'Читаю файлы…');
    let s = await scan.arrayBuffer(),
      m = mesh ? await mesh.arrayBuffer() : null,
      f = ref ? await ref.arrayBuffer() : null,
      g = reg ? await reg.arrayBuffer() : null;
    if (gen !== generation) return;
    const input = {
        scan: s,
        scanName: scan.name,
        mesh: m,
        scale,
        meshScale,
        tol,
        ref: f,
        refName: ref?.name,
        refScale,
        radius,
        registration: g,
        prepareDatums,
        icp,
        regTol,
        aligned,
    };
    const cached = fromQueue === true && reuse ? await reuse(input) : null;
    if (gen !== generation) return;
    begin(input, scan.name +
        (mesh ? ' + ' + mesh.name : '') +
        (ref ? ' + ' + ref.name : '') +
        (reg ? ' + ' + reg.name : ''), cached
    );
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message, 'warn');
  }
};
el('cadOnly').onclick = async () => {
  batchReviewFile = null;
  stop();
  clearReport();
  const gen = generation,
    mesh = selected('mesh'),
    meshScale = Number(el('meshScale').value);
  try {
    if (!mesh || ![1, 10, 1000].includes(meshScale)) throw Error('Выберите эталон CAD и его единицы.');
    if (mesh.size > 67108864) throw Error('Ограничение 64 МБ на файл.');
    busy('Читаю эталон CAD…');
    const m = await mesh.arrayBuffer();
    if (gen !== generation) return;
    begin({ cadOnly: true, mesh: m, meshScale }, 'Эталон · ' + mesh.name + ' (без анализа скана)');
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message, 'warn');
  }
};
el('cadStart').onclick = () => {
  desk?.show('files');
  if (!selected('mesh') || !Number(el('meshScale').value)) {
    if (desk && !selected('mesh')) {
      el('mesh').click();
      return;
    }
    el('inputCard').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    if (desk) el('meshScale').focus();
    state('Укажите единицы эталона и нажмите «Подготовить задание».');
    return;
  }
  el('cadOnly').onclick();
};
el('demo').onclick = () => {
  clearExample();
  syncFiles();
  begin({ demo: true, masked: false }, 'Синтетический пример · плоскость 40 × 20 мм · смещение 0,1 мм');
};
el('masked').onclick = () => {
  clearExample();
  syncFiles();
  begin({ demo: true, masked: true }, 'Синтетический пример · отсутствует часть плоскости');
};
el('large').onclick = () => {
  clearExample();
  syncFiles();
  begin(
    { demo: true, large: true },
    'Синтетический пример · 20 000 точек · 5 000 треугольников · порог 0,1 мм'
  );
};
el('regDemo').onclick = () => {
  clearExample();
  syncFiles();
  begin(
    { demo: true, registered: true },
    'Синтетический пример · 90° поворот и перенос · 4 расчётных и 2 проверочных репера'
  );
};
el('surfaceDemo').onclick = () => {
  clearExample();
  for (const id of fileIds) el(id).value = '';
  el('regFile').value = '';
  syncFiles();
  begin({ surfaceDemo: true }, 'Синтетический пример STL · половина плоскости · порог 1 мм');
};
el('cancel').onclick = () => {
  stop();
  state('Расчёт отменён.');
};
el('download').onclick = () => {
  if (!report) return;
  desk?.saved();
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })),
    a = document.createElement('a');
  a.href = url;
  a.download = 'reverse-lab-report.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
el('print').onclick = () => window.print();
async function fallback(data, name, gen) {
  if (gen !== generation) return;
  busy('Расчёт в основном потоке…');
  await new Promise((r) => setTimeout(r, 30));
  if (gen !== generation) return;
  try {
    if (
      !data.demo &&
      ((data.scan?.byteLength ?? 0) > 16 * 1024 * 1024 ||
        (data.mesh && data.mesh.byteLength > 8 * 1024 * 1024) ||
        (data.ref && data.ref.byteLength > 8 * 1024 * 1024))
    )
      throw Error('Фоновый вычислитель недоступен. Для крупных файлов откройте сайт в обычном браузере.');
    const r = await analyzeSubmission(data);
    if (gen !== generation) return;
    stop();
    render(r, name);
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message, 'warn');
  }
}
syncFiles();
currentStep('files');
const examplesData = {
  icp: {
    title: 'Кронштейн · автосовмещение ICP',
    paths: ['./example/icp-work.stl', './example/icp-cad.stl'],
    description:
      'Работа повёрнута и смещена. Проверьте отверстие Ø8,7 вместо Ø8 мм и высоту 20,4 вместо 20 мм.',
    source: './about.html',
    credit: 'Учебный пример Reverse Lab',
    meta: './example/icp-source.json',
    tol: 0.15,
    radius: 0.15,
  },
  step: {
    title: 'Пластина с отверстиями · STEP',
    paths: ['./example/plate-work.step', './example/plate.step'],
    description:
      'В работе пропущено отверстие Ø8 мм, центральное увеличено с Ø24 до Ø25 мм. Сравните оба направления и проверьте размеры.',
    source: './about.html',
    credit: 'Учебный пример Reverse Lab',
    meta: './example/plate-source.json',
    tol: 0.15,
    radius: 0.15,
  },
  giga: {
    paths: ['./example/gigabot-scan.ply', './example/gigabot-cad.stl', './example/gigabot-sites.ply'],
    title: 'Тестовая деталь · GigaBot N46',
    description:
      'Реальная пластмассовая деталь высотой 100 мм. Ensenso N46 · 1 829 точек после пространственной обрезки, CAD STL · 512 треугольников. Совмещение по оценке авторов; центры граней CAD не являются независимыми измерениями.',
    source: 'https://researchdata.tuwien.ac.at/records/7qe6e-wmw04',
    credit: 'Источник · Bodur et al., TU Wien',
    meta: './example/gigabot-source.json',
    tol: '1',
    radius: '3',
  },
  tlessSurface: {
    paths: ['./example/tless19-reconstructed.stl', './example/tless19-cad.stl'],
    title: 'T-LESS №19 · реконструкция и CAD',
    description:
      'Исходная реконструированная сетка 23 304 граней и CAD 4 692 грани. Оригинальные координаты и грани набора; 4 096 выборочных точек в каждом направлении. Это STL-поверхности, не исходное измеренное облако.',
    source: 'https://cmp.felk.cvut.cz/t-less/',
    credit: 'Источник · Hodaň et al., WACV 2017',
    meta: './example/tless19-surface-source.json',
    tol: '1',
    radius: '3',
  },
  tless: {
    paths: ['./example/tless19-scan.ply', './example/tless19-cad.stl'],
    title: 'Промышленная деталь · T-LESS №19',
    description:
      '11 654 вершины реконструкции по реальным RGB-D измерениям Primesense; CAD из того же набора, 4 692 треугольника. Сопоставление в опубликованных системах координат, без подгонки. Не исходный сырой скан и не метрологический эталон.',
    source: 'https://cmp.felk.cvut.cz/t-less/',
    credit: 'Источник · Hodaň et al., WACV 2017',
    meta: './example/source.json',
    tol: '1',
    radius: '3',
  },
};
async function loadRealExample(key = 'tlessSurface') {
  stop();
  clearReport();
  clearExample();
  for (const id of fileIds) el(id).value = '';
  el('regFile').value = '';
  el('regOptions').open = false;
  syncFiles();
  const gen = generation;
  busy('Загружаю тестовую деталь…');
  try {
    const info = examplesData[key],
      paths = info.paths;
    const files = await Promise.all(paths.map(exampleFile));
    if (gen !== generation) return;
    desk?.markSamples(files);
    builtIn = { scan: files[0], mesh: files[1], ref: files[2] };
    el('exampleLicense').hidden = ['icp', 'step'].includes(key);
    markExample(
      {
        icp: 'icpDemo',
        step: 'stepDemo',
        giga: 'realDemo',
        tlessSurface: 'tlessSurfaceDemo',
        tless: 'tlessDemo',
      }[key]
    );
    text('exampleCADLink', key === 'step' ? 'Эталон STEP ↓' : 'Эталон STL ↓');
    text(
      'exampleScanLink',
      key === 'step'
        ? 'Работа STEP ↓'
        : ['tlessSurface', 'icp'].includes(key)
          ? 'Работа STL ↓'
          : 'Облако PLY ↓'
    );
    el('exampleScanLink').download = files[0].name;
    el('exampleCADLink').download = files[1].name;
    text('exampleTitle', info.title);
    text('exampleDescription', info.description);
    text('exampleSource', info.credit);
    el('exampleSource').href = info.source;
    el('exampleScanLink').href = exampleAsset(paths[0]);
    el('exampleCADLink').href = exampleAsset(paths[1]);
    el('exampleMetaLink').href = exampleAsset(info.meta);
    if (typeof embeddedFiles !== 'undefined') el('exampleMetaLink').download = info.meta.split('/').pop();
    exampleReady = true;
    el('exampleBanner').hidden = false;
    document.querySelector('.main').classList.add('example-ready');
    el('scale').value = '1';
    el('meshScale').value = '1';
    el('tol').value = info.tol;
    el('radius').value = info.radius;
    el('refScale').value = files[2] ? '1' : '';
    el('icp').checked = key === 'icp';
    el('aligned').checked = key !== 'icp';
    syncFiles();
    el('run').onclick();
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message + ' Можно выбрать свои файлы.', 'warn');
  }
}
el('examplesToggle').onclick = () => {
  const shell = document.querySelector('.shell'),
    open = el('examplesToggle').getAttribute('aria-expanded') !== 'true';
  shell.classList.toggle('show-examples', open);
  el('examplesToggle').setAttribute('aria-expanded', String(open));
};
el('icpDemo').onclick = () => loadRealExample('icp');
el('stepDemo').onclick = () => loadRealExample('step');
el('realDemo').onclick = () => loadRealExample('giga');
el('tlessDemo').onclick = () => loadRealExample('tless');
el('tlessSurfaceDemo').onclick = () => loadRealExample('tlessSurface');
el('cancelBusy').onclick = () => el('cancel').onclick();
el('criteriaRerun').onclick = () => el('run').onclick();
for (const b of document.querySelectorAll('[data-layer]'))
  b.onclick = () => {
    orbitLayer = b.dataset.layer;
    drawOrbit();
  };
el('orbitLeft').onclick = () => orbitMove(-0.25, 0);
el('orbitRight').onclick = () => orbitMove(0.25, 0);
el('orbitUp').onclick = () => orbitMove(0, -0.2);
el('orbitDown').onclick = () => orbitMove(0, 0.2);
el('orbitReset').onclick = () => {
  orbitYaw = 0.62;
  orbitPitch = -0.38;
  drawOrbit();
};
const orbitCanvas = el('orbitPlot');
orbitCanvas.addEventListener('pointerdown', (e) => {
  orbitDrag = [e.clientX, e.clientY, e.clientX, e.clientY];
  orbitCanvas.setPointerCapture?.(e.pointerId);
});
orbitCanvas.addEventListener('pointermove', (e) => {
  if (orbitDrag) {
    orbitMove((e.clientX - orbitDrag[0]) * 0.009, (e.clientY - orbitDrag[1]) * 0.009);
    orbitDrag = [e.clientX, e.clientY, orbitDrag[2], orbitDrag[3]];
  }
});
orbitCanvas.addEventListener('pointerup', (e) => {
  if (
    orbitDrag &&
    Math.hypot(e.clientX - orbitDrag[2], e.clientY - orbitDrag[3]) < 5 &&
    expertMode === 'manual'
  )
    pickPoint(e);
  orbitDrag = null;
});
for (const event of ['pointercancel', 'lostpointercapture'])
  orbitCanvas.addEventListener(event, () => (orbitDrag = null));
orbitCanvas.addEventListener('keydown', (e) => {
  const d = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[e.key];
  if (d) {
    e.preventDefault();
    orbitMove(...d);
  }
});

function cancelExpert() {
  expertSerial++;
  if (expertWorker) expertWorker.terminate();
  expertWorker = null;
  if (el('expertRun')) el('expertRun').disabled = false;
}
function resetExpert(r) {
  resetExpertTable();
  cancelExpert();
  expertMode = 'auto';
  expertPicks = [];
  expertLabels = [];
  expertReport = null;
  el('showExpertMarkers').checked = true;
  const surface = r.scan_representation === 'stl_sampled_surface';
  el('expertTools').hidden = surface || !!r.mesh_invalid_for_distance || (!r.comparison && !r.cad_only);
  el('expertMarkerLabel').hidden = surface;
  text('expertRun', r.cad_only ? 'Назначить точки' : 'Рассчитать точки');
  text('expertResultTitle', r.cad_only ? 'Назначенные точки эталона' : 'Результаты по назначенным точкам');
  text(
    'expertDistanceNote',
    r.cad_only
      ? 'Точки назначены на CAD до анализа скана. Наблюдаемость и отклонения ещё не проверены.'
      : 'Расстояние до ближайшей измеренной точки внутри радиуса, а не нормальное отклонение поверхности. Отсутствие точки в радиусе может означать пропуск скана, не ошибку CAD. Не является метрологической аттестацией.'
  );
  el('expertApply').hidden = !r.cad_only;
  el('expertResults').hidden = true;
  el('expertCount').value = '250';
  el('expertRadius').value = String(
    r.cad_only
      ? decimalValue(el('radius')) || 0.15
      : (r.site_coverage?.threshold_mm ?? Math.max(r.comparison?.threshold_mm ?? 0.15, 0.15))
  );
  refreshExpert();
}
function refreshExpert() {
  const manual = expertMode === 'manual';
  el('expertAuto').setAttribute('aria-pressed', String(!manual));
  el('expertManual').setAttribute('aria-pressed', String(manual));
  el('expertCountWrap').hidden = manual;
  el('expertUndo').hidden = !manual;
  el('expertClear').hidden = !manual;
  el('expertUndo').disabled = !expertPicks.length;
  el('expertClear').disabled = !expertPicks.length;
  el('expertRun').disabled = manual && !expertPicks.length;
  el('orbitPlot').classList.toggle('picking', manual);
  text(
    'expertHint',
    manual
      ? 'Щёлкните по грани CAD, чтобы поставить точку. Перетаскивание и стрелки вращают модель. ' +
          expertPicks.length +
          '/100 точек. ' +
          ((report?.mesh_triangles ?? report?.comparison?.triangles ?? 0) >
          (report?.mesh_preview?.length ?? 0)
            ? 'Доступны только отображаемые грани; автоматический режим использует всю сетку.'
            : '')
      : 'Точки автоматически распределяются по площади всей сетки, независимо от ошибок. Можно изменить количество и радиус.'
  );
}
function resetExpertTable() {
  expertPage = 1;
  expertFilter = 'all';
  expertPointUid = 0;
  el('expertFilter').value = 'all';
  el('expertTableDetails').open = false;
}
function invalidateExpert() {
  cancelExpert();
  expertFilter = 'all';
  el('expertFilter').value = 'all';
  expertReport = null;
  if (report) delete report.expert_study;
  text('expertStatus', '');
  refreshExpert();
  showExpertRows();
  drawOrbit();
}
function changeExpertMode(mode) {
  if (report?.scan_representation === 'stl_sampled_surface' || (!report?.comparison && !report?.cad_only))
    return;
  expertMode = mode;
  expertPicks = [];
  expertLabels = [];
  resetExpertTable();
  invalidateExpert();
  if (mode === 'manual') {
    orbitLayer = 'cad';
    text('expertStatus', 'Выберите точки на CAD.');
    drawOrbit();
  } else runExpert();
}
function selectedXYZ(t, w) {
  return [0, 1, 2].map((j) => w[0] * t[j] + w[1] * t[j + 3] + w[2] * t[j + 6]);
}
function pickPoint(e) {
  if (
    !orbitProjection ||
    (!report?.comparison && !report?.cad_only) ||
    report?.scan_representation === 'stl_sampled_surface' ||
    report?.mesh_invalid_for_distance ||
    orbitLayer === 'scan'
  )
    return;
  if (expertPicks.length >= 100) {
    text('expertStatus', 'Не более 100 ручных точек.');
    return;
  }
  const canvas = el('orbitPlot'),
    rect = canvas.getBoundingClientRect(),
    x = ((e.clientX - rect.left) * canvas.width) / rect.width,
    y = ((e.clientY - rect.top) * canvas.height) / rect.height;
  const hit = pickProjectedTriangle(orbitProjection.projected, x, y);
  if (!hit) {
    text('expertStatus', 'Выберите область поверхности CAD.');
    return;
  }
  const xyz = selectedXYZ(orbitProjection.mesh[hit.index], hit.weights);
  if (expertPicks.some((p) => Math.hypot(...p.xyz.map((q, i) => q - xyz[i])) < 1e-6)) {
    text('expertStatus', 'Точка уже назначена.');
    return;
  }
  expertPicks.push({
    facet: report.mesh_preview_indices[hit.index],
    weights: hit.weights,
    xyz,
    uid: ++expertPointUid,
  });
  expertLabels.push('Точка ' + expertPointUid);
  expertPage = Math.ceil(expertPicks.length / 20);
  el('expertTableDetails').open = true;
  invalidateExpert();
  text(
    'expertStatus',
    'Добавлена точка ' +
      expertPicks.length +
      (report.cad_only ? '. Нажмите «Назначить точки».' : '. Нажмите «Рассчитать точки».')
  );
}
function removePoint(index) {
  expertPicks.splice(index, 1);
  expertLabels.splice(index, 1);
  invalidateExpert();
}
function showExpertRows() {
  const r = expertReport,
    manual = expertMode === 'manual',
    root = el('expertRows');
  root.replaceChildren();
  el('expertStats').replaceChildren();
  el('expertResults').hidden = !((manual && expertPicks.length) || r);
  el('expertExport').disabled = !r?.rows?.length || !!report?.cad_only;
  el('expertApply').hidden = !report?.cad_only;
  el('expertApply').disabled = !r?.rows?.length || !!criteriaFrozen;
  el('expertSitesExport').disabled = report?.cad_only
    ? !r?.rows?.length
    : !((manual && expertPicks.length) || r?.rows?.length);
  if ((r && r.unique_sites != null) || (manual && expertPicks.length)) {
    const chips =
      r?.unique_sites != null
        ? r.cad_only
          ? [
              [fmt(r.unique_sites) + ' назначено', ''],
              ['Не проверены', ''],
            ]
          : [
              [fmt(r.unique_sites) + ' точек', ''],
              [fmt(r.detected) + ' найдены', 'good'],
              [fmt(r.missing) + ' не найдены', 'bad'],
              [fmt(r.borderline) + ' на границе', ''],
            ]
        : [
            [fmt(expertPicks.length) + ' назначено', ''],
            ['Ожидают расчета', ''],
          ];
    for (const [v, cls] of chips) {
      let e = document.createElement('span');
      e.className = 'expert-chip ' + cls;
      e.textContent = v;
      el('expertStats').append(e);
    }
  }
  let rows = manual
    ? expertPicks.map((p, i) => ({ xyz: p.xyz, ...r?.rows?.[i], id: i + 1 }))
    : (r?.rows ?? []);
  const view = expertPageView(rows, expertFilter, expertPage, 20);
  expertPage = view.page;
  el('expertFilter').value = view.filter;
  el('expertPrevPage').disabled = view.page <= 1;
  el('expertNextPage').disabled = view.page >= view.pages;
  text(
    'expertPageLabel',
    view.matched
      ? fmt(view.first) +
          '–' +
          fmt(view.last) +
          ' из ' +
          fmt(view.matched) +
          ' · стр. ' +
          view.page +
          ' / ' +
          view.pages
      : view.total
        ? 'Нет точек для этого фильтра'
        : 'Точки еще не назначены'
  );
  text('expertTableSummary', 'Список точек · ' + fmt(view.total));
  if (!view.rows.length) {
    let tr = document.createElement('tr'),
      td = document.createElement('td');
    td.colSpan = 5;
    td.textContent = view.total ? 'Нет точек для выбранного фильтра.' : 'Точки еще не назначены.';
    tr.append(td);
    root.append(tr);
  }
  for (const { row: p, index: i } of view.rows) {
    let tr = document.createElement('tr');
    let name = document.createElement('td');
    if (manual) {
      let input = document.createElement('input');
      input.value = expertLabels[i] ?? 'Точка ' + (i + 1);
      input.maxLength = 80;
      input.setAttribute('aria-label', 'Название точки ' + (expertPicks[i]?.uid ?? i + 1));
      const uid = expertPicks[i]?.uid;
      input.addEventListener('input', () => {
        const j = expertPicks.findIndex((q) => q.uid === uid);
        if (j < 0) return;
        expertLabels[j] = input.value;
        if (report?.expert_study) report.expert_study.labels = expertLabels.slice();
      });
      name.append(input);
    } else name.textContent = 'A' + (i + 1);
    tr.append(name);
    const td = (value, cls) => {
      let c = document.createElement('td');
      c.textContent = value;
      if (cls) c.className = cls;
      tr.append(c);
      return c;
    };
    td(p.xyz.map(fmt).join(' / '));
    td(
      p.distance_mm == null
        ? p.status === 'missing'
          ? '> ' + fmt(r.threshold_mm) + ' мм'
          : '—'
        : fmt(p.distance_mm) + ' мм'
    );
    td(
      p.status === 'observed'
        ? 'Найдена'
        : p.status === 'missing'
          ? 'Не найдена'
          : p.status === 'boundary'
            ? 'На границе'
            : 'Не проверена',
      p.status
    );
    const a = td('');
    if (manual) {
      let b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Удалить';
      b.setAttribute('aria-label', 'Удалить точку ' + (expertPicks[i]?.uid ?? i + 1));
      const uid = expertPicks[i]?.uid;
      b.addEventListener('click', () => {
        const j = expertPicks.findIndex((q) => q.uid === uid);
        if (j >= 0) {
          removePoint(j);
          el('expertTableSummary').focus?.();
        }
      });
      a.append(b);
    }
    root.append(tr);
  }
}
el('expertFilter').addEventListener('change', () => {
  expertFilter = el('expertFilter').value;
  expertPage = 1;
  showExpertRows();
});
el('expertPrevPage').onclick = () => {
  expertPage--;
  showExpertRows();
};
el('expertNextPage').onclick = () => {
  expertPage++;
  showExpertRows();
};
function expertDone(r, serial) {
  if (serial !== expertSerial || !report) return;
  expertWorker = null;
  expertReport = r;
  report.expert_study = { ...r, labels: expertMode === 'manual' ? expertLabels.slice() : null };
  text(
    'expertStatus',
    r.unique_sites == null
      ? 'Расчёт недоступен: ' + r.reason
      : r.cad_only
        ? 'Назначено ' +
          fmt(r.unique_sites) +
          ' контрольных точек. Привяжите их к заданию для проверки работы.'
        : 'Проверено ' + fmt(r.unique_sites) + ' контрольных точек.'
  );
  refreshExpert();
  showExpertRows();
  drawOrbit();
}
async function runExpert() {
  if (
    (!report?.comparison && !report?.cad_only) ||
    !lastInput ||
    report?.scan_representation === 'stl_sampled_surface' ||
    report?.mesh_invalid_for_distance
  )
    return;
  cancelExpert();
  expertReport = null;
  expertPage = 1;
  expertFilter = 'all';
  delete report.expert_study;
  showExpertRows();
  drawOrbit();
  const serial = expertSerial,
    radius = decimalValue(el('expertRadius')),
    count = Number(el('expertCount').value);
  if (!(radius >= 1e-9 && radius <= 1e9) || (expertMode === 'manual' && !expertPicks.length)) {
    text('expertStatus', 'Укажите радиус и контрольные точки.');
    refreshExpert();
    return;
  }
  const data = {
    ...lastInput,
    expert: {
      mode: expertMode,
      count,
      radius,
      picks: expertPicks.map((p) => ({ facet: p.facet, weights: p.weights })),
    },
  };
  text('expertStatus', report.cad_only ? 'Назначение контрольных точек…' : 'Расчёт контрольных точек…');
  el('expertRun').disabled = true;
  try {
    const w = createAnalysisWorker();
    expertWorker = w;
    w.onmessage = (e) => {
      if (serial !== expertSerial) return;
      w.terminate();
      if (e.data.error) {
        expertWorker = null;
        text('expertStatus', e.data.error);
        refreshExpert();
      } else expertDone(e.data.report, serial);
    };
    w.onerror = (e) => {
      e.preventDefault();
      if (serial !== expertSerial) return;
      w.terminate();
      expertWorker = null;
      expertFallback(data, serial);
    };
    w.postMessage(data);
  } catch (e) {
    expertFallback(data, serial);
  }
}
async function expertFallback(data, serial) {
  await new Promise((r) => setTimeout(r, 25));
  if (serial !== expertSerial) return;
  try {
    if (
      !data.demo &&
      ((data.scan?.byteLength ?? 0) > 16 * 1024 * 1024 || (data.mesh?.byteLength ?? 0) > 8 * 1024 * 1024)
    )
      throw Error('Для большого скана нужен фоновый вычислитель.');
    expertDone(await analyzeSubmission(data), serial);
  } catch (e) {
    if (serial === expertSerial) {
      text('expertStatus', e.message);
      refreshExpert();
    }
  }
}
el('expertAuto').onclick = () => changeExpertMode('auto');
el('expertManual').onclick = () => changeExpertMode('manual');
el('expertRun').onclick = runExpert;
el('expertUndo').onclick = () => {
  if (expertPicks.length) removePoint(expertPicks.length - 1);
};
el('expertClear').onclick = () => {
  expertPicks = [];
  expertLabels = [];
  invalidateExpert();
};
el('expertCount').addEventListener('change', () => {
  invalidateExpert();
  if (expertMode === 'auto') runExpert();
});
el('expertRadius').addEventListener('change', invalidateExpert);
el('expertExport').onclick = () => {
  if (!expertReport?.rows?.length || report?.cad_only) return;
  const csv = [
    'id,label,x_mm,y_mm,z_mm,nearest_within_radius_mm,status,radius_mm,facet',
    ...expertReport.rows.map((r, i) =>
      [
        i + 1,
        '"' +
          String(expertMode === 'manual' ? expertLabels[i] : 'A' + (i + 1))
            .replace(/^[=+@\-\t\r]/, (m) => "'" + m)
            .replace(/"/g, '""') +
          '"',
        ...r.xyz,
        r.distance_mm ?? '',
        r.status,
        expertReport.threshold_mm,
        r.facet,
      ].join(',')
    ),
  ].join('\n');
  const u = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })),
    a = document.createElement('a');
  a.href = u;
  a.download = 'reverse-lab-control-points.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
};

const metricSpecs = getCriteriaMetrics();
function draftID() {
  let id;
  do {
    id = 'C' + ++criteriaId;
  } while (criteriaDraft.some((rule) => rule.id === id));
  return id;
}
function blankRule(metric = 'rms') {
  return {
    id: draftID(),
    label: metricSpecs[metric].label,
    metric,
    limit: metric === 'point_count' ? 1000 : metricSpecs[metric].unit === '%' ? 80 : 1,
    weight: 25,
    critical: false,
    distance_threshold_mm: 1,
    radius_mm: decimalValue(el('radius')) || 3,
    ...(metricSpecs[metric].surface
      ? { surface_method: 'bidirectional-surface-sampling-v1', surface_samples: 4096 }
      : {}),
  };
}
function isRubricBusy() {
  return !!criteriaFrozen || criteriaPending > 0;
}
function criteriaMsg(m) {
  text('criteriaStatus', m);
}
function syncCriteriaSum() {
  let sum = criteriaDraft.reduce((n, r) => n + (Number(r.weight) || 0), 0);
  text('criteriaSum', 'Вес: ' + sum + ' / 100');
  el('criteriaSum').className = sum === 100 ? '' : 'invalid';
}
function renderCriteriaDraft() {
  const locked = !!criteriaFrozen,
    root = el('criteriaRows');
  root.replaceChildren();
  el('criteriaName').disabled = locked;
  el('includeSites').disabled = locked;
  el('sitesRadius').disabled = locked;
  el('criteriaMeshScale').disabled = locked;
  el('criteriaRefScale').disabled = locked;
  for (const id of [
    'criteriaBind',
    'criteriaExample',
    'criteriaSurfaceExample',
    'criteriaImport',
    'packageImport',
    'criteriaAdd',
    'criteriaFreeze',
  ])
    el(id).disabled = locked;
  el('criteriaUnlock').hidden = !locked;
  el('criteriaFreeze').hidden = locked;
  el('criteriaRerun').hidden = !locked || !selected('scan');
  el('packageExport').disabled = !locked;
  if (report?.cad_only) el('expertApply').disabled = locked || !expertReport?.rows?.length;
  el('criteriaLockState').className = 'criteria-state' + (locked ? ' locked' : '');
  text('criteriaLockState', locked ? 'Зафиксировано' : 'Черновик');
  const make = (cap, child) => {
    let l = document.createElement('label'),
      t = document.createElement('span');
    t.textContent = cap;
    l.append(t, child);
    return l;
  };
  for (let i = 0; i < criteriaDraft.length; i++) {
    const r = criteriaDraft[i],
      spec = metricSpecs[r.metric],
      row = document.createElement('div');
    row.className = 'criteria-rule';
    function input(key, type = 'text') {
      let x = document.createElement('input');
      x.type = 'text';
      x.value = r[key] ?? '';
      x.disabled = locked;
      if (type === 'number') {
        x.inputMode = key === 'weight' ? 'numeric' : 'decimal';
        x.autocomplete = 'off';
        x.dataset.ruleNumber = key;
      } else x.maxLength = 120;
      x.setAttribute('aria-label', key + ' ' + (i + 1));
      x.addEventListener('input', () => {
        r[key] = type === 'number' ? (x.value.trim() === '' ? null : decimalValue(x)) : x.value;
        syncCriteriaSum();
      });
      return x;
    }
    let label = input('label'),
      sel = document.createElement('select');
    sel.disabled = locked;
    sel.setAttribute('aria-label', 'Метрика критерия ' + (i + 1));
    for (const [label, match] of [
      ['Облако и контрольные точки', (s) => !s.surface],
      ['STL · работа → эталон', (s) => s.path === 'source_to_reference'],
      ['STL · эталон → работа', (s) => s.path === 'reference_to_source'],
    ]) {
      let group = document.createElement('optgroup');
      group.label = label;
      for (const [v, spec] of Object.entries(metricSpecs).filter(([, s]) => match(s))) {
        let opt = document.createElement('option');
        opt.value = v;
        opt.textContent = spec.surface
          ? (spec.path === 'source_to_reference' ? 'Работа → CAD' : 'CAD → работа') +
            ' · ' +
            { rms: 'RMS', p95: 'P95', max: 'Макс.', within: 'В допуске' }[spec.field]
          : spec.label;
        opt.title = spec.label;
        group.append(opt);
      }
      sel.append(group);
    }
    sel.value = r.metric;
    sel.addEventListener('change', () => {
      r.metric = sel.value;
      r.label = metricSpecs[r.metric].label;
      r.limit = blankRule(r.metric).limit;
      if (metricSpecs[r.metric].surface) {
        r.surface_method = 'bidirectional-surface-sampling-v1';
        r.surface_samples = 4096;
      } else {
        delete r.surface_method;
        delete r.surface_samples;
      }
      if (metricSpecs[r.metric].reference) r.radius_mm = decimalValue(el('radius')) || 3;
      renderCriteriaDraft();
    });
    const lim = input('limit', 'number'),
      w = input('weight', 'number');
    row.append(
      make('Название', label),
      make('Метрика', sel),
      make((spec.op === 'max' ? '≤ ' : '≥ ') + spec.unit, lim),
      make('Вес', w)
    );
    if (spec.setting)
      row.append(
        make(spec.setting === 'radius_mm' ? 'Радиус, мм' : 'Порог, мм', input(spec.setting, 'number'))
      );
    else {
      let empty = document.createElement('span');
      row.append(empty);
    }
    let ck = document.createElement('input');
    ck.type = 'checkbox';
    ck.checked = r.critical;
    ck.disabled = locked;
    ck.addEventListener('change', () => (r.critical = ck.checked));
    let cl = document.createElement('label');
    cl.className = 'critical';
    cl.append(ck, document.createTextNode('Критический'));
    row.append(cl);
    if (!locked) {
      let b = document.createElement('button');
      b.type = 'button';
      b.className = 'remove';
      b.textContent = 'Удалить';
      b.addEventListener('click', () => {
        criteriaDraft.splice(i, 1);
        renderCriteriaDraft();
      });
      row.append(b);
    }
    root.append(row);
  }
  syncCriteriaSum();
}
function rubricDraft() {
  const linked = el('includeSites').checked
    ? {
        surface_sites: {
          reference_sha256: el('criteriaRef').value,
          reference_mm_per_unit: Number(el('criteriaRefScale').value),
          radius_mm: decimalValue(el('sitesRadius')),
        },
      }
    : {};
  return {
    ...linked,
    schema: 'reverse-lab-rubric-1',
    name: el('criteriaName').value,
    mesh_sha256: el('criteriaMesh').value || null,
    mesh_mm_per_unit: el('criteriaMeshScale').value ? Number(el('criteriaMeshScale').value) : null,
    rules: criteriaDraft.map((r) => ({
      ...r,
      ...(metricSpecs[r.metric].reference
        ? {
            reference_sha256: el('criteriaRef').value,
            reference_mm_per_unit: el('criteriaRefScale').value ? Number(el('criteriaRefScale').value) : null,
          }
        : {}),
    })),
  };
}
async function bindCriteria() {
  if (isRubricBusy()) return;
  const mesh = selected('mesh'),
    ref = selected('ref');
  if (!mesh && !ref) {
    el('criteriaMesh').value = '';
    el('criteriaRef').value = '';
    criteriaMsg('Выберите эталон CAD или контрольные точки.');
    return;
  }
  try {
    criteriaPending++;
    if ([mesh, ref].some((f) => f?.size > 67108864)) throw Error('Размер файла превышает 64 МБ.');
    const refScale = el('refScale').value,
      meshScale = el('meshScale').value;
    const hash = async (f) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())), (v) =>
        v.toString(16).padStart(2, '0')
      ).join('');
    const [meshHash, refHash] = await Promise.all([mesh ? hash(mesh) : '', ref ? hash(ref) : '']);
    if (
      selected('mesh') !== mesh ||
      selected('ref') !== ref ||
      el('meshScale').value !== meshScale ||
      el('refScale').value !== refScale
    )
      throw Error('Данные изменились во время привязки. Привяжите их заново.');
    el('criteriaMesh').value = meshHash;
    el('criteriaRef').value = refHash;
    el('criteriaMeshScale').value = mesh ? meshScale : '';
    el('criteriaRefScale').value = ref ? refScale : '';
    if (ref) el('sitesRadius').value = el('radius').value;
    criteriaMsg('Эталонные файлы привязаны к заданию по SHA-256.');
    return true;
  } catch (e) {
    criteriaMsg(e.message);
    return false;
  } finally {
    criteriaPending--;
  }
}
function setExampleRubric() {
  if (isRubricBusy()) return;
  el('includeSites').checked = false;
  el('criteriaName').value = 'Демонстрационное задание: скан и CAD';
  criteriaDraft = [
    { ...blankRule('rms'), limit: 1.5, weight: 30 },
    { ...blankRule('p95'), limit: 2, weight: 20 },
    {
      ...blankRule('within'),
      limit: 80,
      weight: 30,
      distance_threshold_mm: report?.comparison?.threshold_mm ?? 1,
    },
    { ...blankRule('max'), limit: 3, weight: 20, critical: true },
  ];
  renderCriteriaDraft();
  bindCriteria();
}
function setSurfaceRubric() {
  if (isRubricBusy()) return;
  el('includeSites').checked = !!selected('ref');
  el('criteriaName').value = 'Демонстрационное задание · две модели';
  const t = decimalValue(el('tol')) || 1;
  criteriaDraft = [
    { ...blankRule('surface_forward_rms'), limit: 1.5, weight: 25 },
    { ...blankRule('surface_forward_within'), limit: 80, weight: 25, distance_threshold_mm: t },
    { ...blankRule('surface_reverse_rms'), limit: 1.5, weight: 25 },
    {
      ...blankRule('surface_reverse_within'),
      limit: 80,
      weight: 25,
      distance_threshold_mm: t,
      critical: true,
    },
  ];
  renderCriteriaDraft();
  bindCriteria();
}
async function freezeCriteria() {
  if (isRubricBusy()) return;
  try {
    const config = normalizeCriteria(rubricDraft());
    criteriaPending++;
    const sha = await criteriaFingerprint(config);
    if (JSON.stringify(config) !== JSON.stringify(normalizeCriteria(rubricDraft())))
      throw Error('Критерии изменились. Повторите фиксацию.');
    el('batchAligned').checked = el('batchICP').checked = false;
    criteriaFrozen = { config, sha, freezeSeq: criteriaSeq };
    el('criteriaName').value = config.name;
    criteriaDraft = config.rules.map((r) => ({ ...r }));
    renderCriteriaDraft();
    criteriaMsg(
      'Зафиксировано. SHA-256: ' +
        sha +
        '. ' +
        (report && !report.cad_only
          ? 'Текущая проверка выполнена до фиксации; протокол носит демонстрационный характер. Перезапустите проверку.'
          : 'Готово к проверке новой работы.')
    );
    renderCriteriaOutcome();
  } catch (e) {
    criteriaMsg(e.message);
  } finally {
    criteriaPending = Math.max(0, criteriaPending - 1);
  }
}
function newRubric() {
  detachJury();
  el('batchAligned').checked = el('batchICP').checked = false;
  criteriaFrozen = null;
  criteriaMsg('Создан изменяемый черновик. Старый протокол не является новым заданием.');
  if (report) delete report.criteria_report;
  el('criteriaOutcome').hidden = true;
  desk?.summary();
  renderCriteriaDraft();
}
function renderCriteriaOutcome() {
  if (desk) queueMicrotask(() => desk.summary());
  el('criteriaOutcome').hidden = !criteriaFrozen || !report || report.cad_only;
  if (!criteriaFrozen || !report || report.cad_only) return;
  const result = evaluateCriteria(criteriaFrozen.config, report);
  result.rubric_sha256 = criteriaFrozen.sha;
  result.fixed_before_analysis = criteriaRunSeq > criteriaFrozen.freezeSeq;
  report.criteria_report = result;
  text('criteriaOutcomeName', result.rubric.name);
  text(
    'criteriaScore',
    (result.score === null ? result.score_interval.join('–') : result.score) +
      ' / 100' +
      (result.critical_region_evidence ? ' · выборка' : '')
  );
  let state = result.critical_fail
    ? 'Критический критерий не выполнен.'
    : result.unknown
      ? 'Есть критерии без достаточных данных. Требуется экспертная проверка.'
      : result.critical_region_evidence
        ? 'Баллы рассчитаны по выбранным метрикам поверхностей.'
        : 'Все критерии диагностически определены.';
  if (!result.fixed_before_analysis)
    state = 'Демонстрационный протокол: критерии зафиксированы после текущей проверки. ' + state;
  const sites = result.surface_sites_reason ? ' ' + result.surface_sites_reason : '';
  text(
    'criteriaDisposition',
    state +
      (result.registration_review ? (report.registration?.method==='datum_planes'?' Проверьте выбор баз.':' Проверьте совмещение ICP по базам.') : '') +
      sites +
      (result.critical_region_evidence
        ? ' Оценка выборки не подтверждает соответствие всей поверхности.'
        : '') +
      ' Итог утверждает эксперт.'
  );
  const root = el('criteriaOutcomeRows');
  root.replaceChildren();
  for (const r of result.rows) {
    let row = document.createElement('tr');
    let td = (v, cls) => {
      let cell = document.createElement('td');
      cell.textContent = v;
      if (cls) cell.className = cls;
      row.append(cell);
    };
    td(r.label + (r.critical ? ' ⚑' : ''));
    td((r.op === 'max' ? '≤ ' : '≥ ') + fmt(r.limit) + ' ' + r.unit);
    td(
      r.interval
        ? (r.interval[0] === r.interval[1] ? fmt(r.interval[0]) : r.interval.map(fmt).join('–')) +
            ' ' +
            r.unit
        : '—'
    );
    td(
      r.status === 'PASS' ? 'Выполнен' : r.status === 'FAIL' ? 'Не выполнен' : 'Не определён · ' + r.reason,
      r.status
    );
    td(
      r.points[0] === r.points[1]
        ? fmt(r.points[0]) + ' / ' + r.weight
        : r.points.join('–') + ' / ' + r.weight
    );
    root.append(row);
  }
  text(
    'criteriaHash',
    'SHA-256 задания: ' +
      criteriaFrozen.sha +
      '. ' +
      (result.fixed_before_analysis ? 'Зафиксировано до этого запуска.' : 'Фиксация после запуска.')
  );
}
function rubricDownload(obj, name) {
  const u = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })),
    a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
el('criteriaOpen').onclick = () => {
  desk?.show('criteria');
  el('criteriaCard').open = true;
  el('criteriaCard').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
};
el('criteriaBind').onclick = bindCriteria;
el('criteriaExample').onclick = setExampleRubric;
el('criteriaSurfaceExample').onclick = setSurfaceRubric;
el('criteriaAdd').onclick = () => {
  if (!isRubricBusy() && criteriaDraft.length < 20) {
    criteriaDraft.push(blankRule());
    renderCriteriaDraft();
  }
};
el('criteriaFreeze').onclick = freezeCriteria;
el('criteriaUnlock').onclick = newRubric;
el('criteriaExport').onclick = () => {
  try {
    rubricDownload(
      criteriaFrozen ? criteriaFrozen.config : normalizeCriteria(rubricDraft()),
      'reverse-lab-assignment.json'
    );
  } catch (e) {
    criteriaMsg(e.message);
  }
};
el('criteriaReportExport').onclick = () => {
  if (report?.criteria_report) rubricDownload(report.criteria_report, 'reverse-lab-assessment.json');
};
el('criteriaImport').addEventListener('change', async () => {
  if (isRubricBusy()) return;
  const f = el('criteriaImport').files?.[0];
  if (!f) return;
  try {
    criteriaPending++;
    if (f.size > 131072) throw Error('Файл задания больше 128 КБ');
    const c = normalizeCriteria(JSON.parse(await f.text()));
    criteriaDraft = c.rules.map((r) => ({ ...r }));
    el('criteriaName').value = c.name;
    el('criteriaMesh').value = c.mesh_sha256 ?? '';
    el('criteriaRef').value =
      c.surface_sites?.reference_sha256 ?? c.rules.find((r) => r.reference_sha256)?.reference_sha256 ?? '';
    el('includeSites').checked = !!c.surface_sites;
    el('sitesRadius').value = String(c.surface_sites?.radius_mm ?? 0.15);
    el('criteriaMeshScale').value = c.mesh_mm_per_unit == null ? '' : String(c.mesh_mm_per_unit);
    el('criteriaRefScale').value =
      c.surface_sites?.reference_mm_per_unit?.toString() ??
      c.rules.find((r) => r.reference_mm_per_unit)?.reference_mm_per_unit?.toString() ??
      '';
    criteriaId = Math.max(
      criteriaId,
      ...criteriaDraft.map((r) => (/^C\d{1,8}$/.test(r.id) ? Number(r.id.slice(1)) : 0))
    );
    renderCriteriaDraft();
    criteriaMsg('Задание импортировано как черновик. Проверьте критерии и зафиксируйте.');
  } catch (e) {
    criteriaMsg(e.message);
  } finally {
    criteriaPending--;
    el('criteriaImport').value = '';
  }
});
async function exportPackage() {
  if (!criteriaFrozen || criteriaPending) return;
  const frozen = criteriaFrozen,
    mesh = selected('mesh'),
    ref = selected('ref');
  try {
    criteriaPending++;
    const files = {};
    for (const [kind, f, needed, limit] of [
      ['mesh', mesh, !!frozen.config.mesh_sha256, 8 * 1048576],
      [
        'ref',
        ref,
        !!frozen.config.surface_sites || frozen.config.rules.some((r) => r.metric === 'coverage'),
        2 * 1048576,
      ],
    ]) {
      if (!needed) continue;
      if (!f || f.size > limit)
        throw Error(
          'Нужен связанный эталон в допустимом размере. Можно экспортировать только критерии JSON.'
        );
      files[kind] = { name: f.name, buffer: await f.arrayBuffer() };
    }
    const bundle = await makeAssignmentPackage(frozen.config, frozen.sha, files);
    if (criteriaFrozen !== frozen) throw Error('Задание изменено во время экспорта');
    rubricDownload(bundle, 'reverse-lab-package.json');
    criteriaMsg('Пакет задания сохранён. Только критерии и связанные эталоны; без скана участника.');
  } catch (e) {
    criteriaMsg(e.message);
  } finally {
    criteriaPending--;
  }
}
async function importPackage(f) {
  if (isRubricBusy() || !f) return false;
  const gen = generation;
  try {
    criteriaPending++;
    if (f.size > 16 * 1048576) throw Error('Пакет больше 16 МБ');
    const p = await readAssignmentPackage(await f.text());
    if (gen !== generation) throw Error('Файлы изменились во время импорта; повторите импорт');
    const next = {};
    for (const [kind, entry] of Object.entries(p.files)) next[kind] = new File([entry.buffer], entry.name);
    // Commit only after every hash, file and criterion was verified.
    stop();
    clearReport();
    clearExample();
    for (const id of fileIds) el(id).value = '';
    builtIn = next;
    el('regFile').value = '';
    el('regTol').value = '0.1';
    el('regOptions').open = false;
    el('scale').value = '';
    el('aligned').checked = false;
    const c = p.config;
    criteriaDraft = c.rules.map((r) => ({ ...r }));
    el('criteriaName').value = c.name;
    el('criteriaMesh').value = c.mesh_sha256 ?? '';
    el('criteriaRef').value =
      c.surface_sites?.reference_sha256 ?? c.rules.find((r) => r.reference_sha256)?.reference_sha256 ?? '';
    el('includeSites').checked = !!c.surface_sites;
    el('sitesRadius').value = String(c.surface_sites?.radius_mm ?? 0.15);
    el('criteriaMeshScale').value = c.mesh_mm_per_unit == null ? '' : String(c.mesh_mm_per_unit);
    el('criteriaRefScale').value =
      c.surface_sites?.reference_mm_per_unit?.toString() ??
      c.rules.find((r) => r.reference_mm_per_unit)?.reference_mm_per_unit?.toString() ??
      '';
    el('meshScale').value = next.mesh ? String(p.files.mesh.scale) : '';
    el('refScale').value = next.ref ? String(p.files.ref.scale) : '';
    const thresholds = [
        ...new Set(
          c.rules
            .filter((r) => metricSpecs[r.metric].setting === 'distance_threshold_mm')
            .map((r) => r.distance_threshold_mm)
        ),
      ],
      radii = [...new Set(c.rules.filter((r) => r.metric === 'coverage').map((r) => r.radius_mm))];
    el('tol').value = String(thresholds[0] ?? 0.15);
    el('radius').value = String(c.surface_sites?.radius_mm ?? radii[0] ?? 0.15);
    criteriaId = Math.max(
      criteriaId,
      ...criteriaDraft.map((r) => (/^C\d{1,8}$/.test(r.id) ? Number(r.id.slice(1)) : 0))
    );
    renderCriteriaDraft();
    syncFiles();
    state();
    currentStep('files');
    criteriaMsg(
      'Пакет проверен по SHA-256. Эталоны и черновик восстановлены; скан участника очищен. Проверьте критерии и зафиксируйте задание снова.' +
        (thresholds.length > 1 || radii.length > 1
          ? ' В задании несколько порогов или радиусов: текущая проверка учитывает только выбранные значения; несовпадающие критерии остаются неопределёнными.'
          : '')
    );
    return true;
  } catch (e) {
    criteriaMsg(e.message);
    return false;
  } finally {
    criteriaPending--;
    el('packageImport').value = '';
  }
}
el('packageExport').onclick = exportPackage;
el('packageImport').addEventListener('change', () => importPackage(el('packageImport').files?.[0]));
renderCriteriaDraft();

el('expertSitesExport').onclick = () => {
  const points = report?.cad_only
    ? expertReport?.rows?.map((p) => p.xyz)
    : expertMode === 'manual'
      ? expertPicks.map((p) => p.xyz)
      : expertReport?.rows?.map((p) => p.xyz);
  if (!points?.length) return;
  const csv = 'x,y,z\n' + points.map((p) => p.join(',')).join('\n') + '\n',
    u = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })),
    a = document.createElement('a');
  a.href = u;
  a.download = 'reverse-lab-reference-sites-mm.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
};

el('showExpertMarkers').addEventListener('change', drawOrbit);

el('expertApply').onclick = async () => {
  batchReviewFile = null;
  if (!report?.cad_only || !expertReport?.cad_only || !expertReport.rows?.length || isRubricBusy()) {
    text(
      'expertStatus',
      criteriaFrozen ? 'Задание уже зафиксировано. Создайте новый черновик.' : 'Сначала рассчитайте точки.'
    );
    return;
  }
  const current = report,
    points = expertReport.rows.map((p) => p.xyz),
    radius = expertReport.threshold_mm;
  try {
    const csv = 'x,y,z\n' + points.map((p) => p.join(',')).join('\n') + '\n';
    const f = new File([csv], 'reverse-lab-reference-sites-mm.csv', { type: 'text/csv' });
    if (report !== current) return;
    el('ref').value = '';
    builtIn.ref = f;
    el('refScale').value = '1';
    el('radius').value = String(radius);
    syncFiles();
    const bound = await bindCriteria();
    if (report !== current) return;
    if (!bound) {
      text('expertStatus', 'Контрольный CSV подготовлен, но привязка к заданию не выполнена.');
      return;
    }
    text(
      'expertStatus',
      'CSV привязан. Для облака добавьте критерий наблюдаемости, для двух STL включите контрольные точки.'
    );
    desk?.show('criteria');
    el('criteriaCard').open = true;
    el('criteriaCard').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  } catch (e) {
    text('expertStatus', e.message);
  }
};

// Presentation never changes a measurement. Large arrays stay in the downloaded JSON only.
function surfaceMetadata(data) {
  if (!data) return null;
  const { source_samples, reference_samples, control_sites, ...meta } = data;
  if (control_sites) {
    const { rows, ...summary } = control_sites;
    meta.control_sites = summary;
  }
  return meta;
}

function arrangeResult(r) {
  const paired = !!r.surface_comparison?.reference_to_source;
  const sc = r.surface_comparison;
  el('geometryDetails').open = !!r.mesh_invalid_for_distance || !!(sc && !paired);
  el('scanPlotCard').hidden = paired || !!r.cad_only;
  if (typeof window !== 'undefined') {
    el(paired ? 'secondaryOrbit' : 'primaryOrbit').append(el('orbitCard'));
    if (paired) el('geometryMetrics').append(el('metrics'));
    else el('insight').after(el('metrics'));
  }
  const geometry = r.map_geometry;
  delete r.map_geometry;
  if (typeof renderInspection === 'function') renderInspection(r, geometry, createAnalysisWorker);
  if (typeof renderDistribution === 'function') renderDistribution(r);
  if (typeof renderFeatureCheck === 'function') renderFeatureCheck(r, geometry, createAnalysisWorker);
  if(typeof renderMetrology==='function'){
    const original=lastInput;
    const apply=original?.scan && !original.registration && !batchReviewFile && !isRubricBusy()
      ? (spec)=>applyDatumRegistration(original,r.input_label,spec) : null;
    renderMetrology(r,geometry,createAnalysisWorker,apply,!!original?.previousMode,pendingMetroTab,()=>desk?.markEdited());
    pendingMetroTab=null;
  }
  if (typeof renderMeasurements === 'function') renderMeasurements(r.measurements);
  el('toMap').hidden = !paired;
  el('toDims').hidden = !r.measurements?.rows?.length;
  el('inspectionNav').hidden = !paired && el('toDims').hidden;
  el('toReview').onclick = () => (el('reviewPanel').open = true);
  const cadInfo = el('cadInfo');
  cadInfo.replaceChildren();
  cadInfo.hidden = !(r.work_cad || r.cad);
  for (const [label, cad] of [
    ['Работа', r.work_cad],
    ['Эталон', r.cad],
  ]) {
    if (!cad) continue;
    const line = document.createElement('p');
    line.textContent =
      label +
      ' · STEP' +
      ' · ' +
      cad.size_mm.map(fmt).join(' × ') +
      ' мм · граней ' +
      fmt(cad.faces) +
      ' · плоских ' +
      fmt(cad.planes) +
      ' · цилиндрических ' +
      fmt(cad.cylinders) +
      ' · радиусы, мм ' +
      (cad.radii_mm?.slice(0, 12).map(fmt).join(' / ') || '—');
    cadInfo.append(line);
  }
  if (r.work_cad || r.cad) {
    const note = document.createElement('small');
    const chord = Math.max(r.work_cad?.chord_mm ?? 0, r.cad?.chord_mm ?? 0);
    note.textContent =
      'Расстояния по триангуляции. Заданный допуск хорды ' +
      fmt(chord) +
      ' мм. Единицы STEP приведены к мм.' +
      (r.comparison?.threshold_mm <= 2 * chord
        ? ' Порог близок к погрешности триангуляции. Проверьте в САПР.'
        : '');
    cadInfo.append(note);
  }
  renderControls(sc?.control_sites);
  if (paired) {
    const count = fmt(sc.sample_count_per_direction);
    const title = exampleReady || r.source?.type?.startsWith('synthetic_') ? '' : r.input_label + ' · ';
    text(
      'name',
      title + 'Порог ' + fmt(r.comparison.threshold_mm) + ' мм · по ' + count + ' точек на каждой сетке'
    );
  }
  text('sourceName', r.source?.dataset ?? (r.cad_only ? 'Подготовка эталона' : ''));
  text('sourceFiles', r.input_label ?? '');
  const src = r.source ?? {};
  text(
    'printData',
    [
      new Date(r.generated_at).toLocaleString('ru-RU'),
      r.input_label,
      src.scan_sha256 ? 'SHA-256 работы ' + src.scan_sha256 : '',
      src.mesh_sha256 ? 'SHA-256 эталона ' + src.mesh_sha256 : '',
      src.reference_sha256 ? 'SHA-256 точек ' + src.reference_sha256 : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
  el('reviewPanel').hidden = !!r.cad_only;
  if (batchReviewFile && selected('scan') === batchReviewFile && !r.cad_only) {
    const id = batchReviewFile.name.split('.')[0];
    el('reviewCode').value = id;
    updateReview();
    el('returnBatch').hidden = false;
    el('returnBatch').textContent = 'К ведомости · ' + id;
    if (desk) el('quickJury').dispatchEvent(new CustomEvent('reverse-lab-open-judge', { detail: { id } }));
    el('returnBatch').onclick = () => {
      desk?.show('batch');
      if (desk)
        el('quickJury').dispatchEvent(new CustomEvent('reverse-lab-return-judge', { detail: { id } }));
      el('criteriaCard').open = el('batchPanel').open = true;
      (el('jury-' + id) || el('contest')).scrollIntoView({ block: 'center' });
      el('jury-' + id)
        ?.querySelector('select')
        ?.focus({ preventScroll: true });
    };
  }
}
function renderControls(sites) {
  const box = el('controlSummary');
  box.hidden = !sites;
  if (!sites) return;
  const flagged = sites.outside + sites.off_reference;
  box.classList.toggle('attention', flagged > 0);
  const worst = sites.rows
    .filter((row) => row.status === 'outside')
    .sort((a, b) => b.source_mm - a.source_mm)[0];
  let message = 'В допуске ' + fmt(sites.within) + ' из ' + fmt(sites.count) + '.';
  if (worst)
    message +=
      ' Точка №' +
      worst.id +
      ' находится в ' +
      preciseDistance(worst.source_mm) +
      ' мм от работы при пороге ' +
      fmt(sites.threshold_mm) +
      ' мм.';
  if (sites.off_reference)
    message += ' Вне радиуса CAD — ' + fmt(sites.off_reference) + '. Проверьте координаты и единицы.';
  text('controlMessage', message + ' Баллы выборки считаются отдельно.');
  text(
    'controlNote',
    'Если точка дальше ' +
      fmt(sites.reference_radius_mm) +
      ' мм от CAD, вывод по работе не делается. Сравнение точек не подтверждает качество всей прилегающей поверхности.'
  );
  el('controlDetails').open = flagged > 0 && sites.count <= 5;
  const labels = { outside: 'Вне допуска', within: 'В допуске', off_reference: 'Вне радиуса CAD' };
  const order = { outside: 0, off_reference: 1, within: 2 };
  const rows = sites.rows
    .slice()
    .sort((a, b) => order[a.status] - order[b.status] || b.source_mm - a.source_mm);
  el('controlRows').replaceChildren(
    ...rows.map((p) => {
      const tr = document.createElement('tr');
      const ref = document.createElement('td'),
        jump = document.createElement('button');
      jump.type = 'button';
      jump.dataset.site = String(p.id);
      jump.textContent = '№' + p.id;
      jump.setAttribute('aria-label', 'Показать на карте точку ' + p.id);
      ref.append(jump);
      tr.append(ref);
      for (const v of [
        p.xyz.map(fmt).join(' / '),
        preciseDistance(p.reference_mm),
        preciseDistance(p.source_mm),
        labels[p.status],
      ]) {
        const td = document.createElement('td');
        td.textContent = v;
        tr.append(td);
      }
      tr.className = p.status;
      return tr;
    })
  );
}
el('controlCsv').onclick = () => {
  const sites = report?.surface_comparison?.control_sites;
  if (!sites) return;
  const csv =
    [
      'id,x_mm,y_mm,z_mm,reference_mm,source_mm,threshold_mm,reference_radius_mm,status',
      ...sites.rows.map((p) =>
        [
          p.id,
          ...p.xyz,
          p.reference_mm,
          p.source_mm,
          sites.threshold_mm,
          sites.reference_radius_mm,
          p.status,
        ].join(',')
      ),
    ].join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'reverse-lab-stl-sites.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// Human notes are local to the individual analysis and never modify the rubric.
function resetReview() {
  for (const id of ['reviewCode', 'reviewDecision', 'reviewNote']) el(id).value = '';
  el('reviewPanel').open = false;
  text('printReview', '');
}
function updateReview() {
  if (!report || report.cad_only) return;
  const decision = el('reviewDecision');
  const review = {
    work_code: el('reviewCode').value.trim(),
    decision: decision.value || null,
    comment: el('reviewNote').value.trim(),
  };
  if (!review.work_code && !review.decision && !review.comment) {
    delete report.expert_review;
    text('printReview', '');
    return;
  }
  report.expert_review = review;
  text(
    'printReview',
    ['Заключение эксперта', review.work_code, decision.selectedOptions[0].textContent, review.comment]
      .filter(Boolean)
      .join('\n')
  );
}
for (const id of ['reviewCode', 'reviewDecision', 'reviewNote'])
  el(id).addEventListener('input', updateReview);

// Reproduce an unsampled 0.5 mm² tab with real STL and CSV inputs.
function tabDemo() {
  clearExample();
  stop();
  clearReport();
  for (const id of [...fileIds, 'regFile']) el(id).value = '';
  function toSTL(name, triangles) {
    const buf = new ArrayBuffer(84 + 50 * triangles.length),
      view = new DataView(buf);
    view.setUint32(80, triangles.length, true);
    triangles.forEach((face, i) => face.forEach((x, k) => view.setFloat32(96 + 50 * i + 4 * k, x, true)));
    return new File([buf], name);
  }
  const panel = [
    [0, 0, 0, 1, 0, 0, 0, 100, 0],
    [1, 0, 0, 100, 0, 0, 100, 100, 0],
    [1, 0, 0, 100, 100, 0, 0, 100, 0],
  ];
  const tab = [1, 0, 0, 0, 0, 0, 0.5, -1, 0];
  builtIn = {
    scan: toSTL('tab-panel.stl', panel),
    mesh: toSTL('tab-reference.stl', [...panel, tab]),
    ref: new File(['x,y,z\n0.5,-1,0\n10,20,0\n40,30,0\n'], 'tab-sites.csv'),
  };
  el('scale').value = el('meshScale').value = el('refScale').value = '1';
  el('tol').value = '0.15';
  el('radius').value = '0.05';
  el('aligned').checked = true;
  syncFiles();
  desk?.markSamples(Object.values(builtIn));
  markExample('tinyDemo');
  el('run').onclick();
}
function markExample(id) {
  for (const b of document.querySelectorAll('button.example')) b.setAttribute('aria-pressed', String(b.id === id));
}
function closeNavigation() {
  document.querySelector('.shell').classList.remove('show-examples');
  el('examplesToggle').setAttribute('aria-expanded', 'false');
}
el('tinyDemo').onclick = tabDemo;
el('batchOpen').onclick = () => {
  desk?.show('batch');
  el('criteriaCard').open = true;
  el('batchPanel').open = true;
  if (desk) el('batchPanel').dispatchEvent(new Event('reverse-lab-batch-open'));
  el('batchPanel').scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
};
// Standalone training URL. A fresh tab uses only the public fixture,
// freezes the example rubric and runs the same queue as uploaded entries.
let useTrainingFiles;
async function contestDemo() {
  const gen = generation;
  try {
    busy('Готовлю учебную серию…');
    const mesh = await exampleFile('./example/icp-cad.stl');
    const reference = await mesh.arrayBuffer();
    if (gen !== generation) return;
    const queue = [];
    for (const [i, factor] of [1.01, 1.002, 1.025, 0.999].entries()) {
      const buf = reference.slice(0),
        d = new DataView(buf);
      for (let f = 0; f < d.getUint32(80, true); f++)
        for (let v = 0; v < 3; v++) {
          const index = 84 + 50 * f + 12 + 12 * v + 8;
          d.setFloat32(index, d.getFloat32(index, true) * factor, true);
        }
      queue.push(new File([buf], 'training-' + (i + 1) + '.stl'));
    }
    builtIn = { mesh };
    el('meshScale').value = '1';
    el('tol').value = '0.15';
    syncFiles();
    el('criteriaName').value = 'Учебная серия · кронштейн';
    criteriaDraft = [
      'surface_forward_rms',
      'surface_forward_within',
      'surface_reverse_rms',
      'surface_reverse_within',
    ].map((metric) => ({
      ...blankRule(metric),
      limit: metric.endsWith('_rms') ? 0.12 : 96,
      distance_threshold_mm: 0.15,
    }));
    renderCriteriaDraft();
    if (!(await bindCriteria()) || gen !== generation) throw Error('Не удалось привязать учебную модель.');
    await freezeCriteria();
    if (gen !== generation) return;
    if (!criteriaFrozen) throw Error('Проверьте критерии.');
    stop();
    state();
    if (assignFiles(el('batchFiles'), queue)) el('batchFiles').dispatchEvent(new Event('change'));
    else useTrainingFiles(queue);
    el('batchScale').value = '1';
    el('batchAligned').checked = true;
    el('trainingSeries').hidden = false;
    el('batchOpen').onclick();
    await el('batchStart').onclick();
  } catch (e) {
    if (gen === generation) {
      stop();
      state(e.message, 'warn');
    }
  }
}
if (typeof window !== 'undefined') {
  let restore = [];
  window.addEventListener('beforeprint', () => {
    if (el('start').dataset.view === 'batch' && !document.body.classList.contains('printing-contest')) {
      el('juryPrint')?.dispatchEvent(new Event('reverse-lab-print'));
    }
    restore = Array.from(
      document.querySelectorAll('#geometryDetails:not([open]),#criteriaOutcome details:not([open])')
    );
    for (const node of restore) node.open = true;
  });
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-contest');
    for (const node of restore) node.open = false;
    restore = [];
  });
  document.addEventListener('click', (event) => {
    if (event.target.closest('#navigation a,#navigation button,.menu-shade')) closeNavigation();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && el('examplesToggle').getAttribute('aria-expanded') === 'true') {
      closeNavigation();
      el('examplesToggle').focus();
    }
  });
  document.querySelector('a[href="#methods"]').addEventListener('click', () => (el('methods').open = true));
  for (const card of document.querySelectorAll('.file-card')) {
    const input = el(card.dataset.file);
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      card.classList.add('drag');
    });
    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget)) card.classList.remove('drag');
    });
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag');
      const files = e.dataTransfer.files;
      if (
        files.length !== 1 ||
        !input.accept.split(',').some((ext) => files[0].name.toLowerCase().endsWith(ext))
      ) {
        state('Перетащите один файл подходящего формата (' + input.accept + ').', 'warn');
        return;
      }
      input.files = files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  for (const id of ['demo', 'masked', 'regDemo', 'surfaceDemo', 'large']) {
    const runExample = el(id).onclick;
    el(id).onclick = () => {
      for (const field of [...fileIds, 'regFile']) el(field).value = '';
      runExample();
      markExample(id);
    };
  }
  useTrainingFiles = mountBatch({
    getContext: () => ({
      frozen: criteriaFrozen,
      mesh: selected('mesh'),
      ref: selected('ref'),
      meshScale: Number(el('meshScale').value),
      refScale: Number(el('refScale').value),
      tol: decimalValue(el('tol')),
      radius: decimalValue(el('radius')),
    }),
    onReset() {
      detachJury();
    },
    inspect(file, ctx, series, id, reuse) {
      if (desk?.guardInspection(id, () => this.inspect(file, ctx, series, id, reuse))) return;
      clearExample();
      stop();
      clearReport();
      for (const field of fileIds) el(field).value = '';
      const format = file.name.split('.').at(-1).toLowerCase();
      builtIn = {
        scan: new File([file], id + '.' + format),
        mesh: ctx.mesh,
        ref: series.reference_sha256 ? ctx.ref : null,
      };
      el('scale').value = String(series.scan_mm_per_unit);
      el('meshScale').value = String(series.mesh_mm_per_unit);
      el('refScale').value = String(series.reference_mm_per_unit ?? '');
      el('tol').value = String(series.distance_threshold_mm);
      el('radius').value = String(series.radius_mm ?? 0.15);
      el('regFile').value = '';
      el('icp').checked = series.alignment === 'icp_requires_review';
      el('aligned').checked = !el('icp').checked;
      syncFiles();
      batchReviewFile = builtIn.scan;
      desk?.opening();
      el('run').onclick(true, false, reuse);
      if (!desk) el('status').scrollIntoView({ block: 'center' });
    },
    createWorker: createAnalysisWorker,
    evaluateCriteria,
    analyzeSubmission,
    criteriaFingerprint,
  });
  desk = mountDesk({
    selected,
    pickedWithoutTransfer,
    getReport: () => report,
    changeInput,
    closeNavigation,
    decimalValue,
  });
  mountJurySheet({getReport:()=>report,closeNavigation});
  mountPrintUX({ getReport: () => report });
  mountVerdictTools({ getReport: () => report });
  mountWorkbench({ desk, selected, getReport: () => report, applyPair, decimalValue, canSetDatums:()=>!isRubricBusy() });
  mountRubricUX({ draft: rubricDraft, validate: normalizeCriteria, selected, decimalValue });
  const demoLink = new URL(location.href);
  demoLink.search = '?start=contest';
  demoLink.hash = '';
  el('contestLink').href = demoLink.href;
  demoLink.search = '?start=empty';
  el('cleanContest').href = demoLink.href;
  const initial = new URLSearchParams(location.search).get('start');
  if (['datums','sections','signed','control'].includes(initial)){
    pendingMetroTab=initial;
    loadRealExample(initial==='datums'?'icp':initial==='control'?'giga':'step');
  }
  else if (initial === 'contest') contestDemo();
  else if (initial === 'tab') tabDemo();
  else if (Object.hasOwn(examplesData, initial)) loadRealExample(initial);
}
