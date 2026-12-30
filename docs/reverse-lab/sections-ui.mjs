import { sectionFrame, sectionRange, sliceSection, sectionSnap, sectionXYZ } from './sections.mjs?v=230';

export function sectionEvidence(report) {
  const values = [];
  for (const s of report?.sections?.planes || []) {
    const [u, v, d] = s.axes;
    const prefix = 'Сечение ' + s.id + ' · ';
    const put = (name, value, unit = '') => values.push({ name: prefix + name, value: String(value), unit });
    put(
      'Плоскость',
      s.plane + ' · ' + d + ' = ' + s.offset_mm + ' мм · ' + (s.edited ? 'задана экспертом' : 'середина по умолчанию')
    );
    if (s.plane === 'UV') {
      put('Единичная нормаль', s.normal.join(' / '));
      put('Оси U и V', s.u.join(' / ') + ' и ' + s.v.join(' / '));
    }
    for (const [key, name] of [
      ['work', 'Работа'],
      ['cad', 'CAD'],
    ]) {
      const t = s[key];
      put(name, sectionContourName(t));
      if (t.span_mm[0] != null) put(name + ' · ' + u + ' × ' + v, t.span_mm.join(' × '), 'мм');
      if (t.area_mm2 != null) put(name + ' · площадь контуров', t.area_mm2, 'мм²');
    }
    for (const [i, m] of s.dimensions.entries()) {
      put('Размер ' + (i + 1), m.distance_mm, 'мм');
      put(
        'От и до · XYZ',
        m.points.map((p) => (p.layer === 'work' ? 'Работа' : 'CAD') + ' ' + p.xyz_mm.join(' / ')).join(' → '),
        'мм'
      );
    }
  }
  return values;
}

function sectionContourName(stats) {
  return {
    empty: 'Нет пересечения',
    touch: 'Касание',
    open: 'Открытых концов · ' + stats.open_vertices,
    ambiguous: 'Пересечение или ветвление линий',
    complex: 'Сложный контур · площадь не проверена',
    coplanar: 'По грани · контуров ' + stats.loops,
    closed: 'Контуров ' + stats.loops + ' · отверстий ' + stats.holes,
  }[stats.status];
}

