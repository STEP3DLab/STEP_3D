import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { datumSurfaces, datumProposal, fitDatums, solveDatumFrames } from './datum.mjs';
import { parseSTL, analyzeSubmission, evaluateCriteria } from './core.mjs';

const file = (name) => new Uint8Array(readFileSync(new URL('./example/' + name, import.meta.url))).buffer;
const box = (w, h, d) => {
  const v = Array.from({ length: 8 }, (_, i) => [i & 1 ? w : 0, i & 2 ? h : 0, i & 4 ? d : 0]);
  return [
    [0, 2, 3],
    [0, 3, 1],
    [4, 5, 7],
    [4, 7, 6],
    [0, 1, 5],
    [0, 5, 4],
    [2, 6, 7],
    [2, 7, 3],
    [0, 4, 6],
    [0, 6, 2],
    [1, 3, 7],
    [1, 7, 5],
  ].map((tri) => tri.flatMap((i) => v[i]));
};
const transform = (mesh, f) => mesh.map((t) => [0, 3, 6].flatMap((k) => f(t.slice(k, k + 3))));
const packed = (mesh) => new Float64Array(mesh.flat());
const distance = (p, q) => Math.hypot(...p.map((x, i) => x - q[i]));
const nominal = box(46, 27, 15);
const set = datumSurfaces(nominal),
  spec = { source: [0, 4, 8], target: [0, 4, 8] };
assert.equal(set.planes.length, 6);
assert.ok(set.closed);
assert.equal(set.planes[0].area, 46 * 27);
assert.deepEqual(set.planes[0].span, [46, 27]);
assert.ok(datumProposal(set, set).ambiguous, 'Opposite faces of a box must not be trusted automatically');
const assertRigid = (r) => {
  assert.equal(r.method, 'datum_planes');
  assert.equal(r.status, 'OK');
  assert.equal(r.physical_accuracy, 'UNKNOWN');
  assert.equal(r.expert_review_required, true);
  assert.equal(r.scale_fitted, false);
  assert.equal(r.check, undefined);
  assert.ok(Math.abs(r.determinant - 1) < 1e-10);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      assert.ok(
        Math.abs(r.rotation[i].reduce((v, x, k) => v + x * r.rotation[j][k], 0) - Number(i === j)) < 1e-10
      );
};
for (let i = 0; i < 12; i++) {
  const t = i * 0.81,
    a = Math.cos(t),
    b = Math.sin(t),
    s = Math.sin(2 * t),
    c = Math.cos(2 * t);
  const move = ([x, y, z]) => [
    x * a - y * b + 199999,
    c * (x * b + y * a) - s * z - 21234,
    s * (x * b + y * a) + c * z + 9000,
  ];
  const src = transform(nominal, move);
  const fit = fitDatums(src, nominal, spec);
  assertRigid(fit.report);
  assert.ok(fit.report.fit.max < 1e-7);
  for (const p of [
    [0, 0, 0],
    [12, 8, 2],
    [-29, -15, 3],
    [46, 27, 15],
  ])
    assert.ok(distance(p, fit.apply(move(p))) < 1e-7);
  assert.deepEqual(fit.report, solveDatumFrames(datumSurfaces(packed(src)), set, spec).report);
}
const shell = nominal.map((t) => [...t.slice(0, 3), ...t.slice(6, 9), ...t.slice(3, 6)]);
assert.ok(distance(fitDatums(shell, nominal, spec).apply([1, 4, 5]), [1, 4, 5]) < 1e-10);
const enlarged = box(46, 27, 16);
const fit = fitDatums(enlarged, nominal, spec);
assert.equal(fit.apply([46, 27, 16])[2], 16, 'Height defect must survive registration');
assert.equal(fit.report.fit.max, 0);
const tilted = transform(nominal, ([x, y, z]) => [x, y + z * 0.01, z]);
const residual = fitDatums(tilted, nominal, spec).report;
assert.ok(residual.planes[0].max_mm < 1e-8);
assert.ok(Math.abs(residual.planes[1].max_mm - 0.075) < 1e-8);
assert.ok(Math.abs(residual.planes[1].rms_mm - 0.15 / Math.sqrt(12)) < 1e-8);
assert.ok(Math.abs(residual.planes[1].angle_deg - (Math.atan(0.01) * 180) / Math.PI) < 1e-8);
const sheared = transform(nominal, ([x, y, z]) => [x + y * 0.3, y + z * 0.2, z]);
const moved = transform(sheared, ([x, y, z]) => [z - 13, x + 100, y - 21]);
const oblique = fitDatums(moved, sheared, spec);
assert.ok(distance(oblique.apply([2, 110, -12]), [10, 9, 15]) < 1e-8);
assert.throws(() => fitDatums(sheared, nominal, spec), /невязка/);
assert.throws(() => fitDatums(nominal, nominal), /Выберите/);
assert.throws(() => fitDatums(nominal, nominal, { ...spec, source: [0, 4, 1] }), /разные/);
assert.throws(() => fitDatums(nominal, nominal, { ...spec, source: [0, 2, 4] }), /параллельным/);
assert.throws(() => fitDatums(nominal, nominal, { ...spec, source: [0, 4, 2] }), /третье/);
assert.throws(() => fitDatums(nominal, nominal, { ...spec, source: [0, 4, 10] }), /ориентация/);
assert.throws(() => fitDatums(nominal, nominal, { ...spec, source: [0, 4, 120] }), /Выберите/);
assert.throws(
  () =>
    fitDatums(
      transform(nominal, ([x, y, z]) => [-x, y, z]),
      nominal,
      spec
    ),
  /ориентация/
);
assert.throws(() => datumSurfaces(new Float64Array(9)), /Вырожденная/);
assert.throws(() => datumSurfaces([Array(9).fill(NaN)]), /Координаты/);
assert.equal(datumProposal(set, datumSurfaces(nominal.slice(0, 2))), null);
const work = parseSTL(file('icp-work.stl')),
  cad = parseSTL(file('icp-cad.stl'));
