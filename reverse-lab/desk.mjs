// UI state lives in this tab. The report and the frozen rubric remain authoritative.
export function mountDesk({
  selected,
  pickedWithoutTransfer,
  getReport,
  changeInput,
  closeNavigation,
  decimalValue,
}) {
  const $ = (id) => document.getElementById(id);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const main = $('start'),
    sidebar = $('navigation'),
    narrow = matchMedia('(max-width:970px)');
  const sections = {
    files: 'Файлы и параметры',
    results: 'Анализ',
    criteria: 'Критерии задания',
    batch: 'Серия и ведомость',
  };
  const names = { files: 'Файлы', results: 'Анализ', criteria: 'Критерии', batch: 'Серия' };
  const nav = all('[data-desk],[data-go]'),
    anchors = all('#inspectionNav a');
  const menu = $('examplesToggle'),
    dialog = $('replaceDialog'),
    finder = $('finder');
  const samples = new WeakSet();
  const markSamples = (files) => {
    for (const file of files) if (file) samples.add(file);
  };
  let waiting = false,
    follow = true;
  let dirty = false,
    previous = null,
    reroute = null,
    allowOnce = null;
  const make = (tag, cls, label) => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = label;
    return node;
  };
  function jump(node, center = false) {
    if (!node) return;
    if (node.tagName === 'DETAILS') node.open = true;
    if (!node.matches('input,button,select,a,textarea,summary')) node.tabIndex = -1;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: center ? 'center' : 'start', behavior: 'instant' });
  }
  const positions = new Map();
  function show(view, restore = false) {
    if (view === 'results' && !getReport()) return;
    const from = main.dataset.view;
    if (from !== view) positions.set(from, window.scrollY);
    if (waiting) follow = false;
    main.classList.remove('loading-series');
    if (view === 'criteria') $('criteriaCard').open = true;
    if (view === 'batch') $('batchPanel').open = true;
    closeNavigation();
    menuState();
    main.dataset.view = view;
    sync();
    const top = restore && from !== view ? positions.get(view) || 0 : 0;
    window.scrollTo({ top, behavior: 'instant' });
    if (document.activeElement?.closest('#navigation,#mobileNav,.main')) main.focus({ preventScroll: true });
  }
  function sync() {
    if (main.dataset.view === 'results' && !getReport()) main.dataset.view = 'files';
    const view = main.dataset.view;
    const judged = !$('quickJury').hidden;
    $('judgeJump').hidden = !judged;
    main.classList.toggle('judging', judged);
    $('newCheck').hidden = judged && view === 'results';
    $('goJudge').hidden = !$('newCheck').hidden;
    $('viewTitle').textContent =
      judged && view === 'results'
        ? 'Работа ' + $('returnBatch').textContent.split('·').at(-1).trim()
        : (narrow.matches ? names : sections)[view];
    for (const node of nav) {
      const key = node.dataset.desk || node.dataset.go;
      if (key === view) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
      if (key === 'results') {
        node.setAttribute('aria-disabled', String(!getReport()));
        node.title = getReport() ? 'Открыть текущий расчёт' : 'Сначала выполните проверку';
      }
    }
    const empty = !selected('scan') && !selected('mesh') && !selected('ref') && !getReport();
    $('quickExamples').hidden = !empty || !!$('regFile').files?.length || waiting;
    const label =
      empty && view === 'files'
        ? 'Выбрать работу'
        : all('.example[aria-pressed=true]').length || empty
          ? 'Свои файлы'
          : 'Новая проверка';
    $('newCheck').querySelector('span').textContent = label;
    $('newCheck').dataset.pick = String(empty && view === 'files' && !$('status').classList.contains('busy'));
    if (view === 'results') requestAnimationFrame(markSection);
  }
  $('criteriaCard').querySelector('summary').onclick = $('batchPanel').querySelector('summary').onclick = (
    e
  ) => e.preventDefault();
  for (const node of all('[data-step]'))
    node.addEventListener('click', (e) => {
      e.preventDefault();
      show(node.dataset.step, true);
    });
  for (const node of all('[data-go]'))
    node.onclick = () => document.querySelector('[data-desk="' + node.dataset.go + '"]').click();
  for (const node of all('[data-fire]')) node.onclick = () => $(node.dataset.fire).click();
  document.querySelector('.edit-link').onclick = (e) => {
    e.preventDefault();
    show('files');
    jump($('settingsCard'));
  };
  document.querySelector('.brand').onclick = (e) => {
    e.preventDefault();
    show(getReport() ? 'results' : 'files');
  };
  $('railToggle').onclick = () => {
    const folded = document.body.classList.toggle('folded');
    $('railToggle').setAttribute('aria-expanded', String(!folded));
    window.dispatchEvent(new Event('resize'));
  };
  function menuState() {
    const open = narrow.matches && menu.getAttribute('aria-expanded') === 'true';
    document.body.classList.toggle('menu-open', open);
    for (const node of [main, $('mobileNav'), document.querySelector('.topbar')]) node.inert = open;
    if (open) $('closeMenu').focus({ preventScroll: true });
  }
  new MutationObserver(menuState).observe(menu, { attributes: true, attributeFilter: ['aria-expanded'] });
  $('closeMenu').onclick = () => {
    closeNavigation();
    queueMicrotask(() => menu.focus());
  };
  narrow.addEventListener('change', () => {
    closeNavigation();
    menuState();
    sync();
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (!document.body.classList.contains('menu-open')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeNavigation();
        menuState();
        menu.focus();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = all('#navigation a[href], #navigation button').filter((n) => n.getClientRects().length);
      if (e.shiftKey && document.activeElement === items[0]) {
        e.preventDefault();
        items.at(-1).focus();
      } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
        e.preventDefault();
        items[0].focus();
      }
    },
    true
  );
  // A preflight hint routes to the precise unresolved field. The worker's validation still runs.
  const units = { scan: 'scale', mesh: 'meshScale', ref: 'refScale' };
  const fix = $('fixInput'),
    caption = $('runCaption');
  function preflight() {
    const validDistance = (field) => {
      const n = decimalValue(field);
      return n >= 1e-6 && n <= 1e6;
    };
    const scan = selected('scan'),
      mesh = selected('mesh'),
      ref = selected('ref'),
      reg = $('regFile').files[0];
    const labels = { scan: 'работа', mesh: 'эталон CAD', ref: 'контрольные точки' };
    const retained = Object.keys(units).filter((id) => samples.has(selected(id)));
    const mixed =
      retained.length && Object.keys(units).some((id) => selected(id) && !samples.has(selected(id)));
    const info = $('demoWarning');
    info.hidden = !mixed;
    info.textContent = mixed
      ? 'В проверке остались учебные данные (' +
        retained.map((id) => labels[id]).join(', ') +
        '). Проверьте выбор файлов.'
      : '';
    for (const id of Object.keys(units))
      $(id).closest('article').classList.toggle('sample-file', retained.includes(id));
    const model = /\.(stl|step|stp)$/i.test(scan?.name || '');
    const unresolved = Object.keys(units).filter((id) => selected(id) && !$(units[id]).value);
    $('setMM').hidden = !unresolved.length;
    $('setMM').textContent =
      'Указать мм для ' + (unresolved.length === 1 ? 'файла' : 'всех (' + unresolved.length + ')');
    $('setMM').onclick = () => {
      for (const id of unresolved) $(units[id]).value = '1';
      changeInput('settings');
    };
    for (const id of Object.keys(units)) {
      const field = $(units[id]);
      const auto = field.disabled && !!selected(id);
      field.closest('.file-units').classList.toggle('auto-unit', auto);
      field.closest('.file-units').querySelector('label').textContent = auto
        ? 'Из STEP → мм'
        : { scan: 'Единицы работы', mesh: 'Единицы CAD', ref: 'Единицы точек' }[id];
    }
    const cadMode = !scan && mesh;
    let issue;
    for (const id of ['scan', 'mesh', 'ref']) {
      const file = selected(id);
      if (!file) continue;
      const limit = /\.(step|stp)$/i.test(file.name) ? 16 : 64;
      if (
        !$(id)
          .accept.split(',')
          .some((ext) => file.name.toLowerCase().endsWith(ext))
      )
        issue = [id, 'Проверьте формат файла', $(id).accept, 'Заменить файл'];
      else if (!file.size || file.size > limit * 1048576)
        issue = [
          id,
          !file.size ? 'Пустой файл' : 'Превышен размер файла',
          'До ' + limit + ' МБ на файл.',
          'Заменить файл',
        ];
      if (issue) break;
    }
    if (!issue) {
      if (!scan && !mesh)
        issue = [
          'scan',
          'Добавьте работу или эталон',
          'Выберите файл на устройстве или откройте учебный пример.',
          'Выбрать работу',
        ];
      else if (scan && (model || mesh || ref || reg) && !$('scale').value)
        issue = ['scale', 'Укажите единицы работы', 'Проверьте масштаб исходного файла.', 'Выбрать единицы'];
      else if (mesh && !$('meshScale').value)
        issue = [
          'meshScale',
          'Укажите единицы эталона',
          'Масштаб работы и эталона задаётся отдельно.',
          'Выбрать единицы',
        ];
      else if (!cadMode && ref && !$('refScale').value)
        issue = [
          'refScale',
          'Укажите единицы контрольных точек',
          'Выберите единицы для CSV или PLY.',
          'Выбрать единицы',
        ];
      else if (scan && mesh && !validDistance($('tol')))
        issue = [
          'tol',
          'Проверьте порог отклонения',
          'От 0,000001 до 1 000 000 мм. Например, 0,15.',
          'Указать порог',
        ];
      else if (scan && ref && !validDistance($('radius')))
        issue = [
          'radius',
          'Проверьте радиус контроля',
          'От 0,000001 до 1 000 000 мм. Например, 0,15.',
          'Указать радиус',
        ];
      else if (scan && reg && ($('aligned').checked || $('icp').checked))
        issue = [
          'regClear',
          'Выберите один способ совмещения',
          'Удалите CSV реперов или снимите флажок совмещения.',
          'Проверить реперы',
        ];
      else if (
        scan &&
        reg &&
        (!(decimalValue($('regTol')) >= 1e-6 && decimalValue($('regTol')) <= 1e6) || reg.size > 262144)
      )
        issue = [
          'regTol',
          'Проверьте файл и порог реперов',
          'Порог от 0,000001 до 1 000 000 мм. CSV до 256 КБ.',
          'К реперам',
        ];
      else if (scan && !mesh && ($('icp').checked || (model && ref)))
        issue = [
          'mesh',
          'Требуется эталон CAD',
          'Загрузите модель эталона в формате STL или STEP.',
          'Выбрать эталон',
        ];
      else if (scan && (mesh || ref) && !reg && !$('aligned').checked && !$('icp').checked)
        issue = [
          'aligned',
          'Укажите способ совмещения',
          mesh
            ? 'Подтвердите координаты, выберите ICP, базы или загрузите реперы.'
            : 'Подтвердите координаты или загрузите реперы.',
          'К совмещению',
        ];
    }
    $('chooseDatums').hidden = !(model && mesh && !reg && !waiting && !$('criteriaFreeze').hidden && (!issue || issue[0] === 'aligned'));
    const [target, title, detail, action] =
      issue ||
      (cadMode
        ? ['', 'Эталон готов к настройке', 'Назначьте точки без загрузки работы.']
        : [
            '',
            mesh || ref ? 'Всё готово к сравнению' : 'Готово к диагностике',
            mesh || ref
              ? 'Проверьте единицы, пороги и способ совмещения.'
              : 'Проверка одного файла без сравнения с эталоном.',
          ]);
    caption.querySelector('b').textContent = title;
    caption.querySelector('span').textContent = detail;
    fix.hidden = !issue;
    fix.textContent = action || '';
    $('run').hidden = !!issue || !!cadMode;
    $('cadOnly').hidden = !mesh || !$('meshScale').value || !!(cadMode && issue);
    $('cadOnly').className = cadMode ? 'button' : 'ghost';
    fix.onclick = () => {
      if (target.startsWith('reg')) $('regOptions').open = true;
      const field = $(target);
      if (field.type === 'file') field.click();
      else jump(field, true);
    };
  }
  for (const node of all('#settingsCard input[inputmode=decimal]')) node.addEventListener('input', preflight);
  for (const item of all('.align-choices .alignment'))
    item.onclick = (e) => {
      if (!e.target.closest('label,input')) item.querySelector('input').click();
    };
  $('nextWork').onclick = () => {
    document.querySelector('[data-clear=scan]').click();
    $('regFile').value = '';
    $('regOptions').open = false;
    $('icp').checked = $('aligned').checked = false;
    $('scale').value = '';
    changeInput();
    show('files');
    jump($('scan'), true);
  };
  const navBox = $('inspectionNav');
  new MutationObserver(() => {
    document.querySelector('.back-to-list').hidden = $('returnBatch').hidden;
  }).observe($('returnBatch'), { attributes: true, attributeFilter: ['hidden'] });
  $('goJudge').onclick = () => $('judgeJump').click();
  new MutationObserver(sync).observe($('quickJury'), { attributes: true, attributeFilter: ['hidden'] });
  function markSection() {
    if (main.dataset.view !== 'results') return;
    const visible = anchors.filter((a) => !a.hidden && a.id !== 'judgeJump');
    const line = navBox.getBoundingClientRect().bottom + 24;
    let current = visible[0];
    let closest = -Infinity;
    for (const a of visible) {
      const top = $(a.hash.slice(1)).getBoundingClientRect().top;
      if (top <= line && top >= closest) {
        closest = top;
        current = a;
      }
    }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4)
      current = visible.at(-1);
    for (const a of visible) {
      if (a === current) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    }
  }
  let frame = 0;
  window.addEventListener(
    'scroll',
    () => {
      if (!frame && main.dataset.view === 'results')
        frame = requestAnimationFrame(() => {
          frame = 0;
          markSection();
        });
    },
    { passive: true }
  );
  for (const a of anchors)
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const id = a.hash.slice(1);
      if (id === 'controlSummary') $('controlDetails').open = true;
      if (id === 'criteriaOutcome') $('criteriaOutcome').querySelector('details').open = true;
      jump($(id));
      if (id === 'quickJury') $('quickChoice')?.focus({ preventScroll: true });
      if (id === 'reviewPanel') $('reviewCode').focus({ preventScroll: true });
      const edge = a.getBoundingClientRect().left - navBox.getBoundingClientRect().left;
      if (edge < 0 || edge + a.offsetWidth > navBox.clientWidth) navBox.scrollLeft += edge - 16;
      markSection();
    });
  const watch = $('watchList');
  function summary() {
    const r = getReport();
    if (!r) return;
    $('nextWork').hidden =
      !selected('mesh') ||
      !!document.querySelector('.example[aria-pressed=true]') ||
      !$('returnBatch').hidden;
    for (const a of anchors) {
      const node = $(a.hash.slice(1));
      a.hidden = node.hidden || (node === $('primaryOrbit') && !node.children.length);
      a.removeAttribute('aria-current');
    }
    navBox.hidden = false;
    navBox.scrollLeft = 0;
    watch.replaceChildren();
    function action(text, id, warn = false, before) {
      const btn = make('button', warn ? 'attention' : '', text + ' →');
      btn.type = 'button';
      btn.onclick = () => {
        before?.();
        navBox.querySelector('[href="#' + id + '"]').click();
      };
      watch.append(btn);
      return btn;
    }
    document.querySelector('.back-to-list').hidden = $('returnBatch').hidden;
    if (!$('demoWarning').hidden) {
      const warning = make('button', 'attention', 'Используются учебные файлы →');
      warning.onclick = () => show('files');
      watch.append(warning);
    }
    const reg = r.registration;
    if (reg) {
      const icp = reg.method === 'rigid_icp', datum = reg.method === 'datum_planes',
        ok = reg.status === 'OK';
      action(
        datum ? 'Базы A / B / C · проверить' : ok
          ? icp
            ? 'ICP · проверьте ориентацию'
            : 'Реперы · проверено'
          : icp
            ? 'ICP · совмещение не подтверждено'
            : 'Проверьте совмещение',
        'registrationPanel',
        !ok || icp || datum
      );
    }
    if (r.source?.geometry_comparison_blocked || r.mesh_invalid_for_distance)
      action('Сравнение ограничено · проверьте сетку', 'geometryDetails', true);
    if (/Порог близок/.test($('cadInfo').textContent))
      action('Порог близок к погрешности STEP', 'cadInfo', true);
    const extra = r.feature_inspection;
    if (extra?.directions.some((d) => d.outside)) {
      const max = Math.max(...extra.directions.map((d) => d.max_mm));
      const btn = action(
        'Сетка · до ' + max.toLocaleString('ru-RU', { maximumSignificantDigits: 6 }) + ' мм',
        'featureCheck',
        true
      );
      btn.id = 'showFeatureMax';
      btn.title = 'Показать на карте наибольшее отклонение среди проверенных точек сеток';
      btn.onclick = () => {
        const i = extra.directions.findIndex((d) => d.max_mm === max);
        $('featureResults')
          .querySelector('[data-direction="' + i + '"]')
          .click();
      };
    }
    const sites = r.surface_comparison?.control_sites;
    if (sites)
      action(
        'Точки вне допуска или эталона · ' + (sites.outside + sites.off_reference),
        'controlSummary',
        !!(sites.outside + sites.off_reference)
      );
    const data = r.measurements;
    if (data?.mode === 'comparison') {
      for (const [key, label] of [
        ['outside', 'Размеры вне допуска'],
        ['review', 'Требуют проверки'],
      ]) {
        if (data.counts[key]) {
          const warning = action(label + ' · ' + data.counts[key], 'measurementsPanel', true, () => {
            $('meKind').value = '';
            if ($('meFind')) $('meFind').value = '';
            document.querySelector('[data-me-filter="' + key + '"]').click();
          });
          warning.dataset.issue = key;
          warning.title = 'Открыть список · ' + label;
          warning.replaceChildren(
            make('span', 'wide-label', label),
            make('span', 'short-label', key === 'outside' ? 'Вне допуска' : 'Проверить'),
            make('b', '', String(data.counts[key]))
          );
        }
      }
      if (data.modified_after_analysis) action('Допуски изменены', 'measurementsPanel', true);
    }
    if (!$('criteriaOutcome').hidden) {
      const cr = r.criteria_report;
      const preliminary = !cr.fixed_before_analysis;
      action(
        (preliminary ? 'Демо · ' : 'Баллы · ') + $('criteriaScore').textContent,
        'criteriaOutcome',
        preliminary || cr.critical_fail || cr.unknown
      );
    }
    if (r.surface_probes?.length) {
      const poses = make('button', '', 'Замеры на карте · ' + r.surface_probes.length + ' →');
      poses.type = 'button';
      poses.onclick = () => {
        const el = $('insRecords');
        el.open = true;
        jump(el);
      };
      watch.append(poses);
    }
    if (
      !$('inspection').hidden &&
      !$('measurementsPanel').hidden &&
      $('measurementsPanel').dataset.mappable
    ) {
      const total = $('measurementsPanel').dataset.mappable;
      const button = make('button', 'map-issues', '');
      button.append(
        make('span', 'wide-label', 'Показать на карте'),
        make('span', 'short-label', 'На карте'),
        make('b', '', total)
      );
      button.setAttribute(
        'aria-description',
        'Показать замечания на карте · ' + total + ' из ' + (data.counts.outside + data.counts.review)
      );
      button.id = 'walkIssues';
      button.type = 'button';
      button.title =
        'Можно показать на карте ' +
        total +
        ' из ' +
        (data.counts.outside + data.counts.review) +
        ' замечаний. Для остальных откройте список размеров.';
      button.setAttribute('aria-controls', 'inspection');
      button.onclick = () => $('meWalkFirst')?.click();
      watch.append(button);
    }
    watch.hidden = !watch.children.length;
    watch.classList.toggle(
      'dim-only',
      !!watch.children.length &&
        Array.from(watch.children).every((b) => b.dataset.issue || b.id === 'walkIssues')
    );
    $('snapshot').classList.toggle(
      'paired',
      !$('inspection').hidden && !$('insight').hidden && $('insight').children.length === 2
    );
    $('snapshot').classList.toggle('few', watch.children.length > 0 && watch.children.length <= 3);
    requestAnimationFrame(markSection);
  }
  $('measurementsPanel').addEventListener('reverse-lab-tolerance', () => {
    dirty = true;
    summary();
  });
  window.addEventListener('reverse-lab-features', (e) => {
    if (e.detail === 'done') summary();
  });
  window.addEventListener('reverse-lab-probes', () => {
    dirty = true;
    $('reportHint').textContent = 'Изменения в этой вкладке';
    summary();
  });
  // Guard intentional replacement and keep a single recoverable report in memory on an input edit.
  const recover = make('button', 'ghost', 'Скачать прошлый отчёт');
  recover.type = 'button';
  recover.hidden = true;
  document.querySelector('.hero').append(recover);
  recover.onclick = () => {
    const a = make('a', '', '');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(previous, null, 2)], { type: 'application/json' }));
    a.download = 'reverse-lab-previous.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    previous = null;
    recover.hidden = true;
  };
  function beforeReset() {
    positions.delete('results');
    if (dirty && getReport()) {
      previous = getReport();
      recover.hidden = false;
    }
    dirty = false;
    $('reportHint').textContent = '';
  }
  $('reviewPanel').addEventListener('input', () => {
    dirty = true;
    $('reportHint').textContent = 'Изменения в этой вкладке';
  });
  function saved() {
    dirty = false;
    $('reportHint').textContent = 'Начата загрузка JSON';
  }
  window.addEventListener('beforeunload', (event) => {
    if (dirty || previous) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  document.addEventListener(
    'click',
    (e) => {
      const button = e.target.closest('button.example,#newCheck,#nextWork');
      if (!button || button === allowOnce) return;
      if (button.id === 'newCheck' && button.dataset.pick === 'true' && !waiting) {
        e.stopImmediatePropagation();
        e.preventDefault();
        $('scan').click();
        return;
      }
      const own = ['mesh', 'scan', 'ref', 'regFile'].some(
        (id) => $(id).files?.length || pickedWithoutTransfer.has(selected(id))
      );
      if (!dirty && (!own || button.id === 'nextWork')) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      closeNavigation();
      reroute = button;
      dialog.returnValue = '';
      dialog.querySelector('p').textContent =
        button.id === 'nextWork'
          ? 'Работа и её заключение будут сброшены. Эталон, точки и пороги сохранятся.'
          : 'Открытый расчёт и файлы будут сброшены. Задание и ведомость останутся в этой вкладке.';
      $('saveBefore').hidden = !getReport();
      dialog.showModal();
    },
    true
  );
  // A worksheet decision is already stored in the series. Only prompt if
  // there are separate individual observations that the next run would clear.
  function guardInspection(id, open) {
    if (!dirty || !getReport()) return false;
    reroute = open;
    dialog.returnValue = '';
    dialog.querySelector('p').textContent =
      'В индивидуальном отчёте есть несохранённые изменения. Перед открытием ' +
      id +
      ' можно скачать JSON с замерами и заключением. Записанные решения останутся в ведомости.';
    $('saveBefore').hidden = false;
    dialog.showModal();
    return true;
  }
  dialog.onclose = () => {
    const next = reroute;
    reroute = null;
    if (!next || !['save', 'replace'].includes(dialog.returnValue)) return;
    if (dialog.returnValue === 'save') $('download').click();
    dirty = false;
    if (typeof next === 'function') return next();
    allowOnce = next;
    next.click();
    allowOnce = null;
  };
  function opening() {
    if (main.dataset.view === 'files') {
      main.classList.add('loading-series');
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }
  function status(kind) {
    if (kind !== 'busy') main.classList.remove('loading-series');
    if (kind === 'busy' && !waiting) follow = true;
    waiting = kind === 'busy';
    const feedback = $('status').parentElement;
    feedback.hidden = !$('status').textContent || kind === 'done';
    feedback.dataset.running = String(waiting);
    $('cancelBusy').hidden = !waiting;
    sync();
    if (kind === 'warn' && !getReport()) {
      if (main.dataset.view !== 'files' && follow) show('files');
      $('status').scrollIntoView({ block: 'center' });
    }
    main.setAttribute('aria-busy', String(kind === 'busy'));
  }
  // Palette commands call existing controls, preserving all validation and confirmation handlers.
  const query = $('findQuery'),
    list = $('findList');
  let choices = [],
    index = 0,
    demosOnly = false;
  function paintChoice() {
    for (const [i, b] of choices.entries()) b.classList.toggle('highlight', index === i);
    choices[index]?.scrollIntoView({ block: 'nearest' });
  }
  function results() {
    list.replaceChildren();
    choices = [];
    index = 0;
    const term = query.value.trim().toLowerCase().replaceAll('ё', 'е');
    const add = (name, action, group, keys = '') => {
      if (!(name + ' ' + keys).toLowerCase().replaceAll('ё', 'е').includes(term)) return;
      const b = make('button', 'find-result', name);
      b.append(make('small', '', group));
      b.type = 'button';
      b.onclick = () => {
        finder.close();
        action();
      };
      list.append(b);
      choices.push(b);
    };
    if (!demosOnly) {
      for (const [key, title] of Object.entries(sections))
        if (key !== 'results' || getReport())
          add(title, () => document.querySelector('[data-desk="' + key + '"]').click(), 'Раздел');
      if (getReport()) {
        for (const a of anchors)
          if (!a.hidden)
            add(
              a.textContent,
              () => {
                show('results');
                a.click();
              },
              'Анализ'
            );
        add('Скачать отчёт JSON', () => $('download').click(), 'Отчёт');
        add(
          'Печать / PDF',
          () => {
            show('results');
            $('print').click();
          },
          'Отчёт'
        );
      }
      add(
        'Методика, форматы и ограничения',
        () => {
          show('files');
          jump($('methods'));
        },
        'Справка',
        'помощь'
      );
      if (!recover.hidden) add('Скачать прошлый отчёт', () => recover.click(), 'Отчёт', 'JSON');
      if (!$('quickJury').hidden)
        add(
          'К решению по работе',
          () => {
            show('results');
            $('goJudge').click();
          },
          'Серия',
          'эксперт'
        );
      if (!$('metrologyPanel').hidden) {
        for(const b of document.querySelectorAll('.mt-tabs button:not([hidden])'))
          add(b.textContent,()=>{show('results');b.click();$('toMetro').click()},'Метрология','базы сечения карта контроль');
      }
      add('Оценочный лист · Excel', () => $('openSheet').click(), 'Жюри', 'Профессионалы чемпионат форма ведомость xlsx субкритерии');
      add('Начать новую проверку', () => $('newCheck').click(), 'Действие', 'свои файлы');
    }
    for (const node of all('.example'))
      add(
        node.querySelector('b').textContent,
        () => node.click(),
        'Пример',
        node.querySelector('small').textContent
      );
    if (!choices.length) list.append(make('p', '', 'Совпадений нет. Измените запрос.'));
    paintChoice();
  }
  function openSearch(demos = false) {
    closeNavigation();
    demosOnly = demos;
    query.value = '';
    query.placeholder = demos ? 'Поиск примера…' : 'Действие или пример…';
    finder.showModal();
    query.focus();
    results();
  }
  query.oninput = results;
  query.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      choices[index]?.click();
    }
    if (!choices.length || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    index = (index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
    paintChoice();
  };
  $('openFinder').onclick = () => openSearch();
  $('findDemo').onclick = () => openSearch(true);
  $('findClose').onclick = () => finder.close();
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.isComposing) return;
    if (
      ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') ||
      (e.key === '?' && !e.target.closest('input,select,textarea,[contenteditable]'))
    ) {
      e.preventDefault();
      openSearch();
    }
  });
  sync();
  preflight();
  function displayResult() {
    if (follow) show('results');
    else sync();
  }
  return {
    show,
    sync,
    status,
    preflight,
    opening,
    guardInspection,
    hasEdits: () => dirty,
    markEdited(){dirty=true;$('reportHint').textContent='Изменения в этой вкладке';},
    beforeReset,
    summary,
    saved,
    displayResult,
    markSamples,
  };
}
