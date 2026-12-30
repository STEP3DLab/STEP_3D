// Plane constraints on connected tessellated surfaces. All coordinates in mm.
// Identifiers are facet indices, NOT UI ranks. Rigid transforms preserve indices.
const datumMath = (() => {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
  const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const length = (a) => Math.hypot(...a);
  const unit = (a) => scale(a, 1 / length(a));
  const angle = (a, b) => (Math.atan2(length(cross(a, b)), dot(a, b)) * 180) / Math.PI;
  const det = (a, b, c) => dot(a, cross(b, c));
  const frame = ([a, b]) => {
    const y = unit(cross(a.normal, b.normal));
    return [cross(y, a.normal), y, a.normal];
  };
  const rotate = (p, from, to) =>
    add(add(scale(to[0], dot(p, from[0])), to[1], dot(p, from[1])), to[2], dot(p, from[2]));
  const valid = (p) => p?.length === 3 && p.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6);
  return { sub, add, scale, dot, cross, length, unit, angle, det, frame, rotate, valid };
})();

export function datumSurfaces(mesh) {
  const { sub, add, dot, cross, length, unit, scale, valid } = datumMath;
  const packed = ArrayBuffer.isView(mesh);
  const size = packed ? mesh.length / 9 : mesh?.length;
  if (!Number.isInteger(size) || size < 1 || size > 100000)
    throw Error('Для поиска баз нужна сетка до 100 000 треугольников.');
  const vertices = [],
    seen = new Map(),
    edges = new Map(),
    adj = new Int32Array(3 * size).fill(-1);
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const vertex = (t, k) => {
    const x = t[k],
      y = t[k + 1],
      z = t[k + 2];
    const key = x + ',' + y + ',' + z;
    const i = seen.get(key);
    if (i !== undefined) return i;
    const p = [x, y, z];
    if (!valid(p)) throw Error('Координаты базы должны быть в пределах ±1 000 000 мм.');
    for (let j = 0; j < 3; j++) {
      lo[j] = Math.min(lo[j], p[j]);
      hi[j] = Math.max(hi[j], p[j]);
    }
    seen.set(key, vertices.length);
    return vertices.push(p) - 1;
  };
  const ids = new Uint32Array(3 * size),
    normal = [],
    area = new Float64Array(size);
  let total = 0,
    volume6 = 0,
    weighted = [0, 0, 0],
    consistent = true;
  for (let f = 0; f < size; f++) {
    const row = packed ? mesh.subarray(f * 9, f * 9 + 9) : mesh[f];
    if (row?.length !== 9) throw Error('Неверные данные треугольников для поиска баз.');
    const off = f * 3;
    for (let k = 0; k < 3; k++) ids[off + k] = vertex(row, k * 3);
    const a = vertices[ids[off]],
      b = vertices[ids[off + 1]],
      c = vertices[ids[off + 2]];
    const ab = sub(b, a),
      ac = sub(c, a),
      n = cross(ab, ac),
      weight = length(n);
    if (!(weight > 1e-8 * length(ab) * length(ac)))
      throw Error('Вырожденная грань. Проверьте сетку перед базированием.');
    normal.push(scale(n, 1 / weight));
    area[f] = weight / 2;
    total += area[f];
    volume6 += dot(sub(a, vertices[0]), n);
    weighted = add(weighted, add(add(sub(a, vertices[0]), ab, 1 / 3), ac, 1 / 3), area[f]);
    for (let k = 0; k < 3; k++) {
      const u = ids[off + k],
        v = ids[off + ((k + 1) % 3)];
      const key = Math.min(u, v) * 300001 + Math.max(u, v);
      const old = edges.get(key);
      if (old === undefined) edges.set(key, off + k);
      else if (old === -1) consistent = false;
      else if (adj[old] !== -1) {
        consistent = false;
        adj[adj[old]] = -1;
        adj[old] = -1;
        edges.set(key, -1);
      } else if (ids[old] === u) {
        consistent = false;
        edges.set(key, -1);
      } else {
        adj[old] = off + k;
        adj[off + k] = old;
      }
    }
  }
  seen.clear();
  edges.clear();
  const center = add(vertices[0], weighted, 1 / total);
  const diag = length(sub(hi, lo));
  const eps = Math.max(1e-8, diag * 1e-6);
  const closed = consistent && !adj.includes(-1) && Math.abs(volume6) > eps ** 3;
  const sign = closed && volume6 < 0 ? -1 : 1;
  const marked = new Uint8Array(size);
  // Seeds with greatest area typically have the best-conditioned normals. Compare
  // all vertices to the seed plane to avoid walking along curved surfaces.
  const seeds = Array.from(area.keys()).sort((a, b) => area[b] - area[a]);
  const planes = [];
  const point = (f, k) => vertices[ids[3 * f + k]];
  for (const seed of seeds) {
    if (marked[seed]) continue;
    const ref = point(seed, 0),
      base = normal[seed];
    const faces = [seed];
    marked[seed] = 1;
    let sum = 0,
      n = [0, 0, 0],
      centroid = [0, 0, 0];
    for (let j = 0; j < faces.length; j++) {
      const f = faces[j];
      sum += area[f];
      n = add(n, normal[f], area[f]);
      for (let k = 0; k < 3; k++) {
        centroid = add(centroid, sub(point(f, k), ref), area[f] / 3);
        const link = adj[3 * f + k];
        if (link < 0) continue;
        const g = Math.floor(link / 3);
        if (marked[g] || dot(base, normal[g]) < 1 - 2e-6) continue;
        let outside = false;
        for (let h = 0; h < 3; h++) if (Math.abs(dot(base, sub(point(g, h), ref))) > eps) outside = true;
        if (!outside) {
          marked[g] = 1;
          faces.push(g);
        }
      }
    }
    if (sum < total * 1e-5 || (faces.length === 1 && sum < total * 0.005)) continue;
    const axis = scale(unit(n), sign),
      mid = add(ref, centroid, 1 / sum);
    // Approximate envelope along the longest boundary edge, never a
    // tessellation diagonal inside the patch. It affects labels only.
    let far = 0,
      ray;
    const members = new Set(faces);
    for (const f of faces)
      for (let k = 0; k < 3; k++) {
        if (members.has(Math.floor(adj[3 * f + k] / 3))) continue;
        const d = sub(point(f, k), point(f, (k + 1) % 3));
        if (dot(d, d) > far) {
          ray = d;
          far = dot(d, d);
        }
      }
    if (!ray) continue;
    const v = unit(cross(axis, ray)),
      u = cross(v, axis);
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity,
      flat = 0;
    for (const f of faces)
      for (let k = 0; k < 3; k++) {
        const d = sub(point(f, k), mid),
          a = dot(d, u),
          b = dot(d, v);
        u0 = Math.min(u0, a);
        u1 = Math.max(u1, a);
        v0 = Math.min(v0, b);
        v1 = Math.max(v1, b);
        flat = Math.max(flat, Math.abs(dot(d, axis)));
      }
    if (flat > 2 * eps) continue;
    planes.push({
      seed,
      faces,
      area: sum,
      center: mid,
      normal: axis,
      span: [u1 - u0, v1 - v0].sort((a, b) => b - a),
      flatness: flat,
    });
  }
  planes.sort((a, b) => b.area - a.area || a.seed - b.seed);
  const index = new Int32Array(size).fill(-1);
  for (const [rank, p] of planes.entries()) for (const f of p.faces) index[f] = rank;
  return { planes, index, center, diag, closed, eps, point };
}

