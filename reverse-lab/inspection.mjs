import { heatPoint } from './heatmap.mjs?v=230';
// The same section is used inline and in the native dialog. It keeps its
// camera, selected point, map worker and listeners when it changes parents.
function inspectionTools(root, get) {
  if (get('Expand')) return;
  root.classList.add('ins-workspace');
  const icon = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
  function action(id, label, path, caption = '') {
    const button = document.createElement('button');
    button.id = 'ins' + id;
    button.type = 'button';
    button.title = label;
    button.setAttribute(['Locate','Spot'].includes(id) ? 'aria-description' : 'aria-label', label);
    button.innerHTML = icon(path) + (caption ? '<span>' + caption + '</span>' : '');
    return button;
  }
  const expand = action(
    'Expand',
    'Развернуть карту (F)',
    'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
    'Развернуть'
  );
  expand.setAttribute('aria-haspopup', 'dialog');
  expand.setAttribute('aria-expanded', 'false');
  const head = root.querySelector('.ins-head');
  const exports = document.createElement('div');
  exports.className = 'ins-files';
  const save = get('Save'),
    csv = get('CSV');
  save.setAttribute('aria-label', 'Сохранить текущий вид в PNG');
  csv.setAttribute('aria-label', 'Скачать обе выборки в CSV');
  save.innerHTML = icon('M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0') + '<span>PNG</span>';
  csv.innerHTML = icon('M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5') + '<span>CSV</span>';
  exports.append(save, csv);
  head.append(exports, expand);
  const strip = document.createElement('div');
  strip.id = 'insAreas';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Просмотр наибольших отклонений двух выборок');
  const lead = action(
    'Locate',
    'Приблизить максимум обеих выборок',
    'M2 12h5m10 0h5M12 2v5m0 10v5M12 4a8 8 0 1 1-0.01 0M12 11a1 1 0 1 1-.01 0',
    'К максимуму'
  );
  const detail = document.createElement('span');
  detail.id = 'insAreaDetail';
  const restore = action(
    'AreaBack',
    'Вернуть вид до просмотра участков',
    'M3 11l5-5M3 11l5 5M3 11h11a5 5 0 0 1 0 10h-2',
    'Вернуть вид'
  );
  const pager = document.createElement('div');
  pager.id = 'insAreaPager';
  const prev = action('AreaPrev', 'Предыдущий участок ([)', 'M15 5l-7 7 7 7');
  const next = action('AreaNext', 'Следующий участок (])', 'M9 5l7 7-7 7');
  const index = document.createElement('span');
  index.id = 'insAreaIndex';
  index.setAttribute('role', 'status');
  pager.append(prev, index, next);
  strip.append(lead, restore, detail, pager);
  head.after(strip);
  const moves = document.createElement('div');
  moves.className = 'ins-tools';
  moves.setAttribute('role', 'group');
  moves.setAttribute('aria-label', 'Управление моделью');
  moves.append(
    action('Rotate', 'Вращать модель', 'M4 8a9 9 0 1 1-.7 6M4 3v5h5M12 9v6m-3-3h6'),
    action(
      'Pan',
      'Перемещать модель (Shift и перетаскивание)',
      'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4'
    ),
    action(
      'Flip',
      'Посмотреть с обратной стороны',
      'M4 12c0-6 16-6 16 0M4 12l-2-3M4 12l3-2M4 14c1 5 16 5 16-2M20 12l2 3M20 12l-3 2M12 2v3M12 19v3'
    )
  );
  get('Minus').parentElement.before(moves);
  const viewport = document.createElement('div');
  viewport.className = 'ins-stage';
  const tip = document.createElement('span');
  tip.id = 'insTip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  const canvas = get('Canvas');
  canvas.before(viewport);
  const divider = document.createElement('div');
  divider.id = 'insDivider';
  divider.hidden = true;
  divider.setAttribute('role', 'slider');
  divider.setAttribute('aria-label', 'Граница между работой и CAD');
  divider.setAttribute('aria-valuemin', '5');
  divider.setAttribute('aria-valuemax', '95');
  divider.tabIndex = 0;
  divider.innerHTML = icon('M9 8l-4 4 4 4M15 8l4 4-4 4');
  viewport.append(canvas, tip, divider);
  canvas.setAttribute(
    'aria-label',
    'Карта отклонений. Стрелки вращают, Shift и стрелки перемещают модель. Клавиши плюс и минус меняют масштаб. Home сбрасывает вид, F разворачивает карту.'
  );
  canvas.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home F C [ ]');
  const help = action(
    'Help',
    'Как управлять картой',
    'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 4.5 2.6C12.3 12.3 12 13 12 14M12 17h.01'
  );
  help.setAttribute('aria-controls', 'insKeys');
  const keys = document.createElement('div');
  keys.id = 'insKeys';
  keys.hidden = true;
  keys.innerHTML =
    '<strong>Управление картой</strong><dl><div><dt>Поворот</dt><dd>Перетаскивание или стрелки</dd></div><div><dt>Сдвиг</dt><dd>Два пальца, кнопка сдвига или Shift и стрелки</dd></div><div><dt>Масштаб</dt><dd>Щипок, + и − или колесо после нажатия на карту</dd></div><div><dt>Замер</dt><dd>Нажмите на поверхность</dd></div><div><dt>Точки</dt><dd>Page Up и Page Down</dd></div><div><dt>Участки</dt><dd>[ и ] переключают участки в обеих выборках</dd></div><div><dt>Вид</dt><dd>C для сравнения, Home для сброса, F для разворота, Esc для выхода</dd></div></dl>';
  const close = action('KeysClose', 'Закрыть подсказку', 'M5 5l14 14M19 5 5 19');
  keys.prepend(close);
  viewport.append(keys);
  const clear = action('ClearProbe', 'Снять замер', 'M5 5l14 14M19 5 5 19');
  clear.hidden = true;
  const caption = root.querySelector('.ins-caption');
  const pin = action(
    'Pin',
    'Добавить замер в отчёт',
    'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4zM9 10h6m-3-3v6',
    'В отчёт'
  );
  pin.hidden = true;
  const status = document.createElement('span');
  status.id = 'insOcclusion';
  status.hidden = true;
  status.setAttribute('role', 'status');
  caption.prepend(status);
  caption.append(pin, clear, help);
  const records = document.createElement('details');
  records.id = 'insRecords';
  records.hidden = true;
  records.innerHTML =
    '<summary id="insRecordsTitle"></summary><div id="insMarks"></div><p>Нажмите на замер, чтобы вернуться к точке. Значения относятся к видимому пикселю поверхности и не влияют на баллы. Сохраните JSON или PDF с картой до смены работы.</p>';
  root.append(records);
  for (const term of get('Coords').querySelectorAll('dt')) term.append(', мм');
  const point = root.querySelector('.ins-point');
  point.prepend(point.querySelector('[aria-live]'));
  const zoom = action(
    'Spot',
    'Приблизить выбранную точку на карте',
    'M20 11a9 9 0 1 1-18 0 9 9 0 0 1 18 0M18 18l4 4M11 7v8m-4-4h8',
    'К точке'
  );
  root.querySelector('.ins-rank').append(get('Max'), zoom);
  const outside = root.querySelector('.ins-outside');
  const limit = get('Limit');
  outside.querySelector('span').replaceChildren('Вне допуска ', limit);
  const key = document.createElement('div');
  key.className = 'ins-legend-head';
  key.innerHTML = '<span>Отклонение, мм</span><span>Точек</span>';
  get('Bands').before(key);
  const notice = root.querySelector('.ins-note .ins-help');
  notice.id = 'insResolution';
  notice.hidden = true;
  notice.classList.remove('ins-help');
  notice.textContent = '';
}

