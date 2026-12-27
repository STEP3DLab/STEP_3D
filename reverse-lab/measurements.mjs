// Diagnostic feature measurements on the full triangulation, in the CAD frame.
// No sampling, topology repair or fitting to the expected dimensions. Never scored.
export function measureFeatures(src, tgt, tolerance, cloudSpan = null) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    plus = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]],
    dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    norm = (a) => Math.hypot(...a),
    unit = (a) => {
      const l = norm(a);
      return a.map((x) => x / l);
    },
    distance = (a, b) => norm(sub(a, b)),
    project = (v, n) => plus(v, n, -dot(v, n)),
    angle = (a, b) => (Math.asin(Math.min(1, norm(cross(a, b)))) * 180) / Math.PI;
  const maxCurves = 80,
    maxPlanes = 24;
  function bounds(points) {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    for (const p of points)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
    const span = sub(max, min);
    return { min, max, span, diag: norm(span) };
  }

  // Connected planar patches. Index vertices by EXACT coordinates and keep
  // non-manifold edges separate. Grow around a seed plane, not by normal drift.
  function extract(mesh) {
    const ids = new Map(),
      pts = [],
      f = [],
      edge = new Map(),
      origin = mesh[0].slice(0, 3);
    const vid = (p) => {
      const key = p.join(',');
      if (!ids.has(key)) {
        ids.set(key, pts.length);
        pts.push(p);
      }
      return ids.get(key);
    };
    const key = (a, b) => (a < b ? a * 1000000 + b : b * 1000000 + a);
    let total = 0,
      volume = 0,
      closed = true;
    for (const t of mesh) {
      const vertices = [0, 3, 6].map((i) => vid(t.slice(i, i + 3)));
      const [a, b, c] = vertices.map((i) => pts[i]),
        normal = cross(sub(b, a), sub(c, a)),
        area = norm(normal) / 2;
      if (!(area > 0)) continue;
      volume += dot(sub(a, origin), normal);
      total += area;
      const i = f.length;
      f.push({ vertices, area, n: unit(normal), adj: [-1, -1, -1], group: -1 });
      for (let j = 0; j < 3; j++) {
        const a = vertices[j],
          b = vertices[(j + 1) % 3],
          h = key(a, b),
          old = edge.get(h);
        if (old === undefined) {
          edge.set(h, 3 * i + j);
          continue;
        }
        const k = Math.floor(old / 3),
          l = old % 3,
          other = f[k];
        if (other.adj[l] !== -1) {
          closed = false;
          const prev = other.adj[l];
          if (prev >= 0) f[prev].adj[f[prev].adj.indexOf(k)] = -2;
          other.adj[l] = -2;
          continue;
        }
        if (other.vertices[l] === a) closed = false;
        other.adj[l] = i;
        f[i].adj[j] = k;
      }
    }
    ids.clear();
    const box = bounds(pts),
      eps = Math.max(1e-10, box.diag * 1e-6);
    closed = closed && Math.abs(volume) > eps ** 3 && f.every((t) => t.adj.every((i) => i >= 0));
    const planes = [],
      curves = [],
      openEdges = [],
      coveredOpenEdges = new Set();
    const seeds = f.map((_, i) => i).sort((a, b) => f[b].area - f[a].area);
    for (const seed of seeds) {
      if (f[seed].group >= 0) continue;
      const first = f[seed],
        anchor = pts[first.vertices[0]],
        base = first.n;
      const group = [seed];
      first.group = seed;
      for (let j = 0; j < group.length; j++) {
        const t = f[group[j]];
        for (let l = 0; l < 3; l++) {
          const k = t.adj[l];
          if (k < 0) {
            if (k === -1) openEdges.push([t.vertices[l], t.vertices[(l + 1) % 3], -1]);
            continue;
          }
          if (f[k].group >= 0 || Math.abs(dot(base, f[k].n)) < 1 - 5e-8) continue;
          if (f[k].vertices.some((v) => Math.abs(dot(sub(pts[v], anchor), base)) > eps)) continue;
          f[k].group = seed;
          group.push(k);
        }
      }
      if (group.length === 1 && first.area < total * 0.005) continue;
      let area = 0,
        center = [0, 0, 0],
        n = [0, 0, 0];
      const border = [],
        vertices = new Set();
      for (const index of group) {
        const t = f[index];
        area += t.area;
        n = plus(n, t.n, dot(base, t.n) > 0 ? t.area : -t.area);
        for (let j = 0; j < 3; j++) {
          const v = t.vertices[j],
            other = t.adj[j];
          center = plus(center, sub(pts[v], anchor), t.area / 3);
          vertices.add(v);
          if (other < 0 || f[other].group !== seed)
            border.push([v, t.vertices[(j + 1) % 3], other, t.vertices[(j + 2) % 3]]);
        }
      }
      center = plus(anchor, center, 1 / area);
      n = unit(n);
      if (closed && volume < 0) n = n.map((x) => -x);
      if (border.length >= 7) detect(border, n);
      if (area < total * 0.001) continue;
      const points = Array.from(vertices, (v) => pts[v]);
      const size = bounds(points);
      if (area < 0.04 * size.diag ** 2) continue;
      let max = 0;
      for (const p of points) max = Math.max(max, Math.abs(dot(n, sub(p, center))));
      planes.push({ kind: 'plane', center, normal: n, area, points, faces: group.length, residual: max });
    }
    // A hollow cylindrical surface can have no end caps. Look for its free
    // circular boundaries too, without asserting that such a rim is a bore.
    if (openEdges.length >= 12)
      detect(
        openEdges.filter(([a, b]) => !coveredOpenEdges.has(key(a, b))),
        null
      );

    function detect(edges, normal) {
      const byVertex = new Map(),
        seen = new Set();
      for (const e of edges)
        for (const id of [e[0], e[1]]) {
          if (!byVertex.has(id)) byVertex.set(id, []);
          byVertex.get(id).push(e);
        }
      for (const e of edges) {
        if (seen.has(e)) continue;
        let v = e[0],
          cur = e,
          loop = [],
          walls = [],
          valid = true;
        while (!seen.has(cur)) {
          seen.add(cur);
          loop.push(v);
          walls.push(cur[2]);
          v = cur[0] === v ? cur[1] : cur[0];
          const next = byVertex.get(v);
          if (next.length !== 2) {
            valid = false;
            break;
          }
          cur = next[0] === cur ? next[1] : next[0];
        }
        if (!valid || v !== loop[0] || loop.length < 7) continue;
        const p = loop.map((i) => pts[i]),
          origin = p[0],
          count = p.length;
        let n = normal;
        if (!n) {
          let sum = [0, 0, 0];
          for (let i = 1; i < count - 1; i++) sum = plus(sum, cross(sub(p[i], origin), sub(p[i + 1], origin)));
          if (norm(sum) < eps ** 2) continue;
          n = unit(sum);
          if (p.some((x) => Math.abs(dot(n, sub(x, origin))) > eps)) continue;
        }
        // Least-squares circle in a local orthonormal plane. Recentring keeps
        // small features well conditioned on models far from world origin.
        const u = unit(cross(n, Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0])),
          w = cross(n, u);
        function circle(indices, full) {
          if (full && count < 12) return null;
          let avg = [0, 0, 0];
          for (const j of indices) avg = plus(avg, sub(p[j], origin));
          avg = plus(origin, avg, 1 / indices.length);
          let xx = 0,
            yy = 0,
            xy = 0,
            xb = 0,
            yb = 0;
          for (const j of indices) {
            const d = sub(p[j], avg),
              x = dot(d, u),
              y = dot(d, w),
              b = (x * x + y * y) / 2;
            xx += x * x;
            xy += x * y;
            yy += y * y;
            xb += x * b;
            yb += y * b;
          }
          const det = xx * yy - xy * xy;
          if (det < 1e-5 * (xx + yy) ** 2 || !det) return null;
          const center = plus(plus(avg, u, (xb * yy - yb * xy) / det), w, (yb * xx - xb * xy) / det);
          const lengths = indices.map((i) => distance(p[i], center)),
            radius = lengths.reduce((a, b) => a + b) / indices.length;
          if (!(radius > eps * 10)) return null;
          let residual = 0,
            sweep = 0,
            step = 0;
          for (let j = 0; j < indices.length; j++) {
            residual = Math.max(residual, Math.abs(lengths[j] - radius));
            if (residual > Math.max(eps, radius * 0.0005)) return null;
            if (!full && !j) continue;
            const a = sub(p[indices[(j || indices.length) - 1]], center),
              b = sub(p[indices[j]], center);
            const theta = Math.atan2(dot(n, cross(a, b)), dot(a, b));
            if (sweep * theta < 0 || Math.abs(theta) > 0.65) return null;
            sweep += theta;
            step = Math.max(step, Math.abs(theta));
          }
          if (full ? Math.abs(Math.abs(sweep) - 2 * Math.PI) > 1e-4 : Math.abs(sweep) < Math.PI / 6)
            return null;
          let inner = false;
          if (full && normal) {
            // Does the adjacent planar triangle lie outside of the circle?
            // This local side test also works for a reversed triangle winding.
            // On a consistently oriented closed body also distinguish a raised boss.
            let inward = 0,
              outward = 0;
            for (let i = 0; i < count; i++) {
              const a = p[i],
                b = p[(i + 1) % count],
                r = byVertex
                  .get(loop[i])
                  .find((e) => e[0] === loop[(i + 1) % count] || e[1] === loop[(i + 1) % count]);
              const x = cross(sub(b, a), sub(center, a)),
                y = cross(sub(b, a), sub(pts[r[3]], a));
              if (dot(x, y) < 0) inward++;
              if (
                closed &&
                walls[i] >= 0 &&
                f[walls[i]].vertices.some((v) => dot(sub(pts[v], a), normal) > eps)
              )
                outward++;
            }
            if (inward !== 0 && inward !== count) return null;
            inner = inward === count && !outward;
          }
          return {
            kind: inner ? 'hole' : 'radius',
            center,
            normal: n,
            radius,
            residual,
            sweep: (Math.abs(sweep) * 180) / Math.PI,
            full,
            vertices: indices.map((i) => loop[i]),
            sagitta: radius * (1 - Math.cos(step / 2)),
            support: indices.length,
            openRim: !normal,
          };
        }
        const all = loop.map((_, i) => i),
          round = circle(all, true);
        if (round) {
          curves.push(round);
          if (normal)
            for (let i = 0; i < loop.length; i++) coveredOpenEdges.add(key(loop[i], loop[(i + 1) % count]));
          continue;
        }
        if (!normal) continue;
        // A fillet in a polygonal profile appears as a run of vertices with
        // near-constant signed curvature. A final residual check rejects ellipses.
        const curvature = all.map((i) => {
          const a = sub(p[i], p[(i + count - 1) % count]),
            b = sub(p[(i + 1) % count], p[i]);
          return (2 * dot(n, cross(a, b))) / (norm(a) * norm(b) * norm(plus(a, b)));
        });
        const same = (a, b) =>
          Number.isFinite(a) && Math.abs(a) > 1e-12 && Math.abs(a - b) < 0.04 * Math.abs(a);
        const start = all.find((i) => !same(curvature[i], curvature[(i + count - 1) % count]));
        if (start === undefined) continue;
        for (let j = start; j < start + count; ) {
          let k = j + 1;
          while (k < start + count && same(curvature[j % count], curvature[k % count])) k++;
          if (k - j >= 5) {
            const run = Array.from({ length: k - j + 2 }, (_, q) => (j + q + count - 1) % count);
            const arc = circle(run, false);
            if (arc) curves.push(arc);
          }
          j = k;
        }
      }
    }
    // Join opposite rims only when mesh edges actually connect them. Never
    // merge coaxial but disconnected holes, counterbores or stacked parts.
    curves.sort((a, b) => Number(b.kind === 'hole') - Number(a.kind === 'hole') || b.radius - a.radius);
    const truncated = curves.length > 2 * maxCurves;
    const pool = curves.slice(0, maxCurves * 2),
      paired = [],
      wallIds = new Map();
    const neighbors = new Map();
    for (const c of pool) for (const v of c.vertices) neighbors.set(v, []);
    if (neighbors.size)
      for (const { vertices: vv } of f)
        for (let k = 0; k < 3; k++) {
          const a = vv[k],
            b = vv[(k + 1) % 3];
          if (neighbors.has(a) && neighbors.has(b)) {
            neighbors.get(a).push(b);
            neighbors.get(b).push(a);
          }
        }
    for (let i = 0; i < pool.length; i++) {
      const a = pool[i];
      if (a.skip) continue;
      for (let j = i + 1; j < pool.length; j++) {
        const b = pool[j];
        if (
          b.skip ||
          a.kind !== b.kind ||
          b.full !== a.full ||
          a.openRim !== b.openRim ||
          Math.abs(a.radius - b.radius) > eps * 4 ||
          angle(a.normal, b.normal) > 0.01 ||
          a.vertices.length !== b.vertices.length ||
          Math.abs(a.sweep - b.sweep) > 0.1
        )
          continue;
        const axis = sub(b.center, a.center);
        if (norm(project(axis, a.normal)) > 4 * eps || norm(axis) < eps) continue;
        // The circular profiles must agree in the tangential directions
        // and be connected by one wall edge per vertex.
        const other = new Set(b.vertices);
        const links = new Set();
        for (const v of a.vertices) {
          for (const t of neighbors.get(v)) {
            if (other.has(t) && distance(plus(pts[v], axis), pts[t]) < eps * 5) {
              links.add(t);
              break;
            }
          }
          if (!links.size) break;
        }
        if (links.size !== other.size) continue;
        for (const v of [...a.vertices, ...b.vertices]) wallIds.set(pts[v], a);
        a.span = norm(axis);
        a.center = plus(a.center, axis, 0.5);
        a.residual = Math.max(a.residual, b.residual, Math.abs(a.radius - b.radius) / 2);
        a.radius = (a.radius + b.radius) / 2;
        b.skip = true;
        break;
      }
      paired.push(a);
    }
    edge.clear();
    const order = (a, b) => {
      for (let k = 0; k < 3; k++) {
        const d = Math.round((a.center[k] - box.min[k]) / eps) - Math.round((b.center[k] - box.min[k]) / eps);
        if (d) return d;
      }
      return 0;
    };
    const main = planes
      .filter((t) => {
        const wall = wallIds.get(t.points[0]);
        return (
          !wall ||
          t.points.length > 4 ||
          !t.points.every((p) => wallIds.get(p) === wall) ||
          Math.abs(dot(t.normal, wall.normal)) > 0.01
        );
      })
      .sort((a, b) => b.area - a.area || order(a, b));
    paired.sort((a, b) => Number(b.kind === 'hole') - Number(a.kind === 'hole') || order(a, b));
    return {
      box,
      planes: main.slice(0, maxPlanes),
      curves: paired.slice(0, maxCurves),
      truncated: truncated || paired.length > maxCurves || main.length > maxPlanes,
    };
  }

  const work = src?.length ? extract(src) : null,
    cad = tgt?.length ? extract(tgt) : null;
  const rows = [],
    counts = { within: 0, outside: 0, review: 0, info: 0 };
  const tol = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : null;
  const statusOf = (delta, uncertainty, review) => {
    if (!cad) return 'info';
    if (review || delta == null || tol === null) return 'review';
    const d = Math.abs(delta);
    if (d + uncertainty <= tol) return 'within';
    if (d - uncertainty > tol) return 'outside';
    return 'review';
  };
  function add(kind, label, nominal, actual, evidence = {}, uncertainty = 0, reason = null) {
    const delta = nominal == null || actual == null ? null : actual - nominal;
    // If polygon scalloping exceeds the tolerance, a close vertex fit alone
    // should not be read as trustworthy evidence about the intended circle.
    const chord_guard_mm =
      kind === 'hole' || kind === 'radius'
        ? (kind === 'hole' ? 2 : 1) * Math.max(evidence.reference?.sagitta ?? 0, evidence.source?.sagitta ?? 0)
        : 0;
    let status = statusOf(delta, uncertainty, reason);
    if (status === 'within' && chord_guard_mm > tol) status = 'review';
    rows.push({
      id: rows.length + 1,
      kind,
      label,
      nominal,
      actual,
      delta,
      tolerance: cad ? tol : null,
      uncertainty,
      chord_guard_mm,
      status,
      reason,
      evidence,
    });
    counts[status]++;
  }
  for (const [i, axis] of [...'XYZ'].entries()) {
    const actual = work?.box.span[i] ?? cloudSpan?.[i] ?? null;
    add(
      'dimension',
      (cloudSpan ? 'Размах скана ' : 'Габарит ') + axis,
      cad?.box.span[i] ?? null,
      actual,
      {
        axis,
        reference: cad ? [cad.box.min[i], cad.box.max[i]] : null,
        source: work ? [work.box.min[i], work.box.max[i]] : null,
      },
      0,
      cloudSpan ? 'Размах видимых точек зависит от полноты скана.' : null
    );
  }
  const ref = cad ?? work;
  const missing = 'Нет однозначной пары. Проверьте геометрию и совмещение.';
  // A pair must be the unique best match from BOTH sides. The tolerance for
  // judging the resulting lengths is deliberately not a matching parameter.
  function match(a, b, cost) {
    if (!b) return a.map(() => null);
    const scores = a.map((x) => b.map((y) => cost(x, y)));
    function winner(list) {
      const ids = list
        .map((d, i) => [d, i])
        .filter(([d]) => Number.isFinite(d))
        .sort(([x], [y]) => x - y);
      return ids.length && !(ids.length > 1 && ids[1][0] - ids[0][0] < 0.015) ? ids[0][1] : -1;
    }
    const rev = b.map((_, j) => winner(scores.map((row) => row[j])));
    return scores.map((row, i) => {
      const j = winner(row);
      return rev[j] === i ? b[j] : null;
    });
  }
  function curveCost(a, b) {
    if (a.kind !== b.kind || a.full !== b.full || a.openRim !== b.openRim || !!a.span !== !!b.span)
      return Infinity;
    const d = distance(a.center, b.center),
      scale = Math.max(a.radius, ref.box.diag * 0.015),
      ratio = Math.abs(Math.log(b.radius / a.radius)),
      deg = angle(a.normal, b.normal);
    if (ratio > Math.log(2) || d > scale || deg > 10 || Math.abs(a.sweep - b.sweep) > 15) return Infinity;
    return d / scale + deg / 10 + ratio;
  }
  function describe(a) {
    if (!a) return null;
    const { center, normal, residual, support, sweep, sagitta, span, radius, area, faces } = a;
    return { center, normal, residual, support, sweep, sagitta, span, radius, area, faces };
  }
  if (ref && !cloudSpan) {
    const pairs = match(ref.curves, cad ? work?.curves : null, curveCost);
    let diam = 0,
      rad = 0;
    const holes = [];
    ref.curves.forEach((a, i) => {
      const b = cad ? pairs[i] : a,
        hole = a.kind === 'hole',
        mul = hole ? 2 : 1,
        num = hole ? ++diam : ++rad;
      const title = hole ? 'Ø отверстия ' + num : 'Радиус ' + num;
      const evidence = {
        reference: cad ? describe(a) : null,
        source: describe(b),
        angle_deg: cad && b ? angle(a.normal, b.normal) : null,
      };
      const uncertainty = cad && b ? mul * (a.residual + b.residual) : 0;
      const reason = cad && !b ? missing : null;
      add(a.kind, title, cad ? mul * a.radius : null, b ? mul * b.radius : null, evidence, uncertainty, reason);
      if (hole) holes.push({ a, b, num });
      if (!cad || !b) return;
      if (hole) {
        const d = sub(b.center, a.center);
        const centerOffset = norm(project(d, a.normal));
        if (a.span && b.span) {
          const ends = [-1, 1].map((s) => norm(project(plus(d, b.normal, (s * b.span) / 2), a.normal)));
          add(
            'position',
            'Ось отверстия ' + num,
            0,
            Math.max(...ends),
            { ...evidence, end_offsets_mm: ends, center_offset_mm: centerOffset },
            uncertainty / 2
          );
          add('length', 'Длина стенки ' + num, a.span, b.span, evidence);
        } else add('position', 'Центр отверстия ' + num, 0, centerOffset, evidence, uncertainty / 2);
      }
    });
    if (cad && work)
      for (const b of work.curves) {
        if (!pairs.includes(b))
          add(
            b.kind,
            b.kind === 'hole' ? 'Доп. контур Ø' : 'Доп. радиус',
            null,
            b.radius * (b.kind === 'hole' ? 2 : 1),
            { reference: null, source: describe(b) },
            0,
            'В эталоне нет однозначной пары.'
          );
      }
    // Nearest centre distances for adjacent, parallel holes in the same section.
    const measured = new Set();
    if (cad)
      for (const { a, b, num } of holes) {
        const near = holes
          .filter(
            (h) =>
              h.num !== num &&
              angle(a.normal, h.a.normal) < 0.05 &&
              Math.abs(dot(a.normal, sub(a.center, h.a.center))) <= ref.box.diag * 1e-5
          )
          .sort((x, y) => distance(a.center, x.a.center) - distance(a.center, y.a.center));
        for (const h of near.slice(0, 2)) {
          const key = [h.num, num].sort((a, b) => a - b).join('–');
          if (measured.has(key)) continue;
          measured.add(key);
          const actual = b && h.b ? norm(project(sub(b.center, h.b.center), a.normal)) : null;
          add(
            'spacing',
            'Межосевое ' + key,
            distance(a.center, h.a.center),
            actual,
            { reference: [a.center, h.a.center], source: actual == null ? null : [b.center, h.b.center] },
            actual == null ? 0 : a.residual + b.residual + h.a.residual + h.b.residual,
            actual == null ? missing : null
          );
        }
      }
    const planePairs = match(ref.planes, cad ? work?.planes : null, (a, b) => {
      const deg = angle(a.normal, b.normal),
        d = sub(a.center, b.center),
        shift = norm(project(d, a.normal)) / Math.sqrt(a.area),
        offset = Math.abs(dot(a.normal, d)) / ref.box.diag,
        area = Math.abs(Math.log(a.area / b.area));
      return deg <= 10 && shift < 0.4 && offset <= 0.15 && area < Math.log(2.1)
        ? deg / 10 + shift + offset * 4 + area
        : Infinity;
    });
    ref.planes.forEach((a, i) => {
      const b = cad ? planePairs[i] : a;
      const label = 'Плоскость ' + (i + 1);
      const evidence = { reference: cad ? describe(a) : null, source: describe(b) };
      if (!cad) {
        add('plane', label + ' · разброс', null, a.residual, evidence);
        return;
      }
      if (!b) {
        add('plane', label, 0, null, evidence, 0, missing);
        return;
      }
      // Maximum over a linear function on a triangle is attained at a vertex.
      let min = Infinity,
        max = -Infinity;
      for (const p of b.points) {
        const d = dot(sub(p, a.center), a.normal);
        min = Math.min(min, d);
        max = Math.max(max, d);
      }
      Object.assign(evidence, { min, max, angle_deg: angle(a.normal, b.normal), vertices: b.points.length });
      add(
        'plane',
        label,
        0,
        Math.max(Math.abs(min), Math.abs(max)),
        evidence,
        a.residual,
        Math.abs(a.area - b.area) > 0.2 * a.area ? 'Площади участков отличаются более чем на 20 %.' : null
      );
    });
  }
  return {
    method: 'mesh-features-v1',
    units: 'mm',
    mode: cloudSpan ? 'cloud' : cad ? 'comparison' : 'single',
    tolerance: cad ? tol : null,
    contributes_to_score: false,
    counts,
    rows,
    bounds: { reference: cad?.box ?? null, source: work?.box ?? null },
    truncated: !!(work?.truncated || cad?.truncated),
    limitations:
      'Triangulated boundaries and planar patches only; not a B-rep feature tree. A ring does not establish a through hole. No coverage, manufacturing tolerance or physical accuracy is certified.',
  };
}
