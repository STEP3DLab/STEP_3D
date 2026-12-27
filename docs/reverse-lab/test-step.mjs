import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { isStepBuffer, parseStep } from './step.mjs';
import {
  analyzeSubmission,
  parseSTL,
  criteriaFingerprint,
  makeAssignmentPackage,
  readAssignmentPackage,
} from './core.mjs';

const file = (name) => new Uint8Array(readFileSync(new URL('./example/' + name, import.meta.url))).buffer;
const plate = file('plate.step'),
  work = file('plate-work.step');
const source = new TextDecoder().decode(plate);
const bytes = (s) => new TextEncoder().encode(s).buffer;
const hash = (buffer) => createHash('sha256').update(new Uint8Array(buffer)).digest('hex');
assert.ok(isStepBuffer(plate));
assert.ok(!isStepBuffer(file('gigabot-cad.stl')));
assert.throws(() => parseSTL(plate, 10), /STEP/);

// Independent dimensional and volume checks against the design, not fixture
// tessellation counts or self-comparisons of exported triangles.
const { mesh, cad } = parseStep(plate);
assert.equal(cad.faces, 15);
assert.deepEqual(cad.size_mm, [80, 60, 10]);
assert.deepEqual(cad.radii_mm, [4, 5, 12]);
assert.equal(cad.planes, 6);
assert.equal(cad.cylinders, 9);
assert.equal(cad.cylinder_faces.filter((row) => row.sweep_deg === 90 && !row.internal).length, 4);
const holes = cad.cylinder_faces.filter((row) => row.sweep_deg === 360 && row.internal);
assert.equal(holes.length, 5);
for (const [x, y, r] of [
  [0, 0, 12],
  [-29, -19, 4],
  [29, -19, 4],
  [-29, 19, 4],
  [29, 19, 4],
]) {
  assert.ok(
    holes.some((h) => h.origin_mm[0] === x && h.origin_mm[1] === y && h.radius_mm === r && h.span_mm === 10)
  );
}
const exactVolume = (80 * 60 - 25 * (4 - Math.PI) - Math.PI * (12 ** 2 + 4 * 4 ** 2)) * 10;
assert.ok(Math.abs(cad.volume_mesh_mm3 - exactVolume) < 2);
assert.deepEqual(parseStep(plate).mesh, mesh);
const comment = source
  .replace('HEADER;', 'HEADER; /* #1020 = FOREIGN(); */ ')
  .replace('Open CASCADE Model', "Expert''s test ; #15=XYZ();");
assert.deepEqual(parseStep(bytes(comment)).mesh, mesh);
const cm = source.replace('.MILLI.,.METRE.', '.CENTI.,.METRE.');
assert.deepEqual(parseStep(bytes(cm)).cad.size_mm, [800, 600, 100]);
for (const [from, to] of [
  ['END-ISO-10303-21;', ''],
  ['.MILLI.,.METRE.', '.FROG.,.METRE.'],
  ['#17 = ADVANCED_FACE', '#17 = UNSUPPORTED'],
  ['#72 = CYLINDRICAL_SURFACE', '#72 = B_SPLINE_SURFACE_WITH_KNOTS'],
  ["#72 = CYLINDRICAL_SURFACE('',#73,5.);", "#72 = CYLINDRICAL_SURFACE('',#73,8.);"],
  ['#16 = CLOSED_SHELL', '#16 = OPEN_SHELL'],
  ['ENDSEC;\nEND-ISO', "#123456 = MANIFOLD_SOLID_BREP('',#16);\nENDSEC;\nEND-ISO"],
  ['ENDSEC;\nEND-ISO', "#123456 = MAPPED_ITEM('',#11,#16);\nENDSEC;\nEND-ISO"],
  ['#1 = APPLICATION_PROTOCOL_DEFINITION', '#2 = APPLICATION_PROTOCOL_DEFINITION'],
  ['#17 = ADVANCED_FACE', '#17 = ' + '('.repeat(40) + 'ADVANCED_FACE'],
]) {
  const damaged = source.replace(from, to);
  assert.notEqual(damaged, source);
  assert.throws(() => parseStep(bytes(damaged)), /STEP/);
}
// Small synthetic exchange files isolate analytic and faceted geometry.
function exchange(type, body) {
  return bytes(`ISO-10303-21;
HEADER; FILE_SCHEMA(('AUTOMOTIVE_DESIGN')); ENDSEC;
DATA;
#1 = ${type}_SHAPE_REPRESENTATION('',(#2),#50);
${body}
#50 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3)
 GLOBAL_UNIT_ASSIGNED_CONTEXT((#51,#52)) REPRESENTATION_CONTEXT('','') );
#51 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );
#52 = ( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );
ENDSEC; END-ISO-10303-21;`);
}
const tetra = exchange(
  'FACETED_BREP',
  `
#2=FACETED_BREP('',#3);
#3=CLOSED_SHELL('',(#11,#12,#13,#14));
#4=CARTESIAN_POINT('',(0.,0.,0.));
#5=CARTESIAN_POINT('',(2.,0.,0.));
#6=CARTESIAN_POINT('',(0.,3.,0.));
#7=CARTESIAN_POINT('',(0.,0.,4.));
#11=FACE('',(#21));
#12=FACE('',(#22));
#13=FACE('',(#23));
#14=FACE('',(#24));
#21=FACE_OUTER_BOUND('',#31,.T.);
#22=FACE_OUTER_BOUND('',#32,.T.);
#23=FACE_OUTER_BOUND('',#33,.T.);
#24=FACE_OUTER_BOUND('',#34,.T.);
#31=POLY_LOOP('',(#4,#6,#5));
#32=POLY_LOOP('',(#4,#5,#7));
#33=POLY_LOOP('',(#4,#7,#6));
#34=POLY_LOOP('',(#5,#6,#7));`
);
assert.equal(parseStep(tetra).cad.volume_mesh_mm3, 4);
const inches = new TextDecoder().decode(tetra).replace(
  '#51 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );',
  `
#51=(CONVERSION_BASED_UNIT('INCH',#53) LENGTH_UNIT() NAMED_UNIT(*));
#53=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#54);
#54=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));`
);
assert.equal(parseStep(bytes(inches)).cad.unit_mm, 25.4);
assert.ok(Math.abs(parseStep(bytes(inches)).cad.volume_mesh_mm3 - 4 * 25.4 ** 3) < 1e-8);
const ball = exchange(
  'ADVANCED_BREP',
  `
#2=MANIFOLD_SOLID_BREP('',#3);
#3=CLOSED_SHELL('',(#4));
#4=ADVANCED_FACE('',(#5),#9,.T.);
#5=FACE_BOUND('',#6,.T.);
#6=VERTEX_LOOP('',#7);
#7=VERTEX_POINT('',#8);
#8=CARTESIAN_POINT('',(0.,0.,-2.));
#9=SPHERICAL_SURFACE('',#10,2.);
#10=AXIS2_PLACEMENT_3D('',#11,$,$);
#11=CARTESIAN_POINT('',(0.,0.,0.));`
);
const ballCAD = parseStep(ball).cad;
assert.deepEqual(ballCAD.radii_mm, [2]);
assert.deepEqual(ballCAD.size_mm, [4, 4, 4]);
assert.ok(Math.abs(ballCAD.volume_mesh_mm3 - (32 * Math.PI) / 3) < 0.1);

