// The report and packed triangles must come from the same analysis. Use its
// exact incidence/link diagnostics on the source files, before registration.
export function inspectVolumes(geometry, report) {
  if (!Array.isArray(geometry) || geometry.length !== 2 || !geometry[0] || !geometry[1]) return null;
  if (report?.signed_deviations?.status === 'BLOCKED' || report?.mesh_invalid_for_distance)
    return { reason: 'Проверка эталона CAD не пройдена. Устраните дефекты поверхности.' };

  function issue(mesh, t) {
    if (!t) return 'Нет диагностики сетки.';
    if (
      !(mesh instanceof Float64Array) ||
      mesh.length < 36 ||
      mesh.length > 900000 ||
      mesh.length % 9 ||
      mesh.length !== t.triangles * 9
    )
      return 'Размер сетки не соответствует отчёту или недостаточно граней.';
    if (
      ![undefined, null, false, 0, 'NONE', 'NOT_TESTED', 'UNKNOWN', 'NOT_DETECTED'].includes(
        t.self_intersections,
      ) ||
      ![undefined, null, true, 'UNKNOWN', 'NOT_TESTED', 'VALID'].includes(t.solid_validity)
    )
      return 'Отмечены самопересечения или другие дефекты тела.';
    if (t.duplicate_faces || t.degenerate_faces || t.ill_conditioned_faces_raw)
      return 'Есть повторные, вырожденные или плохо обусловленные грани.';
    if (t.boundary_edges) return 'Есть открытые рёбра. Для расчёта нужна замкнутая оболочка.';
    if (t.orientation_conflicts) return 'Обход граней не согласован.';
    if (t.closed_oriented_edge_and_link_conditions !== true || t.nonmanifold_edges || t.nonmanifold_vertices)
      return 'Проверьте замкнутость оболочки, рёбра и вершины.';
    if (t.edge_components !== 1 || t.vertex_components !== 1)
      return 'Для расчёта нужна одна связная оболочка.';
    return '';
  }

  function measure(m) {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.length; i++) {
      const k = i % 3,
        x = m[i];
      if (!Number.isFinite(x)) return null;
      lo[k] = Math.min(lo[k], x);
      hi[k] = Math.max(hi[k], x);
    }
    const box = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
    if (!(box > 0) || !Number.isFinite(box)) return null;

    // Translate the origin before computing signed tetrahedral volumes.
    // Neumaier compensation for Σ6V and the three oriented area sums.
    const o = lo.map((x, i) => x + (hi[i] - x) / 2);
    const sum = [0, 0, 0, 0],
      correction = [0, 0, 0, 0],
      magnitude = [0, 0, 0, 0];
    function add(k, value, scale) {
      const s = sum[k],
        next = s + value;
      correction[k] += Math.abs(s) >= Math.abs(value) ? s - next + value : value - next + s;
      sum[k] = next;
      magnitude[k] += scale;
    }
    for (let i = 0; i < m.length; i += 9) {
      const ax = m[i] - o[0],
        ay = m[i + 1] - o[1],
        az = m[i + 2] - o[2];
      const ux = m[i + 3] - m[i],
        uy = m[i + 4] - m[i + 1],
        uz = m[i + 5] - m[i + 2];
      const vx = m[i + 6] - m[i],
        vy = m[i + 7] - m[i + 1],
        vz = m[i + 8] - m[i + 2];
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const uu = ux * ux + uy * uy + uz * uz,
        vv = vx * vx + vy * vy + vz * vz;
      const ww = (m[i + 3] - m[i + 6]) ** 2 + (m[i + 4] - m[i + 7]) ** 2 + (m[i + 5] - m[i + 8]) ** 2;
      if (!(nx * nx + ny * ny + nz * nz > 1e-16 * uu * vv) || Math.min(uu, vv, ww) < 1e-24) return null;
      const sx = Math.abs(uy * vz) + Math.abs(uz * vy);
      const sy = Math.abs(uz * vx) + Math.abs(ux * vz);
      const sz = Math.abs(ux * vy) + Math.abs(uy * vx);
      add(1, nx, sx);
      add(2, ny, sy);
      add(3, nz, sz);
      add(0, ax * nx, Math.abs(ax) * sx);
      add(0, ay * ny, Math.abs(ay) * sy);
      add(0, az * nz, Math.abs(az) * sz);
    }
    // A closed oriented surface must have zero net area vector. Reject
    // catastrophic cancellation at the scale of the actual products.
    const guard = 64 * Number.EPSILON;
    for (let k = 1; k <= 3; k++) if (Math.abs(sum[k] + correction[k]) > guard * magnitude[k]) return null;
    const six = Math.abs(sum[0] + correction[0]);
    if (!(six > guard * magnitude[0]) || six > 6 * box + guard * magnitude[0]) return null;
    return six / 6;
  }

  const topology = [report?.source_topology, report?.mesh_topology];
  const volumes = [];
  for (let i = 0; i < 2; i++) {
    const label = i ? 'Эталон CAD. ' : 'Работа. ';
    const reason = issue(geometry[i], topology[i]);
    if (reason) return { reason: label + reason };
    const value = measure(geometry[i]);
    if (!Number.isFinite(value) || !(value > 0))
      return { reason: label + 'Сетка вырождена или объём нельзя устойчиво вычислить. Проверьте геометрию.' };
    volumes.push(value);
  }
  const [work_mm3, cad_mm3] = volumes;
  const delta_mm3 = work_mm3 - cad_mm3;
  const delta_percent = (delta_mm3 / cad_mm3) * 100;
  if (!Number.isFinite(delta_percent))
    return { reason: 'Не удалось рассчитать относительную разницу объёмов.' };
  return {
    work_mm3,
    cad_mm3,
    delta_mm3,
    delta_percent,
    method: 'oriented_mesh_tetrahedra_compensated',
    contributes_to_score: false,
    solid_validity: 'UNKNOWN',
    self_intersections: 'NOT_EXCLUDED',
    warning:
      'Объём по триангуляции. Самопересечения не исключены. Совпадение объёмов не подтверждает совпадение формы.',
  };
}
