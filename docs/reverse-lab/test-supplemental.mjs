import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeSubmission, parseSTL } from './core.mjs';
import { inspectMeshFeatures } from './supplemental.mjs';

const pack = (faces) => new Float64Array(faces.flat());
const pair = (a, b, t) => inspectMeshFeatures([pack(a), pack(b)], t);
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' != ' + y);
const kinds = ['vertices', 'midpoints', 'centroids'];
const file = (name) => new Uint8Array(readFileSync(new URL('./example/' + name, import.meta.url))).buffer;
const square = [
  [0, 0, 0, 3, 0, 0, 0, 3, 0],
  [0, 3, 0, 3, 0, 0, 3, 3, 0],
];
const offset = square.map((face) => face.map((x, k) => (k % 3 === 2 ? 0.125 : x)));

// Exact threshold, deduplication (including ±0), no mutation and progress.
const extra = [...square, square[1], [3, 0, 0, 0, 3, 0, -0, 0, 0]];
const meshes = [pack(extra), pack(offset)];
const copy = meshes.map((x) => x.slice());
const events = [];
const checked = inspectMeshFeatures(meshes, 0.125, (done, total) => events.push([done, total]));
assert.deepEqual(meshes, copy);
assert.equal(checked.threshold_mm, 0.125);
assert.equal(events[0][0], 0);
assert.equal(events.at(-1)[0], events[0][1]);
events.forEach(([done, total], i) => {
  assert.equal(total, events[0][1]);
  if (i) assert.ok(done > events[i - 1][0]);
});
for (const r of checked.directions) {
  assert.deepEqual(
    kinds.map((k) => r[k].count),
    [4, 5, 2]
  );
  assert.equal(r.count, 11);
  assert.equal(r.outside, 0);
  assert.equal(r.max_mm, 0.125);
}
for (const r of pair(square, offset, 0.12499).directions) assert.equal(r.outside, 11);
const near = [square[0], square[0].map((x, i) => (i === 0 ? 1e-10 : x))];
assert.equal(pair(near, square, 0.001).directions[0].vertices.count, 4);

// Cover only corner subtriangles. All sampled vertices and edge midpoints
// are on the target, but the centroid is inside its triangular gap.
const corners = [
  [0, 0, 0, 1.5, 0, 0, 0, 1.5, 0],
  [1.5, 0, 0, 3, 0, 0, 1.5, 1.5, 0],
  [0, 1.5, 0, 1.5, 1.5, 0, 0, 3, 0],
];
const hole = pair([square[0]], corners, 0.1).directions[0];
assert.deepEqual(hole.worst.xyz_mm, [1, 1, 0]);
assert.equal(hole.worst.kind, 'centroids');
assert.equal(hole.outside, 1);
close(hole.max_mm, Math.sqrt(0.125));

for (const t of [NaN, Infinity, -1, 0, 1e7, '1', null]) assert.throws(() => inspectMeshFeatures(meshes, t));
for (const bad of [
  null,
  [],
  new Float32Array(9),
  new Float64Array(),
  new Float64Array(8),
  new Float64Array(9),
  new Float64Array(900009),
  new Float64Array(9).fill(Infinity),
  new Float64Array(9).fill(1e7),
]) {
  assert.throws(() => inspectMeshFeatures([meshes[0], bad], 0.1));
  assert.throws(() => inspectMeshFeatures([bad, meshes[1]], 0.1));
}
assert.throws(() => inspectMeshFeatures([meshes[0]], 0.1));
assert.throws(
  () =>
    inspectMeshFeatures(meshes, 0.1, (n) => {
      if (n > 0) throw Error('cancel');
    }),
  /cancel/
);

