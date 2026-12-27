import assert from 'node:assert/strict';
import { inspectionDistribution, inspectionCSV } from './inspection.mjs';
import { surfaceDemo } from './core.mjs';

const distances = [1, 0, 0.5, 1.5, 2, 2.01, 1 + Number.EPSILON, 2.01];
const rows = distances.map((d, i) => [i, 0, 0, d]);
const stats = inspectionDistribution(rows, 1);
assert.deepEqual(stats.count, [2, 1, 2, 1, 2]);
assert.deepEqual(stats.order, [5, 7, 4, 3, 6, 0, 2, 1]);
assert.equal(stats.excess, 5);
assert.deepEqual(
  rows.map((p) => p[3]),
  distances
);

const data = (await surfaceDemo()).surface_comparison;
const lines = inspectionCSV(data).trim().split('\r\n');
assert.equal(lines.length, data.sample_count_per_direction * 2 + 1);
for (const [i, [key, points]] of [
  ['source_to_reference', data.source_samples],
  ['reference_to_source', data.reference_samples],
].entries()) {
  const { within, threshold_mm, max } = data[key];
  const { excess, order } = inspectionDistribution(points, threshold_mm);
  assert.equal(1 - excess / points.length, within);
  assert.equal(points[order[0]][3], max);
  points.forEach((point, j) => {
    const values = lines[1 + i * points.length + j].split(',');
    assert.equal(values[0], key);
    assert.deepEqual(values.slice(1).map(Number), [
      j + 1,
      ...point,
      threshold_mm,
      Number(point[3] <= threshold_mm),
    ]);
  });
}
console.log('PASS inspection bins at thresholds, stable ranks and complete two-way CSV');