// Orthographic inspection of the two deterministic STL samples. Array indices
// are retained through filtering, projection and sorting for matching CSV IDs.
const inspectionBands = [
  ['≤ 0,5×', '#1773bd'],
  ['0,5–1×', '#0b9983'],
  ['1–1,5×', '#d88b0c'],
  ['1,5–2×', '#e54d32'],
  ['> 2×', '#ac1755'],
];

export function inspectionDistribution(points, threshold) {
  const count = inspectionBands.map(() => 0);
  const band = points.map(([, , , distance]) => {
    const k =
      distance <= threshold * 0.5
        ? 0
        : distance <= threshold
          ? 1
          : distance <= threshold * 1.5
            ? 2
            : distance <= threshold * 2
              ? 3
              : 4;
    count[k]++;
    return k;
  });
  const order = points.map((_, i) => i).sort((a, b) => points[b][3] - points[a][3] || a - b);
  return { count, band, order, excess: points.length - count[0] - count[1] };
}

export function inspectionCSV(data) {
  const lines = ['direction,sample_id,x_mm,y_mm,z_mm,distance_mm,threshold_mm,within_threshold'];
  for (const [direction, rows] of [
    ['source_to_reference', data.source_samples],
    ['reference_to_source', data.reference_samples],
  ]) {
    const threshold = data[direction].threshold_mm;
    rows.forEach((point, i) =>
      lines.push([direction, i + 1, ...point, threshold, Number(point[3] <= threshold)].join(','))
    );
  }
  return lines.join('\r\n') + '\r\n';
}

