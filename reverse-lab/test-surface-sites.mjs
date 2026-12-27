import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  analyzeSubmission,
  criteriaFingerprint,
  evaluateCriteria,
  makeAssignmentPackage,
  normalizeCriteria,
  parseSTL,
  readAssignmentPackage,
  surfaceSamples,
} from './core.mjs';

const encode = (s) => new TextEncoder().encode(s).buffer;
const file = (name) => Uint8Array.from(readFileSync(name)).buffer;
function stl(triangles) {
  const buffer = new ArrayBuffer(84 + 50 * triangles.length),
    view = new DataView(buffer);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((tri, i) => tri.forEach((x, j) => view.setFloat32(96 + 50 * i + 4 * j, x, true)));
  return buffer;
}
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} differs from ${y}`);

// Small tab from test-small-feature.mjs. Its tip is absent in both orderings,
// including one whose global distance samples show a perfect match.
const A = [0, 0, 0, 1, 0, 0, 0, 100, 0],
  B = [1, 0, 0, 100, 0, 0, 100, 100, 0];
const C = [1, 0, 0, 100, 100, 0, 0, 100, 0],
  D = [1, 0, 0, 0, 0, 0, 0.5, -1, 0];
const input = {
  scan: stl([A, B, C]),
  scanName: 'panel.stl',
  mesh: stl([A, B, C, D]),
  scale: 1,
  meshScale: 1,
  aligned: true,
  tol: 0.15,
  ref: encode('x,y,z\n0.05,-0.1,0\n1,2,0\n1,2,0.1\n0.05,-0.1,0\n'),
  refName: 'sites.csv',
  refScale: 10,
  radius: 0.05,
};
const r = await analyzeSubmission(input);
const controls = r.surface_comparison.control_sites;
assert.equal(r.surface_comparison.reference_to_source.within, 1);
assert.deepEqual(controls.rows, [
  { id: 1, xyz: [0.5, -1, 0], source_mm: 1, reference_mm: 0, status: 'outside' },
  { id: 2, xyz: [10, 20, 0], source_mm: 0, reference_mm: 0, status: 'within' },
  { id: 3, xyz: [10, 20, 1], source_mm: 1, reference_mm: 1, status: 'off_reference' },
  { id: 4, xyz: [0.5, -1, 0], source_mm: 1, reference_mm: 0, status: 'outside' },
]);
assert.deepEqual([controls.count, controls.within, controls.outside, controls.off_reference], [4, 1, 2, 1]);
assert.equal(controls.physical_visibility, 'UNKNOWN');
assert.equal(controls.contributes_to_score, false);
assert.equal(r.site_coverage, undefined);
const other = await analyzeSubmission({ ...input, mesh: stl([A, D, B, C]) });
assert.equal(other.surface_comparison.reference_to_source.within, 4095 / 4096);
assert.deepEqual(other.surface_comparison.control_sites, controls);
const noSites = await analyzeSubmission({ ...input, ref: null });
assert.equal(noSites.surface_comparison.control_sites, null);
for (const key of ['source_to_reference', 'reference_to_source', 'source_samples', 'reference_samples'])
  assert.deepEqual(r.surface_comparison[key], noSites.surface_comparison[key]);
const boundary = await analyzeSubmission({ ...input, tol: 1, radius: 1 });
assert.equal(boundary.surface_comparison.control_sites.within, 4);

// The supplied coordinates remain in the CAD frame after registration. Units
// apply exactly once, including for PLY files.
const rotate = (t) =>
  Array.from({ length: 3 }, (_, i) => [10 - t[3 * i + 1], 20 + t[3 * i], 30 + t[3 * i + 2]]).flat();
const text = readFileSync('registration-template.csv', 'utf8');
const registered = {
  ...input,
  mesh: stl([A, B, C, D].map(rotate)),
  aligned: false,
  registration: encode(text),
  regTol: 0.1,
  refName: 'sites.ply',
  refScale: 1,
  ref: encode(
    'ply\nformat ascii 1.0\nelement vertex 1\nproperty double x\nproperty double y\nproperty double z\nend_header\n11 20.5 30\n'
  ),
};
const rotated = await analyzeSubmission(registered);
const tip = rotated.surface_comparison.control_sites.rows[0];
assert.deepEqual(tip.xyz, [11, 20.5, 30]);
near(tip.source_mm, 1);
near(tip.reference_mm, 0);
assert.equal(tip.status, 'outside');
for (const data of [
  { ...registered, registration: encode(text.replace('5,25,35', '5.3,25,35')) },
  { ...input, mesh: null },
]) {
  const result = await analyzeSubmission(data);
  assert.equal(result.comparison, null);
  assert.equal(result.surface_comparison.control_sites, null);
  assert.deepEqual(result.surface_comparison.source_samples, []);
  assert.deepEqual(result.surface_comparison.reference_samples, []);
}
const tooMany = encode('x,y,z\n' + '1,1,0\n'.repeat(1001));
for (const invalid of [
  { refScale: 0 },
  { radius: 0 },
  { radius: 1e10 },
  { ref: tooMany },
  { ref: encode('x,y,z\n100001,0,0\n') },
]) {
  await assert.rejects(analyzeSubmission({ ...input, ...invalid }));
}

const base = {
  schema: 'reverse-lab-rubric-1',
  name: 'Tab',
  mesh_sha256: r.source.mesh_sha256,
  mesh_mm_per_unit: 1,
  rules: [
    {
      id: 'P',
      label: 'Sample fraction',
      metric: 'surface_reverse_within',
      limit: 99,
      weight: 100,
      critical: true,
      surface_method: 'bidirectional-surface-sampling-v1',
      surface_samples: 4096,
      distance_threshold_mm: 0.15,
    },
  ],
};
const binding = { reference_sha256: r.source.reference_sha256, reference_mm_per_unit: 10, radius_mm: 0.05 };
const config = { ...base, surface_sites: binding };
const protocol = evaluateCriteria(config, r);
assert.equal(protocol.surface_sites_status, 'MATCH');
assert.equal(protocol.surface_sites_summary.outside, 2);
assert.equal(protocol.disposition, 'REVIEW_REQUIRED');
assert.equal(protocol.final_conformity, 'UNKNOWN');
assert.equal(protocol.score, 100);
assert.deepEqual(protocol.rows, evaluateCriteria(base, r).rows);
assert.equal(evaluateCriteria(config, noSites).surface_sites_status, 'MISSING');
for (const [change, status] of [
  [{ reference_sha256: 'a'.repeat(64) }, 'FILE_MISMATCH'],
  [{ reference_mm_per_unit: 1 }, 'UNIT_MISMATCH'],
  [{ radius_mm: 0.1 }, 'RADIUS_MISMATCH'],
]) {
  const result = evaluateCriteria({ ...base, surface_sites: { ...binding, ...change } }, r);
  assert.equal(result.surface_sites_status, status);
  assert.equal(result.score, protocol.score);
  assert.equal(result.surface_sites_summary, undefined);
}
assert.equal(evaluateCriteria(config, other).surface_sites_status, 'NOT_EVALUATED');
assert.equal(evaluateCriteria(base, r).surface_sites_status, undefined);
for (const invalid of [
  null,
  {},
  { ...binding, extra: 1 },
  { ...binding, reference_sha256: 'bad' },
  { ...binding, reference_mm_per_unit: '1' },
  { ...binding, radius_mm: 0 },
  { ...binding, radius_mm: Infinity },
]) {
  assert.throws(() => normalizeCriteria({ ...base, surface_sites: invalid }));
}
const coverage = {
  id: 'cloud',
  label: 'Cloud',
  metric: 'coverage',
  weight: 100,
  limit: 80,
  critical: false,
  ...binding,
};
assert.throws(() => normalizeCriteria({ ...config, rules: [coverage] }));
assert.throws(() =>
  normalizeCriteria({
    ...config,
    rules: [
      { ...base.rules[0], weight: 50 },
      { ...coverage, reference_mm_per_unit: 1, weight: 50 },
    ],
  })
);

const sha = await criteriaFingerprint(config);
assert.notEqual(sha, await criteriaFingerprint(base));
const files = { mesh: { buffer: input.mesh }, ref: { buffer: input.ref, name: input.refName } };
const pkg = await makeAssignmentPackage(config, sha, files);
const loaded = await readAssignmentPackage(JSON.stringify(pkg));
assert.deepEqual(loaded.config.surface_sites, binding);
assert.deepEqual(loaded.files.ref.buffer, input.ref);
assert.equal(loaded.files.ref.scale, 10);
assert.equal(loaded.sha, sha);
await assert.rejects(makeAssignmentPackage(config, sha, { mesh: files.mesh }));
for (const mutate of [
  (p) => (p.rubric.surface_sites.radius_mm = 2),
  (p) => (p.files.ref = null),
  (p) => (p.files.ref.mm_per_unit = 1),
  (p) => (p.files.ref.data = 'AAAA'),
]) {
  const bad = structuredClone(pkg);
  mutate(bad);
  await assert.rejects(readAssignmentPackage(JSON.stringify(bad)));
}
// Even if both hashes and lengths match, an over-budget site list cannot
// enter the assignment via an imported package.
const large = structuredClone(pkg);
const digest = Buffer.from(await crypto.subtle.digest('SHA-256', tooMany)).toString('hex');
large.rubric.surface_sites.reference_sha256 = digest;
large.rubric_sha256 = await criteriaFingerprint(large.rubric);
Object.assign(large.files.ref, {
  sha256: digest,
  bytes: tooMany.byteLength,
  data: Buffer.from(tooMany).toString('base64'),
});
await assert.rejects(readAssignmentPackage(JSON.stringify(large)), /1000/);
await assert.rejects(
  makeAssignmentPackage(large.rubric, large.rubric_sha256, {
    ...files,
    ref: { buffer: tooMany, name: input.refName },
  }),
  /1000/
);

// Every exported sample is in original CDF order. P95 sorting and preview
// decimation must not alter any of the 8192 rows, including the worst sample.
const scan = file('example/tless19-reconstructed.stl'),
  mesh = file('example/tless19-cad.stl');
const real = await analyzeSubmission({
  scan,
  mesh,
  scanName: 'real.stl',
  scale: 1,
  meshScale: 1,
  tol: 1,
  aligned: true,
});
const sc = real.surface_comparison;
for (const [buf, rows, metrics, expected] of [
  [
    scan,
    sc.source_samples,
    sc.source_to_reference,
    [0.7652035580761949, 1.47539539543531, 2.671823381806683, 0.787841796875],
  ],
  [
    mesh,
    sc.reference_samples,
    sc.reference_to_source,
    [2.9707750883975965, 7.810854284884177, 17.779771834005903, 0.60693359375],
  ],
]) {
  const { points } = surfaceSamples(parseSTL(buf));
  assert.equal(rows.length, 4096);
  assert.ok(
    rows.every(
      (row, i) =>
        row.length === 4 &&
        row.every(Number.isFinite) &&
        row.slice(0, 3).every((x, j) => x === points[3 * i + j]) &&
        row[3] >= 0
    )
  );
  const distances = rows.map((row) => row[3]).sort((a, b) => a - b);
  const { rms, p95, max, within } = metrics;
  [rms, p95, max, within].forEach((value, i) => near(value, expected[i]));
  near(Math.sqrt(distances.reduce((s, d) => s + d * d, 0) / 4096), rms);
  assert.equal(distances[Math.ceil(0.95 * 4096) - 1], p95);
  assert.equal(distances.at(-1), max);
  assert.equal(distances.filter((d) => d <= 1).length / 4096, within);
}
assert.equal(real.preview.at(-1)[3], sc.source_to_reference.max);
console.log(
  'PASS STL sites: missing 1 mm tab at 100% sample score, registration, units, limits, assignment integrity, ordered T-LESS samples'
);
