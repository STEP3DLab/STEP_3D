import { triangle, buildTriangleBVH, surfaceSamples } from './core.mjs?v=220';

// All lengths in this module are in mm. Fit against full target facets, never
// against the decimated viewer mesh or vertex nearest neighbours.
export function fitICP(source, target, scale, meshScale, threshold) {
  const fail = (msg) => {
    throw Error('ICP · ' + msg);
  };
  if (!Array.isArray(target) || !target.length || target.length > 100000) fail('Добавьте эталон CAD.');
  if (![1, 10, 1000].includes(scale) || ![1, 10, 1000].includes(meshScale))
    fail('Выберите единицы работы и эталона.');
  if (!Number.isFinite(threshold) || threshold <= 0) fail('Укажите положительный порог.');
  const checked = (x) => {
    if (!Number.isFinite(x) || Math.abs(x) > 1e6) fail('Координаты вне диапазона ±1 000 000 мм.');
    return x;
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const times = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.sqrt(dot(a, a));
  const dist2 = (a, b) => {
    const d = sub(a, b);
    return dot(d, d);
  };
  const rot = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];
  const det = (R) => dot(R[0], cross(R[1], R[2]));
  const transpose = (A) => A[0].map((_, k) => A.map((row) => row[k]));
  const product = (A, B) => {
    const t = transpose(B);
    return A.map((row) => rot(t, row));
  };
  const I = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const scaleMesh = (m, s) => m.map((t) => t.map((x) => checked(x * s)));
  const tgt = scaleMesh(target, meshScale);
  const ts = tgt.map((t) => {
    const f = triangle(t);
    f.unit = times(f.n, 1 / Math.sqrt(f.nn));
    f.bc = sub(f.c, f.b);
    f.ca = sub(f.a, f.c);
    return f;
  });
  const tree = buildTriangleBVH(ts),
    D = norm(sub(tree.hi, tree.lo));
  if (!(D > 1e-8)) fail('Слишком малый размах эталона.');
  const center = times(add(tree.lo, tree.hi), 0.5);
  const tiny = Math.max(1e-10, D * 1e-10, 32 * Number.EPSILON * norm(center));
  const isSurface = Array.isArray(source);
  const src = isSurface ? scaleMesh(source, scale) : null;
  if (!isSurface && (!(source instanceof Float64Array) || source.length % 3 || source.length < 72))
    fail('Для автоматического совмещения нужно не менее 24 точек. Используйте реперы.');
  const raw = isSurface ? surfaceSamples(src, 2048).points : source;
  const n = Math.min(2048, raw.length / 3);
  const train = [],
    reserve = [],
    seen = new Set();
  for (let i = 0; i < n; i++) {
    // Stratify file positions, with in-stratum jitter to avoid repeatedly
    // selecting the same column in an organised depth map.
    const offset = ((i + 0.5) * 0.7548776662466927) % 1;
    const j = 3 * Math.floor(((i + offset) * (raw.length / 3)) / n);
    const p = [0, 1, 2].map((k) => checked(raw[j + k] * (isSurface ? 1 : scale)));
    // An exact copy must not count towards both fit and validation. This
    // deduplication is confined to ICP; scoring still examines the full scan.
    const key = p.join(',');
    if (seen.has(key)) continue;
    const k = seen.size;
    seen.add(key);
    const group = k >> 2;
    ((k & 3) === ((Math.imul(group, 0x9e3779b1) >>> 30) & 3) ? reserve : train).push(p);
  }
  if (seen.size < 24) fail('В выборке меньше 24 различных точек. Используйте реперы.');

  let nodes = 0,
    pairs = 0;
  const edge = (p, a, d) => {
    const k = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)));
    return add(a, times(d, k));
  };
  const nearest = (p) => {
    // Candidate distances guide the fit only; the final scoring pass runs
    // independently with the existing outward-rounded comparison BVH.
    let best = Infinity,
      q = null,
      normal = null;
    const stack = [tree];
    while (stack.length) {
      const t = stack.pop();
      if (++nodes > 14000000) fail('Слишком сложная поверхность. Уточните положение по реперам.');
      let lower = 0;
      for (let k = 0; k < 3; k++) {
        const d = Math.max(0, t.lo[k] - p[k], p[k] - t.hi[k]);
        lower += d * d;
      }
      if (lower > best * (1 + 1e-12) + tiny * tiny) continue;
      if (!t.ts) {
        if (p[t.axis] < t.split) stack.push(t.right, t.left);
        else stack.push(t.left, t.right);
        continue;
      }
      for (const f of t.ts) {
        if (++pairs > 12000000) fail('Слишком сложный поиск по граням. Используйте реперы.');
        const N = f.unit;
        const h = dot(sub(p, f.a), N);
        if (h * h > best * (1 + 1e-12) + tiny * tiny) continue;
        let v = sub(p, times(N, h));
        if (
          dot(cross(f.ab, sub(v, f.a)), N) < 0 ||
          dot(cross(f.bc, sub(v, f.b)), N) < 0 ||
          dot(cross(f.ca, sub(v, f.c)), N) < 0
        ) {
          const A = edge(p, f.a, f.ab),
            B = edge(p, f.b, f.bc),
            C = edge(p, f.c, f.ca);
          v = dist2(p, A) <= dist2(p, B) ? A : B;
          if (dist2(p, C) < dist2(p, v)) v = C;
        }
        const d2 = dist2(p, v);
        if (d2 < best) {
          best = d2;
          q = v;
          normal = N;
        }
      }
    }
    if (!Number.isFinite(best)) fail('Не удалось определить ближайшую поверхность.');
    return { p, q, normal, d: Math.sqrt(best) };
  };

  // Stable symmetric eigensolver for PCA (3x3) and checking all six
  // rigid degrees of freedom in the dimensionless normal system (6x6).
  const zeros = (size) => Array.from({ length: size }, () => Array(size).fill(0));
  function eigen(A) {
    const n = A.length,
      V = zeros(n);
    const magnitude = Math.max(...A.flat().map(Math.abs));
    const M = A.map((row) => row.map((x) => x / (magnitude || 1)));
    for (let i = 0; i < n; i++) V[i][i] = 1;
    for (let step = 0; step < 180; step++) {
      let m = 0,
        p,
        q;
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++)
          if (Math.abs(M[i][j]) > m) {
            m = Math.abs(M[i][j]);
            p = i;
            q = j;
          }
      if (m < 2e-14) return V.map((v, i) => ({ v, d: M[i][i] * magnitude })).sort((a, b) => b.d - a.d);
      const angle = Math.atan2(2 * M[p][q], M[q][q] - M[p][p]) / 2;
      const s = Math.sin(angle),
        c = Math.cos(angle);
      const turn = (a, b) => [a * c - b * s, a * s + b * c];
      for (let k = 0; k < n; k++) [M[p][k], M[q][k]] = turn(M[p][k], M[q][k]);
      for (let k = 0; k < n; k++) [M[k][p], M[k][q]] = turn(M[k][p], M[k][q]);
      for (let k = 0; k < n; k++) [V[p][k], V[q][k]] = turn(V[p][k], V[q][k]);
    }
    fail('Численно неустойчивое совмещение. Используйте реперы.');
  }
  function frame(mesh, points) {
    // Integrate continuous triangle area moments for meshes. PCA is a source
    // of initial poses, not an alignment constraint or a scale correction.
    const origin = mesh ? mesh[0].slice(0, 3) : points[0];
    const cov = zeros(3);
    let sum = [0, 0, 0],
      mass = 0;
    function moment(v, w) {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += w * v[i] * v[j];
    }
    if (mesh) {
      for (const f of mesh) {
        const a = sub(f.slice(0, 3), origin),
          b = sub(f.slice(3, 6), origin),
          c = sub(f.slice(6, 9), origin);
        const area = norm(cross(sub(b, a), sub(c, a))) / 2;
        const s = add(a, add(b, c));
        mass += area;
        sum = add(sum, times(s, area / 3));
        for (const v of [s, a, b, c]) moment(v, area / 12);
      }
    } else {
      for (const p of points) {
        const v = sub(p, origin);
        sum = add(sum, v);
        mass++;
        moment(v, 1);
      }
    }
    const mean = times(sum, 1 / mass);
    moment(mean, -mass);
    return { mean: add(mean, origin), axes: eigen(cov).map((o) => o.v) };
  }
  const axes = [0, 1, 2];
  const start = (R, S, T, seed) => ({ R, t: sub(T, rot(R, S)), seed });
  const identity = { R: I, t: [0, 0, 0], seed: 'input' };
  const transform = (pose, p) => add(rot(pose.R, p), pose.t);
  const measure = (pose, pts) => pts.map((p) => nearest(transform(pose, p)));
  const rms = (rows) => Math.sqrt(rows.reduce((s, r) => s + r.d * r.d, 0) / rows.length);
  const ordered = (rows) => rows.slice().sort((a, b) => a.d - b.d);
  const objective = (rows) => rms(ordered(rows).slice(0, Math.ceil(rows.length * 0.85)));
  const subset = train.filter((_, k) => k % Math.max(1, Math.floor(train.length / 96)) === 0);
  const coarse = (pose) => objective(measure(pose, subset));
  let poses = [identity];
  // Keep far scan outliers from dominating the PCA seed. The filter only
  // affects this seed, never fit observations, validation or final scores.
  const med = axes.map((k) => train.map((p) => p[k]).sort((a, b) => a - b)[train.length >> 1]);
  const compact = train.filter((p) => dist2(p, med) <= D * D * 1.25);
  const A = frame(src, compact.length >= train.length * 0.65 ? compact : train),
    B = frame(tgt, null);
  poses.push(start(I, A.mean, B.mean, 'centroid'));
  const boxCenter = axes.map((k) => {
    const v = train.map((p) => p[k]).sort((a, b) => a - b);
    const j = Math.floor(0.08 * v.length);
    return (v[j] + v[v.length - j - 1]) * 0.5;
  });
  poses.push(start(I, boxCenter, center, 'trimmed_center'));
  for (const perm of [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ])
    for (let mask = 0; mask < 8; mask++) {
      const axesB = perm.map((k, j) => times(B.axes[k], mask & (1 << j) ? -1 : 1));
      const R = product(transpose(axesB), A.axes);
      if (det(R) > 0) poses.push(start(R, A.mean, B.mean, 'principal_axes'));
    }
  for (const pose of poses) pose.error = coarse(pose);
  const local = poses.slice(0, 3).sort((a, b) => a.error - b.error)[0];
  const candidates = poses.sort((a, b) => a.error - b.error);
  const angleBetween = (R, Q) =>
    Math.acos(Math.max(-1, Math.min(1, (R.reduce((s, r, i) => s + dot(r, Q[i]), 0) - 1) * 0.5)));
  const rotation = (w) => {
    const a = norm(w);
    if (!a) return I;
    const u = times(w, 1 / a),
      c = Math.cos(a),
      s = Math.sin(a);
    return transpose(
      I.map((v) => add(add(times(v, c), times(u, (1 - c) * dot(u, v))), times(cross(u, v), s)))
    );
  };
  function solve(rows) {
    const sorted = ordered(rows),
      median = sorted[Math.floor(rows.length / 2)].d;
    const radius = Math.max(tiny * 10, 4 * median);
    const H = zeros(6),
      b = Array(6).fill(0);
    // Cauchy weights reduce the leverage of missing details and stray points.
    // Normalise rotations by diagonal so the rank test is insensitive to units.
    for (const { p, q, normal, d } of rows) {
      const w = 1 / (1 + (d / radius) ** 2);
      const J = [...cross(times(sub(p, center), 1 / D), normal), ...normal];
      const residual = dot(sub(q, p), normal);
      for (let i = 0; i < 6; i++) {
        b[i] += w * J[i] * residual;
        for (let j = 0; j < 6; j++) H[i][j] += w * J[i] * J[j];
      }
    }
    const basis = eigen(H);
    const condition = basis[0].d > 0 ? Math.max(0, basis[5].d / basis[0].d) : 0;
    if (condition < 1e-8) return { condition };
    const delta = Array(6).fill(0);
    for (const { v, d } of basis) {
      const coeff = v.reduce((s, x, i) => s + x * b[i], 0) / d;
      for (let j = 0; j < 6; j++) delta[j] += v[j] * coeff;
    }
    return { condition, omega: times(delta.slice(0, 3), 1 / D), dt: delta.slice(3) };
  }
  function refine(seed, points, limit) {
    let pose = seed,
      rows = measure(pose, points),
      error = objective(rows);
    let iterations = 0,
      condition = 0,
      converged = false;
    for (; iterations < limit; iterations++) {
      const step = solve(rows);
      condition = step.condition;
      if (!step.omega) break;
      const magnitude = Math.max(norm(step.omega) * D, norm(step.dt));
      if (magnitude < Math.max(tiny, D * 1e-8) || error <= tiny) {
        converged = true;
        break;
      }
      let a = Math.min(1, (0.3 * D) / magnitude);
      let accepted = false;
      for (let trial = 0; trial < 5; trial++, a *= 0.5) {
        const Q = rotation(times(step.omega, a));
        const next = {
          R: product(Q, pose.R),
          t: add(add(center, times(step.dt, a)), rot(Q, sub(pose.t, center))),
          seed: seed.seed,
        };
        const updated = measure(next, points),
          loss = objective(updated);
        if (loss <= error + tiny) {
          if (Math.abs(error - loss) < Math.max(tiny, error * 1e-7)) converged = true;
          pose = next;
          rows = updated;
          error = loss;
          accepted = true;
          break;
        }
      }
      if (!accepted) {
        // A robust normal step can cease to improve the trimmed objective at
        // a noisy local minimum. Accept only if the residual is already small.
        converged = error < D * 0.005 && magnitude < D * 0.002;
        break;
      }
      if (converged) {
        iterations++;
        break;
      }
    }
    return { pose, error, iterations, condition, converged };
  }
  const starts = [local];
  for (const p of candidates) {
    if (starts.length >= 4 || p.error > Math.max(D * 0.025, candidates[0].error * 1.6)) break;
    if (!starts.some((q) => angleBetween(q.R, p.R) < 0.05)) starts.push(p);
  }
  const trials = starts.map((s) => refine(s, subset, 12)).sort((a, b) => a.error - b.error);
  const close = trials.filter(
    (t) => t.error <= trials[0].error + Math.max(tiny * 10, trials[0].error * 0.05)
  );
  // Prefer the smallest change from the input frame on equivalent fits but
  // flag genuinely competing orientations for mandatory manual registration.
  close.sort((a, b) => angleBetween(I, a.pose.R) - angleBetween(I, b.pose.R));
  const choice = close[0];
  // An asymmetric defect can bias source PCA enough that only one of
  // several equivalent target orientations survives the seed shortlist.
  // Independently probe half turns about the target's principal axes.
  // Passing this sample means ambiguity is plausible, not proven symmetry.
  const halfTurnAmbiguity = () => {
    const probe = surfaceSamples(tgt, 160).points;
    const epsilon = Math.max(50 * tiny, D * 2e-6);
    return B.axes.some((axis) => {
      for (let j = 0; j < probe.length; j += 3) {
        const d = sub(probe.subarray(j, j + 3), B.mean);
        const turned = add(B.mean, sub(times(axis, 2 * dot(d, axis)), d));
        if (nearest(turned).d > epsilon) return false;
      }
      return true;
    });
  };
  const equivalent = close.some((t) => angleBetween(t.pose.R, choice.pose.R) > 0.35);
  const targetSymmetry = !equivalent && halfTurnAmbiguity();
  const ambiguous = equivalent || targetSymmetry;
  const result = refine(choice.pose, train, 30),
    { pose } = result;
  const before = measure(identity, reserve),
    after = measure(pose, reserve);
  const determinant = det(pose.R);
  if (
    !(Math.abs(determinant - 1) < 1e-9) ||
    pose.R.some((r, i) => pose.R.some((s, j) => Math.abs(dot(r, s) - I[i][j]) > 1e-9))
  )
    fail('Получена неустойчивая матрица поворота.');
  const capture = Math.max(D * 0.005, Math.min(D * 0.025, threshold * 3));
  const fraction = after.filter((r) => r.d <= capture).length / after.length;
  const overlap = measure(pose, train).filter((r) => r.d <= capture);
  const constrained = overlap.length >= 12 ? solve(overlap).condition : 0;
  const worse = objective(after) > objective(before) + Math.max(tiny * 10, D * 1e-5);
  let issue = '';
  if (result.condition < 1e-8 || constrained < 1e-8)
    issue = 'Недостаточно независимых направлений поверхности для определения всех шести степеней свободы.';
  else if (targetSymmetry)
    issue = 'Эталон выглядит симметричным при повороте на 180°. Положение отдельных элементов неоднозначно.';
  else if (ambiguous) issue = 'Найдено несколько почти равноценных ориентаций. Проверьте симметрию детали.';
  else if (!result.converged) issue = 'Не достигнута устойчивая сходимость ICP.';
  else if (fraction < 0.65 || overlap.length < train.length * 0.65)
    issue = 'Недостаточно перекрытия поверхностей. Проверьте единицы и исходное положение.';
  else if (objective(after) > capture * 0.5)
    issue = 'Велика остаточная ошибка совмещения. Проверьте масштаб и ориентацию детали.';
  else if (worse) issue = 'На отложенной выборке результат стал хуже исходного.';
  const report = {
    method: 'rigid_icp',
    status: issue ? 'UNKNOWN' : 'OK',
    version: 1,
    reason: issue
      ? issue + ' Сравнение остановлено. Используйте реперы или готовое совмещение.'
      : 'Проверьте ориентацию детали и базовые поверхности. При симметрии или неполном скане возможен ложный минимум. Отложенная выборка взята из той же работы.',
    rotation: pose.R,
    translation_mm: pose.t,
    determinant,
    scale_fitted: false,
    rotation_deg: (angleBetween(I, pose.R) * 180) / Math.PI,
    before_rms_mm: rms(before),
    after_rms_mm: rms(after),
    fit_trimmed_rms_mm: result.error,
    fit_count: train.length,
    sampled_duplicates_excluded: n - seen.size,
    check_count: reserve.length,
    check_max_mm: Math.max(...after.map((r) => r.d)),
    iterations: choice.iterations + result.iterations,
    starts: starts.length,
    candidate_count: poses.length,
    initialization: pose.seed,
    target_facets: ts.length,
    inlier_fraction: fraction,
    capture_mm: capture,
    condition_ratio: constrained,
    ambiguous,
    ambiguity_source: equivalent ? 'equivalent_poses' : targetSymmetry ? 'sampled_target_half_turn' : null,
    converged: result.converged,
    algorithm: 'point-to-plane, nearest triangle, Cauchy weights, 85% trimmed search objective',
    independence: 'same submission, reserved rows; not independent verification',
    expert_review_required: true,
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
  return {
    report,
    apply: (p) => {
      if (issue) fail('Совмещение требует уточнения.');
      return transform(pose, p.map(checked)).map(checked);
    },
  };
}
