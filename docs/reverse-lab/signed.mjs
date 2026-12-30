import { triangle, buildTriangleBVH } from './core.mjs?v=230';

// Distances are inherited, without rounding or resampling, from source_samples.
// Classify only the side of a single closed reference shell. A deliberately
// conservative rejection is preferable to showing a misleading sign.
export function signedRefIssue(topology) {
  if (!topology) return 'Нет диагностики эталона CAD.';
  if (topology.boundary_edges)
    return 'В эталоне CAD открытых рёбер — ' + topology.boundary_edges + '. Нужна замкнутая поверхность.';
  if (topology.orientation_conflicts)
    return 'В эталоне CAD есть грани с несогласованным обходом. Исправьте их ориентацию.';
  if (!topology.closed_oriented_edge_and_link_conditions || topology.ill_conditioned_faces_raw)
    return 'Проверьте рёбра, вершины и качество треугольников эталона CAD.';
  if (topology.edge_components !== 1 || topology.vertex_components !== 1)
    return 'Для определения знака нужен один связный замкнутый эталон CAD.';
  if (topology.solid_validity === 'INVALID' || topology.self_intersections === true)
    return 'В эталоне CAD отмечены ошибки твердого тела.';
  return '';
}

export function classifySigned(cad, samples, topology, progress = () => {}) {
  const issue = signedRefIssue(topology);
  if (issue) return { status: 'BLOCKED', reason: issue };
  if (
    !cad ||
    cad.length !== topology.triangles * 9 ||
    !cad.length ||
    cad.length > 900000 ||
    !Array.isArray(samples) ||
    !samples.length ||
    samples.length > 5000
  )
    throw Error('Размер геометрии или выборки не совпадает с отчётом.');
  const faces = [];
  for (let i = 0; i < cad.length; i += 9) {
    const coords = Array.from(cad.subarray(i, i + 9));
    if (!coords.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6)) throw Error('Некорректная геометрия CAD.');
    const f = triangle(coords);
    f.index = i / 9;
    f.verts = [f.a, f.b, f.c];
    f.lo = f.a.map((x, j) => Math.min(x, f.b[j], f.c[j]));
    f.hi = f.a.map((x, j) => Math.max(x, f.b[j], f.c[j]));
    f.length = Math.sqrt(f.nn);
    faces.push(f);
  }
  const bvh = buildTriangleBVH(faces);
  const extent = Math.max(1, ...bvh.lo.map(Math.abs), ...bvh.hi.map(Math.abs));
  const eps = extent * 512 * Number.EPSILON;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const equal = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const plane = (p, f) => dot(sub(p, f.a), f.n) / f.length;
  function side(a, b, p, n) {
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2];
    const px = p[0] - a[0],
      py = p[1] - a[1],
      pz = p[2] - a[2];
    return (
      ((y * pz - z * py) * n[0] + (z * px - x * pz) * n[1] + (x * py - y * px) * n[2]) /
      Math.sqrt(x * x + y * y + z * z)
    );
  }
  function inFace(f, p) {
    return Math.min(side(f.a, f.b, p, f.n), side(f.b, f.c, p, f.n), side(f.c, f.a, p, f.n)) / f.length;
  }
  function segmentHits(a, b, f) {
    const ha = plane(a, f),
      hb = plane(b, f);
    if (Math.min(ha, hb) > eps || Math.max(ha, hb) < -eps) return false;
    if (Math.abs(ha) <= eps && Math.abs(hb) <= eps) {
      // Clip the coplanar segment to the three oriented half-planes.
      let lo = 0,
        hi = 1;
      for (let j = 0; j < 3; j++) {
        const s = f.verts[j],
          t = f.verts[(j + 1) % 3];
        const d0 = side(s, t, a, f.n) / f.length + eps,
          d1 = side(s, t, b, f.n) / f.length + eps;
        if (d0 < 0 && d1 < 0) return false;
        if (d0 < 0) lo = Math.max(lo, d0 / (d0 - d1));
        if (d1 < 0) hi = Math.min(hi, d0 / (d0 - d1));
      }
      return lo <= hi;
    }
    const t = Math.max(0, Math.min(1, ha / (ha - hb)));
    return (
      inFace(
        f,
        a.map((x, k) => x + t * (b[k] - x))
      ) >= -eps
    );
  }
  function intersects(f, g) {
    const free = f.verts.filter((a) => !g.verts.some((b) => equal(a, b)));
    if (!free.length) return true;
    const other = g.verts.filter((a) => !f.verts.some((b) => equal(a, b)));
    if (free.length === 1) {
      // A shared edge is legal. Coplanar overlap on the same side is not.
      if (Math.abs(plane(other[0], f)) > eps) return false;
      const [a, b] = f.verts.filter((p) => p !== free[0]);
      return side(a, b, free[0], f.n) * side(a, b, other[0], f.n) >= 0;
    }
    // With a shared vertex an additional intersection has an endpoint
    // on at least one of the opposite edges.
    for (let i = 0; i < (free.length === 2 ? 1 : 3); i++) {
      if (segmentHits(free[i], free[(i + 1) % 3], g) || segmentHits(other[i], other[(i + 1) % 3], f)) return true;
    }
    return false;
  }
  function disjoint(a, b) {
    for (let i = 0; i < 3; i++) if (a.lo[i] > b.hi[i] || a.hi[i] < b.lo[i]) return true;
    return false;
  }
  let steps = 0,
    pairs = 0;
  // AABB broad phase and explicit non-adjacent contact checks. This is a
  // binary64 diagnostic, not a certificate of solid validity.
  for (const f of faces) {
    const stack = [bvh];
    while (stack.length) {
      if (++steps > 25000000 || pairs > 3000000) throw Error('Слишком много близких граней. Знак не определён.');
      const node = stack.pop();
      if (disjoint(node, f)) continue;
      if (!node.ts) {
        stack.push(node.left, node.right);
        continue;
      }
      for (const g of node.ts) {
        if (f.index >= g.index || disjoint(f, g)) continue;
        pairs++;
        if (intersects(f, g))
          return {
            status: 'BLOCKED',
            reason:
              'Возможное самопересечение или касание граней CAD №' +
              (f.index + 1) +
              ' и №' +
              (g.index + 1) +
              '. Проверьте эталон.',
          };
      }
    }
  }
  const directions = [
    [1, 0.3761541, 0.5836103],
    [-0.4294171, 1, -0.6321253],
    [0.1738013, -0.4928361, 1],
    [-1, 0.7316157, -0.1714431],
    [0.8231133, -1, 0.2911867],
    [-0.6111151, -0.1580171, -1],
    [0.5192641, 1, 0.7526913],
  ];
  let cost = 0;
  function ray(p, d) {
    const stack = [bvh],
      hits = [];
    while (stack.length) {
      if (++cost > 40000000) throw Error('Превышена сложность классификации. Знак не определён.');
      const node = stack.pop();
      let lo = 0,
        hi = Infinity;
      for (let k = 0; k < 3; k++) {
        const a = (node.lo[k] - eps - p[k]) / d[k],
          b = (node.hi[k] + eps - p[k]) / d[k];
        lo = Math.max(lo, Math.min(a, b));
        hi = Math.min(hi, Math.max(a, b));
      }
      if (lo > hi) continue;
      if (!node.ts) {
        stack.push(node.left, node.right);
        continue;
      }
      for (const f of node.ts) {
        const den = dot(f.n, d) / f.length;
        const h = -plane(p, f);
        if (Math.abs(den) < 1e-10) {
          if (Math.abs(h) <= eps + Math.abs(den) * hi) return null;
          continue;
        }
        const t = h / den;
        if (t < lo - eps || t > hi + eps) continue;
        const a = inFace(f, [p[0] + t * d[0], p[1] + t * d[1], p[2] + t * d[2]]);
        if (a < -eps) continue;
        if (a <= eps || t <= eps) return null;
        hits.push([t, den]);
      }
    }
    hits.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < hits.length; i++) {
      if (hits[i][0] - hits[i - 1][0] <= eps || hits[i][1] * hits[i - 1][1] > 0) return null;
    }
    return hits.length % 2 ? -1 : 1;
  }
  const values = [],
    counts = { positive: 0, negative: 0, zero: 0, near: 0, ambiguous: 0 };
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i],
      dist = p[3];
    if (p.length !== 4 || !p.every(Number.isFinite) || dist < 0)
      throw Error('Некорректные данные точки №' + (i + 1) + '.');
    if (i % 128 === 0) progress(i, samples.length);
    if (dist === 0) {
      counts.zero++;
      values.push(0);
      continue;
    }
    if (dist <= eps) {
      counts.near++;
      values.push(null);
      continue;
    }
    let sign = null,
      agree = 0;
    for (const d of directions) {
      const s = ray(p, d);
      if (s === null) continue;
      if (s !== sign && agree) {
        sign = null;
        break;
      }
      sign = s;
      if (++agree === 3) break;
    }
    if (!sign || agree < 3) {
      values.push(null);
      counts.ambiguous++;
    } else {
      values.push(dist * sign);
      counts[sign === 1 ? 'positive' : 'negative']++;
    }
  }
  progress(samples.length, samples.length);
  return { status: 'OK', method: 'three-agreeing-rays-v1', values, counts, epsilon_mm: eps };
}

