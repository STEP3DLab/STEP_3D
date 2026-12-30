import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseStep } from './step.mjs';
import { sectionFrame, sectionRange, sectionXYZ, sectionSnap, sliceSection } from './sections.mjs';
import { sectionEvidence } from './sections-ui.mjs';

const near = (actual, expected, tol = 1e-10) =>
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < tol, `${actual} ≠ ${expected}`);
function box(r = 1, shift = [0, 0, 0]) {
  const v = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ].map((p) => p.map((x, i) => x * r + shift[i]));
  return [
    [0, 1, 2, 3],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ].flatMap(([a, b, c, d]) => [v[a], v[b], v[c], v[a], v[c], v[d]].flat());
}
const cube = Float64Array.from(box()),
  xy = sectionFrame('XY');
for (const plane of ['XY', 'XZ', 'YZ']) {
  const frame = sectionFrame(plane);
  assert.deepEqual(sectionRange([cube], frame), { min: -1, max: 1, scale: 1 });
  for (const offset of [-1, -0.75, 0, 0.875, 1]) {
    const cut = sliceSection(cube, frame, offset);
    const onFace = Math.abs(offset) === 1;
    assert.equal(cut.stats.status, onFace ? 'coplanar' : 'closed');
    assert.equal(cut.stats.coplanar_faces, onFace ? 2 : 0);
    assert.equal(cut.stats.segments, onFace ? 4 : 8);
    assert.equal(cut.stats.area_mm2, 4);
    assert.equal(cut.stats.length_mm, 8);
    assert.equal(cut.stats.loops, 1);
    assert.equal(cut.stats.holes, 0);
    assert.deepEqual(cut.stats.span_mm, [2, 2]);
  }
  const empty = sliceSection(cube, frame, 1.001);
  assert.equal(empty.stats.status, 'empty');
  assert.equal(empty.stats.area_mm2, null);
  assert.deepEqual(empty.stats.span_mm, [null, null]);
}
const diag = sectionFrame('UV', [1, 1, 0]),
  oblique = sectionFrame('UV', [2, 2, 2]);
near(sliceSection(cube, diag, 0).stats.area_mm2, 4 * Math.SQRT2);
near(sliceSection(cube, oblique, 0).stats.area_mm2, 3 * Math.sqrt(3));
near(sectionRange([cube], oblique).max, Math.sqrt(3));
const edge = sliceSection(cube, diag, Math.SQRT2);
assert.equal(edge.stats.segments, 1);
assert.equal(edge.stats.status, 'touch');
assert.equal(edge.stats.area_mm2, null);
near(edge.stats.length_mm, 2);
const tip = sliceSection(cube, oblique, Math.sqrt(3));
assert.equal(tip.stats.contacts, 1);
assert.equal(tip.stats.status, 'touch');
assert.equal(tip.stats.area_mm2, null);
assert.deepEqual(sectionSnap(tip, [0, 0], 0.001).uv, tip.points[0]);
sectionXYZ(oblique, Math.sqrt(3), tip.points[0]).forEach((x) => near(x, 1));
assert.deepEqual(sectionXYZ(sectionFrame('XZ'), -2, [1, 3]), [1, -2, 3]);
const translated = box(2, [1e7, -1e7, 20]);
near(sliceSection(translated, xy, 20).stats.area_mm2, 16);

const nested = sliceSection([...box(2), ...box()], xy, 0).stats;
assert.equal(nested.holes, 1);
assert.equal(nested.loops, 2);
assert.equal(nested.area_mm2, 12);
const islands = sliceSection([...box(3), ...box(2), ...box(), ...box(2, [8, 1, 0])], xy, 0).stats;
assert.equal(islands.holes, 1);
assert.equal(islands.loops, 4);
assert.equal(islands.area_mm2, 40);
const onFace = sliceSection([0, 0, 0, 4, 0, 0, 0, 3, 0], xy, 0).stats;
assert.equal(onFace.area_mm2, 6);
assert.equal(onFace.status, 'coplanar');
const line = ([x, y], [u, v]) => [x, y, 0, u, v, 0, x, y, 1];
const path = (points) => points.slice(1).flatMap((q, i) => line(points[i], q));
const segment = sliceSection([0, 0, 0, 4, 0, 0, 2, 1, 1], xy, 0);
assert.equal(segment.stats.status, 'open');
assert.equal(segment.stats.area_mm2, null);
assert.deepEqual(sectionSnap(segment, [1.25, 0.03], 0.1), { uv: [1.25, 0], dist: 0.03 });
assert.deepEqual(sectionSnap(segment, [5, 0]).uv, [4, 0]);
assert.equal(sectionSnap(segment, [0, 2], 0.1), null);
const gap = sliceSection(
  path([
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0.00001],
  ]),
  xy,
  0
).stats;
assert.equal(gap.status, 'open');
assert.equal(gap.open_vertices, 2);
assert.equal(gap.area_mm2, null);
for (const mesh of [
  path([
    [0, 0],
    [4, 4],
    [0, 3],
    [3, 0],
    [0, 0],
  ]),
  path([
    [0, 0],
    [4, 0],
    [2, 0],
    [1, 3],
    [0, 0],
  ]),
  [...box(), ...box()],
  [...box(2), ...box(2, [1, 1, 0])],
  [...box(), ...line([1, 1], [2, 2])],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0],
]) {
  const result = sliceSection(mesh, xy, 0).stats;
  assert.equal(result.status, 'ambiguous');
  assert.equal(result.area_mm2, null);
}
assert.throws(() => sectionFrame('UV', [0, 0, 0]));
assert.throws(() => sectionFrame('UV', [1, Infinity, 0]));
assert.throws(() => sliceSection(cube, xy, NaN));
assert.throws(() => sliceSection([NaN, ...cube.slice(1)], xy, 1));
assert.throws(() => sliceSection(cube.slice(1), xy, 1));

function plate(name) {
  const file = readFileSync(new URL('./example/' + name + '.step', import.meta.url));
  return Float64Array.from(parseStep(Uint8Array.from(file).buffer).mesh.flat());
}
const [cad, work] = [plate('plate'), plate('plate-work')];
const ref = sliceSection(cad, xy, 0).stats,
  part = sliceSection(work, xy, 0).stats;
assert.deepEqual(ref.span_mm, [80, 60]);
assert.deepEqual(part.span_mm, [80, 60]);
assert.deepEqual([ref.loops, ref.holes, part.loops, part.holes], [6, 5, 5, 4]);
near(ref.area_mm2, 4125.182147447827, 1e-7);
near(part.area_mm2, 4136.948035190223, 1e-7);
near(sliceSection(cad, sectionFrame('XZ'), 0).stats.area_mm2, 560);
near(sliceSection(work, sectionFrame('XZ'), 0).stats.area_mm2, 550);
assert.deepEqual(sectionEvidence({}), []);
const evidence = sectionEvidence({
  sections: {
    planes: [
      {
        id: 'А',
        ...xy,
        offset_mm: 0,
        work: part,
        cad: ref,
        dimensions: [
          {
            distance_mm: 5,
            points: [
              { layer: 'work', xyz_mm: [0, 0, 0] },
              { layer: 'cad', xyz_mm: [3, 4, 0] },
            ],
          },
        ],
      },
    ],
  },
});
assert.ok(evidence.some((r) => r.unit === 'мм²' && Number(r.value) === part.area_mm2));
assert.ok(evidence.some((r) => r.unit === 'мм' && Number(r.value) === 5));
console.log(
  'Сечения · куб, касания, наклон, разрывы, пересечения, отверстия, привязка, журнал и обе модели STEP проверены.'
);
