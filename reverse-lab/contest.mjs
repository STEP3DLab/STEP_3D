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
// A worksheet lives only in this tab. The downloadable JSON is its recovery copy.
let removeContestGuard, removeQuickJudge;
export function mountContest(result, onOpen, isCurrent = () => true) {
  removeQuickJudge?.();
  removeQuickJudge = null;
  removeContestGuard?.();
  removeContestGuard = null;
  const root = document.getElementById('contest');
  root.hidden = !result?.rows.length;
  root.replaceChildren();
  if (root.hidden) return;
  let decisions = {},
    lastCode,
    savedState,
    savedLabel = '',
    dirty = false;
  const history = [];
  const byId = (id) => root.querySelector('#jury' + id);
  const elem = (tag, value = '') => {
    const el = document.createElement(tag);
    el.textContent = value;
    return el;
  };
  root.innerHTML = `
    <header>
      <h3>Конкурсная ведомость</h3><b id="juryStage"></b>
      <div class="jury-progress"><span id="juryStats" role="status"></span><progress id="juryProgress" aria-label="Принято решений"></progress></div>
    </header>
    <div class="jury-tools">
      <label>Фильтр<select id="juryFilter">
        <option value="all">Все работы</option>
        <option value="pending">На проверке</option>
        <option value="accept">В зачёте</option>
        <option value="exclude">Вне зачёта</option>
        <option value="review">Есть замечания</option>
        <option value="blocked">Зачёт недоступен</option>
        <option value="clear">Без замечаний</option>
        <option value="priority" title="Ожидают решения и имеют замечания или блокировки">Приоритетные</option>
      </select></label>
      <label>Код работы<input type="search" id="juryFind" title="Введите код. Если найдена одна работа, Enter откроет её анализ." placeholder="A001" maxlength="10" autocomplete="off"></label>
      <button type="button" class="ghost" id="juryUndo" disabled>Отменить</button>
      <button type="button" class="ghost" id="juryNext" title="Следующая работа без решения">Следующая ↓</button>
      <button type="button" class="button" id="juryOpenNext"></button>
    </div>
    <div id="juryCuts" role="group" aria-label="Быстрые фильтры ведомости"></div>
    <div class="jury-meta"><span id="juryFound" role="status"></span><span class="jury-hint">Нажмите на код для просмотра работы</span></div>
    <p id="juryDraft" role="status" hidden></p>
    <div class="jury-columns" aria-hidden="true"><span>Место</span><span>Работа</span><span>Баллы</span><span>Проверка</span><span>Комментарий</span><span>Решение</span></div>
    <div id="juryList" role="region" aria-label="Работы и решения" tabindex="0"></div>
    <details id="juryCheck">
      <summary>Сверка ведомости <span id="juryCheckStatus"></span></summary>
      <p id="juryCheckInfo"></p>
      <div id="juryCheckGroups" role="group" aria-label="Группы работ во всей серии"></div>
      <div id="juryCheckList" role="region" aria-label="Перейти к строке ведомости" tabindex="0"></div>
    </details>
    <p id="juryExportInfo" role="status" hidden></p>
    <div class="jury-save">
    <div class="jury-fields">
      <label>Конкурс и модуль<input id="juryTitle" maxlength="120" placeholder="Для ведомости"></label>
      <label>Эксперт<input id="juryExpert" maxlength="80" placeholder="Код эксперта"></label>
    </div>
    <div class="batch-controls">
      <button class="button" type="button" id="juryJson"><svg class="icon" aria-hidden="true"><use href="#i-download"></use></svg>Сохранить решения</button>
      <label class="ghost jury-import"><svg class="icon" aria-hidden="true"><use href="#i-upload"></use></svg>Вернуть из JSON<input type="file" id="juryImport" accept=".json" /></label>
      <button type="button" id="juryCsv" class="ghost">Ведомость CSV</button>
      <button class="ghost" type="button" id="juryPrint"><svg class="icon" aria-hidden="true"><use href="#i-print"></use></svg>Печать / PDF</button>
    </div>
    </div>
    <span id="juryState" role="status"></span>
    <p id="juryHint" role="status"></p>
    <details class="jury-help"><summary>Зачёт, места и восстановление решений</summary>
      <p>Если есть замечания, укажите обоснование перед зачётом. Зачёт недоступен при блокирующих ошибках. Для исключения работы без таких ошибок укажите причину. При равных баллах работы делят место, например 1, 1, 3.</p>
      <p>Сохраните решения в JSON перед закрытием страницы. Для восстановления повторите всю серию с тем же заданием, настройками и порядком работ. Затем загрузите сохранённый JSON. Ведомость включает введённые вами текстовые поля.</p>
    </details>`;
  const list = byId('List'),
    filter = byId('Filter'),
    find = byId('Find');
  const filterLabels = Array.from(filter.options, (option) => option.textContent);
  // Shortcuts and the native select operate on the very same filter. All
  // counters refer to the current code search, except for the reset button.
  const cuts = new Map();
  for (const [value, label] of [
    ['all', 'Все'],
    ['pending', 'На проверке'],
    ['accept', 'В зачёте'],
    ['exclude', 'Вне зачёта'],
    ['review', 'Замечания'],
    ['clear', 'Без замечаний'],
    ['blocked', 'Блокировки'],
  ]) {
    const button = elem('button');
    button.type = 'button';
    button.dataset.cut = value;
    button.setAttribute('aria-controls', 'juryList');
    button.append(elem('span', label), elem('b'));
    button.onclick = () => {
      if (value === 'all') return showAll();
      filter.value = filter.value === value ? 'all' : value;
      lastCode = null;
      render();
    };
    byId('Cuts').append(button);
    cuts.set(value, button);
  }
  function updateCuts(data, search) {
    for (const [key, button] of cuts) {
      const reset = key === 'all';
      const count = reset
        ? data.processed
        : data.rows.filter((r) => matches(r, key) && r.id.includes(search)).length;
      const active = filter.value === key && (!reset || !search);
      button.setAttribute('aria-pressed', String(active));
      button.lastElementChild.textContent = String(count);
      if (reset) button.firstElementChild.textContent = active ? 'Все' : 'Сбросить';
      button.title = reset
        ? 'Все работы · сбросить фильтр и поиск'
        : active
          ? 'Снять фильтр'
          : button.firstElementChild.textContent + ' · ' + count;
      button.hidden = key === 'blocked' && !active && !data.rows.some((r) => r.blocks.length);
      button.disabled = !count && !active && !reset;
    }
  }
  function sheet() {
    return {
      ...rankContest(result, decisions),
      title: byId('Title').value.trim(),
      expert: byId('Expert').value.trim(),
      generated_at: new Date().toISOString(),
      batch: result,
    };
  }
  function needsNote(row, action) {
    return action === 'accept' ? row.review.length > 0 : action === 'exclude' && !row.blocks.length;
  }
  // The card holds only uncommitted input. Ranking, history, exports and committed
  // decisions continue to use the worksheet's single authoritative decision map.
  const drafts = new Map(),
    quick = document.getElementById('quickJury');
  const field = (key) => quick.querySelector('#quick' + key);
  const canInspect = (row) => !result.rows[row.index].error || result.rows[row.index].error === 'ALIGNMENT';
  let active;
  // This view never creates decisions or recalculates places. Each row refers to
  // the full worksheet, even when the main queue has an active search or filter.
  const check = byId('Check'),
    groups = byId('CheckGroups'),
    entries = byId('CheckList');
  const missingReasons = new Map();
  let group = 'all';
  const categories = {
    all: 'Все',
    pending: 'На проверке',
    draft: 'Черновики',
    required: 'Нужно обоснование',
    noted: 'С комментарием',
    error: 'Ошибка файла или расчёта',
    blocked: 'Блокировки',
    excluded: 'Вне зачёта',
    tie: 'Делят место',
  };
  for (const [key, label] of Object.entries(categories)) {
    const button = elem('button');
    button.type = 'button';
    button.dataset.group = key;
    button.setAttribute('aria-controls', 'juryCheckList');
    button.append(elem('span', label), elem('b'));
    button.onclick = () => {
      group = key;
      reconcile(sheet());
      entries.scrollTop = 0;
    };
    groups.append(button);
  }
  function reconcile(data) {
    const status = [
      !data.complete && 'Серия не завершена',
      data.pending > 0 && 'На проверке · ' + data.pending,
      !data.approved && !data.pending && 'Нет работ в зачёте',
      data.final && 'Итоговая',
      drafts.size > 0 && 'Черновики · ' + drafts.size,
    ]
      .filter(Boolean)
      .join('   /   ');
    if (byId('CheckStatus').textContent !== status) byId('CheckStatus').textContent = status;
    check.dataset.final = String(data.final);
    if (!check.open) return;
    byId('CheckInfo').textContent = [
      'Обработано ' + data.processed + ' из ' + data.total + '. В зачёте ' + data.approved + '.',
      !data.complete && 'Места не присвоены. Для итогов повторите полную серию.',
      !data.approved && 'Для итоговой ведомости нужна хотя бы одна работа в зачёте.',
      'Группы могут пересекаться. Нажмите на код, чтобы перейти к работе.',
    ]
      .filter(Boolean)
      .join(' ');
    const places = new Map();
    for (const { place } of data.rows) if (place !== null) places.set(place, (places.get(place) || 0) + 1);
    const rows = data.rows.map((row) => {
      const draft = drafts.get(row.id);
      const pending = row.decision === 'pending';
      const action = draft?.action || missingReasons.get(row.id) || decisions[row.id]?.action || row.decision;
      const missing =
        !(draft?.note ?? row.note).trim() &&
        needsNote(row, action) &&
        !(action === 'accept' && row.blocks.length);
      const needAccept = pending && !row.blocks.length && row.review.length > 0 && !row.note;
      const flags = {
        all: true,
        pending,
        draft: !!draft,
        required: missing || (!draft && needAccept),
        noted: !!row.note,
        error: !canInspect(row),
        blocked: !!row.blocks.length,
        excluded: row.decision === 'exclude',
        tie: places.get(row.place) > 1,
      };
      const reasons = [
        draft && 'Черновик не записан',
        missing
          ? action === 'accept'
            ? 'Для зачёта нужно обоснование'
            : 'Для исключения нужна причина'
          : !draft && needAccept && 'Для зачёта нужно обоснование',
        ...row.blocks,
        ...row.review,
        row.note && (needsNote(row, row.decision) ? 'Есть обоснование' : 'Есть комментарий'),
        flags.tie && 'Делят место ' + row.place + ' · ' + contestValue(row) + ' / 100',
      ].filter(Boolean);
      return { id: row.id, decision: row.decision, flags, detail: reasons.join(' · ') };
    });
    if (!rows.some((r) => r.flags[group])) group = 'all';
    for (const button of groups.children) {
      const key = button.dataset.group;
      const count = rows.filter((r) => r.flags[key]).length;
      button.lastElementChild.textContent = String(count);
      button.hidden = !count;
      button.setAttribute('aria-pressed', String(group === key));
    }
    const offset = entries.scrollTop;
    entries.replaceChildren();
    for (const { id, decision, flags, detail } of rows.filter((r) => r.flags[group])) {
      const button = elem('button');
      button.type = 'button';
      button.dataset.work = id;
      button.append(elem('strong', id), elem('b', contestLabels[decision]), elem('span', detail));
      button.onclick = () => {
        reveal(id);
        focusRow(id, flags.draft ? 'button' : flags.required ? 'input' : 'select');
      };
      entries.append(button);
    }
    entries.scrollTop = offset;
  }
  check.ontoggle = () => reconcile(sheet());
  function showDraftState() {
    const warning = drafts.size
      ? 'Незаписанные черновики — ' +
        drafts.size +
        '. В JSON, CSV и печать войдут только решения из ведомости.'
      : '';
    for (const info of [byId('ExportInfo'), quick && field('ExportInfo')]) {
      if (!info || info.textContent === warning) continue;
      info.hidden = !warning;
      info.textContent = warning;
    }
    const hint = byId('Draft');
    hint.hidden = !drafts.size;
    hint.textContent = drafts.size
      ? 'Черновики в карточках (' +
        [...drafts.keys()].join(', ') +
        '). В выгрузку и печать входят только записанные решения.'
      : '';
  }
  // Preserve the worksheet filter and wrap once. Invalid files still need a
  // worksheet decision, but cannot be opened in the geometry viewer.
  function nextPending(data, id) {
    const start = data.rows.findIndex((row) => row.id === id) + 1;
    return [...data.rows.slice(start), ...data.rows.slice(0, start)].find(
      (row) =>
        row.id !== id &&
        row.decision === 'pending' &&
        matches(row, filter.value) &&
        row.id.includes(lookup()) &&
        canInspect(row)
    );
  }
  function syncCard(message = '') {
    if (!quick || quick.hidden || !active) return;
    const data = sheet(),
      row = data.rows.find((item) => item.id === active);
    if (!row) return;
    const draft = drafts.get(active),
      next = nextPending(data, active);
    const valid = isCurrent(),
      blocked = !!row.blocks.length;
    const select = field('Choice'),
      note = field('Note');
    const reasons = [...row.blocks, ...row.review].join(' · ');
    field('Code').textContent = row.id;
    field('Score').textContent = contestValue(row) + ' / 100';
    field('State').textContent = contestLabels[row.decision];
    field('State').dataset.choice = row.decision;
    field('Flag').textContent = (blocked ? 'Зачёт недоступен. ' : '') + (reasons || 'Нет замечаний');
    field('Flag').dataset.flag = blocked ? 'blocked' : reasons ? 'review' : 'clear';
    field('Count').replaceChildren(
      elem('span', 'Решений '),
      String(data.approved + data.excluded) + ' из ' + data.total
    );
    field('Count').setAttribute(
      'aria-label',
      'Перейти к ведомости. Решений ' + (data.approved + data.excluded) + ' из ' + data.total
    );
    select.setAttribute('aria-label', 'Решение жюри по ' + active);
    select.value = draft?.action || row.decision;
    select.querySelector('[value=accept]').disabled = blocked;
    const required = needsNote(row, select.value);
    note.setAttribute('aria-label', (required ? 'Обоснование решения по ' : 'Комментарий жюри к ') + active);
    note.setAttribute('aria-required', String(required));
    note.placeholder = required ? 'Укажите обоснование' : 'Комментарий жюри';
    if (note.value !== (draft?.note ?? row.note)) note.value = draft?.note ?? row.note;
    note.removeAttribute('aria-invalid');
    select.removeAttribute('aria-invalid');
    const save = field('Save'),
      advance = field('Next');
    select.disabled = note.disabled = advance.disabled = !valid;
    save.disabled = !valid || !draft;
    field('Discard').hidden = !draft;
    field('Undo').hidden = !!draft || history.at(-1)?.id !== active || !valid;
    field('Undo').title = 'Вернуть предыдущее решение по ' + active;
    advance.textContent = draft
      ? next
        ? 'Записать и далее →'
        : 'Записать и к списку →'
      : next
        ? 'К работе ' + next.id + ' →'
        : 'К ведомости →';
    advance.title =
      (next
        ? 'Следующая работа без решения в этом списке · ' + next.id
        : 'В текущем списке больше нет доступных для просмотра работ без решения') + ' (Ctrl + Enter)';
    const status = !valid
      ? 'Задание изменилось. Восстановите задание этой серии.'
      : message ||
        (draft ? 'Черновик · не записан' : dirty ? 'Сохраните решения в JSON до закрытия страницы' : '');
    if (field('Feedback').textContent !== status) field('Feedback').textContent = status;
    field('Feedback').dataset.tone = !valid || draft ? 'warn' : 'ok';
  }
  function draftBadge(item, id) {
    if (!item) return;
    const editing = drafts.has(id);
    item.querySelector('input').disabled = item.querySelector('select').disabled = editing;
    const badge = item.querySelector('.jury-editing');
    if (!editing) {
      badge?.remove();
      return;
    }
    if (badge) return;
    const discard = elem('button', 'Сбросить черновик');
    discard.className = 'jury-editing';
    discard.type = 'button';
    discard.setAttribute('aria-label', 'Сбросить черновик по ' + id);
    discard.onclick = () => {
      drafts.delete(id);
      render();
      focusRow(id);
    };
    item.querySelector('span').append(discard);
  }
  function setDraft() {
    const row = sheet().rows.find((r) => r.id === active);
    if (!row || quick.hidden || !isCurrent()) return syncCard();
    const action = field('Choice').value,
      note = field('Note').value;
    if (action === row.decision && note === row.note) drafts.delete(active);
    else drafts.set(active, { action, note });
    draftBadge(list.querySelector('#jury-' + active), active);
    undoLabel();
    trackChanges();
  }
  function saveCard(openNext) {
    if (!active || quick.hidden || !isCurrent()) return syncCard();
    const data = sheet(),
      row = data.rows.find((r) => r.id === active),
      entry = drafts.get(active);
    const next = nextPending(data, active);
    if (entry) {
      // Validate with the same scoring guard as the worksheet and JSON export.
      const candidate = rankContest(result, { ...decisions, [active]: entry }).rows.find(
        (r) => r.id === active
      );
      if (candidate.decision !== entry.action) {
        field('Feedback').textContent = row.blocks.length
          ? 'Зачёт недоступен. Выберите другое решение.'
          : 'Сначала укажите обоснование решения.';
        field('Feedback').dataset.tone = 'error';
        const control = field(row.blocks.length ? 'Choice' : 'Note');
        control.setAttribute('aria-invalid', 'true');
        control.focus();
        return;
      }
      history.push({ id: active, action: row.decision, note: row.note, card: true });
      decisions[active] = { action: entry.action, note: entry.note.trim() };
      drafts.delete(active);
      missingReasons.delete(active);
      render();
      syncCard('Записано в ведомость · ' + active);
    }
    if (openNext) {
      if (next) onOpen(next);
      else document.getElementById('returnBatch').click();
    }
  }
  function reveal(id) {
    const row = sheet().rows.find((r) => r.id === id);
    if (!row) return;
    if (!matches(row, filter.value)) filter.value = 'all';
    if (!id.includes(lookup())) find.value = '';
    if (!list.querySelector('#jury-' + id)) render();
    lastCode = id;
    updateNext();
    if (drafts.has(id)) queueMicrotask(() => focusRow(id, 'button'));
  }
  if (quick) {
    quick.setAttribute('aria-label', 'Решение жюри для конкурсной ведомости');
    quick.innerHTML = `
      <div class="q-main">
        <div class="q-title">
          <span class="q-caption">Ведомость</span>
          <strong id="quickCode"></strong>
          <b id="quickScore"></b>
          <span id="quickState"></span>
          <span id="quickFlag"></span>
          <button type="button" id="quickCount" title="Перейти к строке в ведомости"></button>
        </div>
        <div class="q-actions">
          <select id="quickChoice" aria-describedby="quickFlag quickFeedback">
            <option value="pending">На проверке</option>
            <option value="accept">В зачёте</option>
            <option value="exclude">Вне зачёта</option>
          </select>
          <input id="quickNote" type="text" maxlength="320" aria-describedby="quickFlag quickFeedback" autocomplete="off">
          <button type="button" class="ghost" id="quickSave" title="Записать в ведомость без перехода">Записать</button>
          <button type="button" class="button" id="quickNext"></button>
        </div>
        <div class="q-feedback">
          <span id="quickFeedback" role="status"></span>
          <span id="quickExportInfo" hidden></span>
          <button type="button" id="quickDiscard" hidden>Сбросить черновик</button>
          <button type="button" id="quickUndo" hidden>Отменить запись</button>
        </div>
      </div>`;
    field('Choice').onchange = field('Note').oninput = setDraft;
    for (const control of [field('Choice'), field('Note')])
      control.onkeydown = (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          saveCard(true);
        }
      };
    field('Count').onclick = () => document.getElementById('returnBatch').click();
    field('Save').onclick = () => saveCard(false);
    field('Next').onclick = () => saveCard(true);
    field('Discard').onclick = () => {
      drafts.delete(active);
      render();
      field('Choice').focus();
    };
    field('Undo').onclick = () => {
      if (history.at(-1)?.id === active) {
        undo(false);
        field('Choice').focus();
      }
    };
    const listeners = new AbortController();
    quick.addEventListener(
      'reverse-lab-open-judge',
      (event) => {
        const row = sheet().rows.find((r) => r.id === event.detail?.id);
        if (!row || !canInspect(row)) return;
        active = row.id;
        quick.hidden = false;
        syncCard();
      },
      { signal: listeners.signal }
    );
    quick.addEventListener('reverse-lab-return-judge', (event) => reveal(event.detail?.id), {
      signal: listeners.signal,
    });
    const lock = document.getElementById('criteriaLockState'),
      observer = new MutationObserver(() => syncCard());
    if (lock) observer.observe(lock, { subtree: true, childList: true, characterData: true });
    removeQuickJudge = () => {
      listeners.abort();
      observer.disconnect();
      quick.hidden = true;
      quick.replaceChildren();
    };
  }

  function guard(event) {
    event.preventDefault();
    event.returnValue = true;
  }
  removeContestGuard = () => window.removeEventListener('beforeunload', guard);
  function trackChanges(savedAs) {
    const snapshot = JSON.stringify([
      byId('Title').value.trim(),
      byId('Expert').value.trim(),
      result.rows.map(({ id }) => [decisions[id]?.action || 'pending', decisions[id]?.note?.trim() || '']),
    ]);
    if (savedAs !== undefined) {
      savedState = snapshot;
      savedLabel = savedAs;
    }
    const changed = snapshot !== savedState || drafts.size > 0;
    if (changed !== dirty) {
      dirty = changed;
      if (dirty) window.addEventListener('beforeunload', guard);
      else removeContestGuard();
    }
    showDraftState();
    reconcile(sheet());
    syncCard();
    const state = byId('State');
    state.textContent = dirty ? 'Есть несохранённые изменения' : savedLabel;
    state.dataset.dirty = String(dirty);
  }
  byId('Title').oninput = byId('Expert').oninput = () => trackChanges();
  function matches(r, value) {
    if (value === 'clear') return !r.blocks.length && !r.review.length;
    if (value === 'priority') return r.decision === 'pending' && !!(r.blocks.length || r.review.length);
    if (value === 'blocked') return !!r.blocks.length;
    if (value === 'review') return !!r.review.length;
    return value === 'all' || value === r.decision;
  }
  function lookup() {
    return find.value.toUpperCase().replace(/А/g, 'A').replace(/\s/g, '');
  }
  function focusRow(id, field = 'select') {
    const item = list.querySelector('#jury-' + id);
    const control =
      item?.querySelector(field + ':not(:disabled)') ||
      item?.querySelector('button') ||
      list.querySelector('button') ||
      filter;
    control.focus({ preventScroll: true });
    const target =
      item && item.offsetHeight <= Math.min(list.clientHeight, window.innerHeight) ? item : control;
    target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
  function showAll() {
    filter.value = 'all';
    find.value = '';
    lastCode = null;
    render();
  }
  function pendingAfter(items, code, inspect = false) {
    const start = items.findIndex((item) => item.id === 'jury-' + code) + 1;
    return [...items.slice(start), ...items.slice(0, start)].find(
      (item) => item.dataset.decision === 'pending' && (!inspect || !item.querySelector('button').disabled)
    );
  }
  function updateNext() {
    const next = pendingAfter(Array.from(list.children), lastCode);
    const open = byId('OpenNext'),
      inspect = pendingAfter(Array.from(list.children), lastCode, true);
    open.disabled = !inspect;
    open.textContent = inspect ? 'Открыть ' + inspect.dataset.code + ' →' : 'Нет для просмотра';
    open.title = inspect
      ? 'Открыть анализ следующей доступной работы без решения в этом списке'
      : 'Доступных для просмотра работ без решения в этом списке нет';
    open.onclick = () => inspect?.querySelector('button').click();
    byId('Next').disabled = !next;
    byId('Next').textContent = next ? 'К строке ' + next.dataset.code + ' ↓' : 'Нет в очереди';
    byId('Next').title = next
      ? 'К следующей работе без решения в этом списке'
      : 'В этом списке нет работ без решения';
  }
  list.addEventListener('focusin', (event) => {
    const row = event.target.closest('article');
    if (!row || row.dataset.code === lastCode) return;
    lastCode = row.dataset.code;
    updateNext();
  });
  byId('Next').onclick = () => {
    const next = pendingAfter(Array.from(list.children), lastCode);
    if (next) focusRow(next.dataset.code, next.dataset.reason === 'required' ? 'input' : 'select');
  };
  function undoLabel() {
    const undo = byId('Undo'),
      last = history.at(-1);
    undo.dataset.work = last?.id || '';
    undo.disabled = !last || drafts.has(last.id);
    undo.textContent = last ? 'Отмена · ' + last.id : 'Отменить';
    undo.title = last
      ? 'Вернуть решение «' + contestLabels[last.action] + '» по работе ' + last.id
      : 'Нет решений для отмены';
  }
  byId('Undo').onclick = () => undo(true);
  function undo(moveFocus) {
    if (drafts.has(history.at(-1)?.id)) return;
    const previous = history.pop();
    if (!previous) return;
    const { id, action, note } = previous;
    missingReasons.delete(id);
    const currentNote = decisions[id].note;
    decisions[id] = { action, note: previous.card ? note : currentNote.trim() ? currentNote : note };
    const row = sheet().rows.find((r) => r.id === id);
    if (moveFocus) reveal(id);
    render();
    byId('Hint').textContent = id + ' · Восстановлено решение «' + contestLabels[row.decision] + '».';
    if (moveFocus) focusRow(id);
    else syncCard('Запись отменена · ' + id);
  }
  function render(focus, invalid = false) {
    const data = sheet();
    byId('Stage').textContent = data.final
      ? 'Итоговая'
      : data.complete
        ? 'Предварительная'
        : 'Серия не завершена';
    byId('Stage').dataset.final = String(data.final);
    const done = data.approved + data.excluded;
    byId('Stats').textContent = 'Решений ' + done + ' из ' + data.total;
    byId('Progress').max = data.total;
    byId('Progress').value = done;
    Array.from(filter.options).forEach((option, i) => {
      option.textContent =
        filterLabels[i] + ' (' + data.rows.filter((r) => matches(r, option.value)).length + ')';
    });
    const old = focus && list.querySelector('#jury-' + focus);
    const next = old && pendingAfter(Array.from(list.children), focus);
    const neighbour =
      next?.dataset.code ||
      old?.nextElementSibling?.dataset.code ||
      old?.previousElementSibling?.dataset.code;
    const offset = old ? old.offsetTop - list.scrollTop : 0;
    list.replaceChildren();
    byId('Hint').textContent = '';
    const search = lookup();
    updateCuts(data, search);
    const visible = data.rows.filter((r) => matches(r, filter.value) && r.id.includes(search));
    byId('Found').textContent =
      'Показано ' +
      visible.length +
      ' из ' +
      data.processed +
      (filter.value === 'priority' ? ' · Ожидают решения с замечаниями или блокировками' : '');
    for (const r of visible) {
      const item = elem('article');
      item.dataset.decision = r.decision;
      item.dataset.code = r.id;
      item.dataset.reason = r.blocks.length ? 'blocked' : r.review.length ? 'required' : 'none';
      item.id = 'jury-' + r.id;
      const place = elem('strong', r.place === null ? '—' : r.place + '.');
      place.setAttribute('aria-label', r.place ? 'Место ' + r.place : 'Место не присвоено');
      const code = elem('button', r.id);
      code.type = 'button';
      code.className = 'ghost';
      code.disabled = !canInspect(r);
      code.title = code.disabled ? 'Просмотр недоступен' : 'Открыть работу ' + r.id;
      code.setAttribute('aria-label', code.disabled ? r.id + ' · ' + code.title : code.title);
      code.onclick = () => onOpen(r);
      const points = elem('b', String(contestValue(r)).replaceAll('.', ','));
      points.append(elem('small', ' / 100'));
      if (Number.isFinite(r.score))
        points.style.setProperty('--points', Math.min(100, Math.max(0, r.score)) + '%');
      else points.className = 'interval';

      const reason = elem('span');
      reason.id = 'jury-reason-' + r.id;
      if (r.blocks.length) reason.append(elem('b', 'Зачёт недоступен. '));
      reason.append([...r.blocks, ...r.review].join(' · ') || 'Нет замечаний');
      const choose = elem('select');
      choose.setAttribute('aria-label', 'Решение по ' + r.id);
      choose.setAttribute('aria-describedby', reason.id);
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
      note.placeholder = item.dataset.reason === 'required' ? 'Обоснование' : 'Комментарий';
      note.value = decisions[r.id]?.note || '';
      note.setAttribute('aria-label', 'Комментарий к ' + r.id);
      note.setAttribute('aria-describedby', reason.id);
      function requireNote(moveFocus = true) {
        const msg = 'Введите причину и выберите решение.';
        note.setAttribute('aria-invalid', 'true');
        note.placeholder = 'Нужно обоснование';
        reason.querySelector('em')?.remove();
        const hint = elem('em', msg);
        hint.setAttribute('role', 'alert');
        reason.append(hint);
        choose.value = r.decision;
        if (moveFocus) focusRow(r.id, 'input');
      }
      const decide = (action, missing = false) => {
        history.push({ id: r.id, action: r.decision, note: decisions[r.id]?.note || '' });
        decisions[r.id] = { action, note: note.value };
        if (missing) missingReasons.set(r.id, r.decision);
        else missingReasons.delete(r.id);
        if (missing && !matches({ ...r, decision: action }, filter.value)) filter.value = 'all';
        render(r.id, missing);
      };
      note.oninput = () => {
        if (!note.value.trim() && needsNote(r, r.decision)) {
          decide('pending', true);
          return;
        }
        note.removeAttribute('aria-invalid');
        reason.querySelector('em')?.remove();
        if (note.value.trim()) missingReasons.delete(r.id);
        // Typing must not activate an invalid decision imported without its justification.
        decisions[r.id] = { action: r.decision, note: note.value };
        trackChanges();
      };
      note.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          choose.focus();
        }
      };
      choose.onchange = () => {
        if (needsNote(r, choose.value) && !note.value.trim()) {
          if (r.decision === 'pending') missingReasons.set(r.id, choose.value);
          requireNote();
          reconcile(sheet());
        } else decide(choose.value);
      };
      item.append(place, code, points, reason, note, choose);
      draftBadge(item, r.id);
      list.append(item);
      if (invalid && r.id === focus) requireNote(false);
    }
    if (!visible.length) {
      const empty = elem('div');
      empty.className = 'jury-empty';
      empty.append(
        elem(
          'span',
          filter.value === 'pending' && !data.pending
            ? 'Все обработанные работы рассмотрены.'
            : 'Нет работ по этому фильтру.'
        )
      );
      const reset = elem('button', 'Показать все');
      reset.className = 'ghost';
      reset.type = 'button';
      reset.onclick = () => {
        showAll();
        filter.focus();
      };
      empty.append(reset);
      list.append(empty);
    }
    if (focus) {
      const active = !invalid && neighbour && list.querySelector('#jury-' + neighbour);
      const target = active || list.querySelector('#jury-' + focus) || list.querySelector('article');
      if (target && old) list.scrollTop = target.offsetTop - offset;
      focusRow(target?.dataset.code, invalid ? 'input' : 'select');
    } else list.scrollTop = 0;
    trackChanges();
    undoLabel();
    updateNext();
  }
  find.oninput = filter.onchange = () => {
    lastCode = null;
    render();
  };
  find.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.repeat) {
      e.preventDefault();
      const code = list.querySelector('article button:not(:disabled)');
      if (lookup() && list.querySelectorAll('article').length === 1) code?.click();
      else code?.focus();
    }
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
    if (!csv) {
      // restoreContest skips entries without file hashes and rejects partial series.
      const missing = data.rows
        .filter((r) => !r.sha256 && (r.decision !== 'pending' || r.note))
        .map((r) => r.id);
      if (data.complete && !missing.length) trackChanges('JSON выгружен');
      byId('Hint').textContent = !data.complete
        ? 'Серия прервана. JSON содержит частичные данные, их нельзя загрузить обратно.'
        : missing.length
          ? 'JSON выгружен. Решения по работам без хеша нельзя восстановить — ' + missing.join(', ') + '.'
          : '';
    }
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
      if (dirty && !window.confirm('Заменить решения и черновики карточек данными из JSON?')) return;
      drafts.clear();
      missingReasons.clear();
      decisions = next;
      byId('Title').value = String(saved.title || '').slice(0, 120);
      byId('Expert').value = String(saved.expert || '').slice(0, 80);
      history.length = 0;
      trackChanges('Загружено из JSON');
      showAll();
      byId('Hint').textContent =
        'Решения восстановлены по кодам и хешам. Проверьте авторство перед печатью.' +
        (result.rows.some((r) => !r.scan_sha256) ? ' Работы без хеша оставлены на проверке.' : '');
    } catch (error) {
      if (root.contains(e.target))
        byId('Hint').textContent = error instanceof SyntaxError ? 'Неверный формат JSON.' : error.message;
    }
  };
  function preparePrint() {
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
  }
  byId('Print').addEventListener('reverse-lab-print', preparePrint);
  byId('Print').onclick = () => {
    preparePrint();
    try {
      window.print();
    } finally {
      document.body.classList.remove('printing-contest');
    }
  };
  trackChanges('');
  render();
  return () => dirty;
}