// Use a single ray through the sample for each candidate view. An opening
// can hide the wall of a bore even if its own facet faces the viewer.
// This is a camera heuristic only. The actual frame depth is checked again.
function inspectionSight(mesh, point, direction, epsilon) {
  const [x, y, z] = point,
    [u, v, w] = direction;
  let incidence = 0;
  for (let f = 0; f < mesh.length; f += 9) {
    const ax = mesh[f],
      ay = mesh[f + 1],
      az = mesh[f + 2],
      bx = mesh[f + 3] - ax,
      by = mesh[f + 4] - ay,
      bz = mesh[f + 5] - az,
      cx = mesh[f + 6] - ax,
      cy = mesh[f + 7] - ay,
      cz = mesh[f + 8] - az;
    const px = v * cz - w * cy,
      py = w * cx - u * cz,
      pz = u * cy - v * cx;
    const det = bx * px + by * py + bz * pz;
    if (det === 0) continue;
    const tx = x - ax,
      ty = y - ay,
      tz = z - az;
    const a = (tx * px + ty * py + tz * pz) / det;
    if (a < -1e-10 || a > 1 + 1e-10) continue;
    const qx = ty * bz - tz * by,
      qy = tz * bx - tx * bz,
      qz = tx * by - ty * bx;
    const b = (u * qx + v * qy + w * qz) / det;
    if (b < -1e-10 || a + b > 1 + 1e-10) continue;
    const t = (cx * qx + cy * qy + cz * qz) / det;
    if (t > epsilon) return 0;
    if (t < -epsilon) continue;
    const area = Math.hypot(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx);
    if (area > 0) incidence = Math.max(incidence, Math.abs(det) / area);
  }
  return incidence;
}
function inspectionSightline(mesh, point, extent) {
  if (!mesh) return null;
  let best = 0,
    view = null;
  for (const tilt of [0, 0.64, 0.24]) {
    for (const axis of [2, 1, 0])
      for (const sign of [1, -1]) {
        for (const angle of tilt === 0 ? [0] : [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
          const d = [0, 0, 0],
            n = Math.hypot(1, tilt);
          d[axis] = sign / n;
          d[(axis + 1) % 3] = (Math.cos(angle) * tilt) / n;
          d[(axis + 2) % 3] = (Math.sin(angle) * tilt) / n;
          const score = inspectionSight(mesh, point, d, extent * 1e-9);
          if (score <= best) continue;
          best = score;
          const [x, y, z] = d,
            r = Math.hypot(x, y);
          view = [r > 1e-9 ? Math.atan2(x, -y) : 0, Math.atan2(z, r)];
          if (score >= 0.9) return view;
        }
      }
    if (best >= 0.43) return view;
  }
  return view;
}

// Greedy non-maximum suppression in shared 3D coordinates avoids showing a
// run of neighbours from one defect. These are navigation aids, not defects.
function inspectionAreas(groups, radius) {
  const pool = [];
  groups.forEach((g, source) => {
    for (let rank = 0; rank < g.excess; rank++) {
      pool.push({ point: g.rows[g.order[rank]], rank, source });
    }
  });
  const result = [];
  pool.sort((a, b) => b.point[3] - a.point[3]);
  for (const area of pool) {
    const [x, y, z] = area.point;
    if (!result.some(({ point: p }) => (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2 < radius ** 2))
      result.push(area);
  }
  if (!result.length) {
    const source = Number(groups[1].rows[groups[1].order[0]][3] > groups[0].rows[groups[0].order[0]][3]);
    result.push({ point: groups[source].rows[groups[source].order[0]], source, rank: 0 });
  }
  return result;
}

let disposeInspection;
export function renderInspection(report, geometry, createWorker) {
  disposeInspection?.();
  disposeInspection = null;
  const root = document.getElementById('inspection');
  if (!root) return;
  const printProbes = document.getElementById('probePrint');
  if (printProbes) {
    printProbes.hidden = true;
    printProbes.replaceChildren();
  }
  const data = report?.surface_comparison;
  root.hidden = true;
  if (
    !data?.source_samples?.length ||
    !data.reference_samples?.length ||
    !data.source_to_reference ||
    !data.reference_to_source
  )
    return;
  root.hidden = false;
  const get = (name) => root.querySelector('#ins' + name);
  inspectionTools(root, get);
  const abort = new AbortController();
  const on = (target, type, fn, options) =>
    target.addEventListener(type, fn, { ...options, signal: abort.signal });
  const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
  const precise = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 6 });
  const format = (x) => (Math.abs(x) > 0 && Math.abs(x) < 0.001 ? precise.format(x) : number.format(x));
  const groups = [
    { rows: data.source_samples, limit: data.source_to_reference.threshold_mm, name: 'Работа → CAD' },
    { rows: data.reference_samples, limit: data.reference_to_source.threshold_mm, name: 'CAD → работа' },
  ];
  for (const group of groups) Object.assign(group, inspectionDistribution(group.rows, group.limit));
  const all = [...groups[0].rows, ...groups[1].rows];
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (const p of all)
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(low[i], p[i]);
      high[i] = Math.max(high[i], p[i]);
    }
  const center = low.map((x, i) => (x + high[i]) / 2);
  const spans = low.map((x, i) => high[i] - x);
  const shortest = spans.indexOf(Math.min(...spans));
  const initial = spans[shortest] < Math.max(...spans) * 0.03 ? ['YZ', 'XZ', 'XY'][shortest] : '3D';
  const views = {
    '3D': report.cad ? [-0.32, 1.05] : [2.1, 0.34],
    XY: [0, Math.PI / 2],
    XZ: [0, 0],
    YZ: [Math.PI / 2, 0],
  };
  const canvas = get('Canvas'),
    ctx = canvas.getContext('2d');
  const buttons = root.querySelectorAll('[data-ins-view]');
  let group,
    rank,
    visible,
    projected = [],
    showLabel = false;
  let site = null;
  get('Site').hidden = true;
  let yaw,
    pitch,
    scale = 1,
    dx = 0,
    dy = 0,
    frame = 0;
  let fit = 1,
    width = 0,
    height = 0;

  // One spatial stop per neighbourhood, ordered by absolute distance.
  const extentMM = Math.max(...spans, 1e-12);
  const areaGap = extentMM * 0.1;
  const stops = inspectionAreas(groups, areaGap);
  let beforeArea = null,
    areaAt = -1;
  const hasExcess = groups.some((g) => g.excess);
  const lead = get('Locate'),
    restore = get('AreaBack'),
    pager = get('AreaPager');
  const detail = get('AreaDetail');
  const guide = hasExcess
    ? 'Ориентиры в обеих выборках по убыванию отклонения. Между метками не менее ' +
      format(areaGap) +
      ' мм. Число дефектов определяет эксперт.'
    : 'Максимум двух выборок в допуске.';
  pager.title = guide;
  pager.setAttribute('role', 'group');
  pager.setAttribute('aria-label', guide);
  detail.title = guide;
  lead.title = 'Приблизить максимум двух выборок. ' + guide;
  function refreshAreas() {
    const active = !!beforeArea;
    const stop = stops[Math.max(0, areaAt)];
    lead.hidden = active;
    restore.hidden = !active;
    pager.hidden = !active || stops.length === 1;
    const g = groups[stop.source],
      delta = readDistance(stop.point[3], g.limit) + ' мм';
    lead.querySelector('span').textContent =
      (report.feature_inspection ? 'Пик выборки · ' : 'К максимуму · ') + delta;
    lead.setAttribute('aria-description', 'К максимуму двух выборок · ' + delta + ' · ' + g.name);
    detail.textContent = active
      ? 'Δ ' + delta + ' · ' + g.name
      : hasExcess
        ? g.name + ' · Меток вне допуска ' + stops.length
        : 'Обе выборки в допуске';
    detail.dataset.state = hasExcess ? 'outside' : 'within';
    get('AreaIndex').textContent = active ? 'Участок ' + (areaAt + 1) + ' из ' + stops.length : '';
    get('AreaPrev').disabled = areaAt <= 0;
    get('AreaNext').disabled = areaAt >= stops.length - 1;
  }
  on(window, 'reverse-lab-features', refreshAreas);
  function focusArea(index) {
    if (index < 0 || index >= stops.length || !width || !height) return;
    const stop = stops[index];
    if (!beforeArea)
      beforeArea = {
        yaw,
        pitch,
        scale,
        dx: dx / fit,
        dy: dy / fit,
        source: groups.indexOf(group),
        site,
        siteValue: get('SiteValue').textContent,
        probe: probe && { ...probe },
        face,
        split,
        divideAt,
        rank,
        excess: get('Excess').checked,
        showLabel,
        view: [...buttons].find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.insView,
      };
    help(false, false);
    areaAt = index;
    clearProbe();
    // Switching directions ordinarily resets to the first ranked point.
    // Keep the original camera snapshot through that temporary selection.
    switchTo(stop.source, true);
    if (split) divide(stop.source ? 28 : 72);
    if (stop.sight === undefined)
      stop.sight = inspectionSightline(geometry?.[stop.source], stop.point, extentMM);
    [yaw, pitch] = stop.sight || views['3D'];
    for (const b of buttons) b.setAttribute('aria-pressed', 'false');
    dx = dy = 0;
    refit();
    scale = Math.min(8, Math.max(2.5, Math.min(width, height) / (3 * fit * areaGap)));
    select(stop.rank, true, true, true);
    refreshAreas();
    if (
      document.activeElement === document.body ||
      document.activeElement === lead ||
      document.activeElement?.disabled
    )
      canvas.focus({ preventScroll: true });
    const box = canvas.getBoundingClientRect();
    if (box.bottom > innerHeight - 60 || box.top < 80) canvas.scrollIntoView({ block: 'center' });
  }
  function restoreArea() {
    const prev = beforeArea;
    if (!prev) return;
    beforeArea = null;
    areaAt = -1;
    mode(prev.face, prev.split);
    divide(prev.divideAt);
    get('Excess').checked = prev.excess;
    switchTo(prev.source);
    yaw = prev.yaw;
    pitch = prev.pitch;
    scale = prev.scale;
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.insView === prev.view));
    refit();
    dx = prev.dx * fit;
    dy = prev.dy * fit;
    select(prev.rank, false, prev.showLabel);
    if (prev.site) {
      site = prev.site;
      get('SiteValue').textContent = prev.siteValue;
      get('Site').hidden = false;
    }
    if (prev.probe && (!prev.probe.id || marks.some((m) => m.id === prev.probe.id))) showProbe(prev.probe);
    refreshAreas();
    requestDraw();
    lead.focus({ preventScroll: true });
  }
  on(lead, 'click', () => focusArea(0));
  on(get('AreaNext'), 'click', () => focusArea(areaAt + 1));
  on(get('AreaPrev'), 'click', () => focusArea(areaAt - 1));
  on(restore, 'click', restoreArea);
  refreshAreas();
  // Screen horizontal, vertical (up), and depth toward the observer.
  function basis() {
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      a = Math.cos(pitch),
      b = Math.sin(pitch);
    return [
      [c, s, 0],
      [-s * b, c * b, a],
      [s * a, -c * a, b],
    ];
  }
  function extent(axis) {
    let edge = 0;
    for (const p of all) {
      const q = axis[0] * (p[0] - center[0]) + axis[1] * (p[1] - center[1]) + axis[2] * (p[2] - center[2]);
      edge = Math.max(edge, Math.abs(q));
    }
    return Math.max(2 * edge, 1e-12);
  }
  function setView(key) {
    [yaw, pitch] = views[key];
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.insView === key));
    scale = 1;
    dx = dy = 0;
    showLabel = false;
    refit();
  }
  let printing = false,
    restoreViewer = false;
  function refit() {
    if (printing) return;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const previous = fit;
    const resized = width > 0;
    width = box.width;
    height = box.height;
    const pixelRatio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const [x, y] = basis();
    fit = Math.min((width - 42) / extent(x), (height - 42) / extent(y));
    if (resized && previous > 0) {
      dx *= fit / previous;
      dy *= fit / previous;
    }
    if (group) draw();
  }
  function requestDraw() {
    get('Save').disabled = true;
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  }
  // During rotation keep the interactive point view. Request one frame at a
  // time and discard obsolete responses after a move, zoom or direction change.
  let face = !!geometry,
    heatWorker,
    pendingKey,
    queued,
    painted,
    timer,
    errorText = '',
    probe;
  const layer = document.createElement('canvas');
  const oppositeLayer = document.createElement('canvas');
  const divider = get('Divider');
  let split = false,
    divideAt = 50;
  // Sliding the curtain composites two completed frames. It never recalculates
  // distances, changes the viewpoint, or substitutes one direction for the other.
  function divide(percent) {
    divideAt = Math.max(5, Math.min(95, Math.round(percent)));
    divider.style.left = divideAt + '%';
    divider.setAttribute('aria-valuenow', String(divideAt));
    divider.setAttribute('aria-valuetext', 'Работа ' + divideAt + ' %, CAD ' + (100 - divideAt) + ' %');
    if (probe && split && sideAt(probe.x) !== probe.source) clearProbe();
    if (split) requestDraw();
  }
  function sideAt(x) {
    return split ? Number(x >= (width * divideAt) / 100) : groups.indexOf(group);
  }
  function frameAt(x) {
    return split && sideAt(x) === 1 ? painted.other : painted;
  }
  function dragDivider(e) {
    const box = canvas.getBoundingClientRect();
    divide((100 * (e.clientX - box.left)) / box.width);
  }
  on(divider, 'pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    divider.setPointerCapture(e.pointerId);
    divider.focus({ preventScroll: true });
  });
  on(divider, 'pointermove', (e) => {
    if (divider.hasPointerCapture(e.pointerId)) dragDivider(e);
  });
  on(divider, 'dblclick', () => divide(50));
  on(divider, 'keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Home') divide(5);
    else if (e.key === 'End') divide(95);
    else if (e.key === 'Enter' || e.key === ' ') divide(50);
    else if (['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'].includes(e.key))
      divide(divideAt + (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1) * (e.shiftKey ? 10 : 2));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  divide(50);
  const palette = inspectionBands.map(([, color]) =>
    color
      .slice(1)
      .match(/../g)
      .map((h) => parseInt(h, 16))
  );
  // Move the existing view, including its canvas, to keep the camera and data intact.
  const viewer = document.createElement('dialog'),
    placeholder = document.createElement('div');
  viewer.id = 'insViewer';
  viewer.setAttribute('aria-labelledby', 'insTitle');
  document.body.append(viewer);
  const expand = get('Expand'),
    tip = get('Tip'),
    keys = get('Keys');
  function help(show, focus = true) {
    keys.hidden = !show;
    get('Help').setAttribute('aria-expanded', String(show));
    if (focus) (show ? get('KeysClose') : canvas).focus({ preventScroll: true });
  }
  function fullscreen(open, focus = true) {
    tip.hidden = true;
    help(false, false);
    expand.title = open ? 'Свернуть карту (Esc)' : 'Развернуть карту (F)';
    expand.setAttribute('aria-label', expand.title);
    expand.querySelector('span').textContent = open ? 'Свернуть' : 'Развернуть';
    expand
      .querySelector('path')
      .setAttribute(
        'd',
        open ? 'M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3' : 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6'
      );
    expand.setAttribute('aria-expanded', String(open));
    if (open) {
      placeholder.style.height = root.getBoundingClientRect().height + 'px';
      placeholder.style.margin = getComputedStyle(root).margin;
      root.before(placeholder);
      viewer.append(root);
      viewer.showModal();
      viewer.scrollTop = 0;
    } else {
      viewer.close();
      placeholder.replaceWith(root);
    }
    refit();
    if (focus) (open ? canvas : expand).focus({ preventScroll: true });
  }
  // Keep the last complete image during print layout. A resize would trigger
  // a new worker request and the report could capture the temporary point view.
  on(window, 'beforeprint', () => {
    printing = true;
    restoreViewer = viewer.open;
    if (restoreViewer) fullscreen(false, false);
  });
  on(window, 'afterprint', () => {
    printing = false;
    if (restoreViewer) fullscreen(true);
    else refit();
    restoreViewer = false;
  });
  on(expand, 'click', () => fullscreen(!viewer.open));
  on(viewer, 'cancel', (e) => {
    e.preventDefault();
    if (!keys.hidden) help(false);
    else fullscreen(false);
  });
  on(get('Help'), 'click', () => help(keys.hidden));
  on(get('KeysClose'), 'click', () => help(false));
  on(root, 'keydown', (e) => {
    if (
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.isComposing ||
      e.target.closest('input,textarea,select,[contenteditable]')
    )
      return;
    if (e.key === 'Escape' && !keys.hidden) help(false);
    else if (e.code === 'BracketRight' && !e.repeat) focusArea(areaAt + 1);
    else if (e.code === 'BracketLeft' && !e.repeat) focusArea(areaAt - 1);
    else if (e.code === 'KeyF' && !e.repeat) fullscreen(!viewer.open);
    else if (e.code === 'KeyC' && !e.repeat && geometry) mode(true, !split);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  help(false, false);
  let pan = false;
  function movement(value) {
    pan = value;
    get('Pan').setAttribute('aria-pressed', String(pan));
    get('Rotate').setAttribute('aria-pressed', String(!pan));
    canvas.dataset.pan = String(pan);
  }
  movement(false);
  on(get('Pan'), 'click', () => movement(true));
  on(get('Rotate'), 'click', () => movement(false));
  on(get('Flip'), 'click', () => {
    // Flip around the vertical screen axis, preserving the point at the centre.
    dx = -dx;
    rotate(Math.PI, -2 * pitch);
  });
  on(get('Spot'), 'click', () => {
    scale = Math.max(scale, 2.5);
    select(rank, true, true, true);
    canvas.scrollIntoView({ block: 'nearest' });
  });
  on(get('ClearProbe'), 'click', () => {
    clearProbe();
    requestDraw();
    canvas.focus({ preventScroll: true });
  });
  function clearProbe() {
    probe = null;
    get('ClearProbe').hidden = true;
    get('Pin').hidden = true;
    get('Probe').title = '';
    get('Probe').textContent =
      errorText || (face ? 'Нажмите на поверхность для замера' : 'Нажмите на точку для проверки');
    get('Probe').removeAttribute('data-state');
  }
  // A probe is tied to one pixel of one rendered surface. Keep its original
  // value and sampling pitch when the user revisits it in another viewport.
  const marks = [],
    maxMarks = 12;
  let nextMark = 1;
  get('Marks').replaceChildren();
  get('Records').hidden = true;
  get('Records').open = false;
  function refreshPin() {
    if (!probe) return;
    const duplicate = marks.some(
      (m) => m.source === probe.source && m.point.every((v, i) => v === probe.point[i])
    );
    const pin = get('Pin');
    pin.hidden = false;
    pin.disabled = duplicate || marks.length >= maxMarks;
    pin.querySelector('span').textContent = duplicate ? 'В отчёте' : pin.disabled ? 'Лимит 12' : 'В отчёт';
    pin.title = duplicate
      ? 'Этот замер уже добавлен'
      : pin.disabled
        ? 'Удалите один из замеров, чтобы добавить новый'
        : 'Добавить замер в отчёт';
    pin.setAttribute('aria-label', pin.title);
  }
  function showProbe(m) {
    probe = m;
    showLabel = false;
    get('ClearProbe').hidden = false;
    const label = get('Probe'),
      limit = groups[m.source].limit;
    label.dataset.state = m.value > limit ? 'outside' : 'within';
    label.textContent =
      (m.id ? 'Замер №' + m.id + ' · ' : '') +
      (split ? (m.source ? 'CAD · ' : 'Работа · ') : '') +
      'XYZ ' +
      m.point.map(format).join(' / ') +
      ' мм · Δ ' +
      readDistance(m.value, limit) +
      ' мм · ' +
      (m.value <= limit ? 'в допуске' : 'вне допуска');
    label.title = m.value + ' мм · Шаг ' + format(m.pitch_mm) + ' мм/пкс';
    refreshPin();
  }
  function revisit(m) {
    mode(true);
    get('Excess').checked = false;
    switchTo(m.source);
    yaw = m.yaw;
    pitch = m.pitch;
    scale = m.scale;
    dx = dy = 0;
    for (const b of buttons)
      b.setAttribute(
        'aria-pressed',
        String(views[b.dataset.insView]?.[0] === yaw && views[b.dataset.insView]?.[1] === pitch)
      );
    refit();
    const [u, v] = basis();
    const pos = (a) => a.reduce((s, n, i) => s + n * (m.point[i] - center[i]), 0) * fit * scale;
    dx = -pos(u);
    dy = pos(v);
    showProbe({ ...m });
    requestDraw();
    canvas.scrollIntoView({ block: 'center' });
    canvas.focus({ preventScroll: true });
  }
  function textNode(tag, text) {
    const t = document.createElement(tag);
    t.textContent = text;
    return t;
  }
  function updateMarks() {
    const host = get('Marks');
    get('Records').hidden = !marks.length;
    get('RecordsTitle').textContent = 'Замеры в отчёте · ' + marks.length + ' из ' + maxMarks;
    host.replaceChildren();
    printProbes.hidden = !marks.length;
    printProbes.replaceChildren();
    if (marks.length) {
      report.surface_probes = marks.map((m) => ({
        id: m.id,
        direction: m.source ? 'reference_to_source' : 'source_to_reference',
        xyz_mm: [...m.point],
        distance_mm: m.value,
        threshold_mm: groups[m.source].limit,
        pixel_pitch_mm: m.pitch_mm,
        within_threshold: m.value <= groups[m.source].limit,
        method: 'visible_surface_pixel',
      }));
      const table = document.createElement('table');
      const headers = table.createTHead().insertRow();
      for (const field of ['№', 'Направление', 'X / Y / Z, мм', 'Δ, мм', 'Порог, мм', 'Шаг, мм/пкс'])
        headers.append(textNode('th', field));
      const body = table.createTBody();
      printProbes.append(
        textNode('h3', 'Замеры на карте'),
        table,
        textNode(
          'p',
          'Координаты видимого пикселя поверхности в системе сравнения. Эти замеры не влияют на баллы.'
        )
      );
      for (const m of marks) {
        const { name, limit } = groups[m.source];
        const xyz = m.point.map(format).join(' / '),
          delta = readDistance(m.value, limit);
        const row = body.insertRow();
        for (const v of [m.id, name, xyz, delta, precise.format(limit), format(m.pitch_mm)])
          row.insertCell().textContent = v;
        const line = document.createElement('div'),
          jump = textNode('button', '№' + m.id + ' · ' + name),
          remove = textNode('button', '×');
        jump.type = remove.type = 'button';
        jump.dataset.revisit = m.id;
        jump.title = 'Вернуться к точке · шаг ' + format(m.pitch_mm) + ' мм/пкс';
        const value = textNode(
          'b',
          'Δ ' + delta + ' мм · ' + (m.value > limit ? 'вне допуска' : 'в допуске')
        );
        value.dataset.state = m.value > limit ? 'outside' : 'within';
        jump.append(textNode('span', 'XYZ ' + xyz + ' мм'), value);
        remove.dataset.remove = m.id;
        remove.title = 'Убрать замер №' + m.id + ' из отчёта';
        remove.setAttribute('aria-label', remove.title);
        line.append(jump, remove);
        host.append(line);
      }
    } else delete report.surface_probes;
    refreshPin();
    window.dispatchEvent(new CustomEvent('reverse-lab-probes'));
  }
  on(get('Pin'), 'click', () => {
    if (!probe || get('Pin').disabled) return;
    marks.push({ ...probe, id: nextMark++ });
    if (marks.length === 1) get('Records').open = true;
    updateMarks();
  });
  on(get('Marks'), 'click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const { revisit: id, remove } = button.dataset;
    const index = marks.findIndex((m) => m.id === Number(id || remove));
    if (index < 0) return;
    if (id) return revisit(marks[index]);
    if (probe?.id === marks[index].id) clearProbe();
    marks.splice(index, 1);
    updateMarks();
    (get('Records').hidden ? canvas : get('RecordsTitle')).focus({ preventScroll: true });
  });
  function pixelIndex(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return -1;
    const { view } = painted;
    return Math.floor((y / height) * view.height) * view.width + Math.floor((x / width) * view.width);
  }
  function hover(e) {
    tip.hidden = true;
    if (
      e.pointerType !== 'mouse' ||
      frame ||
      !face ||
      !painted ||
      painted.key !== queued?.key ||
      !keys.hidden
    )
      return;
    const rect = canvas.getBoundingClientRect(),
      x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    const value = frameAt(x).distance[pixelIndex(x, y)];
    if (!Number.isFinite(value)) return;
    tip.textContent =
      (split ? (sideAt(x) ? 'CAD · ' : 'Работа · ') : '') + 'Δ ' + readDistance(value) + ' мм';
    tip.dataset.state = value > group.limit ? 'outside' : 'within';
    tip.hidden = false;
    const px = x + tip.offsetWidth + 20 > width ? x - tip.offsetWidth - 12 : x + 14;
    tip.style.left = Math.max(2, px) + 'px';
    tip.style.top = (y < 44 ? y + 18 : y - 38) + 'px';
  }
  on(canvas, 'pointerleave', () => (tip.hidden = true));

  function mode(value, compare = false) {
    face = !!value;
    split = !!(geometry && face && compare);
    divider.hidden = true;
    canvas.dataset.display = face ? 'rendering' : 'points';
    get('Save').disabled = face;
    get('Compare').setAttribute('aria-pressed', String(split));
    if (split) {
      showLabel = false;
      divide(divideAt);
    }
    root.classList.toggle('comparing', split);
    clearProbe();
    tip.hidden = true;
    get('Modes').hidden = !geometry;
    get('Face').setAttribute('aria-pressed', String(face && !split));
    get('Dots').setAttribute('aria-pressed', String(!face));
    get('ModeNote').textContent = split
      ? 'Передвигайте границу между работой и CAD. Статистика относится к выбранному направлению. Обе стороны показаны в одном масштабе.'
      : face
        ? 'Цвет показывает расстояние до второй модели. Статистика и максимум рассчитаны по выборке.'
        : 'Точки выборки сгруппированы по расстоянию до второй модели.';
    requestDraw();
  }
  function failed(reason) {
    heatWorker?.terminate();
    heatWorker = pendingKey = queued = null;
    errorText = reason || 'Карта недоступна. Открыта выборка.';
    mode(false);
  }
  function submit() {
    if (!face || pendingKey || !queued || abort.signal.aborted) return;
    const { view, key } = queued;
    let meshes;
    if (!heatWorker) {
      try {
        heatWorker = createWorker();
      } catch {
        failed();
        return;
      }
      meshes = geometry;
      heatWorker.onerror = (e) => {
        e.preventDefault();
        failed();
      };
      heatWorker.onmessage = ({ data }) => {
        const { key, view } = pendingKey;
        pendingKey = null;
        // A costly intermediate frame can fail after a reset. Its error must
        // never switch a newer camera position from surface to sample mode.
        if (!face || queued?.key !== key) {
          submit();
          return;
        }
        if (data.error) {
          // Respect the worker's existing work limits. Retry the same physical
          // view once at half resolution, retaining the exact per-pixel query.
          if (
            !queued.reduced &&
            view.width * view.height > 100000 &&
            /^Слишком (сложная поверхность|много перекрывающихся граней)/.test(data.error)
          ) {
            queued.reduced = true;
            queued.view = {
              ...view,
              width: Math.ceil(view.width / 2),
              height: Math.ceil(view.height / 2),
              k: view.k / 2,
              cx: view.cx / 2,
              cy: view.cy / 2,
            };
            submit();
          } else failed(data.error);
          return;
        }
        layer.width = view.width;
        layer.height = view.height;
        layer.getContext('2d').putImageData(new ImageData(data.pixels, view.width, view.height), 0, 0);
        if (data.other) {
          oppositeLayer.width = view.width;
          oppositeLayer.height = view.height;
          oppositeLayer
            .getContext('2d')
            .putImageData(new ImageData(data.other.pixels, view.width, view.height), 0, 0);
        }
        painted = {
          other: data.other
            ? { distance: data.other.distance, depth: data.other.depth, count: data.other.count }
            : null,
          key,
          view,
          depth: data.depth,
          distance: data.distance,
          count: data.count,
          reduced: queued.reduced,
        };
        requestDraw();
      };
    }
    pendingKey = { key, view };
    heatWorker.postMessage({ heat: view, meshes });
  }
  function surface(axes, k, x0, y0) {
    if (!face) return false;
    const ratio = Math.min(1.5, Math.sqrt(600000 / (width * height)), window.devicePixelRatio || 1);
    const view = {
      axes,
      center,
      k: k * ratio,
      cx: x0 * ratio,
      cy: y0 * ratio,
      width: Math.max(1, Math.round(width * ratio)),
      height: Math.max(1, Math.round(height * ratio)),
      group: split ? 0 : groups.indexOf(group),
      split,
      limit: group.limit,
      onlyExcess: get('Excess').checked,
      colors: palette,
    };
    const key = JSON.stringify(view);
    if (probe) {
      if (probe.yaw !== yaw || probe.pitch !== pitch) clearProbe();
      else {
        const pos = (axis) => axis.reduce((sum, n, i) => sum + n * (probe.point[i] - center[i]), 0) * k;
        probe.x = x0 + pos(axes[0]);
        probe.y = y0 - pos(axes[1]);
        if (split && sideAt(probe.x) !== probe.source) clearProbe();
      }
    }
    if (queued?.key !== key) {
      tip.hidden = true;
      queued = { view, key };
      clearTimeout(timer);
      timer = setTimeout(submit, 75);
    }
    if (painted?.key !== key) return false;
    if (split) {
      // A transparent pixel on either side is empty. Never show the other
      // surface through a hole: these are disjoint clips, not overlaid layers.
      const edge = (width * divideAt) / 100;
      for (const [image, left, size] of [
        [layer, 0, edge],
        [oppositeLayer, edge, width - edge],
      ]) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, 0, size, height);
        ctx.clip();
        ctx.drawImage(image, 0, 0, width, height);
        ctx.restore();
      }
    } else ctx.drawImage(layer, 0, 0, width, height);
    return true;
  }
  on(get('Face'), 'click', () => {
    errorText = '';
    queued = null;
    mode(true);
  });
  on(get('Dots'), 'click', () => mode(false));
  on(get('Compare'), 'click', () => {
    errorText = '';
    mode(true, !split);
  });
  on(get('Save'), 'click', () => {
    const snap = document.createElement('canvas');
    const W = (snap.width = Math.max(960, canvas.width)),
      H = Math.round((W * height) / width);
    snap.height = H + 148;
    const c = snap.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, snap.height);
    c.drawImage(canvas, 0, 65, W, H);
    c.fillStyle = '#102942';
    c.font = '600 24px system-ui';
    c.fillText(
      'Reverse Lab   /   ' +
        (split ? 'Слева работа, справа CAD' : group.name) +
        '   ·   Порог ' +
        format(group.limit) +
        ' мм',
      24,
      39
    );
    c.font = '18px system-ui';
    inspectionBands.forEach(([label, color], i) => {
      const x = 24 + (i * (W - 48)) / 5;
      c.fillStyle = color;
      c.fillRect(x, H + 81, 24, 16);
      c.fillStyle = '#102942';
      c.fillText(label, x + 34, H + 97);
    });
    c.font = '16px system-ui';
    c.fillText(
      (split ? 'Статистика · ' + group.name : face ? 'Видимая поверхность' : 'Выборка') +
        '   ·   ' +
        (probe ? get('Probe').textContent : 'Вне порога в выборке ' + get('Count').textContent),
      24,
      H + 130,
      W - 48
    );
    const a = document.createElement('a');
    a.download = 'reverse-lab-' + (split ? 'comparison' : group === groups[0] ? 'work' : 'cad') + '.png';
    a.href = snap.toDataURL();
    a.click();
  });
  function draw() {
    if (printing || !width || !height) return;
    const [u, v, w] = basis(),
      k = fit * scale;
    const x0 = width / 2 + dx,
      y0 = height / 2 + dy;
    const index = group.order[rank];
    const radius = Math.max(1.7, Math.min(5, Math.min(width, height) * 0.009 * Math.sqrt(scale)));
    const half = Math.max(...spans, 1e-12);
    ctx.clearRect(0, 0, width, height);
    const paintedFace = surface([u, v, w], k, x0, y0);
    divider.hidden = !(split && paintedFace);
    const notice = get('Resolution');
    notice.hidden = !(paintedFace && painted.reduced);
    if (!notice.hidden)
      notice.textContent =
        'Разрешение карты снижено из-за сложности модели. Шаг сетки на экране ' +
        format(1 / painted.view.k) +
        ' мм.';
    get('Save').disabled = face && !paintedFace;
    canvas.dataset.display = paintedFace ? 'surface' : face ? 'rendering' : 'points';
    projected = [];
    let marker;
    for (let i = 0; i < visible; i++) {
      const id = group.order[i],
        p = group.rows[id];
      const x = p[0] - center[0],
        y = p[1] - center[1],
        z = p[2] - center[2];
      const a = x0 + k * (x * u[0] + y * u[1] + z * u[2]),
        b = y0 - k * (x * v[0] + y * v[1] + z * v[2]);
      if (a < -radius || a > width + radius || b < -radius || b > height + radius) continue;
      const q = { x: a, y: b, depth: x * w[0] + y * w[1] + z * w[2], id, rank: i };
      if (index === id) marker = q;
      projected.push(q);
    }
    if (!paintedFace) {
      projected.sort((a, b) => a.depth - b.depth);
      for (const p of projected) {
        const depth = Math.max(0, Math.min(1, 0.5 + p.depth / half));
        ctx.globalAlpha = 0.1 + 0.9 * Math.min(1, depth * 1.4) ** 2;
        ctx.fillStyle = inspectionBands[group.band[p.id]][1];
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius * (0.68 + 0.66 * depth), 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.font = '600 11px system-ui, sans-serif';
    function scaleBackdrop(x, y, w, h) {
      ctx.fillStyle = 'rgba(255,255,255,.82)';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 7);
      ctx.fill();
    }
    ctx.save();
    if (width < 320) {
      ctx.translate(0, height * 0.25);
      ctx.scale(0.75, 0.75);
    }
    const ax = 37,
      ay = height - 33;
    scaleBackdrop(6, height - 64, 62, 61);
    for (let i = 0; i < 3; i++) {
      if (Math.hypot(u[i], v[i]) < 0.15) continue;
      ctx.strokeStyle = ctx.fillStyle = ['#b52f44', '#087565', '#175dba'][i];
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + 18 * u[i], ay - 18 * v[i]);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText('XYZ'[i], ax + 26 * u[i], ay + 3 - 26 * v[i]);
    }
    ctx.restore();
    const units = 74 / k,
      power = 10 ** Math.floor(Math.log10(units));
    const step = (units >= 5 * power ? 5 : units >= 2 * power ? 2 : 1) * power;
    const edge = width - 15;
    scaleBackdrop(edge - Math.max(58, step * k) - 9, height - 42, Math.max(58, step * k) + 17, 37);
    ctx.strokeStyle = ctx.fillStyle = '#365570';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(edge - step * k, height - 20);
    ctx.lineTo(edge - step * k, height - 15);
    ctx.lineTo(edge, height - 15);
    ctx.lineTo(edge, height - 20);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(format(step) + ' мм', edge, height - 25);
    if (split && paintedFace) {
      const edge = (width * divideAt) / 100;
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(edge - 2, 0, 4, height);
      ctx.fillStyle = '#193d56';
      ctx.fillRect(edge - 0.8, 0, 1.6, height);
      ctx.font = '600 12px system-ui';
      ctx.textAlign = 'left';
      for (const [label, x] of [
        ['Работа', 10],
        ['CAD', width - 56],
      ]) {
        ctx.fillStyle = label === 'CAD' ? '#204f7e' : '#066657';
        ctx.beginPath();
        ctx.roundRect(x, 8, Math.ceil(ctx.measureText(label).width) + 18, 24, 6);
        ctx.fill();
        ctx.fillStyle = 'white';
        ctx.fillText(label, x + 9, 24);
      }
      ctx.restore();
    }
    const visibility = get('Occlusion');
    let warning = '';
    if (site) {
      // The selected CAD coordinate is distinct from the area samples and their rank.
      const offset = (axis) => axis.reduce((sum, n, i) => sum + n * (site.xyz[i] - center[i]), 0) * k;
      const x = x0 + offset(u),
        y = y0 - offset(v);
      ctx.beginPath();
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x + 10, y);
      ctx.lineTo(x, y + 10);
      ctx.lineTo(x - 10, y);
      ctx.closePath();
      ctx.fillStyle =
        site.status === 'within' ? '#087565' : site.status === 'outside' ? '#b02148' : '#9a5707';
      ctx.fill();
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#102942';
      ctx.textAlign = 'left';
      const label = site.shortLabel || site.label || 'К' + site.id,
        len = ctx.measureText(label).width + 14;
      const left = x + len + 14 > width ? x - len - 14 : x + 14;
      scaleBackdrop(left, y - 12, len, 24);
      ctx.fillStyle = '#102942';
      ctx.fillText(label, left + 7, y + 4);
    } else if (paintedFace && probe) {
      ctx.beginPath();
      ctx.arc(probe.x, probe.y, 7, 0, Math.PI * 2);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = '#102942';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (marker && (!paintedFace || showLabel)) {
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 9, 0, 2 * Math.PI);
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = '#102942';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 4, 0, 2 * Math.PI);
      ctx.fillStyle = inspectionBands[group.band[index]][1];
      ctx.fill();
      if (showLabel) {
        // A projected sample may lie behind the visible surface.
        const occluded =
          paintedFace &&
          (split && group === groups[1] ? painted.other : painted).depth[pixelIndex(marker.x, marker.y)] -
            marker.depth >
            2 / painted.view.k;
        const otherSide = paintedFace && split && sideAt(marker.x) !== groups.indexOf(group);
        const noPixel =
          paintedFace &&
          !Number.isFinite(
            (split && group === groups[1] ? painted.other : painted).depth[pixelIndex(marker.x, marker.y)]
          );
        if (otherSide) warning = 'Метка на другой стороне разделителя';
        else if (occluded) warning = 'Точка скрыта за поверхностью. Измените ракурс или включите «Точки».';
        else if (noPixel) warning = 'Точка не видна. Приблизьте участок или включите «Точки».';
        const label =
          '№' +
          (index + 1) +
          '  ·  ' +
          get('Distance').textContent +
          (otherSide
            ? group === groups[1]
              ? ' · точка CAD'
              : ' · точка работы'
            : occluded
              ? ' · за гранью'
              : noPixel
                ? ' · не видна'
                : '');
        const size = Math.min(width - 12, Math.ceil(ctx.measureText(label).width) + 18);
        const left = Math.max(6, Math.min(width - size - 6, marker.x - size / 2));
        const top = marker.y < 44 ? marker.y + 15 : marker.y - 39;
        ctx.fillStyle = '#102942';
        ctx.fillRect(left, top, size, 24);
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.fillText(label, left + size / 2, top + 16, size - 14);
      }
    }
    if (visibility.textContent !== warning) visibility.textContent = warning;
    visibility.hidden = !warning;
    get('Zoom').textContent = Math.round(scale * 100) + '%';
    get('Minus').disabled = scale <= 0.25;
    get('Plus').disabled = scale >= 12;
    get('Visible').textContent = face
      ? paintedFace
        ? split
          ? 'Сравнение'
          : painted.count
            ? 'Карта · ' + (group === groups[0] ? 'работа' : 'эталон')
            : 'Нет видимых точек'
        : 'Строим карту…'
      : (get('Excess').checked ? 'Превышения в кадре ' : 'В кадре ') +
        number.format(projected.length) +
        ' из ' +
        number.format(visible);
  }

  function adjustZoom(factor, x = 0, y = 0) {
    const next = Math.max(0.25, Math.min(12, scale * factor));
    dx = x - ((x - dx) * next) / scale;
    dy = y - ((y - dy) * next) / scale;
    scale = next;
    requestDraw();
  }
  function rotate(x, y) {
    yaw += x;
    pitch += y;
    for (const b of buttons) b.setAttribute('aria-pressed', 'false');
    requestDraw();
  }
  function readDistance(value, limit = group.limit) {
    const text = format(value);
    return value > limit && text === format(limit) ? '> ' + precise.format(limit) : text;
  }
  function select(index, focus = false, label = true, centre = false, keepArea = false) {
    site = null;
    if (probe) clearProbe();
    get('Site').hidden = true;
    showLabel = label;
    rank = Math.min(visible - 1, Math.max(0, index));
    if (!keepArea && beforeArea && (rank !== stops[areaAt].rank || group !== groups[stops[areaAt].source])) {
      beforeArea = null;
      areaAt = -1;
      refreshAreas();
    }
    const id = group.order[rank],
      point = group.rows[id];
    get('Order').textContent = number.format(rank + 1) + ' / ' + number.format(visible);
    get('Prev').disabled = rank <= 0;
    get('Next').disabled = rank >= visible - 1;
    get('Number').textContent = 'В выборке · №' + (id + 1);
    for (const [b, row] of [...get('Bands').children].entries()) {
      if (group.band[id] === b) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
    const outside = point[3] > group.limit;
    get('Distance').textContent = readDistance(point[3]) + ' мм';
    get('Distance').title = point[3].toString() + ' мм';
    get('Distance').style.color = outside ? '#b02148' : '#087565';
    for (let i = 0; i < 3; i++) {
      const cell = get('XYZ'[i]);
      cell.textContent = format(point[i]);
      cell.title = point[i].toString() + ' мм';
    }
    if (focus) {
      const [u, v] = basis();
      const pos = (a) => a.reduce((s, n, i) => s + n * (point[i] - center[i]), 0) * fit * scale;
      if (centre || Math.abs(dx + pos(u)) > width / 2 - 20 || Math.abs(dy - pos(v)) > height / 2 - 20) {
        dx = -pos(u);
        dy = pos(v);
      }
    }
    requestDraw();
  }
  function filter(keepArea = false) {
    visible = get('Excess').checked ? group.excess : group.rows.length;
    select(0, true, false, false, keepArea);
  }
  function switchTo(i, keepArea = false) {
    group = groups[i];
    get('Forward').setAttribute('aria-pressed', String(i === 0));
    get('Reverse').setAttribute('aria-pressed', String(i === 1));
    get('Limit').textContent = precise.format(group.limit) + ' мм';
    get('Percent').dataset.state = group.excess ? 'outside' : 'within';
    get('Percent').textContent =
      number.format(Math.round((group.excess * 10000) / group.rows.length) / 100) + ' %';
    get('Count').textContent = number.format(group.excess) + ' из ' + number.format(group.rows.length);
    get('Excess').disabled = !group.excess;
    if (!group.excess) get('Excess').checked = false;
    get('Context').textContent = i ? 'CAD → работа. Проверьте возможные пропуски.' : 'Работа → CAD.';
    get('Bands').setAttribute('role', 'group');
    get('Bands').replaceChildren(
      ...inspectionBands.map(([, color], b) => {
        const row = document.createElement('button'),
          total = document.createElement('b');
        const count = group.count[b];
        row.type = 'button';
        row.disabled = !count;
        row.dataset.band = String(b);
        const boundary = (j) => precise.format(group.limit * j * 0.5);
        const label =
          b === 0 ? '≤ ' + boundary(1) : b === 4 ? '> ' + boundary(4) : boundary(b) + '–' + boundary(b + 1);
        row.className = 'ins-band';
        row.title =
          (b ? '> ' + precise.format(group.limit * b * 0.5) : '≥ 0') +
          (b < 4 ? ' и ≤ ' + precise.format(group.limit * (b + 1) * 0.5) : '') +
          ' мм';
        if (count) row.title += ' · Максимум в диапазоне' + (b < 2 ? ' (показать все точки)' : '');
        row.setAttribute('aria-description', row.title + ', точек ' + count);
        row.style.setProperty('--tone', color);
        row.style.setProperty('--fraction', (100 * count) / group.rows.length + '%');
        total.textContent = number.format(count);
        row.append(document.createElement('i'), label, document.createElement('span'), total);
        return row;
      })
    );
    filter(keepArea);
  }
  on(get('Bands'), 'click', (e) => {
    const button = e.target.closest('button[data-band]');
    if (!button) return;
    const band = Number(button.dataset.band);
    const index = group.order.findIndex((id) => group.band[id] === band);
    if (index < 0) return;
    if (index >= visible) {
      get('Excess').checked = false;
      visible = group.rows.length;
    }
    select(index, true);
    canvas.scrollIntoView({ block: 'nearest' });
  });
  function pick(clientX, clientY) {
    const box = canvas.getBoundingClientRect(),
      x = clientX - box.left,
      y = clientY - box.top;
    if (face) {
      if (!painted || painted.key !== queued?.key || frame) return;
      const { view } = painted;
      const { depth, distance } = frameAt(x);
      const i = pixelIndex(x, y);
      if (Number.isFinite(distance[i])) {
        site = null;
        get('Site').hidden = true;
        tip.hidden = true;
        showProbe({
          x,
          y,
          yaw,
          pitch,
          scale,
          point: heatPoint(view, depth[i], i),
          source: sideAt(x),
          value: distance[i],
          pitch_mm: 1 / view.k,
        });
        requestDraw();
      } else if (probe) {
        clearProbe();
        requestDraw();
      }
      return;
    }
    let nearest,
      distance = 12;
    for (const q of projected) {
      const d = Math.hypot(q.x - x, q.y - y);
      if (d <= distance) {
        nearest = q;
        distance = d;
      }
    }
    if (nearest) select(nearest.rank);
    else {
      showLabel = false;
      requestDraw();
    }
  }

  const pointers = new Map();
  let dragged = false;
  on(canvas, 'pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    tip.hidden = true;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    dragged = pointers.size > 0;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  on(canvas, 'pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return hover(e);
    const x = e.clientX - prev[0],
      y = e.clientY - prev[1];
    if (!dragged && Math.hypot(x, y) < 4) return;
    dragged = true;
    if (pointers.size === 2) {
      const other = [...pointers.values()].find((p) => p !== prev);
      const old = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
      const next = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
      const box = canvas.getBoundingClientRect();
      if (old > 4 && next > 4)
        adjustZoom(
          next / old,
          (prev[0] + other[0] - width) / 2 - box.left,
          (prev[1] + other[1] - height) / 2 - box.top
        );
      dx += x / 2;
      dy += y / 2;
    } else if (pan || e.shiftKey) {
      dx += x;
      dy += y;
    } else rotate(-x * 0.01, y * 0.01);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    requestDraw();
  });
  on(canvas, 'pointerup', (e) => {
    if (pointers.delete(e.pointerId) && !dragged) pick(e.clientX, e.clientY);
  });
  for (const type of ['pointercancel', 'lostpointercapture'])
    on(canvas, type, (e) => pointers.delete(e.pointerId));
  on(
    canvas,
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey || (!viewer.open && document.activeElement !== canvas)) return;
      e.preventDefault();
      const box = canvas.getBoundingClientRect();
      adjustZoom(
        Math.exp(-e.deltaY * (e.deltaMode ? 0.035 : 0.0015)),
        e.clientX - box.left - width / 2,
        e.clientY - box.top - height / 2
      );
    },
    { passive: false }
  );
  on(canvas, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const move = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[
      e.key
    ];
    if (move && e.shiftKey) {
      dx += move[0] * 220;
      dy -= move[1] * 220;
      requestDraw();
    } else if (move) rotate(...move);
    else if (e.key === 'PageUp' || e.key === 'PageDown') select(rank + (e.key === 'PageUp' ? -1 : 1), true);
    else if (e.key === 'Escape' && !viewer.open && keys.hidden && probe) {
      clearProbe();
      requestDraw();
    } else if (e.key === 'Home') get('Reset').click();
    else if (['+', '=', '-'].includes(e.key)) adjustZoom(e.key === '-' ? 0.8 : 1.25);
    else return;
    e.preventDefault();
  });
  for (const b of buttons) on(b, 'click', () => setView(b.dataset.insView));
  on(get('Forward'), 'click', () => switchTo(0));
  on(get('Reverse'), 'click', () => switchTo(1));
  on(get('Excess'), 'change', () => filter());
  on(get('Max'), 'click', () => {
    select(0, true);
    canvas.scrollIntoView({ block: 'nearest' });
  });
  on(get('Next'), 'click', () => select(rank + 1, true));
  on(get('Prev'), 'click', () => select(rank - 1, true));
  on(get('Plus'), 'click', () => adjustZoom(1.25));
  on(get('Minus'), 'click', () => adjustZoom(0.8));
  on(get('Reset'), 'click', () => {
    site = null;
    beforeArea = null;
    areaAt = -1;
    refreshAreas();
    clearProbe();
    get('Site').hidden = true;
    divide(50);
    setView(initial);
  });
  on(get('ClearSite'), 'click', () => select(rank, true));
  on(window, 'reverse-lab-focus', ({ detail }) => {
    if (!detail?.center?.every(Number.isFinite) || !detail.normal?.every(Number.isFinite)) return;
    beforeArea = null;
    areaAt = -1;
    refreshAreas();
    if (geometry) mode(true);
    get('Excess').checked = false;
    const byMesh = Number.isInteger(detail.featureSource);
    if (byMesh) {
      get('Site').classList.remove('dimension-mode');
      document.getElementById('issueSteps').hidden = true;
      document.getElementById('backToDimension').hidden = true;
    }
    switchTo(detail.featureSource === 1 ? 1 : 0);
    const [nx, ny, nz] = detail.normal;
    const a = Math.hypot(nx, ny);
    yaw = a < 1e-8 ? 0 : Math.atan2(nx, -ny);
    pitch = Math.atan2(nz, a) * 0.88;
    for (const b of buttons) b.setAttribute('aria-pressed', 'false');
    dx = dy = 0;
    scale = 1;
    refit();
    const [u, v] = basis();
    scale = Math.min(12, Math.max(1, Math.min(width, height) / Math.max(1e-10, 4.2 * fit * detail.radius)));
    const pos = (axis) =>
      axis.reduce((sum, n, i) => sum + n * (detail.center[i] - center[i]), 0) * fit * scale;
    dx = -pos(u);
    dy = pos(v);
    site = { xyz: detail.center, label: detail.label, status: 'review' };
    if (byMesh) {
      site.shortLabel = 'Δ ' + format(detail.distance) + ' мм';
      site.status = detail.distance > group.limit ? 'outside' : 'within';
    }
    get('Site').hidden = false;
    get('SiteValue').textContent =
      detail.label +
      (byMesh ? ' · XYZ в мм ' : ' · центр в мм ') +
      site.xyz.map(format).join(' / ') +
      (byMesh ? '. Метка указывает точку сетки.' : '. Метка показывает положение элемента.');
    requestDraw();
    root.scrollIntoView({ block: 'start' });
    canvas.focus({ preventScroll: true });
  });
  const controls = document.getElementById('controlRows');
  if (controls && data.control_sites)
    on(controls, 'click', (e) => {
      const button = e.target.closest('button[data-site]');
      if (!button) return;
      site = data.control_sites.rows[Number(button.dataset.site) - 1];
      if (!site) return;
      beforeArea = null;
      areaAt = -1;
      refreshAreas();
      clearProbe();
      get('Site').hidden = false;
      get('SiteValue').textContent =
        'К' +
        site.id +
        ' · Точка эксперта · до CAD ' +
        format(site.reference_mm) +
        ' мм · до работы ' +
        format(site.source_mm) +
        ' мм. Статистика относится к выборке.';
      const [u, v] = basis();
      const pos = (axis) => axis.reduce((sum, n, i) => sum + n * (site.xyz[i] - center[i]), 0) * fit * scale;
      dx = -pos(u);
      dy = pos(v);
      requestDraw();
      root.scrollIntoView({ block: 'start' });
    });
  on(get('CSV'), 'click', () => {
    const url = URL.createObjectURL(new Blob([inspectionCSV(data)], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.download = 'reverse-lab-stl-samples.csv';
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refit) : null;
  observer?.observe(canvas);
  if (!observer) on(window, 'resize', refit);
  get('Excess').checked = false;
  mode(face);
  setView(initial);
  switchTo(!report.cad && data.reference_to_source.within < data.source_to_reference.within ? 1 : 0);
  disposeInspection = () => {
    if (viewer.open) fullscreen(false, false);
    root.classList.remove('comparing');
    divider.hidden = true;
    viewer.remove();
    abort.abort();
    clearTimeout(timer);
    heatWorker?.terminate();
    observer?.disconnect();
    cancelAnimationFrame(frame);
    ctx.clearRect(0, 0, width, height);
  };
}
