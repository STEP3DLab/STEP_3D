import { datumSurfaces, datumProposal, solveDatumFrames } from './datum.mjs?v=230';

// Orthographic depth buffer: a tap selects the frontmost triangle, not a projected centroid.
function drawDatumMesh(canvas, mesh, set, indices, view) {
  const { width: w, height: h } = canvas;
  const color = ['#04786b', '#2863ba', '#ad5614'];
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => -1;
  const vec = (a, b, k = 1) => a.map((v, i) => v + k * b[i]);
  const unit = (a) => a.map((v) => v / Math.hypot(...a));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const picks = indices.map((i) => set.planes[set.index[i]]);
  let up = [0, 0, 1],
    toward = unit([0.75, -1, 0.65]);
  if (picks.every(Boolean)) {
    const [a, b, c] = picks.map((p) => p.normal);
    const sum = vec(vec(a, b, 0.8), c, 0.7);
    if (Math.hypot(...cross(sum, a)) > 0.2) {
      up = a;
      toward = unit(sum);
    }
  }
  let right = unit(cross(up, toward));
  toward = unit(
    vec(
      toward.map((v) => v * Math.cos((view * Math.PI) / 4)),
      right,
      Math.sin((view * Math.PI) / 4)
    )
  );
  if (Math.hypot(...cross(up, toward)) < 0.001) up = [1, 0, 0];
  right = unit(cross(up, toward));
  const vertical = cross(toward, right);
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const xyz = new Float64Array(mesh.length);
  for (let i = 0; i < mesh.length; i += 3) {
    const x = mesh[i],
      y = mesh[i + 1],
      z = mesh[i + 2];
    const px = (xyz[i] = x * right[0] + y * right[1] + z * right[2]);
    const py = (xyz[i + 1] = -(x * vertical[0] + y * vertical[1] + z * vertical[2]));
    xyz[i + 2] = x * toward[0] + y * toward[1] + z * toward[2];
    minX = Math.min(px, minX);
    maxX = Math.max(px, maxX);
    minY = Math.min(py, minY);
    maxY = Math.max(py, maxY);
  }
  const zoom = 0.89 * Math.min(w / (maxX - minX), h / (maxY - minY)),
    dx = (w - (maxX + minX) * zoom) / 2,
    dy = (h - (maxY + minY) * zoom) / 2;
  for (let i = 0; i < xyz.length; i += 3) {
    xyz[i] = xyz[i] * zoom + dx;
    xyz[i + 1] = xyz[i + 1] * zoom + dy;
  }
  const depth = new Float64Array(w * h).fill(-Infinity),
    hit = new Int32Array(w * h).fill(-1);
  const buffer = ctx.createImageData(w, h),
    pixels = buffer.data;
  const markers = [];
  const selected = indices.map((i) => set.index[i] ?? -2);
  const palette = [
    [125, 202, 183],
    [127, 175, 243],
    [248, 184, 113],
  ];
  let work = 0;
  for (let i = 0; i < xyz.length; i += 9) {
    const x = xyz[i],
      y = xyz[i + 1],
      z = xyz[i + 2];
    const u = xyz[i + 3] - x,
      v = xyz[i + 4] - y,
      m = xyz[i + 6] - x,
      n = xyz[i + 7] - y,
      D = u * n - v * m;
    if (Math.abs(D) < 1e-10) continue;
    const left = Math.max(0, Math.floor(Math.min(x, xyz[i + 3], xyz[i + 6]))),
      rightBound = Math.min(w - 1, Math.ceil(Math.max(x, xyz[i + 3], xyz[i + 6])));
    const top = Math.max(0, Math.floor(Math.min(y, xyz[i + 4], xyz[i + 7]))),
      bottom = Math.min(h - 1, Math.ceil(Math.max(y, xyz[i + 4], xyz[i + 7])));
    work += (rightBound - left + 1) * (bottom - top + 1);
    if (work > 18000000) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#15354e';
      ctx.font = '18px Arial';
      ctx.textAlign = 'center';
      ctx.fillText('Сложная проекция. Выберите площадки в списках.', w / 2, h / 2);
      return () => -1;
    }
    const f = i / 9,
      k = selected.indexOf(set.index[f]),
      base = palette[k] || [181, 196, 211];
    const shade = 0.73 + 0.27 * Math.abs(dot(set.planes[set.index[f]]?.normal || toward, toward));
    for (let py = top; py <= bottom; py++)
      for (let px = left; px <= rightBound; px++) {
        const a = ((px - x) * n - (py - y) * m) / D,
          b = ((py - y) * u - (px - x) * v) / D;
        if (a < -1e-7 || b < -1e-7 || a + b > 1.0000001) continue;
        const j = py * w + px,
          distance = z + a * (xyz[i + 5] - z) + b * (xyz[i + 8] - z);
        if (distance <= depth[j]) continue;
        depth[j] = distance;
        hit[j] = f;
        for (let d = 0; d < 3; d++) pixels[4 * j + d] = base[d] * shade;
        pixels[4 * j + 3] = 255;
      }
  }
  ctx.putImageData(buffer, 0, 0);
  ctx.font = 'bold 20px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  picks.forEach((p, i) => {
    if (!p || selected.indexOf(selected[i]) !== i) return;
    const x = dot(p.center, right) * zoom + dx,
      y = -dot(p.center, vertical) * zoom + dy;
    const j = Math.round(y) * w + Math.round(x);
    if (hit[j] >= 0 && set.index[hit[j]] !== selected[i] && depth[j] > dot(p.center, toward) + set.eps) return;
    markers.push({ x, y, index: p.seed });
    ctx.fillStyle = color[i];
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.fillText('ABC'[i], x, y + 1);
  });
  return (e) => {
    const b = canvas.getBoundingClientRect();
    const x = Math.round(((e.clientX - b.left) / b.width) * w),
      y = Math.round(((e.clientY - b.top) / b.height) * h);
    const marker = markers.find((m) => Math.hypot(m.x - x, m.y - y) <= 15);
    if (marker) return marker.index;
    return x >= 0 && x < w && y >= 0 && y < h ? hit[y * w + x] : -1;
  };
}

