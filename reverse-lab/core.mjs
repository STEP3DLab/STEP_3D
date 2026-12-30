import { fitDatums } from './datum.mjs?v=230';
import { fitICP } from './icp.mjs?v=230';
import { measureFeatures } from './measurements.mjs?v=230';
import { isStepBuffer, parseStep } from './step.mjs?v=230';

const MAX_BYTES = 64 * 1024 * 1024,
  MAX_POINTS = 2_000_000,
  MAX_TRI = 100_000,
  MAX_PAIRS = 25_000_000,
  MAX_NODES = 20_000_000;
const dec = new TextDecoder('utf-8', { fatal: true });
const TYPES = {
  char: [1, 'getInt8', -128, 127],
  int8: [1, 'getInt8', -128, 127],
  uchar: [1, 'getUint8', 0, 255],
  uint8: [1, 'getUint8', 0, 255],
  short: [2, 'getInt16', -32768, 32767],
  int16: [2, 'getInt16', -32768, 32767],
  ushort: [2, 'getUint16', 0, 65535],
  uint16: [2, 'getUint16', 0, 65535],
  int: [4, 'getInt32', -2147483648, 2147483647],
  int32: [4, 'getInt32', -2147483648, 2147483647],
  uint: [4, 'getUint32', 0, 4294967295],
  uint32: [4, 'getUint32', 0, 4294967295],
  float: [4, 'getFloat32'],
  float32: [4, 'getFloat32'],
  double: [8, 'getFloat64'],
  float64: [8, 'getFloat64'],
};
const fail = (m) => {
  throw Error(m);
};
const number = (s) => {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) fail('Некорректное число');
  let v = Number(s);
  if (!Number.isFinite(v)) fail('Некорректное число');
  return v;
};
const coord = (x) => {
  if (!Number.isFinite(x) || Math.abs(x) > 1e12) fail('Координаты вне допустимого диапазона');
  return x;
};
function checkBuffer(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength > MAX_BYTES || buf.byteLength === 0)
    fail('Размер файла должен быть от 1 байта до 64 МБ');
}
function lines(s) {
  return s.replace(/\r\n/g, '\n').split('\n');
}
export function parseScan(buf, name) {
  checkBuffer(buf);
  if (/\.csv$/i.test(name)) {
    let raw = lines(dec.decode(buf));
    if (raw.at(-1) === '') raw.pop();
    let headers = raw
      .shift()
      .split(',')
      .map((s) => s.trim().toLowerCase());
    if (new Set(headers).size !== headers.length) fail('Дублированные колонки CSV');
    let idx = ['x', 'y', 'z'].map((k) => headers.indexOf(k));
    if (idx.includes(-1) || !raw.length || raw.length > MAX_POINTS)
      fail('CSV: требуются x,y,z, до 2 млн строк');
    let out = new Float64Array(raw.length * 3);
    raw.forEach((s, i) => {
      let a = s.split(',');
      if (a.length !== headers.length) fail('Неверное число колонок CSV');
      idx.forEach((j, k) => (out[3 * i + k] = coord(number(a[j].trim()))));
    });
    return out;
  }
  if (!/\.ply$/i.test(name)) fail('Поддерживаются PLY и CSV');
  let b = new Uint8Array(buf),
    end = 0,
    hs = [];
  while (end < Math.min(b.length, 65536)) {
    let j = b.indexOf(10, end);
    if (j < 0 || j > 65535) break;
    let l = dec.decode(b.subarray(end, j)).replace(/\r$/, '');
    hs.push(l);
    end = j + 1;
    if (l === 'end_header') break;
  }
  if (hs[0] !== 'ply' || hs.at(-1) !== 'end_header') fail('Некорректный заголовок PLY');
  let fmt = null,
    n = null,
    props = [],
    vertex = false;
  for (let l of hs.slice(1, -1)) {
    let t = l.trim().split(/\s+/);
    if (t[0] === 'comment' || t[0] === 'obj_info') continue;
    if (t[0] === 'format') {
      if (
        fmt ||
        t.length !== 3 ||
        t[2] !== '1.0' ||
        !['ascii', 'binary_little_endian', 'binary_big_endian'].includes(t[1])
      )
        fail('Неизвестный формат PLY');
      fmt = t[1];
    } else if (t[0] === 'element') {
      if (t[1] !== 'vertex' || n !== null || !/^\d+$/.test(t[2])) fail('PLY должен содержать только вершины');
      n = Number(t[2]);
      vertex = true;
    } else if (t[0] === 'property') {
      if (
        !vertex ||
        t.length !== 3 ||
        !Object.hasOwn(TYPES, t[1]) ||
        props.some((p) => p.name === t[2]) ||
        props.length >= 32
      )
        fail('Некорректные свойства PLY');
      props.push({ type: t[1], name: t[2] });
    } else fail('Неподдерживаемый заголовок PLY');
  }
  if (!fmt || !n || n > MAX_POINTS) fail('PLY: до 2 млн точек');
  let idx = ['x', 'y', 'z'].map((k) => props.findIndex((p) => p.name === k));
  if (idx.includes(-1)) fail('Нет координат x,y,z');
  let out = new Float64Array(n * 3);
  if (fmt === 'ascii') {
    let rows = lines(dec.decode(b.subarray(end)));
    if (rows.at(-1) === '') rows.pop();
    if (rows.length !== n) fail('Число точек не соответствует заголовку');
    for (let i = 0; i < n; i++) {
      let vals = rows[i].trim().split(/\s+/);
      if (vals.length !== props.length) fail('Неверная строка PLY');
      for (let j = 0; j < props.length; j++) {
        let v = number(vals[j]),
          type = TYPES[props[j].type];
        if (type.length === 4 && (!Number.isInteger(v) || v < type[2] || v > type[3]))
          fail('Неверное целочисленное свойство');
        if (type[1] === 'getFloat32') {
          v = Math.fround(v);
          if (!Number.isFinite(v)) fail('Переполнение float32');
        }
        let k = idx.indexOf(j);
        if (k >= 0) out[3 * i + k] = coord(v);
      }
    }
  } else {
    let stride = props.reduce((s, p) => s + TYPES[p.type][0], 0);
    if (end + stride * n !== buf.byteLength) fail('Размер бинарного PLY не соответствует заголовку');
    let d = new DataView(buf),
      le = fmt === 'binary_little_endian',
      pos = end;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < props.length; j++) {
        let [sz, method] = TYPES[props[j].type],
          v = d[method](pos, le);
        pos += sz;
        if (!Number.isFinite(v)) fail('Некорректное свойство PLY');
        let k = idx.indexOf(j);
        if (k >= 0) out[3 * i + k] = coord(v);
      }
  }
  return out;
}
export function parseSTL(buf, scale = 1) {
  checkBuffer(buf);
  if (isStepBuffer(buf)) {
    if (scale !== 1) fail('STEP содержит собственные единицы. Используйте миллиметры после импорта.');
    const { mesh, cad } = parseStep(buf);
    if (!mesh.length || mesh.length > MAX_TRI) fail('Для STEP требуется от 1 до 100 000 треугольников.');
    mesh.cad = cad;
    return mesh;
  }
  const dv = new DataView(buf),
    n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  if (n > 0 && 84 + n * 50 === buf.byteLength) {
    if (n > MAX_TRI) fail('Слишком много треугольников STL');
    const out = [];
    for (let i = 0; i < n; i++) {
      let a = [],
        p = 84 + 50 * i;
      for (let k = 0; k < 12; k++) {
        let v = coord(dv.getFloat32(p + 4 * k, true));
        if (k >= 3) a.push(v);
      }
      out.push(a);
    }
    return out;
  }
  const rows = lines(dec.decode(buf))
      .map((l) => l.trim())
      .filter(Boolean),
    out = [];
  if (!/^solid(?:\s|$)/i.test(rows[0] ?? '') || !/^endsolid(?:\s|$)/i.test(rows.at(-1) ?? ''))
    fail('Неверный STL');
  if (rows.length < 9 || (rows.length - 2) % 7 !== 0) fail('Некорректная структура ASCII STL');
  const triple = (line, keyword) => {
    let t = line.split(/\s+/);
    if (t.length !== keyword.length + 3 || keyword.some((v, i) => t[i].toLowerCase() !== v))
      fail('Некорректная строка ASCII STL');
    return t.slice(keyword.length).map((x) => coord(number(x)));
  };
  for (let i = 1; i < rows.length - 1; i += 7) {
    triple(rows[i], ['facet', 'normal']);
    if (
      !/^outer\s+loop$/i.test(rows[i + 1]) ||
      !/^endloop$/i.test(rows[i + 5]) ||
      !/^endfacet$/i.test(rows[i + 6])
    )
      fail('Некорректная грань ASCII STL');
    out.push([0, 1, 2].flatMap((k) => triple(rows[i + 2 + k], ['vertex'])));
    if (out.length > MAX_TRI) fail('Слишком много треугольников STL');
  }
  return out;
}
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b, t) => a.map((v, i) => v + t * b[i]);
const sq = (a, b) => dot(sub(a, b), sub(a, b));
export function triangle(t) {
  let [a, b, c] = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)],
    ab = sub(b, a),
    ac = sub(c, a),
    n = cross(ab, ac),
    nn = dot(n, n);
  if (!(nn > 1e-16 * dot(ab, ab) * dot(ac, ac)) || Math.min(dot(ab, ab), dot(ac, ac), sq(b, c)) < 1e-24)
    fail('Вырожденный или плохо обусловленный треугольник STL');
  return { a, b, c, ab, ac, n, nn };
}
const seg = (p, a, b) => {
  let d = sub(b, a),
    t = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)));
  return sq(p, add(a, d, t));
};
export function dist2(p, t) {
  const { a, b, c, ab, ac, n, nn } = t;
  let shift = dot(sub(p, a), n) / nn,
    q = add(p, n, -shift);
  if (
    dot(cross(ab, sub(q, a)), n) >= 0 &&
    dot(cross(sub(c, b), sub(q, b)), n) >= 0 &&
    dot(cross(sub(a, c), sub(q, c)), n) >= 0
  )
    return shift * shift * nn;
  return Math.min(seg(p, a, b), seg(p, b, c), seg(p, c, a));
}
// Outward-rounded BVH pruning bounds for exact binary64 input coordinates.
// Leaf distances are floating-point diagnostics, not certified enclosures.
const bvhBits = new DataView(new ArrayBuffer(8));
export function nextDownNN(x) {
  if (x === 0) return 0;
  bvhBits.setFloat64(0, x);
  let lo = bvhBits.getUint32(4),
    hi = bvhBits.getUint32(0);
  bvhBits.setUint32(4, (lo - 1) >>> 0);
  if (lo === 0) bvhBits.setUint32(0, hi - 1);
  return bvhBits.getFloat64(0);
}
export function nextUpNN(x) {
  bvhBits.setFloat64(0, x === 0 ? 0 : x);
  let lo = bvhBits.getUint32(4),
    hi = bvhBits.getUint32(0);
  bvhBits.setUint32(4, (lo + 1) >>> 0);
  if (lo === 0xffffffff) bvhBits.setUint32(0, hi + 1);
  return bvhBits.getFloat64(0);
}
export function boxLower2(p, { lo, hi }) {
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    let x = p[k];
    if (x >= lo[k] && x <= hi[k]) continue;
    let d = nextDownNN(x < lo[k] ? lo[k] - x : x - hi[k]);
    sum = nextDownNN(sum + nextDownNN(d * d));
  }
  return sum;
}
export function vertexUpper2(p, v) {
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    let x = p[k],
      y = v[k];
    if (x === y) continue;
    let d = nextUpNN(Math.abs(x - y));
    sum = nextUpNN(sum + nextUpNN(d * d));
  }
  return sum;
}
function meshCoord(x) {
  if (!Number.isFinite(x) || Math.abs(x) > 1e6)
    fail('Для сравнения STL координаты после перевода должны быть в пределах ±1 000 000 мм');
  return x;
}
export function buildTriangleBVH(ts) {
  const center = (t, k) => (t.a[k] + t.b[k] + t.c[k]) / 3;
  function build(items) {
    let lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let t of items)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], t.a[k], t.b[k], t.c[k]);
        hi[k] = Math.max(hi[k], t.a[k], t.b[k], t.c[k]);
      }
    if (items.length <= 4) return { lo, hi, ts: items };
    let axis = 0;
    for (let k = 1; k < 3; k++) if (hi[k] - lo[k] > hi[axis] - lo[axis]) axis = k;
    items.sort((a, b) => center(a, axis) - center(b, axis));
    let m = items.length >> 1;
    return {
      lo,
      hi,
      axis,
      split: center(items[m], axis),
      left: build(items.slice(0, m)),
      right: build(items.slice(m)),
    };
  }
  if (!ts.length || ts.length > MAX_TRI) fail('STL должен содержать 1–100 000 треугольников');
  return build(ts.slice());
}
export function nearestTriangle(
  root,
  p,
  work = { nodes: 0, pairs: 0, pruned: 0 },
  maxNodes = MAX_NODES,
  maxPairs = MAX_PAIRS
) {
  let stack = [root],
    best = Infinity,
    upper = Infinity;
  while (stack.length) {
    if (work.nodes >= maxNodes) fail('Исчерпан лимит обхода дерева STL; частичный результат не используется');
    let node = stack.pop();
    work.nodes++;
    // Strict greater-than preserves ties; slight extra review slack only widens traversal.
    if (boxLower2(p, node) > upper) {
      work.pruned++;
      continue;
    }
    if (node.ts) {
      for (let t of node.ts) {
        if (work.pairs >= maxPairs)
          fail('Исчерпан лимит проверок треугольников STL; частичный результат не используется');
        work.pairs++;
        let d = dist2(p, t);
        if (!Number.isFinite(d) || d < 0) fail('Численно неустойчивое расстояние STL');
        best = Math.min(best, d);
        upper = Math.min(upper, vertexUpper2(p, t.a), vertexUpper2(p, t.b), vertexUpper2(p, t.c));
      }
    } else if (p[node.axis] < node.split) stack.push(node.right, node.left);
    else stack.push(node.left, node.right);
  }
  return best;
}
export function analyze(points, mesh, scale, meshScale, tol) {
  return analyzePoints(points, mesh, scale, meshScale, tol, null);
}
// Keep the full ordered [x,y,z,d] rows only for bounded surface comparisons.
// The preview stays decimated and the percentile calculation sorts distances separately.
function analyzePoints(points, mesh, scale, meshScale, tol, detail) {
  if (!(points instanceof Float64Array) || !points.length || points.length % 3) fail('Некорректные точки');
  if (scale !== null && ![1, 10, 1000].includes(scale)) fail('Некорректные единицы');
  const n = points.length / 3,
    lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const set = n <= 250000 ? new Set() : null,
    preview = [],
    stride = Math.max(1, Math.ceil(n / 3500));
  const units = scale ? 'мм' : 'исходные единицы',
    work = { nodes: 0, pairs: 0, pruned: 0 };
  let dist = null,
    ts = null,
    tree = null;
  if (mesh) {
    if (!scale || ![1, 10, 1000].includes(meshScale) || !(Number.isFinite(tol) && tol > 0))
      fail('Укажите единицы и положительный порог');
    ts = mesh.map((t) => triangle(t.map((v) => meshCoord(v * meshScale))));
    tree = buildTriangleBVH(ts);
    dist = new Float64Array(n);
  }
  let sum = 0,
    inside = 0,
    max = -1,
    critical = null,
    criticalIndex = -1;
  for (let i = 0; i < n; i++) {
    const p = [0, 1, 2].map((k) => coord(points[i * 3 + k] * (scale ?? 1)));
    p.forEach((v, k) => {
      lo[k] = Math.min(lo[k], v);
      hi[k] = Math.max(hi[k], v);
    });
    if (set) set.add(p.join(','));
    let dd = null;
    if (ts) {
      p.forEach(meshCoord);
      const d = nearestTriangle(tree, p, work);
      dd = Math.sqrt(d);
      dist[i] = dd;
      sum += d;
      if (dd <= tol) inside++;
      if (dd > max) {
        max = dd;
        critical = [...p, dd];
        criticalIndex = i;
      }
      if (detail) detail.samples.push([...p, dd]);
    }
    if (i % stride === 0) preview.push([...p, dd]);
  }
  let metrics = null;
  if (dist) {
    dist.sort();
    metrics = {
      triangles: ts.length,
      rms: Math.sqrt(sum / n),
      p95: dist[Math.ceil(0.95 * n) - 1],
      max,
      within: inside / n,
      threshold_mm: tol,
      method: 'bounded_triangle_bvh',
      evaluated_pairs: work.pairs,
      possible_pairs: n * ts.length,
      node_visits: work.nodes,
      pruned_subtrees: work.pruned,
      numerical_certification: 'not_verified',
    };
    if (critical && criticalIndex % stride !== 0) preview.push(critical);
    // Reuse this target's BVH before it is released. Explicit sites have a separate
    // work budget, so neither the sampled metrics nor their work counters change.
    if (detail?.sites) {
      const siteWork = { nodes: 0, pairs: 0, pruned: 0 };
      detail.siteDistances = detail.sites.map((p) => Math.sqrt(nearestTriangle(tree, p, siteWork)));
    }
  }
  const meshStride = mesh ? Math.max(1, Math.ceil(mesh.length / 5000)) : 1;
  return {
    schema: 'reverse-lab-web-0.11',
    point_count: n,
    duplicate_count: set ? n - set.size : null,
    units,
    minimum: lo,
    maximum: hi,
    span: hi.map((x, i) => x - lo[i]),
    comparison: metrics,
    preview,
    mesh_preview_indices: mesh ? mesh.map((_, i) => i).filter((i) => i % meshStride === 0) : [],
    mesh_preview: mesh
      ? mesh.filter((_, i) => i % meshStride === 0).map((t) => t.map((v) => v * meshScale))
      : [],
    coverage: 'UNKNOWN',
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
}
export function demo(mask = false) {
  let p = [],
    sites = [];
  for (let x = 0; x <= 40; x++)
    for (let y = 0; y <= 20; y++) {
      sites.push(x, y, 0);
      if (mask && x > 10 && x < 30 && y > 5 && y < 15) continue;
      p.push(x, y, 0.1);
    }
  let mesh = [
      [0, 0, 0, 40, 0, 0, 40, 20, 0],
      [0, 0, 0, 40, 20, 0, 0, 20, 0],
    ],
    scan = new Float64Array(p),
    r = analyze(scan, mesh, 1, 1, 0.15);
  r.site_coverage = scanCoverage(scan, new Float64Array(sites), 0.15);
  return r;
}

export function largeDemo() {
  const mesh = [];
  for (let i = 0; i < 50; i++)
    for (let j = 0; j < 50; j++)
      mesh.push([i, j, 0, i + 1, j, 0, i + 1, j + 1, 0], [i, j, 0, i + 1, j + 1, 0, i, j + 1, 0]);
  const p = new Float64Array(20000 * 3);
  let s = 8721;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
  for (let i = 0; i < 20000; i++) {
    p[3 * i] = rand() * 50;
    p[3 * i + 1] = rand() * 50;
    p[3 * i + 2] = rand() * 0.4 - 0.2;
  }
  return analyze(p, mesh, 1, 1, 0.1);
}
// Diagnostic reference-site visibility; no physical or competence verdict.
export function scanCoverage(scan, sites, r, budget = 30_000_000, detail = false) {
  const unknown = (reason) => ({
    status: 'UNKNOWN',
    reason,
    threshold_mm: r,
    unique_sites: null,
    detected: null,
    missing: null,
    borderline: null,
    interval: null,
    preview: [],
  });
  if (
    !(scan instanceof Float64Array) ||
    !(sites instanceof Float64Array) ||
    scan.length % 3 ||
    sites.length % 3 ||
    scan.length > 6_000_000 ||
    sites.length > 300_000 ||
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    budget > 50_000_000
  )
    return unknown('Недопустимый размер или бюджет расчёта');
  if (!(r >= 1e-9 && r <= 1e9)) return unknown('Радиус вне допустимого диапазона 1e-9…1e9 мм');
  const n = scan.length / 3,
    m = sites.length / 3;
  if (!m) return unknown('Нет эталонных точек');
  if (detail && m > 1000) return unknown('Подробный режим: до 1000 точек');
  const capacity = (count) => {
    let c = 1;
    while (c < 2 * count) c *= 2;
    return c;
  };
  let bits, heads, next, seen;
  try {
    bits = new DataView(new ArrayBuffer(8));
    heads = new Int32Array(capacity(n));
    next = new Int32Array(n);
    seen = new Int32Array(capacity(m));
  } catch (e) {
    if (e instanceof RangeError) return unknown('Недостаточно памяти');
    throw e;
  }
  bits.setFloat64(0, r);
  const exp = (bits.getUint32(0) >>> 20) & 2047;
  bits.setUint32(0, (exp + 2) << 20);
  bits.setUint32(4, 0);
  const w = bits.getFloat64(0);
  // Division by a normal power of two is exact when the result is normal.
  // The conservative cell width is >2r, so any possible hit (including the review band) is in one of 27 neighbors.
  for (const xyz of [scan, sites])
    for (let i = 0; i < xyz.length; i++) {
      let x = xyz[i],
        q = Math.abs(x / w);
      if (!(q <= 2 ** 30) || (x !== 0 && q < 1e-300))
        return unknown('Отношение координат к радиусу слишком велико или мало');
    }
  const cell = (x) => Math.floor(x / w),
    mix = (x) => {
      x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
      x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
      return x ^ (x >>> 16);
    };
  const hash = (a, b, c) => mix(a ^ Math.imul(b, 0x9e3779b1) ^ Math.imul(c, 0x85ebca77));
  const hashFloat = (x) => {
    bits.setFloat64(0, x === 0 ? 0 : x);
    return mix(bits.getInt32(0) ^ mix(bits.getInt32(4)));
  };
  let left = budget;
  const gm = heads.length - 1,
    sm = seen.length - 1;
  function gridSlot(a, b, c) {
    for (let p = hash(a, b, c) & gm; ; p = (p + 1) & gm) {
      if (left-- <= 0) return -1;
      let id = heads[p];
      if (!id) return p;
      let j = 3 * (id - 1);
      if (cell(scan[j]) === a && cell(scan[j + 1]) === b && cell(scan[j + 2]) === c) return p;
    }
  }
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    let p = gridSlot(cell(scan[k]), cell(scan[k + 1]), cell(scan[k + 2]));
    if (p < 0) return unknown('Лимит работы исчерпан');
    next[i] = heads[p];
    heads[p] = i + 1;
  }
  // Numerical review band is a heuristic, not a certified uncertainty interval.
  const lo = r * (1 - 32 * Number.EPSILON),
    hi = r * (1 + 32 * Number.EPSILON);
  let unique = 0,
    hits = 0,
    amb = 0,
    miss = 0,
    preview = [],
    rows = [],
    stride = Math.max(1, Math.ceil(m / 3500));
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0, k = 0; i < m; i++, k += 3) {
    let x = sites[k],
      y = sites[k + 1],
      z = sites[k + 2],
      p = hash(hashFloat(x), hashFloat(y), hashFloat(z)) & sm;
    for (;;) {
      if (left-- <= 0) return unknown('Лимит работы исчерпан');
      let id = seen[p];
      if (!id) break;
      let j = 3 * (id - 1);
      if (sites[j] === x && sites[j + 1] === y && sites[j + 2] === z) break;
      p = (p + 1) & sm;
    }
    if (seen[p]) continue;
    seen[p] = i + 1;
    unique++;
    [x, y, z].forEach((v, j) => {
      min[j] = Math.min(min[j], v);
      max[j] = Math.max(max[j], v);
    });
    let hit = false,
      borderline = false,
      nearest = Infinity,
      a = cell(x),
      b = cell(y),
      c = cell(z);
    neighbors: for (let u = a - 1; u <= a + 1; u++)
      for (let v = b - 1; v <= b + 1; v++)
        for (let t = c - 1; t <= c + 1; t++) {
          let slot = gridSlot(u, v, t);
          if (slot < 0) return unknown('Лимит работы исчерпан');
          for (let id = heads[slot]; id; id = next[id - 1]) {
            if (left-- <= 0) return unknown('Лимит работы исчерпан');
            let j = 3 * (id - 1),
              d = Math.hypot(scan[j] - x, scan[j + 1] - y, scan[j + 2] - z);
            if (d <= hi) nearest = Math.min(nearest, d);
            if (d < lo) {
              hit = true;
              if (!detail) break neighbors;
            }
            if (d <= hi) borderline = true;
          }
        }
    const kind = hit ? 'observed' : borderline ? 'boundary' : 'missing';
    if (hit) hits++;
    else if (borderline) amb++;
    else miss++;
    if ((unique - 1) % stride === 0) preview.push([x, y, z, kind]);
    if (detail)
      rows.push({ xyz: [x, y, z], status: kind, distance_mm: Number.isFinite(nearest) ? nearest : null });
  }
  return {
    status: amb ? 'UNKNOWN' : 'OK',
    reason: amb ? 'Есть точки на численной границе порога' : null,
    threshold_mm: r,
    unique_sites: unique,
    duplicate_sites: m - unique,
    detected: hits,
    missing: miss,
    borderline: amb,
    interval: [hits / unique, (hits + amb) / unique],
    fraction: amb ? null : hits / unique,
    numerical_review_band_mm: [lo, hi],
    cell_width_mm: w,
    work_units: budget - left,
    preview,
    minimum: min,
    maximum: max,
    ...(detail ? { rows } : {}),
  };
}
const scaledPoints = (pts, scale) => {
  if (![1, 10, 1000].includes(scale)) fail('Укажите единицы всех облаков');
  return Float64Array.from(pts, (v) => coord(v * scale));
};
// Proper rigid registration: fixed matched landmarks only, no fitted scale or reflection.
// Numerical conditioning guard and review margin are heuristic diagnostics, not certified uncertainty.
export function parseLandmarks(buf) {
  checkBuffer(buf);
  if (buf.byteLength > 256 * 1024) fail('Файл реперов должен быть до 256 КБ');
  const rows = lines(dec.decode(buf).trim()),
    head = rows
      .shift()
      .split(',')
      .map((s) => s.trim().toLowerCase());
  if (head.join(',') !== 'id,set,sx,sy,sz,tx,ty,tz' || rows.length < 6 || rows.length > 200)
    fail('CSV реперов: id,set,sx,sy,sz,tx,ty,tz; 6–200 записей');
  const ids = new Set();
  return rows.map((line) => {
    const a = line.split(',').map((x) => x.trim());
    if (
      a.length !== 8 ||
      !/^[A-Za-z0-9_-]{1,48}$/.test(a[0]) ||
      ids.has(a[0]) ||
      !['fit', 'check'].includes(a[1])
    )
      fail('Некорректный или повторный ID репера, либо набор fit/check');
    ids.add(a[0]);
    const p = a.slice(2).map((s) => meshCoord(number(s)));
    return { id: a[0], set: a[1], s: p.slice(0, 3), t: p.slice(3) };
  });
}
function regJacobi(M) {
  const n = M.length,
    scale = Math.max(...M.flat().map(Math.abs));
  if (!(scale > 0 && Number.isFinite(scale))) fail('Вырожденная матрица регистрации');
  const A = M.map((r) => r.map((x) => x / scale)),
    V = A.map((r, i) => r.map((_, j) => +(i === j)));
  for (let step = 0; step <= 128; step++) {
    let p = 0,
      q = 1,
      off = 0;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++)
        if (Math.abs(A[i][j]) > off) {
          p = i;
          q = j;
          off = Math.abs(A[i][j]);
        }
    if (off <= 32 * Number.EPSILON) return { d: A.map((r, i) => r[i]), V };
    if (step === 128) fail('Численная итерация регистрации не сошлась');
    const b = A[p][q],
      delta = (A[q][q] - A[p][p]) / 2,
      u = delta === 0 ? 1 : b / (delta + Math.sign(delta) * Math.hypot(delta, b)),
      c = 1 / Math.hypot(1, u),
      s = u * c;
    A[p][p] -= u * b;
    A[q][q] += u * b;
    A[p][q] = A[q][p] = 0;
    for (let k = 0; k < n; k++) {
      if (k !== p && k !== q) {
        const x = A[k][p],
          y = A[k][q];
        A[k][p] = A[p][k] = c * x - s * y;
        A[k][q] = A[q][k] = s * x + c * y;
      }
      const x = V[k][p],
        y = V[k][q];
      V[k][p] = c * x - s * y;
      V[k][q] = s * x + c * y;
    }
  }
}
export function fitLandmarks(rows, tol) {
  if (
    !Array.isArray(rows) ||
    rows.length > 200 ||
    rows.length < 6 ||
    !(Number.isFinite(tol) && tol >= 1e-6 && tol <= 1e6)
  )
    fail('Некорректные реперы или порог (1e-6…1e6 мм)');
  const ids = new Set(),
    point = (p) =>
      Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6);
  for (const r of rows) {
    if (
      !r ||
      typeof r.id !== 'string' ||
      ids.has(r.id) ||
      !['fit', 'check'].includes(r.set) ||
      !point(r.s) ||
      !point(r.t)
    )
      fail('Некорректные или повторные реперы');
    ids.add(r.id);
  }
  const f = rows.filter((r) => r.set === 'fit'),
    h = rows.filter((r) => r.set === 'check');
  if (f.length < 4 || h.length < 2) fail('Требуются минимум 4 расчётных и 2 проверочных репера');
  const norm = (v) => Math.hypot(...v),
    zero = () => Array.from({ length: 3 }, () => [0, 0, 0]);
  for (const k of ['s', 't'])
    for (let i = 0; i < rows.length; i++)
      for (let j = 0; j < i; j++)
        if (norm(sub(rows[i][k], rows[j][k])) <= 1e-6)
          fail('Совпадающие или слишком близкие реперы в одном кадре');
  function prepare(P) {
    const origin = P[0],
      n = P.length,
      mean = [0, 0, 0],
      offsets = P.map((p) => sub(p, origin));
    for (let v of offsets) for (let k = 0; k < 3; k++) mean[k] += v[k] / n;
    const center = (p) => sub(sub(p, origin), mean),
      pts = offsets.map((v) => sub(v, mean));
    let spread = 0;
    for (const p of pts) spread = Math.max(spread, ...p.map(Math.abs));
    if (!(spread > 0)) fail('Нулевой размах реперов');
    const U = pts.map((v) => v.map((x) => x / spread)),
      C = zero();
    for (let v of U) for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++) C[i][j] += (v[i] * v[j]) / n;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) C[j][i] = C[i][j];
    const { d } = regJacobi(C),
      ratio = Math.min(...d) / Math.max(...d);
    if (!(ratio > 1e-8)) fail('Расчётные реперы должны быть пространственно распределены, не в плоскости');
    return { origin, mean, center, U, ratio };
  }
  const X = prepare(f.map((r) => r.s)),
    Y = prepare(f.map((r) => r.t)),
    S = zero(),
    n = f.length;
  for (let k = 0; k < n; k++)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += (X.U[k][i] * Y.U[k][j]) / n;
  const [[a, b, c], [d, e, g], [i, j, k]] = S; // source-centered * target-centered^T
  const { d: evals, V } = regJacobi([
    [a + e + k, g - j, i - c, b - d],
    [g - j, a - e - k, b + d, c + i],
    [i - c, b + d, -a + e - k, g + j],
    [b - d, c + i, g + j, -a - e + k],
  ]);
  const [best, second] = [0, 1, 2, 3].sort((a, b) => evals[b] - evals[a]);
  if (!(evals[best] - evals[second] > 1e-8 * Math.max(...evals.map(Math.abs))))
    fail('Поворот не определяется однозначно');
  const Q = V.map((r) => r[best]),
    qn = norm(Q),
    [w, x, y, z] = Q.map((v) => v / qn);
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
  const rot = (p) => R.map((r) => dot(r, p)),
    det = dot(R[0], cross(R[1], R[2]));
  if (
    !(Math.abs(det - 1) < 1e-8) ||
    R.some((row, i) => R.some((b, j) => Math.abs(dot(row, b) - (i === j ? 1 : 0)) > 1e-8))
  )
    fail('Неустойчивая матрица поворота');
  const apply = (p) => {
    if (!point(p)) fail('Координаты скана при регистрации вне диапазона ±1 000 000 мм');
    const v = rot(X.center(p)).map((q, i) => Y.origin[i] + (Y.mean[i] + q));
    return v.map(meshCoord);
  };
  const calc = (rs) => {
    let values = rs.map((r) => ({ id: r.id, mm: norm(sub(rot(X.center(r.s)), Y.center(r.t))) }));
    return {
      count: values.length,
      rms: Math.sqrt(values.reduce((acc, r) => acc + r.mm * r.mm, 0) / values.length),
      max: Math.max(...values.map((r) => r.mm)),
      values,
    };
  };
  const fit = calc(f),
    check = calc(h),
    largest = Math.max(fit.max, check.max);
  let maxCoord = 1;
  for (const r of rows)
    for (const p of [r.s, r.t]) for (const x of p) maxCoord = Math.max(maxCoord, Math.abs(x));
  const review = Math.max(1e-8, 256 * Number.EPSILON * maxCoord),
    status = largest > tol + review ? 'FAIL' : largest < tol - review ? 'OK' : 'UNKNOWN';
  // t for report; centered calculation used for all points to limit cancellation.
  const T = rot(X.center([0, 0, 0])).map((q, i) => Y.origin[i] + (Y.mean[i] + q));
  const report = {
    method: 'proper_rigid_horn_landmarks',
    status,
    fit,
    check,
    threshold_mm: tol,
    numerical_review_mm: review,
    rotation: R,
    translation_mm: T,
    determinant: det,
    fit_condition_ratio: [X.ratio, Y.ratio],
    scale_fitted: false,
    independence: 'declared_not_verified',
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
  return { report, apply };
}
function transformScan(pts, scale, apply) {
  if (![1, 10, 1000].includes(scale)) fail('Укажите единицы скана');
  const out = new Float64Array(pts.length);
  for (let i = 0; i < pts.length; i += 3) {
    let p = apply([pts[i] * scale, pts[i + 1] * scale, pts[i + 2] * scale]);
    out.set(p, i);
  }
  return out;
}
const demoRows = () =>
  [
    [0, 0, 0],
    [10, 0, 0],
    [0, 10, 0],
    [0, 0, 10],
    [5, 5, 5],
    [10, 5, 2],
  ].map((p, i) => ({
    id: (i < 4 ? 'F' : 'C') + (i + 1),
    set: i < 4 ? 'fit' : 'check',
    s: p,
    t: [10 - p[1], 20 + p[0], 30 + p[2]],
  }));
