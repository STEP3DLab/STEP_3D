import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heatProbe, heatRaster, heatPoint } from './heatmap.mjs';
import { triangle, buildTriangleBVH, nearestTriangle, parseSTL } from './core.mjs';

// Compare the fast pixel kernel against the independent scoring traversal.
// Include thin facets, targets from CAD and a public mesh with holes.
let state = 889312;
const rand = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32;
let maxError = 0;
for (const name of ['plate.step', 'tless19-cad.stl', 'icp-cad.stl']) {
  const mesh = parseSTL(Uint8Array.from(readFileSync('example/' + name)).buffer);
  const tree = buildTriangleBVH(mesh.map(triangle));
  for (let i = 0; i < 350; i++) {
    const t = mesh[Math.floor(rand() * mesh.length)];
    const p = t
      .slice(0, 3)
      .map((x, j) => (i < 50 ? x : (x + t[3 + j] + t[6 + j]) / 3 + (rand() - 0.5) * (i < 275 ? 1 : 120)));
    const a = heatProbe(...p, tree),
      b = Math.sqrt(nearestTriangle(tree, p));
    maxError = Math.max(maxError, Math.abs(a - b));
    assert.ok(Math.abs(a - b) < 1e-8, name + ' ' + a + ' != ' + b);
  }
}
function square(z) {
  return [
    [-2, -2, z, 2, -2, z, 2, 2, z],
    [-2, -2, z, 2, 2, z, -2, 2, z],
  ];
}
const view = {
  width: 42,
  height: 42,
  axes: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  cx: 21,
  cy: 21,
  k: 10,
  center: [0, 0, 0],
  limit: 1,
  colors: [
    [1, 1, 1],
    [2, 2, 2],
    [3, 3, 3],
    [4, 4, 4],
    [5, 5, 5],
  ],
};
const target = buildTriangleBVH(square(0).map(triangle));
for (const layers of [
  [0.25, 1.3],
  [1.3, 0.25],
]) {
  const packed = new Float64Array(layers.flatMap((z) => square(z).flat()));
  const f = heatRaster(packed, target, view);
  assert.equal(f.count, 1600);
  assert.ok(Number.isNaN(f.distance[0]));
  for (let j = 0; j < f.distance.length; j++)
    if (Number.isFinite(f.distance[j])) {
      assert.ok(Math.abs(f.distance[j] - 1.3) < 1e-12);
      const p = heatPoint(view, f.depth[j], j);
      assert.ok(Math.abs(p[2] - 1.3) < 1e-12);
      assert.equal(f.pixels[j * 4], 3);
    }
  assert.equal(heatRaster(packed, target, { ...view, limit: 2, onlyExcess: true }).count, 0);
}
console.log(
  'PASS 1050 point-to-mesh probes vs scoring BVH, max abs diff (mm)',
  maxError,
  '+ occlusion, frontmost layer, edges, band and threshold filter'
);
