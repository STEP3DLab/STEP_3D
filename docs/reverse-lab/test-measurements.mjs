import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseStep } from './step.mjs';
import { measureFeatures } from './measurements.mjs';
const read = (n) => parseStep(Uint8Array.from(fs.readFileSync('example/' + n + '.step')).buffer).mesh;
const cad = read('plate'),
  work = read('plate-work');
const near = (a, b, tol = 1e-5) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < tol, a + ' vs ' + b);
const by = (r, kind) => r.rows.filter((row) => row.kind === kind);
const r = measureFeatures(work, cad, 0.15);
assert.equal(r.contributes_to_score, false);
assert.deepEqual(
  by(r, 'dimension').map((d) => d.actual),
  [80, 60, 10]
);
assert.equal(by(r, 'hole').length, 5);
const big = by(r, 'hole').find((x) => x.nominal > 20);
near(big.nominal, 24);
near(big.actual, 25);
near(big.delta, 1);
assert.equal(big.status, 'outside');
const missing = by(r, 'hole').find((x) => x.actual == null);
near(missing.nominal, 8);
near(missing.evidence.reference.center[0], 29);
near(missing.evidence.reference.center[1], 19);
assert.equal(missing.status, 'review');
assert.equal(by(r, 'radius').length, 4);
for (const row of by(r, 'radius')) {
  near(row.nominal, 5);
  near(row.actual, 5);
  assert.equal(row.status, 'within');
}
assert.equal(by(r, 'plane').length, 6);
assert.equal(by(r, 'length').length, 4);
for (const row of by(r, 'length')) near(row.actual, 10);
assert.ok(by(r, 'spacing').some((row) => row.status === 'within' && Math.abs(row.actual - 38) < 1e-6));
assert.ok(by(r, 'spacing').some((row) => row.actual === null && row.status === 'review'));
assert.equal(r.counts.outside, 1);
const same = measureFeatures(cad, cad, 0.01);
assert.equal(same.rows.length, same.counts.within);
const fine = measureFeatures(cad, cad, 0.0005);
assert.ok(by(fine, 'hole').every((r) => r.status === 'review' && r.chord_guard_mm > 0.0005));
const reverse = measureFeatures(cad, work, 0.15);
assert.ok(by(reverse, 'hole').some((r) => r.nominal == null && r.status === 'review'));
const rotate = (p) => [100 + 0.8 * p[0] + 0.6 * p[2], 20 + p[1], 30 - 0.6 * p[0] + 0.8 * p[2]];
function transform(mesh, apply) {
  return mesh.map((t) => [0, 3, 6].flatMap((i) => apply(t.slice(i, i + 3))));
}
const rotated = measureFeatures(transform(work, rotate), transform(cad, rotate), 0.15);
assert.equal(by(rotated, 'hole').length, 5);
assert.equal(by(rotated, 'radius').length, 4);
assert.ok(by(rotated, 'hole').some((r) => r.status === 'outside' && Math.abs(r.delta - 1) < 1e-5));
const translated = measureFeatures(
  transform(cad, ([x, y, z]) => [x + 0.2, y, z]),
  cad,
  0.15
);
assert.equal(by(translated, 'position').filter((r) => r.status === 'outside').length, 5);
assert.equal(by(translated, 'plane').filter((r) => r.status === 'outside').length, 2);
assert.equal(translateCount(translatePlane(0.125), 0.125, 'within'), 1);
assert.equal(translateCount(translatePlane(0.126), 0.125, 'outside'), 1);
function translatePlane(z) {
  return [
    [0, 0, z, 40, 0, z, 40, 20, z],
    [0, 0, z, 40, 20, z, 0, 20, z],
  ];
}
function translateCount(work, tol, status) {
  return by(measureFeatures(work, translatePlane(0), tol), 'plane').filter((x) => x.status === status).length;
}
const single = measureFeatures(work, null, 0.15);
assert.equal(single.rows.length, single.counts.info);
const scan = measureFeatures(null, cad, 0.15, [80, 60, 10]);
assert.equal(scan.rows.length, 3);
assert.equal(scan.counts.review, 3);
const rectangle = measureFeatures(translatePlane(0), translatePlane(0), 0.15);
assert.equal(by(rectangle, 'hole').length + by(rectangle, 'radius').length, 0);
const annulus = [];
const radial = (j, r) => [r * Math.cos((Math.PI * (j % 20)) / 10), r * Math.sin((Math.PI * (j % 20)) / 10), 0];
for (let i = 0; i < 20; i++) {
  const a = radial(i, 2),
    b = radial(i + 1, 2),
    c = radial(i + 1, 5),
    d = radial(i, 5);
  annulus.push([...a, ...b, ...c], [...a, ...d, ...c]);
}
const annular = measureFeatures(annulus, null, 0.15);
assert.equal(by(annular, 'hole').length, 1);
near(by(annular, 'hole')[0].actual, 4);
assert.equal(by(annular, 'radius').length, 1);
near(by(annular, 'radius')[0].actual, 5);
const dish = (n) => {
  const result = [];
  const shape = (i) => [
    8 * Math.cos((2 * Math.PI * (i % n)) / n),
    4 * Math.sin((2 * Math.PI * (i % n)) / n),
    0,
  ];
  for (let i = 0; i < n; i++) result.push([0, 0, 0, ...shape(i), ...shape(i + 1)]);
  return result;
};
assert.equal(by(measureFeatures(dish(48), null, 0.001), 'hole').length, 0);
console.log(
  'PASS dimensions, centres, pitch, five Ø and four R, missing/extra openings, shifted and rotated planes, inclusive limits, single mesh and partial scan'
);