export function registeredDemo() {
  const rows = demoRows(),
    reg = fitLandmarks(rows, 0.1),
    p = [],
    sites = [];
  for (let x = 10; x <= 30; x++)
    for (let y = 20; y <= 40; y++) {
      sites.push(x, y, 30);
      p.push(y - 20, 10 - x, 0.1);
    }
  let transformed = transformScan(new Float64Array(p), 1, reg.apply),
    mesh = [
      [10, 20, 30, 30, 20, 30, 30, 40, 30],
      [10, 20, 30, 30, 40, 30, 10, 40, 30],
    ],
    r = analyze(transformed, mesh, 1, 1, 0.15);
  r.site_coverage = scanCoverage(transformed, new Float64Array(sites), 0.15);
  r.registration = reg.report;
  r.source = { type: 'synthetic', registration_demo: true };
  return r;
}

// Expert points are defined on actual STL facets in mm; selection never uses residuals.
export function pickProjectedTriangle(projected, x, y) {
  let best = null,
    depth = -Infinity;
  for (let i = 0; i < projected.length; i++) {
    const [a, b, c] = projected[i],
      u = b[0] - a[0],
      v = b[1] - a[1],
      s = c[0] - a[0],
      t = c[1] - a[1],
      det = u * t - v * s;
    if (Math.abs(det) < 1e-10) continue;
    const dx = x - a[0],
      dy = y - a[1],
      wb = (dx * t - dy * s) / det,
      wc = (u * dy - v * dx) / det,
      wa = 1 - wb - wc;
    if (Math.min(wa, wb, wc) < -1e-10) continue;
    const weights = [wa, wb, wc].map((q) => Math.max(0, q)),
      sum = weights.reduce((a, b) => a + b, 0);
    for (let j = 0; j < 3; j++) weights[j] /= sum;
    const z = weights[0] * a[2] + weights[1] * b[2] + weights[2] * c[2];
    if (z > depth) {
      depth = z;
      best = { index: i, weights };
    }
  }
  return best;
}
export function automaticControlPoints(mesh, count) {
  if (
    !Number.isInteger(count) ||
    count < 10 ||
    count > 1000 ||
    !Array.isArray(mesh) ||
    !mesh.length ||
    mesh.length > MAX_TRI
  )
    fail('Автоматически: 10–1000 точек на STL');
  let total = 0,
    cum = [];
  for (const a of mesh) {
    const ab = [a[3] - a[0], a[4] - a[1], a[5] - a[2]],
      ac = [a[6] - a[0], a[7] - a[1], a[8] - a[2]],
      area =
        0.5 *
        Math.hypot(
          ab[1] * ac[2] - ab[2] * ac[1],
          ab[2] * ac[0] - ab[0] * ac[2],
          ab[0] * ac[1] - ab[1] * ac[0]
        );
    if (!(area > 0 && Number.isFinite(area))) fail('Нулевая/некорректная площадь грани');
    total += area;
    cum.push(total);
  }
  let out = [],
    idx = 0;
  for (let i = 0; i < count; i++) {
    const pos = ((i + 0.5) * total) / count;
    while (idx < cum.length - 1 && cum[idx] < pos) idx++;
    const f = ((i + 0.5) * 0.6180339887498949) % 1,
      g = ((i + 0.5) * 0.7548776662466927) % 1,
      h = Math.sqrt(f);
    out.push({ facet: idx, weights: [1 - h, h * (1 - g), h * g] });
  }
  return out;
}
export function validateControlPicks(mesh, picks, max = 1000) {
  if (!Array.isArray(picks) || !picks.length || picks.length > max)
    fail('Назначьте от 1 до ' + max + ' точек на поверхности CAD');
  let sites = [],
    seen = new Set(),
    details = [];
  for (const p of picks) {
    if (
      !p ||
      !Number.isInteger(p.facet) ||
      p.facet < 0 ||
      p.facet >= mesh.length ||
      !Array.isArray(p.weights) ||
      p.weights.length !== 3 ||
      p.weights.some((w) => !Number.isFinite(w) || w < 0 || w > 1) ||
      Math.abs(p.weights.reduce((a, b) => a + b, 0) - 1) > 1e-9
    )
      fail('Контрольная точка должна находиться на выбранной грани');
    let a = mesh[p.facet],
      w = p.weights,
      s = w.reduce((x, y) => x + y, 0),
      point = [0, 1, 2].map((j) => (w[0] * a[j] + w[1] * a[j + 3] + w[2] * a[j + 6]) / s);
    point.forEach(meshCoord);
    let key = point.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    sites.push(...point);
    details.push({ facet: p.facet, weights: w, point });
  }
  return { sites: new Float64Array(sites), details };
}
function expertDemoGeometry(v) {
  let p = [],
    mesh,
    scale = 1;
  if (v.large) {
    mesh = [];
    for (let i = 0; i < 50; i++)
      for (let j = 0; j < 50; j++)
        mesh.push([i, j, 0, i + 1, j, 0, i + 1, j + 1, 0], [i, j, 0, i + 1, j + 1, 0, i, j + 1, 0]);
    let s = 8721,
      rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
    for (let i = 0; i < 20000; i++) p.push(rand() * 50, rand() * 50, rand() * 0.4 - 0.2);
  } else if (v.registered) {
    mesh = [
      [10, 20, 30, 30, 20, 30, 30, 40, 30],
      [10, 20, 30, 30, 40, 30, 10, 40, 30],
    ];
    for (let x = 10; x <= 30; x++) for (let y = 20; y <= 40; y++) p.push(x, y, 30.1);
  } else {
    mesh = [
      [0, 0, 0, 40, 0, 0, 40, 20, 0],
      [0, 0, 0, 40, 20, 0, 0, 20, 0],
    ];
    for (let x = 0; x <= 40; x++)
      for (let y = 0; y <= 20; y++) {
        if (v.masked && x > 10 && x < 30 && y > 5 && y < 15) continue;
        p.push(x, y, 0.1);
      }
  }
  return { scan: new Float64Array(p), mesh };
}
// Prepare a reference model without reading any participant scan. This is not a measurement.
export async function prepareCAD(v) {
  if (!v.mesh || ![1, 10, 1000].includes(v.meshScale))
    fail('Для подготовки задания выберите STL и его единицы');
  const raw = parseSTL(v.mesh, v.meshScale),
    mesh = raw.map((t) => t.map((x) => meshCoord(x * v.meshScale))),
    min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  let invalid = 0;
  for (const t of mesh) {
    try {
      triangle(t);
    } catch {
      invalid++;
    }
    for (let j = 0; j < 9; j++) {
      let i = j % 3;
      min[i] = Math.min(min[i], t[j]);
      max[i] = Math.max(max[i], t[j]);
    }
  }
  const stride = Math.max(1, Math.ceil(mesh.length / 5000)),
    indices = mesh.map((_, i) => i).filter((i) => i % stride === 0);
  const cfg = v.expert;
  if (cfg) {
    if (invalid)
      fail('Геометрия STL содержит вырожденные или плохо обусловленные грани; назначение точек недоступно');
    if (!['auto', 'manual'].includes(cfg.mode) || !(cfg.radius >= 1e-9 && cfg.radius <= 1e9))
      fail('Выберите режим и положительный радиус');
    const picks = cfg.mode === 'auto' ? automaticControlPoints(mesh, cfg.count) : cfg.picks,
      { details } = validateControlPicks(mesh, picks, cfg.mode === 'manual' ? 100 : 1000);
    return {
      mode: cfg.mode,
      cad_only: true,
      unique_sites: details.length,
      rows: details.map((d, i) => ({
        id: i + 1,
        xyz: d.point,
        facet: d.facet,
        weights: d.weights,
        status: 'planned',
        distance_mm: null,
      })),
      threshold_mm: cfg.radius,
      status: 'PLANNED',
      physical_accuracy: 'UNKNOWN',
      competence: 'UNKNOWN',
      independence: 'CAD-derived planned sites; not measured',
    };
  }
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', v.mesh)), (x) =>
    x.toString(16).padStart(2, '0')
  ).join('');
  return {
    schema: 'reverse-lab-cad-preparation-1',
    cad_only: true,
    cad: raw.cad,
    mesh_triangles: mesh.length,
    mesh_topology: diagnoseSTL(raw),
    mesh_invalid_for_distance: invalid,
    mesh_preview: indices.map((i) => mesh[i]),
    mesh_preview_indices: indices,
    preview: [],
    minimum: min,
    maximum: max,
    span: max.map((x, i) => x - min[i]),
    units: 'мм',
    point_count: null,
    duplicate_count: null,
    comparison: null,
    site_coverage: null,
    registration: null,
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
    source: {
      type: 'cad_preparation',
      mesh_sha256: sha,
      mesh_mm_per_unit: v.meshScale,
      scan_sha256: null,
      reference_sha256: null,
      geometry_comparison_blocked: true,
    },
  };
}
function checkRegistrationChoice(v) {
  if ([v.registration, v.aligned, v.icp, v.datums, v.prepareDatums].filter(Boolean).length > 1) fail('Выберите один способ совмещения');
  if (v.icp && (!v.mesh || ![1, 10, 1000].includes(v.meshScale) || !(v.tol > 0 && Number.isFinite(v.tol))))
    fail('Для ICP нужны эталон, единицы и порог');
}
export async function analyzeExpertPoints(v) {
  let scan,
    mesh,
    scale = v.scale;
  if (v.demo) {
    ({ scan, mesh } = expertDemoGeometry(v));
  } else {
    if (!v.mesh || (!v.aligned && !v.registration && !v.icp) || !scale || !v.meshScale)
      fail('Для контрольных точек нужен совмещённый скан и CAD');
    checkRegistrationChoice(v);
    scan = parseScan(v.scan, v.scanName);
    mesh = parseSTL(v.mesh, v.meshScale).map((t) => t.map((x) => meshCoord(x * v.meshScale)));
    for (const t of mesh) triangle(t);
    if (v.registration || v.icp) {
      const reg = v.icp
        ? fitICP(scan, mesh, scale, 1, v.tol)
        : fitLandmarks(parseLandmarks(v.registration), v.regTol);
      if (reg.report.status !== 'OK') fail('Совмещение не подтверждено');
      scan = transformScan(scan, scale, reg.apply);
      scale = 1;
    }
    scan = scaledPoints(scan, scale);
  }
  const cfg = v.expert;
  if (!cfg || !['auto', 'manual'].includes(cfg.mode) || !(cfg.radius >= 1e-9 && cfg.radius <= 1e9))
    fail('Выберите режим и положительный радиус');
  const picks = cfg.mode === 'auto' ? automaticControlPoints(mesh, cfg.count) : cfg.picks;
  const { sites, details } = validateControlPicks(mesh, picks, cfg.mode === 'manual' ? 100 : 1000);
  const cv = scanCoverage(scan, sites, cfg.radius, 30_000_000, true);
  if (cv.unique_sites == null) return { mode: cfg.mode, ...cv, rows: [], independence: 'not_verified' };
  return {
    mode: cfg.mode,
    ...cv,
    rows: cv.rows.map((r, i) => ({ ...r, id: i + 1, facet: details[i].facet, weights: details[i].weights })),
    independence: 'CAD-derived; manual expert selection declared, independence not verified',
    selection:
      cfg.mode === 'auto'
        ? 'deterministic area-stratified sampling of full STL'
        : 'expert selected visible displayed facets',
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
}

export async function analyzeSubmission(v) {
  if ((v.datums || v.prepareDatums) && (v.cadOnly || v.expert || v.demo || v.surfaceDemo || !v.mesh || !/\.(stl|step|stp)$/i.test(v.scanName ?? '')))
    fail('Базирование требует две поверхности STL или STEP.');
  if (v.cadOnly) return prepareCAD(v);
  if (v.surfaceDemo) return surfaceDemo();
  if (/\.(stl|step|stp)$/i.test(v.scanName ?? '')) {
    if (v.expert) fail('Для STL-сетки физическая наблюдаемость контрольных точек не рассчитывается');
    return analyzeSurfaceSubmission(v);
  }
  if (v.expert) return analyzeExpertPoints(v);
  const sha = async (buf) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (x) =>
      x.toString(16).padStart(2, '0')
    ).join('');
  if (v.demo) {
    if (v.registered) return registeredDemo();
    let r = v.large ? largeDemo() : demo(v.masked);
    r.source = { type: 'synthetic', masked: !!v.masked, large: !!v.large };
    return r;
  }
  if ((v.mesh || v.ref) && v.aligned !== true && !v.registration && !v.icp)
    fail('Подтвердите совмещение координатных систем');
  checkRegistrationChoice(v);
  let scan = parseScan(v.scan, v.scanName),
    reg = null,
    calcScan = scan,
    scale = v.scale,
    blocked = false;
  const mesh = v.mesh ? parseSTL(v.mesh, v.meshScale) : null;
  if (v.registration || v.icp) {
    if (![1, 10, 1000].includes(scale)) fail('Укажите единицы скана');
    reg = v.icp
      ? fitICP(scan, mesh, scale, v.meshScale, v.tol)
      : fitLandmarks(parseLandmarks(v.registration), v.regTol);
    blocked = reg.report.status !== 'OK';
    if (!blocked) {
      calcScan = transformScan(scan, scale, reg.apply);
      scale = 1;
    }
  }
  let r = analyze(calcScan, blocked ? null : mesh, scale, v.meshScale, v.tol);
  if (mesh) {
    r.mesh_topology = diagnoseSTL(mesh);
    r.cad = mesh.cad;
    if (!blocked)
      r.measurements = measureFeatures(
        null,
        mesh.map((t) => t.map((x) => x * v.meshScale)),
        v.tol,
        r.span
      );
  }
  if (v.ref && !blocked) {
    let sites = parseScan(v.ref, v.refName);
    r.site_coverage = scanCoverage(scaledPoints(calcScan, scale), scaledPoints(sites, v.refScale), v.radius);
  }
  if (reg) r.registration = reg.report;
  r.source = {
    type: 'user_file',
    scan_sha256: await sha(v.scan),
    mesh_sha256: v.mesh ? await sha(v.mesh) : null,
    reference_sha256: v.ref ? await sha(v.ref) : null,
    registration_sha256: v.registration ? await sha(v.registration) : null,
    scan_mm_per_unit: v.scale,
    mesh_mm_per_unit: v.mesh ? v.meshScale : null,
    reference_mm_per_unit: v.ref ? v.refScale : null,
    reference_independence: 'not_verified',
    prealignment_status: v.icp
      ? blocked
        ? 'icp_blocked'
        : 'icp_requires_review'
      : reg
        ? blocked
          ? 'landmark_diagnostic_blocked'
          : 'landmark_diagnostic_within_threshold'
        : v.mesh || v.ref
          ? 'declared_by_user_not_verified'
          : 'not_required',
    geometry_comparison_blocked: blocked,
  };
  if (
    r.source.scan_sha256 === '1f0c2d90c0a03424706bb0f2709cf90a504363c3ef62f7225c0e16edcc2d8c0b' &&
    r.source.mesh_sha256 === 'bc0881ba4d7fe0e907d6476b3dcab133e74f12261f5c564e17d94f675b9c685c' &&
    v.scale === 1 &&
    v.meshScale === 1 &&
    !v.registration &&
    !v.icp
  ) {
    r.source.type = 'public_benchmark';
    r.source.dataset = 'T-LESS, object 19';
    r.source.dataset_url = 'https://cmp.felk.cvut.cz/t-less/';
    r.source.license = 'CC BY 4.0';
    r.source.scan_representation =
      'all vertices of reconstructed Primesense RGB-D mesh, not raw range points';
    r.source.prealignment_status = 'published model frames; physical registration not verified';
  }
  if (
    r.source.scan_sha256 === 'f3a8d6ba55236d40588d953a278bc282a0f2e5aa4f4300072f6e07f5835ab2ef' &&
    r.source.mesh_sha256 === 'e45c2016ce9b3cc923398164f916414ca7262b2e713ff1ca1cf5d4a895c5923a' &&
    v.scale === 1 &&
    v.meshScale === 1 &&
    !v.registration &&
    !v.icp
  ) {
    r.source.type = 'public_benchmark';
    r.source.dataset = 'GigaBot N46 v1';
    r.source.dataset_url = 'https://researchdata.tuwien.ac.at/records/7qe6e-wmw04';
    r.source.license = 'CC BY 4.0';
    r.source.scan_representation =
      'real stereo depth points, finite and fixed crop, no distance-based removal';
    r.source.prealignment_status =
      'publisher estimated T_camera_object inverted; physical accuracy not verified';
    if (
      r.source.reference_sha256 === 'f224d7fd990404856e8dcc10342c2e2cbdbafb785e0d66489e114d226e42ff22' &&
      v.refScale === 1
    )
      r.source.reference_independence =
        'CAD triangle centroids; not independent measurements; unequal face areas';
  }
  return r;
}

