import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runBatch, batchCsvText, makeReviewBuffer } from './batch.mjs';
import { criteriaFingerprint, evaluateCriteria, analyzeSubmission } from './core.mjs';

const services = { criteriaFingerprint, evaluateCriteria, analyzeSubmission };
const hash = async (file) =>
  createHash('sha256')
    .update(new Uint8Array(await file.arrayBuffer()))
    .digest('hex');
const example = (name) => new File([readFileSync('example/' + name)], name);
const cloud = example('gigabot-scan.ply'),
  mesh = example('gigabot-cad.stl'),
  sites = example('gigabot-sites.ply');
const privateName = 'ЧастноеИмя';
const rule = {
  id: 'InternalID',
  label: privateName,
  metric: 'within',
  distance_threshold_mm: 1,
  limit: 10,
  weight: 100,
  critical: false,
};
async function freeze(mesh, rules, settings = {}) {
  const config = {
    schema: 'reverse-lab-rubric-1',
    name: privateName,
    mesh_sha256: await hash(mesh),
    mesh_mm_per_unit: 1,
    rules,
    ...settings,
  };
  return { config, sha: await criteriaFingerprint(config) };
}
const frozen = await freeze(mesh, [rule]);
const settings = { mesh, meshScale: 1, scale: 1, tol: 0.15, radius: 1, aligned: true, frozen, files: [cloud] };
const copy = new File([cloud], '=@' + privateName + '\n.ply');
const malformed = new File(['x,y,z\n0,0,\n'], privateName + '.csv');
const empty = new File([], 'empty.ply');
const one = new File(['x,y,z\n0,0,0\n'], 'ok.csv');
const queue = [copy, malformed, cloud, empty, one];
const batch = await runBatch({ ...settings, files: queue }, services);
assert.equal(batch.complete, true);
assert.equal(batch.distance_threshold_mm, 1);
assert.deepEqual(
  batch.rows.map((row) => row.status),
  ['DIAGNOSTIC_COMPLETE', 'ERROR', 'DUPLICATE', 'ERROR', 'DIAGNOSTIC_COMPLETE']
);
assert.equal(batch.rows[2].duplicate_of, 'A001');
assert.equal(batch.rows[2].score, null);
assert.equal(
  batch.rows[0].forward.rms_mm,
  (
    await analyzeSubmission({
      scan: await cloud.arrayBuffer(),
      scanName: cloud.name,
      mesh: await mesh.arrayBuffer(),
      meshScale: 1,
      scale: 1,
      tol: 1,
      aligned: true,
    })
  ).comparison.rms
);
const csv = batchCsvText(batch);
assert.equal(csv.split('\r\n').length, queue.length + 2);
assert.equal(
  new Set(
    csv
      .trim()
      .split('\r\n')
      .map((line) => line.split(',').length)
  ).size,
  1
);
assert.doesNotMatch(JSON.stringify(batch) + csv, /ЧастноеИмя|InternalID|gigabot|\.ply|\.csv|=@/);
assert.match(batchCsvText({ ...batch, rows: [{ id: ' =formula' }] }), /"' =formula"/);

for (const options of [
  { aligned: false },
  { scale: 0 },
  { meshScale: 10 },
  { mesh: cloud },
  { frozen: null },
  { frozen: { ...frozen, sha: 'a'.repeat(64) } },
  { files: [mesh, cloud] },
  { files: [] },
  { files: Array(51).fill(one) },
]) {
  await assert.rejects(runBatch({ ...settings, ...options }, services));
}
const coverage = {
  id: 'C2',
  label: 'Site coverage',
  metric: 'coverage',
  limit: 0,
  weight: 50,
  critical: false,
  reference_sha256: await hash(sites),
  reference_mm_per_unit: 1,
  radius_mm: 3,
};
const withCoverage = {
  ...settings,
  ref: sites,
  refScale: 1,
  frozen: await freeze(mesh, [{ ...rule, weight: 50 }, coverage]),
};
const covered = await runBatch(withCoverage, services);
assert.equal(covered.radius_mm, 3);
assert.equal(covered.rows[0].rules[1].status, 'PASS');
await assert.rejects(runBatch({ ...withCoverage, ref: one }, services));
const thresholds = await freeze(mesh, [
  { ...rule, weight: 50 },
  { ...rule, weight: 50, id: 'T2', distance_threshold_mm: 2 },
]);
const unknown = await runBatch({ ...settings, frozen: thresholds, tol: 1 }, services);
assert.equal(unknown.rows[0].score, null);
assert.equal(unknown.rows[0].unknown, 1);
assert.equal(unknown.rows[0].score_interval[1] - unknown.rows[0].score_interval[0], 50);

