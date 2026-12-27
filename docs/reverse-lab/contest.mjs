// Separate the immutable numerical evidence from decisions made by the jury.
// No filenames, participant geometry or unlocked rubric enter the standings.
function contestFlags(r) {
  const blocks = [],
    review = [];
  if (r.error) blocks.push(r.error === 'ALIGNMENT' ? 'ICP не подтверждён' : 'Ошибка файла или расчёта');
  if (r.duplicate_of) blocks.push('Копия ' + r.duplicate_of);
  if (r.critical_fail) blocks.push('Критический критерий не выполнен');
  if (r.unknown || r.critical_unknown || (!blocks.length && !Number.isFinite(r.score)))
    blocks.push('Недостаточно данных');
  if (r.surface_sites_status && r.surface_sites_status !== 'MATCH')
    blocks.push('Нет подтверждения контрольных точек');
  if (r.matches_reference) review.push('Файл совпадает с эталоном');
  else if (r.mesh_matches_reference) review.push('Сетка совпадает с эталоном');
  if (r.mesh_equivalent_to) review.push('Та же сетка, что в ' + r.mesh_equivalent_to);
  if (r.control_sites?.outside || r.control_sites?.off_reference) review.push('Проверьте контрольные точки');
  if (r.icp?.status === 'OK') review.push('Проверьте совмещение ICP');
  const dims = r.measurements;
  if (dims?.outside) review.push('Вне допуска по размерам — ' + dims.outside);
  if (dims?.review) review.push('Уточнить измерения — ' + dims.review);
  if (r.tessellation_warning) review.push('Малый допуск относительно хорды STEP');
  return { blocks, review };
}
export function rankContest(result, decisions = {}) {
  const rows = result.rows.map((r, index) => {
    const { blocks, review } = contestFlags(r),
      d = decisions[r.id] || {};
    const note = typeof d.note === 'string' ? d.note.trim().slice(0, 320) : '';
    const reasonRequired = !!review.length;
    const accepted = d.action === 'accept' && !blocks.length && (!reasonRequired || !!note);
    const excluded = d.action === 'exclude' && (blocks.length > 0 || !!note);
    return {
      id: r.id,
      index,
      score: r.score,
      interval: r.score_interval,
      sha256: r.scan_sha256,
      blocks,
      review,
      decision: accepted ? 'accept' : excluded ? 'exclude' : 'pending',
      note,
      place: null,
    };
  });
  const approved = rows
    .filter((r) => r.decision === 'accept')
    .sort((a, b) => b.score - a.score || a.index - b.index);
  let prev;
  for (const [i, row] of approved.entries()) {
    if (result.complete) row.place = prev?.score === row.score ? prev.place : i + 1;
    prev = row;
  }
  const pending = rows.filter((r) => r.decision === 'pending'),
    excluded = rows.filter((r) => r.decision === 'exclude');
  return {
    schema: 'reverse-lab-contest-1',
    final: !!result.complete && pending.length === 0 && approved.length > 0,
    complete: result.complete,
    processed: rows.length,
    total: result.total,
    pending: pending.length,
    approved: approved.length,
    excluded: excluded.length,
    rubric_sha256: result.rubric_sha256,
    mesh_sha256: result.mesh_sha256,
    alignment: result.alignment,
    distance_threshold_mm: result.distance_threshold_mm,
    ranking: 'competition_1_1_3',
    rows: [...approved, ...pending, ...excluded],
  };
}
const contestLabels = { accept: 'В зачёте', exclude: 'Вне зачёта', pending: 'На проверке' };
function contestValue(r) {
  return r.score ?? r.interval?.join('–') ?? '—';
}
function contestDetails(r) {
  return [...r.blocks, ...r.review, r.note].filter(Boolean).join('. ');
}
export function contestCSV(sheet) {
  const quote = (value) => {
    const s = String(value ?? '').replace(/[\r\n\t]+/g, ' ');
    return '"' + (/^[\s\u0000-\u001f]*[=+@-]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"';
  };
  const names = [
    'Место',
    'Код',
    'Баллы',
    'Решение',
    'Замечания',
    'Комментарий',
    'Работа SHA-256',
    'Задание SHA-256',
    'Ведомость',
    'Конкурс',
    'Эксперт',
  ];
  const rows = sheet.rows.map((r) => [
    r.place,
    r.id,
    contestValue(r),
    contestLabels[r.decision],
    [...r.blocks, ...r.review].join('. '),
    r.note,
    r.sha256,
    sheet.rubric_sha256,
    sheet.final ? 'Итоговая' : 'Предварительная',
    sheet.title,
    sheet.expert,
  ]);
  return '\uFEFF' + [names, ...rows].map((row) => row.map(quote).join(';')).join('\r\n') + '\r\n';
}
export function restoreContest(result, saved) {
  const fresh = rankContest(result);
  if (
    !saved ||
    ![
      'schema',
      'rubric_sha256',
      'mesh_sha256',
      'alignment',
      'distance_threshold_mm',
      'total',
      'complete',
      'processed',
    ].every((k) => saved[k] === fresh[k]) ||
    !Array.isArray(saved.rows) ||
    saved.rows.length !== fresh.rows.length ||
    !result.complete ||
    saved.batch?.scan_mm_per_unit !== result.scan_mm_per_unit ||
    saved.batch?.radius_mm !== result.radius_mm ||
    saved.batch?.reference_sha256 !== result.reference_sha256
  )
    throw Error('Повторите полную серию с тем же заданием и настройками.');
  const decisions = {};
  for (const r of fresh.rows) {
    const row = saved.rows.find((item) => item?.id === r.id);
    if (!r.sha256) continue;
    if (
      !row ||
      row.sha256 !== r.sha256 ||
      row.score !== r.score ||
      !['accept', 'pending', 'exclude'].includes(row.decision)
    )
      throw Error('Работы, порядок или баллы отличаются. Решения не загружены.');
    decisions[r.id] = {
      action: row.decision,
      note: typeof row.note === 'string' ? row.note.slice(0, 320) : '',
    };
  }
  return decisions;
}
export function mountContest(result, onOpen) {
  const root = document.getElementById('contest');
  root.hidden = !result?.rows.length;
  root.replaceChildren();
  if (root.hidden) return;
  let decisions = {},
    filter = 'all';
  const byId = (id) => root.querySelector('#jury' + id);
  const elem = (tag, value = '') => {
    const el = document.createElement(tag);
    el.textContent = value;
    return el;
  };
  root.innerHTML =
    '<header><div><h3>Конкурсная ведомость</h3><span id="juryStats"></span></div><b id="juryStage"></b></header>' +
    '<p>Нажмите на код, чтобы открыть работу. Если есть замечания, укажите обоснование перед зачётом. Принятые работы с равными баллами делят место, например 1, 1, 3.</p>' +
    '<div class="jury-tools"><label>Конкурс и модуль<input id="juryTitle" maxlength="120" placeholder="Название для печати"></label><label>Эксперт<input id="juryExpert" maxlength="80" placeholder="Код или инициалы"></label></div>' +
    '<div class="jury-tools"><label>Показать<select id="juryFilter"><option value="all">Все работы</option><option value="pending">На проверке</option><option value="accept">В зачёте</option><option value="exclude">Вне зачёта</option></select></label>' +
    '<label>Найти по коду<input type="search" id="juryFind" placeholder="A001" maxlength="10"></label></div>' +
    '<div id="juryList"></div><div class="batch-controls"><button class="button" type="button" id="juryPrint">Печать / PDF</button><button type="button" id="juryCsv" class="ghost">Ведомость CSV</button><button class="ghost" type="button" id="juryJson">Сохранить решения</button><label class="ghost jury-import">Вернуть решения<input type="file" id="juryImport" accept=".json" /></label></div>' +
    '<p id="juryHint" role="status"></p><p>Сохраните решения перед сменой файлов. Для восстановления повторите ту же серию в том же порядке и загрузите JSON решений. В ведомость войдут введённые вами текстовые поля.</p>';
  function sheet() {
    return {
      ...rankContest(result, decisions),
      title: byId('Title').value.trim(),
      expert: byId('Expert').value.trim(),
      generated_at: new Date().toISOString(),
      batch: result,
    };
  }
  function render(focus) {
    const data = sheet();
    byId('Stage').textContent = data.final
      ? 'Итоговая'
      : data.complete
        ? 'Предварительная'
        : 'Серия не завершена';
    byId('Stage').dataset.final = String(data.final);
    byId('Stats').textContent =
      'В зачёте ' +
      data.approved +
      ' из ' +
      data.total +
      '  ·  На проверке ' +
      data.pending +
      '  ·  Вне зачёта ' +
      data.excluded;
    const list = byId('List');
    const old = focus && document.getElementById('jury-' + focus);
    const neighbour = old?.nextElementSibling?.id || old?.previousElementSibling?.id;
    const scroll = list.scrollTop;
    list.replaceChildren();
    const search = byId('Find').value.trim().toUpperCase();
    for (const r of data.rows) {
      if ((filter !== 'all' && filter !== r.decision) || !r.id.includes(search)) continue;
      const item = elem('article');
      item.dataset.decision = r.decision;
      item.id = 'jury-' + r.id;
      const place = elem('strong', r.place === null ? '—' : r.place + '.');
      const code = elem('button', r.id);
      code.type = 'button';
      code.className = 'ghost';
      code.disabled = !!result.rows[r.index].error && result.rows[r.index].error !== 'ALIGNMENT';
      code.setAttribute('aria-label', 'Открыть работу ' + r.id);
      code.onclick = () => onOpen(r);
      const points = elem('b', String(contestValue(r)) + ' / 100');
      const reason = elem(
        'span',
        [...r.blocks, ...r.review].join(' · ') ||
          (r.decision === 'pending' ? 'Проверьте работу' : contestLabels[r.decision])
      );
      const controls = elem('div');
      const choose = elem('select');
      choose.setAttribute('aria-label', 'Решение по ' + r.id);
      for (const key of ['pending', 'accept', 'exclude']) {
        const option = elem('option', contestLabels[key]);
        option.value = key;
        option.disabled = key === 'accept' && !!r.blocks.length;
        choose.append(option);
      }
      choose.value = r.decision;
      const note = elem('input');
      note.type = 'text';
      note.maxLength = 320;
      note.placeholder = 'Комментарий';
      note.value = decisions[r.id]?.note || '';
      note.setAttribute('aria-label', 'Комментарий к ' + r.id);
      const decide = () => {
        const action = choose.value;
        const needsNote =
          action === 'accept' ? r.review.length > 0 : action === 'exclude' && !r.blocks.length;
        if (needsNote && !note.value.trim()) {
          choose.value = 'pending';
          decisions[r.id] = { action: 'pending', note: note.value };
          byId('Hint').textContent = r.id + ' · Обоснуйте решение в комментарии и выберите статус.';
          if (filter === 'accept' || filter === 'exclude') {
            filter = 'all';
            byId('Filter').value = 'all';
          }
          note.placeholder = 'Нужно обоснование';
          render(r.id);
          byId('List')
            .querySelector('#jury-' + r.id + ' input')
            ?.focus();
          return;
        }
        byId('Hint').textContent = '';
        decisions[r.id] = { action, note: note.value };
        render(r.id);
      };
      note.oninput = () => {
        const d = (decisions[r.id] ??= { action: 'pending' });
        d.note = note.value;
        if (
          !note.value.trim() &&
          ((d.action === 'accept' && r.review.length) || (d.action === 'exclude' && !r.blocks.length))
        )
          decide();
      };
      choose.onchange = decide;
      controls.append(note, choose);
      item.append(place, code, points, reason, controls);
      list.append(item);
    }
    if (!list.children.length) list.append(elem('p', 'Нет работ по этому фильтру.'));
    if (focus) {
      list.scrollTop = scroll;
      const next =
        (neighbour && list.querySelector('#' + neighbour + ' select')) ||
        list.querySelector('#jury-' + focus + ' select') ||
        list.querySelector('select') ||
        byId('Filter');
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }
  byId('Find').oninput = () => render();
  byId('Filter').onchange = (e) => {
    filter = e.target.value;
    render();
  };
  function save(csv) {
    const data = sheet();
    const file = new Blob([csv ? contestCSV(data) : JSON.stringify(data, null, 2)], {
      type: csv ? 'text/csv;charset=utf-8' : 'application/json',
    });
    const a = elem('a');
    a.download =
      'reverse-lab-' +
      (data.final ? 'final' : 'draft') +
      '-' +
      data.rubric_sha256.slice(0, 10) +
      (csv ? '.csv' : '.json');
    a.href = URL.createObjectURL(file);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  byId('Csv').onclick = () => save(true);
  byId('Json').onclick = () => save(false);
  byId('Import').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw Error('Файл решений больше 5 МБ.');
      const saved = JSON.parse(await file.text());
      if (!root.contains(e.target)) return;
      const next = restoreContest(result, saved);
      if (Object.keys(decisions).length && !window.confirm('Заменить текущие решения данными из JSON?'))
        return;
      decisions = next;
      byId('Title').value = String(saved.title || '').slice(0, 120);
      byId('Expert').value = String(saved.expert || '').slice(0, 80);
      byId('Hint').textContent =
        'Решения восстановлены по кодам и хешам. Проверьте авторство перед печатью.' +
        (result.rows.some((r) => !r.scan_sha256) ? ' Работы без хеша оставлены на проверке.' : '');
      render();
    } catch (error) {
      if (root.contains(e.target))
        byId('Hint').textContent = error instanceof SyntaxError ? 'Неверный формат JSON.' : error.message;
    }
  };
  byId('Print').onclick = () => {
    const out = document.getElementById('contestPrint'),
      data = sheet();
    out.replaceChildren(
      elem('h1', data.final ? 'Итоговая конкурсная ведомость' : 'Предварительная ведомость'),
      elem('h2', data.title || 'Reverse Lab'),
      elem(
        'p',
        new Date().toLocaleString('ru-RU') +
          '   ·   Обработано ' +
          data.processed +
          ' из ' +
          data.total +
          (data.alignment === 'icp_requires_review' ? '   ·   ICP' : '   ·   Исходные координаты') +
          '   ·   Порог ' +
          data.distance_threshold_mm +
          ' мм'
      ),
      elem('p', 'Задание SHA-256   ' + data.rubric_sha256),
      elem('p', 'Эталон SHA-256   ' + data.mesh_sha256)
    );
    const table = elem('table'),
      head = table.createTHead().insertRow(),
      body = table.createTBody();
    for (const s of ['Место', 'Код', 'Баллы', 'Решение', 'Замечания и обоснование'])
      head.append(elem('th', s));
    for (const r of data.rows) {
      const row = body.insertRow();
      for (const v of [r.place ?? '—', r.id, contestValue(r), contestLabels[r.decision], contestDetails(r)])
        row.append(elem('td', v));
    }
    out.append(
      table,
      elem('p', 'При равенстве баллов места делятся. Рейтинг учитывает только допущенные работы.'),
      elem('h3', 'Эксперт   ' + data.expert + '   ________________________')
    );
    document.body.classList.add('printing-contest');
    try {
      window.print();
    } finally {
      document.body.classList.remove('printing-contest');
    }
  };
  render();
  return () => Object.keys(decisions).length > 0 || !!byId('Title').value || !!byId('Expert').value;
}