export function renderSectionTools({ root, geometry, report, changed }) {
  root.replaceChildren();
  if (geometry?.length !== 2) return;
  const labels = ['Работа', 'CAD'];
  const names = ['А', 'Б'];
  const format = (x, places = 4) =>
    x == null
      ? '—'
      : Number(x.toFixed(places)).toLocaleString('ru-RU', { useGrouping: false, maximumFractionDigits: places });
  const edit = (x) => String(x).replace('.', ',');
  const parse = (text) => {
    const t = text.trim();
    return /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(t) ? Number(t.replace(',', '.')) : NaN;
  };
  const button = (id, text, title = text) => `<button type="button" id="sec${id}" title="${title}">${text}</button>`;
  root.innerHTML = `
  <div class="sec-head">
    <div class="sec-pair" role="group" aria-label="Активное сечение">${button('A', 'Сечение А')}${button('B', 'Сечение Б')}</div>
    <div class="sec-exports">${button('Svg', 'Чертёж SVG', 'Сохранить полное сечение с размерами')}${button('Csv', 'Линии CSV', 'Координаты обоих контуров и измерения в мм')}</div>
  </div>
  <div class="sec-fields">
    <label>Плоскость<select id="secPlane"><option>XY</option><option>XZ</option><option>YZ</option><option value="UV">По нормали</option></select></label>
    <label><span id="secOffsetLabel"></span><input id="secOffset" inputmode="decimal" autocomplete="off"></label>
    <label class="sec-slider"><input type="range" id="secSlider" aria-label="Положение сечения, мм"><span></span></label>
    ${button('Middle', 'Середина', 'Середина общего диапазона проекций')}
  </div>
  <div id="secCustom" hidden>
    ${['X', 'Y', 'Z'].map((axis, i) => `<label>Нормаль ${axis}<input id="secN${i}" inputmode="decimal" value="1"></label>`).join('')}
    ${button('Apply', 'Применить')}
    <small>Нормаль приводится к единичной длине. Расстояние d отсчитывается от начала координат со знаком.</small>
  </div>
  <p id="secError" role="alert"></p>
  <div class="sec-legend">
    <div class="sec-pair" role="group" aria-label="Показать контуры">${button('Both', 'Оба')}${button('Work', 'Работа')}${button('Cad', 'CAD')}</div>
    <div class="sec-zoom">${button('Reduce', '−', 'Уменьшить')}<output id="secZoom"></output>${button('Grow', '+', 'Увеличить')}${button('Fit', 'Вписать')}</div>
  </div>
  <div id="secView" tabindex="0" role="group" aria-label="Сечение в миллиметрах. Стрелки перемещают вид, плюс и минус меняют масштаб."></div>
  <div class="sec-measure">${button('Measure', 'Измерить', 'Выбрать две точки на линиях сечения')}<span id="secHint" role="status"></span></div>
  <div id="secMeasurements"></div>
  <div id="secMetrics"></div>
  <p id="secNotice"></p>
  <details class="sec-more"><summary>Как читать сечение и поставить размер</summary>
   <p>Плоскость общая для обеих сеток. По умолчанию А и Б проходят через середину диапазона. Координата задаёт положение вдоль перпендикулярной оси. Для наклонного сечения укажите три компоненты нормали и нажмите «Применить».</p>
   <p>Выберите слой и нажмите «Измерить». Отметьте две точки рядом с линиями, курсор привяжется к ближайшему отрезку. Если контуры совпадают, выбирайте слой явно. Можно сменить слой между точками. Расстояние между точками не определяет автоматически диаметр или отклонение по нормали.</p>
   <p>Перетаскивайте чертёж мышью или одним пальцем. Для точного выбора с клавиатуры включите измерение, перейдите на чертёж и перемещайте перекрестие стрелками. Shift ускоряет перемещение. Enter ставит точку, Esc отменяет выбор.</p>
   <p>Габариты и площадь относятся к контурам среза триангуляции. Вложенные контуры чередуют материал и пустоту. Разрывы, касания, пересечения и сложная топология требуют проверки. Допуск сравнения не замыкает щели. Размеры не изменяют конкурсные баллы.</p>
   <p>В JSON входят оба сечения с размерами. В SVG и CSV выгружается активное сечение целиком. Сверьте его положение и ориентацию с чертежом задания.</p>
  </details>`;
  const $ = (key) => root.querySelector('#sec' + key);
  const target = $('View');
  const layers = ['Both', 'Work', 'Cad'];
  const fNum = (value) => format(value, 6);
  const error = (text) => ($('Error').textContent = text);
  let index = 0,
    layer = 0,
    zoom = 1,
    pan = [0, 0],
    measure = false,
    first = null,
    cursor = null,
    drag = null,
    observer = null;
  let transform = null,
    deferred = 0;
  let destroyed = false;
  function make(plane, normal, offset, edited = false) {
    const frame = sectionFrame(plane, normal),
      span = sectionRange(geometry, frame);
    if (offset == null) offset = (span.min + span.max) / 2;
    const cuts = geometry.map((mesh) => sliceSection(mesh, frame, offset, span));
    return { frame, span, offset, cuts, edited, dimensions: [] };
  }
  const slots = [make('XY'), make('XZ')];
  const active = () => slots[index];
  function save() {
    report.sections = {
      method: 'triangle-plane-uv-1',
      contributes_to_score: false,
      planes: slots.map((s, i) => ({
        id: names[i],
        ...s.frame,
        offset_mm: s.offset,
        edited: s.edited,
        work: s.cuts[0].stats,
        cad: s.cuts[1].stats,
        dimensions: s.dimensions.slice(),
      })),
    };
    changed?.();
  }
  function fit() {
    zoom = 1;
    pan = [0, 0];
    cursor = null;
  }
  function resetPick() {
    first = null;
    cursor = null;
    measure = false;
    drag = null;
  }
  function controls() {
    const { frame, span, offset } = active();
    $('A').setAttribute('aria-pressed', String(!index));
    $('B').setAttribute('aria-pressed', String(!!index));
    $('Plane').value = frame.plane;
    $('OffsetLabel').textContent = frame.axes[2] + ', мм';
    $('Offset').value = edit(offset);
    $('Custom').hidden = frame.plane !== 'UV';
    if (frame.plane === 'UV') frame.normal.forEach((v, i) => ($('N' + i).value = edit(v)));
    $('Slider').min = span.min;
    $('Slider').max = span.max;
    $('Slider').step = 'any';
    $('Slider').value = offset;
    $('Slider').disabled = span.max === span.min;
    $('Slider').nextElementSibling.innerHTML = `<span>${fNum(span.min)}</span><span>${fNum(span.max)}</span>`;
    $('Slider').setAttribute('aria-valuetext', frame.axes[2] + ' = ' + edit(offset) + ' мм');
    $('Offset').setAttribute('aria-invalid', 'false');
    error('');
  }
  function setup(plane, normal, offset) {
    const old = active();
    if (
      old.dimensions.length &&
      !confirm('При смене плоскости удалятся размеры сечения ' + names[index] + '. Продолжить?')
    ) {
      controls();
      return;
    }
    try {
      slots[index] = make(plane, normal, offset, true);
      if (plane !== old.frame.plane || offset == null) fit();
      resetPick();
      controls();
      refresh();
      save();
    } catch (e) {
      controls();
      error(e.message);
    }
  }
  function position(v) {
    const { frame, span, offset } = active();
    if (!Number.isFinite(v) || v < span.min || v > span.max) {
      $('Offset').setAttribute('aria-invalid', 'true');
      error(
        'Введите положение от ' +
          edit(span.min) +
          ' до ' +
          edit(span.max) +
          ' мм. Чертёж пока рассчитан для ' +
          edit(offset) +
          ' мм.'
      );
      return;
    }
    if (v === offset) {
      controls();
      return;
    }
    setup(frame.plane, frame.normal, v);
  }
  for (const [i, key] of ['A', 'B'].entries())
    $(key).onclick = () => {
      if (index === i) return;
      index = i;
      layer = 0;
      fit();
      resetPick();
      controls();
      refresh();
    };
  $('Plane').onchange = () => {
    if ($('Plane').value === 'UV') setup('UV', [1, 1, 1]);
    else setup($('Plane').value);
  };
  $('Apply').onclick = () => {
    const normal = [0, 1, 2].map((i) => parse($('N' + i).value));
    try {
      sectionFrame('UV', normal);
    } catch (e) {
      return error(e.message + ' Сечение не изменено.');
    }
    setup('UV', normal);
  };
  for (let i = 0; i < 3; i++)
    $('N' + i).onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('Apply').click();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        controls();
      }
    };
  $('Offset').onchange = () => position(parse($('Offset').value));
  $('Offset').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      position(parse(e.target.value));
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      controls();
    }
  };
  $('Middle').onclick = () => position((active().span.min + active().span.max) / 2);
  $('Slider').oninput = () => {
    if (deferred) cancelAnimationFrame(deferred);
    deferred = requestAnimationFrame(() => {
      deferred = 0;
      position(Number($('Slider').value));
    });
  };
  $('Slider').onchange = () => {
    if (deferred) {
      cancelAnimationFrame(deferred);
      deferred = 0;
    }
    position(Number($('Slider').value));
  };
  layers.forEach(
    (key, i) =>
      ($(key).onclick = () => {
        layer = i;
        draw();
      })
  );
  function shiftScale(k, focus) {
    const next = Math.min(128, Math.max(1, zoom * k)),
      ratio = next / zoom;
    const { w, h } = transform;
    const point = focus || [w / 2, h / 2];
    pan = next === 1 ? [0, 0] : pan.map((x, i) => x * ratio + (point[i] - (i ? h : w) / 2) * (1 - ratio));
    zoom = next;
    draw();
  }
  $('Fit').onclick = () => {
    fit();
    draw();
  };
  $('Grow').onclick = () => shiftScale(1.6);
  $('Reduce').onclick = () => shiftScale(1 / 1.6);
  $('Measure').onclick = () => {
    measure = !measure;
    first = null;
    cursor = null;
    draw();
  };
  function fitBox(s, w, h, multiplier, shift) {
    const stats = s.cuts.map((c) => c.stats).filter((t) => t.start_uv_mm);
    const origin = stats.length ? [0, 1].map((i) => Math.min(...stats.map((t) => t.start_uv_mm[i]))) : [-1, -1];
    const end = stats.length ? [0, 1].map((i) => Math.max(...stats.map((t) => t.end_uv_mm[i]))) : [1, 1];
    const width = end[0] - origin[0],
      height = end[1] - origin[1];
    const unit = width || height ? Math.min((w - 74) / (width || 1e-30), (h - 80) / (height || 1e-30)) * multiplier : 1;
    const centre = [w / 2 + shift[0], h / 2 + shift[1]],
      mid = origin.map((v, i) => v + (end[i] - v) / 2);
    const forward = ([u, v]) => [centre[0] + (u - mid[0]) * unit, centre[1] - (v - mid[1]) * unit];
    const inverse = ([x, y]) => [mid[0] + (x - centre[0]) / unit, mid[1] - (y - centre[1]) / unit];
    return { w, h, unit, forward, inverse };
  }
  const xy = (p) => p.map((x) => +x.toFixed(3)).join(' ');
  function chart(t, visible = 0, printing = false, slot = index) {
    const { w, h, unit, forward, inverse } = t;
    const { frame, offset, cuts, dimensions } = slots[slot];
    const [u, v, d] = frame.axes;
    const q = 10 ** Math.floor(Math.log10(60 / unit));
    const step = [1, 2, 5, 10].find((k) => q * k * unit >= 49) * q;
    const [loU, loV] = inverse([0, h]),
      [hiU, hiV] = inverse([w, 0]);
    const tick = (x) =>
      Math.abs(x) > 1e6 || (Math.abs(x) > 0 && Math.abs(x) < 1e-5) ? x.toExponential(2).replace('.', ',') : fNum(x);
    let g = `<rect width="${w}" height="${h}" fill="#f8fbfd"/><g font-size="11" fill="#46627a" stroke="#dde8f0">`;
    for (let i = 0; i < 50; i++) {
      const a = (Math.ceil(loU / step) + i) * step,
        b = (Math.ceil(loV / step) + i) * step;
      if (a > hiU && b > hiV) break;
      const [x, y] = forward([a, b]);
      if (x >= 0 && x <= w) {
        g += `<path d="M${x} 0V${h}" stroke="${a ? '#dde8f0' : '#b0c5d5'}"/>`;
        if (x > 42 && x < w - 52 && (w > 500 || i % 2 === 0))
          g += `<text x="${x}" y="${h - 8}" stroke="none" text-anchor="middle">${tick(a)}</text>`;
      }
      if (y >= 0 && y <= h) {
        g += `<path d="M0 ${y}H${w}" stroke="${b ? '#dde8f0' : '#b0c5d5'}"/>`;
        if (y > 32 && y < h - 30) g += `<text x="5" y="${y - 3}" stroke="none">${tick(b)}</text>`;
      }
    }
    g += `</g><g stroke-linecap="round" fill="none" stroke-linejoin="round">`;
    let any = false;
    cuts.forEach((c, i) => {
      if (visible && i !== visible - 1) return;
      if (c.lines.length || c.points.length) any = true;
      const color = i ? '#ac5000' : '#006e74';
      const path = c.lines.map(([a, b]) => 'M' + xy(forward(a)) + 'L' + xy(forward(b))).join('');
      g += `<path d="${path}" stroke="${color}" stroke-width="${!i && !visible ? 4 : 2}" ${i ? 'stroke-dasharray="6 4"' : ''}/>`;
      for (const p of c.points) {
        const [x, y] = forward(p);
        g += `<circle cx="${x}" cy="${y}" r="3" fill="${color}"/>`;
      }
    });
    g += '</g>';
    if (!any) g += `<text x="50%" y="50%" text-anchor="middle" fill="#50677b" font-size="13">Нет пересечения</text>`;
    dimensions.forEach((m, i) => {
      const [a, b] = m.points.map((p) => forward(p.uv_mm));
      const x = Math.max(57, Math.min(w - 57, (a[0] + b[0]) / 2)),
        y = Math.max(36, Math.min(h - 32, (a[1] + b[1]) / 2 - 6));
      g += `<path d="M${xy(a)}L${xy(b)}" stroke="#542f9a" stroke-width="1.8" stroke-dasharray="5 3"/>`;
      for (const p of [a, b]) g += `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" stroke="white" fill="#542f9a"/>`;
      if (
        Math.max(a[0], b[0]) >= 0 &&
        Math.min(a[0], b[0]) <= w &&
        Math.max(a[1], b[1]) >= 0 &&
        Math.min(a[1], b[1]) <= h
      )
        g += `<text x="${x}" y="${y}" text-anchor="middle" font-weight="700" font-size="13" fill="#4a2d82" stroke="#fff" stroke-width="4" paint-order="stroke">${i + 1} · ${format(m.distance_mm)} мм</text>`;
    });
    g += `<g fill="#18384f" font-size="12" font-weight="600"><text x="8" y="17">${v} ↑</text><text x="${w - 10}" y="${h - 8}" text-anchor="end">${u} →</text><text x="${w - 10}" y="17" text-anchor="end">${names[slot]} · ${d} = ${fNum(offset)} мм</text></g>`;
    if (!printing) g += '<g id="secPick"></g>';
    return g;
  }
  function snap(screen, t = transform) {
    const s = active(),
      q = t.inverse(screen);
    let nearest = null;
    for (const [i, c] of s.cuts.entries()) {
      if (layer && layer !== i + 1) continue;
      const r = sectionSnap(c, q, (screen[2] || 13) / t.unit);
      if (r && (!nearest || r.dist < nearest.dist)) nearest = { ...r, i };
    }
    if (!nearest) return null;
    return { layer: ['work', 'cad'][nearest.i], uv_mm: nearest.uv, xyz_mm: sectionXYZ(s.frame, s.offset, nearest.uv) };
  }
  function preview() {
    const g = $('Pick');
    if (!g) return;
    if (!measure) {
      g.innerHTML = '';
      return;
    }
    const t = transform,
      p = first && t.forward(first.uv_mm),
      selected = cursor && snap(cursor),
      b = selected ? t.forward(selected.uv_mm) : cursor;
    let path = '';
    if (p) path += `<circle cx="${p[0]}" cy="${p[1]}" r="5" fill="#50299d" stroke="#fff"/>`;
    if (b) {
      if (p) path += `<path d="M${xy(p)}L${xy(b)}" stroke="#602faf" stroke-dasharray="4 3"/>`;
      const [x, y] = b;
      path += `<path d="M${x - 10} ${y}h20 M${x} ${y - 10}v20" stroke="#542f9a"/>`;
      if (selected) path += `<circle cx="${x}" cy="${y}" r="5" stroke="#542f9a" fill="none" stroke-width="2"/>`;
    }
    g.innerHTML = path;
  }
  function draw() {
    const w = target.clientWidth || 720,
      h = target.clientHeight || 340;
    if (w < 110 || h < 110 || destroyed) return;
    transform = fitBox(active(), w, h, zoom, pan);
    target.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" font-family="Arial,sans-serif" aria-hidden="true">${chart(transform, layer)}</svg>`;
    target.dataset.measuring = String(measure);
    layers.forEach((id, i) => $(id).setAttribute('aria-pressed', String(i === layer)));
    $('Zoom').textContent = format(zoom, 1) + '×';
    $('Grow').disabled = zoom >= 128;
    $('Reduce').disabled = zoom <= 1;
    $('Measure').setAttribute('aria-pressed', String(measure));
    $('Measure').textContent = measure ? 'Отмена' : 'Измерить';
    $('Hint').textContent = measure
      ? first
        ? 'Отметьте вторую точку на контуре.'
        : 'Отметьте первую точку на контуре.'
      : 'Привязка двух точек к линиям сечения.';
    preview();
  }
  function addPick(pos) {
    const s = active(),
      p = snap(pos);
    if (!p) {
      $('Hint').textContent = 'Нажмите ближе к линии или увеличьте масштаб.';
      return;
    }
    if (!first) {
      first = p;
      draw();
      return;
    }
    const delta = p.uv_mm.map((x, i) => x - first.uv_mm[i]);
    const length = Math.hypot(...delta);
    if (!length) {
      $('Hint').textContent = 'Выберите другую точку.';
      return;
    }
    s.dimensions.push({ points: [first, p], delta_uv_mm: delta, distance_mm: length });
    resetPick();
    refresh();
    save();
  }
  const screen = (e) => {
    const box = target.getBoundingClientRect();
    return [
      e.clientX - box.left - target.clientLeft,
      e.clientY - box.top - target.clientTop,
      e.pointerType === 'touch' ? 22 : 13,
    ];
  };
  target.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = { id: e.pointerId, pos: screen(e), pan, shifted: false };
    target.setPointerCapture(e.pointerId);
  };
  target.onpointermove = (e) => {
    if (drag && drag.id === e.pointerId) {
      const xy = screen(e),
        delta = drag.pan.map((_, i) => xy[i] - drag.pos[i]);
      if (Math.hypot(...delta) > 5 || drag.shifted) {
        drag.shifted = true;
        cursor = null;
        pan = drag.pan.map((v, i) => v + delta[i]);
        draw();
      }
    } else if (measure && e.isPrimary) {
      cursor = screen(e);
      preview();
    }
  };
  target.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const click = !drag.shifted;
    drag = null;
    if (measure && click) addPick(screen(e));
  };
  target.onpointercancel = target.onlostpointercapture = () => {
    drag = null;
  };
  target.onpointerleave = () => {
    cursor = null;
    preview();
  };
  target.onwheel = (e) => {
    if (document.activeElement !== target) return;
    e.preventDefault();
    shiftScale(e.deltaY < 0 ? 1.25 : 0.8, screen(e));
  };
  target.onkeydown = (e) => {
    const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (movement) {
      if (measure) {
        const { w, h } = transform;
        const pos = cursor || [w / 2, h / 2];
        cursor = movement.map((d, i) => Math.max(0, Math.min(i ? h : w, pos[i] + d * (e.shiftKey ? 12 : 1))));
        preview();
      } else {
        pan = pan.map((v, i) => v + movement[i] * 20);
        draw();
      }
    } else if (e.key === 'Enter' && measure) addPick(cursor || [transform.w / 2, transform.h / 2]);
    else if (e.key === 'Escape' && measure) {
      resetPick();
      draw();
    } else if (e.key === '+' || e.key === '=') shiftScale(1.6);
    else if (e.key === '-') shiftScale(1 / 1.6);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  function refresh() {
    const s = active(),
      [u, v] = s.frame.axes,
      stats = s.cuts.map((c) => c.stats);
    const measureKeys = [
      ...s.frame.axes.slice(0, 2).map((axis, i) => [axis + ', мм', (m) => m.span_mm[i]]),
      ['Площадь, мм²', (m) => m.area_mm2],
    ];
    const row = (name, read) => {
      const [a, b] = stats.map(read),
        delta = a == null || b == null ? null : a - b;
      return `<tr><th scope="row">${name}</th><td>${format(a)}</td><td>${format(b)}</td><td>${delta > 0 && +delta.toFixed(4) ? '+' : ''}${format(delta)}</td></tr>`;
    };
    $('Metrics').innerHTML =
      `<table aria-label="Габариты и площадь сечения"><thead><tr><th>Габариты</th><th>Работа</th><th>CAD</th><th>Δ</th></tr></thead><tbody>${measureKeys.map(([name, read]) => row(name, read)).join('')}</tbody></table>
      <div class="sec-states">${stats.map((t, i) => `<span><b>${labels[i]}</b> · ${sectionContourName(t)}</span>`).join('')}</div>`;
    $('Notice').textContent = stats.some((t) => t.area_mm2 == null)
      ? 'Площадь показана только для проверенных замкнутых контуров. Сместите плоскость или проверьте сетку.'
      : stats.some((t) => t.coplanar_faces)
        ? 'Плоскость совпадает с гранями. Показана площадь по их внешним границам. Проверьте соседнее сечение.'
        : 'Δ = работа − CAD. Масштаб одинаков для обоих контуров.';
    $('Measurements').innerHTML = s.dimensions
      .map(
        (m, i) =>
          `<div><strong>${i + 1} · ${format(m.distance_mm)} мм</strong><span>Δ${u} ${format(m.delta_uv_mm[0])} · Δ${v} ${format(m.delta_uv_mm[1])} мм</span><button type="button" aria-label="Удалить размер ${i + 1}">×</button></div>`
      )
      .join('');
    $('Measurements')
      .querySelectorAll('button')
      .forEach(
        (b, i) =>
          (b.onclick = () => {
            s.dimensions.splice(i, 1);
            refresh();
            save();
          })
      );
    const any = stats.some((t) => t.segments || t.contacts);
    $('Measure').disabled = !any || s.dimensions.length >= 12;
    $('Csv').disabled = !any;
    $('Svg').disabled = !any;
    draw();
    if (s.dimensions.length >= 12)
      $('Hint').textContent = 'Доступно 12 размеров на сечение. Удалите один, чтобы поставить новый.';
  }
  function download(ext, mime, contents) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([contents], { type: mime + ';charset=UTF-8' }));
    link.download = 'Reverse-Lab-section-' + (index ? 'B' : 'A') + '.' + ext;
    root.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  $('Csv').onclick = () => {
    const s = active(),
      f = s.frame;
    const rows = [
      [
        'Сечение',
        'Плоскость',
        'd_мм',
        'Nx',
        'Ny',
        'Nz',
        'Слой',
        'Тип',
        'Номер',
        'U1_мм',
        'V1_мм',
        'U2_мм',
        'V2_мм',
        'X1_мм',
        'Y1_мм',
        'Z1_мм',
        'X2_мм',
        'Y2_мм',
        'Z2_мм',
        'Длина_мм',
      ],
    ];
    function add(label, kind, i, a, b) {
      rows.push([
        names[index],
        f.plane,
        s.offset,
        ...f.normal,
        label,
        kind,
        i + 1,
        ...a,
        ...b,
        ...sectionXYZ(f, s.offset, a),
        ...sectionXYZ(f, s.offset, b),
        Math.hypot(a[0] - b[0], a[1] - b[1]),
      ]);
    }
    s.cuts.forEach((c, k) => {
      c.lines.forEach(([a, b], i) => add(labels[k], 'Линия', i, a, b));
      c.points.forEach((p, i) => add(labels[k], 'Касание', i, p, p));
    });
    s.dimensions.forEach((m, i) =>
      add(
        m.points.map((p) => (p.layer === 'work' ? 'Работа' : 'CAD')).join(' → '),
        'Размер',
        i,
        ...m.points.map((p) => p.uv_mm)
      )
    );
    download(
      'csv',
      'text/csv',
      '\uFEFF' + rows.map((row) => row.map((x) => (typeof x === 'number' ? edit(x) : x)).join(';')).join('\r\n')
    );
  };
  $('Svg').onclick = () => {
    const s = active(),
      f = s.frame;
    const t = fitBox(s, 1100, 640, 1, [0, 0]);
    const lines = s.cuts.map(
      ({ stats: m }, i) =>
        `<text x="28" y="${750 + i * 25}" font-size="16" fill="${i ? '#ac5000' : '#006e74'}">${labels[i]} · ${sectionContourName(m)} · ${m.span_mm.map((n) => format(n)).join(' × ')} мм · ${format(m.area_mm2)} мм²</text>`
    );
    s.dimensions.forEach((m, i) =>
      lines.push(
        `<text x="28" y="${800 + i * 25}" font-size="16">${i + 1} · ${format(m.distance_mm)} мм · Δ${f.axes[0]} ${format(m.delta_uv_mm[0])} · Δ${f.axes[1]} ${format(m.delta_uv_mm[1])} мм · ${m.points.map((p) => (p.layer === 'work' ? 'Работа' : 'CAD')).join(' → ')}</text>`
      )
    );
    const h = 806 + s.dimensions.length * 25;
    download(
      'svg',
      'image/svg+xml',
      `<svg xmlns="http://www.w3.org/2000/svg" width="1160" height="${h}" viewBox="0 0 1160 ${h}" font-family="Arial,sans-serif" fill="#132f4a"><rect width="100%" height="100%" fill="white"/><text x="28" y="40" font-weight="700" font-size="23">Reverse Lab · Сечение ${names[index]} · ${f.plane}</text><text x="28" y="65" font-size="15">Нормаль [${f.normal.map(fNum).join(' / ')}] · ${f.axes[2]} = ${edit(s.offset)} мм · Все размеры в мм · По триангуляции</text><g transform="translate(30,80)">${chart(t, 0, true)}</g>${lines.join('')}</svg>`
    );
  };
  root.sectionFigures = () => slots.map((s, i) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 770 360');
    svg.setAttribute('aria-label', 'Сечение ' + names[i]);
    svg.innerHTML = chart(fitBox(s, 770, 360, 1, [0, 0]), 0, true, i);
    return svg;
  });
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => draw());
    observer.observe(target);
  }
  controls();
  refresh();
  save();
  return () => {
    delete root.sectionFigures;
    destroyed = true;
    observer?.disconnect();
    if (deferred) cancelAnimationFrame(deferred);
    root.replaceChildren();
  };
}