// Config is data only. No executable expressions, weights must add to 100.
// All numerical criteria use stated diagnostics, not physical conformity.
// Only this frozen sampled diagnostic algorithm is admissible for STL scoring.
const SURFACE_METHOD = 'bidirectional-surface-sampling-v1',
  SURFACE_COUNT = 4096;
const surfaceMetric = {};
for (const [direction, path, title] of [
  ['forward', 'source_to_reference', 'Работа → эталон'],
  ['reverse', 'reference_to_source', 'Эталон → работа'],
]) {
  for (const [suffix, field, label] of [
    ['rms', 'rms', 'RMS'],
    ['p95', 'p95', 'P95'],
    ['max_sampled', 'max', 'Максимум выборки'],
    ['within', 'within', 'Доля выборки в пороге'],
  ]) {
    const percent = field === 'within';
    surfaceMetric['surface_' + direction + '_' + suffix] = {
      label: 'STL · ' + title + ' · ' + label + ', ' + (percent ? '%' : 'мм'),
      op: percent ? 'min' : 'max',
      unit: percent ? '%' : 'мм',
      min: 0,
      ...(percent ? { max: 100, setting: 'distance_threshold_mm' } : {}),
      surface: true,
      path,
      field,
    };
  }
}
const criteriaMetrics = {
  rms: { label: 'RMS расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },
  p95: { label: 'P95 расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },
  max: { label: 'Максимум расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },
  within: {
    label: 'Доля скана в пороге, %',
    op: 'min',
    unit: '%',
    min: 0,
    max: 100,
    setting: 'distance_threshold_mm',
  },
  point_count: { label: 'Количество измеренных точек', op: 'min', unit: 'шт.', min: 0 },
  duplicates: { label: 'Количество повторных точек', op: 'max', unit: 'шт.', min: 0 },
  registration: { label: 'Максимальный контрольный остаток реперов, мм', op: 'max', unit: 'мм', min: 0 },
  coverage: {
    label: 'Наблюдаемость загруженных эталонных точек, %',
    op: 'min',
    unit: '%',
    min: 0,
    max: 100,
    setting: 'radius_mm',
    reference: true,
  },
  ...surfaceMetric,
};
export function getCriteriaMetrics() {
  return criteriaMetrics;
}
const MAX_SURFACE_SITES = 1000;
function checkSiteRadius(radius) {
  if (!Number.isFinite(radius) || radius < 1e-9 || radius > 1e9)
    fail('Укажите радиус привязки точек к CAD от 1e-9 до 1e9 мм');
}
function normalizeSurfaceSites(s) {
  if (
    !exactKeys(s, ['reference_sha256', 'reference_mm_per_unit', 'radius_mm']) ||
    typeof s.reference_sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(s.reference_sha256) ||
    ![1, 10, 1000].includes(s.reference_mm_per_unit)
  )
    fail('Для контрольных точек STL требуются SHA-256 файла, единицы и радиус');
  checkSiteRadius(s.radius_mm);
  return {
    reference_sha256: s.reference_sha256,
    reference_mm_per_unit: s.reference_mm_per_unit,
    radius_mm: s.radius_mm,
  };
}
export function normalizeCriteria(c) {
  if (
    !c ||
    typeof c !== 'object' ||
    c.schema !== 'reverse-lab-rubric-1' ||
    typeof c.name !== 'string' ||
    !c.name.trim() ||
    c.name.length > 120 ||
    !Array.isArray(c.rules) ||
    c.rules.length < 1 ||
    c.rules.length > 20
  )
    fail('Некорректное задание: 1–20 критериев и название');
  const ids = new Set(),
    rules = c.rules.map((r, i) => {
      if (
        !r ||
        typeof r.metric !== 'string' ||
        !Object.hasOwn(criteriaMetrics, r.metric) ||
        typeof r.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,40}$/.test(r.id) ||
        ids.has(r.id) ||
        typeof r.label !== 'string' ||
        !r.label.trim() ||
        r.label.length > 120 ||
        !Number.isFinite(r.weight) ||
        !Number.isInteger(r.weight) ||
        r.weight < 1 ||
        r.weight > 100 ||
        typeof r.critical !== 'boolean' ||
        !Number.isFinite(r.limit)
      )
        fail('Некорректный критерий ' + (i + 1));
      ids.add(r.id);
      const spec = criteriaMetrics[r.metric];
      if (r.limit < spec.min || r.limit > (spec.max ?? 1e12)) fail('Недопустимый порог критерия ' + (i + 1));
      const result = {
        id: r.id,
        label: r.label.trim(),
        metric: r.metric,
        limit: r.limit,
        weight: r.weight,
        critical: r.critical,
      };
      if (spec.setting) {
        if (!Number.isFinite(r[spec.setting]) || r[spec.setting] <= 0 || r[spec.setting] > 1e9)
          fail('Укажите радиус/порог для критерия ' + (i + 1));
        result[spec.setting] = r[spec.setting];
      }
      if (spec.surface) {
        if (r.surface_method !== SURFACE_METHOD || r.surface_samples !== SURFACE_COUNT)
          fail('Критерий STL требует фиксированный метод и 4096 выборок на направление');
        result.surface_method = SURFACE_METHOD;
        result.surface_samples = SURFACE_COUNT;
      }
      if (spec.reference) {
        if (typeof r.reference_sha256 !== 'string' || !/^([a-f0-9]{64})$/.test(r.reference_sha256))
          fail('Для наблюдаемости требуется SHA-256 заранее выбранного эталона');
        result.reference_sha256 = r.reference_sha256;
        if (![1, 10, 1000].includes(r.reference_mm_per_unit)) fail('Укажите единицы контрольного эталона');
        result.reference_mm_per_unit = r.reference_mm_per_unit;
      }
      return result;
    });
  if (rules.reduce((a, r) => a + r.weight, 0) !== 100) fail('Сумма весов должна быть ровно 100');
  let mesh_sha256 = c.mesh_sha256 ?? null;
  if (mesh_sha256 !== null && (typeof mesh_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(mesh_sha256)))
    fail('Неверный SHA-256 эталонного STL');
  if (
    rules.some(
      (r) => ['rms', 'p95', 'max', 'within'].includes(r.metric) || criteriaMetrics[r.metric].surface
    ) &&
    (!mesh_sha256 || ![1, 10, 1000].includes(c.mesh_mm_per_unit))
  )
    fail('Для критериев сравнения требуется привязка к эталонному STL и его единицам');
  const mesh_mm_per_unit = mesh_sha256 ? c.mesh_mm_per_unit : null;
  if (mesh_sha256 && ![1, 10, 1000].includes(mesh_mm_per_unit)) fail('Неверные единицы эталонного STL');
  const refs = rules.filter((r) => r.metric === 'coverage');
  const result = { schema: c.schema, name: c.name.trim(), mesh_sha256, mesh_mm_per_unit, rules };
  // Leave the canonical JSON of every pre-existing rubric untouched.
  if (Object.hasOwn(c, 'surface_sites')) {
    if (!rules.some((r) => criteriaMetrics[r.metric].surface))
      fail('Для привязки контрольных точек STL добавьте критерий сравнения поверхностей');
    result.surface_sites = normalizeSurfaceSites(c.surface_sites);
    refs.push(result.surface_sites);
  }
  if (
    refs.some(
      (r) =>
        r.reference_sha256 !== refs[0].reference_sha256 ||
        r.reference_mm_per_unit !== refs[0].reference_mm_per_unit
    )
  )
    fail('Один контрольный файл и его единицы на задание');
  return result;
}
export async function criteriaFingerprint(config) {
  const c = normalizeCriteria(config);
  const b = new TextEncoder().encode(JSON.stringify(c));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) =>
    x.toString(16).padStart(2, '0')
  ).join('');
}
// This matches input provenance only. It never grants or removes rubric points.
function surfaceSiteBinding(binding, report, sourceOK) {
  if (!binding) return {};
  const s = report?.source,
    sites = report?.surface_comparison?.control_sites;
  const status = (code, reason) => ({ surface_sites_status: code, surface_sites_reason: reason });
  if (
    report?.scan_representation !== 'stl_sampled_surface' ||
    !sourceOK ||
    s?.geometry_comparison_blocked !== false
  )
    return status(
      'NOT_EVALUATED',
      'Для проверки привязанных точек нужны совмещённые STL работы и заданного эталона.'
    );
  if (!s.reference_sha256)
    return status('MISSING', 'В задании есть контрольные точки. Файл точек не загружен.');
  if (s.reference_sha256 !== binding.reference_sha256)
    return status('FILE_MISMATCH', 'Загружен другой файл контрольных точек STL.');
  if (s.reference_mm_per_unit !== binding.reference_mm_per_unit)
    return status('UNIT_MISMATCH', 'Единицы контрольных точек STL отличаются от задания.');
  if (
    s.reference_sites_status !== 'POINT_DISTANCES_ONLY' ||
    !sites?.count ||
    sites.rows?.length !== sites.count
  )
    return status('NOT_EVALUATED', 'Расстояния до поверхностей в контрольных точках не рассчитаны.');
  if (sites.reference_radius_mm !== binding.radius_mm)
    return status('RADIUS_MISMATCH', 'Радиус привязки точек к CAD отличается от задания.');
  const { count, within, outside, off_reference, threshold_mm, reference_radius_mm } = sites;
  return {
    ...status('MATCH', 'Файл контрольных точек, единицы и радиус привязки к CAD совпадают с заданием.'),
    surface_sites_summary: {
      count,
      within,
      outside,
      off_reference,
      threshold_mm,
      reference_radius_mm,
      contributes_to_score: false,
    },
  };
}
export function evaluateCriteria(config, report) {
  if (report?.cad_only) fail('Подготовка CAD не оценивает работу участника');
  const c = normalizeCriteria(config),
    rows = [];
  let min = 0,
    max = 0,
    criticalFail = false,
    criticalUnknown = false,
    unknown = 0;
  const sourceOK =
    !c.mesh_sha256 ||
    (report?.source?.mesh_sha256 === c.mesh_sha256 &&
      report?.source?.mesh_mm_per_unit === c.mesh_mm_per_unit);
  for (const rule of c.rules) {
    const k = rule.metric,
      spec = criteriaMetrics[k];
    let lo = null,
      hi = null,
      reason = 'Нет необходимых данных';
    if (report?.registration?.method === 'rigid_icp' && report.source?.geometry_comparison_blocked)
      reason = 'Автоматическое совмещение не подтверждено';
    else if (spec.surface) {
      const sc = report?.surface_comparison,
        v = sc?.[spec.path];
      if (
        report?.scan_representation !== 'stl_sampled_surface' ||
        report?.schema !== 'reverse-lab-surface-comparison-1'
      )
        reason = 'Критерий требует сравнения двух сеток STL';
      else if (!sourceOK) reason = 'Эталон STL или его единицы не соответствуют заданию';
      else if (
        report.source?.geometry_comparison_blocked !== false ||
        ![1, 10, 1000].includes(report.source?.scan_mm_per_unit) ||
        !report.source?.scan_sha256 ||
        !/^[a-f0-9]{64}$/.test(report.source.scan_sha256)
      )
        reason = 'Совмещение или единицы STL не подтверждены';
      else if (
        sc?.method_id !== rule.surface_method ||
        sc?.sample_count_per_direction !== rule.surface_samples ||
        report.sample_count !== rule.surface_samples ||
        sc?.source_sampling?.count !== rule.surface_samples ||
        sc?.reference_sampling?.count !== rule.surface_samples
      )
        reason = 'Метод или число выборок не совпадает с заданием';
      else if (!v || v.method !== 'bounded_triangle_bvh' || v.numerical_certification !== 'not_verified')
        reason = 'Нет диагностического результата для этого направления';
      else if (k.endsWith('_within') && v.threshold_mm !== rule.distance_threshold_mm)
        reason = 'Порог сравнения не совпадает с заданием';
      else if (
        Number.isFinite(v[spec.field]) &&
        v[spec.field] >= 0 &&
        (spec.field !== 'within' || v[spec.field] <= 1)
      )
        lo = hi = spec.field === 'within' ? 100 * v[spec.field] : v[spec.field];
    } else if (report?.scan_representation === 'stl_sampled_surface')
      reason = 'Это сеточная выборка STL, а не измеренное облако; выберите критерий STL';
    else if (k === 'point_count' && Number.isFinite(report?.point_count)) lo = hi = report.point_count;
    else if (k === 'duplicates' && Number.isFinite(report?.duplicate_count)) lo = hi = report.duplicate_count;
    else if (k === 'registration' && Number.isFinite(report?.registration?.check?.max))
      lo = hi = report.registration.check.max;
    else if (['rms', 'p95', 'max', 'within'].includes(k)) {
      const v = report?.comparison;
      if (!sourceOK) reason = 'Эталон STL не соответствует зафиксированному SHA-256';
      else if (v && k === 'within' && v.threshold_mm !== rule.distance_threshold_mm)
        reason = 'Порог сравнения не совпадает с заданием';
      else if (v && Number.isFinite(v[k])) lo = hi = k === 'within' ? 100 * v[k] : v[k];
    } else if (k === 'coverage') {
      const v = report?.site_coverage;
      if (
        report?.source?.reference_sha256 !== rule.reference_sha256 ||
        report?.source?.reference_mm_per_unit !== rule.reference_mm_per_unit
      )
        reason = 'Контрольный набор не совпадает с заданием';
      else if (v?.threshold_mm !== rule.radius_mm) reason = 'Радиус не совпадает с заданием';
      else if (v?.interval && v.unique_sites != null && v.interval.every(Number.isFinite)) {
        lo = v.interval[0] * 100;
        hi = v.interval[1] * 100;
      }
    }
    let status = 'UNKNOWN';
    if (lo !== null) {
      if (spec.op === 'max') {
        if (hi <= rule.limit) status = 'PASS';
        else if (lo > rule.limit) status = 'FAIL';
      } else {
        if (lo >= rule.limit) status = 'PASS';
        else if (hi < rule.limit) status = 'FAIL';
      }
      reason =
        status === 'UNKNOWN'
          ? 'Интервал пересекает границу критерия'
          : status === 'PASS'
            ? 'Выполнено по выбранной метрике'
            : 'Порог не выполнен по выбранной метрике';
    }
    if (status === 'PASS') {
      min += rule.weight;
      max += rule.weight;
    } else if (status === 'UNKNOWN') {
      max += rule.weight;
      unknown++;
    }
    if (rule.critical && status === 'FAIL') criticalFail = true;
    if (rule.critical && status === 'UNKNOWN') criticalUnknown = true;
    rows.push({
      ...rule,
      op: spec.op,
      unit: spec.unit,
      status,
      interval: lo === null ? null : [lo, hi],
      reason,
      points: status === 'PASS' ? [rule.weight, rule.weight] : status === 'FAIL' ? [0, 0] : [0, rule.weight],
    });
  }
  return {
    schema: 'reverse-lab-rubric-report-1',
    rubric: c,
    ...surfaceSiteBinding(c.surface_sites, report, sourceOK),
    score_interval: [min, max],
    score: unknown ? null : min,
    unknown,
    critical_fail: criticalFail,
    critical_unknown: criticalUnknown,
    registration_review: ['rigid_icp','datum_planes'].includes(report?.registration?.method),
    disposition: criticalFail
      ? 'CRITICAL_FAIL'
      : criticalUnknown ||
          unknown ||
          report?.registration?.method === 'rigid_icp' ||
          report?.scan_representation === 'stl_sampled_surface'
        ? 'REVIEW_REQUIRED'
        : 'DIAGNOSTIC_COMPLETE',
    rows,
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
    ...(report?.scan_representation === 'stl_sampled_surface'
      ? { critical_region_evidence: 'NOT_EVALUATED', final_conformity: 'UNKNOWN' }
      : {}),
    note:
      'Диагностическая проверка критериев задания; не официальный итог конкурса. Независимость, подлинность и момент фиксации задания требуют организационного контроля.' +
      (report?.scan_representation === 'stl_sampled_surface'
        ? ' Баллы выборок не доказывают соответствие критических участков; их нужно отдельно проверить.'
        : ''),
  };
}

