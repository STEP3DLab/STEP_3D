// Planar intersections of the full triangulated geometry, in millimetres.
// All dots, bounds and coordinates use the current common reference frame.
export function sectionFrame(plane, normal) {
  const x = [1, 0, 0],
    y = [0, 1, 0],
    z = [0, 0, 1];
  if (plane === 'XY') return { plane, normal: z, u: x, v: y, axes: ['X', 'Y', 'Z'] };
  if (plane === 'XZ') return { plane, normal: y, u: x, v: z, axes: ['X', 'Z', 'Y'] };
  if (plane === 'YZ') return { plane, normal: x, u: y, v: z, axes: ['Y', 'Z', 'X'] };
  const magnitude = normal?.length === 3 ? Math.hypot(...normal) : 0;
  if (plane !== 'UV' || !Number.isFinite(magnitude) || !magnitude || !normal.every(Number.isFinite))
    throw Error('Укажите три числа для ненулевой нормали.');
  const n = Array.from(normal, (v) => v / magnitude);
  const a = Math.abs(n[0]) < 0.9 ? x : y;
  const s = a === x ? n[0] : n[1];
  const horizontal = a.map((v, i) => v - s * n[i]);
  const norm = Math.hypot(...horizontal),
    u = horizontal.map((v) => v / norm);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return { plane, normal: n, u, v, axes: ['U', 'V', 'd'] };
}

export function sectionXYZ(frame, offset, [u, v]) {
  return frame.normal.map((n, i) => n * offset + u * frame.u[i] + v * frame.v[i]);
}

export function sectionRange(geometry, frame) {
  const n = frame.normal;
  let min = Infinity,
    max = -Infinity,
    scale = 0;
  for (const mesh of geometry) {
    if (!mesh?.length || mesh.length % 9) throw Error('Для сечения нужна треугольная сетка.');
    for (let i = 0; i < mesh.length; i += 3) {
      const x = mesh[i],
        y = mesh[i + 1],
        z = mesh[i + 2];
      const d = x * n[0] + y * n[1] + z * n[2];
      scale = Math.max(scale, Math.abs(x), Math.abs(y), Math.abs(z));
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
  }
  if (!Number.isFinite(max - min)) throw Error('Проверьте координаты вершин сетки.');
  return { min, max, scale };
}

// A degree-two graph is not enough: reject self-crossings, overlapping edges
// and touching loops before applying the even/odd rule for nested boundaries.
function sectionArea(nodes, edges, eps, width, height) {
  const bad = { status: 'ambiguous' },
    limit = { status: 'complex' };
  if (nodes.some((p) => p.next.length > 2)) return bad;
  if (nodes.some((p) => p.next.length !== 2)) return { status: 'open' };
  const x = width >= height ? 0 : 1,
    y = 1 - x;
  const ordered = edges
    .map(([a, b]) => ({
      a,
      b,
      lo: Math.min(a[x], b[x]),
      hi: Math.max(a[x], b[x]),
      bottom: Math.min(a[y], b[y]),
      top: Math.max(a[y], b[y]),
    }))
    .sort((a, b) => a.lo - b.lo);
  const orient = (a, b, p) => {
    const u = b[0] - a[0],
      v = b[1] - a[1];
    const value = u * (p[1] - a[1]) - v * (p[0] - a[0]);
    return Math.abs(value) <= eps * (Math.abs(u) + Math.abs(v)) ? 0 : Math.sign(value);
  };
  let budget = 1800000;
  const active = [];
  for (const e of ordered) {
    const { a, b } = e;
    let keep = 0;
    for (const f of active) {
      if (--budget < 0) return limit;
      if (f.hi < e.lo - eps) continue;
      active[keep++] = f;
      if (f.top < e.bottom - eps || f.bottom > e.top + eps) continue;
      const c = f.a,
        d = f.b;
      if (a === c || a === d || b === c || b === d) continue;
      if (orient(a, b, c) * orient(a, b, d) <= 0 && orient(c, d, a) * orient(c, d, b) <= 0) return bad;
    }
    active.length = keep;
    active.push(e);
  }
  const rings = [];
  for (const node of nodes) {
    if (node.seen) continue;
    let prev = null,
      p = node,
      twice = 0;
    const ring = [];
    do {
      if (p.seen) return bad;
      ring.push(p);
      p.seen = true;
      const q = p.next[0] === prev ? p.next[1] : p.next[0];
      if (prev && !orient(prev, p, q) && (prev[0] - p[0]) * (q[0] - p[0]) + (prev[1] - p[1]) * (q[1] - p[1]) > 0)
        return bad;
      twice += (p[0] - node[0]) * (q[1] - node[1]) - (p[1] - node[1]) * (q[0] - node[0]);
      prev = p;
      p = q;
    } while (p !== node);
    if (
      !orient(prev, node, ring[1]) &&
      (prev[0] - node[0]) * (ring[1][0] - node[0]) + (prev[1] - node[1]) * (ring[1][1] - node[1]) > 0
    )
      return bad;
    if (ring.length < 3 || Math.abs(twice) <= eps * eps) return bad;
    rings.push({ ring, area: Math.abs(twice) * 0.5 });
  }
  let area = 0,
    holes = 0;
  for (const loop of rings) {
    const [px, py] = loop.ring[0];
    let hole = false;
    for (const other of rings) {
      if (--budget < 0) return limit;
      if (loop === other || loop.area >= other.area) continue;
      let a = other.ring.at(-1);
      for (const b of other.ring) {
        if (--budget < 0) return limit;
        if (a[1] > py !== b[1] > py && px < a[0] + ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1])) hole = !hole;
        a = b;
      }
    }
    area += hole ? -loop.area : loop.area;
    if (hole) holes++;
  }
  if (area <= eps * (width + height)) return bad;
  return { status: 'closed', area_mm2: area, loops: rings.length, holes };
}

