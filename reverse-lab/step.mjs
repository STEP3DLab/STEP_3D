// ISO 10303-21 reader for single analytic B-reps. Coordinates and all lengths
// returned here are in mm. Never skip a face, infer a unit or repair geometry.
export function isStepBuffer(buffer) {
  return (
    buffer instanceof ArrayBuffer &&
    /^\s*ISO-10303-21\s*;/i.test(
      new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(96, buffer.byteLength)))
    )
  );
}

export function parseStep(buffer) {
  const error = (text) => {
    throw new Error('STEP · ' + text);
  };
  const requireStep = (ok, text = 'Повреждённая или неполная геометрия.') => {
    if (!ok) error(text);
  };
  const unsupported = (text) => error(text + ' Для такой детали экспортируйте из САПР STL с известной точностью.');
  requireStep(isStepBuffer(buffer), 'Не найден заголовок ISO-10303-21.');
  requireStep(buffer.byteLength <= 16 * 1024 * 1024, 'Файл превышает лимит 16 МБ.');

  // A bounded Part 21 tokenizer. Quoted labels (including escaped apostrophes)
  // and comments never enter the entity graph as executable syntax.
  const text = new TextDecoder('latin1').decode(buffer).replace(/^ï»¿/, '');
  const token =
    /\s+|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|#[0-9]+|\.[A-Z0-9_]+\.|[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?|[A-Z_][A-Z_0-9-]*|[(),;=*$]/iy;
  let index = 0,
    budget = 2400000;
  function next() {
    while (index < text.length) {
      requireStep(--budget > 0, 'Слишком много элементов в файле.');
      token.lastIndex = index;
      const match = token.exec(text);
      if (!match) error('Ошибка формата около позиции ' + index + '.');
      index = token.lastIndex;
      const raw = match[0];
      if (raw.startsWith('/*') || /^\s/.test(raw)) continue;
      if (raw[0] === "'") return "''";
      requireStep(raw.length < 128, 'Слишком длинная лексема.');
      return raw.toUpperCase();
    }
    return '';
  }
  let current = next();
  const take = () => {
    const val = current;
    current = next();
    return val;
  };
  const expect = (symbol) =>
    requireStep(take() === symbol, 'Неверная структура данных около позиции ' + index + '.');
  const idPattern = /^#[1-9]\d*$/;
  function call(depth) {
    requireStep(/^[A-Z_][A-Z0-9_]*$/.test(current), 'Ошибка чтения типа объекта.');
    return { type: take(), args: list(depth + 1) };
  }
  function list(depth) {
    requireStep(depth < 28, 'Слишком глубокая вложенность параметров.');
    expect('(');
    const arr = [];
    if (current !== ')')
      for (;;) {
        if (current === '(') arr.push(list(depth + 1));
        else if (/^[A-Z_]/.test(current)) arr.push(call(depth + 1));
        else if (idPattern.test(current) || /^\.[A-Z_0-9]+\.$/.test(current) || ["''", '*', '$'].includes(current))
          arr.push(take());
        else {
          requireStep(current !== '' && Number.isFinite(+current), 'Неверное значение параметра.');
          arr.push(+take());
        }
        if (current !== ',') break;
        take();
      }
    expect(')');
    return arr;
  }

  expect('ISO-10303-21');
  expect(';');
  expect('HEADER');
  expect(';');
  let fileSchema = false;
  while (current !== 'ENDSEC') {
    if (call(0).type === 'FILE_SCHEMA') fileSchema = true;
    expect(';');
  }
  requireStep(fileSchema, 'Не указана схема файла.');
  expect('ENDSEC');
  expect(';');
  expect('DATA');
  expect(';');
  const entities = new Map(),
    byType = new Map();
  while (current !== 'ENDSEC') {
    const id = take();
    requireStep(idPattern.test(id) && !entities.has(id), 'Неверный или повторный идентификатор объекта.');
    requireStep(entities.size < 120000, 'Слишком сложная модель.');
    expect('=');
    const parts = [];
    if (current === '(') {
      take();
      while (current !== ')') parts.push(call(0));
      take();
    } else parts.push(call(0));
    expect(';');
    requireStep(parts.length && parts.length <= 30, 'Некорректная запись объекта.');
    const record = { id, ...parts[0], parts };
    entities.set(id, record);
    for (const { type } of parts) {
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type).push(record);
    }
  }
  expect('ENDSEC');
  expect(';');
  expect('END-ISO-10303-21');
  expect(';');
  requireStep(current === '', 'Лишние секции после завершения файла.');
  const all = (type) => byType.get(type) ?? [];
  const part = (entity, type) => entity.parts.find((p) => p.type === type)?.args;
  function get(id, type) {
    const r = entities.get(id);
    requireStep(
      r && (!type || r.type === type),
      'Отсутствует объект или нарушена связь ' + (typeof id === 'string' ? id : '') + '.'
    );
    return r;
  }
  const args = (id, type) => get(id, type).args;
  const array = (list, min = 1, max = 20000) => {
    requireStep(Array.isArray(list) && list.length >= min && list.length <= max, 'Неверное количество параметров.');
    return list;
  };
  const flag = (val) => {
    requireStep(val === '.T.' || val === '.F.', 'Неверное направление элемента.');
    return val === '.T.';
  };
  const real = (val) => {
    requireStep(Number.isFinite(val), 'Не указано число.');
    return val;
  };
  const positive = (val) => {
    requireStep(real(val) > 0, 'Требуется положительное значение.');
    return val;
  };

  // Read only units assigned to the 3D context. A conversion such as inches
  // may include additional SI definitions which are not the model unit.
  const contexts = all('GLOBAL_UNIT_ASSIGNED_CONTEXT').filter(
    (c) => part(c, 'GEOMETRIC_REPRESENTATION_CONTEXT')?.[0] === 3
  );
  requireStep(contexts.length > 0, 'Не заданы единицы трёхмерной модели.');
  function unitValue(id, kind, depth = 0) {
    requireStep(depth < 4, 'Циклическая связь единиц.');
    const r = get(id);
    const si = part(r, 'SI_UNIT');
    if (si) {
      const prefix = { $: 1, '.MILLI.': 1e-3, '.CENTI.': 1e-2, '.DECI.': 1e-1, '.MICRO.': 1e-6, '.KILO.': 1e3 }[
        si[0]
      ];
      requireStep(
        prefix && si[1] === (kind === 'LENGTH_UNIT' ? '.METRE.' : '.RADIAN.'),
        'Ошибка единицы измерения SI.'
      );
      return prefix * (kind === 'LENGTH_UNIT' ? 1000 : 1);
    }
    const based = part(r, 'CONVERSION_BASED_UNIT');
    requireStep(based, 'Неизвестная единица измерения.');
    const factor = get(based[1]);
    const measure =
      part(factor, 'MEASURE_WITH_UNIT') ??
      part(factor, kind === 'LENGTH_UNIT' ? 'LENGTH_MEASURE_WITH_UNIT' : 'PLANE_ANGLE_MEASURE_WITH_UNIT');
    requireStep(
      measure && measure[0]?.type === (kind === 'LENGTH_UNIT' ? 'LENGTH_MEASURE' : 'PLANE_ANGLE_MEASURE'),
      'Неверный коэффициент единиц.'
    );
    return positive(measure[0].args[0]) * unitValue(measure[1], kind, depth + 1);
  }
  function unit(kind, optional = false) {
    const values = contexts.map((c) => {
      const ids = array(part(c, 'GLOBAL_UNIT_ASSIGNED_CONTEXT')[0], 1, 32).filter((id) => part(get(id), kind));
      if (optional && !ids.length) return null;
      requireStep(ids.length === 1, 'Неоднозначные единицы модели.');
      return positive(unitValue(ids[0], kind));
    });
    requireStep(
      values.every((v) => v === values[0]),
      'Смешанные системы единиц в модели.'
    );
    return values[0];
  }
  const unitMM = unit('LENGTH_UNIT');
  const angleUnit = unit('PLANE_ANGLE_UNIT', true);
  const solids = [...all('MANIFOLD_SOLID_BREP'), ...all('FACETED_BREP')];
  if (
    solids.length !== 1 ||
    all('CLOSED_SHELL').length !== 1 ||
    [
      'NEXT_ASSEMBLY_USAGE_OCCURRENCE',
      'ITEM_DEFINED_TRANSFORMATION',
      'MAPPED_ITEM',
      'OPEN_SHELL',
      'BREP_WITH_VOIDS',
      'TESSELLATED_SHAPE_REPRESENTATION',
      'SHELL_BASED_SURFACE_MODEL',
      'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION',
      'CSG_SOLID',
      'EXTRUDED_AREA_SOLID',
      'REVOLVED_AREA_SOLID',
      'BOOLEAN_RESULT',
    ].some((type) => all(type).length)
  )
    unsupported('Требуется одна деталь с замкнутой оболочкой B-rep без сборочных преобразований.');
  // A geometric B-rep representation must link this solid to a unit context.
  const representations = [
    'ADVANCED_BREP_SHAPE_REPRESENTATION',
    'FACETED_BREP_SHAPE_REPRESENTATION',
    'SHAPE_REPRESENTATION',
  ]
    .flatMap((type) => all(type))
    .filter((r) => Array.isArray(r.args[1]) && r.args[1].includes(solids[0].id));
  requireStep(
    representations.length > 0 && representations.every((r) => contexts.some((c) => c.id === r.args[2])),
    'Для тела не найдена связь с системой единиц.'
  );
  const faceIds = array(args(solids[0].args[1], 'CLOSED_SHELL')[1], 1);
  const faceSet = new Set(faceIds);
  const faces = [...all('ADVANCED_FACE'), ...all('FACE_SURFACE'), ...all('FACE')];
  requireStep(
    faceIds.length === faces.length && faceSet.size === faceIds.length && faces.every((f) => faceSet.has(f.id)),
    'Найдены неучтённые или повторные грани.'
  );
  const mesh = [],
    chord = 0.001,
    tau = 2 * Math.PI;
  const cad = {
    schema: 'reverse-lab-step-brep-1',
    solids: 1,
    faces: faces.length,
    planes: 0,
    cylinders: 0,
    cones: 0,
    spheres: 0,
    tori: 0,
    radii_mm: [],
    cylinder_faces: [],
    plane_faces: [],
    sphere_faces: [],
    torus_faces: [],
    cone_faces: [],
    size_mm: [],
    unit_mm: unitMM,
    chord_mm: chord,
    triangles: 0,
  };
  const eps = 1e-6;
  const mul = (a, s) => a.map((v) => v * s);
  const plus = (a, b) => a.map((v, i) => v + b[i]);
  const minus = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const length = (a) => Math.hypot(...a);
  const normalize = (a) => mul(a, 1 / positive(length(a)));
  const near = (a, b) => length(minus(a, b)) <= eps;
  const vector = (id, type) => array(args(id, type)[1], 3, 3).map(real);
  const point = (id) => {
    const v = mul(vector(id, 'CARTESIAN_POINT'), unitMM);
    requireStep(
      v.every((x) => Math.abs(x) <= 1e6),
      'Координата превышает 1 000 000 мм.'
    );
    return v;
  };
  const direction = (id) => normalize(vector(id, 'DIRECTION'));
  function frame(z, origin, ref = null) {
    const a = ref ?? (Math.abs(z[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0]);
    const y = normalize(cross(z, a));
    return { origin, z, x: normalize(cross(y, z)), y };
  }
  function placement(id) {
    const [, o, z, x] = args(id, 'AXIS2_PLACEMENT_3D');
    return frame(z === '$' ? [0, 0, 1] : direction(z), point(o), x === '$' ? null : direction(x));
  }
  function emit(a, b, c, normal) {
    requireStep(mesh.length < 100000, 'Более 100 000 треугольников после разбиения.');
    const ab = minus(b, a),
      ac = minus(c, a),
      n = cross(ab, ac);
    requireStep(
      length(n) > 1e-8 * length(ab) * length(ac) && Math.abs(dot(n, normal)) > 0,
      'После разбиения получена вырожденная грань.'
    );
    mesh.push(dot(n, normal) > 0 ? [...a, ...b, ...c] : [...a, ...c, ...b]);
  }
  const vertex = (id) => point(args(id, 'VERTEX_POINT')[1]);
  const edgeCache = new Map();
  let totalSegments = 0,
    visits = 0;
  function makeEdge(id) {
    const [, start, end, shape, sense] = args(id, 'EDGE_CURVE');
    const a = vertex(start),
      b = vertex(end),
      forward = flag(sense);
    let curve = get(shape);
    if (['SURFACE_CURVE', 'SEAM_CURVE'].includes(curve.type)) curve = get(curve.args[1]);
    if (curve.type === 'LINE') {
      const origin = point(curve.args[1]);
      const [, dir, mag] = args(curve.args[2], 'VECTOR');
      positive(mag);
      const d = direction(dir);
      requireStep(
        [a, b].every((p) => length(cross(minus(p, origin), d)) < eps) &&
          dot(minus(b, a), d) * (forward ? 1 : -1) > 0,
        'Отрезок не согласован с вершинами ' + id + '.'
      );
      return { points: [a, b] };
    }
    if (curve.type !== 'CIRCLE') unsupported('Ребро ' + id + ' типа ' + curve.type + ' не поддерживается.');
    const { origin, z } = placement(curve.args[1]);
    const radius = positive(curve.args[2]) * unitMM;
    const axis = mul(z, forward ? 1 : -1);
    const u = minus(a, origin),
      v = minus(b, origin);
    requireStep(
      [u, v].every((p) => Math.abs(dot(p, axis)) < eps && Math.abs(length(p) - radius) < eps),
      'Круговая кромка ' + id + ' не согласована с вершинами.'
    );
    const x = normalize(u),
      y = normalize(cross(axis, x));
    let sweep = start === end ? tau : Math.atan2(dot(v, y), dot(v, x));
    if (sweep < 0) sweep += tau;
    requireStep(sweep > 1e-10, 'Дуга нулевой длины.');
    // Uniform angular step; at least 64 segments on a full turn. Rounded
    // quadrants reproduce axis-aligned extrema when the seam is axial.
    const delta = Math.min(tau / 64, 2 * Math.acos(Math.max(0, 1 - chord / radius)));
    const n = sweep === tau ? 4 * Math.ceil(sweep / delta / 4) : Math.max(1, Math.ceil(sweep / delta - 1e-10));
    totalSegments += n;
    requireStep(n <= 10000 && totalSegments <= 100000, 'Слишком много сегментов кривых.');
    const points = [a];
    for (let i = 1; i < n; i++) {
      const angle = (sweep * i) / n;
      points.push(plus(origin, plus(mul(x, radius * Math.cos(angle)), mul(y, radius * Math.sin(angle)))));
    }
    points.push(b);
    return { points, origin, axis, radius, sweep };
  }
  function loop(id) {
    const bound = get(id);
    requireStep(['FACE_BOUND', 'FACE_OUTER_BOUND'].includes(bound.type), 'Неизвестная граница.');
    const loop = get(bound.args[1]);
    if (loop.type === 'VERTEX_LOOP') return { pole: vertex(loop.args[1]), edges: [], points: [] };
    const ids = array(loop.args[1]);
    visits += ids.length;
    requireStep(visits <= 240000, 'Превышен лимит рёбер.');
    let edges;
    if (loop.type === 'POLY_LOOP') {
      const points = ids.map(point);
      edges = points.map((p, i) => ({ points: [p, points[(i + 1) % points.length]] }));
    } else {
      if (loop.type !== 'EDGE_LOOP') unsupported('Не поддерживается контур ' + loop.type + '.');
      edges = ids.map((ref) => {
        const [, , , edgeId, orient] = args(ref, 'ORIENTED_EDGE');
        if (!edgeCache.has(edgeId)) edgeCache.set(edgeId, makeEdge(edgeId));
        const edge = edgeCache.get(edgeId);
        visits += edge.points.length;
        requireStep(visits <= 500000, 'Превышен лимит сегментов.');
        return flag(orient) ? edge : { ...edge, points: edge.points.slice().reverse() };
      });
    }
    requireStep(
      edges.every((e, i) => near(e.points.at(-1), edges[(i + 1) % edges.length].points[0])),
      'Незамкнутая граница ' + id + '.'
    );
    let points = edges.flatMap((edge) => edge.points.slice(0, -1));
    if (!flag(bound.args[2])) points.reverse();
    return { edges, points, outer: bound.type === 'FACE_OUTER_BOUND' };
  }
  // Planar faces with fine rounded holes otherwise create hundreds of long
  // coplanar slivers. Insert a small regular set of interior Steiner points
  // and locally improve triangles without moving any original boundary.
  function improve(indices, coords, vertices, f) {
    if (vertices.length < 80 || vertices.length > 8000) return;
    const x = (i) => coords[2 * i],
      y = (i) => coords[2 * i + 1];
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (let i = 0; i < vertices.length; i++) {
      x0 = Math.min(x0, x(i));
      x1 = Math.max(x1, x(i));
      y0 = Math.min(y0, y(i));
      y1 = Math.max(y1, y(i));
    }
    const size = Math.max(x1 - x0, y1 - y0);
    const step = size / 16;
    const cross2 = (a, b, u, v) => (x(b) - x(a)) * (v - y(a)) - (y(b) - y(a)) * (u - x(a));
    const delta = step * step * 1e-8;
    for (let i = 0; i < 16; i++)
      for (let j = 0; j < 16; j++) {
        const u = x0 + step * (i + 0.381966),
          v = y0 + step * (j + 0.414214);
        if (u >= x1 || v >= y1) continue;
        for (let pos = 0; pos < indices.length; pos += 3) {
          const a = indices[pos],
            b = indices[pos + 1],
            c = indices[pos + 2];
          if (cross2(a, b, u, v) <= delta || cross2(b, c, u, v) <= delta || cross2(c, a, u, v) <= delta) continue;
          const idx = vertices.length;
          vertices.push(plus(f.origin, plus(mul(f.x, u), mul(f.y, v))));
          coords.push(u, v);
          indices[pos + 2] = idx;
          indices.push(b, c, idx, c, a, idx);
          break;
        }
      }
    const stride = vertices.length,
      queue = [],
      edges = new Map();
    const next = (i) => (i % 3 === 2 ? i - 2 : i + 1);
    const prev = (i) => (i % 3 === 0 ? i + 2 : i - 1);
    const insert = (i) => {
      edges.set(indices[i] * stride + indices[next(i)], i);
      queue.push(i);
    };
    for (let i = 0; i < indices.length; i++) insert(i);
    const sq = (a, b) => (x(a) - x(b)) ** 2 + (y(a) - y(b)) ** 2;
    for (let pos = 0; pos < queue.length && pos < indices.length * 20; pos++) {
      const i = queue[pos],
        a = indices[i],
        b = indices[next(i)],
        c = indices[prev(i)];
      const j = edges.get(b * stride + a);
      if (j === undefined) continue;
      const d = indices[prev(j)];
      if (
        c === d ||
        sq(c, d) >= sq(a, b) * 0.99999 ||
        cross2(c, d, x(b), y(b)) <= delta ||
        cross2(d, c, x(a), y(a)) <= delta
      )
        continue;
      edges.delete(a * stride + b);
      edges.delete(b * stride + a);
      indices[i] = d;
      indices[j] = c;
      for (const k of [i, next(i), prev(i), j, next(j), prev(j)]) insert(k);
    }
  }
  function planar(id, loops, f, sign) {
    if (!f) {
      // FACETED_BREP defines the normal by its outer polygon.
      const { points } = loops.find((l) => l.outer) ?? loops[0];
      requireStep(loops.length === 1 || loops.some((l) => l.outer), 'Неизвестен внешний полигон.');
      let n = [0, 0, 0];
      for (let j = 1; j + 1 < points.length; j++)
        n = plus(n, cross(minus(points[j], points[0]), minus(points[j + 1], points[0])));
      f = frame(normalize(n), points[0]);
    }
    const { x, y, z, origin } = f;
    const normal = mul(z, sign);
    const contours = loops
      .map(({ points, outer }) => {
        const xy = array(points, 3, 20000).map((p) => {
          const offset = minus(p, origin);
          requireStep(Math.abs(dot(z, offset)) < eps, 'Контур ' + id + ' выходит за пределы плоскости.');
          return [dot(x, offset), dot(y, offset)];
        });
        const area =
          Math.abs(
            xy.reduce((sum, [u, v], i) => {
              const [u1, v1] = xy[(i + 1) % xy.length];
              return sum + u * v1 - v * u1;
            }, 0)
          ) / 2;
        requireStep(area > 0, 'Нулевая площадь контура ' + id + '.');
        return { points, xy, area, outer };
      })
      .sort((a, b) => b.area - a.area);
    requireStep(
      contours.slice(1).every((c) => !c.outer),
      'Внутренний контур помечен как внешний.'
    );
    const coords = [],
      holes = [],
      vertices = [];
    for (const c of contours) {
      if (vertices.length) holes.push(vertices.length);
      for (const xy of c.xy) coords.push(...xy);
      for (const p of c.points) vertices.push(p);
    }
    requireStep(vertices.length <= 20000, 'Слишком сложная граница плоскости.');
    const indices = stepPolygon.earcut(coords, holes, 2);
    requireStep(
      indices.length && stepPolygon.deviation(coords, holes, 2, indices) < 1e-8,
      'Невозможно разбить грань ' + id + ' с сохранением площади и отверстий.'
    );
    improve(indices, coords, vertices, f);
    for (let i = 0; i < indices.length; i += 3)
      emit(vertices[indices[i]], vertices[indices[i + 1]], vertices[indices[i + 2]], normal);
    cad.planes++;
    cad.plane_faces.push({ id, origin_mm: origin, normal, inner_loops: holes.length });
  }

  // Two circular borders and zero or two straight generators. The zipper
  // triangulation also preserves different segment counts on a chamfer.
  function ruled(id, loops, surf, sign) {
    const { origin, z } = placement(surf.args[1]);
    const cylinder = surf.type === 'CYLINDRICAL_SURFACE';
    const radius = real(surf.args[2]) * unitMM;
    if (!cylinder) requireStep(angleUnit, 'Неизвестны угловые единицы конуса.');
    const angle = cylinder ? 0 : real(surf.args[3]) * angleUnit;
    requireStep(radius >= 0 && Math.abs(angle) < Math.PI / 2, 'Некорректный конус или цилиндр.');
    const edges = loops.flatMap((l) => l.edges);
    const arcs = edges.filter((e) => e.radius);
    if (
      arcs.length !== 2 ||
      !((edges.length === 4 && loops.length === 1) || (edges.length === 2 && loops.length === 2))
    )
      unsupported('Составная или пересечённая поверхность ' + id + ' не поддерживается.');
    const [a, b] = arcs;
    for (const arc of arcs) {
      const offset = minus(arc.origin, origin);
      requireStep(
        length(cross(offset, z)) < eps &&
          length(cross(arc.axis, z)) < eps &&
          Math.abs(radius + Math.tan(angle) * dot(offset, z) - arc.radius) < eps,
        'Кромка и поверхность ' + id + ' не согласованы по оси или радиусу.'
      );
    }
    const diff = minus(b.origin, a.origin),
      axis = normalize(diff),
      span = length(diff);
    requireStep(
      Math.abs(a.sweep - b.sweep) < 1e-8 && (loops.length === 1 || a.sweep === tau),
      'Разные углы кромок ' + id + '.'
    );
    const radial = (p, c) => normalize(minus(p, c.origin));
    const u = a.points,
      v = b.points.slice();
    const travel = (points, arc) => dot(cross(radial(points[0], arc), radial(points[1], arc)), axis);
    if (travel(u, a) * travel(v, b) < 0) v.reverse();
    if (!near(radial(u[0], a), radial(v[0], b)) || !near(radial(u.at(-1), a), radial(v.at(-1), b)))
      unsupported('Угловое смещение швов ' + id + '.');
    // Reject a swapped diagonal or an oblique boundary instead of bridging it.
    for (const edge of edges.filter((e) => !e.radius)) {
      const [p, q] = edge.points;
      requireStep(
        [0, -1].some((k) => (near(p, u.at(k)) && near(q, v.at(k))) || (near(q, u.at(k)) && near(p, v.at(k)))),
        'Смещённое ребро поверхности ' + id + '.'
      );
    }
    const n = u.length - 1,
      m = v.length - 1;
    let i = 0,
      j = 0;
    while (i < n || j < m) {
      const normal = mul(radial(u[i], a), sign);
      if (j === m || (i < n && (i + 1) * m <= (j + 1) * n)) {
        emit(u[i], v[j], u[i + 1], normal);
        i++;
      } else {
        emit(u[i], v[j], v[j + 1], normal);
        j++;
      }
    }
    if (cylinder) {
      cad.cylinders++;
      cad.cylinder_faces.push({
        id,
        origin_mm: a.origin,
        axis,
        span_mm: span,
        radius_mm: radius,
        internal: sign < 0,
        sweep_deg: (a.sweep * 360) / tau,
      });
    } else {
      cad.cones++;
      cad.cone_faces.push({
        id,
        origin_mm: a.origin,
        axis,
        span_mm: span,
        radii_mm: [a.radius, b.radius],
        internal: sign < 0,
        semi_angle_deg: (angle * 360) / tau,
      });
    }
  }

  // Three great-circle quarter arcs form the spherical corner of a box
  // fillet. Reuse their exact boundary samples to avoid numerical cracks.
  function spherePatch(ab, bc, ca, origin, radius, sign) {
    const n = ab.length - 1;
    requireStep(
      n === bc.length - 1 && n === ca.length - 1 && n * n + mesh.length <= 100000,
      'Слишком сложная сферическая грань.'
    );
    const tri = (a, b, c) => emit(a, b, c, mul(minus(a, origin), sign));
    let last = [ab[0]];
    for (let i = 1; i <= n; i++) {
      let row = bc;
      if (i < n) {
        const p = ab[i],
          q = ca[n - i];
        const u = normalize(minus(p, origin)),
          w = normalize(minus(q, origin));
        const v = normalize(minus(w, mul(u, dot(w, u))));
        const arc = Math.acos(Math.max(-1, Math.min(1, dot(u, w))));
        row = [p];
        for (let j = 1; j < i; j++) {
          const t = (arc * j) / i;
          row.push(plus(origin, mul(plus(mul(u, Math.cos(t)), mul(v, Math.sin(t))), radius)));
        }
        row.push(q);
      }
      for (let j = 0; j < i; j++) {
        tri(last[j], row[j], row[j + 1]);
        if (j > 0) tri(last[j - 1], last[j], row[j]);
      }
      last = row;
    }
  }
  function spherical(id, loops, surf, sign) {
    const { origin, x, y, z } = placement(surf.args[1]);
    const radius = positive(surf.args[2]) * unitMM;
    if (loops.length === 1 && loops[0].pole && faces.length === 1) {
      requireStep(Math.abs(length(minus(loops[0].pole, origin)) - radius) <= eps, 'Полюс вне сферы.');
      const n = Math.max(16, Math.ceil(tau / 8 / Math.acos(Math.max(0, 1 - chord / radius))));
      requireStep(8 * n * n <= 100000, 'Превышен лимит разбиения сферы.');
      // Reuse each edge for the two adjacent octants.
      const octant = (u, v) =>
        Array.from({ length: n + 1 }, (_, i) => {
          const angle = (i * tau) / (4 * n);
          const dir = i === 0 ? u : i === n ? v : plus(mul(u, Math.cos(angle)), mul(v, Math.sin(angle)));
          return plus(origin, mul(dir, radius));
        });
      for (const i of [1, -1])
        for (const j of [1, -1])
          for (const k of [1, -1]) {
            const a = mul(x, i),
              b = mul(y, j),
              c = mul(z, k);
            spherePatch(octant(a, b), octant(b, c), octant(c, a), origin, radius, sign);
          }
    } else {
      const edges = loops[0].edges;
      if (
        loops.length !== 1 ||
        edges.length !== 3 ||
        !edges.every(
          (e) =>
            e.radius &&
            Math.abs(e.sweep - tau / 4) < 1e-8 &&
            near(e.origin, origin) &&
            Math.abs(e.radius - radius) < eps
        )
      )
        unsupported('Составная сферическая поверхность ' + id + '.');
      spherePatch(...edges.map((e) => e.points), origin, radius, sign);
    }
    cad.spheres++;
    cad.sphere_faces.push({ id, origin_mm: origin, radius_mm: radius, internal: sign < 0 });
  }

  // A circular profile swept around an axis with two trimmed circular rims.
  // Reject offsets and intersections for which the simple grid is invalid.
  function toroidal(id, loops, surf, sign) {
    const { origin, z } = placement(surf.args[1]);
    const major = positive(surf.args[2]) * unitMM,
      minor = positive(surf.args[3]) * unitMM;
    const edges = loops[0].edges;
    if (loops.length !== 1 || edges.length !== 4 || !edges.every((e) => e.radius) || major <= minor)
      unsupported('Сложная тороидальная грань ' + id + '.');
    const axial = (e) => length(cross(e.axis, z)) < eps;
    const [a, d, b, c] = axial(edges[0]) ? edges : edges.slice(1).concat(edges[0]);
    requireStep(
      axial(a) &&
        axial(b) &&
        !axial(c) &&
        !axial(d) &&
        Math.abs(a.sweep - b.sweep) < 1e-8 &&
        Math.abs(c.radius - minor) < eps &&
        Math.abs(d.radius - minor) < eps &&
        Math.abs(c.sweep - d.sweep) < 1e-8 &&
        c.points.length === d.points.length,
      'Несогласованные кромки тора ' + id + '.'
    );
    const shift = (p) => minus(p, origin),
      height = (p) => dot(shift(p), z);
    const xy = (p) => minus(shift(p), mul(z, height(p)));
    const radial = (p) => normalize(xy(p));
    const center = (p) => plus(origin, mul(radial(p), major));
    const u = radial(a.points[0]),
      v = cross(z, u);
    const sweep = Math.sign(dot(radial(a.points[1]), v)) * a.sweep;
    requireStep(
      [a, b].every((e) => length(xy(e.origin)) < eps),
      'Смещённая ось тора ' + id + '.'
    );
    const left = c.points.slice().reverse(),
      right = d.points;
    const levels = left.length - 1;
    requireStep(
      near(center(left[0]), c.origin) && near(center(right[0]), d.origin),
      'Смещённая кромка тора ' + id + '.'
    );
    const inc = Math.min(tau / 64, 2 * Math.acos(Math.max(0, 1 - chord / (major + minor))));
    const count = Math.ceil(Math.abs(sweep) / inc);
    requireStep(2 * count * (levels - 1) <= 100000, 'Превышен лимит разбиения тора.');
    const at = (t) => plus(mul(u, Math.cos(sweep * t)), mul(v, Math.sin(sweep * t)));
    const tri = (p, q, r) => emit(p, q, r, mul(minus(p, center(p)), sign));
    let last = null;
    for (let i = 0; i <= levels; i++) {
      const r = length(xy(left[i])),
        h = height(left[i]);
      const o = plus(origin, mul(z, h));
      requireStep(
        Math.abs(Math.hypot(r - major, h) - minor) < eps &&
          near(left[i], plus(o, mul(u, r))) &&
          near(right[i], plus(o, mul(at(1), r))),
        'Неверный профиль тора ' + id + '.'
      );
      let row;
      if (i === 0 || i === levels) {
        row = i === 0 ? a.points : b.points.slice().reverse();
        requireStep(
          row.every((p, j) => near(p, plus(o, mul(at(j / (row.length - 1)), r)))),
          'Неверная дуга тора ' + id + '.'
        );
      } else {
        row = [left[i]];
        for (let j = 1; j < count; j++) row.push(plus(o, mul(at(j / count), r)));
        row.push(right[i]);
      }
      if (last) {
        const n = last.length - 1,
          m = row.length - 1;
        let j = 0,
          k = 0;
        while (j < n || k < m) {
          if (k === m || (j < n && (j + 1) * m <= (k + 1) * n)) {
            tri(last[j], row[k], last[j + 1]);
            j++;
          } else {
            tri(last[j], row[k], row[k + 1]);
            k++;
          }
        }
      }
      last = row;
    }
    cad.tori++;
    cad.torus_faces.push({
      id,
      origin_mm: origin,
      axis: z,
      major_radius_mm: major,
      minor_radius_mm: minor,
      internal: sign < 0,
    });
  }
  for (const id of faceIds) {
    const face = get(id),
      plain = face.type === 'FACE';
    const surface = plain ? null : get(face.args[2]),
      sign = plain || flag(face.args[3]) ? 1 : -1;
    const kind = surface?.type;
    if (
      !plain &&
      !['PLANE', 'CYLINDRICAL_SURFACE', 'CONICAL_SURFACE', 'SPHERICAL_SURFACE', 'TOROIDAL_SURFACE'].includes(kind)
    )
      unsupported('Не поддерживается поверхность ' + kind + ' грани ' + id + '.');
    const loops = array(face.args[1], 1, 1000).map(loop);
    if (loops.some((l) => l.pole) && !(kind === 'SPHERICAL_SURFACE' && loops.length === 1 && faces.length === 1))
      unsupported('Не поддерживается точечный контур грани ' + id + '.');
    if (plain || kind === 'PLANE') planar(id, loops, plain ? null : placement(surface.args[1]), sign);
    else if (kind === 'SPHERICAL_SURFACE') spherical(id, loops, surface, sign);
    else if (kind === 'TOROIDAL_SURFACE') toroidal(id, loops, surface, sign);
    else ruled(id, loops, surface, sign);
  }

  // Check that every tessellated edge has two opposite incidences. Relying
  // only on CLOSED_SHELL would accept holes introduced by corrupt boundaries.
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity],
    pairs = new Map();
  const base = mesh[0].slice(0, 3);
  let volume6 = 0;
  for (const t of mesh) {
    const a = t.slice(0, 3),
      b = t.slice(3, 6),
      c = t.slice(6, 9);
    volume6 += dot(minus(a, base), cross(minus(b, base), minus(c, base)));
    const keys = [a.join(','), b.join(','), c.join(',')];
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], a[i], b[i], c[i]);
      hi[i] = Math.max(hi[i], a[i], b[i], c[i]);
      const p = keys[i],
        q = keys[(i + 1) % 3],
        pos = p < q;
      const key = pos ? p + '|' + q : q + '|' + p,
        bit = pos ? 1 : 2;
      const previous = pairs.get(key) ?? 0;
      requireStep(!(previous & bit), 'Повторное ребро или неверная ориентация оболочки.');
      pairs.set(key, previous | bit);
    }
  }
  requireStep(
    pairs.size * 2 === mesh.length * 3 && volume6 > 0,
    'После разбиения оболочка не замкнута или вывернута.'
  );
  cad.volume_mesh_mm3 = volume6 / 6;
  cad.radii_mm = [
    ...new Set([
      ...cad.cylinder_faces.map((f) => f.radius_mm),
      ...cad.sphere_faces.map((f) => f.radius_mm),
      ...cad.torus_faces.map((f) => f.minor_radius_mm),
    ]),
  ].sort((a, b) => a - b);
  cad.size_mm = hi.map((x, i) => x - lo[i]);
  cad.triangles = mesh.length;
  return { mesh, cad };
}