// Portable, self-contained expert assignment. No participant data is admitted.
const PACKAGE_LIMIT = 16 * 1024 * 1024,
  PACKAGE_STL_LIMIT = 8 * 1024 * 1024,
  PACKAGE_REF_LIMIT = 2 * 1024 * 1024;
function exactKeys(o, keys) {
  return (
    !!o &&
    typeof o === 'object' &&
    !Array.isArray(o) &&
    Object.keys(o).length === keys.length &&
    keys.every((k) => Object.hasOwn(o, k))
  );
}
async function packageHash(buffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), (x) =>
    x.toString(16).padStart(2, '0')
  ).join('');
}
function packageEncode(buffer) {
  const bytes = new Uint8Array(buffer);
  let chunks = [];
  for (let i = 0; i < bytes.length; i += 16384)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}
function packageDecode(data, limit) {
  if (
    typeof data !== 'string' ||
    !data.length ||
    data.length % 4 ||
    data.length > 4 * Math.ceil(limit / 3) ||
    /[^A-Za-z0-9+/=]/.test(data)
  )
    fail('Некорректный или слишком большой файл в пакете');
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  if (data.slice(0, data.length - pad).includes('=') || (data.length / 4) * 3 - pad > limit)
    fail('Некорректный размер файла в пакете');
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  if (packageEncode(bytes.buffer) !== data) fail('Неканоническая кодировка файла в пакете');
  return bytes.buffer;
}
function packageSpec(config) {
  const ref = config.surface_sites ?? config.rules.find((r) => r.metric === 'coverage');
  return {
    mesh: config.mesh_sha256
      ? { hash: config.mesh_sha256, scale: config.mesh_mm_per_unit, limit: PACKAGE_STL_LIMIT }
      : null,
    ref: ref
      ? { hash: ref.reference_sha256, scale: ref.reference_mm_per_unit, limit: PACKAGE_REF_LIMIT }
      : null,
  };
}
function verifyPackageGeometry(buffer, name, scale, kind, siteBinding) {
  if (kind === 'mesh') {
    if (isStepBuffer(buffer) !== (name === 'reference.step'))
      fail('Формат эталона не совпадает с содержимым');
    for (const t of parseSTL(buffer, scale)) {
      const mm = t.map((x) => x * scale);
      if (mm.some((x) => Math.abs(x) > 1e6)) fail('Координаты STL вне диапазона');
      triangle(mm);
    }
  } else {
    const p = parseScan(buffer, name);
    if (siteBinding) checkSiteCount(p);
    for (const x of p) if (Math.abs(x * scale) > 1e6) fail('Координаты контрольных точек вне диапазона');
  }
}
export async function makeAssignmentPackage(config, sha, files) {
  const c = normalizeCriteria(config);
  if ((await criteriaFingerprint(c)) !== sha) fail('Хеш зафиксированного задания не совпадает');
  const spec = packageSpec(c),
    out = {
      schema: 'reverse-lab-assignment-package-1',
      rubric: c,
      rubric_sha256: sha,
      files: { mesh: null, ref: null },
    };
  for (const kind of ['mesh', 'ref']) {
    const s = spec[kind];
    if (!s) continue;
    const f = files?.[kind],
      buffer = f?.buffer;
    if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength || buffer.byteLength > s.limit)
      fail(kind === 'mesh' ? 'Нужен связанный STL или STEP до 8 МБ' : 'Нужен связанный CSV/PLY до 2 МБ');
    const name =
      kind === 'mesh'
        ? isStepBuffer(buffer)
          ? 'reference.step'
          : 'reference.stl'
        : /\.csv$/i.test(f.name)
          ? 'control.csv'
          : /\.ply$/i.test(f.name)
            ? 'control.ply'
            : null;
    if (!name || (await packageHash(buffer)) !== s.hash) fail('Файл не совпадает с заданием: ' + kind);
    verifyPackageGeometry(buffer, name, s.scale, kind, c.surface_sites);
    out.files[kind] = {
      name,
      sha256: s.hash,
      mm_per_unit: s.scale,
      bytes: buffer.byteLength,
      data: packageEncode(buffer),
    };
  }
  return out;
}
export async function readAssignmentPackage(raw) {
  if (
    typeof raw !== 'string' ||
    raw.length > PACKAGE_LIMIT ||
    new TextEncoder().encode(raw).byteLength > PACKAGE_LIMIT
  )
    fail('Пакет больше 16 МБ');
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    fail('Некорректный JSON пакета');
  }
  if (
    !exactKeys(p, ['schema', 'rubric', 'rubric_sha256', 'files']) ||
    p.schema !== 'reverse-lab-assignment-package-1' ||
    !exactKeys(p.files, ['mesh', 'ref'])
  )
    fail('Неизвестный формат пакета задания');
  const c = normalizeCriteria(p.rubric);
  if (JSON.stringify(c) !== JSON.stringify(p.rubric) || (await criteriaFingerprint(c)) !== p.rubric_sha256)
    fail('Конфигурация или хеш задания не совпадают');
  const spec = packageSpec(c),
    out = { config: c, sha: p.rubric_sha256, files: {} };
  for (const kind of ['mesh', 'ref']) {
    const s = spec[kind],
      f = p.files[kind];
    if (!s) {
      if (f !== null) fail('Файл не предусмотрен заданием');
      continue;
    }
    if (
      !exactKeys(f, ['name', 'sha256', 'mm_per_unit', 'bytes', 'data']) ||
      f.sha256 !== s.hash ||
      f.mm_per_unit !== s.scale ||
      !Number.isInteger(f.bytes) ||
      f.bytes < 1 ||
      f.bytes > s.limit ||
      !(kind === 'mesh'
        ? ['reference.stl', 'reference.step'].includes(f.name)
        : ['control.csv', 'control.ply'].includes(f.name))
    )
      fail('Метаданные эталона не совпадают с заданием');
    const buffer = packageDecode(f.data, s.limit);
    if (buffer.byteLength !== f.bytes || (await packageHash(buffer)) !== s.hash)
      fail('Файл повреждён или заменён: ' + kind);
    verifyPackageGeometry(buffer, f.name, s.scale, kind, c.surface_sites);
    out.files[kind] = { name: f.name, buffer, scale: s.scale };
  }
  return out;
}