export function datumProposal(src, tgt) {
  const { sub, dot, det, length, cross, frame, rotate } = datumMath;
  const refs = tgt.planes,
    pool = src.planes;
  if (refs.length < 3 || pool.length < 3) return null;
  let A = refs[0],
    B,
    C,
    best = 0;
  // Prefer broad, mutually perpendicular supports. No alignment is committed here.
  for (const p of refs) {
    const sine = length(cross(A.normal, p.normal));
    const merit = p.area * sine ** 6;
    if (sine > 0.2 && merit > best) {
      best = merit;
      B = p;
    }
  }
  if (!B) return null;
  best = 0;
  for (const p of refs) {
    const sine = Math.abs(det(A.normal, B.normal, p.normal));
    const merit = p.area * sine ** 6;
    if (sine > 0.2 && merit > best) {
      best = merit;
      C = p;
    }
  }
  if (!C) return null;
  const target = [A, B, C],
    side = det(A.normal, B.normal, C.normal),
    to = frame(target);
  const options = target.map((ref) =>
    pool
      .map((plane) => ({
        plane,
        cost:
          Math.abs(Math.log(plane.area / ref.area)) +
          (2 * Math.abs(length(sub(plane.center, src.center)) - length(sub(ref.center, tgt.center)))) / tgt.diag,
      }))
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 14)
  );
  const candidates = [];
  for (const a of options[0])
    for (const b of options[1]) {
      if (a.plane === b.plane || Math.abs(dot(a.plane.normal, b.plane.normal) - dot(A.normal, B.normal)) > 0.04)
        continue;
      if (length(cross(a.plane.normal, b.plane.normal)) < 0.2) continue;
      const from = frame([a.plane, b.plane]);
      const pred = (p) => rotate(p, from, to);
      for (const c of options[2]) {
        if (a.plane === c.plane || b.plane === c.plane) continue;
        if (det(a.plane.normal, b.plane.normal, c.plane.normal) * Math.sign(side) < 0.2) continue;
        const source = [a.plane, b.plane, c.plane];
        let cost = a.cost + b.cost + c.cost,
          motion = 0;
        for (let i = 0; i < 3; i++) {
          const s = source[i],
            t = target[i];
          if (dot(pred(s.normal), t.normal) < Math.cos((2 * Math.PI) / 180)) {
            cost = Infinity;
            break;
          }
          cost += (6 * length(sub(pred(sub(s.center, src.center)), sub(t.center, tgt.center)))) / tgt.diag;
          motion += length(sub(s.center, t.center)) / tgt.diag + 1 - dot(s.normal, t.normal);
        }
        if (Number.isFinite(cost)) candidates.push({ source, cost, motion });
      }
    }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.cost - b.cost);
  const similar = candidates.filter((r) => r.cost - candidates[0].cost < 0.04);
  const chosen = similar.sort((a, b) => a.motion - b.motion)[0];
  return {
    source: chosen.source.map((p) => p.seed),
    target: target.map((p) => p.seed),
    ambiguous: similar.length > 1,
  };
}

