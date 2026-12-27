// The worksheet owns drafts, history, exports and validation. These shortcuts
// dispatch the same user actions without a second copy of the decision map.
export function mountVerdictTools({ getReport = () => null } = {}) {
  const $ = (id) => document.getElementById(id);
  const card = $('quickJury');
  if (!card || $('verdictFacts')) return;

  const create = (tag, text, id) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (id) node.id = id;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const button = (id, text) => create('button', text, id);
  const facts = create('dialog', '', 'verdictFacts');
  facts.setAttribute('aria-labelledby', 'verdictHeading');
  const heading = create('h2', '', 'verdictHeading');
  const close = button('verdictClose', '×');
  close.setAttribute('aria-label', 'Закрыть список');
  close.onclick = () => facts.close();
  const header = create('header');
  header.append(heading, close);
  const items = create('div', '', 'verdictItems');
  facts.append(
    header,
    create('p', 'Выберите факт для комментария и дополните его обоснованием. Решение и баллы не изменятся.'),
    items
  );
  document.body.append(facts);
  const fmt = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 6, useGrouping: false });
  const mm = (n) => (Number.isFinite(n) ? fmt.format(n) : '—');
  const code = () => $('quickCode')?.textContent;
  function activeReport() {
    const report = getReport();
    return report?.expert_review?.work_code === code() ? report : null;
  }
  function evidence(report) {
    const lines = [];
    const edited = report?.measurements?.modified_after_analysis;
    for (const row of report?.measurements?.rows || []) {
      if (!['outside', 'review'].includes(row.status)) continue;
      const label = '№' + row.id + ' · ' + row.label;
      const change = Number.isFinite(row.delta)
        ? ' · Δ ' + (row.delta > 0 ? '+' : '') + mm(row.delta) + ' мм'
        : '';
      const tolerance = Number.isFinite(row.tolerance)
        ? ' · ' + (edited ? 'текущий допуск ' : 'допуск ') + '±' + mm(row.tolerance) + ' мм'
        : '';
      const result = row.status === 'outside' ? 'Вне допуска' : 'Требует проверки';
      lines.push({
        tag: result,
        text: label + ' · ' + mm(row.nominal) + ' → ' + mm(row.actual) + ' мм' + change + tolerance,
      });
    }
    report?.feature_inspection?.directions.forEach((d, i) => {
      if (!d.outside) return;
      lines.push({
        tag: 'Мелкие детали',
        text:
          (i ? 'CAD → работа' : 'Работа → CAD') +
          ' · сетка · XYZ ' +
          d.worst.xyz_mm.map(mm).join(' / ') +
          ' мм · Δ ' +
          mm(d.max_mm) +
          ' мм · порог ' +
          mm(report.feature_inspection.threshold_mm) +
          ' мм',
      });
    });
    for (const point of report?.surface_probes || []) {
      const direction = point.direction === 'source_to_reference' ? 'работа → CAD' : 'CAD → работа';
      lines.push({
        tag: 'Карта · видимый пиксель',
        text:
          'Замер №' +
          point.id +
          ' · ' +
          direction +
          ' · XYZ ' +
          point.xyz_mm.map(mm).join(' / ') +
          ' мм · Δ ' +
          mm(point.distance_mm) +
          ' мм · порог ' +
          mm(point.threshold_mm) +
          ' мм',
      });
    }
    if ($('quickFlag').dataset.flag !== 'clear') {
      for (const note of $('quickFlag').textContent.split(' · ')) {
        if (note.trim()) lines.push({ tag: 'Ведомость', text: 'Замечание «' + note.trim() + '»' });
      }
    }
    return lines;
  }
  function chooseFact() {
    const report = activeReport(),
      id = code(),
      note = $('quickNote');
    const before = note.value;
    const pos = before.trimEnd();
    heading.textContent = 'В комментарий · ' + id;
    items.replaceChildren();
    for (const { text, tag } of evidence(report)) {
      const option = create('button');
      const value = pos + (pos ? ' · ' : '') + text;
      const blocked = before.includes(text)
        ? 'Уже добавлено'
        : value.length > note.maxLength
          ? 'Не поместится · сократите комментарий'
          : '';
      option.disabled = !!blocked;
      option.append(create('b', tag), create('span', text));
      if (blocked) option.append(create('em', blocked));
      option.onclick = () => {
        facts.close();
        if (
          card.hidden ||
          code() !== id ||
          note !== $('quickNote') ||
          note.disabled ||
          activeReport() !== report ||
          note.value !== before ||
          option.disabled
        )
          return;
        note.value = value;
        note.dispatchEvent(new Event('input', { bubbles: true }));
        note.focus();
        note.setSelectionRange(value.length, value.length);
      };
      items.append(option);
    }
    if (items.childElementCount) facts.showModal();
  }
  function isClean() {
    const rpt = getReport();
    if (!rpt || rpt?.expert_review?.work_code !== code()) return false;
    return (
      !card.hidden &&
      $('quickFlag').dataset.flag === 'clear' &&
      $('quickState').dataset.choice === 'pending' &&
      $('quickChoice').value === 'pending' &&
      !$('quickChoice').disabled &&
      !$('quickChoice').querySelector('[value=accept]').disabled &&
      $('quickDiscard').hidden &&
      !$('quickNote').value &&
      $('quickSave').disabled &&
      !$('quickNext').disabled &&
      !rpt.measurements?.modified_after_analysis &&
      !rpt.measurements?.counts?.outside &&
      !rpt.measurements?.counts?.review &&
      !rpt.feature_inspection?.directions.some((d) => d.outside) &&
      !['running', 'cancelled', 'failed'].includes($('featureCheck')?.dataset.state) &&
      !rpt.surface_probes?.some((p) => !p.within_threshold) &&
      !['repeat', 'discuss'].includes(rpt.expert_review?.decision) &&
      rpt.criteria_report?.score === 100
    );
  }
  let processing = false;
  // Require a deliberate press on an unedited 100-point work. This merely
  // selects accept and invokes the guarded save-and-next path in contest.mjs.
  function accept(event) {
    if (processing || event.detail > 1 || !isClean()) return;
    processing = true;
    const id = code(),
      select = $('quickChoice');
    try {
      select.value = 'accept';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      if (code() === id && !card.hidden && !$('quickSave').disabled && select.value === 'accept')
        $('quickNext').click();
    } finally {
      processing = false;
    }
  }
  const lastId = () => $('juryUndo')?.dataset.work || $('juryUndo')?.textContent.match(/A\d{3,}/)?.[0];
  function undo() {
    if (
      !$('juryUndo') ||
      $('juryUndo').disabled ||
      $('verdictUndo').dataset.work !== lastId() ||
      lastId() === code() ||
      $('quickChoice').disabled
    )
      return;
    $('juryUndo').click();
    $('quickChoice').focus({ preventScroll: true });
  }
  function install() {
    const backup = button('verdictExport', '');
    backup.innerHTML =
      '<svg class="icon" aria-hidden="true"><use href="#i-download"></use></svg><span>Решения</span>';
    backup.title = 'Скачать JSON ведомости без черновиков';
    backup.setAttribute('aria-label', backup.title);
    const signal = create('span', '', 'verdictMessage');
    signal.setAttribute('role', 'status');
    backup.onclick = () => {
      if ($('juryJson').disabled) return;
      $('juryJson').click();
      signal.textContent =
        $('juryHint').textContent ||
        (!$('juryDraft').hidden ? 'JSON выгружен без черновиков' : 'JSON ведомости выгружен');
    };
    $('quickCount').after(backup);
    const chooser = button('verdictInsert', '+ В комментарий');
    chooser.title = 'Вставить данные измерения или замечание в комментарий жюри';
    chooser.setAttribute('aria-haspopup', 'dialog');
    chooser.onclick = chooseFact;
    const flag = $('quickFlag'),
      line = create('div', '', 'verdictContext');
    flag.before(line);
    line.append(flag, chooser);
    const fast = button('verdictAccept', 'В зачёт и далее');
    fast.className = 'button';
    fast.onclick = accept;
    $('quickSave').after(fast);
    const back = button('verdictUndo', '');
    back.onclick = undo;
    $('quickUndo').after(back, signal);
    for (const id of [
      'quickChoice',
      'quickNote',
      'quickSave',
      'quickNext',
      'quickUndo',
      'quickDiscard',
      'verdictUndo',
      'verdictAccept',
    ]) {
      const n = $(id);
      n.addEventListener(n.tagName === 'BUTTON' ? 'click' : 'input', () => {
        signal.textContent = '';
      });
    }
  }
  function sync() {
    if (card.hidden || !$('quickCode')) {
      if (facts.open) facts.close();
      return;
    }
    if (!$('verdictAccept')) install();
    const fast = $('verdictAccept'),
      back = $('verdictUndo'),
      insert = $('verdictInsert');
    const active = code(),
      last = lastId(),
      rpt = activeReport();
    const clean = isClean();
    fast.hidden = !clean;
    $('quickSave').hidden = clean;
    card.classList.toggle('verdict-clean', clean);
    if (clean) {
      fast.title = 'Записать зачёт по ' + active + ' и перейти дальше';
      fast.setAttribute('aria-label', fast.title);
    }
    insert.hidden =
      $('quickFlag').dataset.flag === 'clear' &&
      !rpt?.feature_inspection?.directions.some((d) => d.outside) &&
      !rpt?.surface_probes?.length &&
      !rpt?.measurements?.counts?.outside &&
      !rpt?.measurements?.counts?.review;
    insert.disabled = $('quickChoice').disabled;
    back.hidden = !last || last === active || $('juryUndo').disabled || $('quickChoice').disabled;
    if (!back.hidden) {
      back.textContent = 'Отменить запись · ' + last;
      back.dataset.work = last;
      back.title = $('juryUndo').title;
    }
    const message = $('verdictMessage');
    if (message.dataset.code !== active) message.textContent = '';
    message.dataset.code = active;
    $('verdictExport').disabled = $('juryJson').disabled;
  }
  // The card is recreated for each series. Observe only fields managed by
  // contest.mjs so that updating our own labels never triggers another render.
  const obs = new MutationObserver((changes) => {
    if (
      changes.some(
        ({ target }) =>
          target === card || /^(quick(Code|State|Flag|Choice|Discard|Next)|jury(Undo|State))$/.test(target.id)
      )
    )
      sync();
  });
  const options = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden', 'data-choice', 'data-flag', 'data-work', 'data-dirty'],
  };
  obs.observe(card, options);
  obs.observe($('contest'), options);
  $('reviewPanel')?.addEventListener('input', sync);
  $('measurementsPanel')?.addEventListener('reverse-lab-tolerance', sync);
  window.addEventListener('reverse-lab-probes', sync);
  window.addEventListener('reverse-lab-features', sync);
  sync();
}