const opts = { mesh: plate, meshScale: 1, scale: 1, aligned: true, tol: 0.15 };
const report = await analyzeSubmission({ ...opts, scan: work, scanName: 'work.STP' });
assert.equal(report.source.scan_sha256, hash(work));
assert.equal(report.source.mesh_sha256, hash(plate));
assert.deepEqual(report.cad.radii_mm, [4, 5, 12]);
assert.deepEqual(report.work_cad.radii_mm, [4, 5, 12.5]);
assert.ok(report.mesh_topology.closed_oriented_edge_and_link_conditions);
assert.ok(report.source_topology.closed_oriented_edge_and_link_conditions);
assert.ok(report.comparison.max > 3);
assert.ok(report.surface_comparison.reference_to_source.max > 4);
assert.ok(Math.abs(report.comparison.p95 - 0.5) < 0.002);
// Independent exact distance to the analytic plate, with no mesh access.
// Its footprint is a rounded rectangle minus disjoint circular cutouts.
// The signed distance of its extrusion combines this 2D value with the
// two planar caps. This oracle only applies to this particular design.
function toPlate(x, y, z, work) {
  const dx = Math.abs(x) - 35,
    dy = Math.abs(y) - 25;
  let footprint = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 5;
  footprint = Math.max(footprint, (work ? 12.5 : 12) - Math.hypot(x, y));
  for (const i of [-29, 29])
    for (const j of [-19, 19]) {
      if (work && i === 29 && j === 19) continue;
      footprint = Math.max(footprint, 4 - Math.hypot(x - i, y - j));
    }
  const cap = Math.abs(z) - 5;
  return Math.abs(Math.hypot(Math.max(0, cap), Math.max(0, footprint)) + Math.min(Math.max(footprint, cap), 0));
}
let largest = 0,
  thresholdDifferences = 0;
for (const [rows, toWork] of [
  [report.surface_comparison.source_samples, false],
  [report.surface_comparison.reference_samples, true],
]) {
  assert.equal(rows.length, 4096);
  for (const [x, y, z, actual] of rows) {
    const expected = toPlate(x, y, z, toWork);
    largest = Math.max(largest, Math.abs(actual - expected));
    if (actual <= opts.tol !== expected <= opts.tol) thresholdDifferences++;
  }
}
assert.ok(largest <= 0.001000001, largest);
assert.equal(thresholdDifferences, 0);
console.log(
  'STEP plate: 8192 analytic checks, max sampled distance error',
  largest,
  'mm, threshold differences',
  thresholdDifferences
);
const rubric = {
  schema: 'reverse-lab-rubric-1',
  name: 'STEP test',
  mesh_sha256: hash(plate),
  mesh_mm_per_unit: 1,
  rules: [{ id: 'A', label: 'Distance', metric: 'rms', weight: 100, limit: 0.1, critical: false }],
};
const sha = await criteriaFingerprint(rubric);
const pkg = await makeAssignmentPackage(rubric, sha, { mesh: { name: 'original.stp', buffer: plate } });
assert.equal(pkg.files.mesh.name, 'reference.step');
const restored = await readAssignmentPackage(JSON.stringify(pkg));
assert.equal(hash(restored.files.mesh.buffer), hash(plate));
pkg.files.mesh.name = 'reference.stl';
await assert.rejects(readAssignmentPackage(JSON.stringify(pkg)));
console.log(
  'PASS STEP: two Open CASCADE solids, dimensions, holes, volume, units, invalid input, topology, bidirectional distances, package and original hashes'
);