const pose = JSON.parse(new TextDecoder().decode(file('icp-source.json'))).work_from_cad;
const suggested = datumProposal(datumSurfaces(packed(work)), datumSurfaces(packed(cad)));
assert.ok(suggested && !suggested.ambiguous);
const bracket = fitDatums(work, cad, JSON.parse(JSON.stringify(suggested)));
assertRigid(bracket.report);
for (const p of [
  [0, 0, 0],
  [23, 7, 9],
  [-8, -15, 20],
]) {
  const transformed = pose.rotation.map((r, i) => r.reduce((v, x, j) => v + x * p[j], pose.translation_mm[i]));
  assert.ok(distance(bracket.apply(transformed), p) < 1e-5);
}
const aligned = transform(work, bracket.apply);
const resubmitted = datumProposal(datumSurfaces(packed(aligned)), datumSurfaces(packed(cad)));
const secondFit = fitDatums(work, cad, resubmitted);
assert.ok(distance(secondFit.apply([0, 0, 0]), bracket.apply([0, 0, 0])) < 1e-6);
const x = datumSurfaces(parseSTL(file('plate-work.step'))),
  y = datumSurfaces(parseSTL(file('plate.step')));
const plate = datumProposal(x, y);
assert.ok(plate.ambiguous);
const result = solveDatumFrames(x, y, plate);
assert.ok(distance(result.apply([1, 2, 3]), [1, 2, 3]) < 1e-8);
const payload = {
  scan: file('icp-work.stl'),
  mesh: file('icp-cad.stl'),
  scanName: 'bracket.stl',
  scale: 1,
  meshScale: 1,
  tol: 0.15,
  includeMap: true,
};
const preview = await analyzeSubmission({ ...payload, prepareDatums: true });
assert.equal(preview.datum_preview, true);
assert.equal(preview.comparison, undefined);
assert.equal(preview.registration, undefined);
const registered = await analyzeSubmission({
  ...payload,
  datums: datumProposal(...preview.map_geometry.map(datumSurfaces)),
});
assertRigid(registered.registration);
assert.equal(registered.source.prealignment_status, 'datum_planes_requires_review');
assert.ok(registered.comparison.max > 0.39);
assert.ok(registered.comparison.max < 0.41);
const decision = evaluateCriteria(
  {
    schema: 'reverse-lab-rubric-1',
    name: 'Test',
    mesh_sha256: registered.source.mesh_sha256,
    mesh_mm_per_unit: 1,
    rules: [
      {
        id: 'one',
        label: 'One',
        metric: 'surface_forward_rms',
        limit: 1,
        weight: 100,
        critical: false,
        surface_method: 'bidirectional-surface-sampling-v1',
        surface_samples: 4096,
      },
    ],
  },
  registered
);
assert.equal(decision.registration_review, true);
assert.equal(decision.disposition, 'REVIEW_REQUIRED');
await assert.rejects(analyzeSubmission({ ...payload, datums: suggested, icp: true }), /один способ/);
await assert.rejects(analyzeSubmission({ ...payload, prepareDatums: true, aligned: true }), /один способ/);
await assert.rejects(analyzeSubmission({ ...payload, datums: suggested, mesh: null }), /две поверхности/);
console.log(
  'PASS datum planes: 12 rigid poses, 3-2-1 constraints, angular residuals, orientation, STEP and STL fixtures'
);
