import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fitICP } from './icp.mjs';
import { runBatch } from './batch.mjs';
import { rankContest } from './contest.mjs';
import { analyzeSubmission, surfaceSamples, evaluateCriteria, criteriaFingerprint } from './core.mjs';

const a = [3, 1, 1],
  b = [43, 2, 1],
  c = [1, 31, 2],
  d = [4, 5, 21];
const mesh = [
  [...a, ...c, ...b],
  [...a, ...b, ...d],
  [...b, ...c, ...d],
  [...c, ...a, ...d],
];
const transform = (mesh, f) =>
  mesh.map((t) => [...f(t.slice(0, 3)), ...f(t.slice(3, 6)), ...f(t.slice(6, 9))]);
const angle = 1.6;
const f = ([x, y, z]) => [
  x * Math.cos(angle) - y * Math.sin(angle) + 12,
  x * Math.sin(angle) + y * Math.cos(angle) - 20,
  z + 100,
];
const moved = transform(mesh, f);
const error = (fit, p, f) => Math.hypot(...fit.apply(f(p)).map((v, i) => v - p[i]));
const assertRigid = ({ report: r }) => {
  assert.equal(r.method, 'rigid_icp');
  assert.equal(r.scale_fitted, false);
  assert.equal(r.expert_review_required, true);
  assert.equal(r.physical_accuracy, 'UNKNOWN');
  assert.ok(Math.abs(r.determinant - 1) < 1e-10);
  const R = r.rotation;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      assert.ok(Math.abs(R[i].reduce((s, v, k) => s + v * R[j][k], 0) - Number(i === j)) < 1e-10);
};
const fit = fitICP(moved, mesh, 1, 1, 0.15);
assertRigid(fit);
assert.equal(fit.report.status, 'OK');
assert.equal(fit.report.fit_count + fit.report.check_count, 2048);
assert.equal(fit.report.check_count, 512);
assert.ok(fit.report.before_rms_mm > 50);
assert.ok(fit.report.after_rms_mm < 1e-8);
assert.ok(error(fit, [8, 1, 1], f) < 1e-8);
assert.deepEqual(fit.report, fitICP(moved, mesh, 1, 1, 0.15).report);

const samples = surfaceSamples(moved, 2048).points;
const exactCloud = fitICP(samples, mesh, 1, 1, 0.15);
assert.equal(exactCloud.report.status, 'OK');
assert.ok(exactCloud.report.iterations > 0);
assert.ok(error(exactCloud, [8, 1, 1], f) < 1e-7);
const noisy = samples.slice();
for (let i = 0; i < noisy.length; i++) noisy[i] += Math.sin(i * 9.3129) * 0.01;
for (let i = 0; i < noisy.length; i += 60) noisy[i] += 80;
const cloud = fitICP(noisy, mesh, 1, 1, 0.15);
assertRigid(cloud);
assert.equal(cloud.report.status, 'OK');
assert.ok(error(cloud, [8, 1, 1], f) < 0.01);
assert.ok(cloud.report.after_rms_mm > 1, 'reserved RMS must retain outliers');
assert.ok(cloud.report.inlier_fraction < 1 && cloud.report.inlier_fraction > 0.9);

let worst = 0;
for (let i = 0; i < 16; i++) {
  const t = (i + 1) * 1.251,
    s = Math.sin(t),
    c = Math.cos(t),
    u = Math.sin(3 * t),
    v = Math.cos(3 * t);
  const g = ([x, y, z]) => [
    x * c - y * s + 10000,
    (x * s + y * c) * v - z * u - 20000,
    (x * s + y * c) * u + z * v + 50000,
  ];
  const result = fitICP(
    transform(mesh, g).map((t) => t.map((x) => x / 10)),
    mesh.map((t) => t.map((x) => x / 1000)),
    10,
    1000,
    0.05
  );
  assertRigid(result);
  assert.equal(result.report.status, 'OK');
  worst = Math.max(worst, error(result, [7, 9, 3], g));
}
assert.ok(worst < 1e-6);
const boxPoints = Array.from({ length: 8 }, (_, i) => [i & 1 ? 40 : 0, i & 2 ? 20 : 0, i & 4 ? 10 : 0]);
const box = [
  [0, 1, 3],
  [0, 3, 2],
  [4, 5, 7],
  [4, 7, 6],
  [0, 1, 5],
  [0, 5, 4],
  [2, 3, 7],
  [2, 7, 6],
  [0, 2, 6],
  [0, 6, 4],
  [1, 3, 7],
  [1, 7, 5],
].map((tri) => tri.flatMap((i) => boxPoints[i]));
for (const [source, target] of [
  [box, box],
  [moved.slice(0, 1), mesh.slice(0, 1)],
  [transform(moved, ([x, y, z]) => [-x, y, z]), mesh],
  [moved.map((t) => t.map((x) => x * 1.1)), mesh],
]) {
  const result = fitICP(source, target, 1, 1, 0.15);
  assertRigid(result);
  assert.equal(result.report.status, 'UNKNOWN');
  if (source === box) assert.ok(result.report.ambiguous);
  assert.throws(() => result.apply([1, 2, 3]));
}
assert.throws(() => fitICP(new Float64Array(48), mesh, 1, 1, 0.15), /24/);
assert.throws(() => fitICP(new Float64Array(300), mesh, 1, 1, 0.15), /различных/);
const repeated = new Float64Array(2 * 1024 * 3);
repeated.set(samples.subarray(0, 1024 * 3));
repeated.set(repeated.subarray(0, 1024 * 3), 1024 * 3);
const dedup = fitICP(repeated, mesh, 1, 1, 0.15);
assert.equal(dedup.report.sampled_duplicates_excluded, 1024);
assert.equal(dedup.report.fit_count + dedup.report.check_count, 1024);
assert.throws(() => fitICP(moved, null, 1, 1, 0.15), /CAD/);
assert.throws(() => fitICP(moved, mesh, 1, 2, 0.15), /единицы/);
assert.throws(() => fitICP(moved, mesh, 1, 1, NaN));
assert.throws(() =>
  fitICP(
    moved.map((t) => t.map(() => 1e8)),
    mesh,
    1,
    1,
    0.15
  )
);

