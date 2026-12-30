// Regional 2026 profile. Original short prompts, numerical weights by source row.
// The stage's approved scheme and the report supplied by the contestant take precedence.
export function regionalJuryScheme() {
  const criteria = [],
    rows = [];
  let criterion,
    sub,
    subName,
    index = 0,
    method = '';
  const group = (code, name, max) => {
    criterion = code;
    criteria.push({ code, name, max });
  };
  const part = (n, name, how) => {
    sub = criterion + n;
    subName = name;
    index = 0;
    method = how;
  };
  const each = (n, fn) => {
    for (let i = 1; i <= n; i++) fn(i);
  };
  const scan = [
    'Элемент не восстановить',
    'Восстановим с заметными пробелами',
    'Почти полные данные',
    'Вся нужная геометрия получена',
  ];
  const print = [
    'Серьёзные дефекты печати',
    'Единичные дефекты поверхности',
    'Малозаметные дефекты',
    'Выставочное качество',
  ];
  function add(src, name, max, task, options = {}) {
    const { levels, steps, rule } = options;
    const conflict = {
      10: 0.5,
      11: 0.5,
      12: 0.5,
      13: 0.5,
      14: 1,
      15: 1,
      23: 1,
      278: 1,
      279: 1,
      280: 1,
      281: 1,
      315: 2,
      322: 2,
    }[src];
    const warning = conflict
      ? 'Строка ' +
        src +
        ' · в тексте ' +
        String(conflict).replace('.', ',') +
        ', в столбце I ' +
        String(max).replace('.', ',') +
        '. Сверьте с главным экспертом.'
      : '';
    const requirement =
      rule ||
      (levels ? 'Независимые отметки по шкале ниже.' : steps ? 'По шкале задания.' : 'Выполнено полностью или 0.');
    rows.push({
      criterion,
      sub,
      subName,
      id: sub + '.' + ++index,
      name,
      rule: method + ' ' + requirement,
      type: levels ? 'J' : 'M',
      max,
      task: String(task),
      method,
      requirement,
      levels: levels || [],
      warning,
      src,
      steps: levels ? [] : steps || [0, max],
    });
  }
  group('А', 'Ручные измерения и чертежи', 12);
  part(1, 'Обмер и восстановление деталей', 'Сопоставьте CAD с измерениями и заданием.');
  each(6, (i) => add(7 + i, 'Деталь ' + Math.ceil(i / 3) + ' · наличие элемента ' + (((i - 1) % 3) + 1), 0.25, 3));
  each(10, (i) => add(13 + i, 'Деталь ' + Math.ceil(i / 5) + ' · размер элемента ' + (((i - 1) % 5) + 1), 0.5, 3));
  add(24, 'Моделирование крепёжной резьбы', 0.5, 3, {
    steps: [0, 0.25, 0.5],
    rule: 'Две резьбы дают 0,25. Полный комплект даёт 0,5.',
  });
  add(25, 'Моделирование присоединительной резьбы', 1, 3, {
    steps: [0, 0.25, 0.5, 1],
    rule: 'Одна резьба даёт 0,25, две дают 0,5, весь комплект даёт 1.',
  });
  each(2, (i) => add(25 + i, 'Деталь ' + i + ' · заданная система координат', 0.5, 3));
  part(2, 'Чертежи', 'Сверьте полноту параметров с эталонным чертежом.');
  each(2, (i) => add(27 + i, 'Чертёж детали ' + i, 1, 5));
  part(3, 'Порядок выполнения задания', 'Проверьте журнал наблюдений.');
  add(30, 'Соблюдение регламента', 1, 1);
  group('Б', '3D-сканирование', 25);
  each(2, (p) => {
    part(p, p === 1 ? 'Скан крупной детали' : 'Сканы малых деталей', 'Оцените исходную сетку по контрольному образцу.');
    each(18, (i) =>
      add(
        (p === 1 ? 33 : 130) + (i - 1) * 5,
        'Полнота оцифровки элемента ' + i,
        p === 1 ? (i >= 9 && i <= 16 ? 0.25 : 0.5) : i >= 13 && i <= 17 ? 1 : 0.5,
        4,
        { levels: scan }
      )
    );
    const base = p === 1 ? 123 : 220;
    [
      'Ориентация сетки относительно осей',
      'Нет автоматического заполнения пропусков',
      'Нет посторонней геометрии',
    ].forEach((name, i) => add(base + i, name, 0.5, 4));
    if (p === 1) add(126, 'Подготовка поверхности и разметка', 0.5, 4);
    add(
      p === 1 ? 127 : 223,
      p === 1 ? 'Безопасная работа' : 'Работа в разрешённой программе',
      p === 1 ? 1 : 0.5,
      p === 1 ? 2 : 1
    );
    add(
      p === 1 ? 128 : 224,
      p === 1 ? 'Работа в разрешённой программе' : 'Безопасная работа',
      p === 1 ? 0.5 : 1,
      p === 1 ? 1 : 2
    );
  });
  group('В', 'Восстановление геометрии', 25);
  part(1, 'Восстановление сетки', 'Проверьте геометрию в исходной системе координат.');
  each(7, (i) => add(226 + i, 'Сетка · восстановление элемента ' + i, 1, 5));
  part(2, 'Параметрическая модель', 'Сверьте параметры CAD и расположение в заданной системе координат.');
  each(40, (i) =>
    add(
      234 + i,
      'Элемент ' + i + (i <= 7 ? ' · восстановление с припуском' : ' · восстановление по заданию'),
      i <= 7 || i >= 36 ? 0.25 : 0.5,
      5
    )
  );
  const penalty = { steps: [0, 0.25, 0.5, 0.75, 1], rule: 'Вычтите 0,25 за каждое нарушение, минимум 0.' };
  add(275, 'Соблюдение регламента работы', 1, 1, penalty);
  group('Г', 'Проектирование оснастки', 17);
  part(1, 'Функции оснастки и качество STL', 'Проверьте в сборке и на экспортированных моделях.');
  each(4, (i) => add(277 + i, 'Устойчивость закрепления · позиция ' + i, 1.5, 6));
  each(4, (i) => add(281 + i, 'Доступность поверхностей · группа ' + i, 1.25, 5));
  [
    'Быстрая смена позиции',
    'Габариты по заданию',
    'Согласованная ориентация граней',
    'Замкнутая сетка',
    'Одно связное тело на модель',
  ].forEach((name, i) => add(286 + i, name, 1, i < 2 ? 5 : 6));
  add(291, 'Соблюдение регламента работы', 1, 1, penalty);
  group('Д', 'Анализ отклонений', 10);
  part(1, 'Сверка отчётов об отклонениях', 'Сверьте все три отчёта участника с заданием и чертежом.');
  add(294, 'Комплектность и форма отчётов', 1, 1, {
    steps: [0, 0.5, 1],
    rule: 'Пропущен один пункт — 0,5 балла. Два и более — 0.',
  });
  add(295, 'Выравнивание по заданным плоскостям', 0.5, 4);
  add(296, 'Указан эталон STEP', 0.5, 4);
  add(297, 'Базирование по заданным поверхностям', 1, 4, {
    steps: [0, 0.5, 1],
    rule: 'Несколько совмещений — 0,5. Отсутствие — 0.',
  });
  add(298, 'Карта отклонений · допуск 0,15 мм', 0.5, 3);
  add(299, 'Наличие данных по чертежу', 0.5, 4);
  each(4, (i) => add(299 + i, 'Отклонение элемента ' + i, 0.5, 3));
  [
    'Сечение А с размерами',
    'Сечение Б с размерами',
    'Отклонение в первом сечении',
    'Отклонение во втором сечении',
    'Карта ±0,1 мм · девять экстремумов',
    'Размерная группа 1',
    'Размерная группа 2',
    'Расчёт объёма',
  ].forEach((n, i) => add(304 + i, n, 0.5, i === 7 ? 4 : 3));
  group('Е', 'Печать и испытания', 11);
  part(1, 'Изготовление деталей по технологии DLP', 'Проверьте изделие физически и зафиксируйте результат.');
  add(314, 'Компенсация усадки по размерам', 1, 6);
  each(2, (i) => {
    const j = i === 1 ? 315 : 322;
    add(j, 'Деталь ' + i + ' · проверка функций', 1.5, 6);
    add(j + 1, 'Деталь ' + i + ' · соответствие формы', 1, 5);
    add(j + 2, 'Деталь ' + i + ' · качество печати', 1, 6, { levels: print });
  });
  add(329, 'Безопасность изготовления', 1.5, 2);
  add(330, 'Порядок после сдачи изделий', 1.5, 2, {
    steps: [0, 0.5, 1, 1.5],
    rule: 'Вычтите 0,5 за каждое нарушение, минимум 0.',
  });
  return { title: 'Профессионалы', skill: 'Реверсивный инжиниринг', criteria, rows };
}