const stl = (size, name) =>
  new File(
    [
      'solid s\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex ' +
        size +
        ' 0 0\nvertex 0 ' +
        size +
        ' 0\nendloop\nendfacet\nendsolid s\n',
    ],
    name
  );
const cad = stl(40, 'cad.stl'),
  half = stl(20, 'participant.stl');
const surfaceRule = {
  ...rule,
  metric: 'surface_forward_within',
  limit: 100,
  surface_method: 'bidirectional-surface-sampling-v1',
  surface_samples: 4096,
};
const ref = new File(['x,y,z\n1,2,0\n25,2,0\n10,10,20\n'], 'control.csv');
const surfaceSites = { reference_sha256: await hash(ref), reference_mm_per_unit: 1, radius_mm: 0.2 };
const surface = {
  ...settings,
  mesh: cad,
  files: [half, cad],
  ref,
  refScale: 1,
  frozen: await freeze(cad, [surfaceRule], { surface_sites: surfaceSites }),
};
const result = await runBatch(surface, services);
const previews = makeReviewBuffer();
const same = await runBatch(surface, services, { previews });
assert.deepEqual(same, result);
const fresh = {
 scan: await half.arrayBuffer(), mesh: await cad.arrayBuffer(), ref: await ref.arrayBuffer(),
 scanName: 'A001.stl', aligned: true, icp: false, scale: 1, meshScale: 1, refScale: 1,
 radius: 0.2, tol: result.distance_threshold_mm
};
const viewed = await previews.review('A001', fresh);
assert.equal(viewed.map_geometry.length, 2);
assert.equal(viewed.source.scan_sha256, result.rows[0].scan_sha256);
viewed.map_geometry = null;
viewed.comparison.threshold_mm = 999;
const reopened = await previews.review('A001', fresh);
assert.equal(reopened.map_geometry.length, 2);
assert.equal(reopened.comparison.threshold_mm, result.distance_threshold_mm);
assert.equal(await previews.review('A003', fresh), null);
for (const change of [{ scanName: 'A002.stl' }, { scan: fresh.mesh }, { ref: fresh.scan }, { mesh: fresh.scan },
 { scale: 10 }, { meshScale: 10 }, { refScale: 10 }, { radius: 1 }, { icp: true }, { tol: 2 }])
 await assert.rejects(previews.review('A001', { ...fresh, ...change }));
const first = result.rows[0];
assert.equal(first.score, 100);
assert.equal(first.status, 'REVIEW_REQUIRED');
assert.equal(first.surface_sites_status, 'MATCH');
assert.deepEqual(
  [first.control_sites.within, first.control_sites.outside, first.control_sites.off_reference],
  [1, 1, 1]
);
assert.equal(first.control_sites.contributes_to_score, false);
assert.ok(first.reverse.within_percent < 50);
assert.equal(result.rows[1].matches_reference, true);
assert.match(batchCsvText(result), /"MATCH","3","1","1","1"/);
assert.doesNotMatch(JSON.stringify(result), /xyz|participant|source_samples|control\.csv/);
await assert.rejects(runBatch({ ...surface, ref: one }, services));
await assert.rejects(runBatch({ ...surface, refScale: 10 }, services));
const failed = await runBatch(
  { ...surface, files: [half] },
  {
    ...services,
    analyzeSubmission: async (data) => {
      const report = await analyzeSubmission(data);
      report.source.scan_sha256 = 'f'.repeat(64);
      return report;
    },
  }
);
assert.equal(failed.rows[0].error, 'INTEGRITY');

let partial;
const abort = new AbortController();
await assert.rejects(
  runBatch({ ...settings, files: [cloud, one] }, services, {
    signal: abort.signal,
    onProgress: (r) => {
      partial = r;
      abort.abort();
    },
  }),
  { name: 'AbortError' }
);
assert.equal(partial.complete, false);
assert.equal(partial.rows.length, 1);
assert.equal(partial.total, 2);
const during = new AbortController();
let terminated = false;
const createWorker = () => ({
  terminate() {
    terminated = true;
  },
  postMessage() {
    during.abort();
  },
});
await assert.rejects(runBatch(settings, { ...services, createWorker }, { signal: during.signal }), {
  name: 'AbortError',
});
assert.ok(terminated);
console.log(
  'PASS batch: two representations, locked criteria, controls, mixed thresholds, isolation, duplicates, privacy, cancellation'
);
