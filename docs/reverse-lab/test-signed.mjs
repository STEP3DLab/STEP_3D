import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diagnoseSTL, analyzeSubmission } from './core.mjs';
import { classifySigned, signedRefIssue, summarizeSigned } from './signed.mjs';
import { signedEvidence } from './signed-ui.mjs';

const verts = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];
const faces = [
  [0, 2, 1],
  [0, 3, 2],
  [4, 5, 6],
  [4, 6, 7],
  [0, 1, 5],
  [0, 5, 4],
  [1, 2, 6],
  [1, 6, 5],
  [2, 3, 7],
  [2, 7, 6],
  [3, 0, 4],
  [3, 4, 7],
];
const box = (v = verts) => faces.map((face) => face.flatMap((i) => v[i]));
const pack = (m) => Float64Array.from(m.flat());
const signed = (mesh, points) => classifySigned(pack(mesh), points, diagnoseSTL(mesh));
const cube = box();
const points = [
  [0.5, 0.5, 0.5, 0.5],
  [1.01, 0.5, 0.5, 0.01],
  [0.5, 0.5, 1.1, 0.1],
  [1, 0.5, 1, 0],
  [1, 0.5, 0.5, 1e-16],
  [1, 0.5, 0, 1e-2],
  [1.1, 1.1, 1.1, Math.sqrt(0.03)],
  [-0.2, 0.5, 0.5, 0.2],
];
const d = signed(cube, points);
assert.equal(d.status, 'OK');
assert.deepEqual(d.values, [-0.5, 0.01, 0.1, 0, null, null, Math.sqrt(0.03), 0.2]);
assert.deepEqual(d.counts, { negative: 1, positive: 4, zero: 1, near: 1, ambiguous: 1 });
assert.deepEqual(
  signed(
    cube.map((t) => [...t.slice(3, 6), ...t.slice(0, 3), ...t.slice(6)]),
    points
  ).values,
  d.values
);
const stats = summarizeSigned(d, points, 0.1);
assert.deepEqual([stats.min_mm, stats.max_mm, stats.below, stats.above, stats.peaks[0].sample], [-0.5, 0.2, 1, 2, 1]);
assert.equal(stats.contributes_to_score, false);
assert.equal(stats.sample_signs, '-++0~?++');
assert.equal(signedEvidence({ signed_deviations: stats }).length, 6 + stats.peaks.length);
assert.equal(signedEvidence({}).length, 0);
assert.throws(() => summarizeSigned(d, points, 0));
assert.throws(() => signed(cube, [[1, 2, 3, -0.03]]));
assert.throws(() => signed(cube, [[1, 2, 3, NaN]]));
assert.throws(() => classifySigned(pack(cube.slice(1)), points, diagnoseSTL(cube)));
assert.match(signedRefIssue(diagnoseSTL(cube.slice(1))), /открытых/);
assert.match(signedRefIssue(diagnoseSTL([...cube, ...cube.map((t) => t.map((x) => x + 3))])), /связный/);
for (const mesh of [
  cube.slice(1),
  [...cube, cube[0]],
  [[...cube[0].slice(3, 6), ...cube[0].slice(0, 3), ...cube[0].slice(6)], ...cube.slice(1)],
])
  assert.equal(signed(mesh, points).status, 'BLOCKED');
const crossing = box(verts.map((p, i) => (i === 6 ? [0.6, 0.6, -0.5] : p)));
assert(diagnoseSTL(crossing).closed_oriented_edge_and_link_conditions);
assert.match(signed(crossing, points).reason, /самопересечение/);

// Analytic oracle, including translated and reflected coordinate frames.
for (const scale of [1e-3, 1, 1e3]) {
  const pose = ([x, y, z]) => [
    50000 + (x * 0.8 - y * 0.6) * scale,
    50000 + (x * 0.6 + y * 0.8) * scale,
    30000 - z * scale,
  ];
  const qs = [],
    expected = [];
  for (let i = 1; i <= 2000; i++) {
    const xyz = [0.423101, 0.732115, 0.137517].map((k) => ((i * k) % 1) * 1.6 - 0.3);
    const inside = xyz.every((t) => t > 0 && t < 1);
    const distance =
      scale *
      (inside
        ? -Math.min(...xyz.map((t) => Math.min(t, 1 - t)))
        : Math.hypot(...xyz.map((t) => Math.max(0, -t, t - 1))));
    qs.push([...pose(xyz), Math.abs(distance)]);
    expected.push(distance);
  }
  const picked = signed(box(verts.map(pose)), qs);
  assert.equal(picked.status, 'OK');
  assert.deepEqual(picked.values, expected);
}

const ab = (f) => Uint8Array.from(readFileSync('example/' + f)).buffer;
const cad = ab('plate.step');
const r = await analyzeSubmission({
  scan: ab('plate-work.step'),
  mesh: cad,
  scanName: 'work.step',
  scale: 1,
  meshScale: 1,
  tol: 0.1,
  includeMap: true,
  aligned: true,
});
const slices = r.surface_comparison.source_samples;
const before = JSON.stringify(slices);
const actual = classifySigned(r.map_geometry[1], slices, r.mesh_topology);
assert.equal(JSON.stringify(slices), before);
const exact = summarizeSigned(actual, slices, 0.1, false),
  spaced = summarizeSigned(actual, slices, 0.1, true);
assert.equal(exact.peaks.length, 9);
assert.equal(spaced.peaks.length, 9);
assert(Math.abs(exact.max_mm - 3.586120046757556) < 1e-6);
assert(Math.abs(exact.min_mm + 0.5009539235573569) < 1e-6);
assert.equal(exact.above, 28);
assert.equal(exact.below, 255);
for (const [i, p] of spaced.peaks.entries()) {
  assert.equal(p.signed_mm, actual.values[p.sample - 1]);
  assert.deepEqual(p.xyz_mm, slices[p.sample - 1].slice(0, 3));
  assert(
    spaced.peaks
      .slice(0, i)
      .every((q) => Math.hypot(...q.xyz_mm.map((x, j) => x - p.xyz_mm[j])) > spaced.min_separation_mm)
  );
}
console.log(
  'PASS signed surface: 6000 analytic probes, inversion, edge and near-zero guards, open and self-crossing CAD, STEP, measured peaks and threshold boundaries'
);
