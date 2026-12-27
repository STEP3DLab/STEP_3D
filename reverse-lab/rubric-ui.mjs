// Progressive enhancement of the assignment editor. All scoring and freezing
// still use the original rubric and its canonical validation function.
export function mountRubricUX({ draft, validate, selected, decimalValue }) {
  const get = (id) => document.getElementById(id);
  const card = get('criteriaCard');
  if (!card || card.dataset.editor) return;
  card.dataset.editor = 'ready';
  const inner = card.querySelector('.criteria-inner'),
    intro = inner.querySelector('.criteria-intro'),
    fields = inner.querySelector('.criteria-fields'),
    sites = inner.querySelector('.assignment-sites'),
    rows = get('criteriaRows'),
    foot = inner.querySelector('.criteria-foot'),
    sum = get('criteriaSum'),
    status = get('criteriaStatus'),
    lock = get('criteriaLockState'),
    name = get('criteriaName'),
    mesh = get('criteriaMesh'),
    ref = get('criteriaRef'),
    meshUnit = get('criteriaMeshScale'),
    refUnit = get('criteriaRefScale'),
    bind = get('criteriaBind'),
    add = get('criteriaAdd'),
    freeze = get('criteriaFreeze'),
    rerun = get('criteriaRerun');
  const make = (tag, cls = '', text = '') => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  function button(id, label, cls = 'ghost') {
    const b = make('button', cls, label);
    b.type = 'button';
    b.id = id;
    return b;
  }
  const linkToFiles = () => document.querySelector('[data-step="files"]')?.click();
  const toolbar = make('div', 'rb-tools');
  const replacement = make('div', 'rb-replace');
  const acceptTemplate = button('rubricReplace', 'Заменить критерии', 'ghost');
  const cancelTemplate = button('rubricCancel', 'Оставить черновик', 'ghost');
  const replacementInfo = make('span', '', 'Шаблон заменит текущие критерии и название задания.');
  replacementInfo.id = 'rubricReplaceInfo';
  replacement.setAttribute('role', 'group');
  replacement.setAttribute('aria-labelledby', replacementInfo.id);
  replacement.append(replacementInfo, cancelTemplate, acceptTemplate);
  replacement.hidden = true;
  const templates = make('div', 'rb-templates'),
    imports = make('div', 'rb-imports'),
    exports = make('div', 'rb-exports');
  const setup = make('div', 'rb-setup');
  const lockedName = make('strong', 'rb-title');
  const hashes = make('details', 'rb-technical');
  const summary = make('summary', '', 'Единицы и SHA-256');
  const attachment = make('div', 'rb-bound');
  const fileLabel = make('span', 'rb-file');
  const fileInfo = make('span', 'rb-source');
  const fileLink = button('rubricFiles', 'К файлам', 'rb-link');
  const names = make('div');
  const help = make('details', 'rb-help');
  const guide = make('summary', '', 'Как передать задание');
  const progress = make('div', 'rb-progress'),
    weight = make('div', 'rb-weight'),
    meter = make('div', 'rb-meter');
  const counts = make('span', 'rb-counts'),
    balance = make('b', 'rb-balance'),
    distribute = button('rubricBalance', 'Разделить поровну', 'rb-link');
  const ready = make('div', 'rb-ready'),
    hint = make('div', 'rb-hint'),
    jump = button('rubricFix', 'Исправить', 'rb-link');
  const batch = button('rubricBatch', 'Перейти к серии →', 'button');
  const helpText = make(
    'p',
    'muted',
    'Пример содержит учебные пороги и веса. Согласуйте их с жюри до начала проверки. Привязка сверяет выбранные файлы по их контрольным суммам.'
  );
  const empty = make('div', 'rb-empty');
  const legend = make(
    'p',
    'rb-legend',
    'Вес задаёт число баллов за выполненное условие. Нарушение критического условия отмечается в протоколе независимо от суммы баллов.'
  );
  const settings = make('div', 'rb-settings');
  const divider = make('div', 'rb-heading');
  const lockedTable = make('div', 'rb-read');
  const readOnly = make('div', 'rb-lock-note');
  const pointNote = make('span', 'rb-points');

  // Retain original input and button nodes, their handlers and their focusability.
  const [pkgText, sessionText] = inner.querySelectorAll(':scope > p.muted');
  const previousTools = Array.from(inner.querySelectorAll(':scope > .criteria-actions'));
  const packImport = get('packageImport').closest('label'),
    criteriaImport = get('criteriaImport').closest('label');
  get('criteriaExample').textContent = 'Скан и CAD';
  get('criteriaSurfaceExample').textContent = 'Две модели';
  get('criteriaExample').title =
    'Заменить критерии учебным шаблоном для PLY или CSV и привязать выбранные файлы';
  get('criteriaSurfaceExample').title =
    'Заменить критерии учебным шаблоном для STL или STEP и привязать выбранные файлы';
  const renameImport = (label, caption) => {
    for (const node of label.childNodes) if (node.nodeType === Node.TEXT_NODE) node.textContent = '';
    label.prepend(document.createTextNode(caption));
  };
  renameImport(packImport, 'Открыть пакет');
  renameImport(criteriaImport, 'Импорт критериев');
  get('criteriaExport').textContent = 'Критерии JSON';
  get('criteriaExport').title = 'Сохранить критерии без файлов эталона';
  const exampleLabel = make('span', 'rb-caption', 'Учебный шаблон');
  templates.append(exampleLabel, get('criteriaSurfaceExample'), get('criteriaExample'));
  imports.append(criteriaImport, packImport);
  exports.append(get('criteriaExport'), get('packageExport'));
  toolbar.append(templates, imports, exports);
  intro.after(toolbar, replacement);
  for (const old of previousTools) old.remove();

  names.append(fileLabel, fileInfo);
  fileLink.onclick = linkToFiles;
  attachment.append(names, bind, fileLink);
  bind.textContent = 'Привязать файлы';
  const nameLabel = name.closest('label');
  nameLabel.append(lockedName);
  setup.append(nameLabel, attachment);
  hashes.append(summary);
  fields.before(setup, settings);
  hashes.append(fields);
  settings.append(hashes, sites);
  sites.querySelector('label').lastChild.textContent = ' Контрольные точки на модели';
  sites.querySelector('label').append(pointNote);
  sites.querySelector('p').textContent =
    'Отклонения в точках проверяются отдельно и не меняют баллы выборки.';

  meter.setAttribute('aria-hidden', 'true');
  weight.setAttribute('role', 'status');
  weight.append(sum, meter, balance);
  progress.append(weight, counts, distribute);
  divider.append(make('h3', '', 'Критерии'), add);
  add.textContent = '+ Добавить критерий';
  empty.append(
    make('strong', '', 'Пока нет критериев'),
    make('span', '', 'Выберите шаблон или добавьте первое условие.')
  );
  rows.before(divider, progress, empty);
  rows.after(lockedTable, legend);
  ready.append(hint, jump);
  hint.setAttribute('role', 'status');
  foot.prepend(ready);
  foot.append(batch);
  batch.onclick = () => get('batchOpen').click();
  readOnly.textContent = 'После фиксации изменения доступны в новом черновике.';
  help.append(guide, helpText, pkgText, sessionText);
  status.after(readOnly, help);
  const context = new WeakMap();
  let focusTarget,
    undo = null,
    balanceInProgress = false;
  // The host template handlers replace the full draft. Ask in place only if
  // an expert has already customized it, without interrupting the first use.
  let edited = false,
    pendingTemplate = null;
  function closeReplacement() {
    pendingTemplate = null;
    replacement.hidden = true;
  }
  templates.addEventListener(
    'click',
    (event) => {
      const target = event.target.closest('button');
      if (!target || !edited || freeze.hidden) return;
      event.stopPropagation();
      event.preventDefault();
      pendingTemplate = target;
      replacementInfo.textContent =
        'Шаблон «' + target.textContent + '» заменит текущие критерии и название задания.';
      replacement.hidden = false;
      cancelTemplate.focus();
    },
    true
  );
  cancelTemplate.onclick = () => {
    pendingTemplate?.focus();
    closeReplacement();
  };
  replacement.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') cancelTemplate.click();
  });
  acceptTemplate.onclick = () => {
    const target = pendingTemplate;
    closeReplacement();
    edited = false;
    target?.focus();
    target?.click();
  };
  // Only verify local files already bound by the user or a loaded assignment.
  // Never update the actual rubric from these visual consistency checks.
  function identity(file, expected) {
    if (!file || !expected) return null;
    if (file.size > 64 * 1024 * 1024) return 'unavailable';
    if (!context.has(file)) {
      context.set(file, 'pending');
      Promise.resolve()
        .then(() => file.arrayBuffer())
        .then((buf) => crypto.subtle.digest('SHA-256', buf))
        .then((digest) => Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(''))
        .catch(() => 'unavailable')
        .then((value) => {
          context.set(file, value);
          refresh();
        });
    }
    const val = context.get(file);
    return val === 'pending' || val === 'unavailable' ? val : val === expected ? 'match' : 'mismatch';
  }
  function focusField(field) {
    if (!field) return;
    if (hashes.contains(field)) hashes.open = true;
    field.scrollIntoView({ block: 'center', behavior: 'instant' });
    field.focus({ preventScroll: true });
  }
  function numberValid(field, min, max, int) {
    const value = decimalValue(field);
    return Number.isFinite(value) && value >= min && value <= max && (!int || Number.isInteger(value));
  }
  function rowFields(row) {
    const list = row.querySelectorAll('input[data-rule-number]');
    return {
      title: row.querySelector('input[type="text"]:not([data-rule-number])'),
      metric: row.querySelector('select'),
      limit: list[0],
      weight: list[1],
      setting: list[2],
      critical: row.querySelector('input[type="checkbox"]'),
    };
  }
  function annotate(row, i) {
    if (row.dataset.rb) return;
    row.dataset.rb = String(i + 1);
    const fields = rowFields(row);
    const label = (field, text) => {
      if (!field) return;
      field.setAttribute('aria-label', text + ' · критерий ' + (i + 1));
      field.title = field === fields.title ? field.value : text;
    };
    const limitText = fields.limit.closest('label').firstElementChild.textContent;
    label(fields.title, 'Название');
    label(fields.limit, 'Значение ' + limitText);
    label(fields.weight, 'Вес в баллах');
    label(fields.critical, 'Критический');
    if (fields.setting) label(fields.setting, fields.setting.closest('label').firstElementChild.textContent);
    label(row.querySelector('button.remove'), 'Удалить');
    fields.metric.title = fields.metric.selectedOptions[0]?.title || 'Метрика';
    for (const g of fields.metric.querySelectorAll('optgroup'))
      g.label = g.label.replace(/^STL · /, 'Модель · ');
    row.classList.toggle('rb-extra', !!fields.setting);
    const error = make('small', 'rb-row-error');
    error.id = 'rubricRuleError' + (i + 1);
    error.hidden = true;
    row.append(error);
  }
  function displayIssue(row, fields, i) {
    const problem = row.querySelector('.rb-row-error');
    const percent = fields.limit.closest('label').firstElementChild.textContent.includes('%');
    const issues = [
      [fields.title, !fields.title.value.trim(), 'Укажите название'],
      [
        fields.limit,
        !numberValid(fields.limit, 0, percent ? 100 : 1e12),
        percent ? 'Нужна доля от 0 до 100 %' : 'Укажите значение от 0 до 10¹²',
      ],
      [fields.weight, !numberValid(fields.weight, 1, 100, true), 'Вес должен быть целым числом от 1 до 100'],
      [
        fields.setting,
        fields.setting && !numberValid(fields.setting, Number.MIN_VALUE, 1e9),
        'Для расстояния укажите положительное число до 10⁹ мм',
      ],
    ];
    for (const [field, invalid] of issues) {
      if (!field) continue;
      if (invalid) {
        field.setAttribute('aria-invalid', 'true');
        field.setAttribute('aria-describedby', problem.id);
      } else {
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-describedby');
      }
    }
    const first = issues.find((x) => x[1]);
    problem.hidden = !first;
    problem.textContent = first ? first[2] : '';
    fields.title.title = fields.title.value;
    row.classList.toggle('rb-critical', fields.critical.checked);
    if (first) return { field: first[0], message: 'Критерий ' + (i + 1) + '. ' + first[2] + '.' };
  }
  function frozenRows(items) {
    const table = make('table'),
      header = table.createTHead().insertRow(),
      body = table.createTBody();
    const columns = ['Критерий', 'Метрика', 'Условие', 'Баллы'];
    for (const col of columns) header.append(make('th', '', col));
    for (const [i, row] of items.entries()) {
      const f = rowFields(row),
        tr = body.insertRow();
      const parts = f.limit.closest('label').firstElementChild.textContent.split(' ');
      const fmt = (x) => decimalValue(x).toLocaleString('ru-RU', { maximumSignificantDigits: 15 });
      const targets = [
        f.title.value,
        f.metric.selectedOptions[0].textContent,
        parts[0] + ' ' + fmt(f.limit) + ' ' + parts.slice(1).join(' '),
        fmt(f.weight),
      ];
      for (const [j, value] of targets.entries()) {
        const td = tr.insertCell();
        td.textContent = value;
        td.dataset.label = columns[j];
        if (!j && f.critical.checked) td.append(make('small', '', 'Критический'));
        if (j === 2 && f.setting)
          td.append(
            make(
              'span',
              '',
              f.metric.value === 'coverage'
                ? 'Радиус ' + fmt(f.setting) + ' мм'
                : 'Порог ' + fmt(f.setting) + ' мм'
            )
          );
      }
      tr.setAttribute('aria-rowindex', String(i + 2));
    }
    lockedTable.replaceChildren(table);
  }
  function refresh() {
    const config = draft(),
      locked = freeze.hidden;
    const items = Array.from(rows.children),
      total = config.rules.reduce((sum, r) => sum + (Number(r.weight) || 0), 0);
    const marked = config.rules.filter((r) => r.critical).length;
    const attached = mesh.value.length === 64,
      pointBound = ref.value.length === 64;
    const surface = config.rules.some((r) => r.metric.startsWith('surface_'));
    const cloud = config.rules.some((r) => !r.metric.startsWith('surface_'));
    const usesMesh = surface || config.rules.some((r) => ['rms', 'p95', 'max', 'within'].includes(r.metric));
    const usesRef = !!config.surface_sites || config.rules.some((r) => r.metric === 'coverage');
    const meshFile = selected('mesh'),
      refFile = selected('ref'),
      scanFile = selected('scan');
    const incompatibleWork =
      (surface && !cloud && /\.(csv|ply)$/i.test(scanFile?.name)) ||
      (cloud && !surface && /\.(stl|stp|step)$/i.test(scanFile?.name));
    const meshCheck = identity(meshFile, mesh.value),
      pointCheck = identity(refFile, usesRef && ref.value);
    const unit = (node) => (node.value ? node.selectedOptions[0]?.textContent : 'нет единиц');
    const mismatch = meshCheck === 'mismatch' || pointCheck === 'mismatch';
    const missing = (attached && !meshFile) || (usesRef && pointBound && !refFile);
    const unavailable = [meshCheck, pointCheck].includes('unavailable');
    const reviewing = [meshCheck, pointCheck].includes('pending');
    const unitMismatch =
      (attached && meshFile && meshUnit.value && meshUnit.value !== get('meshScale').value) ||
      (usesRef && pointBound && refFile && refUnit.value && refUnit.value !== get('refScale').value);
    card.dataset.locked = String(locked);
    name.hidden = locked;
    lockedName.textContent = locked ? name.value : '';
    lockedName.hidden = !locked;
    if (locked) {
      edited = false;
      closeReplacement();
    }
    intro.querySelector('p').textContent = locked
      ? 'Задание зафиксировано для этой сессии. Сохраните пакет для передачи другому эксперту.'
      : 'Распределите 100 баллов и зафиксируйте задание до проверки работ.';
    templates.hidden = imports.hidden = add.hidden = locked;
    get('packageExport').hidden = !locked;
    rows.hidden = locked;
    lockedTable.hidden = !locked;
    readOnly.hidden = !locked;
    sites.hidden = (!surface && !get('includeSites').checked) || (locked && !get('includeSites').checked);
    empty.hidden = !!items.length;
    legend.hidden = !items.length;
    batch.hidden = !locked || !attached;
    add.disabled = locked || items.length >= 20;
    add.title = items.length >= 20 ? 'В одном задании доступно до 20 критериев' : 'Добавить условие';
    distribute.hidden = locked || items.length === 0;
    distribute.textContent = undo ? 'Вернуть веса' : 'Разделить поровну';
    distribute.title = undo
      ? 'Восстановить веса до выравнивания'
      : 'Разделить 100 баллов между всеми критериями, остаток добавить первым по одному баллу';
    counts.textContent = 'Критериев ' + items.length + ' из 20 · Критических ' + marked;
    const delta = Number((100 - total).toFixed(8));
    balance.textContent =
      total === 100 ? 'Распределено' : delta > 0 ? 'Осталось ' + delta : 'Сверх лимита ' + Math.abs(delta);
    meter.style.setProperty('--weight', Math.min(100, Math.max(0, total)) + '%');
    weight.dataset.state = total === 100 ? 'complete' : total > 100 ? 'over' : 'under';
    progress.hidden = !items.length;
    fileLabel.textContent = meshFile?.name ?? (attached ? 'Эталон задан по SHA-256' : 'Эталон не выбран');
    fileLabel.title = fileLabel.textContent;
    const hints = [];
    const bindingLabel = {
      match: 'Эталон привязан',
      pending: 'Сверка эталона',
      mismatch: 'Другой эталон',
      unavailable: 'Эталон не проверен',
    };
    if (meshFile && attached) hints.push(bindingLabel[meshCheck]);
    else if (meshFile) hints.push('Без привязки');
    else if (!attached) hints.push('Нужен для сравнения с CAD');
    if (attached) hints.push(unit(meshUnit));
    if (usesRef && pointBound) hints.push('Точки · ' + unit(refUnit));
    fileInfo.textContent = hints.join(' · ');
    attachment.dataset.warning = String(mismatch || missing || unavailable || !!unitMismatch);
    pointNote.textContent = config.surface_sites && pointBound ? ' · привязаны' : '';
    bind.hidden = locked || (!meshFile && !refFile);
    bind.textContent = attached && meshCheck === 'match' ? 'Обновить привязку' : 'Привязать файлы';
    const errors = [];
    name.setAttribute('aria-invalid', String(!name.value.trim()));
    if (!name.value.trim()) errors.push({ field: name, message: 'Укажите название задания.' });
    if (!items.length)
      errors.push({
        field: get('criteriaSurfaceExample'),
        message: 'Начните с шаблона или своего критерия.',
      });
    for (const [i, row] of items.entries()) {
      annotate(row, i);
      const issue = displayIssue(row, rowFields(row), i);
      if (issue) errors.push(issue);
    }
    if (total !== 100 && items.length)
      errors.push({ field: rowFields(items[0]).weight, message: 'Распределите ровно 100 баллов.' });
    if (usesMesh && !attached)
      errors.push({
        field: meshFile ? bind : fileLink,
        message: meshFile ? 'Привяжите выбранный эталон.' : 'Выберите эталон CAD и привяжите его к заданию.',
      });
    if (attached && !meshUnit.value)
      errors.push({ field: meshUnit, message: 'Выберите единицы эталона CAD.' });
    if (usesRef && !pointBound)
      errors.push({
        field: refFile ? bind : fileLink,
        message: refFile ? 'Привяжите контрольные точки.' : 'Выберите или назначьте контрольные точки.',
      });
    if (usesRef && pointBound && !refUnit.value)
      errors.push({ field: refUnit, message: 'Выберите единицы контрольных точек.' });
    if (config.surface_sites && !surface)
      errors.push({
        field: get('includeSites'),
        message: 'Для контрольных точек на модели выберите критерий сравнения поверхностей.',
      });
    const radiusInvalid = !!config.surface_sites && !numberValid(get('sitesRadius'), 1e-9, 1e9);
    get('sitesRadius').setAttribute('aria-invalid', String(radiusInvalid));
    if (radiusInvalid)
      errors.push({ field: get('sitesRadius'), message: 'Укажите радиус привязки от 10⁻⁹ до 10⁹ мм.' });
    if (!errors.length) {
      try {
        validate(config);
      } catch (e) {
        errors.push({ message: e.message });
      }
    }
    const repeatedly = (key) =>
      new Set(
        config.rules
          .filter((r) => (key === 'radius_mm' ? r.metric === 'coverage' : r.metric.endsWith('within')))
          .map((r) => r[key])
          .filter(Number.isFinite)
      ).size > 1;
    const registration = config.rules.some((r) => r.metric === 'registration');
    const notice = [
      [mismatch, 'Выбран другой файл. Сверьте его с заданием.'],
      [missing, 'Для проверки выберите файлы из задания.'],
      [unitMismatch, 'Единицы файлов отличаются от задания. Проверьте их перед расчётом.'],
      [unavailable, 'Не удалось сверить файлы на устройстве.'],
      [surface && cloud, 'Метрики облака и модели нельзя оценить в одном прогоне.'],
      [
        incompatibleWork,
        surface
          ? 'Для этих критериев нужна работа STL или STEP.'
          : 'Для этих критериев нужен скан PLY или CSV.',
      ],
      [
        repeatedly('distance_threshold_mm') || repeatedly('radius_mm'),
        'Заданы разные пороги для одного типа проверки. Часть критериев потребует отдельного расчёта.',
      ],
      [registration, 'Реперы проверяются только в индивидуальном режиме.'],
      [reviewing, 'Сверяем привязанные файлы…'],
    ].find(([condition]) => condition)?.[1];
    if (locked) frozenRows(items);
    const issue = errors[0];
    focusTarget = issue?.field ?? (unitMismatch || mismatch || missing || incompatibleWork ? fileLink : null);
    ready.dataset.state =
      issue && items.length ? 'error' : notice ? 'warning' : items.length ? 'good' : 'start';
    const message =
      issue?.message ||
      notice ||
      (locked
        ? attached
          ? 'Можно проверить серию работ.'
          : 'Задание для индивидуальной проверки.'
        : 'Задание можно зафиксировать.');
    if (hint.textContent !== message) hint.textContent = message;
    jump.hidden = !focusTarget || !items.length;
    jump.textContent = focusTarget === fileLink ? 'К файлам' : 'Исправить';
    if (focusTarget === fileLink) jump.onclick = linkToFiles;
    else jump.onclick = () => focusField(focusTarget);
    rerun.textContent = 'Повторить проверку';
    if (locked) rerun.classList.replace('button', 'ghost');
    return issue;
  }
  distribute.onclick = () => {
    if (freeze.hidden) return;
    const fields = Array.from(rows.children, (row) => rowFields(row).weight);
    const previous = undo;
    undo = previous ? null : fields.map((f) => f.value);
    balanceInProgress = true;
    fields.forEach((f, i) => {
      f.value = previous
        ? previous[i]
        : String(Math.floor(100 / fields.length) + (i < 100 % fields.length ? 1 : 0));
      f.dispatchEvent(new Event('input', { bubbles: true }));
    });
    balanceInProgress = false;
    refresh();
  };
  const editorEvent = (e) => {
    if (!freeze.hidden) {
      edited = true;
      closeReplacement();
      if (e.target.type !== 'file') status.hidden = true;
    }
    if (balanceInProgress) return;
    if (
      rows.contains(e.target) &&
      e.target.closest('label') === e.target.closest('.criteria-rule')?.children[3]
    )
      undo = null;
    refresh();
  };
  inner.addEventListener('input', editorEvent);
  inner.addEventListener('change', editorEvent);
  // The host rerenders every row after structural changes. Keep the expert in
  // the same part of the list, including during keyboard-only editing.
  add.addEventListener('click', () => {
    edited = true;
    closeReplacement();
    const title = rows.lastElementChild?.querySelector('input[type=text]:not([data-rule-number])');
    if (title) {
      focusField(title);
      title.select();
    }
  });
  let restoreFocus = null;
  rows.addEventListener(
    'change',
    (e) => {
      if (!e.target.matches('select')) return;
      const i = Number(e.target.closest('.criteria-rule')?.dataset.rb) - 1;
      restoreFocus = () => rows.children[i]?.querySelector('select')?.focus({ preventScroll: true });
    },
    true
  );
  rows.addEventListener(
    'click',
    (e) => {
      if (!e.target.matches('button.remove')) return;
      edited = true;
      closeReplacement();
      const i = Number(e.target.closest('.criteria-rule')?.dataset.rb) - 1;
      restoreFocus = () =>
        focusField(
          (rows.children[i] || rows.lastElementChild)?.querySelector(
            'input[type=text]:not([data-rule-number])'
          ) || add
        );
    },
    true
  );
  freeze.addEventListener('click', () => {
    const issue = refresh();
    if (issue?.field) focusField(issue.field);
  });
  const onRules = new MutationObserver(() => {
    undo = null;
    refresh();
    restoreFocus?.();
    restoreFocus = null;
  });
  onRules.observe(rows, { childList: true });
  const onContext = new MutationObserver((changes) => {
    if (changes.some((change) => status.contains(change.target))) status.hidden = false;
    refresh();
  });
  for (const node of [
    lock,
    status,
    ...document.querySelectorAll('[data-name="mesh"],[data-name="ref"],[data-name="scan"]'),
  ]) {
    if (node) onContext.observe(node, { childList: true, characterData: true, subtree: true });
  }
  for (const id of ['meshScale', 'refScale']) get(id)?.addEventListener('change', refresh);
  refresh();
}