export function renderDatumTools({ root, geometry, report, apply }) {
  root.replaceChildren();
  root.classList.add('datum-tools');
  if (!geometry || geometry.length !== 2) {
    root.textContent = 'Для базирования откройте пару поверхностей STL или STEP.';
    return;
  }
  const node = (parent, tag, cls, label) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label != null) el.textContent = label;
    if (tag === 'button') el.type = 'button';
    parent.append(el);
    return el;
  };
  const n = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 5 });
  const fmt = (x) => (Math.abs(x) < 1e-10 ? '0' : n.format(x));
  const residual = (x) => (Math.abs(x) < 1e-10 ? '0' : Math.abs(x) < 0.0001 ? '< 0,0001' : fmt(x));
  const textPoint = (p) => p.map(fmt).join(' / ');
  const sets = geometry.map(datumSurfaces);
  const suggestion = datumProposal(...sets);
  const active = report?.registration?.method === 'datum_planes' ? report.registration.spec : null;
  const bases = 'ABC'.split(''),
    sides = ['source', 'target'];
  const selection = { source: [], target: [] },
    views = [0, 0],
    controls = [];
  const setChoice = (value) => sides.forEach((side) => (selection[side] = value?.[side]?.slice() || [-1, -1, -1]));
  setChoice(active || suggestion);
  let current = 0,
    automatic = !active && !!suggestion;
  const top = node(root, 'div', 'dt-top');
  const lead = node(top, 'div');
  node(lead, 'h3', '', 'Базирование по трём плоскостям');
  node(
    lead,
    'p',
    'dt-hint',
    'Выберите одноимённые площадки на работе и CAD. Выбор доступен на модели и в списках.'
  );
  const suggest = node(top, 'button', 'ghost', 'Подобрать базы');
  suggest.disabled = !suggestion;
  const legend = node(root, 'div', 'dt-legend');
  const buttons = ['Основная', 'Направляющая', 'Упорная'].map((name, i) => {
    const b = node(legend, 'button', 'dt-' + i);
    node(b, 'b', '', bases[i]);
    node(b, 'span', '', name);
    b.onclick = () => {
      current = i;
      refreshLegend();
    };
    return b;
  });
  function refreshLegend() {
    buttons.forEach((b, j) => b.setAttribute('aria-pressed', String(j === current)));
  }
  refreshLegend();
  const grid = node(root, 'div', 'dt-grid');
  for (const [side, key] of sides.entries()) {
    const set = sets[side],
      title = side ? 'Эталон CAD' : 'Работа';
    const panel = node(grid, 'section', 'dt-view');
    const bar = node(panel, 'div', 'dt-bar');
    node(bar, 'strong', '', title);
    const count = Math.min(80, set.planes.length);
    node(bar, 'small', 'dt-hint', count < set.planes.length ? '80 крупнейших' : set.planes.length + ' площ.');
    const rotate = node(bar, 'button', 'ghost', 'Повернуть');
    rotate.setAttribute('aria-label', 'Повернуть на 45° · ' + title);
    const canvas = node(panel, 'canvas');
    canvas.width = 560;
    canvas.height = 256;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute(
      'aria-label',
      title + ' · схема баз A, B и C. Для выбора с клавиатуры используйте списки ниже.'
    );
    const menus = bases.map((name, i) => {
      const row = node(panel, 'label', 'dt-choice dt-' + i);
      node(row, 'b', '', name);
      const menu = node(row, 'select');
      menu.setAttribute('aria-label', title + ' · база ' + name);
      menu.onchange = () => {
        current = i;
        select(side, i, Number(menu.value));
      };
      return menu;
    });
    controls.push({ side, key, canvas, menus, count });
    rotate.onclick = () => {
      views[side] = (views[side] + 1) % 8;
      draw(side);
    };
  }
  const hint = node(root, 'p', 'dt-note');
  hint.setAttribute('role', 'status');
  const info = node(root, 'div', 'dt-result');
  const details = node(root, 'details', 'dt-detail');
  node(details, 'summary', '', 'Координаты, размеры и невязки');
  const body = node(details, 'div');
  node(
    details,
    'p',
    'dt-hint',
    'Модели показаны в ракурсах выбранных баз. Знак и буква оси указывают преобладающее направление нормали. Группируем смежные грани одной плоскости. Узкие полосы на цилиндрах и скруглениях могут быть гранями аппроксимации. Габариты по двум осям в плоскости приблизительны. Площадки с одинаковой площадью различайте по центру и стороне.'
  );
  node(
    details,
    'p',
    'dt-hint',
    'Поворот задают нормаль A и проекция нормали B на A. Сдвиг задают три центра площадок работы и соответствующие плоскости CAD. Масштаб постоянный. Допустимая для расчёта угловая невязка до 2°. Независимую проверку выполните по другим элементам.'
  );
  const bottom = node(root, 'div', 'dt-bottom');
  const label = node(bottom, 'label', 'dt-confirm');
  const confirm = node(label, 'input');
  confirm.type = 'checkbox';
  confirm.id = 'datumConfirm';
  node(label, 'span', '', 'Проверил стороны и порядок баз по заданию');
  const submit = node(bottom, 'button', 'button', 'Применить базы');
  submit.id = 'datumApply';
  const warning = node(
    root,
    'p',
    'dt-hint',
    apply
      ? 'Пересчёт по исходным моделям заменит текущее совмещение. Невязки баз характеризуют подгонку, решения о соответствии принимает эксперт.'
      : 'Только просмотр. Для пересчёта откройте пару отдельно без ограничений текущего задания.'
  );
  if (!apply) bottom.hidden = true;
  const already = node(root, 'p', 'dt-hint');
  if (active)
    already.textContent =
      'Текущее сравнение рассчитано по базам. Изменения в подборе вступят в силу после применения.';
  let canApply = false;
  confirm.onchange = () => {
    submit.disabled = !canApply || !confirm.checked || !apply;
  };
  submit.onclick = async () => {
    if (!canApply || !confirm.checked || !apply) return;
    submit.disabled = true;
    try {
      await apply({ source: selection.source.slice(), target: selection.target.slice() });
    } catch (e) {
      warning.textContent = e.message;
    } finally {
      confirm.checked = false;
      confirm.onchange();
    }
  };
  function draw(side) {
    const ctl = controls[side];
    const click = drawDatumMesh(ctl.canvas, geometry[side], sets[side], selection[ctl.key], views[side]);
    ctl.canvas.onclick = (e) => {
      const hit = click(e),
        p = sets[side].planes[sets[side].index[hit]];
      if (!p) {
        confirm.checked = false;
        confirm.onchange();
        hint.textContent =
          'Точка вне распознанной площадки. Выберите более крупную плоскость или воспользуйтесь списком.';
        return;
      }
      select(side, current, p.seed);
    };
  }
  function select(side, i, seed) {
    const arr = selection[sides[side]],
      set = sets[side];
    const duplicate = arr.findIndex((index) => seed >= 0 && set.index[index] === set.index[seed]);
    if (duplicate >= 0 && duplicate !== i) arr[duplicate] = arr[i];
    arr[i] = seed;
    automatic = false;
    views[side] = 0;
    update();
  }
  function update() {
    confirm.checked = false;
    canApply = false;
    hint.classList.remove('dt-error');
    refreshLegend();
    info.replaceChildren();
    body.replaceChildren();
    for (const { side, key, menus, count } of controls) {
      const picks = selection[key],
        set = sets[side];
      const shown = new Set(Array.from({ length: count }, (_, i) => i));
      for (const f of picks) if (set.index[f] >= 0) shown.add(set.index[f]);
      menus.forEach((menu, i) => {
        const rank = set.index[picks[i]];
        menu.replaceChildren(new Option('Выберите плоскость', '-1'));
        for (const j of shown) {
          const p = set.planes[j];
          const dir = p.normal.reduce((a, b, k) => (Math.abs(b) > Math.abs(p.normal[a]) ? k : a), 0);
          const axis = (p.normal[dir] < 0 ? '−' : '+') + 'XYZ'[dir];
          const opt = new Option('№' + (j + 1) + ' · ' + fmt(p.area) + ' мм² · ' + axis, String(p.seed));
          menu.append(opt);
          if (rank === j) menu.value = String(p.seed);
        }
      });
      draw(side);
    }
    const warnings = [];
    if (automatic)
      warnings.push(
        suggestion.ambiguous
          ? 'Несколько похожих вариантов. Уточните ориентацию по заданию.'
          : 'Предложены крупные площадки. Проверьте соответствие заданию.'
      );
    if (!sets.every((s) => s.closed))
      warnings.push('Ориентация нормалей зависит от порядка вершин в исходной сетке. Проверьте её.');
    let result = null;
    try {
      result = solveDatumFrames(...sets, selection).report;
      canApply = true;
      const worstCenter = Math.max(...result.planes.map((p) => p.center_gap_mm));
      if (worstCenter > 0.04 * sets[1].diag)
        warnings.push('Центры разнесены до ' + fmt(worstCenter) + ' мм. Проверьте выбор одноимённых площадок.');
      if (result.fit.max > report?.comparison?.threshold_mm)
        warnings.push('Невязка на базе превышает текущий порог сравнения.');
      node(info, 'strong', '', 'Макс. невязка ' + residual(result.fit.max) + ' мм');
      node(info, 'span', '', 'RMS ' + residual(result.fit.rms) + ' мм');
      node(info, 'span', '', 'Угол ' + residual(result.max_angle_deg) + '°');
    } catch (e) {
      warnings.push(
        sets.some((s) => s.planes.length < 3)
          ? 'Не удалось найти три подходящие плоскости. Проверьте исходные сетки или используйте реперы.'
          : e.message
      );
      hint.classList.add('dt-error');
    }
    for (const [i, name] of bases.entries()) {
      const slot = node(body, 'article', 'dt-data dt-' + i);
      node(slot, 'b', '', name);
      const detail = node(slot, 'div');
      for (const [k, key] of sides.entries()) {
        const set = sets[k],
          p = set.planes[set.index[selection[key][i]]];
        if (p)
          node(
            detail,
            'p',
            '',
            (k ? 'CAD' : 'Работа') +
              ' · №' +
              (set.index[selection[key][i]] + 1) +
              ' · центр XYZ ' +
              textPoint(p.center) +
              ' мм · габарит ' +
              fmt(p.span[0]) +
              ' × ' +
              fmt(p.span[1]) +
              ' мм · нормаль ' +
              textPoint(p.normal) +
              ' · треугольников ' +
              p.faces.length
          );
      }
      const plane = result?.planes[i];
      if (plane)
        node(
          detail,
          'p',
          'dt-hint',
          'Невязка до ' +
            fmt(plane.max_mm) +
            ' мм · RMS ' +
            fmt(plane.rms_mm) +
            ' мм · угол ' +
            fmt(plane.angle_deg) +
            '° · сдвиг центров после совмещения ' +
            fmt(plane.center_gap_mm) +
            ' мм'
        );
    }
    hint.textContent = warnings.join(' ') || 'Пары выбраны. Сверьте расчёт и направление нормалей.';
    info.hidden = !result;
    confirm.disabled = !canApply;
    confirm.onchange();
  }
  suggest.onclick = () => {
    setChoice(suggestion);
    views.fill(0);
    automatic = true;
    update();
  };
  update();
}
