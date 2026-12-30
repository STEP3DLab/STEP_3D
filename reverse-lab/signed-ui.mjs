import { signedRefIssue, summarizeSigned, classifySigned } from './signed.mjs?v=230';

export function signedEvidence(report) {
  const d = report?.signed_deviations;
  if (!d) return [];
  if (d.status === 'BLOCKED') return [{ name: 'Знак отклонений', value: d.reason, unit: '' }];
  const fmt = (x) => (x == null ? '—' : String(x).replace('.', ','));
  return [
    { name: 'Работа → CAD · знак', value: 'Снаружи +, внутри −. Знак определён по замкнутой сетке эталона.', unit: '' },
    { name: 'Порог карты ±', value: fmt(d.threshold_mm), unit: 'мм' },
    { name: 'Минимум / максимум выборки', value: fmt(d.min_mm) + ' / ' + fmt(d.max_mm), unit: 'мм' },
    {
      name: 'За порогом',
      value: 'Выше +порога ' + d.above + ' · ниже −порога ' + d.below + ' · без знака ' + d.unsigned_outside,
      unit: '',
    },
    {
      name: 'Без знака во всей выборке',
      value: 'Вблизи нуля ' + d.counts.near + ' · неоднозначно ' + d.counts.ambiguous,
      unit: '',
    },
    {
      name: 'Пики |Δ| · отбор',
      value:
        d.peak_policy === 'spaced'
          ? 'Разнесены более чем на ' + fmt(d.min_separation_mm) + ' мм'
          : 'В порядке убывания |Δ|',
      unit: '',
    },
    ...d.peaks.map((p, i) => ({
      name: 'Пик ' + (i + 1) + ' · точка №' + p.sample,
      value: 'Δ ' + fmt(p.signed_mm) + ' · XYZ ' + p.xyz_mm.map(fmt).join(' / '),
      unit: 'мм',
    })),
  ];
}

// Orthographic z-buffer. Facet shading shows only shape. Colour values
// belong to the actual samples and are never interpolated across gaps.
function signedSurface(ctx, vertices, W, H, center, axes, k) {
  const image = ctx.createImageData(W, H),
    pix = image.data;
  const depth = new Float64Array(W * H).fill(-Infinity);
  const a = new Float64Array(9);
  let cost = 0;
  for (let f = 0; f < vertices.length; f += 9) {
    for (let i = 0; i < 9; i += 3) {
      const x = vertices[i + f] - center[0],
        y = vertices[i + f + 1] - center[1],
        z = vertices[i + f + 2] - center[2];
      a[i] = W * 0.5 - 0.5 + k * (axes[0][0] * x + axes[0][1] * y + axes[0][2] * z);
      a[i + 1] = H * 0.5 - 0.5 - k * (axes[1][0] * x + axes[1][1] * y + axes[1][2] * z);
      a[i + 2] = axes[2][0] * x + axes[2][1] * y + axes[2][2] * z;
    }
    const l = Math.max(0, Math.ceil(Math.min(a[0], a[3], a[6]))),
      r = Math.min(W - 1, Math.floor(Math.max(a[0], a[3], a[6])));
    const t = Math.max(0, Math.ceil(Math.min(a[1], a[4], a[7]))),
      b = Math.min(H - 1, Math.floor(Math.max(a[1], a[4], a[7])));
    if (r < l || b < t) continue;
    const dx = a[3] - a[0],
      dy = a[4] - a[1],
      dz = a[5] - a[2],
      ex = a[6] - a[0],
      ey = a[7] - a[1],
      ez = a[8] - a[2];
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-12) continue;
    cost += (r - l + 1) * (b - t + 1);
    if (cost > 50000000) return null;
    const nx = k * (dy * ez - dz * ey),
      ny = k * (dz * ex - dx * ez);
    const shade = 0.69 + 0.31 * Math.abs((-0.27 * nx - 0.36 * ny + 0.89 * det) / Math.hypot(nx, ny, det));
    for (let y = t; y <= b; y++)
      for (let x = l; x <= r; x++) {
        const u = ((x - a[0]) * ey - (y - a[1]) * ex) / det,
          v = (dx * (y - a[1]) - dy * (x - a[0])) / det;
        if (u < -1e-10 || v < -1e-10 || u + v > 1 + 1e-10) continue;
        const z = a[2] + u * dz + v * ez,
          j = x + y * W;
        if (z <= depth[j]) continue;
        depth[j] = z;
        pix[4 * j] = 198 * shade;
        pix[4 * j + 1] = 215 * shade;
        pix[4 * j + 2] = 229 * shade;
        pix[4 * j + 3] = 255;
      }
  }
  ctx.putImageData(image, 0, 0);
  return depth;
}