export function solveDatumFrames(src, tgt, spec) {
  const { sub, add, dot, det, length, cross, angle, frame, rotate, valid } = datumMath;
  function select(set, ids) {
    if (
      !Array.isArray(ids) ||
      ids.length !== 3 ||
      !ids.every((i) => Number.isInteger(i) && i >= 0 && i < set.index.length)
    )
      throw Error('Выберите три площадки A, B и C на каждой модели.');
    const p = Array.from(ids, (i) => set.planes[set.index[i]]);
    if (!p.every(Boolean)) throw Error('Площадка не распознана. Выберите более крупную плоскую грань.');
    if (new Set(p).size !== 3) throw Error('Для A, B и C нужны три разные площадки.');
    const normals = p.map((q) => q.normal);
    if (length(cross(normals[0], normals[1])) < 0.2)
      throw Error('Базы A и B слишком близки к параллельным. Измените B.');
    const determinant = det(...normals);
    if (Math.abs(determinant) < 0.2)
      throw Error('База C не задаёт устойчивое третье направление. Выберите другую плоскость.');
    return { p, normals, determinant, axes: frame(p) };
  }
  const X = select(src, spec?.source),
    Y = select(tgt, spec?.target);
  if (X.determinant * Y.determinant < 0)
    throw Error('Несовместимая ориентация. Проверьте стороны баз, порядок и нормали сетки.');
  const rot = (p) => rotate(p, X.axes, Y.axes);
  const R = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map(rot);
  const rotation = R.map((_, i) => R.map((v) => v[i]));
  const determinant = det(...rotation);
  if (!(Math.abs(determinant - 1) < 1e-10)) throw Error('Не удалось получить устойчивый жёсткий поворот.');
  const angles = X.normals.map((n, i) => angle(rot(n), Y.normals[i]));
  if (angles.some((a) => a > 2)) throw Error('Угловая невязка баз превышает 2°. Проверьте пары плоскостей.');
  // A fixes the first normal. B fixes rotation around A. The translation
  // enforces all three normal distances at the source patch centroids.
  // This remains defined for non-orthogonal nominal planes.
  const origin = X.p[0].center,
    reference = Y.p[0].center;
  const shift = Y.p.reduce(
    (v, p, i) => {
      const gap = dot(p.normal, sub(sub(p.center, reference), rot(sub(X.p[i].center, origin))));
      return add(v, cross(Y.normals[(i + 1) % 3], Y.normals[(i + 2) % 3]), gap / Y.determinant);
    },
    [0, 0, 0]
  );
  const shifted = add(reference, shift);
  const apply = (p) => {
    if (!valid(p)) throw Error('Проверьте координаты работы.');
    const q = add(shifted, rot(sub(p, origin)));
    if (!valid(q)) throw Error('Координаты после базирования выходят за пределы ±1 000 000 мм.');
    return q;
  };
  const describe = (p, index) => ({
    facet: index,
    facet_count: p.faces.length,
    area_mm2: p.area,
    center_mm: p.center,
    approximate_span_mm: p.span,
    normal: p.normal,
    plane_residual_max_mm: p.flatness,
  });
  const planes = X.p.map((p, i) => {
    const q = Y.p[i];
    let worst = 0,
      energy = 0;
    for (const f of p.faces) {
      const vertices = [0, 1, 2].map((k) => src.point(f, k));
      const [a, b, c] = vertices.map((x) => dot(q.normal, sub(apply(x), q.center)));
      worst = Math.max(worst, Math.abs(a), Math.abs(b), Math.abs(c));
      // Exact integral of squared affine point-to-plane distance on the triangle.
      const area = length(cross(sub(vertices[1], vertices[0]), sub(vertices[2], vertices[0]))) / 2;
      energy += (area * ((a + b + c) ** 2 + a * a + b * b + c * c)) / 12;
    }
    return {
      id: 'ABC'[i],
      source: describe(p, spec.source[i]),
      target: describe(q, spec.target[i]),
      angle_deg: angles[i],
      rms_mm: Math.sqrt(energy / p.area),
      max_mm: worst,
      center_gap_mm: length(sub(apply(p.center), q.center)),
    };
  });
  const fit = {
    count: 3,
    max: Math.max(...planes.map((p) => p.max_mm)),
    rms: Math.sqrt(planes.reduce((v, p) => v + p.rms_mm ** 2, 0) / 3),
  };
  return {
    apply,
    report: {
      method: 'datum_planes',
      status: 'OK',
      planes,
      fit,
      spec: { source: spec.source.slice(), target: spec.target.slice() },
      rotation,
      translation_mm: sub(shifted, rot(origin)),
      determinant,
      scale_fitted: false,
      orientation_from_closed_mesh: [src.closed, tgt.closed],
      condition_determinants: [X.determinant, Y.determinant],
      max_angle_deg: Math.max(...angles),
      angle_guard_deg: 2,
      plane_detection_eps_mm: [src.eps, tgt.eps],
      fit_method: 'Primary normal, secondary projected normal, three centroid-to-plane translations',
      residual_definition: 'RMS on each source patch to its reference plane, equal weights for A/B/C',
      expert_review_required: true,
      independent_check: 'NOT_PERFORMED',
      physical_accuracy: 'UNKNOWN',
      competence: 'UNKNOWN',
    },
  };
}

export function fitDatums(src, tgt, spec) {
  return solveDatumFrames(datumSurfaces(src), datumSurfaces(tgt), spec);
}
