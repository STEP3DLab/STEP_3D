import { triangle, buildTriangleBVH, nearestTriangle } from './core.mjs?v=210';

// Unsigned distances in mm from a finite, deterministic set to the other
// tessellation. This is neither a bound on all deviations nor a score.
// No camera, display decimation, sample budget or area weighting is involved.
export function inspectMeshFeatures(meshes, threshold, progress = () => {}) {
  if (!Array.isArray(meshes) || meshes.length !== 2)
    throw new Error('Для проверки нужны две треугольные сетки в миллиметрах.');
  if (!Number.isFinite(threshold) || threshold < 1e-6 || threshold > 1e6)
    throw new Error('Порог проверки должен быть от 0,000001 до 1 000 000 мм.');

  function prepare(coords) {
    if (!(coords instanceof Float64Array) || !coords.length || coords.length % 9 || coords.length > 900000)
      throw new Error('Для каждой сетки требуется от 1 до 100 000 треугольников.');
    for (const x of coords)
      if (!Number.isFinite(x) || Math.abs(x) > 1e6)
        throw new Error('Координаты сетки должны быть в пределах ±1 000 000 мм.');
    // Stable ordering also picks a repeatable incident face normal at a shared
    // vertex or edge. Never reorder the user's original geometry in place.
    const offsets = Uint32Array.from({ length: coords.length / 9 }, (_, i) => i * 9);
    offsets.sort((a, b) => {
      for (let k = 0; k < 9; k++) {
        const d = coords[a + k] - coords[b + k];
        if (d) return d;
      }
      return 0;
    });
    return { offsets, read: (i) => triangle(Array.from(coords.subarray(i, i + 9))) };
  }
  const work = prepare(meshes[0]),
    cad = prepare(meshes[1]);
  const kinds = ['vertices', 'midpoints', 'centroids'];
  const total = kinds.length * (work.offsets.length + cad.offsets.length);
  const step = Math.ceil(total / 200);
  let done = 0;
  progress(0, total);

  function direction(src, dst) {
    const tree = buildTriangleBVH(Array.from(dst.offsets, dst.read));
    // One cumulative BVH traversal budget per direction, as in the main
    // comparison. Exceeding any limit aborts the entire inspection.
    const budget = { nodes: 0, pairs: 0, pruned: 0 };
    const result = { count: 0, outside: 0, max_mm: -1, worst: null };
    for (const kind of kinds) {
      // Only one set at a time (at most 300 000 coordinates). Number.toString
      // is round-trippable; no spatial rounding or tolerance-based merging.
      const seen = new Set();
      const stats = (result[kind] = { count: 0, outside: 0 });
      function check(p, t) {
        const key = p.join(',');
        if (seen.has(key)) return;
        seen.add(key);
        const d = Math.sqrt(nearestTriangle(tree, p, budget));
        if (!Number.isFinite(d)) throw new Error('Не удалось вычислить расстояние до сетки.');
        stats.count++;
        result.count++;
        if (d > threshold) {
          stats.outside++;
          result.outside++;
        }
        if (d > result.max_mm) {
          result.max_mm = d;
          result.worst = {
            xyz_mm: p.map((x) => x || 0),
            distance_mm: d,
            kind,
            normal: t.n.map((x) => x / Math.sqrt(t.nn) || 0),
          };
        }
      }
      const mid = (a, b) => a.map((x, i) => (x + b[i]) / 2);
      for (const i of src.offsets) {
        const t = src.read(i),
          { a, b, c } = t;
        if (kind === 'vertices') {
          check(a, t);
          check(b, t);
          check(c, t);
        } else if (kind === 'midpoints') {
          check(mid(a, b), t);
          check(mid(b, c), t);
          check(mid(c, a), t);
        } else {
          // A fixed summation order gives the same centroid for repeated
          // faces with cyclically permuted or reversed vertices.
          const [u, v, w] = [a, b, c].sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
          check(
            u.map((x, j) => (x + v[j] + w[j]) / 3),
            t
          );
        }
        done++;
        if (done === total || done % step === 0) progress(done, total);
      }
    }
    return result;
  }
  return { threshold_mm: threshold, directions: [direction(work, cad), direction(cad, work)] };
}
