import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeSubmission, diagnoseSTL } from './core.mjs';
import { inspectVolumes } from './volume.mjs';

const pack = (faces) => Float64Array.from(faces.flat());
const diagnostics = (work, cad) => ({ source_topology: diagnoseSTL(work), mesh_topology: diagnoseSTL(cad) });
const inspect = (work, cad) => inspectVolumes([pack(work), pack(cad)], diagnostics(work, cad));
function blocked(result) {
  assert.deepEqual(Object.keys(result), ['reason']);
  assert.ok(result.reason.length > 0);
}
function near(value, expected, tolerance) {
  assert.ok(Math.abs(value - expected) <= tolerance, String(value) + ' ≠ ' + expected);
}

const tetra = (p) =>
  [
    [0, 2, 1],
    [0, 1, 3],
    [0, 3, 2],
    [1, 2, 3],
  ].map((f) => f.flatMap((i) => p[i]));
const solid = (h = 3) =>
  tetra([
    [0, 0, 0],
    [4, 0, 0],
    [0, 5, 0],
    [0, 0, h],
  ]);
const reverse = (f) => [...f.slice(0, 3), ...f.slice(6), ...f.slice(3, 6)];
const shift = (mesh, offset) => mesh.map((f) => f.map((x, i) => x + offset[i % 3]));
const work = solid(4.5),
  cad = solid();
const top = diagnostics(work, cad);
const measured = inspect(work, cad);
assert.equal(measured.work_mm3, 15);
assert.equal(measured.cad_mm3, 10);
assert.equal(measured.delta_mm3, 5);
assert.equal(measured.delta_percent, 50);
assert.equal(measured.contributes_to_score, false);
assert.equal(measured.solid_validity, 'UNKNOWN');
assert.match(measured.warning, /[Сс]амопересечения/);
assert.equal(inspect(cad, work).delta_mm3, -5);
near(inspect(cad, work).delta_percent, -100 / 3, 1e-13);

// The origin is deliberately many orders of magnitude larger than the part.
const far = shift(work.map(reverse).reverse(), [2 ** 38, -(2 ** 39), 2 ** 37]);
assert.deepEqual(inspect(far, cad.map(reverse)), measured);
const tiny = shift(
  cad.map((f) => f.map((x) => x / 4096)),
  [800000, -900000, 900000],
);
assert.equal(inspect(tiny, tiny).cad_mm3, 10 / 4096 ** 3);

// Many small contributions. Use the exact regular-prism formula as the oracle.
const count = 1024;
const ring = Array.from({ length: count }, (_, i) => {
  const phi = (2 * Math.PI * i) / count;
  return [9 * Math.cos(phi), 9 * Math.sin(phi)];
});
const prism = ring.flatMap((a, i) => {
  const b = ring[(i + 1) % count];
  return [
    [0, 0, 0, ...b, 0, ...a, 0],
    [0, 0, 13, ...a, 13, ...b, 13],
    [...a, 0, ...b, 0, ...b, 13],
    [...a, 0, ...b, 13, ...a, 13],
  ];
});
const regular = inspect(prism, prism.slice().reverse().map(reverse));
near(regular.work_mm3, (13 * 9 ** 2 * count * Math.sin((2 * Math.PI) / count)) / 2, 2e-12);
near(regular.delta_mm3, 0, 2e-12);

for (const g of [null, [], [pack(work)], [null, pack(cad)]]) assert.equal(inspectVolumes(g, top), null);
const g = [pack(work), pack(cad)];
blocked(inspectVolumes(g, {}));
blocked(inspectVolumes([g[0].subarray(9), g[1]], top));
blocked(inspectVolumes([g[0], g[1].slice().fill(NaN, 0, 1)], top));
blocked(inspectVolumes([g[0], g[1].slice().fill(0)], top));
blocked(inspectVolumes([g[0], pack([reverse(cad[0]), ...cad.slice(1)])], top));
blocked(inspectVolumes(g, { ...top, signed_deviations: { status: 'BLOCKED' } }));
for (const defect of [
  { self_intersections: true },
  { self_intersections: 1 },
  { self_intersections: 'DETECTED' },
  { solid_validity: 'INVALID' },
  { ill_conditioned_faces_raw: 1 },
  { nonmanifold_vertices: 1 },
  { vertex_components: 2 },
]) {
  for (const key of ['source_topology', 'mesh_topology'])
    blocked(inspectVolumes(g, { ...top, [key]: { ...top[key], ...defect } }));
}
const nearlyFlat = tetra([
  [0, 0, 0],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 2 + 1e-14],
]);
assert.equal(diagnoseSTL(nearlyFlat).closed_oriented_edge_and_link_conditions, true);
for (const invalid of [
  [...work, ...shift(work, [40, 0, 0])],
  prism.slice(1),
  [...work, work[0]],
  [...work, Array(9).fill(0)],
  [reverse(work[0]), ...work.slice(1)],
  nearlyFlat,
]) {
  blocked(inspect(invalid, cad));
  blocked(inspect(cad, invalid));
}

// A real submission reaches this function as two already scaled mm meshes.
// The work has a wider centre hole and one omitted Ø8 hole. Allow only the
// known discretisation error against the dimensions of the analytic plates.
const file = (name) => Uint8Array.from(readFileSync(new URL('./example/' + name, import.meta.url))).buffer;
const plate = await analyzeSubmission({
  scan: file('plate-work.step'),
  mesh: file('plate.step'),
  scanName: 'plate-work.step',
  scale: 1,
  meshScale: 1,
  tol: 0.1,
  aligned: true,
  includeMap: true,
});
const volumes = inspectVolumes(plate.map_geometry, plate);
const reference = (radius, holes) =>
  (80 * 60 - 25 * (4 - Math.PI) - Math.PI * (radius ** 2 + holes * 4 ** 2)) * 10;
near(volumes.cad_mm3, reference(12, 4), 1);
near(volumes.work_mm3, reference(12.5, 3), 1);
near(volumes.delta_mm3, 3.75 * Math.PI * 10, 0.2);
near(volumes.work_mm3, plate.work_cad.volume_mesh_mm3, 1e-8);
near(volumes.cad_mm3, plate.cad.volume_mesh_mm3, 1e-8);
console.log(
  'PASS volume comparison, analytical prism and STEP, remote origins, winding, known defects and cancellation',
);