// Topology of the supplied triangle soup, without geometric repair.
// Exact welding in RAW input coordinates, not rounded/scaled coordinates.
export function diagnoseSTL(mesh) {
  if (!Array.isArray(mesh) || !mesh.length || mesh.length > MAX_TRI)
    fail('Требуется 1–100 000 треугольников');
  const ids = new Map(),
    vertices = [],
    seen = new Map(),
    edges = new Map(),
    links = [],
    valid = [],
    parent = [],
    firstFace = [],
    pointParent = [],
    bits = new DataView(new ArrayBuffer(8));
  const evidence = {
    duplicate_faces: [],
    degenerate_faces: [],
    ill_conditioned_faces: [],
    boundary_edges: [],
    nonmanifold_edges: [],
    orientation_conflicts: [],
    nonmanifold_vertices: [],
  };
  const sample = (k, v) => {
    if (evidence[k].length < 20) evidence[k].push(v);
  };
  function vertex(t, i) {
    let p = t.slice(i, i + 3);
    p.forEach(coord);
    let key = p.join(',');
    if (!ids.has(key)) {
      ids.set(key, vertices.length);
      vertices.push(p);
      links.push([]);
    }
    return ids.get(key);
  }
  function root(p, x) {
    while (p[x] >= 0) {
      if (p[p[x]] >= 0) p[x] = p[p[x]];
      x = p[x];
    }
    return x;
  }
  function join(p, a, b) {
    a = root(p, a);
    b = root(p, b);
    if (a === b) return;
    if (p[a] > p[b]) [a, b] = [b, a];
    p[a] += p[b];
    p[b] = a;
  }
  function dyadic(x) {
    bits.setFloat64(0, x);
    let b = bits.getBigUint64(0),
      e = Number((b >> 52n) & 2047n),
      m = (b & ((1n << 52n) - 1n)) | (e ? 1n << 52n : 0n);
    return [b >> 63n ? -m : m, e ? e - 1075 : -1074];
  }
  function dif(a, b, c) {
    if (a === b && a === c) return [0n, 0n];
    if ([a, b, c].every(Number.isSafeInteger)) return [BigInt(b) - BigInt(a), BigInt(c) - BigInt(a)];
    let p = [a, b, c].map(dyadic),
      e = Math.min(...p.filter(([m]) => m !== 0n).map((x) => x[1]));
    let [x, y, z] = p.map(([m, k]) => (m === 0n ? 0n : m << BigInt(k - e)));
    return [y - x, z - x];
  }
  function collinear(a, b, c) {
    let [ux, vx] = dif(a[0], b[0], c[0]),
      [uy, vy] = dif(a[1], b[1], c[1]),
      [uz, vz] = dif(a[2], b[2], c[2]);
    return ux * vy === uy * vx && ux * vz === uz * vx && uy * vz === uz * vy;
  }
  let duplicate = 0,
    degenerate = 0,
    ill = 0;
  for (let i = 0; i < mesh.length; i++) {
    const t = mesh[i];
    if (!Array.isArray(t) || t.length !== 9) fail('Некорректный треугольник');
    let a = vertex(t, 0),
      b = vertex(t, 3),
      c = vertex(t, 6),
      key = [a, b, c].sort((x, y) => x - y).join(','),
      prev = seen.get(key);
    let bad = prev
      ? prev.bad
      : a === b || b === c || a === c || collinear(vertices[a], vertices[b], vertices[c]);
    if (bad) {
      degenerate++;
      sample('degenerate_faces', i + 1);
    } else {
      try {
        triangle(t);
      } catch {
        ill++;
        sample('ill_conditioned_faces', i + 1);
      }
    }
    if (prev) {
      duplicate++;
      sample('duplicate_faces', [prev.i + 1, i + 1]);
      continue;
    }
    seen.set(key, { i, bad });
    if (bad) continue;
    const f = valid.length;
    valid.push(i);
    parent.push(-1);
    pointParent.push(-1);
    for (const [x, y, z] of [
      [a, b, c],
      [b, c, a],
      [c, a, b],
    ]) {
      links[x].push([y, z]);
      if (firstFace[x] !== undefined) join(pointParent, f, firstFace[x]);
      else firstFace[x] = f;
      const lo = Math.min(x, y),
        hi = Math.max(x, y),
        k = lo + ',' + hi;
      let e = edges.get(k);
      if (!e) {
        e = { lo, hi, count: 0, forward: 0, face: f };
        edges.set(k, e);
      } else join(parent, f, e.face);
      e.count++;
      if (x === lo) e.forward++;
    }
  }
  let boundary = 0,
    nonmanifold = 0,
    orientation = 0,
    vertexBad = 0,
    active = 0;
  for (const e of edges.values()) {
    const example = () => [vertices[e.lo], vertices[e.hi]];
    if (e.count === 1) {
      boundary++;
      sample('boundary_edges', example());
    } else if (e.count > 2) {
      nonmanifold++;
      sample('nonmanifold_edges', example());
    } else if (e.forward === 0 || e.forward === 2) {
      orientation++;
      sample('orientation_conflicts', example());
    }
  }
  for (let i = 0; i < links.length; i++) {
    if (!links[i].length) continue;
    active++;
    const adj = new Map();
    for (const [a, b] of links[i]) {
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a).push(b);
      adj.get(b).push(a);
    }
    let ones = 0,
      bad = false;
    for (const ns of adj.values()) {
      if (ns.length === 1) ones++;
      else if (ns.length !== 2) bad = true;
    }
    if (ones !== 0 && ones !== 2) bad = true;
    const stack = [adj.keys().next().value],
      visited = new Set(stack);
    while (stack.length) {
      for (const x of adj.get(stack.pop()))
        if (!visited.has(x)) {
          visited.add(x);
          stack.push(x);
        }
    }
    if (visited.size !== adj.size) bad = true;
    if (bad) {
      vertexBad++;
      sample('nonmanifold_vertices', vertices[i]);
    }
  }
  const components = (p) => p.reduce((n, x) => n + (x < 0 ? 1 : 0), 0);
  return {
    schema: 'reverse-lab-stl-diagnostic-1',
    method:
      'exact raw-coordinate weld; unoriented duplicate/degenerate removal before incidence; binary64 exact collinearity',
    triangles: mesh.length,
    unique_valid_faces: valid.length,
    unique_vertices: vertices.length,
    active_vertices: active,
    edges: edges.size,
    duplicate_faces: duplicate,
    degenerate_faces: degenerate,
    ill_conditioned_faces_raw: ill,
    boundary_edges: boundary,
    nonmanifold_edges: nonmanifold,
    orientation_conflicts: orientation,
    nonmanifold_vertices: vertexBad,
    edge_components: components(parent),
    vertex_components: components(pointParent),
    closed_oriented_edge_and_link_conditions:
      !!valid.length && !duplicate && !degenerate && !boundary && !nonmanifold && !orientation && !vertexBad,
    example_indices_one_based: true,
    examples_raw_coordinates: evidence,
    solid_validity: 'UNKNOWN',
    self_intersections: 'NOT_TESTED',
  };
}

