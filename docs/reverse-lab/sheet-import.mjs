// The championship workbook has one criteria sheet. Only data in A:I is read.
// Scores are never imported, formulas are never executed, links are never opened.
export async function importJuryScheme(file) {
  function fail(message) {
    throw new Error(message);
  }
  const MiB = 1024 * 1024;
  if (!file || !file.size || file.size > 5 * MiB) fail('Выберите непустую книгу XLSX до 5 МБ.');
  if (!globalThis.JSZip) fail('Модуль чтения XLSX не загружен. Обновите страницу.');
  let zip;
  try {
    const bytes = await file.arrayBuffer();
    const view = new DataView(bytes);
    if (bytes.byteLength > 5 * MiB || view.getUint32(0, true) !== 0x04034b50) throw Error();
    // Bound the entry count before JSZip parses the directory. No ZIP64 or split archives.
    let p = bytes.byteLength - 22;
    while (p >= Math.max(0, bytes.byteLength - 65557) && view.getUint32(p, true) !== 0x06054b50) p--;
    if (
      p < 0 ||
      view.getUint32(p, true) !== 0x06054b50 ||
      view.getUint32(p + 4, true) !== 0 ||
      p + 22 + view.getUint16(p + 20, true) !== bytes.byteLength ||
      view.getUint32(p + 12, true) + view.getUint32(p + 16, true) !== p
    )
      throw Error();
    const count = view.getUint16(p + 10, true);
    if (count < 3 || count > 180 || count !== view.getUint16(p + 8, true)) throw Error();
    zip = await globalThis.JSZip.loadAsync(bytes);
    if (Object.keys(zip.files).length !== count) throw Error();
  } catch {
    fail('Не удалось прочитать книгу. Сохраните её в формате XLSX без пароля и повторите импорт.');
  }

  let total = 0;
  for (const z of Object.values(zip.files)) {
    if (z.dir) continue;
    if (z.name !== z.unsafeOriginalName || /(?:^|\/)(?:vbaProject\.bin|externalLinks\/)/i.test(z.name))
      fail('Для импорта нужна книга без макросов и внешних связей.');
    const n = z._data.uncompressedSize;
    if (!Number.isSafeInteger(n) || n < 0 || n > 4 * MiB || (total += n) > 12 * MiB)
      fail('Слишком большая книга. Оставьте только лист с критериями и перечень задач.');
  }

  // JSZip 3.10 streams output. Check actual bytes as well as advertised sizes.
  const crc = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let k = 0; k < 8; k++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
    return i;
  });
  const all = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
  async function xml(path, tag) {
    const entry = zip.file(path);
    if (!entry || !entry._data.uncompressedSize) fail('В книге отсутствует обязательный раздел XLSX.');
    let source;
    try {
      const buf = new Uint8Array(entry._data.uncompressedSize);
      await new Promise((resolve, reject) => {
        let used = 0,
          hash = -1;
        const stream = entry.internalStream('uint8array');
        stream
          .on('data', (chunk) => {
            if (used + chunk.length > buf.length) {
              stream.pause();
              reject();
              return;
            }
            buf.set(chunk, used);
            used += chunk.length;
            for (const b of chunk) hash = crc[(hash ^ b) & 255] ^ (hash >>> 8);
          })
          .on('error', reject)
          .on('end', () => {
            if (used !== buf.length || ~hash !== entry._data.crc32) reject();
            else resolve();
          })
          .resume();
      });
      source = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      fail('Не удалось распаковать XLSX. Проверьте целостность файла.');
    }
    if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) fail('В XML книги обнаружены недопустимые инструкции.');
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.documentElement.localName !== tag || all(doc, 'parsererror').length)
      fail('Нарушена структура XML. Пересохраните книгу в формате XLSX.');
    return doc;
  }

  const book = await xml('xl/workbook.xml', 'workbook');
  const sheets = all(book, 'sheet');
  const sheet = sheets.find((s) => /^критерии\s+оценки$/i.test(s.getAttribute('name')?.trim())) || sheets[0];
  if (sheet?.getAttribute('name') === 'Сводка' && sheets.some((s) => s.getAttribute('name') === 'Аспекты'))
    fail('Это рабочая ведомость Reverse Lab. Для импорта схемы выберите исходную книгу с листом «Критерии оценки».');
  const rid = sheet && Array.from(sheet.attributes).find((a) => a.localName === 'id')?.value;
  const rels = all(await xml('xl/_rels/workbook.xml.rels', 'Relationships'), 'Relationship');
  const rel = rels.find((r) => r.getAttribute('Id') === rid && /\/worksheet$/.test(r.getAttribute('Type')));
  const target = rel?.getAttribute('Target') || '';
  if (
    !/^(?:\/xl\/)?worksheets\/[a-zA-Z0-9_-]+\.xml$/.test(target) ||
    (rel.hasAttribute('TargetMode') && rel.getAttribute('TargetMode') !== 'Internal')
  )
    fail('Не найден лист «Критерии оценки».');
  const sheetDoc = await xml(target.startsWith('/') ? target.slice(1) : 'xl/' + target, 'worksheet');
  const textRuns = (node) =>
    all(node, 't')
      .map((t) => t.textContent)
      .join('');
  const strings = zip.file('xl/sharedStrings.xml')
    ? all(await xml('xl/sharedStrings.xml', 'sst'), 'si').map(textRuns)
    : [];
  const sourceRows = all(sheetDoc, 'row');
  if (sourceRows.length > 3000 || strings.length > 15000) fail('Схема слишком велика. Допустимо до 3000 строк.');
  const table = [];
  let previous = 0,
    chars = 0;
  for (const row of sourceRows) {
    const r = Number(row.getAttribute('r'));
    if (!Number.isInteger(r) || r <= previous || r > 3000) fail('Нарушена нумерация строк. Допустимо до 3000 строк.');
    previous = r;
    const data = Object.create(null);
    const cols = new Set();
    for (const cell of all(row, 'c')) {
      const ref = cell.getAttribute('r') || '';
      const pos = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!pos || Number(pos[2]) !== r || cols.has(pos[1])) fail('Проверьте адреса ячеек в строке ' + r + '.');
      const col = pos[1];
      cols.add(col);
      const type = cell.getAttribute('t') || 'n';
      const formulas = all(cell, 'f');
      let value = all(cell, 'v')[0]?.textContent || '';
      if (formulas.length) {
        const f = formulas[0].textContent.trim();
        // Accept only the standard criterion subtotal. Validate its range after reading the aspects.
        const m = /^SUM\(\$?I\$?(\d+):\$?I\$?(\d+)\)$/i.exec(f);
        if (formulas.length !== 1 || col !== 'I' || !m || type !== 'n')
          fail('В ' + ref + ' нужна константа. Формулы разрешены только для суммы критерия.');
        data.sum = [Number(m[1]), Number(m[2])];
      }
      if (type === 's') {
        if (!/^\d+$/.test(value) || strings[Number(value)] == null) fail('Повреждён текст в ' + ref + '.');
        value = strings[Number(value)];
      } else if (type === 'inlineStr') value = textRuns(cell);
      else if (type !== 'n' && type !== 'str') fail('Проверьте тип данных и ошибки в ' + ref + '.');
      value = value.trim().replace(/\s+/g, ' ');
      if (!value) continue;
      if (!/^[A-I]$/.test(col))
        fail('Обнаружены данные за пределами A–I в строке ' + r + '. Нужен исходный шаблон критериев.');
      const size = { A: 12, B: 550, C: 50, D: 550, E: 50, F: 1000, G: 1000, H: 100, I: 50 }[col];
      if (value.length > size || (chars += value.length) > 2000000) fail('Слишком длинный текст в ' + ref + '.');
      if (/^[=]|<\s*\/?\s*[a-z][^>]*>|[\u202a-\u202e\u2066-\u2069]/i.test(value))
        fail('Удалите разметку или неподдерживаемые символы в ' + ref + '.');
      data[col] = value;
    }
    if (Object.keys(data).length) table.push({ ...data, r });
  }

  const head = table.findIndex(
    (v) =>
      /^код$/i.test(v.A) &&
      /^субкритерий$/i.test(v.B) &&
      /^тип аспекта$/i.test(v.C) &&
      /^аспект$/i.test(v.D) &&
      /^судейский балл/i.test(v.E) &&
      /^методика/i.test(v.F) &&
      /^требование/i.test(v.G) &&
      /^проф/i.test(v.H) &&
      /^макс/i.test(v.I)
  );
  if (head < 0) fail('Нужны девять столбцов от «Код» до «Макс. балл» на листе «Критерии оценки».');
  const before = table.slice(0, head);
  const title = before.find((v) => /^мероприятие/i.test(v.B))?.D;
  const skill = before.find((v) => /компетенци/i.test(v.B))?.D;
  if (!title || !skill) fail('Заполните мероприятие и наименование компетенции в шапке.');
  const number = (s, r) => {
    if (!/^\d{1,3}([.,]\d{1,2})?$/.test(s) || Number(s.replace(',', '.')) <= 0)
      fail('Укажите положительный балл с точностью до сотых в I' + r + '.');
    return Number(s.replace(',', '.'));
  };
  function warning(s, max, r) {
    // Identify explicit awards. A deduction per mistake is not a maximum.
    const awards = Array.from(
      s.matchAll(/(?:прис[а-яё]*|начисл[а-яё]*|став[а-яё]*|да[её]тся)\s+(\d+(?:[.,]\d+)?)\s*балл/gi),
      (m) => Number(m[1].replace(',', '.'))
    );
    if (!awards.length || Math.max(...awards) === max) return '';
    return (
      'Строка ' +
      r +
      '. По тексту ' +
      String(Math.max(...awards)).replace('.', ',') +
      ', в I' +
      r +
      ' указано ' +
      String(max).replace('.', ',') +
      '. Сверьте с утверждённой схемой.'
    );
  }

  const rows = [],
    criteria = [],
    subs = new Set();
  let current,
    group,
    sub,
    subName,
    n = 0,
    ended = false;
  function finish(r) {
    if (!current) return;
    if (!n) fail('У критерия ' + current.code + ' есть незаполненный субкритерий.');
    const subset = rows.filter((v) => v.criterion === current.code);
    if (group.sum) {
      const [a, b] = group.sum;
      if (a <= group.r || a > subset[0].src || b < subset.at(-1).src || b >= r)
        fail('Проверьте диапазон суммы в I' + group.r + '. Он должен охватывать все аспекты одного критерия.');
    }
    if (current.max == null) current.max = subset.reduce((sum, v) => sum + Math.round(v.max * 100), 0) / 100;
  }
  for (let i = head + 1; i < table.length; i++) {
    const v = table[i],
      r = v.r;
    const issue = (msg) => fail('Строка ' + r + '. ' + msg);
    if (ended) issue('Данные после строки «Итого».');
    if (!v.A && !v.C && !v.D && /^итого\s*:?$/i.test(v.G || v.B || '')) {
      if (v.sum || (v.I && number(v.I, r) !== 100)) issue('Проверьте итоговый балл.');
      ended = true;
      continue;
    }
    if (/^[А-ЯЁA-Z]$/.test(v.A)) {
      finish(r);
      if (!v.B || v.C || v.D || v.E || v.F || v.G || v.H || criteria.some((c) => c.code === v.A))
        issue('Нужен уникальный код критерия и его название.');
      group = v;
      current = { code: v.A, name: v.B, max: v.sum && !v.I ? null : number(v.I, r) };
      criteria.push(current);
      sub = subName = '';
      n = 0;
      continue;
    }
    if (!current || v.sum) issue('Проверьте заголовок критерия и формулы.');
    if (v.A) {
      if (sub && !n) issue('В предыдущем субкритерии нет аспектов.');
      sub = current.code + v.A;
      subName = v.B;
      n = 0;
      if (!/^[1-9]\d{0,2}$/.test(v.A) || !subName || subs.has(sub)) issue('Проверьте номер и название субкритерия.');
      subs.add(sub);
      if (!v.C && !v.D && !v.E && !v.F && !v.G && !v.H && !v.I) continue;
    } else if (v.B) issue('Укажите номер субкритерия в столбце A.');
    if (!sub || !['И', 'С'].includes(v.C) || !v.D || v.E)
      issue('Для аспекта нужны субкритерий, тип И или С и название.');
    const type = v.C === 'И' ? 'M' : 'J';
    const max = number(v.I, r),
      method = v.F || '',
      requirement = v.G || '',
      task = v.H || '';
    if (!method && !requirement) issue('Заполните методику или требование.');
    if (max > 2) issue('Максимальный балл аспекта не должен превышать 2.');
    const levels = [];
    if (type === 'J') {
      for (let j = 0; j < 4; j++) {
        const l = table[++i];
        if (!l || l.A || l.B || l.C || l.D || l.G || l.H || l.I || l.sum || l.E !== String(j) || !l.F)
          issue('Для судейского аспекта нужны четыре описания уровней 0–3 в E и F.');
        levels.push(l.F);
      }
    }
    const rule = [method, requirement].filter(Boolean).join('\n');
    rows.push({
      criterion: current.code,
      sub,
      subName,
      id: sub + '.' + ++n,
      name: v.D,
      rule,
      type,
      max,
      src: r,
      warning: warning(rule, max, r),
      task,
      method,
      requirement,
      levels,
    });
    if (rows.length > 500) fail('В одной схеме допускается до 500 аспектов.');
  }
  finish((table.at(-1)?.r || 0) + 1);
  if (!rows.length) fail('В книге не найдены аспекты оценки.');
  return { title, skill, criteria, rows };
}