function stl(tris) {
  const buf = new ArrayBuffer(84 + 50 * tris.length),
    view = new DataView(buf);
  view.setUint32(80, tris.length, true);
  tris.forEach((face, i) => face.forEach((x, j) => view.setFloat32(96 + 50 * i + 4 * j, x, true)));
  return buf;
}
function csv(points) {
  const rows = ['x,y,z'];
  for (let j = 0; j < points.length; j += 3) rows.push(points.subarray(j, j + 3).join(','));
  return new TextEncoder().encode(rows.join('\n')).buffer;
}
const data = {
  scan: stl(moved),
  scanName: 'moved.stl',
  mesh: stl(mesh),
  scale: 1,
  meshScale: 1,
  tol: 0.15,
  icp: true,
};
const aligned = await analyzeSubmission(data);
assert.equal(aligned.registration.status, 'OK');
assert.equal(aligned.source.prealignment_status, 'icp_requires_review');
assert.equal(aligned.surface_comparison.source_to_reference.within, 1);
assert.ok(aligned.surface_comparison.reference_to_source.rms < 1e-5);

function scoreGeometry(r) {
  const surface = !!r.surface_comparison;
  return evaluateCriteria(
    {
      schema: 'reverse-lab-rubric-1',
      name: 'ICP',
      mesh_sha256: r.source.mesh_sha256,
      mesh_mm_per_unit: 1,
      rules: [
        {
          id: 'D',
          label: 'Distance',
          metric: surface ? 'surface_forward_rms' : 'rms',
          ...(surface ? { surface_method: 'bidirectional-surface-sampling-v1', surface_samples: 4096 } : {}),
          limit: 1,
          weight: 100,
          critical: true,
        },
      ],
    },
    r
  );
}
assert.equal(scoreGeometry(aligned).score, 100);
assert.equal(scoreGeometry(aligned).disposition, 'REVIEW_REQUIRED');
const mirrored = transform(moved, ([x, y, z]) => [-x, y, z]);
for (const [part, target] of [
  [moved.slice(0, 1), mesh.slice(0, 1)],
  [mirrored, mesh],
  [moved.map((t) => t.map((x) => x * 1.1)), mesh],
  [box, box],
]) {
  for (const cloudMode of [false, true]) {
    const input = {
      ...data,
      mesh: stl(target),
      includeMap: true,
      scanName: cloudMode ? 'test.csv' : 'test.stl',
      scan: cloudMode ? csv(surfaceSamples(part, 2048).points) : stl(part),
    };
    const blocked = await analyzeSubmission(input);
    assert.equal(
      blocked.registration.status,
      'UNKNOWN',
      JSON.stringify({ cloudMode, report: blocked.registration })
    );
    assert.equal(blocked.source.geometry_comparison_blocked, true);
    assert.equal(blocked.comparison, null);
    assert.ok(!blocked.map_geometry && !blocked.measurements && !blocked.site_coverage);
    if (!cloudMode) assert.equal(blocked.surface_comparison.reference_to_source, null);
    else
      await assert.rejects(() =>
        analyzeSubmission({ ...input, expert: { mode: 'auto', count: 50, radius: 1 } })
      );
    const score = scoreGeometry(blocked);
    assert.equal(score.score, null);
    assert.equal(score.disposition, 'REVIEW_REQUIRED');
    assert.equal(score.critical_unknown, true);
    assert.deepEqual(score.score_interval, [0, 100]);
    if (cloudMode) {
      const counts = structuredClone(score.rubric);
      counts.rules[0].metric = 'point_count';
      assert.equal(
        evaluateCriteria(counts, blocked).score,
        null,
        'blocked ICP cannot yield a score from raw counts'
      );
    }
  }
}
// A blocked registration cannot enter the standings, even if a jury
// action is supplied; a successful automatic fit still needs a review note.
const config = scoreGeometry(aligned).rubric;
const batch = await runBatch(
  {
    frozen: { config, sha: await criteriaFingerprint(config) },
    mesh: new File([data.mesh], 'reference.stl'),
    scale: 1,
    meshScale: 1,
    tol: 0.15,
    icp: true,
    aligned: false,
    radius: 0.15,
    files: [new File([stl(mirrored)], 'mirror.stl'), new File([data.scan], 'other.stl')],
  },
  { analyzeSubmission, evaluateCriteria, criteriaFingerprint }
);
assert.equal(batch.rows[0].error, 'ALIGNMENT');
assert.equal(batch.rows[0].score, null);
assert.equal(batch.rows[1].icp.status, 'OK');
assert.equal(batch.rows[1].score, 100);
assert.equal(
  rankContest(batch, { A001: { action: 'accept', note: 'Override' }, A002: { action: 'accept' } }).approved,
  0
);
const decision = rankContest(batch, {
  A001: { action: 'exclude', note: 'Check registration' },
  A002: { action: 'accept', note: 'Verified pose' },
});
assert.equal(decision.final, true);
assert.equal(decision.rows[0].id, 'A002');
assert.equal(decision.rows[0].place, 1);
assert.equal(decision.rows[1].place, null);