// Surface sampling is not a measurement, a completeness proof or continuous Hausdorff.
export function surfaceSamples(mesh, count = 4096) {
  if (
    !Array.isArray(mesh) ||
    !mesh.length ||
    mesh.length > MAX_TRI ||
    !Number.isInteger(count) ||
    count < 10 ||
    count > 5000
  )
    fail('Выборка STL: 10–5000 точек, до 100 000 граней');
  let area = 0,
    cum = [];
  for (const f of mesh) {
    const t = triangle(f),
      a = 0.5 * Math.sqrt(t.nn);
    if (!Number.isFinite(a) || a <= 0) fail('Недопустимая площадь грани');
    area += a;
    cum.push(area);
  }
  if (!Number.isFinite(area) || area <= 0) fail('Недопустимая площадь STL');
  let out = new Float64Array(count * 3),
    facets = new Set(),
    j = 0;
  for (let i = 0; i < count; i++) {
    const p = (i + 0.5) * (area / count);
    while (j < cum.length - 1 && cum[j] < p) j++;
    facets.add(j);
    const a = mesh[j],
      h = Math.sqrt(((i + 0.5) * 0.6180339887498949) % 1),
      g = ((i + 0.5) * 0.7548776662466927) % 1,
      w = [1 - h, h * (1 - g), h * g];
    for (let k = 0; k < 3; k++) out[i * 3 + k] = meshCoord(w[0] * a[k] + w[1] * a[k + 3] + w[2] * a[k + 6]);
  }
  return {
    points: out,
    count,
    area_mm2: area,
    sampled_facets: facets.size,
    total_facets: mesh.length,
    method: 'deterministic equal-area CDF strata, low-discrepancy barycentric samples',
  };
}
function surfaceTopologyOK(t) {
  return !t.duplicate_faces && !t.degenerate_faces;
}
// These sites are points in the CAD frame, independent of the two surface
// samples. Preserve row numbers and duplicates for traceability to the input.
function checkSiteCount(points) {
  if (points.length / 3 > MAX_SURFACE_SITES)
    fail('Для проверки двух STL укажите не более ' + MAX_SURFACE_SITES + ' контрольных точек');
}
function readSurfaceSites(v) {
  checkSiteRadius(v.radius);
  const points = parseScan(v.ref, v.refName);
  checkSiteCount(points);
  const mm = scaledPoints(points, v.refScale);
  return Array.from({ length: mm.length / 3 }, (_, i) => [0, 1, 2].map((k) => meshCoord(mm[3 * i + k])));
}
function describeSurfaceSites(sites, toSource, toReference, tol, radius) {
  const result = {
    method: 'unsigned point-to-triangle distances at supplied CAD coordinates',
    count: sites.length,
    within: 0,
    outside: 0,
    off_reference: 0,
    threshold_mm: tol,
    reference_radius_mm: radius,
    rows: [],
    physical_visibility: 'UNKNOWN',
    contributes_to_score: false,
    region_conformity: 'UNKNOWN',
  };
  for (let i = 0; i < sites.length; i++) {
    const source_mm = toSource[i],
      reference_mm = toReference[i];
    const status = reference_mm > radius ? 'off_reference' : source_mm <= tol ? 'within' : 'outside';
    result[status]++;
    result.rows.push({ id: i + 1, xyz: sites[i], source_mm, reference_mm, status });
  }
  return result;
}
// File identity is separate from mesh equivalence. Ignore STL headers,
// winding, normal vectors and facet order. This signal only requests review.
async function meshSignature(mesh) {
  function compare(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  }
  const facets = mesh
    .map((t) => [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)].sort(compare).flat())
    .sort(compare);
  const bytes = new DataView(new ArrayBuffer(facets.length * 72));
  for (let i = 0; i < facets.length; i++)
    for (let j = 0; j < 9; j++) bytes.setFloat64((i * 9 + j) * 8, facets[i][j] || 0, true);
  return packageHash(bytes.buffer);
}
export async function analyzeSurfaceSubmission(v) {
  if (![1, 10, 1000].includes(v.scale) || (v.mesh && ![1, 10, 1000].includes(v.meshScale)))
    fail('Для STL укажите единицы исходной и эталонной поверхности');
  if (v.mesh && !v.aligned && !v.registration && !v.icp && !v.datums && !v.prepareDatums)
    fail('Подтвердите совмещение координатных систем');
  checkRegistrationChoice(v);
  const raw = parseSTL(v.scan, v.scale),
    target = v.mesh ? parseSTL(v.mesh, v.meshScale) : null,
    srcTopo = diagnoseSTL(raw),
    tgtTopo = target ? diagnoseSTL(target) : null;
  if (!surfaceTopologyOK(srcTopo) || (tgtTopo && !surfaceTopologyOK(tgtTopo)))
    fail('STL содержит повторные или вырожденные грани. Для диагностики откройте его как эталон CAD.');
  const sha = async (buf) => (buf ? packageHash(buf) : null),
    scaleMesh = (m, s) => m.map((t) => t.map((x) => meshCoord(x * s)));
  let src = scaleMesh(raw, v.scale),
    tgt = target ? scaleMesh(target, v.meshScale) : null,
    reg = null,
    blocked = false;
  const geometrySignature = v.compareGeometry ? await meshSignature(src) : null;
  const targetSignature = v.compareGeometry && tgt ? await meshSignature(tgt) : null;
  for (const t of src) triangle(t);
  if (tgt) for (const t of tgt) triangle(t);
  if (v.prepareDatums) {
    // Surface selection only. No unaligned distances, ranking or provisional scores.
    return { datum_preview:true, map_geometry:[src,tgt].map(m=>{
      const packed = new Float64Array(m.length*9);
      for(let i=0;i<m.length;i++) packed.set(m[i],9*i);
      return packed;
    }) };
  }
  if (v.datums || v.registration || v.icp) {
    reg = v.datums ? fitDatums(src,tgt,v.datums) :
      v.icp ? fitICP(src, tgt, 1, 1, v.tol) : fitLandmarks(parseLandmarks(v.registration), v.regTol);
    blocked = reg.report.status !== 'OK';
    if (!blocked)
      src = src.map((t) =>
        [...reg.apply(t.slice(0, 3)), ...reg.apply(t.slice(3, 6)), ...reg.apply(t.slice(6, 9))].map(meshCoord)
      );
  }
  const count = SURFACE_COUNT,
    A = surfaceSamples(src, count),
    B = tgt && !blocked ? surfaceSamples(tgt, count) : null;
  const sites = B && v.ref ? readSurfaceSites(v) : null;
  const forward = { samples: [], sites },
    backward = { samples: [], sites };
  const r = analyzePoints(A.points, B ? tgt : null, 1, 1, v.tol, forward);
  const reverse = B ? analyzePoints(B.points, src, 1, 1, v.tol, backward) : null;
  const controls = sites
    ? describeSurfaceSites(sites, backward.siteDistances, forward.siteDistances, v.tol, v.radius)
    : null;
  // Use true vertex bbox rather than sample bbox for geometry extents.
  let lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const t of src)
    for (let j = 0; j < 9; j++) {
      let k = j % 3;
      lo[k] = Math.min(lo[k], t[j]);
      hi[k] = Math.max(hi[k], t[j]);
    }
  r.minimum = lo;
  r.maximum = hi;
  r.span = hi.map((x, i) => x - lo[i]);
  const desc = ({ points, ...meta }) => meta;
  r.schema = 'reverse-lab-surface-comparison-1';
  r.scan_representation = 'stl_sampled_surface';
  r.point_count = null;
  r.duplicate_count = null;
  r.sample_count = count;
  r.cad = target?.cad;
  r.work_cad = raw.cad;
  if (!blocked) r.measurements = measureFeatures(src, tgt, v.tol);
  if (B) {
    if (v.includeMap)
      r.map_geometry = [src, tgt].map((m) => {
        const packed = new Float64Array(m.length * 9);
        for (let i = 0; i < m.length; i++) packed.set(m[i], 9 * i);
        return packed;
      });
  }
  if (geometrySignature) {
    r.mesh_signature = geometrySignature;
    r.same_mesh_as_reference = geometrySignature === targetSignature;
  }
  r.source_topology = srcTopo;
  r.mesh_topology = tgtTopo;
  r.surface_comparison = {
    method_id: SURFACE_METHOD,
    method: 'bidirectional sampled distance between tessellated surfaces; unsigned',
    sample_count_per_direction: count,
    source_sampling: desc(A),
    reference_sampling: B ? desc(B) : null,
    source_to_reference: r.comparison,
    reference_to_source: reverse?.comparison ?? null,
    source_samples: forward.samples,
    reference_samples: backward.samples,
    sample_columns: ['x_mm', 'y_mm', 'z_mm', 'distance_mm'],
    control_sites: controls,
    continuous_hausdorff: 'NOT_ESTABLISHED',
    critical_region_evidence: 'NOT_EVALUATED',
    physical_visibility: 'UNKNOWN',
    cad_tessellation_error: 'UNKNOWN',
    bounds: 'No covering-radius or numerical certification; sampled statistics are not conformance bounds.',
  };
  if (r.comparison) r.comparison = { ...r.comparison, method: 'sampled_surface_to_reference_BVH' };
  r.registration = reg?.report ?? null;
  r.source = {
    type: v.surfaceDemo ? 'synthetic_surface_example' : 'user_file',
    scan_representation: raw.cad
      ? 'STEP B-rep tessellation, deterministic samples; not raw scan measurements'
      : 'STL reconstructed surface, deterministic samples; not raw scan measurements',
    scan_sha256: await sha(v.scan),
    mesh_sha256: await sha(v.mesh),
    reference_sha256: await sha(v.ref),
    registration_sha256: await sha(v.registration),
    scan_mm_per_unit: v.scale,
    mesh_mm_per_unit: tgt ? v.meshScale : null,
    reference_mm_per_unit: v.ref ? v.refScale : null,
    reference_independence: 'not_verified',
    reference_sites_status: controls
      ? 'POINT_DISTANCES_ONLY'
      : v.ref
        ? 'NOT_EVALUATED_FOR_MESH'
        : 'NOT_SUPPLIED',
    prealignment_status: v.datums ? 'datum_planes_requires_review' : v.icp
      ? blocked
        ? 'icp_blocked'
        : 'icp_requires_review'
      : reg
        ? blocked
          ? 'landmark_diagnostic_blocked'
          : 'landmark_diagnostic_within_threshold'
        : tgt
          ? 'declared_by_user_not_verified'
          : 'not_required',
    geometry_comparison_blocked: blocked,
  };
  if (
    !v.registration &&
    v.aligned &&
    v.scale === 1 &&
    v.meshScale === 1 &&
    r.source.scan_sha256 === '36aacc4dbcc813b6821004b2cdca6600073ae4cfe239159b9b6b0399827f1b4a' &&
    r.source.mesh_sha256 === 'bc0881ba4d7fe0e907d6476b3dcab133e74f12261f5c564e17d94f675b9c685c'
  ) {
    r.source.type = 'public_benchmark';
    r.source.dataset = 'T-LESS, object 19, reconstructed surface';
    r.source.dataset_url = 'https://cmp.felk.cvut.cz/t-less/';
    r.source.license = 'CC BY 4.0';
    r.source.prealignment_status = 'published model frames; physical registration not verified';
  }
  return r;
}
// Public synthetic demonstration, no external or private data. Source left half, reference whole plane.
export async function surfaceDemo() {
  const stl = (mesh) => {
    let b = new ArrayBuffer(84 + 50 * mesh.length),
      d = new DataView(b);
    d.setUint32(80, mesh.length, true);
    mesh.forEach((t, i) => t.forEach((x, j) => d.setFloat32(84 + 50 * i + 12 + 4 * j, x, true)));
    return b;
  };
  const src = [
      [0, 0, 0, 20, 0, 0, 20, 20, 0],
      [0, 0, 0, 20, 20, 0, 0, 20, 0],
    ],
    tgt = [
      [0, 0, 0, 40, 0, 0, 40, 20, 0],
      [0, 0, 0, 40, 20, 0, 0, 20, 0],
    ];
  return analyzeSurfaceSubmission({
    scan: stl(src),
    scanName: 'synthetic-source.stl',
    mesh: stl(tgt),
    scale: 1,
    meshScale: 1,
    tol: 1,
    aligned: true,
    surfaceDemo: true,
    includeMap: true,
  });
}
