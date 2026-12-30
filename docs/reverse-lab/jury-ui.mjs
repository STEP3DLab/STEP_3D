import { metrologyEvidence } from './metrology.mjs?v=230';
import { regionalJuryScheme, checkJuryScheme, assessJuryRow } from './jury-scheme.mjs?v=230';
import { importJuryScheme } from './sheet-import.mjs?v=230';
import { exportJurySheet } from './sheet-export.mjs?v=230';

// Explicit, immutable snapshot. Switching to another model never changes a participant's sheet.
export function juryEvidence(report) {
  const values = [];
  if (!report || report.cad_only || !report.comparison) return values;
  const src = report.source || {},
    c = report.comparison;
  function put(name, value, unit = '') {
    if (value != null && value !== '') values.push({ name, value: String(value), unit });
  }
  put('Работа', report.input_label || 'Проверка модели');
  put('Дата расчёта UTC', report.generated_at);
  put('Версия Reverse Lab', report.software?.version);
  put(
    'Совмещение',
    report.registration?.method === 'datum_planes'
      ? 'По трём плоскостям A / B / C · проверьте соответствие заданию'
      : report.registration?.method === 'rigid_icp'
      ? 'ICP · проверьте базы отдельно'
      : report.registration
        ? 'По реперам · сверьте с заданными базами'
        : 'По исходным координатам · базы не проверены'
  );
  put('Состояние регистрации', report.registration?.status || src.prealignment_status);
  put('Порог', c.threshold_mm, 'мм');
  const dirs = ['Работа → CAD', 'CAD → работа'];
  [c, report.surface_comparison?.reference_to_source].forEach((m, i) => {
    if (!m) return;
    for (const [key, label] of [
      ['rms', 'RMS'],
      ['p95', 'P95'],
      ['max', 'максимум выборки'],
    ])
      if (Number.isFinite(m[key])) put(dirs[i] + ' · ' + label, m[key], 'мм');
    if (Number.isFinite(m.within)) put(dirs[i] + ' · в пороге', Number((100 * m.within).toFixed(6)), '%');
    const d = report.feature_inspection?.directions?.[i];
    if (d) {
      put(dirs[i] + ' · контроль сетки, максимум', d.max_mm, 'мм');
      put(dirs[i] + ' · за порогом', d.outside + ' из ' + d.count);
    }
  });
  if (report.surface_comparison && !report.feature_inspection)
    put('Контроль особенностей сетки', 'Дополнительный результат не приложен');
  put(
    'Значение результатов',
    'Расстояния по выборке, без подтверждения точности средств измерений. Сверьте с заданием сечения, базирование и объём.'
  );
  const dims = report.measurements?.rows || [];
  const state = { within: 'В допуске', outside: 'Вне допуска', review: 'Проверить вручную', info: 'Для сведения' };
  const value = (n) => (Number.isFinite(n) ? String(n).replace('.', ',') : '—');
  if (dims.length)
    put(
      'Размеры · ' + dims.length,
      'В порядке таблицы. Пустое значение означает отсутствие измерения. Полная детализация в JSON.'
    );
  for (const d of dims.slice(0, 100)) {
    put(
      '№' + d.id + ' · ' + d.label,
      [
        state[d.status] || d.status,
        'Номинал ' + value(d.nominal),
        'Факт ' + value(d.actual),
        'Δ ' + value(d.delta),
        'Порог ' + value(d.tolerance),
        d.reason,
      ]
        .filter(Boolean)
        .join(' · '),
      'мм'
    );
  }
  if (dims.length > 100)
    put('Продолжение', 'Включены первые 100 из ' + dims.length + ' размеров. Остальные смотрите в отчёте JSON.');
  values.push(...metrologyEvidence(report));
  put('SHA-256 работы', src.scan_sha256);
  put('SHA-256 эталона', src.mesh_sha256);
  put('SHA-256 реперов', src.registration_sha256);
  return values;
}