/* Mapbox Earcut 3.0.2 (https://github.com/mapbox/earcut/tree/v3.0.2).
   Bundled for offline use. Removed flatten and wrapped as a private namespace.
ISC License

Copyright (c) 2024, Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
*/
const stepPolygon = (() => {
  function earcut(data, holeIndices, dim = 2) {
    const hasHoles = holeIndices && holeIndices.length;
    const outerLen = hasHoles ? holeIndices[0] * dim : data.length;
    let outerNode = linkedList(data, 0, outerLen, dim, true);
    const triangles = [];

    if (!outerNode || outerNode.next === outerNode.prev) return triangles;

    let minX, minY, invSize;

    if (hasHoles) outerNode = eliminateHoles(data, holeIndices, outerNode, dim);

    // if the shape is not too simple, we'll use z-order curve hash later; calculate polygon bbox
    if (data.length > 80 * dim) {
      minX = data[0];
      minY = data[1];
      let maxX = minX;
      let maxY = minY;

      for (let i = dim; i < outerLen; i += dim) {
        const x = data[i];
        const y = data[i + 1];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }

      // minX, minY and invSize are later used to transform coords into integers for z-order calculation
      invSize = Math.max(maxX - minX, maxY - minY);
      invSize = invSize !== 0 ? 32767 / invSize : 0;
    }

    earcutLinked(outerNode, triangles, dim, minX, minY, invSize, 0);

    return triangles;
  }

  // create a circular doubly linked list from polygon points in the specified winding order
  function linkedList(data, start, end, dim, clockwise) {
    let last;

    if (clockwise === signedArea(data, start, end, dim) > 0) {
      for (let i = start; i < end; i += dim) last = insertNode((i / dim) | 0, data[i], data[i + 1], last);
    } else {
      for (let i = end - dim; i >= start; i -= dim) last = insertNode((i / dim) | 0, data[i], data[i + 1], last);
    }

    if (last && equals(last, last.next)) {
      removeNode(last);
      last = last.next;
    }

    return last;
  }

  // eliminate colinear or duplicate points
  function filterPoints(start, end) {
    if (!start) return start;
    if (!end) end = start;

    let p = start,
      again;
    do {
      again = false;

      if (!p.steiner && (equals(p, p.next) || area(p.prev, p, p.next) === 0)) {
        removeNode(p);
        p = end = p.prev;
        if (p === p.next) break;
        again = true;
      } else {
        p = p.next;
      }
    } while (again || p !== end);

    return end;
  }

  // main ear slicing loop which triangulates a polygon (given as a linked list)
  function earcutLinked(ear, triangles, dim, minX, minY, invSize, pass) {
    if (!ear) return;

    // interlink polygon nodes in z-order
    if (!pass && invSize) indexCurve(ear, minX, minY, invSize);

    let stop = ear;

    // iterate through ears, slicing them one by one
    while (ear.prev !== ear.next) {
      const prev = ear.prev;
      const next = ear.next;

      if (invSize ? isEarHashed(ear, minX, minY, invSize) : isEar(ear)) {
        triangles.push(prev.i, ear.i, next.i); // cut off the triangle

        removeNode(ear);

        // skipping the next vertex leads to less sliver triangles
        ear = next.next;
        stop = next.next;

        continue;
      }

      ear = next;

      // if we looped through the whole remaining polygon and can't find any more ears
      if (ear === stop) {
        // try filtering points and slicing again
        if (!pass) {
          earcutLinked(filterPoints(ear), triangles, dim, minX, minY, invSize, 1);

          // if this didn't work, try curing all small self-intersections locally
        } else if (pass === 1) {
          ear = cureLocalIntersections(filterPoints(ear), triangles);
          earcutLinked(ear, triangles, dim, minX, minY, invSize, 2);

          // as a last resort, try splitting the remaining polygon into two
        } else if (pass === 2) {
          splitEarcut(ear, triangles, dim, minX, minY, invSize);
        }

        break;
      }
    }
  }

  // check whether a polygon node forms a valid ear with adjacent nodes
  function isEar(ear) {
    const a = ear.prev,
      b = ear,
      c = ear.next;

    if (area(a, b, c) >= 0) return false; // reflex, can't be an ear

    // now make sure we don't have other points inside the potential ear
    const ax = a.x,
      bx = b.x,
      cx = c.x,
      ay = a.y,
      by = b.y,
      cy = c.y;

    // triangle bbox
    const x0 = Math.min(ax, bx, cx),
      y0 = Math.min(ay, by, cy),
      x1 = Math.max(ax, bx, cx),
      y1 = Math.max(ay, by, cy);

    let p = c.next;
    while (p !== a) {
      if (
        p.x >= x0 &&
        p.x <= x1 &&
        p.y >= y0 &&
        p.y <= y1 &&
        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p.x, p.y) &&
        area(p.prev, p, p.next) >= 0
      )
        return false;
      p = p.next;
    }

    return true;
  }

  function isEarHashed(ear, minX, minY, invSize) {
    const a = ear.prev,
      b = ear,
      c = ear.next;

    if (area(a, b, c) >= 0) return false; // reflex, can't be an ear

    const ax = a.x,
      bx = b.x,
      cx = c.x,
      ay = a.y,
      by = b.y,
      cy = c.y;

    // triangle bbox
    const x0 = Math.min(ax, bx, cx),
      y0 = Math.min(ay, by, cy),
      x1 = Math.max(ax, bx, cx),
      y1 = Math.max(ay, by, cy);

    // z-order range for the current triangle bbox;
    const minZ = zOrder(x0, y0, minX, minY, invSize),
      maxZ = zOrder(x1, y1, minX, minY, invSize);

    let p = ear.prevZ,
      n = ear.nextZ;

    // look for points inside the triangle in both directions
    while (p && p.z >= minZ && n && n.z <= maxZ) {
      if (
        p.x >= x0 &&
        p.x <= x1 &&
        p.y >= y0 &&
        p.y <= y1 &&
        p !== a &&
        p !== c &&
        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p.x, p.y) &&
        area(p.prev, p, p.next) >= 0
      )
        return false;
      p = p.prevZ;

      if (
        n.x >= x0 &&
        n.x <= x1 &&
        n.y >= y0 &&
        n.y <= y1 &&
        n !== a &&
        n !== c &&
        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, n.x, n.y) &&
        area(n.prev, n, n.next) >= 0
      )
        return false;
      n = n.nextZ;
    }

    // look for remaining points in decreasing z-order
    while (p && p.z >= minZ) {
      if (
        p.x >= x0 &&
        p.x <= x1 &&
        p.y >= y0 &&
        p.y <= y1 &&
        p !== a &&
        p !== c &&
        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p.x, p.y) &&
        area(p.prev, p, p.next) >= 0
      )
        return false;
      p = p.prevZ;
    }

    // look for remaining points in increasing z-order
    while (n && n.z <= maxZ) {
      if (
        n.x >= x0 &&
        n.x <= x1 &&
        n.y >= y0 &&
        n.y <= y1 &&
        n !== a &&
        n !== c &&
        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, n.x, n.y) &&
        area(n.prev, n, n.next) >= 0
      )
        return false;
      n = n.nextZ;
    }

    return true;
  }

  // go through all polygon nodes and cure small local self-intersections
  function cureLocalIntersections(start, triangles) {
    let p = start;
    do {
      const a = p.prev,
        b = p.next.next;

      if (!equals(a, b) && intersects(a, p, p.next, b) && locallyInside(a, b) && locallyInside(b, a)) {
        triangles.push(a.i, p.i, b.i);

        // remove two nodes involved
        removeNode(p);
        removeNode(p.next);

        p = start = b;
      }
      p = p.next;
    } while (p !== start);

    return filterPoints(p);
  }

  // try splitting polygon into two and triangulate them independently
  function splitEarcut(start, triangles, dim, minX, minY, invSize) {
    // look for a valid diagonal that divides the polygon into two
    let a = start;
    do {
      let b = a.next.next;
      while (b !== a.prev) {
        if (a.i !== b.i && isValidDiagonal(a, b)) {
          // split the polygon in two by the diagonal
          let c = splitPolygon(a, b);

          // filter colinear points around the cuts
          a = filterPoints(a, a.next);
          c = filterPoints(c, c.next);

          // run earcut on each half
          earcutLinked(a, triangles, dim, minX, minY, invSize, 0);
          earcutLinked(c, triangles, dim, minX, minY, invSize, 0);
          return;
        }
        b = b.next;
      }
      a = a.next;
    } while (a !== start);
  }

  // link every hole into the outer loop, producing a single-ring polygon without holes
  function eliminateHoles(data, holeIndices, outerNode, dim) {
    const queue = [];

    for (let i = 0, len = holeIndices.length; i < len; i++) {
      const start = holeIndices[i] * dim;
      const end = i < len - 1 ? holeIndices[i + 1] * dim : data.length;
      const list = linkedList(data, start, end, dim, false);
      if (list === list.next) list.steiner = true;
      queue.push(getLeftmost(list));
    }

    queue.sort(compareXYSlope);

    // process holes from left to right
    for (let i = 0; i < queue.length; i++) {
      outerNode = eliminateHole(queue[i], outerNode);
    }

    return outerNode;
  }

  function compareXYSlope(a, b) {
    let result = a.x - b.x;
    // when the left-most point of 2 holes meet at a vertex, sort the holes counterclockwise so that when we find
    // the bridge to the outer shell is always the point that they meet at.
    if (result === 0) {
      result = a.y - b.y;
      if (result === 0) {
        const aSlope = (a.next.y - a.y) / (a.next.x - a.x);
        const bSlope = (b.next.y - b.y) / (b.next.x - b.x);
        result = aSlope - bSlope;
      }
    }
    return result;
  }

  // find a bridge between vertices that connects hole with an outer ring and link it
  function eliminateHole(hole, outerNode) {
    const bridge = findHoleBridge(hole, outerNode);
    if (!bridge) {
      return outerNode;
    }

    const bridgeReverse = splitPolygon(bridge, hole);

    // filter collinear points around the cuts
    filterPoints(bridgeReverse, bridgeReverse.next);
    return filterPoints(bridge, bridge.next);
  }

  // David Eberly's algorithm for finding a bridge between hole and outer polygon
  function findHoleBridge(hole, outerNode) {
    let p = outerNode;
    const hx = hole.x;
    const hy = hole.y;
    let qx = -Infinity;
    let m;

    // find a segment intersected by a ray from the hole's leftmost point to the left;
    // segment's endpoint with lesser x will be potential connection point
    // unless they intersect at a vertex, then choose the vertex
    if (equals(hole, p)) return p;
    do {
      if (equals(hole, p.next)) return p.next;
      else if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
        const x = p.x + ((hy - p.y) * (p.next.x - p.x)) / (p.next.y - p.y);
        if (x <= hx && x > qx) {
          qx = x;
          m = p.x < p.next.x ? p : p.next;
          if (x === hx) return m; // hole touches outer segment; pick leftmost endpoint
        }
      }
      p = p.next;
    } while (p !== outerNode);

    if (!m) return null;

    // look for points inside the triangle of hole point, segment intersection and endpoint;
    // if there are no points found, we have a valid connection;
    // otherwise choose the point of the minimum angle with the ray as connection point

    const stop = m;
    const mx = m.x;
    const my = m.y;
    let tanMin = Infinity;

    p = m;

    do {
      if (
        hx >= p.x &&
        p.x >= mx &&
        hx !== p.x &&
        pointInTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)
      ) {
        const tan = Math.abs(hy - p.y) / (hx - p.x); // tangential

        if (
          locallyInside(p, hole) &&
          (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && sectorContainsSector(m, p)))))
        ) {
          m = p;
          tanMin = tan;
        }
      }

      p = p.next;
    } while (p !== stop);

    return m;
  }

  // whether sector in vertex m contains sector in vertex p in the same coordinates
  function sectorContainsSector(m, p) {
    return area(m.prev, m, p.prev) < 0 && area(p.next, m, m.next) < 0;
  }

  // interlink polygon nodes in z-order
  function indexCurve(start, minX, minY, invSize) {
    let p = start;
    do {
      if (p.z === 0) p.z = zOrder(p.x, p.y, minX, minY, invSize);
      p.prevZ = p.prev;
      p.nextZ = p.next;
      p = p.next;
    } while (p !== start);

    p.prevZ.nextZ = null;
    p.prevZ = null;

    sortLinked(p);
  }

  // Simon Tatham's linked list merge sort algorithm
  // http://www.chiark.greenend.org.uk/~sgtatham/algorithms/listsort.html
  function sortLinked(list) {
    let numMerges;
    let inSize = 1;

    do {
      let p = list;
      let e;
      list = null;
      let tail = null;
      numMerges = 0;

      while (p) {
        numMerges++;
        let q = p;
        let pSize = 0;
        for (let i = 0; i < inSize; i++) {
          pSize++;
          q = q.nextZ;
          if (!q) break;
        }
        let qSize = inSize;

        while (pSize > 0 || (qSize > 0 && q)) {
          if (pSize !== 0 && (qSize === 0 || !q || p.z <= q.z)) {
            e = p;
            p = p.nextZ;
            pSize--;
          } else {
            e = q;
            q = q.nextZ;
            qSize--;
          }

          if (tail) tail.nextZ = e;
          else list = e;

          e.prevZ = tail;
          tail = e;
        }

        p = q;
      }

      tail.nextZ = null;
      inSize *= 2;
    } while (numMerges > 1);

    return list;
  }

  // z-order of a point given coords and inverse of the longer side of data bbox
  function zOrder(x, y, minX, minY, invSize) {
    // coords are transformed into non-negative 15-bit integer range
    x = ((x - minX) * invSize) | 0;
    y = ((y - minY) * invSize) | 0;

    x = (x | (x << 8)) & 0x00ff00ff;
    x = (x | (x << 4)) & 0x0f0f0f0f;
    x = (x | (x << 2)) & 0x33333333;
    x = (x | (x << 1)) & 0x55555555;

    y = (y | (y << 8)) & 0x00ff00ff;
    y = (y | (y << 4)) & 0x0f0f0f0f;
    y = (y | (y << 2)) & 0x33333333;
    y = (y | (y << 1)) & 0x55555555;

    return x | (y << 1);
  }

  // find the leftmost node of a polygon ring
  function getLeftmost(start) {
    let p = start,
      leftmost = start;
    do {
      if (p.x < leftmost.x || (p.x === leftmost.x && p.y < leftmost.y)) leftmost = p;
      p = p.next;
    } while (p !== start);

    return leftmost;
  }

  // check if a point lies within a convex triangle
  function pointInTriangle(ax, ay, bx, by, cx, cy, px, py) {
    return (
      (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&
      (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
      (bx - px) * (cy - py) >= (cx - px) * (by - py)
    );
  }

  // check if a point lies within a convex triangle but false if its equal to the first point of the triangle
  function pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, px, py) {
    return !(ax === px && ay === py) && pointInTriangle(ax, ay, bx, by, cx, cy, px, py);
  }

  // check if a diagonal between two polygon nodes is valid (lies in polygon interior)
  function isValidDiagonal(a, b) {
    return (
      a.next.i !== b.i &&
      a.prev.i !== b.i &&
      !intersectsPolygon(a, b) && // doesn't intersect other edges
      ((locallyInside(a, b) &&
        locallyInside(b, a) &&
        middleInside(a, b) && // locally visible
        (area(a.prev, a, b.prev) || area(a, b.prev, b))) || // does not create opposite-facing sectors
        (equals(a, b) && area(a.prev, a, a.next) > 0 && area(b.prev, b, b.next) > 0))
    ); // special zero-length case
  }

  // signed area of a triangle
  function area(p, q, r) {
    return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
  }

  // check if two points are equal
  function equals(p1, p2) {
    return p1.x === p2.x && p1.y === p2.y;
  }

  // check if two segments intersect
  function intersects(p1, q1, p2, q2) {
    const o1 = sign(area(p1, q1, p2));
    const o2 = sign(area(p1, q1, q2));
    const o3 = sign(area(p2, q2, p1));
    const o4 = sign(area(p2, q2, q1));

    if (o1 !== o2 && o3 !== o4) return true; // general case

    if (o1 === 0 && onSegment(p1, p2, q1)) return true; // p1, q1 and p2 are collinear and p2 lies on p1q1
    if (o2 === 0 && onSegment(p1, q2, q1)) return true; // p1, q1 and q2 are collinear and q2 lies on p1q1
    if (o3 === 0 && onSegment(p2, p1, q2)) return true; // p2, q2 and p1 are collinear and p1 lies on p2q2
    if (o4 === 0 && onSegment(p2, q1, q2)) return true; // p2, q2 and q1 are collinear and q1 lies on p2q2

    return false;
  }

  // for collinear points p, q, r, check if point q lies on segment pr
  function onSegment(p, q, r) {
    return (
      q.x <= Math.max(p.x, r.x) &&
      q.x >= Math.min(p.x, r.x) &&
      q.y <= Math.max(p.y, r.y) &&
      q.y >= Math.min(p.y, r.y)
    );
  }

  function sign(num) {
    return num > 0 ? 1 : num < 0 ? -1 : 0;
  }

  // check if a polygon diagonal intersects any polygon segments
  function intersectsPolygon(a, b) {
    let p = a;
    do {
      if (p.i !== a.i && p.next.i !== a.i && p.i !== b.i && p.next.i !== b.i && intersects(p, p.next, a, b))
        return true;
      p = p.next;
    } while (p !== a);

    return false;
  }

  // check if a polygon diagonal is locally inside the polygon
  function locallyInside(a, b) {
    return area(a.prev, a, a.next) < 0
      ? area(a, b, a.next) >= 0 && area(a, a.prev, b) >= 0
      : area(a, b, a.prev) < 0 || area(a, a.next, b) < 0;
  }

  // check if the middle point of a polygon diagonal is inside the polygon
  function middleInside(a, b) {
    let p = a;
    let inside = false;
    const px = (a.x + b.x) / 2;
    const py = (a.y + b.y) / 2;
    do {
      if (
        p.y > py !== p.next.y > py &&
        p.next.y !== p.y &&
        px < ((p.next.x - p.x) * (py - p.y)) / (p.next.y - p.y) + p.x
      )
        inside = !inside;
      p = p.next;
    } while (p !== a);

    return inside;
  }

  // link two polygon vertices with a bridge; if the vertices belong to the same ring, it splits polygon into two;
  // if one belongs to the outer ring and another to a hole, it merges it into a single ring
  function splitPolygon(a, b) {
    const a2 = createNode(a.i, a.x, a.y),
      b2 = createNode(b.i, b.x, b.y),
      an = a.next,
      bp = b.prev;

    a.next = b;
    b.prev = a;

    a2.next = an;
    an.prev = a2;

    b2.next = a2;
    a2.prev = b2;

    bp.next = b2;
    b2.prev = bp;

    return b2;
  }

  // create a node and optionally link it with previous one (in a circular doubly linked list)
  function insertNode(i, x, y, last) {
    const p = createNode(i, x, y);

    if (!last) {
      p.prev = p;
      p.next = p;
    } else {
      p.next = last.next;
      p.prev = last;
      last.next.prev = p;
      last.next = p;
    }
    return p;
  }

  function removeNode(p) {
    p.next.prev = p.prev;
    p.prev.next = p.next;

    if (p.prevZ) p.prevZ.nextZ = p.nextZ;
    if (p.nextZ) p.nextZ.prevZ = p.prevZ;
  }

  function createNode(i, x, y) {
    return {
      i, // vertex index in coordinates array
      x,
      y, // vertex coordinates
      prev: null, // previous and next vertex nodes in a polygon ring
      next: null,
      z: 0, // z-order curve value
      prevZ: null, // previous and next nodes in z-order
      nextZ: null,
      steiner: false, // indicates whether this is a steiner point
    };
  }

  // return a percentage difference between the polygon area and its triangulation area;
  // used to verify correctness of triangulation
  function deviation(data, holeIndices, dim, triangles) {
    const hasHoles = holeIndices && holeIndices.length;
    const outerLen = hasHoles ? holeIndices[0] * dim : data.length;

    let polygonArea = Math.abs(signedArea(data, 0, outerLen, dim));
    if (hasHoles) {
      for (let i = 0, len = holeIndices.length; i < len; i++) {
        const start = holeIndices[i] * dim;
        const end = i < len - 1 ? holeIndices[i + 1] * dim : data.length;
        polygonArea -= Math.abs(signedArea(data, start, end, dim));
      }
    }

    let trianglesArea = 0;
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i] * dim;
      const b = triangles[i + 1] * dim;
      const c = triangles[i + 2] * dim;
      trianglesArea += Math.abs(
        (data[a] - data[c]) * (data[b + 1] - data[a + 1]) - (data[a] - data[b]) * (data[c + 1] - data[a + 1])
      );
    }

    return polygonArea === 0 && trianglesArea === 0 ? 0 : Math.abs((trianglesArea - polygonArea) / polygonArea);
  }

  function signedArea(data, start, end, dim) {
    let sum = 0;
    for (let i = start, j = end - dim; i < end; i += dim) {
      sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]);
      j = i;
    }
    return sum;
  }

  return { earcut, deviation };
})();
