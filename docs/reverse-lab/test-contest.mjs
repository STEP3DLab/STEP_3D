import assert from 'node:assert/strict';
import { rankContest, contestCSV, restoreContest } from './contest.mjs';
import { analyzeSubmission, criteriaFingerprint, evaluateCriteria } from './core.mjs';
import { runBatch } from './batch.mjs';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const entries = [50, 100, 100, 0, 90, null, 0, null, null].map((score, i) => ({
  id: 'A00' + (i + 1),
  score,
  scan_sha256: 'sha' + i,
}));
entries[4].critical_fail = true;
entries[5].duplicate_of = 'A001';
entries[6].measurements = { outside: 1 };
entries[7].error = 'SIZE';
entries[7].scan_sha256 = null;
entries[8].unknown = 1;
const batch = {
  total: entries.length,
  rows: entries,
  complete: true,
  rubric_sha256: 'rubric',
  mesh_sha256: 'cad',
  scan_mm_per_unit: 1,
};
const decisions = Object.fromEntries(entries.map((e) => [e.id, { action: 'accept' }]));
const draft = rankContest(batch, decisions);
assert.equal(draft.approved, 4);
assert.equal(draft.final, false);
assert.deepEqual(
  draft.rows.slice(0, 4).map((r) => [r.id, r.place]),
  [
    ['A002', 1],
    ['A003', 1],
    ['A001', 3],
    ['A004', 4],
  ]
);
assert.ok(draft.rows.slice(4).every((r) => r.place === null));
decisions.A007.note = ' =DANGER()';
for (const id of ['A005', 'A006', 'A008', 'A009']) decisions[id].action = 'exclude';
const accepted = rankContest(batch, decisions);
assert.ok(accepted.final);
assert.equal(accepted.approved, 5);
const csv = contestCSV({ ...accepted, title: '@FORMULA', expert: ' Петров' });
assert.ok(csv.includes('"\'=DANGER()"') && csv.includes('"\'@FORMULA"'));
const restored = restoreContest(batch, { ...accepted, batch });
assert.equal(restored.A008, undefined);
assert.equal(rankContest(batch, restored).pending, 1);
for (const [key, value] of [
  ['mesh_sha256', 'bad'],
  ['scan_mm_per_unit', 10],
  ['complete', false],
  ['rubric_sha256', 'bad'],
]) {
  assert.throws(() => restoreContest({ ...batch, [key]: value }, { ...accepted, batch }));
}
const partial = rankContest({ ...batch, complete: false }, decisions);
assert.equal(partial.final, false);
assert.ok(partial.rows.every((r) => r.place === null));

const original = readFileSync('example/icp-cad.stl'),
  other = Buffer.from(original);
other[0] ^= 1;
const a = other.slice(84, 134),
  b = other.slice(134, 184),
  t = Buffer.from(a);
b.copy(a);
t.copy(b);
const config = {
  schema: 'reverse-lab-rubric-1',
  name: 'test',
  mesh_mm_per_unit: 1,
  mesh_sha256: createHash('sha256').update(original).digest('hex'),
  rules: [
    {
      metric: 'surface_forward_rms',
      weight: 100,
      limit: 0.1,
      critical: false,
      id: 'A',
      label: 'RMS',
      surface_samples: 4096,
      surface_method: 'bidirectional-surface-sampling-v1',
    },
  ],
};
const sample = await runBatch(
  {
    files: [new File([original], 'one.stl'), new File([other], 'two.stl')],
    mesh: new File([original], 'ref.stl'),
    meshScale: 1,
    scale: 1,
    tol: 0.15,
    aligned: true,
    frozen: { config, sha: await criteriaFingerprint(config) },
  },
  { criteriaFingerprint, evaluateCriteria, analyzeSubmission }
);
assert.equal(sample.rows[1].mesh_equivalent_to, 'A001');
assert.equal(sample.rows[1].mesh_matches_reference, true);
assert.equal(rankContest(sample, decisions).approved, 0);
console.log(
  'PASS standings: ties, missing scores, holds, restore, partial queue, safe CSV, same mesh in files with different headers and face order'
);