export function summarizeSigned(signed, samples, limit, spaced = true) {
  if (!(limit > 0 && Number.isFinite(limit)) || signed.status !== 'OK' || samples.length !== signed.values.length)
    throw Error('Проверьте порог и результаты определения знака.');
  const values = signed.values,
    ranks = [];
  let min = null,
    max = null,
    above = 0,
    below = 0,
    unsignedOutside = 0;
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < values.length; i++) {
    const d = values[i];
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], samples[i][k]);
      hi[k] = Math.max(hi[k], samples[i][k]);
    }
    if (d == null) {
      if (samples[i][3] > limit) unsignedOutside++;
      continue;
    }
    if (d > limit) above++;
    if (d < -limit) below++;
    if (min === null || d < min) min = d;
    if (max === null || d > max) max = d;
    if (d !== 0) ranks.push(i);
  }
  ranks.sort((i, j) => Math.abs(values[j]) - Math.abs(values[i]) || i - j);
  const peaks = [];
  const extent = Math.hypot(...hi.map((x, i) => x - lo[i]));
  const gap = spaced ? extent / 20 : 0;
  for (const i of ranks) {
    const xyz = samples[i].slice(0, 3);
    if (peaks.some((p) => Math.hypot(...p.xyz_mm.map((x, k) => x - xyz[k])) <= gap)) continue;
    peaks.push({ sample: i + 1, xyz_mm: xyz, signed_mm: values[i] });
    if (peaks.length >= 9) break;
  }
  return {
    method: signed.method,
    direction: 'source_to_reference',
    positive: 'outside_reference',
    negative: 'inside_reference',
    threshold_mm: limit,
    contributes_to_score: false,
    counts: signed.counts,
    epsilon_mm: signed.epsilon_mm,
    sample_order: 'surface_comparison.source_samples',
    sample_key: { '+': 'outside', '-': 'inside', 0: 'on_surface', '~': 'near_zero', '?': 'ambiguous' },
    sample_signs: values
      .map((d, i) => (d === null ? (samples[i][3] <= signed.epsilon_mm ? '~' : '?') : d > 0 ? '+' : d < 0 ? '-' : '0'))
      .join(''),
    min_mm: min,
    max_mm: max,
    above,
    below,
    unsigned_outside: unsignedOutside,
    peak_policy: spaced ? 'spaced' : 'largest_absolute',
    min_separation_mm: gap,
    peaks,
  };
}