// Independent reference: solve a 2x2 least-squares system for projection
// coordinates and clamp to each segment if outside, visiting every face.
const minus = (p, q) => p.map((x, k) => x - q[k]);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const points = (f) => [f.slice(0, 3), f.slice(3, 6), f.slice(6, 9)];
function distance(p, face) {
  const [a, b, c] = points(face),
    u = minus(b, a),
    v = minus(c, a),
    q = minus(p, a);
  const uu = dot(u, u),
    uv = dot(u, v),
    vv = dot(v, v),
    qu = dot(q, u),
    qv = dot(q, v),
    det = uu * vv - uv * uv;
  const s = (vv * qu - uv * qv) / det,
    t = (uu * qv - uv * qu) / det;
  if (s >= 0 && t >= 0 && s + t <= 1) return Math.hypot(...q.map((x, k) => x - s * u[k] - t * v[k]));
  function edge(x, y) {
    const l = minus(y, x),
      d = minus(p, x),
      h = Math.max(0, Math.min(1, dot(l, d) / dot(l, l)));
    return Math.hypot(...d.map((z, k) => z - h * l[k]));
  }
  return Math.min(edge(a, b), edge(b, c), edge(c, a));
}
let seed = 519;
function mesh(n) {
  return Array.from({ length: n }, () =>
    Array.from({ length: 9 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 2 ** 32 - 0.5) * 8;
    })
  );
}
for (let trial = 0; trial < 10; trial++) {
  const a = mesh(5 + trial),
    b = mesh(8 + trial),
    threshold = 0.4 + 0.05 * trial;
  const actual = pair(a, b, threshold);
  assert.deepEqual(actual, pair(a.slice().reverse(), b.slice().reverse(), threshold));
  for (const [source, target, r] of [
    [a, b, actual.directions[0]],
    [b, a, actual.directions[1]],
  ]) {
    const independent = { vertices: [], midpoints: [], centroids: [] };
    for (const f of source) {
      const ps = points(f);
      independent.vertices.push(...ps);
      ps.forEach((p, j) => independent.midpoints.push(p.map((x, k) => (x + ps[(j + 1) % 3][k]) / 2)));
      independent.centroids.push([0, 1, 2].map((k) => (ps[0][k] + ps[1][k] + ps[2][k]) / 3));
    }
    const nearest = (p) => Math.min(...target.map((f) => distance(p, f)));
    let max = 0,
      outside = 0;
    for (const k of kinds) {
      const ds = independent[k].map(nearest);
      const n = ds.filter((d) => d > threshold).length;
      assert.deepEqual(r[k], { count: ds.length, outside: n });
      max = Math.max(max, ...ds);
      outside += n;
    }
    close(max, r.max_mm);
    close(max, r.worst.distance_mm);
    close(max, nearest(r.worst.xyz_mm));
    close(Math.hypot(...r.worst.normal), 1);
    assert.equal(r.outside, outside);
  }
}

// Regression: the area sample misses a 1 mm tab entirely in one facet order.
function stl(faces) {
  const buffer = new ArrayBuffer(84 + 50 * faces.length),
    d = new DataView(buffer);
  d.setUint32(80, faces.length, true);
  faces.forEach((t, i) => t.forEach((x, j) => d.setFloat32(96 + 50 * i + 4 * j, x, true)));
  return buffer;
}
const A = [0, 0, 0, 1, 0, 0, 0, 100, 0],
  B = [1, 0, 0, 100, 0, 0, 100, 100, 0],
  C = [1, 0, 0, 100, 100, 0, 0, 100, 0],
  D = [1, 0, 0, 0, 0, 0, 0.5, -1, 0];
let initial;
for (const target of [
  [A, B, C, D],
  [A, D, B, C],
]) {
  const r = await analyzeSubmission({
    scan: stl([A, B, C]),
    mesh: stl(target),
    scanName: 'panel.stl',
    scale: 1,
    meshScale: 1,
    tol: 0.15,
    aligned: true,
    includeMap: true,
  });
  assert.equal(r.surface_comparison.source_to_reference.within, 1);
  assert.equal(r.surface_comparison.reference_to_source.within, initial ? 4095 / 4096 : 1);
  const inspected = inspectMeshFeatures(r.map_geometry, 0.15);
  if (initial) assert.deepEqual(inspected, initial);
  initial = inspected;
  const [forward, reverse] = inspected.directions;
  assert.equal(forward.outside, 0);
  assert.equal(reverse.max_mm, 1);
  assert.equal(reverse.worst.kind, 'vertices');
  assert.deepEqual(reverse.worst.xyz_mm, [0.5, -1, 0]);
  assert.deepEqual(
    kinds.map((k) => reverse[k].outside),
    [1, 2, 1]
  );
}

function example(work, cad) {
  console.time(work);
  const { directions } = inspectMeshFeatures(
    [work, cad].map((name) => pack(parseSTL(file(name)))),
    0.15
  );
  console.timeEnd(work);
  console.log(
    work,
    directions.map(({ count, outside, max_mm }) => ({ count, outside, max_mm }))
  );
  return directions;
}
const [fwd, rev] = example('plate-work.step', 'plate.step');
assert.ok(fwd.max_mm > 3 && fwd.max_mm <= 4);
assert.equal(rev.worst.kind, 'midpoints');
close(rev.max_mm, 5); // Hole wall in the CAD at the midplane of a 10 mm plate.
const [x, y, z] = rev.worst.xyz_mm;
close(Math.hypot(x - 29, y - 19), 4);
close(z, 0);

if (process.argv.includes('--bench')) {
  const [a, b] = example('tless19-reconstructed.stl', 'tless19-cad.stl');
  assert.deepEqual([a.count, b.count], [69914, 14078]);
  close(a.max_mm, 3.0414784324443955);
  close(b.max_mm, 17.84120836293286);
}
console.log('Supplemental mesh checks passed.');