export function renderSignedTools({ root, geometry, report, changed, createWorker }) {
  const samples = report.surface_comparison?.source_samples;
  const mesh = geometry?.[0],
    cad = geometry?.[1],
    topology = report.mesh_topology;
  const formatter = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 6, useGrouping: false });
  const fmt = (n) => (n == null ? '—' : formatter.format(n));
  const delta = (n) => (n == null ? 'без знака' : (n > 0 ? '+' : '') + fmt(n));
  const $ = (id) => root.querySelector('#signed' + id);
  let closed = false,
    task = null,
    resize = null,
    frame = 0;
  root.innerHTML = `<div class="sgn-start"><strong>Работа → CAD</strong>
    <p id="signedState" aria-live="polite"></p><progress id="signedProgress" aria-label="Определение знака"></progress></div>`;
  root.dataset.state = 'running';
  function stop() {
    task?.terminate();
    task = null;
  }
  function finish(state, text) {
    stop();
    root.dataset.state = state;
    $('State').textContent = text;
    $('Progress').hidden = true;
    if (state === 'blocked') {
      report.signed_deviations = { status: 'BLOCKED', reason: text, contributes_to_score: false };
      changed();
    }
  }
  function clean() {
    closed = true;
    stop();
    resize?.disconnect();
    cancelAnimationFrame(frame);
  }
  if (!samples?.length || !mesh || !cad) {
    finish('blocked', 'Загрузите две совмещённые поверхности STL или STEP и запустите сравнение.');
    return clean;
  }
  const problem = signedRefIssue(topology);
  if (problem) {
    finish('blocked', problem + ' Используйте карту абсолютных расстояний.');
    return clean;
  }
  $('State').textContent = 'Проверяем эталон и положение точек относительно его поверхности…';
  let fallback = false;
  function failed(reason) {
    if (closed) return;
    finish('failed', reason + ' Расчёт остановлен.');
  }
  function computeHere() {
    stop();
    if (fallback || closed) return;
    fallback = true;
    if (cad.length > 9 * 10000) {
      failed('Для больших моделей потребуется фоновый поток.');
      return;
    }
    setTimeout(() => {
      if (closed) return;
      try {
        complete(classifySigned(cad, samples, topology));
      } catch (error) {
        failed(error.message);
      }
    }, 0);
  }
  function complete(signed) {
    if (closed) return;
    if (signed.status !== 'OK') {
      finish('blocked', signed.reason);
      return;
    }
    finish('done', '');
    show(signed);
  }
  try {
    const w = (task = createWorker());
    w.onmessage = ({ data }) => {
      if (closed || w !== task) return;
      if (data.progress) {
        $('Progress').max = data.progress.total;
        $('Progress').value = data.progress.done;
      } else if (data.signed) complete(data.signed);
      else failed(data.error || 'Нет ответа.');
    };
    w.onerror = w.onmessageerror = computeHere;
    w.postMessage({ signed: true, cad, samples, topology });
  } catch {
    computeHere();
  }
  return clean;

  function show(signed) {
    const original = report.surface_comparison.source_to_reference.threshold_mm;
    let limit = original,
      summary,
      selected = null,
      zoom = 1,
      yaw = 0.45,
      pitch = 0.94,
      target,
      visible = [],
      pointer = null,
      mode = 'all';
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    const areas = new Float64Array(mesh.length / 9);
    let total = 0;
    for (let i = 0; i < mesh.length; i += 9) {
      for (let j = 0; j < 9; j++) {
        lo[j % 3] = Math.min(lo[j % 3], mesh[i + j]);
        hi[j % 3] = Math.max(hi[j % 3], mesh[i + j]);
      }
      const u = mesh[i + 3] - mesh[i],
        v = mesh[i + 4] - mesh[i + 1],
        w = mesh[i + 5] - mesh[i + 2];
      const x = mesh[i + 6] - mesh[i],
        y = mesh[i + 7] - mesh[i + 1],
        z = mesh[i + 8] - mesh[i + 2];
      const a = v * z - w * y,
        b = w * x - u * z,
        c = u * y - v * x;
      total += 0.5 * Math.sqrt(a * a + b * b + c * c);
      areas[i / 9] = total;
    }
    const center = lo.map((x, j) => 0.5 * (hi[j] + x));
    const span = Math.hypot(...hi.map((x, j) => x - lo[j]));
    target = center;
    root.innerHTML = `<div class="sgn-top">
        <div><h3>Работа → CAD</h3><span>Точки на поверхности работы · <b id="signedN"></b></span></div>
        <div class="sgn-tools">
          <label>Порог ±, мм <input id="signedLimit" inputmode="decimal" maxlength="20" aria-describedby="signedError"></label>
          <button type="button" class="ghost" id="signedApply">Применить</button>
          <button type="button" class="ghost" id="signedPreset" title="Порог модуля Д">±0,1</button>
          <button type="button" class="ghost" id="signedBase">Исходный</button>
        </div></div>
      <p role="alert" id="signedError" hidden></p>
      <div class="sgn-stats">
        <div><span>Минимум, мм</span><strong id="signedMin"></strong></div>
        <div><span>Максимум, мм</span><strong id="signedMax"></strong></div>
        <div><span>Ниже −порога</span><strong id="signedBelow"></strong></div>
        <div><span>Выше +порога</span><strong id="signedAbove"></strong></div>
      </div>
      <div class="sgn-grid"><div>
       <div class="sgn-bar"><div class="sgn-scale"><span id="signedLow"></span><span>0</span><span id="signedHigh"></span></div>
        <div class="sgn-legend"><span>− Внутри CAD</span><span>+ Снаружи CAD</span></div></div>
       <div class="sgn-view">
        <canvas id="signedMap" tabindex="0" role="img" aria-label="Знаковые отклонения точек работы. Поворот стрелками, плюс и минус для масштаба, Home для сброса."></canvas>
        <span id="signedNotice" hidden></span>
       </div>
       <div class="sgn-toolbar">
        <button type="button" id="signedOut" aria-label="Уменьшить">−</button><button type="button" id="signedIn" aria-label="Увеличить">+</button>
        <button type="button" id="signedReset" title="Исходный вид">100 %</button>
        <button type="button" id="signedFlip">Оборот</button>
        <select id="signedDisplay" aria-label="Видимость точек"><option value="all">Все точки</option><option value="excess">За порогом</option><option value="through">Сквозной вид</option></select>
       </div>
       <p id="signedReadout" aria-live="polite"></p>
       <p class="sgn-tip">Потяните для поворота. Касание или щелчок выбирает точку для увеличения. Цвета показаны только в точках выборки.</p>
      </div>
      <aside class="sgn-peaks"><div class="sgn-peak-head"><h4>Пики |Δ|, мм</h4>
        <select id="signedOrder" aria-label="Отбор пиков"><option value="exact">По модулю</option><option value="spaced">По участкам</option></select></div>
        <p id="signedPolicy"></p><p id="signedVisible"></p>
        <div id="signedPeaks"></div>
        <div class="sgn-files"><button id="signedPng" type="button" class="ghost">Карта PNG</button><button id="signedCsv" type="button" class="ghost">Точки CSV</button></div>
      </aside></div>
      <p id="signedUnknown"></p>
      <details class="sgn-help"><summary>Как читать результат</summary>
      <p>Плюс означает точку вне тела эталона, минус — внутри. На стенках отверстий вне тела находится и полость. Цвет отражает знак и величину отклонения. Самые тёмные точки выходят за порог. Зелёный соответствует нулю, серый — расстоянию вблизи нуля без надёжного знака. Неоднозначные точки выделены фиолетовым.</p>
      <p>Использовано кратчайшее расстояние до треугольников CAD. Знак требует трёх согласованных лучей. Применяется проверка замкнутости и возможных самопересечений сетки с конечной точностью. Она не доказывает корректность исходного CAD. Порог на этой вкладке меняет только отображение и сводку. Баллы и основное сравнение сохраняются.</p>
      <p>Пики относятся к выборке и могут принадлежать одному дефекту. На выпуклостях и в отверстиях часть точек скрыта. Используйте оборот и сквозной вид. Для пропущенных элементов проверьте также обратное направление и мелкие детали.</p></details>`;
    const canvas = $('Map'),
      ctx = canvas.getContext('2d');
    const paint = (d) =>
      d === null
        ? '#663a96'
        : d === 0
          ? '#318779'
          : d < -limit
            ? '#154398'
            : d < 0
              ? '#429fcb'
              : d > limit
                ? '#b72721'
                : '#f29545';
    const dotColour = (i) =>
      signed.values[i] === null && samples[i][3] <= signed.epsilon_mm ? '#96a5ae' : paint(signed.values[i]);
    const identify = (i) =>
      signed.values[i] !== null
        ? delta(signed.values[i]) + ' мм'
        : 'знак не определён · |Δ| ' + fmt(samples[i][3]) + ' мм';
    function notify(message) {
      $('Notice').hidden = !message;
      $('Notice').textContent = message;
    }
    function readout(i, hover = false) {
      if (i == null) {
        $('Readout').textContent = 'Выберите точку на модели или в списке пиков.';
        return;
      }
      const pos = samples[i].slice(0, 3).map(fmt).join(' / ');
      const node = hover ? $('Pointer') : $('Readout');
      if (node) node.textContent = '№' + (i + 1) + ' · Δ ' + identify(i) + ' · XYZ ' + pos + ' мм';
    }
    function display() {
      if (closed || !canvas.clientWidth || !canvas.clientHeight) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1, 1120 / canvas.clientWidth, 810 / canvas.clientHeight);
      const W = (canvas.width = Math.round(canvas.clientWidth * ratio)),
        H = (canvas.height = Math.round(canvas.clientHeight * ratio));
      const k = (0.95 * zoom * Math.min(W, H)) / span;
      const c = Math.cos(yaw),
        s = Math.sin(yaw),
        cc = Math.cos(pitch),
        ss = Math.sin(pitch);
      const axes = [
        [c, s, 0],
        [-ss * s, ss * c, cc],
        [s * cc, -c * cc, ss],
      ];
      let depth = mode === 'through' ? null : signedSurface(ctx, mesh, W, H, target, axes, k);
      ctx.scale(ratio, ratio);
      const projected = [];
      const peakNumbers = new Map(summary.peaks.map((a, j) => [a.sample - 1, j + 1]));
      const scale = Math.min(4, Math.max(1.35, Math.sqrt(Math.min(W, H) / ratio) * 0.106 * Math.sqrt(zoom)));
      let chosen = null;
      for (let i = 0; i < samples.length; i++) {
        const p = samples[i];
        if (mode === 'excess' && p[3] <= limit && selected !== i) continue;
        const x = p[0] - target[0],
          y = p[1] - target[1],
          z = p[2] - target[2];
        const u = 0.5 * W + k * (c * x + s * y),
          v = 0.5 * H - k * (-ss * s * x + ss * c * y + cc * z),
          w = s * cc * x - c * cc * y + ss * z;
        if (u < 0 || v < 0 || u >= W || v >= H) continue;
        const isHidden = depth && depth[Math.floor(v) * W + Math.floor(u)] > w + 0.85 / k;
        const a = { x: u / ratio, y: v / ratio, z: w, i, isHidden, peak: peakNumbers.get(i) };
        if (i === selected) chosen = a;
        if (!isHidden) projected.push(a);
      }
      projected.sort((a, b) => a.z - b.z);
      visible = projected;
      const circle = (a, r) => {
        ctx.beginPath();
        ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
      };
      for (const a of projected) {
        const d = signed.values[a.i],
          large = Math.abs(d) > limit;
        ctx.fillStyle = dotColour(a.i);
        circle(a, scale * (large ? 1.38 : d === 0 || d === null ? 0.76 : 1.04));
        ctx.fill();
      }
      ctx.font = 'bold 11px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const marked = projected.filter((a) => a.peak).sort((a, b) => a.peak - b.peak);
      const tags = [];
      for (const a of marked) {
        let tag = null;
        for (let l = 0; l < 24; l++) {
          const angle = ((l % 8) * Math.PI) / 4 - Math.PI / 4,
            len = 20 + Math.floor(l / 8) * 22;
          const x = a.x + len * Math.cos(angle),
            y = a.y + len * Math.sin(angle);
          if (
            x < 12 ||
            x > W / ratio - 12 ||
            y < 12 ||
            y > H / ratio - 12 ||
            tags.some((p) => Math.hypot(x - p.x, y - p.y) < 22)
          )
            continue;
          tag = { x, y };
          break;
        }
        if (!tag) continue;
        tags.push(tag);
        ctx.strokeStyle = '#122f45';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(tag.x, tag.y);
        ctx.stroke();
        circle(tag, 9.5);
        ctx.fillStyle = signed.values[a.i] > 0 ? '#ab302d' : '#164b92';
        ctx.fill();
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = 'white';
        ctx.fillText(String(a.peak), tag.x, tag.y);
        projected.push({ ...tag, i: a.i, tag: true });
      }
      $('Visible').textContent = summary.peaks.length
        ? 'Видно меток ' +
          tags.length +
          ' из ' +
          summary.peaks.length +
          (tags.length < summary.peaks.length ? ' · проверьте сквозной вид.' : '.')
        : '';
      if (chosen) {
        if (chosen.isHidden) ctx.setLineDash([4, 3]);
        circle(chosen, 8);
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 4;
        ctx.stroke();
        circle(chosen, 8);
        ctx.strokeStyle = '#142940';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const note =
        mode === 'through'
          ? 'Сквозной вид · видны обе стороны'
          : selected != null && !chosen
            ? 'Выбранная точка вне кадра'
            : chosen?.isHidden
              ? 'Точка за поверхностью · включите сквозной вид'
              : !depth
                ? 'Сложный ракурс · показаны точки обеих сторон'
                : '';
      notify(note);
      const colors = ['#ab302d', '#00695b', '#16519b'];
      for (let j = 0; j < 3; j++) {
        const x = 32,
          y = H / ratio - 33;
        ctx.strokeStyle = ctx.fillStyle = colors[j];
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 18 * axes[0][j], y - 18 * axes[1][j]);
        ctx.stroke();
        ctx.fillText('XYZ'[j], x + 25 * axes[0][j], y - 25 * axes[1][j]);
      }
      $('Reset').textContent = Math.round(zoom * 100) + ' %';
      $('In').disabled = zoom >= 12;
      $('Out').disabled = zoom <= 0.5;
    }
    function refresh() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(display);
    }
    function zoomBy(factor) {
      zoom = Math.min(12, Math.max(0.5, zoom * factor));
      if (selected != null) target = samples[selected];
      refresh();
    }
    function rotate(dx, dy) {
      yaw += dx;
      pitch += dy;
      refresh();
    }
    function reset() {
      target = center;
      yaw = 0.45;
      pitch = 0.94;
      zoom = 1;
      refresh();
    }
    function choose(i, focus) {
      selected = i;
      if (focus) {
        // Recreate the source surface sampler's area stratum to estimate
        // a useful viewing direction. Actual occlusion is checked again.
        const area = (i + 0.5) * (total / samples.length);
        const j =
          Math.max(
            0,
            areas.findIndex((v) => v >= area)
          ) * 9;
        const a = mesh[j + 3] - mesh[j],
          b = mesh[j + 4] - mesh[j + 1],
          c = mesh[j + 5] - mesh[j + 2];
        const d = mesh[j + 6] - mesh[j],
          e = mesh[j + 7] - mesh[j + 1],
          f = mesh[j + 8] - mesh[j + 2];
        const x = b * f - c * e,
          y = c * d - a * f,
          z = a * e - b * d;
        yaw = Math.atan2(x, -y);
        pitch = Math.atan2(z, Math.hypot(x, y));
        target = samples[i];
        zoom = 1.65;
      }
      for (const b of $('Peaks').querySelectorAll('button'))
        b.setAttribute('aria-pressed', String(Number(b.dataset.point) === i));
      readout(i);
      refresh();
    }
    function update() {
      summary = summarizeSigned(signed, samples, limit, $('Order').value === 'spaced');
      report.signed_deviations = summary;
      changed();
      $('N').textContent = String(samples.length);
      $('Min').textContent = delta(summary.min_mm);
      $('Max').textContent = delta(summary.max_mm);
      $('Below').textContent = summary.below;
      $('Above').textContent = summary.above;
      $('Low').textContent = '−' + fmt(limit);
      $('High').textContent = '+' + fmt(limit) + ' мм';
      $('Base').title = 'Исходный порог ±' + fmt(original) + ' мм';
      $('Limit').value = String(limit).replace('.', ',');
      $('Policy').textContent =
        summary.peak_policy === 'spaced'
          ? 'Между точками более ' + fmt(summary.min_separation_mm) + ' мм.'
          : 'До 9 разных точек с наибольшим |Δ|.';
      const counts = signed.counts;
      $('Unknown').textContent =
        'Без знака · около нуля ' +
        counts.near +
        ' (до ' +
        signed.epsilon_mm.toExponential(2) +
        ' мм), неоднозначных ' +
        counts.ambiguous +
        '. За порогом без знака ' +
        summary.unsigned_outside +
        '.';
      $('Peaks').replaceChildren();
      if (!summary.peaks.length) $('Peaks').textContent = 'Нет ненулевых точек с определённым знаком.';
      for (const [j, p] of summary.peaks.entries()) {
        const i = p.sample - 1;
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.point = i;
        b.title = 'XYZ ' + p.xyz_mm.map(fmt).join(' / ') + ' мм';
        b.innerHTML = `<b>${j + 1}</b><span>№${p.sample}</span><strong>${delta(p.signed_mm)}</strong>`;
        b.className = p.signed_mm > 0 ? 'sgn-pos' : 'sgn-neg';
        b.setAttribute('aria-pressed', String(i === selected));
        b.onclick = () => choose(i, true);
        $('Peaks').append(b);
      }
      readout(selected);
      refresh();
    }
    function setLimit(n) {
      const valid = Number.isFinite(n) && n > 0 && n <= 1e6;
      $('Error').hidden = valid;
      $('Limit').setAttribute('aria-invalid', String(!valid));
      if (!valid) {
        $('Error').textContent = 'Порог должен быть больше 0 и не более 1 000 000 мм. Карта не изменена.';
        return;
      }
      limit = n;
      update();
    }
    $('Apply').onclick = () => {
      const s = $('Limit').value.trim().replace(',', '.');
      setLimit(/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN);
    };
    $('Limit').onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('Apply').click();
      }
    };
    $('Base').onclick = () => setLimit(original);
    $('Preset').onclick = () => setLimit(0.1);
    $('Order').onchange = update;
    $('Out').onclick = () => zoomBy(0.8);
    $('In').onclick = () => zoomBy(1.25);
    $('Reset').onclick = reset;
    $('Flip').onclick = () => {
      yaw += Math.PI;
      pitch = -pitch;
      refresh();
    };
    $('Display').onchange = () => {
      mode = $('Display').value;
      refresh();
    };
    canvas.onkeydown = (e) => {
      const action = {
        ArrowLeft: () => rotate(0.14, 0),
        ArrowRight: () => rotate(-0.14, 0),
        ArrowDown: () => rotate(0, 0.14),
        ArrowUp: () => rotate(0, -0.14),
        '+': () => zoomBy(1.25),
        '=': () => zoomBy(1.25),
        '-': () => zoomBy(0.8),
        Home: reset,
      }[e.key];
      if (typeof action === 'function') {
        e.preventDefault();
        e.stopPropagation();
        action();
      }
    };
    function nearest(e) {
      const b = canvas.getBoundingClientRect();
      let d = e.pointerType === 'touch' ? 22 : 14,
        i = null;
      for (let n = visible.length - 1; n >= 0; n--) {
        const p = visible[n],
          r = Math.hypot(e.clientX - b.left - p.x, e.clientY - b.top - p.y);
        if (r < d) {
          i = p.i;
          d = r;
        }
      }
      return i;
    }
    const pointerBox = document.createElement('span');
    pointerBox.id = 'signedPointer';
    pointerBox.hidden = true;
    canvas.parentElement.append(pointerBox);
    canvas.onpointerdown = (e) => {
      if (pointer || e.button !== 0) return;
      pointerBox.hidden = true;
      canvas.setPointerCapture(e.pointerId);
      pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, dragged: false };
    };
    canvas.onpointermove = (e) => {
      if (!pointer) {
        if (e.pointerType === 'touch') return;
        const i = nearest(e);
        pointerBox.hidden = i == null;
        if (i != null) readout(i, true);
        return;
      }
      if (e.pointerId !== pointer.id) return;
      const x = e.clientX - pointer.x,
        y = e.clientY - pointer.y;
      if (!pointer.dragged && Math.hypot(x, y) < 4) return;
      pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, dragged: true };
      rotate(-0.01 * x, 0.01 * y);
    };
    canvas.onpointerleave = () => {
      pointerBox.hidden = true;
    };
    canvas.onpointerup = (e) => {
      if (pointer?.id !== e.pointerId) return;
      if (!pointer.dragged) {
        const i = nearest(e);
        if (i != null) choose(i, false);
      }
      pointer = null;
    };
    canvas.onlostpointercapture = canvas.onpointercancel = () => {
      pointer = null;
    };
    canvas.onwheel = (e) => {
      if (!e.ctrlKey) {
        e.preventDefault();
        zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2);
      }
    };
    function download(blob, name) {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      root.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    $('Csv').onclick = () => {
      const cols = [
        'sample',
        'x_mm',
        'y_mm',
        'z_mm',
        'unsigned_mm',
        'signed_mm',
        'classification',
        'threshold_mm',
        'outside',
        'peak_rank',
      ];
      const ranks = new Map(summary.peaks.map((p, i) => [p.sample - 1, i + 1]));
      const csv = samples.map((p, i) => {
        const d = signed.values[i],
          kind =
            d == null
              ? p[3] <= signed.epsilon_mm
                ? 'NEAR_ZERO'
                : 'UNRESOLVED'
              : d === 0
                ? 'ON_SURFACE'
                : d > 0
                  ? 'OUTSIDE'
                  : 'INSIDE';
        return [i + 1, ...p, d, kind, limit, p[3] > limit ? 1 : 0, ranks.get(i)].join(',');
      });
      download(
        new Blob(['\uFEFF', cols.join(',') + '\r\n', csv.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
        'Reverse-Lab-signed.csv'
      );
    };
    $('Png').onclick = () => {
      display();
      const page = document.createElement('canvas');
      page.width = 1550;
      page.height = 980;
      const g = page.getContext('2d');
      g.fillStyle = 'white';
      g.fillRect(0, 0, page.width, page.height);
      function label(s, x, y, size = 23, col = '#16344c', bold = false, max = 1420) {
        g.fillStyle = col;
        g.font = (bold ? 'bold ' : '') + size + 'px Arial';
        g.fillText(s, x, y, max);
      }
      label('Reverse Lab    /    Знаковые отклонения    /    Работа → CAD', 45, 57, 32, '#16344c', true);
      label(
        'Порог ±' +
          fmt(limit) +
          ' мм    ·    ' +
          samples.length +
          ' точек    ·    ниже ' +
          summary.below +
          '    ·    выше ' +
          summary.above +
          '    ·    без знака ' +
          (signed.counts.near + signed.counts.ambiguous),
        45,
        103
      );
      g.fillStyle = '#f0f5f8';
      g.fillRect(45, 136, 905, 650);
      const scale = Math.min(900 / canvas.width, 650 / canvas.height);
      g.drawImage(
        canvas,
        498 - (scale * canvas.width) / 2,
        461 - (scale * canvas.height) / 2,
        canvas.width * scale,
        canvas.height * scale
      );
      label('Пики |Δ| · мм и координаты XYZ', 985, 171, 24, '#16344c', true);
      label($('Policy').textContent, 985, 204, 18, '#476277', false, 503);
      summary.peaks.forEach((p, i) => {
        label(
          i + 1 + '   №' + p.sample + '     Δ ' + delta(p.signed_mm),
          985,
          247 + 62 * i,
          22,
          p.signed_mm > 0 ? '#a42219' : '#153e8b',
          true
        );
        label(p.xyz_mm.map(fmt).join(' / '), 985, 272 + 62 * i, 19, '#385671', false, 493);
      });
      label('− Внутри CAD', 45, 830, 23, '#154398', true);
      label('+ Снаружи CAD', 253, 830, 23, '#b72721', true);
      label('0 На поверхности', 480, 830, 23, '#117263', true);
      label('Серый · вблизи нуля    Фиолетовый · неопределённо', 715, 830, 21);
      label(
        (!$('Notice').hidden && mode === 'through' ? 'Сквозной вид. ' : '') +
          'Число меток на виде ' +
          ($('Visible').textContent.match(/\d+/)?.[0] || 0) +
          ' из ' +
          summary.peaks.length +
          '. Таблица содержит пики всей выборки.',
        45,
        880,
        21
      );
      label(
        'Отображение по выборке. Баллы не меняются. Тёмные синие и красные точки выходят за порог. ' +
          $('Display').selectedOptions[0].textContent +
          '.',
        45,
        919,
        20
      );
      label(
        'SHA-256 работы   ' +
          (report.source?.scan_sha256 || '—') +
          '    /    CAD   ' +
          (report.source?.mesh_sha256 || '—'),
        45,
        957,
        15
      );
      page.toBlob((blob) => download(blob, 'Reverse-Lab-signed.png'));
    };
    update();
    if (typeof ResizeObserver === 'function') {
      resize = new ResizeObserver(refresh);
      resize.observe(canvas);
    }
  }
}