const work = { ...data, scan: csv(noisy), scanName: 'cloud.csv' };
const checked = await analyzeSubmission(work);
assert.equal(checked.registration.status, 'OK');
assert.ok(checked.comparison.max > 10 && checked.comparison.within < 1);
assert.equal(checked.point_count, noisy.length / 3);
const evidence = await analyzeSubmission({ ...work, expert: { mode: 'auto', count: 50, radius: 2 } });
assert.equal(evidence.rows.length, 50);
for (const input of [work, data]) {
  await assert.rejects(() => analyzeSubmission({ ...input, aligned: true }));
  await assert.rejects(() => analyzeSubmission({ ...input, registration: new ArrayBuffer(1) }));
  await assert.rejects(() => analyzeSubmission({ ...input, mesh: null }));
}
// Both synthetic dimensional errors must survive alignment, including
// the small bore; RMS for the reserved subset is separate from the score.
const example = (name) => readFileSync(new URL('./example/icp-' + name, import.meta.url));
const synthetic = JSON.parse(example('source.json'));
const bracket = await analyzeSubmission({
  ...data,
  scan: new Uint8Array(example('work.stl')).buffer,
  mesh: new Uint8Array(example('cad.stl')).buffer,
});
assert.equal(bracket.source.scan_sha256, synthetic.work_sha256);
assert.equal(bracket.source.mesh_sha256, synthetic.cad_sha256);
assert.equal(bracket.registration.status, 'OK');
assert.ok(bracket.registration.before_rms_mm > 80);
assert.ok(bracket.registration.after_rms_mm < 0.15);
assert.ok(Math.abs(bracket.comparison.max - 0.4) < 0.0001);
assert.ok(Math.abs(bracket.span[2] - 20.4) < 0.0001);
assert.ok(
  bracket.measurements.rows.some(
    (row) =>
      row.kind === 'hole' &&
      Math.abs(row.nominal - 8) < 0.001 &&
      Math.abs(row.actual - 8.7) < 0.001 &&
      row.status === 'outside'
  )
);
assert.ok(
  bracket.measurements.rows.some(
    (row) =>
      row.kind === 'dimension' &&
      Math.abs(row.nominal - 20) < 0.001 &&
      Math.abs(row.actual - 20.4) < 0.001 &&
      row.status === 'outside'
  )
);
// A missing bore breaks the source's symmetry, but the four possible
// corner identities still cannot be inferred from a symmetric target alone.
const plate = (name) =>
  new Uint8Array(readFileSync(new URL('./example/' + name + '.step', import.meta.url))).buffer;
const plateInput = { ...data, scan: plate('plate-work'), scanName: 'work.step', mesh: plate('plate') };
const symmetricTarget = await analyzeSubmission(plateInput);
assert.equal(symmetricTarget.registration.status, 'UNKNOWN');
assert.equal(symmetricTarget.registration.ambiguous, true);
assert.equal(symmetricTarget.source.geometry_comparison_blocked, true);
assert.equal(symmetricTarget.comparison, null);
assert.equal(scoreGeometry(symmetricTarget).score, null);
assert.ok(!symmetricTarget.measurements);

console.log(
  'PASS rigid ICP: 16 multi-axis poses and mixed units, worst probe error',
  worst,
  'mm; noise and outliers, plane/symmetry/scale/reflection, STL, control points and scan pipelines'
);
