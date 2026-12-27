let disposeFeatureCheck;

export function renderFeatureCheck(report, geometry, createWorker) {
  disposeFeatureCheck?.();
  disposeFeatureCheck = null;
  const panel = document.getElementById('featureCheck');
  panel.replaceChildren();
  panel.hidden = true;
  delete panel.dataset.state;
  const sc = report?.surface_comparison;
  if (!sc?.reference_to_source || !sc.source_to_reference || geometry?.length !== 2) return;
  const threshold = sc.source_to_reference.threshold_mm;
  if (threshold !== sc.reference_to_source.threshold_mm) return;
  const n = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 7 });
  const fmt = (x) => n.format(x);
  const kinds = [
    ['vertices', 'Вершины', 'вершина'],
    ['midpoints', 'Середины рёбер', 'середина ребра'],
    ['centroids', 'Центры граней', 'центр грани'],
  ];
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  panel.hidden = false;
  panel.innerHTML =
    '<header><div><h3 id="featureTitle">Мелкие детали</h3>' +
    '<p>Обе сетки · порог ' +
    fmt(threshold) +
    ' мм</p></div>' +
    '<button id="featureRun" class="ghost" type="button">Проверить сетки</button></header>' +
    '<p id="featureStatus" role="status" aria-atomic="true"></p>' +
    '<progress hidden aria-label="Ход проверки сеток"></progress><div id="featureResults"></div>' +
    '<p class="feature-limit">Проверяем вершины, середины рёбер и центры граней. Между этими точками возможны другие отклонения. На баллы не влияет.</p>';
  const run = panel.querySelector('#featureRun'),
    status = panel.querySelector('#featureStatus'),
    progress = panel.querySelector('progress'),
    output = panel.querySelector('#featureResults');
  let task;
  const stop = () => {
    task?.terminate();
    task = null;
  };
  disposeFeatureCheck = () => {
    stop();
    run.onclick = null;
  };
  function announce(state, message) {
    panel.dataset.state = state;
    progress.hidden = state !== 'running';
    status.textContent = message;
    run.textContent = state === 'running' ? 'Отменить' : 'Повторить проверку';
    window.dispatchEvent(new CustomEvent('reverse-lab-features', { detail: state }));
  }
  function show(features) {
    const exceeded = features.directions.some((d) => d.outside);
    const missed = [sc.source_to_reference, sc.reference_to_source].some(
      (s, i) => s.within === 1 && features.directions[i].outside
    );
    for (const [i, d] of features.directions.entries()) {
      const title = i ? 'CAD → работа' : 'Работа → CAD',
        card = node('div', '', 'feature-direction'),
        point = d.worst,
        kindName = kinds.find(([key]) => point.kind === key)[2];
      card.dataset.alert = String(!!d.outside);
      const row = node('div', '', 'feature-summary');
      row.append(node('h4', title), node('strong', 'Δ до ' + fmt(d.max_mm) + ' мм'));
      card.append(row, node('p', 'Вне порога ' + fmt(d.outside) + ' из ' + fmt(d.count) + ' проверок'));
      const dl = node('dl');
      for (const [key, label] of kinds)
        dl.append(node('dt', label), node('dd', fmt(d[key].outside) + ' из ' + fmt(d[key].count)));
      card.append(dl);
      const footer = node('div', '', 'feature-spot');
      const map = node('button', 'На карте', 'ghost');
      map.type = 'button';
      map.dataset.direction = String(i);
      map.setAttribute('aria-label', 'Показать максимум на карте · ' + title);
      map.onclick = () =>
        window.dispatchEvent(
          new CustomEvent('reverse-lab-focus', {
            detail: {
              center: point.xyz_mm,
              normal: point.normal,
              featureSource: i,
              distance: d.max_mm,
              radius: Math.max(threshold * 3, d.max_mm, 0.1),
              label: 'Сетка · ' + title + ' · ' + kindName + ' · Δ ' + fmt(d.max_mm) + ' мм',
            },
          })
        );
      const position = node('span', 'Максимум · ' + kindName);
      position.append(node('small', 'XYZ ' + point.xyz_mm.map(fmt).join(' / ') + ' мм'));
      footer.append(position, map);
      card.append(footer);
      output.append(card);
    }
    status.classList.toggle('feature-warn', exceeded);
    report.feature_inspection = features;
    announce(
      'done',
      missed
        ? 'Обнаружено отклонение, которое пропустила выборка. Откройте максимум на карте.'
        : exceeded
          ? 'Есть точки вне порога. Несколько точек могут относиться к одному дефекту.'
          : 'Во всех проверенных точках расстояние в пределах порога.'
    );
    const dir = features.directions[1].max_mm > features.directions[0].max_mm ? 1 : 0;
    run.textContent = 'На карте · Δ ' + fmt(features.directions[dir].max_mm) + ' мм';
    run.title = 'Максимум по точкам обеих сеток';
    run.className = 'button';
    run.onclick = () => output.querySelector('[data-direction="' + dir + '"]').click();
  }
  function failed(reason) {
    stop();
    announce('failed', 'Проверка не завершена. ' + reason + ' Частичные результаты не используются.');
  }
  run.onclick = () => {
    if (task) {
      stop();
      announce('cancelled', 'Проверка отменена. Частичные результаты не используются.');
      return;
    }
    progress.removeAttribute('value');
    announce('running', 'Проверяем обе сетки. Можно продолжать работу с картой.');
    try {
      const worker = (task = createWorker());
      worker.onmessage = ({ data }) => {
        if (worker !== task) return;
        if (data.progress) {
          progress.max = data.progress.total;
          progress.value = data.progress.done;
        } else if (data.features) {
          stop();
          show(data.features);
        } else failed(data.error || 'Нет данных.');
      };
      worker.onerror = worker.onmessageerror = () => {
        if (worker === task) failed('Не удалось выполнить расчёт.');
      };
      worker.postMessage({ inspectFeatures: true, meshes: geometry, threshold });
    } catch {
      failed('Не удалось запустить расчёт.');
    }
  };
  if (report.source?.type === 'synthetic_tab_example') run.click();
  else panel.dataset.state = 'ready';
}