export function checkJuryScheme(s) {
  function check(condition, message) {
    if (!condition) throw Error(message);
  }
  check(
    s && Array.isArray(s.criteria) && s.criteria.length >= 3 && s.criteria.length <= 9,
    'Нужно от 3 до 9 критериев.'
  );
  check(
    Array.isArray(s.rows) && s.rows.length > 0 && s.rows.length <= 500,
    'Проверьте количество аспектов. Поддерживается до 500.'
  );
  const valid = (n) => Number.isFinite(n) && n > 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-8;
  const ids = new Set(),
    totals = new Map(),
    subs = new Map();
  for (const c of s.criteria) {
    check(
      typeof c.code === 'string' && !totals.has(c.code) && c.name && valid(c.max),
      'Проверьте коды, названия и веса критериев.'
    );
    totals.set(c.code, 0);
  }
  for (const r of s.rows) {
    check(
      r.id &&
        !ids.has(r.id) &&
        r.name &&
        r.sub &&
        totals.has(r.criterion) &&
        (!subs.has(r.sub) || subs.get(r.sub) === r.criterion),
      'Ошибка привязки аспекта ' + r.id
    );
    check(valid(r.max) && r.max <= 2, 'Недопустимый максимум ' + r.id + ' · от 0,01 до 2.');
    check(r.type === 'M' || (r.type === 'J' && r.levels?.length === 4), 'Проверьте шкалу аспекта ' + r.id);
    ids.add(r.id);
    subs.set(r.sub, r.criterion);
    totals.set(r.criterion, totals.get(r.criterion) + Math.round(100 * r.max));
  }
  let sum = 0;
  for (const c of s.criteria) {
    const value = totals.get(c.code);
    check(
      value === Math.round(c.max * 100),
      'Критерий ' + c.code + ' · сумма аспектов ' + value / 100 + ' вместо ' + c.max + '. Исправьте таблицу.'
    );
    sum += value;
  }
  check(sum === 10000, 'Сумма весов должна быть 100. Получено ' + sum / 100 + '.');
  return s;
}

export function assessJuryRow(row, entry = {}) {
  const marks = entry.marks || [null, null, null];
  if (row.type === 'J') {
    if (marks.length !== 3 || marks.some((x) => x != null && (!Number.isInteger(x) || x < 0 || x > 3)))
      return { error: 'Нужны отметки 0–3', score: null };
    const present = marks.filter((x) => x != null);
    if (Math.max(...present) - Math.min(...present) > 1) return { error: 'Нужна переоценка', score: null };
    if (present.length < 3) return { score: null };
    return { score: Math.round((Math.round(row.max * 100) * marks.reduce((a, b) => a + b, 0)) / 9) / 100 };
  }
  const raw = String(entry.value ?? '').trim();
  if (!raw) return { score: null };
  const score = Number(raw.replace(',', '.'));
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw) || score > row.max || (row.steps?.length && !row.steps.includes(score)))
    return {
      error: row.steps?.length ? 'Допустимо ' + row.steps.join(' / ') : 'От 0 до ' + row.max + ' · до двух знаков',
      score: null,
    };
  return { score };
}
