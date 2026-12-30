// UI conveniences do not modify measurement, ranking or comparison data.
export function mountWorkbench({ desk, selected, getReport, applyPair, decimalValue, canSetDatums }) {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, content) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (content != null) node.textContent = content;
    return node;
  };
  const makeIcon = (key) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + key);
    svg.append(use);
    return svg;
  };
  // Keep the example's provenance close to its name, including in the compact header.
  const source = $('exampleBanner'),
    slot = $('sampleSlot'),
    detail = source.querySelector('details');
  const shortName = el('span', 'sample-short');
  source.querySelector('.demo-tag').after(shortName);
  function exampleName() {
    const title = $('exampleTitle').textContent;
    shortName.textContent = title.includes('STEP')
      ? 'STEP'
      : title.includes('T-LESS')
        ? 'T-LESS'
        : title.includes('ICP')
          ? 'ICP'
          : title.includes('GigaBot')
            ? 'GigaBot'
            : '';
  }
  new MutationObserver(exampleName).observe($('exampleTitle'), { childList: true });
  exampleName();
  const place = document.createComment('example banner');
  source.before(place);
  const main = $('start');
  function placeExample() {
    const report = main.dataset.view === 'results';
    detail.open = false;
    if (report && source.parentElement !== slot) slot.append(source);
    if (!report && source.parentElement === slot) place.after(source);
  }
  new MutationObserver(placeExample).observe(main, { attributes: true, attributeFilter: ['data-view'] });
  placeExample();
  document.addEventListener('pointerdown', (e) => {
    if (!source.contains(e.target)) detail.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && detail.open) {
      detail.open = false;
      detail.querySelector('summary').focus();
    }
  });
  const targets = {
    inspection: 'scan',
    featureCheck: 'target',
    distribution: 'histogram',
    measurementsPanel: 'list',
    geometryDetails: 'cube',
    reviewPanel: 'edit',
    registrationPanel: 'target',
    criteriaOutcome: 'grid',
  };
  for (const a of document.querySelectorAll('#inspectionNav a')) {
    const name = targets[a.hash.slice(1)];
    if (name) a.prepend(makeIcon(name));
  }
  // Surface cards act as direction selectors. All numeric labels still come
  // from renderInsight and remain available even if the canvas is unavailable.
  const insight = $('insight');
  const dirs = ['insForward', 'insReverse'];
  function syncCards() {
    for (const card of insight.querySelectorAll('[data-dir]')) {
      card.setAttribute('aria-pressed', $(card.dataset.dir).getAttribute('aria-pressed') || 'false');
    }
  }
  function decorate() {
    const report = getReport();
    if (!report?.surface_comparison?.reference_to_source || $('inspection').hidden) return;
    const sc = report.surface_comparison;
    const metrics = [sc.source_to_reference, sc.reference_to_source];
    Array.from(insight.children).forEach((card, i) => {
      if (card.dataset.dir || !metrics[i]) return;
      const m = metrics[i],
        id = dirs[i],
        foot = card.querySelector('.insight-foot');
      card.dataset.dir = id;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.title = 'Открыть на карте · ' + card.getAttribute('aria-label');
      card.removeAttribute('aria-label');
      const ring = el('span', 'metric-ring');
      ring.setAttribute('aria-hidden', 'true');
      ring.style.setProperty('--extent', 360 * Math.min(1, Math.max(0, m.within)) + 'deg');
      ring.append(makeIcon(i ? 'cube' : 'scan'));
      card.prepend(ring);
      // The detail line is revealed on small screens by the shared summary control.
      foot.title =
        'RMS — среднеквадратичное отклонение. P95 — 95-й процентиль расстояний. Максимум по выборке.';
      card.onclick = () => {
        $(id).click();
        $('toMap').click();
        $('insCanvas').focus({ preventScroll: true });
      };
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.click();
        }
      };
    });
    syncCards();
  }
  new MutationObserver(decorate).observe(insight, { childList: true });
  for (const id of dirs)
    new MutationObserver(syncCards).observe($(id), { attributes: true, attributeFilter: ['aria-pressed'] });
  const more = el('button', 'metric-toggle', 'Отклонения · RMS, P95 и максимум');
  more.type = 'button';
  more.id = 'showMetrics';
  more.setAttribute('aria-controls', 'insight');
  more.setAttribute('aria-expanded', 'false');
  more.onclick = () => {
    const active = $('snapshot').classList.toggle('show-details');
    more.textContent = active ? 'Свернуть показатели' : 'Отклонения · RMS, P95 и максимум';
    more.setAttribute('aria-expanded', String(active));
  };
  $('snapshot').after(more);
  // A location tag is reused by dimensions and control sites. Avoid leaving
  // dimension actions beside an unrelated control point.
  const site = $('insSite'),
    steps = $('issueSteps');
  function resetSite() {
    if (site.hidden || !site.classList.contains('dimension-mode')) {
      site.classList.remove('dimension-mode');
      steps.hidden = true;
    }
  }
  new MutationObserver(resetSite).observe(site, { attributes: true, attributeFilter: ['hidden'] });
  $('controlRows').addEventListener(
    'click',
    (e) => {
      if (e.target.closest('[data-site]')) {
        site.classList.remove('dimension-mode');
        resetSite();
      }
    },
    true
  );

  const dialog = $('pairDialog'),
    input = $('pairFiles'),
    hint = $('pairHint');
  const units = [$('pairUnitA'), $('pairUnitB')];
  let pair = [],
    unitValues = [],
    needsConsent = false;
  const mesh = (f) => /\.(stp|step|stl)$/i.test(f.name);
  const step = (f) => /\.(stp|step)$/i.test(f.name);
  function openPicker() {
    input.value = '';
    input.click();
  }
  $('openPair').onclick = $('pairPick').onclick = openPicker;
  $('pairClose').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    pair = [];
    unitValues = [];
    input.value = '';
  });
  function ready() {
    const tol = decimalValue($('pairTol'));
    const ok = Number.isFinite(tol) && tol >= 1e-6 && tol <= 1e6;
    $('pairTol').setAttribute('aria-invalid', String(!ok));
    $('pairLimitError').hidden = ok;
    $('pairRun').disabled = !(
      ok &&
      pair.length === 2 &&
      units.every((s) => s.value) &&
      ($('pairAligned').checked || $('pairIcp').checked || (pair.every(mesh) && $('pairDatum').checked)) &&
      (!needsConsent || $('pairReplace').checked)
    );
    $('pairRun').textContent = $('pairDatum').checked ? 'Выбрать базы' : 'Сравнить';
    $('pairMm').hidden = units.every((s) => s.disabled || s.value === '1');
    $('pairMm').textContent = units.some((s) => s.disabled)
      ? 'Указать мм для файла без единиц'
      : 'Оба файла в миллиметрах';
  }
  function drawRoles() {
    $('pairDatumLine').hidden = !pair.every(mesh) || !canSetDatums();
    pair.forEach((f, i) => {
      const s = units[i];
      s.disabled = step(f);
      s.replaceChildren();
      if (s.disabled) s.add(new Option('Из STEP → мм', '1'));
      else
        for (const [val, text] of [
          ['', 'Единицы…'],
          ['1', 'мм'],
          ['10', 'см'],
          ['1000', 'м'],
        ])
          s.add(new Option(text, val));
      s.value = unitValues[i];
      $('pairName' + (i ? 'B' : 'A')).textContent = f.name;
    });
    $('pairSwap').disabled = !mesh(pair[0]);
    ready();
  }
  $('pairSwap').onclick = () => {
    if (!pair.every(mesh)) return;
    pair.reverse();
    unitValues.reverse();
    $('pairDatum').checked = $('pairAligned').checked = $('pairIcp').checked = false;
    drawRoles();
  };
  for (const [i, s] of units.entries())
    s.onchange = () => {
      unitValues[i] = s.value;
      ready();
    };
  $('pairMm').onclick = () => {
    unitValues = ['1', '1'];
    drawRoles();
  };
  dialog.addEventListener('input', ready);
  function stage(files) {
    if (!files.length) return;
    const invalid =
      files.length !== 2
        ? 'Выберите ровно два файла. Для проверки нескольких участников откройте «Серия работ».'
        : files.some((f) => !/\.(stp|step|stl|csv|ply)$/i.test(f.name))
          ? 'Поддерживаются STL, STEP, STP, PLY и CSV.'
          : !files.some(mesh)
            ? 'Нужен эталон в формате STL, STEP или STP.'
            : files.some((f) => !f.size || f.size > (step(f) ? 16 : 64) * 1048576)
              ? 'Пустой или слишком большой файл. Лимит для STEP — 16 МБ, для остальных файлов — 64 МБ.'
              : '';
    pair = [];
    $('pairSetup').hidden = $('pairRun').hidden = !!invalid;
    hint.textContent = invalid || 'Проверьте назначение файлов и единицы. Расчёт пройдёт на этом устройстве.';
    hint.classList.toggle('pair-invalid', !!invalid);
    if (!invalid) {
      pair = mesh(files[1]) ? files : files.reverse();
      unitValues = pair.map((f) => (step(f) ? '1' : ''));
      $('pairTol').value = source.hidden && $('tol').value ? $('tol').value : '0.15';
      $('pairDatum').checked = $('pairAligned').checked = $('pairIcp').checked = $('pairReplace').checked = false;
      needsConsent =
        desk.hasEdits() ||
        (source.hidden && !!(getReport() || ['scan', 'mesh', 'ref', 'regFile'].some((id) => selected(id))));
      $('pairConfirm').hidden = !needsConsent;
      $('pairWarning').hidden = !needsConsent;
      $('pairWarning').textContent = desk.hasEdits()
        ? 'После замены прошлый отчёт можно скачать с экрана файлов. Сохраните его до следующей замены.'
        : 'Контрольные точки и файл реперов будут сняты. Задание и ведомость сохранятся.';
      drawRoles();
    }
    if (!dialog.open) dialog.showModal();
  }
  input.onchange = () => stage(Array.from(input.files));
  $('pairRun').onclick = () => {
    ready();
    if ($('pairRun').disabled || pair.length !== 2 || !mesh(pair[1])) return;
    const roles = [...pair],
      scales = units.map((s) => s.value),
      limit = $('pairTol').value,
      icp = $('pairIcp').checked;
    dialog.close();
    applyPair(roles, scales, limit, icp, $('pairDatum').checked);
  };
  const canDrop = (e) =>
    ['files', 'results'].includes(main.dataset.view) &&
    !document.querySelector('dialog[open]') &&
    e.dataTransfer?.types.includes('Files') &&
    !e.target.closest('#batchPanel,#criteriaCard');
  document.addEventListener(
    'dragover',
    (e) => {
      if (canDrop(e)) e.preventDefault();
    },
    true
  );
  document.addEventListener(
    'drop',
    (e) => {
      if (!canDrop(e)) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files);
      if (files.length < 2) return;
      e.stopPropagation();
      stage(files);
    },
    true
  );
}