export function sliceSection(mesh, frame, offset, span = sectionRange([mesh], frame)) {
  if (!Number.isFinite(offset)) throw Error('Координата сечения должна быть числом.');
  // Machine precision join only. The acceptance tolerance must not bridge cracks.
  const eps = Math.max(1e-14, 128 * Number.EPSILON * Math.max(span.scale, Math.abs(offset)));
  const { normal: n, u, v } = frame,
    nodes = [],
    cells = new Map(),
    edges = new Map();
  let flat = 0,
    ambiguous = false;
  const vertex = (x, y, z) => {
    const a = x * u[0] + y * u[1] + z * u[2],
      b = x * v[0] + y * v[1] + z * v[2];
    const i = Math.floor(a / eps),
      j = Math.floor(b / eps);
    for (let k = i - 1; k <= i + 1; k++)
      for (let l = j - 1; l <= j + 1; l++) {
        const point = cells.get(k + ',' + l);
        if (point && Math.abs(point[0] - a) <= eps && Math.abs(point[1] - b) <= eps) return point;
      }
    const p = [a, b];
    p.id = nodes.length;
    p.next = [];
    nodes.push(p);
    cells.set(i + ',' + j, p);
    return p;
  };
  const at = (i) => vertex(mesh[i], mesh[i + 1], mesh[i + 2]);
  const dist = (i) => {
    const d = mesh[i] * n[0] + mesh[i + 1] * n[1] + mesh[i + 2] * n[2] - offset;
    return Math.abs(d) <= eps ? 0 : d;
  };
  const cut = (a, b, left, right) => {
    // Use identical interpolation on either winding of a shared edge.
    if (left > 0) {
      [a, b] = [b, a];
      [left, right] = [right, left];
    }
    const t = left / (left - right),
      s = 1 - t;
    return vertex(mesh[a] * s + mesh[b] * t, mesh[a + 1] * s + mesh[b + 1] * t, mesh[a + 2] * s + mesh[b + 2] * t);
  };
  function edge(a, b, mode, third) {
    if (a === b) {
      ambiguous = true;
      return;
    }
    if (a.id > b.id) [a, b] = [b, a];
    const k = a.id + ':' + b.id;
    let e = edges.get(k);
    if (!e) {
      e = { a, b, crossing: 0, flat: 0, side: 0, plus: 0, minus: 0 };
      edges.set(k, e);
    }
    if (mode === 'flat') {
      e.flat++;
      const sign = Math.sign((b[0] - a[0]) * (third[1] - a[1]) - (b[1] - a[1]) * (third[0] - a[0]));
      if (!sign) ambiguous = true;
      e.side += sign;
    } else if (mode === 'edge') e[third > 0 ? 'plus' : 'minus']++;
    else e.crossing++;
  }
  for (let i = 0; i < mesh.length; i += 9) {
    const a = dist(i),
      b = dist(i + 3),
      c = dist(i + 6);
    if ((a > 0 && b > 0 && c > 0) || (a < 0 && b < 0 && c < 0)) continue;
    if (!a && !b && !c) {
      const p = at(i),
        q = at(i + 3),
        r = at(i + 6);
      flat++;
      edge(p, q, 'flat', r);
      edge(q, r, 'flat', p);
      edge(r, p, 'flat', q);
      continue;
    }
    const ds = [a, b, c],
      hits = [];
    for (let j = 0; j < 3; j++) {
      const k = (j + 1) % 3,
        l = (j + 2) % 3,
        s = i + 3 * j,
        t = i + 3 * k;
      if (!ds[j] && !ds[k]) {
        edge(at(s), at(t), 'edge', ds[l]);
        hits.length = 0;
        break;
      }
      if (!ds[j]) hits.push(at(s));
      else if (ds[j] * ds[k] < 0) hits.push(cut(s, t, ds[j], ds[k]));
    }
    if (hits.length === 2) edge(hits[0], hits[1]);
    else if (hits.length === 1) hits[0].touch = true;
  }
  let tangent = false;
  const graph = [],
    lines = [];
  let length = 0;
  for (const { a, b, crossing, flat: f, side, plus, minus } of edges.values()) {
    if (f === 2 && !side && !crossing && !plus && !minus) continue; // interior triangulation seam
    if (crossing > 1 || (crossing && f + plus + minus) || f > 1 || f + plus + minus > 2) ambiguous = true;
    if (!f && (plus === 2 || minus === 2)) tangent = true;
    a.next.push(b);
    b.next.push(a);
    graph.push([a, b]);
    length += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  const points = [],
    used = [];
  let lo = [Infinity, Infinity],
    hi = [-Infinity, -Infinity];
  for (const p of nodes) {
    if (p.next.length) used.push(p);
    else if (p.touch) points.push(p.slice());
    else continue;
    for (let k = 0; k < 2; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  }
  const any = graph.length || points.length,
    sizes = any ? hi.map((x, i) => x - lo[i]) : [null, null];
  let shape = { status: any ? 'touch' : 'empty' };
  if (ambiguous) shape = { status: 'ambiguous' };
  else if (graph.length && !tangent) {
    shape = sectionArea(used, graph, eps, ...sizes);
    if (flat && shape.status === 'closed') shape.status = 'coplanar';
  }
  for (const [a, b] of graph) lines.push([a.slice(), b.slice()]);
  const stats = {
    segments: lines.length,
    contacts: points.length,
    coplanar_faces: flat,
    start_uv_mm: any ? lo : null,
    end_uv_mm: any ? hi : null,
    span_mm: sizes,
    length_mm: length,
    open_vertices: used.filter((p) => p.next.length === 1).length,
    loops: null,
    holes: null,
    area_mm2: null,
    join_epsilon_mm: eps,
    ...shape,
  };
  return { stats, lines, points };
}

// Closest point on a visible segment, not the nearest polygon vertex.
export function sectionSnap(cut, [x, y], reach = Infinity) {
  let nearest = null,
    best = reach;
  function consider(u, v) {
    const d = Math.hypot(x - u, y - v);
    if (d <= best) {
      nearest = [u, v];
      best = d;
    }
  }
  for (const [a, b] of cut.lines) {
    const du = b[0] - a[0],
      dv = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * du + (y - a[1]) * dv) / (du * du + dv * dv)));
    consider(a[0] + du * t, a[1] + dv * t);
  }
  for (const p of cut.points) consider(p[0], p[1]);
  return nearest && { uv: nearest, dist: best };
}