export function mountJurySheet({ getReport, closeNavigation }) {
  const $ = (id) => document.getElementById(id),
    modal = $('jurySheet');
  const esc = (x) =>
    String(x ?? '').replace(
      /[<>"'&]/g,
      (k) => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '&': '&amp;' })[k]
    );
  const fmt = (n) => (n == null ? '—' : Number(n.toFixed(2)).toLocaleString('ru-RU'));
  const qs = (s, n = modal) => Array.from(n.querySelectorAll(s));
  const key = 'reverse-lab:sheet:22';
  const date = new Date(),
    today = new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const meta = [
    'Средство измерений и номер',
    'Сведения о калибровке',
    'Базы и метод совмещения',
    'Неопределённость U, мм и k',
  ];
  const emptyWork = (code = '') => ({ code, entries: {}, evidence: [], metrology: [] });
  function create(scheme = regionalJuryScheme(), source = '') {
    checkJuryScheme(scheme);
    return {
      scheme,
      source,
      version: source ? 'Загруженная схема' : 'Профиль РЭ 2026',
      stage: 'Региональный этап',
      date: today,
      locked: false,
      sub: scheme.rows[0].sub,
      works: [emptyWork()],
      at: 0,
      groups: {},
    };
  }
  let state,
    filter = '',
    search = '',
    available = true,
    dirty = false,
    reading = false;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved?.works?.[saved.at] && checkJuryScheme(saved.scheme) && saved.scheme.rows.some((r) => r.sub === saved.sub))
      state = saved;
  } catch {}
  const work = () => state.works[state.at];
  const rows = () => state.scheme.rows;
  const part = () => rows().filter((r) => r.sub === state.sub);
  const group = () => state.groups[state.sub] || ['', '', '', ''];
  const item = (r) => work().entries[r.id] || {};
  const score = (r) => assessJuryRow(r, item(r));
  const total = (list) => list.reduce((a, r) => a + Math.round(r.max * 100), 0) / 100;
  const sum = (list) => list.reduce((a, r) => a + Math.round((score(r).score ?? 0) * 100), 0) / 100;
  const done = (list) => list.filter((r) => score(r).score != null).length;
  function message(text = '', warning = false) {
    $('jsMessage').textContent = text;
    $('jsMessage').classList.toggle('js-warn', warning);
  }
  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
      available = true;
    } catch {
      available = false;
    }
    $('jsSave').textContent = available ? 'Черновик в этой вкладке' : 'Память вкладки недоступна · выгрузите Excel';
  }
  function resetView() {
    search = filter = '';
    $('jsQuery').value = '';
    $('jsFilter').value = '';
    $('jsBody').scrollTop = 0;
    message();
  }
  function init() {
    state = state || create();
    modal.innerHTML = `<div class="js-frame">
    <header class="js-head"><div class="js-title"><h2 id="jsTitle">Оценочный лист</h2><span id="jsSubtitle"></span></div>
      <button id="jsImport" class="js-soft">Загрузить схему XLSX</button>
      <input type="file" id="jsFile" accept=".xlsx" hidden>
      <button id="jsSettings" aria-expanded="false" aria-controls="jsFields">Реквизиты</button>
      <button id="jsClose" aria-label="Закрыть оценочный лист">×</button></header>
    <div id="jsBody">
    <section id="jsFields" hidden>
      <div class="js-grid">
       <label>Мероприятие<input maxlength="240" id="jsEvent"></label>
       <label>Этап<input maxlength="100" id="jsStage"></label>
       <label>Редакция схемы<input maxlength="100" id="jsVersion"></label>
       <label>Дата<input type="date" id="jsDate"></label>
      </div>
      <div class="js-details"><b id="jsTeam"></b><button id="jsCopy">На все субкритерии</button></div>
      <div class="js-grid">${['Руководитель', 'Эксперт 1', 'Эксперт 2', 'Эксперт 3'].map((name, i) => `<label>${name}<input data-expert="${i}" maxlength="100" placeholder="Фамилия И. О."></label>`).join('')}</div>
      <div class="js-details"><b id="jsInstrument"></b></div>
      <div class="js-grid">${meta.map((name, i) => `<label>${name}<input data-meta="${i}" maxlength="140"></label>`).join('')}</div>
      <div class="js-details"><span>Вкладка хранит черновики до закрытия. Сохраните нужные ведомости в Excel.</span>
       <button id="jsReset">Очистить сессию</button></div>
    </section>
    <div class="js-line">
      <label id="jsCodeBox">Код работы<input id="jsCode" maxlength="50" autocomplete="off" placeholder="Например, А001"></label>
      <select id="jsWorks" aria-label="Открыть работу" hidden></select>
      <button id="jsNew">+ Работа</button>
      <button id="jsAttach" hidden>Приложить измерения</button>
      <span class="js-grow"></span>
      <div id="jsCount"></div>
      <button id="jsLock" class="js-main">Зафиксировать схему</button>
    </div>
    <details id="jsGuide"><summary><span id="jsOrigin"></span></summary>
      <div id="jsInstructions"></div>
      <p>Для каждого кода можно приложить до трёх расчётов. Сведения о средствах измерения вносятся в реквизитах. Рабочий лист для сверки. Официальную ведомость выгружают из ЦСО. Импортируйте «Критерии оценки» со столбцами A–I из комплекта этапа. До фиксации доступен пустой бланк.</p>
      <p>И — измеримый аспект. С — три независимые отметки от 0 до 3. Рабочий пересчёт за аспект равен максимуму, умноженному на сумму отметок и делённому на 9, с округлением до сотых. Разброс больше 1 требует переоценки. Процент совпадения моделей в баллы не переводится.</p>
      <p><a href="https://irkat.ru/wp-content/docs/2025/Chempionat_Professionali/RI/Konkursnoe_zadanie.pdf#page=10" target="_blank" rel="noopener">Задание РЭ 2026</a> · <a href="https://irkat.ru/wp-content/docs/2025/Chempionat_Professionali/RI/Kriterii_ocenki.xlsx" target="_blank" rel="noopener">Исходная схема XLSX</a> · <a href="https://step3dlab.github.io/STEP_3D/reverse-lab/audit.html" target="_blank" rel="noopener">Аудит и ограничения</a></p>
    </details>
    <details id="jsEvidence" hidden><summary id="jsEvidenceTitle"></summary><dl></dl><button id="jsDetach">Убрать последний расчёт</button></details>
    <div class="js-layout">
      <nav id="jsModules" aria-label="Критерии чемпионата"></nav>
      <section class="js-list">
        <div class="js-top">
         <div class="js-tools">
          <select id="jsSub" aria-label="Субкритерий"></select>
          <input type="search" id="jsQuery" placeholder="Поиск по схеме" aria-label="Поиск по схеме">
          <select id="jsFilter" aria-label="Фильтр аспектов"><option value="">Все аспекты</option><option value="missing">Без оценки</option><option value="conflict">Расхождения</option><option value="error">Ошибки ввода</option><option value="J">Судейские</option><option value="M">Измеримые</option></select>
         </div>
         <div class="js-status"><b id="jsPart"></b><span id="jsPoints"></span></div>
         <progress id="jsProgress" aria-label="Оценено аспектов"></progress>
        </div>
        <div id="jsRows"></div>
        <button id="jsNext">К следующему пропуску →</button>
      </section>
    </div>
    </div>
    <footer class="js-foot">
      <div class="js-grow"><span id="jsMessage" role="status"></span><small id="jsSave"></small></div>
      <select id="jsScope" aria-label="Состав Excel"><option value="all">Вся ведомость</option><option value="sub">Субкритерий</option></select>
      <button id="jsBlank">Пустой бланк</button>
      <button id="jsExport" class="js-main">Скачать Excel</button>
    </footer></div>`;
    $('jsClose').onclick = () => modal.close();
    $('jsSettings').onclick = () => {
      const f = $('jsFields');
      f.hidden = !f.hidden;
      $('jsSettings').setAttribute('aria-expanded', String(!f.hidden));
      $('jsBody').scrollTop = 0;
    };
    $('jsCode').oninput = (e) => {
      work().code = e.target.value;
      $('jsInstrument').textContent = 'Метрологические сведения · ' + (work().code || 'текущая работа');
      save();
    };
    for (const [id, key] of [
      ['jsEvent', 'title'],
      ['jsStage', 'stage'],
      ['jsVersion', 'version'],
      ['jsDate', 'date'],
    ]) {
      $(id).oninput = (e) => {
        (key === 'title' ? state.scheme : state)[key] = e.target.value;
        save();
      };
    }
    qs('[data-expert]').forEach(
      (node, i) =>
        (node.oninput = () => {
          const experts = group();
          experts[i] = node.value;
          state.groups[state.sub] = experts;
          save();
        })
    );
    qs('[data-meta]').forEach(
      (node, i) =>
        (node.oninput = () => {
          work().metrology ??= [];
          work().metrology[i] = node.value;
          dirty = true;
          save();
        })
    );
    $('jsCopy').onclick = () => {
      if (!confirm('Назначить эту группу на все субкритерии? Другие составы групп будут заменены.')) return;
      for (const r of rows()) state.groups[r.sub] = [...group()];
      save();
      message('Группа назначена на все субкритерии.');
    };
    $('jsReset').onclick = () => {
      if (!confirm('Удалить из этой вкладки все работы, оценки, ФИО и схему? Сначала сохраните ведомости.')) return;
      state = create();
      dirty = false;
      resetView();
      render();
    };
    $('jsWorks').onchange = (e) => {
      state.at = Number(e.target.value);
      resetView();
      render();
    };
    $('jsNew').onclick = () => {
      if (state.works.length >= 50) return message('До 50 работ. Выгрузите Excel и начните новую сессию.', true);
      if (!state.locked) return;
      const code = prompt('Код новой работы. Оценки и измерения останутся в прежней ведомости.', '')?.trim();
      if (!code) return;
      if (code.length > 50 || state.works.some((w) => w.code.toLowerCase() === code.toLowerCase()))
        return message('Укажите уникальный код длиной до 50 знаков.', true);
      state.works.push(emptyWork(code));
      state.at = state.works.length - 1;
      state.sub = rows()[0].sub;
      resetView();
      render();
    };
    $('jsLock').onclick = () => {
      const code = work().code.trim();
      if (!code) {
        message('Введите код работы. Для пустого бланка код не нужен.', true);
        $('jsCode').focus();
        return;
      }
      if (!state.scheme.title.trim() || !state.version.trim() || !state.date) {
        if ($('jsFields').hidden) $('jsSettings').click();
        return message('Укажите мероприятие, редакцию и дату.', true);
      }
      const warnings = rows().filter((r) => r.warning).length;
      if (
        !confirm(
          'Зафиксировать схему для этой сессии? ' +
            (warnings
              ? 'Расхождений в тексте и максимумах — ' +
                warnings +
                '. Для рабочей сверки будут использованы числа из столбца I. Подтвердите их с главным экспертом. '
              : '') +
            'Изменить схему можно будет только после очистки сессии.'
        )
      )
        return;
      work().code = code;
      state.locked = true;
      state.lockTime = new Date().toISOString();
      $('jsGuide').open = false;
      render();
      message('Схема зафиксирована. Выберите аспект для оценки.');
    };
    $('jsImport').onclick = () => $('jsFile').click();
    $('jsFile').onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file || state.locked || reading) return;
      reading = true;
      $('jsReset').disabled = true;
      $('jsLock').disabled = $('jsImport').disabled = true;
      message('Читаю критерии…');
      try {
        const scheme = checkJuryScheme(await importJuryScheme(file));
        const next = create(scheme, file.name);
        next.works[0].code = work().code;
        next.works[0].metrology = work().metrology;
        if (
          !confirm(
            'Применить «' +
              scheme.skill +
              '»? Аспектов — ' +
              scheme.rows.length +
              '. Текущие реквизиты и состав групп заменятся.'
          )
        )
          return message('Загрузка отменена.');
        state = next;
        resetView();
        render();
        message('Загружено из XLSX · ' + rows().length + ' аспектов.');
      } catch (err) {
        message('Схема не изменена. ' + err.message, true);
      } finally {
        reading = false;
        $('jsReset').disabled = false;
        $('jsLock').disabled = $('jsImport').disabled = false;
      }
    };
    $('jsAttach').onclick = () => {
      const evidence = juryEvidence(getReport());
      if (!evidence.length) return message('Сначала завершите сравнение двух моделей.', true);
      if (
        !confirm(
          'Приложить результаты «' +
            evidence[0].value +
            '» к работе ' +
            work().code +
            '? Проверьте код и соответствие файлов.'
        )
      )
        return;
      const previous = work().evidence.findIndex(
        (x) => x.name === 'Дата расчёта UTC' && x.value === getReport()?.generated_at
      );
      if (previous >= 1) {
        const first = previous - 1;
        const next = work().evidence.findIndex((x, i) => i > previous && x.name === 'Работа');
        const count = (next === -1 ? work().evidence.length : next) - first;
        if (JSON.stringify(work().evidence.slice(first, first + count)) === JSON.stringify(evidence))
          return message('Этот расчёт уже приложен к работе.', true);
        if (!confirm('Обновить приложенный расчёт с учётом изменений в измерениях?')) return;
        work().evidence.splice(first, count, ...evidence);
      } else work().evidence.push(...evidence);
      showEvidence();
      $('jsEvidence').open = true;
      dirty = true;
      save();
    };
    $('jsDetach').onclick = () => {
      if (confirm('Убрать последний приложенный расчёт из этой ведомости?')) {
        const data = work().evidence;
        data.splice(data.map((x) => x.name).lastIndexOf('Работа'));
        showEvidence();
        save();
      }
    };
    $('jsSub').onchange = (e) => selectSub(e.target.value);
    $('jsQuery').oninput = (e) => {
      search = e.target.value.trim().toLowerCase();
      renderRows();
    };
    $('jsFilter').onchange = (e) => {
      filter = e.target.value;
      renderRows();
    };
    $('jsNext').onclick = () => {
      const n = rows().findIndex((r) => r.sub === state.sub);
      const next = [...rows().slice(n), ...rows().slice(0, n)].find((r) => score(r).score == null);
      if (next) reveal(next);
    };
    $('jsBlank').onclick = () => download(true);
    $('jsExport').onclick = () => download(false);
    modal.addEventListener('keydown', (e) => e.stopPropagation());
    window.addEventListener('beforeunload', (e) => {
      if (dirty && !available) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }
  function selectSub(sub) {
    state.sub = sub;
    resetView();
    render();
    if ($('jsBody').scrollHeight > $('jsBody').clientHeight * 1.1)
      modal.querySelector('.js-layout').scrollIntoView({ block: 'start' });
  }
  function reveal(r) {
    selectSub(r.sub);
    const card = $('jsRow' + rows().indexOf(r));
    card.scrollIntoView({ block: 'center' });
    card
      .querySelector('input:not(:disabled),button:not(:disabled),select:not(:disabled),summary')
      ?.focus({ preventScroll: true });
  }
  function showEvidence() {
    const list = work().evidence;
    const count = list.filter((entry) => entry.name === 'Работа').length;
    const attached = list.some((x) => x.name === 'Дата расчёта UTC' && x.value === getReport()?.generated_at);
    $('jsAttach').hidden = !state.locked || !getReport()?.comparison || (count >= 3 && !attached);
    $('jsAttach').textContent = attached ? 'Обновить измерения' : count ? 'Приложить расчёт ' + (count + 1) : 'Приложить измерения';
    $('jsEvidence').hidden = !list.length;
    $('jsEvidenceTitle').textContent =
      'Измерения · ' +
      count +
      ' из 3 · ' +
      list
        .filter((x) => x.name === 'Работа')
        .map((x) => x.value)
        .join(' / ');
    $('jsEvidence').querySelector('dl').innerHTML = list
      .map((x) => `<dt>${esc(x.name)}</dt><dd>${esc(x.value)} ${esc(x.unit)}</dd>`)
      .join('');
  }
  function render() {
    const s = state.scheme,
      list = rows(),
      warnings = list.filter((r) => r.warning);
    $('jsSubtitle').textContent = s.skill + ' · ' + state.version;
    $('jsCode').value = work().code;
    $('jsWorks').hidden = state.works.length === 1;
    $('jsCodeBox').hidden = state.works.length !== 1;
    $('jsWorks').innerHTML = state.works
      .map(
        (w, i) =>
          `<option value="${i}">${esc(w.code)} · ${
            Object.keys(w.entries).filter((id) => {
              const r = list.find((r) => r.id === id);
              return r && assessJuryRow(r, w.entries[id]).score != null;
            }).length
          }/${list.length}</option>`
      )
      .join('');
    $('jsWorks').value = String(state.at);
    $('jsLock').hidden = $('jsImport').hidden = state.locked;
    $('jsNew').hidden = !state.locked;
    $('jsExport').disabled = !state.locked;
    $('jsEvent').value = s.title;
    $('jsStage').value = state.stage;
    $('jsDate').value = state.date;
    $('jsVersion').value = state.version;
    for (const id of ['jsCode', 'jsEvent', 'jsVersion', 'jsStage', 'jsDate']) $(id).readOnly = state.locked;
    $('jsTeam').textContent = 'Группа оценки · ' + state.sub;
    $('jsInstrument').textContent = 'Метрологические сведения · ' + (work().code || 'текущая работа');
    qs('[data-meta]').forEach((node, i) => (node.value = work().metrology?.[i] || ''));
    qs('[data-expert]').forEach((node, i) => (node.value = group()[i] || ''));
    $('jsOrigin').textContent =
      (state.source || 'РЭ 2026 · адаптированная схема') +
      '   ·   ' +
      list.length +
      ' аспектов   ·   ' +
      warnings.length +
      ' расхождений' +
      (state.locked ? '   ·   Зафиксирована' : '   ·   Как оценивать');
    $('jsInstructions').textContent =
      (state.source
        ? 'Схема загружена из Excel.'
        : 'Встроенный профиль с сокращёнными подсказками. Сверьте его с редакцией своего этапа.') +
      (warnings.length
        ? ' Различаются текст правила и максимум в строках ' +
          warnings.map((r) => r.src).join(', ') +
          '. В расчёте используются числа из столбца I.'
        : '') +
      (state.locked ? ' Зафиксировано ' + new Date(state.lockTime).toLocaleString('ru-RU') + '.' : '');
    $('jsModules').innerHTML = s.criteria
      .map(
        (c, i) =>
          `<button data-module="${i}" title="${esc(c.name)}" aria-pressed="${part()[0].criterion === c.code}"><b>${esc(c.code)}</b><span>${esc(c.name)}<small></small></span></button>`
      )
      .join('');
    qs('[data-module]').forEach(
      (b, i) => (b.onclick = () => selectSub(list.find((r) => r.criterion === s.criteria[i].code).sub))
    );
    const subs = new Map(list.map((r) => [r.sub, r.subName]));
    $('jsSub').innerHTML = Array.from(
      subs,
      ([sub, name]) => `<option value="${esc(sub)}">${esc(sub)} · ${esc(name)}</option>`
    ).join('');
    $('jsSub').value = state.sub;
    $('jsScope').options[1].textContent = 'Только ' + state.sub;
    $('jsEvidence').open = false;
    showEvidence();
    renderRows();
    save();
  }
  function refresh() {
    const list = rows(),
      current = part(),
      count = done(list);
    $('jsCount').textContent =
      count === list.length ? 'Сумма · ' + fmt(sum(list)) + ' / 100' : 'Оценено ' + count + ' из ' + list.length;
    $('jsNext').hidden = !state.locked || count === list.length;
    const active = part()[0];
    $('jsPart').textContent =
      search || filter
        ? 'Фильтр по всем модулям'
        : active.criterion + ' · ' + state.scheme.criteria.find((c) => c.code === active.criterion).name;
    $('jsScope').options[1].disabled = !!(search || filter);
    if (search || filter) $('jsScope').value = 'all';
    $('jsPoints').textContent =
      done(current) +
      ' / ' +
      current.length +
      ' оценено   ·   ' +
      (done(current) ? fmt(sum(current)) : '—') +
      ' из ' +
      fmt(total(current)) +
      ' б.';
    if (search || filter) $('jsPoints').textContent = count + ' / ' + list.length + ' оценено';
    $('jsProgress').max = current.length;
    $('jsProgress').value = done(current);
    if (search || filter) {
      $('jsProgress').max = list.length;
      $('jsProgress').value = count;
    }
    qs('[data-module]').forEach((b, i) => {
      const group = list.filter((r) => r.criterion === state.scheme.criteria[i].code);
      b.querySelector('small').textContent = done(group) + ' / ' + group.length + '   ·   ' + fmt(total(group)) + ' б.';
    });
    if (state.works.length > 1)
      $('jsWorks').selectedOptions[0].textContent = work().code + ' · ' + count + '/' + list.length;
  }
  function renderRows() {
    const list = rows();
    const found = (search || filter ? list : part()).filter(
      (r) =>
        (!filter ||
          (filter === 'missing' && score(r).score == null) ||
          (filter === 'error' && score(r).error) ||
          (filter === 'conflict' && r.warning) ||
          filter === r.type) &&
        (!search || [r.id, r.name, r.rule, r.subName, r.src].join(' ').toLowerCase().includes(search))
    );
    const root = $('jsRows');
    root.innerHTML =
      (search || filter
        ? `<div class="js-matches">По всей схеме · ${found.length} <button id="jsClear">Сбросить</button></div>`
        : '') +
      found
        .map((r) => {
          const i = list.indexOf(r),
            entry = item(r),
            label = esc(r.id + ' · ' + r.name);
          const disabled = state.locked ? '' : ' disabled';
          const controls =
            r.type === 'J'
              ? [0, 1, 2]
                  .map(
                    (j) =>
                      `<label>Э${j + 1}<select data-mark="${j}" aria-label="${label} · эксперт ${j + 1}"${disabled}><option value="">—</option>${[0, 1, 2, 3].map((x) => `<option ${entry.marks?.[j] === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`
                  )
                  .join('')
              : (r.steps || [0, r.max])
                  .map(
                    (n) =>
                      `<button data-value="${n}" aria-label="${label} · ${fmt(n)} балла"${disabled}>${fmt(n)}</button>`
                  )
                  .join('') +
                (!r.steps
                  ? `<input data-value-input inputmode="decimal" maxlength="5" aria-label="${label} · балл по шкале" value="${esc(entry.value)}" placeholder="Балл"${disabled}>`
                  : '');
          return `<article class="js-row" id="jsRow${i}" data-index="${i}">
      <div class="js-desc"><small>${esc(r.id)} · ${r.type === 'J' ? 'Судейский' : 'Измеримый'} · до ${fmt(r.max)} б.</small>
      <strong>${esc(r.name)}</strong>
      ${r.warning ? `<div class="js-warn">${esc(r.warning)}</div>` : ''}
      <details><summary>Методика и заметка</summary><p>${esc(r.rule)}</p>
      ${(r.levels || []).map((v, n) => `<p><b>${n}</b> · ${esc(v)}</p>`).join('')}
      <p>Строка ${esc(r.src)} · проф. задача ${esc(r.task || '—')}</p>
      <textarea maxlength="500" rows="2" placeholder="Основание оценки или ссылка на измерение" aria-label="Заметка ${esc(r.id)}"${disabled}>${esc(entry.note)}</textarea>
      </details></div><div class="js-controls"><div>${controls}<button class="js-del" aria-label="Сбросить оценку ${esc(r.id)}" title="Сбросить оценку"${disabled}>×</button></div><output></output></div></article>`;
        })
        .join('');
    if ($('jsClear'))
      $('jsClear').onclick = () => {
        resetView();
        renderRows();
      };
    for (const n of qs('.js-row')) {
      const r = list[Number(n.dataset.index)];
      function paint() {
        const result = score(r);
        n.dataset.result = result.error ? 'error' : result.score == null ? 'pending' : 'done';
        n.querySelector('output').textContent =
          result.error ||
          (result.score == null ? (state.locked ? 'Без оценки' : 'Предпросмотр') : fmt(result.score) + ' б.');
        for (const b of qs('[data-value]', n))
          b.setAttribute('aria-pressed', String(result.score === Number(b.dataset.value)));
        n.querySelector('summary').textContent = item(r).note ? 'Методика · есть заметка' : 'Методика и заметка';
      }
      function change(patch) {
        if (!state.locked) return;
        work().entries[r.id] = { ...item(r), ...patch };
        dirty = true;
        paint();
        refresh();
        save();
        message();
      }
      const input = n.querySelector('[data-value-input]');
      for (const b of qs('[data-value]', n))
        b.onclick = () => {
          if (input) input.value = b.dataset.value;
          change({ value: b.dataset.value });
        };
      if (input) input.oninput = () => change({ value: input.value });
      const selects = qs('[data-mark]', n);
      selects.forEach(
        (node) =>
          (node.onchange = () => change({ marks: selects.map((x) => (x.value === '' ? null : Number(x.value))) }))
      );
      const notes = n.querySelector('textarea');
      notes.oninput = () => change({ note: notes.value });
      n.querySelector('.js-del').onclick = () => {
        selects.forEach((x) => (x.value = ''));
        if (input) input.value = '';
        change({ value: '', marks: [null, null, null] });
      };
      paint();
    }
    refresh();
  }
  async function download(blank) {
    const scope = $('jsScope').value === 'sub' ? state.sub : '';
    const list = scope ? part() : rows();
    const bad = list.find((r) => score(r).error);
    if (!blank && bad) {
      reveal(bad);
      return message(bad.id + ' · ' + score(bad).error, true);
    }
    if (!blank && !state.locked) return;
    const at = state.at,
      code = work().code.trim();
    const teams = new Set(rows().map((r) => JSON.stringify(state.groups[r.sub] || ['', '', '', ''])));
    const data = {
      ...state.scheme,
      code,
      version: state.version + (state.locked ? ' · ' + new Date(state.lockTime).toLocaleString('ru-RU') : ''),
      stage: state.stage,
      date: state.date,
      locked: state.locked,
      blank,
      scope,
      experts: scope || teams.size === 1 ? group() : [],
      groups: state.groups,
      evidence: blank
        ? []
        : [
            ...meta.map((name, i) => ({ name, value: work().metrology?.[i], unit: '' })).filter((x) => x.value),
            ...work().evidence,
          ],
      rows: list.map((r) => ({
        ...r,
        score: blank ? null : score(r).score,
        marks: blank ? [null, null, null] : item(r).marks || [null, null, null],
        note: blank ? '' : item(r).note || '',
      })),
    };
    const filename =
      ['Reverse-Lab', code, scope, blank ? 'blank' : 'sheet']
        .filter(Boolean)
        .join('-')
        .replace(/[^\p{L}\d.-]/gu, '_') + '.xlsx';
    const btn = $(blank ? 'jsBlank' : 'jsExport');
    btn.disabled = true;
    try {
      const bytes = await exportJurySheet(data);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      );
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      if (!blank && !scope && at === state.at && state.works.length === 1) dirty = false;
      message(
        blank
          ? 'Пустой бланк подготовлен.'
          : 'Excel · ' + code + ' · оценено ' + done(list) + ' из ' + list.length + '.'
      );
    } catch (err) {
      message('Не удалось создать Excel. ' + err.message, true);
    } finally {
      btn.disabled = false;
    }
  }
  function open() {
    if (!modal.firstChild) init();
    closeNavigation();
    render();
    modal.showModal();
    document.body.classList.add('js-open');
    $('jsBody').scrollTop = 0;
    if (!state.locked && !matchMedia('(pointer:coarse)').matches) $('jsCode').focus({ preventScroll: true });
  }
  modal.addEventListener('close', () => document.body.classList.remove('js-open'));
  document.querySelectorAll('[data-sheet]').forEach((b) => (b.onclick = open));
  if (new URLSearchParams(location.search).get('start') === 'sheet') open();
}
