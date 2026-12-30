if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', {
  configurable:true, writable:true,
  value:function (o,k) {return Object.prototype.hasOwnProperty.call(o,k);}
});
if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', {
  configurable:true, writable:true,
  value:function (index) {
    var i=Math.trunc(Number(index)) || 0;
    if (i<0) i+=this.length;
    return i<0 || i>=this.length ? undefined : this[i];
  }
});
// ISO 10303-21 reader for single analytic B-reps. Coordinates and all lengths
// returned here are in mm. Never skip a face, infer a unit or repair geometry.
function isStepBuffer(buffer) {
  return (
    buffer instanceof ArrayBuffer &&
    /^\s*ISO-10303-21\s*;/i.test(
      new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(96, buffer.byteLength)))
    )
  );
}

function parseStep(buffer) {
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



// All lengths in this module are in mm. Fit against full target facets, never
// against the decimated viewer mesh or vertex nearest neighbours.
function fitICP(source, target, scale, meshScale, threshold) {
  const fail = (msg) => {
    throw Error('ICP · ' + msg);
  };
  if (!Array.isArray(target) || !target.length || target.length > 100000) fail('Добавьте эталон CAD.');
  if (![1, 10, 1000].includes(scale) || ![1, 10, 1000].includes(meshScale))
    fail('Выберите единицы работы и эталона.');
  if (!Number.isFinite(threshold) || threshold <= 0) fail('Укажите положительный порог.');
  const checked = (x) => {
    if (!Number.isFinite(x) || Math.abs(x) > 1e6) fail('Координаты вне диапазона ±1 000 000 мм.');
    return x;
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const times = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.sqrt(dot(a, a));
  const dist2 = (a, b) => {
    const d = sub(a, b);
    return dot(d, d);
  };
  const rot = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];
  const det = (R) => dot(R[0], cross(R[1], R[2]));
  const transpose = (A) => A[0].map((_, k) => A.map((row) => row[k]));
  const product = (A, B) => {
    const t = transpose(B);
    return A.map((row) => rot(t, row));
  };
  const I = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const scaleMesh = (m, s) => m.map((t) => t.map((x) => checked(x * s)));
  const tgt = scaleMesh(target, meshScale);
  const ts = tgt.map((t) => {
    const f = triangle(t);
    f.unit = times(f.n, 1 / Math.sqrt(f.nn));
    f.bc = sub(f.c, f.b);
    f.ca = sub(f.a, f.c);
    return f;
  });
  const tree = buildTriangleBVH(ts),
    D = norm(sub(tree.hi, tree.lo));
  if (!(D > 1e-8)) fail('Слишком малый размах эталона.');
  const center = times(add(tree.lo, tree.hi), 0.5);
  const tiny = Math.max(1e-10, D * 1e-10, 32 * Number.EPSILON * norm(center));
  const isSurface = Array.isArray(source);
  const src = isSurface ? scaleMesh(source, scale) : null;
  if (!isSurface && (!(source instanceof Float64Array) || source.length % 3 || source.length < 72))
    fail('Для автоматического совмещения нужно не менее 24 точек. Используйте реперы.');
  const raw = isSurface ? surfaceSamples(src, 2048).points : source;
  const n = Math.min(2048, raw.length / 3);
  const train = [],
    reserve = [],
    seen = new Set();
  for (let i = 0; i < n; i++) {
    // Stratify file positions, with in-stratum jitter to avoid repeatedly
    // selecting the same column in an organised depth map.
    const offset = ((i + 0.5) * 0.7548776662466927) % 1;
    const j = 3 * Math.floor(((i + offset) * (raw.length / 3)) / n);
    const p = [0, 1, 2].map((k) => checked(raw[j + k] * (isSurface ? 1 : scale)));
    // An exact copy must not count towards both fit and validation. This
    // deduplication is confined to ICP; scoring still examines the full scan.
    const key = p.join(',');
    if (seen.has(key)) continue;
    const k = seen.size;
    seen.add(key);
    const group = k >> 2;
    ((k & 3) === ((Math.imul(group, 0x9e3779b1) >>> 30) & 3) ? reserve : train).push(p);
  }
  if (seen.size < 24) fail('В выборке меньше 24 различных точек. Используйте реперы.');

  let nodes = 0,
    pairs = 0;
  const edge = (p, a, d) => {
    const k = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)));
    return add(a, times(d, k));
  };
  const nearest = (p) => {
    // Candidate distances guide the fit only; the final scoring pass runs
    // independently with the existing outward-rounded comparison BVH.
    let best = Infinity,
      q = null,
      normal = null;
    const stack = [tree];
    while (stack.length) {
      const t = stack.pop();
      if (++nodes > 14000000) fail('Слишком сложная поверхность. Уточните положение по реперам.');
      let lower = 0;
      for (let k = 0; k < 3; k++) {
        const d = Math.max(0, t.lo[k] - p[k], p[k] - t.hi[k]);
        lower += d * d;
      }
      if (lower > best * (1 + 1e-12) + tiny * tiny) continue;
      if (!t.ts) {
        if (p[t.axis] < t.split) stack.push(t.right, t.left);
        else stack.push(t.left, t.right);
        continue;
      }
      for (const f of t.ts) {
        if (++pairs > 12000000) fail('Слишком сложный поиск по граням. Используйте реперы.');
        const N = f.unit;
        const h = dot(sub(p, f.a), N);
        if (h * h > best * (1 + 1e-12) + tiny * tiny) continue;
        let v = sub(p, times(N, h));
        if (
          dot(cross(f.ab, sub(v, f.a)), N) < 0 ||
          dot(cross(f.bc, sub(v, f.b)), N) < 0 ||
          dot(cross(f.ca, sub(v, f.c)), N) < 0
        ) {
          const A = edge(p, f.a, f.ab),
            B = edge(p, f.b, f.bc),
            C = edge(p, f.c, f.ca);
          v = dist2(p, A) <= dist2(p, B) ? A : B;
          if (dist2(p, C) < dist2(p, v)) v = C;
        }
        const d2 = dist2(p, v);
        if (d2 < best) {
          best = d2;
          q = v;
          normal = N;
        }
      }
    }
    if (!Number.isFinite(best)) fail('Не удалось определить ближайшую поверхность.');
    return { p, q, normal, d: Math.sqrt(best) };
  };

  // Stable symmetric eigensolver for PCA (3x3) and checking all six
  // rigid degrees of freedom in the dimensionless normal system (6x6).
  const zeros = (size) => Array.from({ length: size }, () => Array(size).fill(0));
  function eigen(A) {
    const n = A.length,
      V = zeros(n);
    const magnitude = Math.max(...A.flat().map(Math.abs));
    const M = A.map((row) => row.map((x) => x / (magnitude || 1)));
    for (let i = 0; i < n; i++) V[i][i] = 1;
    for (let step = 0; step < 180; step++) {
      let m = 0,
        p,
        q;
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++)
          if (Math.abs(M[i][j]) > m) {
            m = Math.abs(M[i][j]);
            p = i;
            q = j;
          }
      if (m < 2e-14) return V.map((v, i) => ({ v, d: M[i][i] * magnitude })).sort((a, b) => b.d - a.d);
      const angle = Math.atan2(2 * M[p][q], M[q][q] - M[p][p]) / 2;
      const s = Math.sin(angle),
        c = Math.cos(angle);
      const turn = (a, b) => [a * c - b * s, a * s + b * c];
      for (let k = 0; k < n; k++) [M[p][k], M[q][k]] = turn(M[p][k], M[q][k]);
      for (let k = 0; k < n; k++) [M[k][p], M[k][q]] = turn(M[k][p], M[k][q]);
      for (let k = 0; k < n; k++) [V[p][k], V[q][k]] = turn(V[p][k], V[q][k]);
    }
    fail('Численно неустойчивое совмещение. Используйте реперы.');
  }
  function frame(mesh, points) {
    // Integrate continuous triangle area moments for meshes. PCA is a source
    // of initial poses, not an alignment constraint or a scale correction.
    const origin = mesh ? mesh[0].slice(0, 3) : points[0];
    const cov = zeros(3);
    let sum = [0, 0, 0],
      mass = 0;
    function moment(v, w) {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += w * v[i] * v[j];
    }
    if (mesh) {
      for (const f of mesh) {
        const a = sub(f.slice(0, 3), origin),
          b = sub(f.slice(3, 6), origin),
          c = sub(f.slice(6, 9), origin);
        const area = norm(cross(sub(b, a), sub(c, a))) / 2;
        const s = add(a, add(b, c));
        mass += area;
        sum = add(sum, times(s, area / 3));
        for (const v of [s, a, b, c]) moment(v, area / 12);
      }
    } else {
      for (const p of points) {
        const v = sub(p, origin);
        sum = add(sum, v);
        mass++;
        moment(v, 1);
      }
    }
    const mean = times(sum, 1 / mass);
    moment(mean, -mass);
    return { mean: add(mean, origin), axes: eigen(cov).map((o) => o.v) };
  }
  const axes = [0, 1, 2];
  const start = (R, S, T, seed) => ({ R, t: sub(T, rot(R, S)), seed });
  const identity = { R: I, t: [0, 0, 0], seed: 'input' };
  const transform = (pose, p) => add(rot(pose.R, p), pose.t);
  const measure = (pose, pts) => pts.map((p) => nearest(transform(pose, p)));
  const rms = (rows) => Math.sqrt(rows.reduce((s, r) => s + r.d * r.d, 0) / rows.length);
  const ordered = (rows) => rows.slice().sort((a, b) => a.d - b.d);
  const objective = (rows) => rms(ordered(rows).slice(0, Math.ceil(rows.length * 0.85)));
  const subset = train.filter((_, k) => k % Math.max(1, Math.floor(train.length / 96)) === 0);
  const coarse = (pose) => objective(measure(pose, subset));
  let poses = [identity];
  // Keep far scan outliers from dominating the PCA seed. The filter only
  // affects this seed, never fit observations, validation or final scores.
  const med = axes.map((k) => train.map((p) => p[k]).sort((a, b) => a - b)[train.length >> 1]);
  const compact = train.filter((p) => dist2(p, med) <= D * D * 1.25);
  const A = frame(src, compact.length >= train.length * 0.65 ? compact : train),
    B = frame(tgt, null);
  poses.push(start(I, A.mean, B.mean, 'centroid'));
  const boxCenter = axes.map((k) => {
    const v = train.map((p) => p[k]).sort((a, b) => a - b);
    const j = Math.floor(0.08 * v.length);
    return (v[j] + v[v.length - j - 1]) * 0.5;
  });
  poses.push(start(I, boxCenter, center, 'trimmed_center'));
  for (const perm of [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ])
    for (let mask = 0; mask < 8; mask++) {
      const axesB = perm.map((k, j) => times(B.axes[k], mask & (1 << j) ? -1 : 1));
      const R = product(transpose(axesB), A.axes);
      if (det(R) > 0) poses.push(start(R, A.mean, B.mean, 'principal_axes'));
    }
  for (const pose of poses) pose.error = coarse(pose);
  const local = poses.slice(0, 3).sort((a, b) => a.error - b.error)[0];
  const candidates = poses.sort((a, b) => a.error - b.error);
  const angleBetween = (R, Q) =>
    Math.acos(Math.max(-1, Math.min(1, (R.reduce((s, r, i) => s + dot(r, Q[i]), 0) - 1) * 0.5)));
  const rotation = (w) => {
    const a = norm(w);
    if (!a) return I;
    const u = times(w, 1 / a),
      c = Math.cos(a),
      s = Math.sin(a);
    return transpose(
      I.map((v) => add(add(times(v, c), times(u, (1 - c) * dot(u, v))), times(cross(u, v), s)))
    );
  };
  function solve(rows) {
    const sorted = ordered(rows),
      median = sorted[Math.floor(rows.length / 2)].d;
    const radius = Math.max(tiny * 10, 4 * median);
    const H = zeros(6),
      b = Array(6).fill(0);
    // Cauchy weights reduce the leverage of missing details and stray points.
    // Normalise rotations by diagonal so the rank test is insensitive to units.
    for (const { p, q, normal, d } of rows) {
      const w = 1 / (1 + (d / radius) ** 2);
      const J = [...cross(times(sub(p, center), 1 / D), normal), ...normal];
      const residual = dot(sub(q, p), normal);
      for (let i = 0; i < 6; i++) {
        b[i] += w * J[i] * residual;
        for (let j = 0; j < 6; j++) H[i][j] += w * J[i] * J[j];
      }
    }
    const basis = eigen(H);
    const condition = basis[0].d > 0 ? Math.max(0, basis[5].d / basis[0].d) : 0;
    if (condition < 1e-8) return { condition };
    const delta = Array(6).fill(0);
    for (const { v, d } of basis) {
      const coeff = v.reduce((s, x, i) => s + x * b[i], 0) / d;
      for (let j = 0; j < 6; j++) delta[j] += v[j] * coeff;
    }
    return { condition, omega: times(delta.slice(0, 3), 1 / D), dt: delta.slice(3) };
  }
  function refine(seed, points, limit) {
    let pose = seed,
      rows = measure(pose, points),
      error = objective(rows);
    let iterations = 0,
      condition = 0,
      converged = false;
    for (; iterations < limit; iterations++) {
      const step = solve(rows);
      condition = step.condition;
      if (!step.omega) break;
      const magnitude = Math.max(norm(step.omega) * D, norm(step.dt));
      if (magnitude < Math.max(tiny, D * 1e-8) || error <= tiny) {
        converged = true;
        break;
      }
      let a = Math.min(1, (0.3 * D) / magnitude);
      let accepted = false;
      for (let trial = 0; trial < 5; trial++, a *= 0.5) {
        const Q = rotation(times(step.omega, a));
        const next = {
          R: product(Q, pose.R),
          t: add(add(center, times(step.dt, a)), rot(Q, sub(pose.t, center))),
          seed: seed.seed,
        };
        const updated = measure(next, points),
          loss = objective(updated);
        if (loss <= error + tiny) {
          if (Math.abs(error - loss) < Math.max(tiny, error * 1e-7)) converged = true;
          pose = next;
          rows = updated;
          error = loss;
          accepted = true;
          break;
        }
      }
      if (!accepted) {
        // A robust normal step can cease to improve the trimmed objective at
        // a noisy local minimum. Accept only if the residual is already small.
        converged = error < D * 0.005 && magnitude < D * 0.002;
        break;
      }
      if (converged) {
        iterations++;
        break;
      }
    }
    return { pose, error, iterations, condition, converged };
  }
  const starts = [local];
  for (const p of candidates) {
    if (starts.length >= 4 || p.error > Math.max(D * 0.025, candidates[0].error * 1.6)) break;
    if (!starts.some((q) => angleBetween(q.R, p.R) < 0.05)) starts.push(p);
  }
  const trials = starts.map((s) => refine(s, subset, 12)).sort((a, b) => a.error - b.error);
  const close = trials.filter(
    (t) => t.error <= trials[0].error + Math.max(tiny * 10, trials[0].error * 0.05)
  );
  // Prefer the smallest change from the input frame on equivalent fits but
  // flag genuinely competing orientations for mandatory manual registration.
  close.sort((a, b) => angleBetween(I, a.pose.R) - angleBetween(I, b.pose.R));
  const choice = close[0];
  // An asymmetric defect can bias source PCA enough that only one of
  // several equivalent target orientations survives the seed shortlist.
  // Independently probe half turns about the target's principal axes.
  // Passing this sample means ambiguity is plausible, not proven symmetry.
  const halfTurnAmbiguity = () => {
    const probe = surfaceSamples(tgt, 160).points;
    const epsilon = Math.max(50 * tiny, D * 2e-6);
    return B.axes.some((axis) => {
      for (let j = 0; j < probe.length; j += 3) {
        const d = sub(probe.subarray(j, j + 3), B.mean);
        const turned = add(B.mean, sub(times(axis, 2 * dot(d, axis)), d));
        if (nearest(turned).d > epsilon) return false;
      }
      return true;
    });
  };
  const equivalent = close.some((t) => angleBetween(t.pose.R, choice.pose.R) > 0.35);
  const targetSymmetry = !equivalent && halfTurnAmbiguity();
  const ambiguous = equivalent || targetSymmetry;
  const result = refine(choice.pose, train, 30),
    { pose } = result;
  const before = measure(identity, reserve),
    after = measure(pose, reserve);
  const determinant = det(pose.R);
  if (
    !(Math.abs(determinant - 1) < 1e-9) ||
    pose.R.some((r, i) => pose.R.some((s, j) => Math.abs(dot(r, s) - I[i][j]) > 1e-9))
  )
    fail('Получена неустойчивая матрица поворота.');
  const capture = Math.max(D * 0.005, Math.min(D * 0.025, threshold * 3));
  const fraction = after.filter((r) => r.d <= capture).length / after.length;
  const overlap = measure(pose, train).filter((r) => r.d <= capture);
  const constrained = overlap.length >= 12 ? solve(overlap).condition : 0;
  const worse = objective(after) > objective(before) + Math.max(tiny * 10, D * 1e-5);
  let issue = '';
  if (result.condition < 1e-8 || constrained < 1e-8)
    issue = 'Недостаточно независимых направлений поверхности для определения всех шести степеней свободы.';
  else if (targetSymmetry)
    issue = 'Эталон выглядит симметричным при повороте на 180°. Положение отдельных элементов неоднозначно.';
  else if (ambiguous) issue = 'Найдено несколько почти равноценных ориентаций. Проверьте симметрию детали.';
  else if (!result.converged) issue = 'Не достигнута устойчивая сходимость ICP.';
  else if (fraction < 0.65 || overlap.length < train.length * 0.65)
    issue = 'Недостаточно перекрытия поверхностей. Проверьте единицы и исходное положение.';
  else if (objective(after) > capture * 0.5)
    issue = 'Велика остаточная ошибка совмещения. Проверьте масштаб и ориентацию детали.';
  else if (worse) issue = 'На отложенной выборке результат стал хуже исходного.';
  const report = {
    method: 'rigid_icp',
    status: issue ? 'UNKNOWN' : 'OK',
    version: 1,
    reason: issue
      ? issue + ' Сравнение остановлено. Используйте реперы или готовое совмещение.'
      : 'Проверьте ориентацию детали и базовые поверхности. При симметрии или неполном скане возможен ложный минимум. Отложенная выборка взята из той же работы.',
    rotation: pose.R,
    translation_mm: pose.t,
    determinant,
    scale_fitted: false,
    rotation_deg: (angleBetween(I, pose.R) * 180) / Math.PI,
    before_rms_mm: rms(before),
    after_rms_mm: rms(after),
    fit_trimmed_rms_mm: result.error,
    fit_count: train.length,
    sampled_duplicates_excluded: n - seen.size,
    check_count: reserve.length,
    check_max_mm: Math.max(...after.map((r) => r.d)),
    iterations: choice.iterations + result.iterations,
    starts: starts.length,
    candidate_count: poses.length,
    initialization: pose.seed,
    target_facets: ts.length,
    inlier_fraction: fraction,
    capture_mm: capture,
    condition_ratio: constrained,
    ambiguous,
    ambiguity_source: equivalent ? 'equivalent_poses' : targetSymmetry ? 'sampled_target_half_turn' : null,
    converged: result.converged,
    algorithm: 'point-to-plane, nearest triangle, Cauchy weights, 85% trimmed search objective',
    independence: 'same submission, reserved rows; not independent verification',
    expert_review_required: true,
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
  return {
    report,
    apply: (p) => {
      if (issue) fail('Совмещение требует уточнения.');
      return transform(pose, p.map(checked)).map(checked);
    },
  };
}

// Diagnostic feature measurements on the full triangulation, in the CAD frame.
// No sampling, topology repair or fitting to the expected dimensions. Never scored.
function measureFeatures(src, tgt, tolerance, cloudSpan = null) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    plus = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]],
    dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    norm = (a) => Math.hypot(...a),
    unit = (a) => {
      const l = norm(a);
      return a.map((x) => x / l);
    },
    distance = (a, b) => norm(sub(a, b)),
    project = (v, n) => plus(v, n, -dot(v, n)),
    angle = (a, b) => (Math.asin(Math.min(1, norm(cross(a, b)))) * 180) / Math.PI;
  const maxCurves = 80,
    maxPlanes = 24;
  function bounds(points) {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    for (const p of points)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
    const span = sub(max, min);
    return { min, max, span, diag: norm(span) };
  }

  // Connected planar patches. Index vertices by EXACT coordinates and keep
  // non-manifold edges separate. Grow around a seed plane, not by normal drift.
  function extract(mesh) {
    const ids = new Map(),
      pts = [],
      f = [],
      edge = new Map(),
      origin = mesh[0].slice(0, 3);
    const vid = (p) => {
      const key = p.join(',');
      if (!ids.has(key)) {
        ids.set(key, pts.length);
        pts.push(p);
      }
      return ids.get(key);
    };
    const key = (a, b) => (a < b ? a * 1000000 + b : b * 1000000 + a);
    let total = 0,
      volume = 0,
      closed = true;
    for (const t of mesh) {
      const vertices = [0, 3, 6].map((i) => vid(t.slice(i, i + 3)));
      const [a, b, c] = vertices.map((i) => pts[i]),
        normal = cross(sub(b, a), sub(c, a)),
        area = norm(normal) / 2;
      if (!(area > 0)) continue;
      volume += dot(sub(a, origin), normal);
      total += area;
      const i = f.length;
      f.push({ vertices, area, n: unit(normal), adj: [-1, -1, -1], group: -1 });
      for (let j = 0; j < 3; j++) {
        const a = vertices[j],
          b = vertices[(j + 1) % 3],
          h = key(a, b),
          old = edge.get(h);
        if (old === undefined) {
          edge.set(h, 3 * i + j);
          continue;
        }
        const k = Math.floor(old / 3),
          l = old % 3,
          other = f[k];
        if (other.adj[l] !== -1) {
          closed = false;
          const prev = other.adj[l];
          if (prev >= 0) f[prev].adj[f[prev].adj.indexOf(k)] = -2;
          other.adj[l] = -2;
          continue;
        }
        if (other.vertices[l] === a) closed = false;
        other.adj[l] = i;
        f[i].adj[j] = k;
      }
    }
    ids.clear();
    const box = bounds(pts),
      eps = Math.max(1e-10, box.diag * 1e-6);
    closed = closed && Math.abs(volume) > eps ** 3 && f.every((t) => t.adj.every((i) => i >= 0));
    const planes = [],
      curves = [],
      openEdges = [],
      coveredOpenEdges = new Set();
    const seeds = f.map((_, i) => i).sort((a, b) => f[b].area - f[a].area);
    for (const seed of seeds) {
      if (f[seed].group >= 0) continue;
      const first = f[seed],
        anchor = pts[first.vertices[0]],
        base = first.n;
      const group = [seed];
      first.group = seed;
      for (let j = 0; j < group.length; j++) {
        const t = f[group[j]];
        for (let l = 0; l < 3; l++) {
          const k = t.adj[l];
          if (k < 0) {
            if (k === -1) openEdges.push([t.vertices[l], t.vertices[(l + 1) % 3], -1]);
            continue;
          }
          if (f[k].group >= 0 || Math.abs(dot(base, f[k].n)) < 1 - 5e-8) continue;
          if (f[k].vertices.some((v) => Math.abs(dot(sub(pts[v], anchor), base)) > eps)) continue;
          f[k].group = seed;
          group.push(k);
        }
      }
      if (group.length === 1 && first.area < total * 0.005) continue;
      let area = 0,
        center = [0, 0, 0],
        n = [0, 0, 0];
      const border = [],
        vertices = new Set();
      for (const index of group) {
        const t = f[index];
        area += t.area;
        n = plus(n, t.n, dot(base, t.n) > 0 ? t.area : -t.area);
        for (let j = 0; j < 3; j++) {
          const v = t.vertices[j],
            other = t.adj[j];
          center = plus(center, sub(pts[v], anchor), t.area / 3);
          vertices.add(v);
          if (other < 0 || f[other].group !== seed)
            border.push([v, t.vertices[(j + 1) % 3], other, t.vertices[(j + 2) % 3]]);
        }
      }
      center = plus(anchor, center, 1 / area);
      n = unit(n);
      if (closed && volume < 0) n = n.map((x) => -x);
      if (border.length >= 7) detect(border, n);
      if (area < total * 0.001) continue;
      const points = Array.from(vertices, (v) => pts[v]);
      const size = bounds(points);
      if (area < 0.04 * size.diag ** 2) continue;
      let max = 0;
      for (const p of points) max = Math.max(max, Math.abs(dot(n, sub(p, center))));
      planes.push({ kind: 'plane', center, normal: n, area, points, faces: group.length, residual: max });
    }
    // A hollow cylindrical surface can have no end caps. Look for its free
    // circular boundaries too, without asserting that such a rim is a bore.
    if (openEdges.length >= 12)
      detect(
        openEdges.filter(([a, b]) => !coveredOpenEdges.has(key(a, b))),
        null
      );

    function detect(edges, normal) {
      const byVertex = new Map(),
        seen = new Set();
      for (const e of edges)
        for (const id of [e[0], e[1]]) {
          if (!byVertex.has(id)) byVertex.set(id, []);
          byVertex.get(id).push(e);
        }
      for (const e of edges) {
        if (seen.has(e)) continue;
        let v = e[0],
          cur = e,
          loop = [],
          walls = [],
          valid = true;
        while (!seen.has(cur)) {
          seen.add(cur);
          loop.push(v);
          walls.push(cur[2]);
          v = cur[0] === v ? cur[1] : cur[0];
          const next = byVertex.get(v);
          if (next.length !== 2) {
            valid = false;
            break;
          }
          cur = next[0] === cur ? next[1] : next[0];
        }
        if (!valid || v !== loop[0] || loop.length < 7) continue;
        const p = loop.map((i) => pts[i]),
          origin = p[0],
          count = p.length;
        let n = normal;
        if (!n) {
          let sum = [0, 0, 0];
          for (let i = 1; i < count - 1; i++) sum = plus(sum, cross(sub(p[i], origin), sub(p[i + 1], origin)));
          if (norm(sum) < eps ** 2) continue;
          n = unit(sum);
          if (p.some((x) => Math.abs(dot(n, sub(x, origin))) > eps)) continue;
        }
        // Least-squares circle in a local orthonormal plane. Recentring keeps
        // small features well conditioned on models far from world origin.
        const u = unit(cross(n, Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0])),
          w = cross(n, u);
        function circle(indices, full) {
          if (full && count < 12) return null;
          let avg = [0, 0, 0];
          for (const j of indices) avg = plus(avg, sub(p[j], origin));
          avg = plus(origin, avg, 1 / indices.length);
          let xx = 0,
            yy = 0,
            xy = 0,
            xb = 0,
            yb = 0;
          for (const j of indices) {
            const d = sub(p[j], avg),
              x = dot(d, u),
              y = dot(d, w),
              b = (x * x + y * y) / 2;
            xx += x * x;
            xy += x * y;
            yy += y * y;
            xb += x * b;
            yb += y * b;
          }
          const det = xx * yy - xy * xy;
          if (det < 1e-5 * (xx + yy) ** 2 || !det) return null;
          const center = plus(plus(avg, u, (xb * yy - yb * xy) / det), w, (yb * xx - xb * xy) / det);
          const lengths = indices.map((i) => distance(p[i], center)),
            radius = lengths.reduce((a, b) => a + b) / indices.length;
          if (!(radius > eps * 10)) return null;
          let residual = 0,
            sweep = 0,
            step = 0;
          for (let j = 0; j < indices.length; j++) {
            residual = Math.max(residual, Math.abs(lengths[j] - radius));
            if (residual > Math.max(eps, radius * 0.0005)) return null;
            if (!full && !j) continue;
            const a = sub(p[indices[(j || indices.length) - 1]], center),
              b = sub(p[indices[j]], center);
            const theta = Math.atan2(dot(n, cross(a, b)), dot(a, b));
            if (sweep * theta < 0 || Math.abs(theta) > 0.65) return null;
            sweep += theta;
            step = Math.max(step, Math.abs(theta));
          }
          if (full ? Math.abs(Math.abs(sweep) - 2 * Math.PI) > 1e-4 : Math.abs(sweep) < Math.PI / 6)
            return null;
          let inner = false;
          if (full && normal) {
            // Does the adjacent planar triangle lie outside of the circle?
            // This local side test also works for a reversed triangle winding.
            // On a consistently oriented closed body also distinguish a raised boss.
            let inward = 0,
              outward = 0;
            for (let i = 0; i < count; i++) {
              const a = p[i],
                b = p[(i + 1) % count],
                r = byVertex
                  .get(loop[i])
                  .find((e) => e[0] === loop[(i + 1) % count] || e[1] === loop[(i + 1) % count]);
              const x = cross(sub(b, a), sub(center, a)),
                y = cross(sub(b, a), sub(pts[r[3]], a));
              if (dot(x, y) < 0) inward++;
              if (
                closed &&
                walls[i] >= 0 &&
                f[walls[i]].vertices.some((v) => dot(sub(pts[v], a), normal) > eps)
              )
                outward++;
            }
            if (inward !== 0 && inward !== count) return null;
            inner = inward === count && !outward;
          }
          return {
            kind: inner ? 'hole' : 'radius',
            center,
            normal: n,
            radius,
            residual,
            sweep: (Math.abs(sweep) * 180) / Math.PI,
            full,
            vertices: indices.map((i) => loop[i]),
            sagitta: radius * (1 - Math.cos(step / 2)),
            support: indices.length,
            openRim: !normal,
          };
        }
        const all = loop.map((_, i) => i),
          round = circle(all, true);
        if (round) {
          curves.push(round);
          if (normal)
            for (let i = 0; i < loop.length; i++) coveredOpenEdges.add(key(loop[i], loop[(i + 1) % count]));
          continue;
        }
        if (!normal) continue;
        // A fillet in a polygonal profile appears as a run of vertices with
        // near-constant signed curvature. A final residual check rejects ellipses.
        const curvature = all.map((i) => {
          const a = sub(p[i], p[(i + count - 1) % count]),
            b = sub(p[(i + 1) % count], p[i]);
          return (2 * dot(n, cross(a, b))) / (norm(a) * norm(b) * norm(plus(a, b)));
        });
        const same = (a, b) =>
          Number.isFinite(a) && Math.abs(a) > 1e-12 && Math.abs(a - b) < 0.04 * Math.abs(a);
        const start = all.find((i) => !same(curvature[i], curvature[(i + count - 1) % count]));
        if (start === undefined) continue;
        for (let j = start; j < start + count; ) {
          let k = j + 1;
          while (k < start + count && same(curvature[j % count], curvature[k % count])) k++;
          if (k - j >= 5) {
            const run = Array.from({ length: k - j + 2 }, (_, q) => (j + q + count - 1) % count);
            const arc = circle(run, false);
            if (arc) curves.push(arc);
          }
          j = k;
        }
      }
    }
    // Join opposite rims only when mesh edges actually connect them. Never
    // merge coaxial but disconnected holes, counterbores or stacked parts.
    curves.sort((a, b) => Number(b.kind === 'hole') - Number(a.kind === 'hole') || b.radius - a.radius);
    const truncated = curves.length > 2 * maxCurves;
    const pool = curves.slice(0, maxCurves * 2),
      paired = [],
      wallIds = new Map();
    const neighbors = new Map();
    for (const c of pool) for (const v of c.vertices) neighbors.set(v, []);
    if (neighbors.size)
      for (const { vertices: vv } of f)
        for (let k = 0; k < 3; k++) {
          const a = vv[k],
            b = vv[(k + 1) % 3];
          if (neighbors.has(a) && neighbors.has(b)) {
            neighbors.get(a).push(b);
            neighbors.get(b).push(a);
          }
        }
    for (let i = 0; i < pool.length; i++) {
      const a = pool[i];
      if (a.skip) continue;
      for (let j = i + 1; j < pool.length; j++) {
        const b = pool[j];
        if (
          b.skip ||
          a.kind !== b.kind ||
          b.full !== a.full ||
          a.openRim !== b.openRim ||
          Math.abs(a.radius - b.radius) > eps * 4 ||
          angle(a.normal, b.normal) > 0.01 ||
          a.vertices.length !== b.vertices.length ||
          Math.abs(a.sweep - b.sweep) > 0.1
        )
          continue;
        const axis = sub(b.center, a.center);
        if (norm(project(axis, a.normal)) > 4 * eps || norm(axis) < eps) continue;
        // The circular profiles must agree in the tangential directions
        // and be connected by one wall edge per vertex.
        const other = new Set(b.vertices);
        const links = new Set();
        for (const v of a.vertices) {
          for (const t of neighbors.get(v)) {
            if (other.has(t) && distance(plus(pts[v], axis), pts[t]) < eps * 5) {
              links.add(t);
              break;
            }
          }
          if (!links.size) break;
        }
        if (links.size !== other.size) continue;
        for (const v of [...a.vertices, ...b.vertices]) wallIds.set(pts[v], a);
        a.span = norm(axis);
        a.center = plus(a.center, axis, 0.5);
        a.residual = Math.max(a.residual, b.residual, Math.abs(a.radius - b.radius) / 2);
        a.radius = (a.radius + b.radius) / 2;
        b.skip = true;
        break;
      }
      paired.push(a);
    }
    edge.clear();
    const order = (a, b) => {
      for (let k = 0; k < 3; k++) {
        const d = Math.round((a.center[k] - box.min[k]) / eps) - Math.round((b.center[k] - box.min[k]) / eps);
        if (d) return d;
      }
      return 0;
    };
    const main = planes
      .filter((t) => {
        const wall = wallIds.get(t.points[0]);
        return (
          !wall ||
          t.points.length > 4 ||
          !t.points.every((p) => wallIds.get(p) === wall) ||
          Math.abs(dot(t.normal, wall.normal)) > 0.01
        );
      })
      .sort((a, b) => b.area - a.area || order(a, b));
    paired.sort((a, b) => Number(b.kind === 'hole') - Number(a.kind === 'hole') || order(a, b));
    return {
      box,
      planes: main.slice(0, maxPlanes),
      curves: paired.slice(0, maxCurves),
      truncated: truncated || paired.length > maxCurves || main.length > maxPlanes,
    };
  }

  const work = src?.length ? extract(src) : null,
    cad = tgt?.length ? extract(tgt) : null;
  const rows = [],
    counts = { within: 0, outside: 0, review: 0, info: 0 };
  const tol = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : null;
  const statusOf = (delta, uncertainty, review) => {
    if (!cad) return 'info';
    if (review || delta == null || tol === null) return 'review';
    const d = Math.abs(delta);
    if (d + uncertainty <= tol) return 'within';
    if (d - uncertainty > tol) return 'outside';
    return 'review';
  };
  function add(kind, label, nominal, actual, evidence = {}, uncertainty = 0, reason = null) {
    const delta = nominal == null || actual == null ? null : actual - nominal;
    // If polygon scalloping exceeds the tolerance, a close vertex fit alone
    // should not be read as trustworthy evidence about the intended circle.
    const chord_guard_mm =
      kind === 'hole' || kind === 'radius'
        ? (kind === 'hole' ? 2 : 1) * Math.max(evidence.reference?.sagitta ?? 0, evidence.source?.sagitta ?? 0)
        : 0;
    let status = statusOf(delta, uncertainty, reason);
    if (status === 'within' && chord_guard_mm > tol) status = 'review';
    rows.push({
      id: rows.length + 1,
      kind,
      label,
      nominal,
      actual,
      delta,
      tolerance: cad ? tol : null,
      uncertainty,
      chord_guard_mm,
      status,
      reason,
      evidence,
    });
    counts[status]++;
  }
  for (const [i, axis] of [...'XYZ'].entries()) {
    const actual = work?.box.span[i] ?? cloudSpan?.[i] ?? null;
    add(
      'dimension',
      (cloudSpan ? 'Размах скана ' : 'Габарит ') + axis,
      cad?.box.span[i] ?? null,
      actual,
      {
        axis,
        reference: cad ? [cad.box.min[i], cad.box.max[i]] : null,
        source: work ? [work.box.min[i], work.box.max[i]] : null,
      },
      0,
      cloudSpan ? 'Размах видимых точек зависит от полноты скана.' : null
    );
  }
  const ref = cad ?? work;
  const missing = 'Нет однозначной пары. Проверьте геометрию и совмещение.';
  // A pair must be the unique best match from BOTH sides. The tolerance for
  // judging the resulting lengths is deliberately not a matching parameter.
  function match(a, b, cost) {
    if (!b) return a.map(() => null);
    const scores = a.map((x) => b.map((y) => cost(x, y)));
    function winner(list) {
      const ids = list
        .map((d, i) => [d, i])
        .filter(([d]) => Number.isFinite(d))
        .sort(([x], [y]) => x - y);
      return ids.length && !(ids.length > 1 && ids[1][0] - ids[0][0] < 0.015) ? ids[0][1] : -1;
    }
    const rev = b.map((_, j) => winner(scores.map((row) => row[j])));
    return scores.map((row, i) => {
      const j = winner(row);
      return rev[j] === i ? b[j] : null;
    });
  }
  function curveCost(a, b) {
    if (a.kind !== b.kind || a.full !== b.full || a.openRim !== b.openRim || !!a.span !== !!b.span)
      return Infinity;
    const d = distance(a.center, b.center),
      scale = Math.max(a.radius, ref.box.diag * 0.015),
      ratio = Math.abs(Math.log(b.radius / a.radius)),
      deg = angle(a.normal, b.normal);
    if (ratio > Math.log(2) || d > scale || deg > 10 || Math.abs(a.sweep - b.sweep) > 15) return Infinity;
    return d / scale + deg / 10 + ratio;
  }
  function describe(a) {
    if (!a) return null;
    const { center, normal, residual, support, sweep, sagitta, span, radius, area, faces } = a;
    return { center, normal, residual, support, sweep, sagitta, span, radius, area, faces };
  }
  if (ref && !cloudSpan) {
    const pairs = match(ref.curves, cad ? work?.curves : null, curveCost);
    let diam = 0,
      rad = 0;
    const holes = [];
    ref.curves.forEach((a, i) => {
      const b = cad ? pairs[i] : a,
        hole = a.kind === 'hole',
        mul = hole ? 2 : 1,
        num = hole ? ++diam : ++rad;
      const title = hole ? 'Ø отверстия ' + num : 'Радиус ' + num;
      const evidence = {
        reference: cad ? describe(a) : null,
        source: describe(b),
        angle_deg: cad && b ? angle(a.normal, b.normal) : null,
      };
      const uncertainty = cad && b ? mul * (a.residual + b.residual) : 0;
      const reason = cad && !b ? missing : null;
      add(a.kind, title, cad ? mul * a.radius : null, b ? mul * b.radius : null, evidence, uncertainty, reason);
      if (hole) holes.push({ a, b, num });
      if (!cad || !b) return;
      if (hole) {
        const d = sub(b.center, a.center);
        const centerOffset = norm(project(d, a.normal));
        if (a.span && b.span) {
          const ends = [-1, 1].map((s) => norm(project(plus(d, b.normal, (s * b.span) / 2), a.normal)));
          add(
            'position',
            'Ось отверстия ' + num,
            0,
            Math.max(...ends),
            { ...evidence, end_offsets_mm: ends, center_offset_mm: centerOffset },
            uncertainty / 2
          );
          add('length', 'Длина стенки ' + num, a.span, b.span, evidence);
        } else add('position', 'Центр отверстия ' + num, 0, centerOffset, evidence, uncertainty / 2);
      }
    });
    if (cad && work)
      for (const b of work.curves) {
        if (!pairs.includes(b))
          add(
            b.kind,
            b.kind === 'hole' ? 'Доп. контур Ø' : 'Доп. радиус',
            null,
            b.radius * (b.kind === 'hole' ? 2 : 1),
            { reference: null, source: describe(b) },
            0,
            'В эталоне нет однозначной пары.'
          );
      }
    // Nearest centre distances for adjacent, parallel holes in the same section.
    const measured = new Set();
    if (cad)
      for (const { a, b, num } of holes) {
        const near = holes
          .filter(
            (h) =>
              h.num !== num &&
              angle(a.normal, h.a.normal) < 0.05 &&
              Math.abs(dot(a.normal, sub(a.center, h.a.center))) <= ref.box.diag * 1e-5
          )
          .sort((x, y) => distance(a.center, x.a.center) - distance(a.center, y.a.center));
        for (const h of near.slice(0, 2)) {
          const key = [h.num, num].sort((a, b) => a - b).join('–');
          if (measured.has(key)) continue;
          measured.add(key);
          const actual = b && h.b ? norm(project(sub(b.center, h.b.center), a.normal)) : null;
          add(
            'spacing',
            'Межосевое ' + key,
            distance(a.center, h.a.center),
            actual,
            { reference: [a.center, h.a.center], source: actual == null ? null : [b.center, h.b.center] },
            actual == null ? 0 : a.residual + b.residual + h.a.residual + h.b.residual,
            actual == null ? missing : null
          );
        }
      }
    const planePairs = match(ref.planes, cad ? work?.planes : null, (a, b) => {
      const deg = angle(a.normal, b.normal),
        d = sub(a.center, b.center),
        shift = norm(project(d, a.normal)) / Math.sqrt(a.area),
        offset = Math.abs(dot(a.normal, d)) / ref.box.diag,
        area = Math.abs(Math.log(a.area / b.area));
      return deg <= 10 && shift < 0.4 && offset <= 0.15 && area < Math.log(2.1)
        ? deg / 10 + shift + offset * 4 + area
        : Infinity;
    });
    ref.planes.forEach((a, i) => {
      const b = cad ? planePairs[i] : a;
      const label = 'Плоскость ' + (i + 1);
      const evidence = { reference: cad ? describe(a) : null, source: describe(b) };
      if (!cad) {
        add('plane', label + ' · разброс', null, a.residual, evidence);
        return;
      }
      if (!b) {
        add('plane', label, 0, null, evidence, 0, missing);
        return;
      }
      // Maximum over a linear function on a triangle is attained at a vertex.
      let min = Infinity,
        max = -Infinity;
      for (const p of b.points) {
        const d = dot(sub(p, a.center), a.normal);
        min = Math.min(min, d);
        max = Math.max(max, d);
      }
      Object.assign(evidence, { min, max, angle_deg: angle(a.normal, b.normal), vertices: b.points.length });
      add(
        'plane',
        label,
        0,
        Math.max(Math.abs(min), Math.abs(max)),
        evidence,
        a.residual,
        Math.abs(a.area - b.area) > 0.2 * a.area ? 'Площади участков отличаются более чем на 20 %.' : null
      );
    });
  }
  return {
    method: 'mesh-features-v1',
    units: 'mm',
    mode: cloudSpan ? 'cloud' : cad ? 'comparison' : 'single',
    tolerance: cad ? tol : null,
    contributes_to_score: false,
    counts,
    rows,
    bounds: { reference: cad?.box ?? null, source: work?.box ?? null },
    truncated: !!(work?.truncated || cad?.truncated),
    limitations:
      'Triangulated boundaries and planar patches only; not a B-rep feature tree. A ring does not establish a through hole. No coverage, manufacturing tolerance or physical accuracy is certified.',
  };
}

// Plane constraints on connected tessellated surfaces. All coordinates in mm.
// Identifiers are facet indices, NOT UI ranks. Rigid transforms preserve indices.
const datumMath = (() => {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
  const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const length = (a) => Math.hypot(...a);
  const unit = (a) => scale(a, 1 / length(a));
  const angle = (a, b) => (Math.atan2(length(cross(a, b)), dot(a, b)) * 180) / Math.PI;
  const det = (a, b, c) => dot(a, cross(b, c));
  const frame = ([a, b]) => {
    const y = unit(cross(a.normal, b.normal));
    return [cross(y, a.normal), y, a.normal];
  };
  const rotate = (p, from, to) =>
    add(add(scale(to[0], dot(p, from[0])), to[1], dot(p, from[1])), to[2], dot(p, from[2]));
  const valid = (p) => p?.length === 3 && p.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6);
  return { sub, add, scale, dot, cross, length, unit, angle, det, frame, rotate, valid };
})();

function datumSurfaces(mesh) {
  const { sub, add, dot, cross, length, unit, scale, valid } = datumMath;
  const packed = ArrayBuffer.isView(mesh);
  const size = packed ? mesh.length / 9 : mesh?.length;
  if (!Number.isInteger(size) || size < 1 || size > 100000)
    throw Error('Для поиска баз нужна сетка до 100 000 треугольников.');
  const vertices = [],
    seen = new Map(),
    edges = new Map(),
    adj = new Int32Array(3 * size).fill(-1);
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const vertex = (t, k) => {
    const x = t[k],
      y = t[k + 1],
      z = t[k + 2];
    const key = x + ',' + y + ',' + z;
    const i = seen.get(key);
    if (i !== undefined) return i;
    const p = [x, y, z];
    if (!valid(p)) throw Error('Координаты базы должны быть в пределах ±1 000 000 мм.');
    for (let j = 0; j < 3; j++) {
      lo[j] = Math.min(lo[j], p[j]);
      hi[j] = Math.max(hi[j], p[j]);
    }
    seen.set(key, vertices.length);
    return vertices.push(p) - 1;
  };
  const ids = new Uint32Array(3 * size),
    normal = [],
    area = new Float64Array(size);
  let total = 0,
    volume6 = 0,
    weighted = [0, 0, 0],
    consistent = true;
  for (let f = 0; f < size; f++) {
    const row = packed ? mesh.subarray(f * 9, f * 9 + 9) : mesh[f];
    if (row?.length !== 9) throw Error('Неверные данные треугольников для поиска баз.');
    const off = f * 3;
    for (let k = 0; k < 3; k++) ids[off + k] = vertex(row, k * 3);
    const a = vertices[ids[off]],
      b = vertices[ids[off + 1]],
      c = vertices[ids[off + 2]];
    const ab = sub(b, a),
      ac = sub(c, a),
      n = cross(ab, ac),
      weight = length(n);
    if (!(weight > 1e-8 * length(ab) * length(ac)))
      throw Error('Вырожденная грань. Проверьте сетку перед базированием.');
    normal.push(scale(n, 1 / weight));
    area[f] = weight / 2;
    total += area[f];
    volume6 += dot(sub(a, vertices[0]), n);
    weighted = add(weighted, add(add(sub(a, vertices[0]), ab, 1 / 3), ac, 1 / 3), area[f]);
    for (let k = 0; k < 3; k++) {
      const u = ids[off + k],
        v = ids[off + ((k + 1) % 3)];
      const key = Math.min(u, v) * 300001 + Math.max(u, v);
      const old = edges.get(key);
      if (old === undefined) edges.set(key, off + k);
      else if (old === -1) consistent = false;
      else if (adj[old] !== -1) {
        consistent = false;
        adj[adj[old]] = -1;
        adj[old] = -1;
        edges.set(key, -1);
      } else if (ids[old] === u) {
        consistent = false;
        edges.set(key, -1);
      } else {
        adj[old] = off + k;
        adj[off + k] = old;
      }
    }
  }
  seen.clear();
  edges.clear();
  const center = add(vertices[0], weighted, 1 / total);
  const diag = length(sub(hi, lo));
  const eps = Math.max(1e-8, diag * 1e-6);
  const closed = consistent && !adj.includes(-1) && Math.abs(volume6) > eps ** 3;
  const sign = closed && volume6 < 0 ? -1 : 1;
  const marked = new Uint8Array(size);
  // Seeds with greatest area typically have the best-conditioned normals. Compare
  // all vertices to the seed plane to avoid walking along curved surfaces.
  const seeds = Array.from(area.keys()).sort((a, b) => area[b] - area[a]);
  const planes = [];
  const point = (f, k) => vertices[ids[3 * f + k]];
  for (const seed of seeds) {
    if (marked[seed]) continue;
    const ref = point(seed, 0),
      base = normal[seed];
    const faces = [seed];
    marked[seed] = 1;
    let sum = 0,
      n = [0, 0, 0],
      centroid = [0, 0, 0];
    for (let j = 0; j < faces.length; j++) {
      const f = faces[j];
      sum += area[f];
      n = add(n, normal[f], area[f]);
      for (let k = 0; k < 3; k++) {
        centroid = add(centroid, sub(point(f, k), ref), area[f] / 3);
        const link = adj[3 * f + k];
        if (link < 0) continue;
        const g = Math.floor(link / 3);
        if (marked[g] || dot(base, normal[g]) < 1 - 2e-6) continue;
        let outside = false;
        for (let h = 0; h < 3; h++) if (Math.abs(dot(base, sub(point(g, h), ref))) > eps) outside = true;
        if (!outside) {
          marked[g] = 1;
          faces.push(g);
        }
      }
    }
    if (sum < total * 1e-5 || (faces.length === 1 && sum < total * 0.005)) continue;
    const axis = scale(unit(n), sign),
      mid = add(ref, centroid, 1 / sum);
    // Approximate envelope along the longest boundary edge, never a
    // tessellation diagonal inside the patch. It affects labels only.
    let far = 0,
      ray;
    const members = new Set(faces);
    for (const f of faces)
      for (let k = 0; k < 3; k++) {
        if (members.has(Math.floor(adj[3 * f + k] / 3))) continue;
        const d = sub(point(f, k), point(f, (k + 1) % 3));
        if (dot(d, d) > far) {
          ray = d;
          far = dot(d, d);
        }
      }
    if (!ray) continue;
    const v = unit(cross(axis, ray)),
      u = cross(v, axis);
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity,
      flat = 0;
    for (const f of faces)
      for (let k = 0; k < 3; k++) {
        const d = sub(point(f, k), mid),
          a = dot(d, u),
          b = dot(d, v);
        u0 = Math.min(u0, a);
        u1 = Math.max(u1, a);
        v0 = Math.min(v0, b);
        v1 = Math.max(v1, b);
        flat = Math.max(flat, Math.abs(dot(d, axis)));
      }
    if (flat > 2 * eps) continue;
    planes.push({
      seed,
      faces,
      area: sum,
      center: mid,
      normal: axis,
      span: [u1 - u0, v1 - v0].sort((a, b) => b - a),
      flatness: flat,
    });
  }
  planes.sort((a, b) => b.area - a.area || a.seed - b.seed);
  const index = new Int32Array(size).fill(-1);
  for (const [rank, p] of planes.entries()) for (const f of p.faces) index[f] = rank;
  return { planes, index, center, diag, closed, eps, point };
}

function datumProposal(src, tgt) {
  const { sub, dot, det, length, cross, frame, rotate } = datumMath;
  const refs = tgt.planes,
    pool = src.planes;
  if (refs.length < 3 || pool.length < 3) return null;
  let A = refs[0],
    B,
    C,
    best = 0;
  // Prefer broad, mutually perpendicular supports. No alignment is committed here.
  for (const p of refs) {
    const sine = length(cross(A.normal, p.normal));
    const merit = p.area * sine ** 6;
    if (sine > 0.2 && merit > best) {
      best = merit;
      B = p;
    }
  }
  if (!B) return null;
  best = 0;
  for (const p of refs) {
    const sine = Math.abs(det(A.normal, B.normal, p.normal));
    const merit = p.area * sine ** 6;
    if (sine > 0.2 && merit > best) {
      best = merit;
      C = p;
    }
  }
  if (!C) return null;
  const target = [A, B, C],
    side = det(A.normal, B.normal, C.normal),
    to = frame(target);
  const options = target.map((ref) =>
    pool
      .map((plane) => ({
        plane,
        cost:
          Math.abs(Math.log(plane.area / ref.area)) +
          (2 * Math.abs(length(sub(plane.center, src.center)) - length(sub(ref.center, tgt.center)))) / tgt.diag,
      }))
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 14)
  );
  const candidates = [];
  for (const a of options[0])
    for (const b of options[1]) {
      if (a.plane === b.plane || Math.abs(dot(a.plane.normal, b.plane.normal) - dot(A.normal, B.normal)) > 0.04)
        continue;
      if (length(cross(a.plane.normal, b.plane.normal)) < 0.2) continue;
      const from = frame([a.plane, b.plane]);
      const pred = (p) => rotate(p, from, to);
      for (const c of options[2]) {
        if (a.plane === c.plane || b.plane === c.plane) continue;
        if (det(a.plane.normal, b.plane.normal, c.plane.normal) * Math.sign(side) < 0.2) continue;
        const source = [a.plane, b.plane, c.plane];
        let cost = a.cost + b.cost + c.cost,
          motion = 0;
        for (let i = 0; i < 3; i++) {
          const s = source[i],
            t = target[i];
          if (dot(pred(s.normal), t.normal) < Math.cos((2 * Math.PI) / 180)) {
            cost = Infinity;
            break;
          }
          cost += (6 * length(sub(pred(sub(s.center, src.center)), sub(t.center, tgt.center)))) / tgt.diag;
          motion += length(sub(s.center, t.center)) / tgt.diag + 1 - dot(s.normal, t.normal);
        }
        if (Number.isFinite(cost)) candidates.push({ source, cost, motion });
      }
    }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.cost - b.cost);
  const similar = candidates.filter((r) => r.cost - candidates[0].cost < 0.04);
  const chosen = similar.sort((a, b) => a.motion - b.motion)[0];
  return {
    source: chosen.source.map((p) => p.seed),
    target: target.map((p) => p.seed),
    ambiguous: similar.length > 1,
  };
}

function solveDatumFrames(src, tgt, spec) {
  const { sub, add, dot, det, length, cross, angle, frame, rotate, valid } = datumMath;
  function select(set, ids) {
    if (
      !Array.isArray(ids) ||
      ids.length !== 3 ||
      !ids.every((i) => Number.isInteger(i) && i >= 0 && i < set.index.length)
    )
      throw Error('Выберите три площадки A, B и C на каждой модели.');
    const p = Array.from(ids, (i) => set.planes[set.index[i]]);
    if (!p.every(Boolean)) throw Error('Площадка не распознана. Выберите более крупную плоскую грань.');
    if (new Set(p).size !== 3) throw Error('Для A, B и C нужны три разные площадки.');
    const normals = p.map((q) => q.normal);
    if (length(cross(normals[0], normals[1])) < 0.2)
      throw Error('Базы A и B слишком близки к параллельным. Измените B.');
    const determinant = det(...normals);
    if (Math.abs(determinant) < 0.2)
      throw Error('База C не задаёт устойчивое третье направление. Выберите другую плоскость.');
    return { p, normals, determinant, axes: frame(p) };
  }
  const X = select(src, spec?.source),
    Y = select(tgt, spec?.target);
  if (X.determinant * Y.determinant < 0)
    throw Error('Несовместимая ориентация. Проверьте стороны баз, порядок и нормали сетки.');
  const rot = (p) => rotate(p, X.axes, Y.axes);
  const R = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map(rot);
  const rotation = R.map((_, i) => R.map((v) => v[i]));
  const determinant = det(...rotation);
  if (!(Math.abs(determinant - 1) < 1e-10)) throw Error('Не удалось получить устойчивый жёсткий поворот.');
  const angles = X.normals.map((n, i) => angle(rot(n), Y.normals[i]));
  if (angles.some((a) => a > 2)) throw Error('Угловая невязка баз превышает 2°. Проверьте пары плоскостей.');
  // A fixes the first normal. B fixes rotation around A. The translation
  // enforces all three normal distances at the source patch centroids.
  // This remains defined for non-orthogonal nominal planes.
  const origin = X.p[0].center,
    reference = Y.p[0].center;
  const shift = Y.p.reduce(
    (v, p, i) => {
      const gap = dot(p.normal, sub(sub(p.center, reference), rot(sub(X.p[i].center, origin))));
      return add(v, cross(Y.normals[(i + 1) % 3], Y.normals[(i + 2) % 3]), gap / Y.determinant);
    },
    [0, 0, 0]
  );
  const shifted = add(reference, shift);
  const apply = (p) => {
    if (!valid(p)) throw Error('Проверьте координаты работы.');
    const q = add(shifted, rot(sub(p, origin)));
    if (!valid(q)) throw Error('Координаты после базирования выходят за пределы ±1 000 000 мм.');
    return q;
  };
  const describe = (p, index) => ({
    facet: index,
    facet_count: p.faces.length,
    area_mm2: p.area,
    center_mm: p.center,
    approximate_span_mm: p.span,
    normal: p.normal,
    plane_residual_max_mm: p.flatness,
  });
  const planes = X.p.map((p, i) => {
    const q = Y.p[i];
    let worst = 0,
      energy = 0;
    for (const f of p.faces) {
      const vertices = [0, 1, 2].map((k) => src.point(f, k));
      const [a, b, c] = vertices.map((x) => dot(q.normal, sub(apply(x), q.center)));
      worst = Math.max(worst, Math.abs(a), Math.abs(b), Math.abs(c));
      // Exact integral of squared affine point-to-plane distance on the triangle.
      const area = length(cross(sub(vertices[1], vertices[0]), sub(vertices[2], vertices[0]))) / 2;
      energy += (area * ((a + b + c) ** 2 + a * a + b * b + c * c)) / 12;
    }
    return {
      id: 'ABC'[i],
      source: describe(p, spec.source[i]),
      target: describe(q, spec.target[i]),
      angle_deg: angles[i],
      rms_mm: Math.sqrt(energy / p.area),
      max_mm: worst,
      center_gap_mm: length(sub(apply(p.center), q.center)),
    };
  });
  const fit = {
    count: 3,
    max: Math.max(...planes.map((p) => p.max_mm)),
    rms: Math.sqrt(planes.reduce((v, p) => v + p.rms_mm ** 2, 0) / 3),
  };
  return {
    apply,
    report: {
      method: 'datum_planes',
      status: 'OK',
      planes,
      fit,
      spec: { source: spec.source.slice(), target: spec.target.slice() },
      rotation,
      translation_mm: sub(shifted, rot(origin)),
      determinant,
      scale_fitted: false,
      orientation_from_closed_mesh: [src.closed, tgt.closed],
      condition_determinants: [X.determinant, Y.determinant],
      max_angle_deg: Math.max(...angles),
      angle_guard_deg: 2,
      plane_detection_eps_mm: [src.eps, tgt.eps],
      fit_method: 'Primary normal, secondary projected normal, three centroid-to-plane translations',
      residual_definition: 'RMS on each source patch to its reference plane, equal weights for A/B/C',
      expert_review_required: true,
      independent_check: 'NOT_PERFORMED',
      physical_accuracy: 'UNKNOWN',
      competence: 'UNKNOWN',
    },
  };
}

function fitDatums(src, tgt, spec) {
  return solveDatumFrames(datumSurfaces(src), datumSurfaces(tgt), spec);
}






const MAX_BYTES = 64 * 1024 * 1024,
  MAX_POINTS = 2_000_000,
  MAX_TRI = 100_000,
  MAX_PAIRS = 25_000_000,
  MAX_NODES = 20_000_000;
const dec = new TextDecoder('utf-8', { fatal: true });
const TYPES = {
  char: [1, 'getInt8', -128, 127],
  int8: [1, 'getInt8', -128, 127],
  uchar: [1, 'getUint8', 0, 255],
  uint8: [1, 'getUint8', 0, 255],
  short: [2, 'getInt16', -32768, 32767],
  int16: [2, 'getInt16', -32768, 32767],
  ushort: [2, 'getUint16', 0, 65535],
  uint16: [2, 'getUint16', 0, 65535],
  int: [4, 'getInt32', -2147483648, 2147483647],
  int32: [4, 'getInt32', -2147483648, 2147483647],
  uint: [4, 'getUint32', 0, 4294967295],
  uint32: [4, 'getUint32', 0, 4294967295],
  float: [4, 'getFloat32'],
  float32: [4, 'getFloat32'],
  double: [8, 'getFloat64'],
  float64: [8, 'getFloat64'],
};
const fail = (m) => {
  throw Error(m);
};
const number = (s) => {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) fail('Некорректное число');
  let v = Number(s);
  if (!Number.isFinite(v)) fail('Некорректное число');
  return v;
};
const coord = (x) => {
  if (!Number.isFinite(x) || Math.abs(x) > 1e12) fail('Координаты вне допустимого диапазона');
  return x;
};
function checkBuffer(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength > MAX_BYTES || buf.byteLength === 0)
    fail('Размер файла должен быть от 1 байта до 64 МБ');
}
function lines(s) {
  return s.replace(/\r\n/g, '\n').split('\n');
}
function parseScan(buf, name) {
  checkBuffer(buf);
  if (/\.csv$/i.test(name)) {
    let raw = lines(dec.decode(buf));
    if (raw.at(-1) === '') raw.pop();
    let headers = raw
      .shift()
      .split(',')
      .map((s) => s.trim().toLowerCase());
    if (new Set(headers).size !== headers.length) fail('Дублированные колонки CSV');
    let idx = ['x', 'y', 'z'].map((k) => headers.indexOf(k));
    if (idx.includes(-1) || !raw.length || raw.length > MAX_POINTS)
      fail('CSV: требуются x,y,z, до 2 млн строк');
    let out = new Float64Array(raw.length * 3);
    raw.forEach((s, i) => {
      let a = s.split(',');
      if (a.length !== headers.length) fail('Неверное число колонок CSV');
      idx.forEach((j, k) => (out[3 * i + k] = coord(number(a[j].trim()))));
    });
    return out;
  }
  if (!/\.ply$/i.test(name)) fail('Поддерживаются PLY и CSV');
  let b = new Uint8Array(buf),
    end = 0,
    hs = [];
  while (end < Math.min(b.length, 65536)) {
    let j = b.indexOf(10, end);
    if (j < 0 || j > 65535) break;
    let l = dec.decode(b.subarray(end, j)).replace(/\r$/, '');
    hs.push(l);
    end = j + 1;
    if (l === 'end_header') break;
  }
  if (hs[0] !== 'ply' || hs.at(-1) !== 'end_header') fail('Некорректный заголовок PLY');
  let fmt = null,
    n = null,
    props = [],
    vertex = false;
  for (let l of hs.slice(1, -1)) {
    let t = l.trim().split(/\s+/);
    if (t[0] === 'comment' || t[0] === 'obj_info') continue;
    if (t[0] === 'format') {
      if (
        fmt ||
        t.length !== 3 ||
        t[2] !== '1.0' ||
        !['ascii', 'binary_little_endian', 'binary_big_endian'].includes(t[1])
      )
        fail('Неизвестный формат PLY');
      fmt = t[1];
    } else if (t[0] === 'element') {
      if (t[1] !== 'vertex' || n !== null || !/^\d+$/.test(t[2])) fail('PLY должен содержать только вершины');
      n = Number(t[2]);
      vertex = true;
    } else if (t[0] === 'property') {
      if (
        !vertex ||
        t.length !== 3 ||
        !Object.hasOwn(TYPES, t[1]) ||
        props.some((p) => p.name === t[2]) ||
        props.length >= 32
      )
        fail('Некорректные свойства PLY');
      props.push({ type: t[1], name: t[2] });
    } else fail('Неподдерживаемый заголовок PLY');
  }
  if (!fmt || !n || n > MAX_POINTS) fail('PLY: до 2 млн точек');
  let idx = ['x', 'y', 'z'].map((k) => props.findIndex((p) => p.name === k));
  if (idx.includes(-1)) fail('Нет координат x,y,z');
  let out = new Float64Array(n * 3);
  if (fmt === 'ascii') {
    let rows = lines(dec.decode(b.subarray(end)));
    if (rows.at(-1) === '') rows.pop();
    if (rows.length !== n) fail('Число точек не соответствует заголовку');
    for (let i = 0; i < n; i++) {
      let vals = rows[i].trim().split(/\s+/);
      if (vals.length !== props.length) fail('Неверная строка PLY');
      for (let j = 0; j < props.length; j++) {
        let v = number(vals[j]),
          type = TYPES[props[j].type];
        if (type.length === 4 && (!Number.isInteger(v) || v < type[2] || v > type[3]))
          fail('Неверное целочисленное свойство');
        if (type[1] === 'getFloat32') {
          v = Math.fround(v);
          if (!Number.isFinite(v)) fail('Переполнение float32');
        }
        let k = idx.indexOf(j);
        if (k >= 0) out[3 * i + k] = coord(v);
      }
    }
  } else {
    let stride = props.reduce((s, p) => s + TYPES[p.type][0], 0);
    if (end + stride * n !== buf.byteLength) fail('Размер бинарного PLY не соответствует заголовку');
    let d = new DataView(buf),
      le = fmt === 'binary_little_endian',
      pos = end;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < props.length; j++) {
        let [sz, method] = TYPES[props[j].type],
          v = d[method](pos, le);
        pos += sz;
        if (!Number.isFinite(v)) fail('Некорректное свойство PLY');
        let k = idx.indexOf(j);
        if (k >= 0) out[3 * i + k] = coord(v);
      }
  }
  return out;
}
function parseSTL(buf, scale = 1) {
  checkBuffer(buf);
  if (isStepBuffer(buf)) {
    if (scale !== 1) fail('STEP содержит собственные единицы. Используйте миллиметры после импорта.');
    const { mesh, cad } = parseStep(buf);
    if (!mesh.length || mesh.length > MAX_TRI) fail('Для STEP требуется от 1 до 100 000 треугольников.');
    mesh.cad = cad;
    return mesh;
  }
  const dv = new DataView(buf),
    n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  if (n > 0 && 84 + n * 50 === buf.byteLength) {
    if (n > MAX_TRI) fail('Слишком много треугольников STL');
    const out = [];
    for (let i = 0; i < n; i++) {
      let a = [],
        p = 84 + 50 * i;
      for (let k = 0; k < 12; k++) {
        let v = coord(dv.getFloat32(p + 4 * k, true));
        if (k >= 3) a.push(v);
      }
      out.push(a);
    }
    return out;
  }
  const rows = lines(dec.decode(buf))
      .map((l) => l.trim())
      .filter(Boolean),
    out = [];
  if (!/^solid(?:\s|$)/i.test(rows[0] ?? '') || !/^endsolid(?:\s|$)/i.test(rows.at(-1) ?? ''))
    fail('Неверный STL');
  if (rows.length < 9 || (rows.length - 2) % 7 !== 0) fail('Некорректная структура ASCII STL');
  const triple = (line, keyword) => {
    let t = line.split(/\s+/);
    if (t.length !== keyword.length + 3 || keyword.some((v, i) => t[i].toLowerCase() !== v))
      fail('Некорректная строка ASCII STL');
    return t.slice(keyword.length).map((x) => coord(number(x)));
  };
  for (let i = 1; i < rows.length - 1; i += 7) {
    triple(rows[i], ['facet', 'normal']);
    if (
      !/^outer\s+loop$/i.test(rows[i + 1]) ||
      !/^endloop$/i.test(rows[i + 5]) ||
      !/^endfacet$/i.test(rows[i + 6])
    )
      fail('Некорректная грань ASCII STL');
    out.push([0, 1, 2].flatMap((k) => triple(rows[i + 2 + k], ['vertex'])));
    if (out.length > MAX_TRI) fail('Слишком много треугольников STL');
  }
  return out;
}
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b, t) => a.map((v, i) => v + t * b[i]);
const sq = (a, b) => dot(sub(a, b), sub(a, b));
function triangle(t) {
  let [a, b, c] = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)],
    ab = sub(b, a),
    ac = sub(c, a),
    n = cross(ab, ac),
    nn = dot(n, n);
  if (!(nn > 1e-16 * dot(ab, ab) * dot(ac, ac)) || Math.min(dot(ab, ab), dot(ac, ac), sq(b, c)) < 1e-24)
    fail('Вырожденный или плохо обусловленный треугольник STL');
  return { a, b, c, ab, ac, n, nn };
}
const seg = (p, a, b) => {
  let d = sub(b, a),
    t = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)));
  return sq(p, add(a, d, t));
};
function dist2(p, t) {
  const { a, b, c, ab, ac, n, nn } = t;
  let shift = dot(sub(p, a), n) / nn,
    q = add(p, n, -shift);
  if (
    dot(cross(ab, sub(q, a)), n) >= 0 &&
    dot(cross(sub(c, b), sub(q, b)), n) >= 0 &&
    dot(cross(sub(a, c), sub(q, c)), n) >= 0
  )
    return shift * shift * nn;
  return Math.min(seg(p, a, b), seg(p, b, c), seg(p, c, a));
}
// Outward-rounded BVH pruning bounds for exact binary64 input coordinates.
// Leaf distances are floating-point diagnostics, not certified enclosures.
const bvhBits = new DataView(new ArrayBuffer(8));
function nextDownNN(x) {
  if (x === 0) return 0;
  bvhBits.setFloat64(0, x);
  let lo = bvhBits.getUint32(4),
    hi = bvhBits.getUint32(0);
  bvhBits.setUint32(4, (lo - 1) >>> 0);
  if (lo === 0) bvhBits.setUint32(0, hi - 1);
  return bvhBits.getFloat64(0);
}
function nextUpNN(x) {
  bvhBits.setFloat64(0, x === 0 ? 0 : x);
  let lo = bvhBits.getUint32(4),
    hi = bvhBits.getUint32(0);
  bvhBits.setUint32(4, (lo + 1) >>> 0);
  if (lo === 0xffffffff) bvhBits.setUint32(0, hi + 1);
  return bvhBits.getFloat64(0);
}
function boxLower2(p, { lo, hi }) {
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    let x = p[k];
    if (x >= lo[k] && x <= hi[k]) continue;
    let d = nextDownNN(x < lo[k] ? lo[k] - x : x - hi[k]);
    sum = nextDownNN(sum + nextDownNN(d * d));
  }
  return sum;
}
function vertexUpper2(p, v) {
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    let x = p[k],
      y = v[k];
    if (x === y) continue;
    let d = nextUpNN(Math.abs(x - y));
    sum = nextUpNN(sum + nextUpNN(d * d));
  }
  return sum;
}
function meshCoord(x) {
  if (!Number.isFinite(x) || Math.abs(x) > 1e6)
    fail('Для сравнения STL координаты после перевода должны быть в пределах ±1 000 000 мм');
  return x;
}
function buildTriangleBVH(ts) {
  const center = (t, k) => (t.a[k] + t.b[k] + t.c[k]) / 3;
  function build(items) {
    let lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let t of items)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], t.a[k], t.b[k], t.c[k]);
        hi[k] = Math.max(hi[k], t.a[k], t.b[k], t.c[k]);
      }
    if (items.length <= 4) return { lo, hi, ts: items };
    let axis = 0;
    for (let k = 1; k < 3; k++) if (hi[k] - lo[k] > hi[axis] - lo[axis]) axis = k;
    items.sort((a, b) => center(a, axis) - center(b, axis));
    let m = items.length >> 1;
    return {
      lo,
      hi,
      axis,
      split: center(items[m], axis),
      left: build(items.slice(0, m)),
      right: build(items.slice(m)),
    };
  }
  if (!ts.length || ts.length > MAX_TRI) fail('STL должен содержать 1–100 000 треугольников');
  return build(ts.slice());
}
function nearestTriangle(
  root,
  p,
  work = { nodes: 0, pairs: 0, pruned: 0 },
  maxNodes = MAX_NODES,
  maxPairs = MAX_PAIRS
) {
  let stack = [root],
    best = Infinity,
    upper = Infinity;
  while (stack.length) {
    if (work.nodes >= maxNodes) fail('Исчерпан лимит обхода дерева STL; частичный результат не используется');
    let node = stack.pop();
    work.nodes++;
    // Strict greater-than preserves ties; slight extra review slack only widens traversal.
    if (boxLower2(p, node) > upper) {
      work.pruned++;
      continue;
    }
    if (node.ts) {
      for (let t of node.ts) {
        if (work.pairs >= maxPairs)
          fail('Исчерпан лимит проверок треугольников STL; частичный результат не используется');
        work.pairs++;
        let d = dist2(p, t);
        if (!Number.isFinite(d) || d < 0) fail('Численно неустойчивое расстояние STL');
        best = Math.min(best, d);
        upper = Math.min(upper, vertexUpper2(p, t.a), vertexUpper2(p, t.b), vertexUpper2(p, t.c));
      }
    } else if (p[node.axis] < node.split) stack.push(node.right, node.left);
    else stack.push(node.left, node.right);
  }
  return best;
}
function analyze(points, mesh, scale, meshScale, tol) {
  return analyzePoints(points, mesh, scale, meshScale, tol, null);
}
// Keep the full ordered [x,y,z,d] rows only for bounded surface comparisons.
// The preview stays decimated and the percentile calculation sorts distances separately.
function analyzePoints(points, mesh, scale, meshScale, tol, detail) {
  if (!(points instanceof Float64Array) || !points.length || points.length % 3) fail('Некорректные точки');
  if (scale !== null && ![1, 10, 1000].includes(scale)) fail('Некорректные единицы');
  const n = points.length / 3,
    lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const set = n <= 250000 ? new Set() : null,
    preview = [],
    stride = Math.max(1, Math.ceil(n / 3500));
  const units = scale ? 'мм' : 'исходные единицы',
    work = { nodes: 0, pairs: 0, pruned: 0 };
  let dist = null,
    ts = null,
    tree = null;
  if (mesh) {
    if (!scale || ![1, 10, 1000].includes(meshScale) || !(Number.isFinite(tol) && tol > 0))
      fail('Укажите единицы и положительный порог');
    ts = mesh.map((t) => triangle(t.map((v) => meshCoord(v * meshScale))));
    tree = buildTriangleBVH(ts);
    dist = new Float64Array(n);
  }
  let sum = 0,
    inside = 0,
    max = -1,
    critical = null,
    criticalIndex = -1;
  for (let i = 0; i < n; i++) {
    const p = [0, 1, 2].map((k) => coord(points[i * 3 + k] * (scale ?? 1)));
    p.forEach((v, k) => {
      lo[k] = Math.min(lo[k], v);
      hi[k] = Math.max(hi[k], v);
    });
    if (set) set.add(p.join(','));
    let dd = null;
    if (ts) {
      p.forEach(meshCoord);
      const d = nearestTriangle(tree, p, work);
      dd = Math.sqrt(d);
      dist[i] = dd;
      sum += d;
      if (dd <= tol) inside++;
      if (dd > max) {
        max = dd;
        critical = [...p, dd];
        criticalIndex = i;
      }
      if (detail) detail.samples.push([...p, dd]);
    }
    if (i % stride === 0) preview.push([...p, dd]);
  }
  let metrics = null;
  if (dist) {
    dist.sort();
    metrics = {
      triangles: ts.length,
      rms: Math.sqrt(sum / n),
      p95: dist[Math.ceil(0.95 * n) - 1],
      max,
      within: inside / n,
      threshold_mm: tol,
      method: 'bounded_triangle_bvh',
      evaluated_pairs: work.pairs,
      possible_pairs: n * ts.length,
      node_visits: work.nodes,
      pruned_subtrees: work.pruned,
      numerical_certification: 'not_verified',
    };
    if (critical && criticalIndex % stride !== 0) preview.push(critical);
    // Reuse this target's BVH before it is released. Explicit sites have a separate
    // work budget, so neither the sampled metrics nor their work counters change.
    if (detail?.sites) {
      const siteWork = { nodes: 0, pairs: 0, pruned: 0 };
      detail.siteDistances = detail.sites.map((p) => Math.sqrt(nearestTriangle(tree, p, siteWork)));
    }
  }
  const meshStride = mesh ? Math.max(1, Math.ceil(mesh.length / 5000)) : 1;
  return {
    schema: 'reverse-lab-web-0.11',
    point_count: n,
    duplicate_count: set ? n - set.size : null,
    units,
    minimum: lo,
    maximum: hi,
    span: hi.map((x, i) => x - lo[i]),
    comparison: metrics,
    preview,
    mesh_preview_indices: mesh ? mesh.map((_, i) => i).filter((i) => i % meshStride === 0) : [],
    mesh_preview: mesh
      ? mesh.filter((_, i) => i % meshStride === 0).map((t) => t.map((v) => v * meshScale))
      : [],
    coverage: 'UNKNOWN',
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
}
function demo(mask = false) {
  let p = [],
    sites = [];
  for (let x = 0; x <= 40; x++)
    for (let y = 0; y <= 20; y++) {
      sites.push(x, y, 0);
      if (mask && x > 10 && x < 30 && y > 5 && y < 15) continue;
      p.push(x, y, 0.1);
    }
  let mesh = [
      [0, 0, 0, 40, 0, 0, 40, 20, 0],
      [0, 0, 0, 40, 20, 0, 0, 20, 0],
    ],
    scan = new Float64Array(p),
    r = analyze(scan, mesh, 1, 1, 0.15);
  r.site_coverage = scanCoverage(scan, new Float64Array(sites), 0.15);
  return r;
}

function largeDemo() {
  const mesh = [];
  for (let i = 0; i < 50; i++)
    for (let j = 0; j < 50; j++)
      mesh.push([i, j, 0, i + 1, j, 0, i + 1, j + 1, 0], [i, j, 0, i + 1, j + 1, 0, i, j + 1, 0]);
  const p = new Float64Array(20000 * 3);
  let s = 8721;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
  for (let i = 0; i < 20000; i++) {
    p[3 * i] = rand() * 50;
    p[3 * i + 1] = rand() * 50;
    p[3 * i + 2] = rand() * 0.4 - 0.2;
  }
  return analyze(p, mesh, 1, 1, 0.1);
}
// Diagnostic reference-site visibility; no physical or competence verdict.
function scanCoverage(scan, sites, r, budget = 30_000_000, detail = false) {
  const unknown = (reason) => ({
    status: 'UNKNOWN',
    reason,
    threshold_mm: r,
    unique_sites: null,
    detected: null,
    missing: null,
    borderline: null,
    interval: null,
    preview: [],
  });
  if (
    !(scan instanceof Float64Array) ||
    !(sites instanceof Float64Array) ||
    scan.length % 3 ||
    sites.length % 3 ||
    scan.length > 6_000_000 ||
    sites.length > 300_000 ||
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    budget > 50_000_000
  )
    return unknown('Недопустимый размер или бюджет расчёта');
  if (!(r >= 1e-9 && r <= 1e9)) return unknown('Радиус вне допустимого диапазона 1e-9…1e9 мм');
  const n = scan.length / 3,
    m = sites.length / 3;
  if (!m) return unknown('Нет эталонных точек');
  if (detail && m > 1000) return unknown('Подробный режим: до 1000 точек');
  const capacity = (count) => {
    let c = 1;
    while (c < 2 * count) c *= 2;
    return c;
  };
  let bits, heads, next, seen;
  try {
    bits = new DataView(new ArrayBuffer(8));
    heads = new Int32Array(capacity(n));
    next = new Int32Array(n);
    seen = new Int32Array(capacity(m));
  } catch (e) {
    if (e instanceof RangeError) return unknown('Недостаточно памяти');
    throw e;
  }
  bits.setFloat64(0, r);
  const exp = (bits.getUint32(0) >>> 20) & 2047;
  bits.setUint32(0, (exp + 2) << 20);
  bits.setUint32(4, 0);
  const w = bits.getFloat64(0);
  // Division by a normal power of two is exact when the result is normal.
  // The conservative cell width is >2r, so any possible hit (including the review band) is in one of 27 neighbors.
  for (const xyz of [scan, sites])
    for (let i = 0; i < xyz.length; i++) {
      let x = xyz[i],
        q = Math.abs(x / w);
      if (!(q <= 2 ** 30) || (x !== 0 && q < 1e-300))
        return unknown('Отношение координат к радиусу слишком велико или мало');
    }
  const cell = (x) => Math.floor(x / w),
    mix = (x) => {
      x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
      x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
      return x ^ (x >>> 16);
    };
  const hash = (a, b, c) => mix(a ^ Math.imul(b, 0x9e3779b1) ^ Math.imul(c, 0x85ebca77));
  const hashFloat = (x) => {
    bits.setFloat64(0, x === 0 ? 0 : x);
    return mix(bits.getInt32(0) ^ mix(bits.getInt32(4)));
  };
  let left = budget;
  const gm = heads.length - 1,
    sm = seen.length - 1;
  function gridSlot(a, b, c) {
    for (let p = hash(a, b, c) & gm; ; p = (p + 1) & gm) {
      if (left-- <= 0) return -1;
      let id = heads[p];
      if (!id) return p;
      let j = 3 * (id - 1);
      if (cell(scan[j]) === a && cell(scan[j + 1]) === b && cell(scan[j + 2]) === c) return p;
    }
  }
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    let p = gridSlot(cell(scan[k]), cell(scan[k + 1]), cell(scan[k + 2]));
    if (p < 0) return unknown('Лимит работы исчерпан');
    next[i] = heads[p];
    heads[p] = i + 1;
  }
  // Numerical review band is a heuristic, not a certified uncertainty interval.
  const lo = r * (1 - 32 * Number.EPSILON),
    hi = r * (1 + 32 * Number.EPSILON);
  let unique = 0,
    hits = 0,
    amb = 0,
    miss = 0,
    preview = [],
    rows = [],
    stride = Math.max(1, Math.ceil(m / 3500));
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0, k = 0; i < m; i++, k += 3) {
    let x = sites[k],
      y = sites[k + 1],
      z = sites[k + 2],
      p = hash(hashFloat(x), hashFloat(y), hashFloat(z)) & sm;
    for (;;) {
      if (left-- <= 0) return unknown('Лимит работы исчерпан');
      let id = seen[p];
      if (!id) break;
      let j = 3 * (id - 1);
      if (sites[j] === x && sites[j + 1] === y && sites[j + 2] === z) break;
      p = (p + 1) & sm;
    }
    if (seen[p]) continue;
    seen[p] = i + 1;
    unique++;
    [x, y, z].forEach((v, j) => {
      min[j] = Math.min(min[j], v);
      max[j] = Math.max(max[j], v);
    });
    let hit = false,
      borderline = false,
      nearest = Infinity,
      a = cell(x),
      b = cell(y),
      c = cell(z);
    neighbors: for (let u = a - 1; u <= a + 1; u++)
      for (let v = b - 1; v <= b + 1; v++)
        for (let t = c - 1; t <= c + 1; t++) {
          let slot = gridSlot(u, v, t);
          if (slot < 0) return unknown('Лимит работы исчерпан');
          for (let id = heads[slot]; id; id = next[id - 1]) {
            if (left-- <= 0) return unknown('Лимит работы исчерпан');
            let j = 3 * (id - 1),
              d = Math.hypot(scan[j] - x, scan[j + 1] - y, scan[j + 2] - z);
            if (d <= hi) nearest = Math.min(nearest, d);
            if (d < lo) {
              hit = true;
              if (!detail) break neighbors;
            }
            if (d <= hi) borderline = true;
          }
        }
    const kind = hit ? 'observed' : borderline ? 'boundary' : 'missing';
    if (hit) hits++;
    else if (borderline) amb++;
    else miss++;
    if ((unique - 1) % stride === 0) preview.push([x, y, z, kind]);
    if (detail)
      rows.push({ xyz: [x, y, z], status: kind, distance_mm: Number.isFinite(nearest) ? nearest : null });
  }
  return {
    status: amb ? 'UNKNOWN' : 'OK',
    reason: amb ? 'Есть точки на численной границе порога' : null,
    threshold_mm: r,
    unique_sites: unique,
    duplicate_sites: m - unique,
    detected: hits,
    missing: miss,
    borderline: amb,
    interval: [hits / unique, (hits + amb) / unique],
    fraction: amb ? null : hits / unique,
    numerical_review_band_mm: [lo, hi],
    cell_width_mm: w,
    work_units: budget - left,
    preview,
    minimum: min,
    maximum: max,
    ...(detail ? { rows } : {}),
  };
}
const scaledPoints = (pts, scale) => {
  if (![1, 10, 1000].includes(scale)) fail('Укажите единицы всех облаков');
  return Float64Array.from(pts, (v) => coord(v * scale));
};
// Proper rigid registration: fixed matched landmarks only, no fitted scale or reflection.
// Numerical conditioning guard and review margin are heuristic diagnostics, not certified uncertainty.
function parseLandmarks(buf) {
  checkBuffer(buf);
  if (buf.byteLength > 256 * 1024) fail('Файл реперов должен быть до 256 КБ');
  const rows = lines(dec.decode(buf).trim()),
    head = rows
      .shift()
      .split(',')
      .map((s) => s.trim().toLowerCase());
  if (head.join(',') !== 'id,set,sx,sy,sz,tx,ty,tz' || rows.length < 6 || rows.length > 200)
    fail('CSV реперов: id,set,sx,sy,sz,tx,ty,tz; 6–200 записей');
  const ids = new Set();
  return rows.map((line) => {
    const a = line.split(',').map((x) => x.trim());
    if (
      a.length !== 8 ||
      !/^[A-Za-z0-9_-]{1,48}$/.test(a[0]) ||
      ids.has(a[0]) ||
      !['fit', 'check'].includes(a[1])
    )
      fail('Некорректный или повторный ID репера, либо набор fit/check');
    ids.add(a[0]);
    const p = a.slice(2).map((s) => meshCoord(number(s)));
    return { id: a[0], set: a[1], s: p.slice(0, 3), t: p.slice(3) };
  });
}
function regJacobi(M) {
  const n = M.length,
    scale = Math.max(...M.flat().map(Math.abs));
  if (!(scale > 0 && Number.isFinite(scale))) fail('Вырожденная матрица регистрации');
  const A = M.map((r) => r.map((x) => x / scale)),
    V = A.map((r, i) => r.map((_, j) => +(i === j)));
  for (let step = 0; step <= 128; step++) {
    let p = 0,
      q = 1,
      off = 0;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++)
        if (Math.abs(A[i][j]) > off) {
          p = i;
          q = j;
          off = Math.abs(A[i][j]);
        }
    if (off <= 32 * Number.EPSILON) return { d: A.map((r, i) => r[i]), V };
    if (step === 128) fail('Численная итерация регистрации не сошлась');
    const b = A[p][q],
      delta = (A[q][q] - A[p][p]) / 2,
      u = delta === 0 ? 1 : b / (delta + Math.sign(delta) * Math.hypot(delta, b)),
      c = 1 / Math.hypot(1, u),
      s = u * c;
    A[p][p] -= u * b;
    A[q][q] += u * b;
    A[p][q] = A[q][p] = 0;
    for (let k = 0; k < n; k++) {
      if (k !== p && k !== q) {
        const x = A[k][p],
          y = A[k][q];
        A[k][p] = A[p][k] = c * x - s * y;
        A[k][q] = A[q][k] = s * x + c * y;
      }
      const x = V[k][p],
        y = V[k][q];
      V[k][p] = c * x - s * y;
      V[k][q] = s * x + c * y;
    }
  }
}
function fitLandmarks(rows, tol) {
  if (
    !Array.isArray(rows) ||
    rows.length > 200 ||
    rows.length < 6 ||
    !(Number.isFinite(tol) && tol >= 1e-6 && tol <= 1e6)
  )
    fail('Некорректные реперы или порог (1e-6…1e6 мм)');
  const ids = new Set(),
    point = (p) =>
      Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6);
  for (const r of rows) {
    if (
      !r ||
      typeof r.id !== 'string' ||
      ids.has(r.id) ||
      !['fit', 'check'].includes(r.set) ||
      !point(r.s) ||
      !point(r.t)
    )
      fail('Некорректные или повторные реперы');
    ids.add(r.id);
  }
  const f = rows.filter((r) => r.set === 'fit'),
    h = rows.filter((r) => r.set === 'check');
  if (f.length < 4 || h.length < 2) fail('Требуются минимум 4 расчётных и 2 проверочных репера');
  const norm = (v) => Math.hypot(...v),
    zero = () => Array.from({ length: 3 }, () => [0, 0, 0]);
  for (const k of ['s', 't'])
    for (let i = 0; i < rows.length; i++)
      for (let j = 0; j < i; j++)
        if (norm(sub(rows[i][k], rows[j][k])) <= 1e-6)
          fail('Совпадающие или слишком близкие реперы в одном кадре');
  function prepare(P) {
    const origin = P[0],
      n = P.length,
      mean = [0, 0, 0],
      offsets = P.map((p) => sub(p, origin));
    for (let v of offsets) for (let k = 0; k < 3; k++) mean[k] += v[k] / n;
    const center = (p) => sub(sub(p, origin), mean),
      pts = offsets.map((v) => sub(v, mean));
    let spread = 0;
    for (const p of pts) spread = Math.max(spread, ...p.map(Math.abs));
    if (!(spread > 0)) fail('Нулевой размах реперов');
    const U = pts.map((v) => v.map((x) => x / spread)),
      C = zero();
    for (let v of U) for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++) C[i][j] += (v[i] * v[j]) / n;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) C[j][i] = C[i][j];
    const { d } = regJacobi(C),
      ratio = Math.min(...d) / Math.max(...d);
    if (!(ratio > 1e-8)) fail('Расчётные реперы должны быть пространственно распределены, не в плоскости');
    return { origin, mean, center, U, ratio };
  }
  const X = prepare(f.map((r) => r.s)),
    Y = prepare(f.map((r) => r.t)),
    S = zero(),
    n = f.length;
  for (let k = 0; k < n; k++)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += (X.U[k][i] * Y.U[k][j]) / n;
  const [[a, b, c], [d, e, g], [i, j, k]] = S; // source-centered * target-centered^T
  const { d: evals, V } = regJacobi([
    [a + e + k, g - j, i - c, b - d],
    [g - j, a - e - k, b + d, c + i],
    [i - c, b + d, -a + e - k, g + j],
    [b - d, c + i, g + j, -a - e + k],
  ]);
  const [best, second] = [0, 1, 2, 3].sort((a, b) => evals[b] - evals[a]);
  if (!(evals[best] - evals[second] > 1e-8 * Math.max(...evals.map(Math.abs))))
    fail('Поворот не определяется однозначно');
  const Q = V.map((r) => r[best]),
    qn = norm(Q),
    [w, x, y, z] = Q.map((v) => v / qn);
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
  const rot = (p) => R.map((r) => dot(r, p)),
    det = dot(R[0], cross(R[1], R[2]));
  if (
    !(Math.abs(det - 1) < 1e-8) ||
    R.some((row, i) => R.some((b, j) => Math.abs(dot(row, b) - (i === j ? 1 : 0)) > 1e-8))
  )
    fail('Неустойчивая матрица поворота');
  const apply = (p) => {
    if (!point(p)) fail('Координаты скана при регистрации вне диапазона ±1 000 000 мм');
    const v = rot(X.center(p)).map((q, i) => Y.origin[i] + (Y.mean[i] + q));
    return v.map(meshCoord);
  };
  const calc = (rs) => {
    let values = rs.map((r) => ({ id: r.id, mm: norm(sub(rot(X.center(r.s)), Y.center(r.t))) }));
    return {
      count: values.length,
      rms: Math.sqrt(values.reduce((acc, r) => acc + r.mm * r.mm, 0) / values.length),
      max: Math.max(...values.map((r) => r.mm)),
      values,
    };
  };
  const fit = calc(f),
    check = calc(h),
    largest = Math.max(fit.max, check.max);
  let maxCoord = 1;
  for (const r of rows)
    for (const p of [r.s, r.t]) for (const x of p) maxCoord = Math.max(maxCoord, Math.abs(x));
  const review = Math.max(1e-8, 256 * Number.EPSILON * maxCoord),
    status = largest > tol + review ? 'FAIL' : largest < tol - review ? 'OK' : 'UNKNOWN';
  // t for report; centered calculation used for all points to limit cancellation.
  const T = rot(X.center([0, 0, 0])).map((q, i) => Y.origin[i] + (Y.mean[i] + q));
  const report = {
    method: 'proper_rigid_horn_landmarks',
    status,
    fit,
    check,
    threshold_mm: tol,
    numerical_review_mm: review,
    rotation: R,
    translation_mm: T,
    determinant: det,
    fit_condition_ratio: [X.ratio, Y.ratio],
    scale_fitted: false,
    independence: 'declared_not_verified',
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
  return { report, apply };
}
function transformScan(pts, scale, apply) {
  if (![1, 10, 1000].includes(scale)) fail('Укажите единицы скана');
  const out = new Float64Array(pts.length);
  for (let i = 0; i < pts.length; i += 3) {
    let p = apply([pts[i] * scale, pts[i + 1] * scale, pts[i + 2] * scale]);
    out.set(p, i);
  }
  return out;
}
const demoRows = () =>
  [
    [0, 0, 0],
    [10, 0, 0],
    [0, 10, 0],
    [0, 0, 10],
    [5, 5, 5],
    [10, 5, 2],
  ].map((p, i) => ({
    id: (i < 4 ? 'F' : 'C') + (i + 1),
    set: i < 4 ? 'fit' : 'check',
    s: p,
    t: [10 - p[1], 20 + p[0], 30 + p[2]],
  }));
function registeredDemo() {
  const rows = demoRows(),
    reg = fitLandmarks(rows, 0.1),
    p = [],
    sites = [];
  for (let x = 10; x <= 30; x++)
    for (let y = 20; y <= 40; y++) {
      sites.push(x, y, 30);
      p.push(y - 20, 10 - x, 0.1);
    }
  let transformed = transformScan(new Float64Array(p), 1, reg.apply),
    mesh = [
      [10, 20, 30, 30, 20, 30, 30, 40, 30],
      [10, 20, 30, 30, 40, 30, 10, 40, 30],
    ],
    r = analyze(transformed, mesh, 1, 1, 0.15);
  r.site_coverage = scanCoverage(transformed, new Float64Array(sites), 0.15);
  r.registration = reg.report;
  r.source = { type: 'synthetic', registration_demo: true };
  return r;
}

// Expert points are defined on actual STL facets in mm; selection never uses residuals.
function pickProjectedTriangle(projected, x, y) {
  let best = null,
    depth = -Infinity;
  for (let i = 0; i < projected.length; i++) {
    const [a, b, c] = projected[i],
      u = b[0] - a[0],
      v = b[1] - a[1],
      s = c[0] - a[0],
      t = c[1] - a[1],
      det = u * t - v * s;
    if (Math.abs(det) < 1e-10) continue;
    const dx = x - a[0],
      dy = y - a[1],
      wb = (dx * t - dy * s) / det,
      wc = (u * dy - v * dx) / det,
      wa = 1 - wb - wc;
    if (Math.min(wa, wb, wc) < -1e-10) continue;
    const weights = [wa, wb, wc].map((q) => Math.max(0, q)),
      sum = weights.reduce((a, b) => a + b, 0);
    for (let j = 0; j < 3; j++) weights[j] /= sum;
    const z = weights[0] * a[2] + weights[1] * b[2] + weights[2] * c[2];
    if (z > depth) {
      depth = z;
      best = { index: i, weights };
    }
  }
  return best;
}
function automaticControlPoints(mesh, count) {
  if (
    !Number.isInteger(count) ||
    count < 10 ||
    count > 1000 ||
    !Array.isArray(mesh) ||
    !mesh.length ||
    mesh.length > MAX_TRI
  )
    fail('Автоматически: 10–1000 точек на STL');
  let total = 0,
    cum = [];
  for (const a of mesh) {
    const ab = [a[3] - a[0], a[4] - a[1], a[5] - a[2]],
      ac = [a[6] - a[0], a[7] - a[1], a[8] - a[2]],
      area =
        0.5 *
        Math.hypot(
          ab[1] * ac[2] - ab[2] * ac[1],
          ab[2] * ac[0] - ab[0] * ac[2],
          ab[0] * ac[1] - ab[1] * ac[0]
        );
    if (!(area > 0 && Number.isFinite(area))) fail('Нулевая/некорректная площадь грани');
    total += area;
    cum.push(total);
  }
  let out = [],
    idx = 0;
  for (let i = 0; i < count; i++) {
    const pos = ((i + 0.5) * total) / count;
    while (idx < cum.length - 1 && cum[idx] < pos) idx++;
    const f = ((i + 0.5) * 0.6180339887498949) % 1,
      g = ((i + 0.5) * 0.7548776662466927) % 1,
      h = Math.sqrt(f);
    out.push({ facet: idx, weights: [1 - h, h * (1 - g), h * g] });
  }
  return out;
}
function validateControlPicks(mesh, picks, max = 1000) {
  if (!Array.isArray(picks) || !picks.length || picks.length > max)
    fail('Назначьте от 1 до ' + max + ' точек на поверхности CAD');
  let sites = [],
    seen = new Set(),
    details = [];
  for (const p of picks) {
    if (
      !p ||
      !Number.isInteger(p.facet) ||
      p.facet < 0 ||
      p.facet >= mesh.length ||
      !Array.isArray(p.weights) ||
      p.weights.length !== 3 ||
      p.weights.some((w) => !Number.isFinite(w) || w < 0 || w > 1) ||
      Math.abs(p.weights.reduce((a, b) => a + b, 0) - 1) > 1e-9
    )
      fail('Контрольная точка должна находиться на выбранной грани');
    let a = mesh[p.facet],
      w = p.weights,
      s = w.reduce((x, y) => x + y, 0),
      point = [0, 1, 2].map((j) => (w[0] * a[j] + w[1] * a[j + 3] + w[2] * a[j + 6]) / s);
    point.forEach(meshCoord);
    let key = point.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    sites.push(...point);
    details.push({ facet: p.facet, weights: w, point });
  }
  return { sites: new Float64Array(sites), details };
}
function expertDemoGeometry(v) {
  let p = [],
    mesh,
    scale = 1;
  if (v.large) {
    mesh = [];
    for (let i = 0; i < 50; i++)
      for (let j = 0; j < 50; j++)
        mesh.push([i, j, 0, i + 1, j, 0, i + 1, j + 1, 0], [i, j, 0, i + 1, j + 1, 0, i, j + 1, 0]);
    let s = 8721,
      rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
    for (let i = 0; i < 20000; i++) p.push(rand() * 50, rand() * 50, rand() * 0.4 - 0.2);
  } else if (v.registered) {
    mesh = [
      [10, 20, 30, 30, 20, 30, 30, 40, 30],
      [10, 20, 30, 30, 40, 30, 10, 40, 30],
    ];
    for (let x = 10; x <= 30; x++) for (let y = 20; y <= 40; y++) p.push(x, y, 30.1);
  } else {
    mesh = [
      [0, 0, 0, 40, 0, 0, 40, 20, 0],
      [0, 0, 0, 40, 20, 0, 0, 20, 0],
    ];
    for (let x = 0; x <= 40; x++)
      for (let y = 0; y <= 20; y++) {
        if (v.masked && x > 10 && x < 30 && y > 5 && y < 15) continue;
        p.push(x, y, 0.1);
      }
  }
  return { scan: new Float64Array(p), mesh };
}
// Prepare a reference model without reading any participant scan. This is not a measurement.
async function prepareCAD(v) {
  if (!v.mesh || ![1, 10, 1000].includes(v.meshScale))
    fail('Для подготовки задания выберите STL и его единицы');
  const raw = parseSTL(v.mesh, v.meshScale),
    mesh = raw.map((t) => t.map((x) => meshCoord(x * v.meshScale))),
    min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  let invalid = 0;
  for (const t of mesh) {
    try {
      triangle(t);
    } catch {
      invalid++;
    }
    for (let j = 0; j < 9; j++) {
      let i = j % 3;
      min[i] = Math.min(min[i], t[j]);
      max[i] = Math.max(max[i], t[j]);
    }
  }
  const stride = Math.max(1, Math.ceil(mesh.length / 5000)),
    indices = mesh.map((_, i) => i).filter((i) => i % stride === 0);
  const cfg = v.expert;
  if (cfg) {
    if (invalid)
      fail('Геометрия STL содержит вырожденные или плохо обусловленные грани; назначение точек недоступно');
    if (!['auto', 'manual'].includes(cfg.mode) || !(cfg.radius >= 1e-9 && cfg.radius <= 1e9))
      fail('Выберите режим и положительный радиус');
    const picks = cfg.mode === 'auto' ? automaticControlPoints(mesh, cfg.count) : cfg.picks,
      { details } = validateControlPicks(mesh, picks, cfg.mode === 'manual' ? 100 : 1000);
    return {
      mode: cfg.mode,
      cad_only: true,
      unique_sites: details.length,
      rows: details.map((d, i) => ({
        id: i + 1,
        xyz: d.point,
        facet: d.facet,
        weights: d.weights,
        status: 'planned',
        distance_mm: null,
      })),
      threshold_mm: cfg.radius,
      status: 'PLANNED',
      physical_accuracy: 'UNKNOWN',
      competence: 'UNKNOWN',
      independence: 'CAD-derived planned sites; not measured',
    };
  }
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', v.mesh)), (x) =>
    x.toString(16).padStart(2, '0')
  ).join('');
  return {
    schema: 'reverse-lab-cad-preparation-1',
    cad_only: true,
    cad: raw.cad,
    mesh_triangles: mesh.length,
    mesh_topology: diagnoseSTL(raw),
    mesh_invalid_for_distance: invalid,
    mesh_preview: indices.map((i) => mesh[i]),
    mesh_preview_indices: indices,
    preview: [],
    minimum: min,
    maximum: max,
    span: max.map((x, i) => x - min[i]),
    units: 'мм',
    point_count: null,
    duplicate_count: null,
    comparison: null,
    site_coverage: null,
    registration: null,
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
    source: {
      type: 'cad_preparation',
      mesh_sha256: sha,
      mesh_mm_per_unit: v.meshScale,
      scan_sha256: null,
      reference_sha256: null,
      geometry_comparison_blocked: true,
    },
  };
}
function checkRegistrationChoice(v) {
  if ([v.registration, v.aligned, v.icp, v.datums, v.prepareDatums].filter(Boolean).length > 1) fail('Выберите один способ совмещения');
  if (v.icp && (!v.mesh || ![1, 10, 1000].includes(v.meshScale) || !(v.tol > 0 && Number.isFinite(v.tol))))
    fail('Для ICP нужны эталон, единицы и порог');
}
async function analyzeExpertPoints(v) {
  let scan,
    mesh,
    scale = v.scale;
  if (v.demo) {
    ({ scan, mesh } = expertDemoGeometry(v));
  } else {
    if (!v.mesh || (!v.aligned && !v.registration && !v.icp) || !scale || !v.meshScale)
      fail('Для контрольных точек нужен совмещённый скан и CAD');
    checkRegistrationChoice(v);
    scan = parseScan(v.scan, v.scanName);
    mesh = parseSTL(v.mesh, v.meshScale).map((t) => t.map((x) => meshCoord(x * v.meshScale)));
    for (const t of mesh) triangle(t);
    if (v.registration || v.icp) {
      const reg = v.icp
        ? fitICP(scan, mesh, scale, 1, v.tol)
        : fitLandmarks(parseLandmarks(v.registration), v.regTol);
      if (reg.report.status !== 'OK') fail('Совмещение не подтверждено');
      scan = transformScan(scan, scale, reg.apply);
      scale = 1;
    }
    scan = scaledPoints(scan, scale);
  }
  const cfg = v.expert;
  if (!cfg || !['auto', 'manual'].includes(cfg.mode) || !(cfg.radius >= 1e-9 && cfg.radius <= 1e9))
    fail('Выберите режим и положительный радиус');
  const picks = cfg.mode === 'auto' ? automaticControlPoints(mesh, cfg.count) : cfg.picks;
  const { sites, details } = validateControlPicks(mesh, picks, cfg.mode === 'manual' ? 100 : 1000);
  const cv = scanCoverage(scan, sites, cfg.radius, 30_000_000, true);
  if (cv.unique_sites == null) return { mode: cfg.mode, ...cv, rows: [], independence: 'not_verified' };
  return {
    mode: cfg.mode,
    ...cv,
    rows: cv.rows.map((r, i) => ({ ...r, id: i + 1, facet: details[i].facet, weights: details[i].weights })),
    independence: 'CAD-derived; manual expert selection declared, independence not verified',
    selection:
      cfg.mode === 'auto'
        ? 'deterministic area-stratified sampling of full STL'
        : 'expert selected visible displayed facets',
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
  };
}

async function analyzeSubmission(v) {
  if ((v.datums || v.prepareDatums) && (v.cadOnly || v.expert || v.demo || v.surfaceDemo || !v.mesh || !/\.(stl|step|stp)$/i.test(v.scanName ?? '')))
    fail('Базирование требует две поверхности STL или STEP.');
  if (v.cadOnly) return prepareCAD(v);
  if (v.surfaceDemo) return surfaceDemo();
  if (/\.(stl|step|stp)$/i.test(v.scanName ?? '')) {
    if (v.expert) fail('Для STL-сетки физическая наблюдаемость контрольных точек не рассчитывается');
    return analyzeSurfaceSubmission(v);
  }
  if (v.expert) return analyzeExpertPoints(v);
  const sha = async (buf) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (x) =>
      x.toString(16).padStart(2, '0')
    ).join('');
  if (v.demo) {
    if (v.registered) return registeredDemo();
    let r = v.large ? largeDemo() : demo(v.masked);
    r.source = { type: 'synthetic', masked: !!v.masked, large: !!v.large };
    return r;
  }
  if ((v.mesh || v.ref) && v.aligned !== true && !v.registration && !v.icp)
    fail('Подтвердите совмещение координатных систем');
  checkRegistrationChoice(v);
  let scan = parseScan(v.scan, v.scanName),
    reg = null,
    calcScan = scan,
    scale = v.scale,
    blocked = false;
  const mesh = v.mesh ? parseSTL(v.mesh, v.meshScale) : null;
  if (v.registration || v.icp) {
    if (![1, 10, 1000].includes(scale)) fail('Укажите единицы скана');
    reg = v.icp
      ? fitICP(scan, mesh, scale, v.meshScale, v.tol)
      : fitLandmarks(parseLandmarks(v.registration), v.regTol);
    blocked = reg.report.status !== 'OK';
    if (!blocked) {
      calcScan = transformScan(scan, scale, reg.apply);
      scale = 1;
    }
  }
  let r = analyze(calcScan, blocked ? null : mesh, scale, v.meshScale, v.tol);
  if (mesh) {
    r.mesh_topology = diagnoseSTL(mesh);
    r.cad = mesh.cad;
    if (!blocked)
      r.measurements = measureFeatures(
        null,
        mesh.map((t) => t.map((x) => x * v.meshScale)),
        v.tol,
        r.span
      );
  }
  if (v.ref && !blocked) {
    let sites = parseScan(v.ref, v.refName);
    r.site_coverage = scanCoverage(scaledPoints(calcScan, scale), scaledPoints(sites, v.refScale), v.radius);
  }
  if (reg) r.registration = reg.report;
  r.source = {
    type: 'user_file',
    scan_sha256: await sha(v.scan),
    mesh_sha256: v.mesh ? await sha(v.mesh) : null,
    reference_sha256: v.ref ? await sha(v.ref) : null,
    registration_sha256: v.registration ? await sha(v.registration) : null,
    scan_mm_per_unit: v.scale,
    mesh_mm_per_unit: v.mesh ? v.meshScale : null,
    reference_mm_per_unit: v.ref ? v.refScale : null,
    reference_independence: 'not_verified',
    prealignment_status: v.icp
      ? blocked
        ? 'icp_blocked'
        : 'icp_requires_review'
      : reg
        ? blocked
          ? 'landmark_diagnostic_blocked'
          : 'landmark_diagnostic_within_threshold'
        : v.mesh || v.ref
          ? 'declared_by_user_not_verified'
          : 'not_required',
    geometry_comparison_blocked: blocked,
  };
  if (
    r.source.scan_sha256 === '1f0c2d90c0a03424706bb0f2709cf90a504363c3ef62f7225c0e16edcc2d8c0b' &&
    r.source.mesh_sha256 === 'bc0881ba4d7fe0e907d6476b3dcab133e74f12261f5c564e17d94f675b9c685c' &&
    v.scale === 1 &&
    v.meshScale === 1 &&
    !v.registration &&
    !v.icp
  ) {
    r.source.type = 'public_benchmark';
    r.source.dataset = 'T-LESS, object 19';
    r.source.dataset_url = 'https://cmp.felk.cvut.cz/t-less/';
    r.source.license = 'CC BY 4.0';
    r.source.scan_representation =
      'all vertices of reconstructed Primesense RGB-D mesh, not raw range points';
    r.source.prealignment_status = 'published model frames; physical registration not verified';
  }
  if (
    r.source.scan_sha256 === 'f3a8d6ba55236d40588d953a278bc282a0f2e5aa4f4300072f6e07f5835ab2ef' &&
    r.source.mesh_sha256 === 'e45c2016ce9b3cc923398164f916414ca7262b2e713ff1ca1cf5d4a895c5923a' &&
    v.scale === 1 &&
    v.meshScale === 1 &&
    !v.registration &&
    !v.icp
  ) {
    r.source.type = 'public_benchmark';
    r.source.dataset = 'GigaBot N46 v1';
    r.source.dataset_url = 'https://researchdata.tuwien.ac.at/records/7qe6e-wmw04';
    r.source.license = 'CC BY 4.0';
    r.source.scan_representation =
      'real stereo depth points, finite and fixed crop, no distance-based removal';
    r.source.prealignment_status =
      'publisher estimated T_camera_object inverted; physical accuracy not verified';
    if (
      r.source.reference_sha256 === 'f224d7fd990404856e8dcc10342c2e2cbdbafb785e0d66489e114d226e42ff22' &&
      v.refScale === 1
    )
      r.source.reference_independence =
        'CAD triangle centroids; not independent measurements; unequal face areas';
  }
  return r;
}

// Config is data only. No executable expressions, weights must add to 100.
// All numerical criteria use stated diagnostics, not physical conformity.
// Only this frozen sampled diagnostic algorithm is admissible for STL scoring.
const SURFACE_METHOD = 'bidirectional-surface-sampling-v1',
  SURFACE_COUNT = 4096;
const surfaceMetric = {};
for (const [direction, path, title] of [
  ['forward', 'source_to_reference', 'Работа → эталон'],
  ['reverse', 'reference_to_source', 'Эталон → работа'],
]) {
  for (const [suffix, field, label] of [
    ['rms', 'rms', 'RMS'],
    ['p95', 'p95', 'P95'],
    ['max_sampled', 'max', 'Максимум выборки'],
    ['within', 'within', 'Доля выборки в пороге'],
  ]) {
    const percent = field === 'within';
    surfaceMetric['surface_' + direction + '_' + suffix] = {
      label: 'STL · ' + title + ' · ' + label + ', ' + (percent ? '%' : 'мм'),
      op: percent ? 'min' : 'max',
      unit: percent ? '%' : 'мм',
      min: 0,
      ...(percent ? { max: 100, setting: 'distance_threshold_mm' } : {}),
      surface: true,
      path,
      field,
    };
  }
}
const criteriaMetrics = {
  rms: { label: 'RMS расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },
  p95: { label: 'P95 расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },
  max: { label: 'Максимум расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },
  within: {
    label: 'Доля скана в пороге, %',
    op: 'min',
    unit: '%',
    min: 0,
    max: 100,
    setting: 'distance_threshold_mm',
  },
  point_count: { label: 'Количество измеренных точек', op: 'min', unit: 'шт.', min: 0 },
  duplicates: { label: 'Количество повторных точек', op: 'max', unit: 'шт.', min: 0 },
  registration: { label: 'Максимальный контрольный остаток реперов, мм', op: 'max', unit: 'мм', min: 0 },
  coverage: {
    label: 'Наблюдаемость загруженных эталонных точек, %',
    op: 'min',
    unit: '%',
    min: 0,
    max: 100,
    setting: 'radius_mm',
    reference: true,
  },
  ...surfaceMetric,
};
function getCriteriaMetrics() {
  return criteriaMetrics;
}
const MAX_SURFACE_SITES = 1000;
function checkSiteRadius(radius) {
  if (!Number.isFinite(radius) || radius < 1e-9 || radius > 1e9)
    fail('Укажите радиус привязки точек к CAD от 1e-9 до 1e9 мм');
}
function normalizeSurfaceSites(s) {
  if (
    !exactKeys(s, ['reference_sha256', 'reference_mm_per_unit', 'radius_mm']) ||
    typeof s.reference_sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(s.reference_sha256) ||
    ![1, 10, 1000].includes(s.reference_mm_per_unit)
  )
    fail('Для контрольных точек STL требуются SHA-256 файла, единицы и радиус');
  checkSiteRadius(s.radius_mm);
  return {
    reference_sha256: s.reference_sha256,
    reference_mm_per_unit: s.reference_mm_per_unit,
    radius_mm: s.radius_mm,
  };
}
function normalizeCriteria(c) {
  if (
    !c ||
    typeof c !== 'object' ||
    c.schema !== 'reverse-lab-rubric-1' ||
    typeof c.name !== 'string' ||
    !c.name.trim() ||
    c.name.length > 120 ||
    !Array.isArray(c.rules) ||
    c.rules.length < 1 ||
    c.rules.length > 20
  )
    fail('Некорректное задание: 1–20 критериев и название');
  const ids = new Set(),
    rules = c.rules.map((r, i) => {
      if (
        !r ||
        typeof r.metric !== 'string' ||
        !Object.hasOwn(criteriaMetrics, r.metric) ||
        typeof r.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,40}$/.test(r.id) ||
        ids.has(r.id) ||
        typeof r.label !== 'string' ||
        !r.label.trim() ||
        r.label.length > 120 ||
        !Number.isFinite(r.weight) ||
        !Number.isInteger(r.weight) ||
        r.weight < 1 ||
        r.weight > 100 ||
        typeof r.critical !== 'boolean' ||
        !Number.isFinite(r.limit)
      )
        fail('Некорректный критерий ' + (i + 1));
      ids.add(r.id);
      const spec = criteriaMetrics[r.metric];
      if (r.limit < spec.min || r.limit > (spec.max ?? 1e12)) fail('Недопустимый порог критерия ' + (i + 1));
      const result = {
        id: r.id,
        label: r.label.trim(),
        metric: r.metric,
        limit: r.limit,
        weight: r.weight,
        critical: r.critical,
      };
      if (spec.setting) {
        if (!Number.isFinite(r[spec.setting]) || r[spec.setting] <= 0 || r[spec.setting] > 1e9)
          fail('Укажите радиус/порог для критерия ' + (i + 1));
        result[spec.setting] = r[spec.setting];
      }
      if (spec.surface) {
        if (r.surface_method !== SURFACE_METHOD || r.surface_samples !== SURFACE_COUNT)
          fail('Критерий STL требует фиксированный метод и 4096 выборок на направление');
        result.surface_method = SURFACE_METHOD;
        result.surface_samples = SURFACE_COUNT;
      }
      if (spec.reference) {
        if (typeof r.reference_sha256 !== 'string' || !/^([a-f0-9]{64})$/.test(r.reference_sha256))
          fail('Для наблюдаемости требуется SHA-256 заранее выбранного эталона');
        result.reference_sha256 = r.reference_sha256;
        if (![1, 10, 1000].includes(r.reference_mm_per_unit)) fail('Укажите единицы контрольного эталона');
        result.reference_mm_per_unit = r.reference_mm_per_unit;
      }
      return result;
    });
  if (rules.reduce((a, r) => a + r.weight, 0) !== 100) fail('Сумма весов должна быть ровно 100');
  let mesh_sha256 = c.mesh_sha256 ?? null;
  if (mesh_sha256 !== null && (typeof mesh_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(mesh_sha256)))
    fail('Неверный SHA-256 эталонного STL');
  if (
    rules.some(
      (r) => ['rms', 'p95', 'max', 'within'].includes(r.metric) || criteriaMetrics[r.metric].surface
    ) &&
    (!mesh_sha256 || ![1, 10, 1000].includes(c.mesh_mm_per_unit))
  )
    fail('Для критериев сравнения требуется привязка к эталонному STL и его единицам');
  const mesh_mm_per_unit = mesh_sha256 ? c.mesh_mm_per_unit : null;
  if (mesh_sha256 && ![1, 10, 1000].includes(mesh_mm_per_unit)) fail('Неверные единицы эталонного STL');
  const refs = rules.filter((r) => r.metric === 'coverage');
  const result = { schema: c.schema, name: c.name.trim(), mesh_sha256, mesh_mm_per_unit, rules };
  // Leave the canonical JSON of every pre-existing rubric untouched.
  if (Object.hasOwn(c, 'surface_sites')) {
    if (!rules.some((r) => criteriaMetrics[r.metric].surface))
      fail('Для привязки контрольных точек STL добавьте критерий сравнения поверхностей');
    result.surface_sites = normalizeSurfaceSites(c.surface_sites);
    refs.push(result.surface_sites);
  }
  if (
    refs.some(
      (r) =>
        r.reference_sha256 !== refs[0].reference_sha256 ||
        r.reference_mm_per_unit !== refs[0].reference_mm_per_unit
    )
  )
    fail('Один контрольный файл и его единицы на задание');
  return result;
}
async function criteriaFingerprint(config) {
  const c = normalizeCriteria(config);
  const b = new TextEncoder().encode(JSON.stringify(c));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) =>
    x.toString(16).padStart(2, '0')
  ).join('');
}
// This matches input provenance only. It never grants or removes rubric points.
function surfaceSiteBinding(binding, report, sourceOK) {
  if (!binding) return {};
  const s = report?.source,
    sites = report?.surface_comparison?.control_sites;
  const status = (code, reason) => ({ surface_sites_status: code, surface_sites_reason: reason });
  if (
    report?.scan_representation !== 'stl_sampled_surface' ||
    !sourceOK ||
    s?.geometry_comparison_blocked !== false
  )
    return status(
      'NOT_EVALUATED',
      'Для проверки привязанных точек нужны совмещённые STL работы и заданного эталона.'
    );
  if (!s.reference_sha256)
    return status('MISSING', 'В задании есть контрольные точки. Файл точек не загружен.');
  if (s.reference_sha256 !== binding.reference_sha256)
    return status('FILE_MISMATCH', 'Загружен другой файл контрольных точек STL.');
  if (s.reference_mm_per_unit !== binding.reference_mm_per_unit)
    return status('UNIT_MISMATCH', 'Единицы контрольных точек STL отличаются от задания.');
  if (
    s.reference_sites_status !== 'POINT_DISTANCES_ONLY' ||
    !sites?.count ||
    sites.rows?.length !== sites.count
  )
    return status('NOT_EVALUATED', 'Расстояния до поверхностей в контрольных точках не рассчитаны.');
  if (sites.reference_radius_mm !== binding.radius_mm)
    return status('RADIUS_MISMATCH', 'Радиус привязки точек к CAD отличается от задания.');
  const { count, within, outside, off_reference, threshold_mm, reference_radius_mm } = sites;
  return {
    ...status('MATCH', 'Файл контрольных точек, единицы и радиус привязки к CAD совпадают с заданием.'),
    surface_sites_summary: {
      count,
      within,
      outside,
      off_reference,
      threshold_mm,
      reference_radius_mm,
      contributes_to_score: false,
    },
  };
}
function evaluateCriteria(config, report) {
  if (report?.cad_only) fail('Подготовка CAD не оценивает работу участника');
  const c = normalizeCriteria(config),
    rows = [];
  let min = 0,
    max = 0,
    criticalFail = false,
    criticalUnknown = false,
    unknown = 0;
  const sourceOK =
    !c.mesh_sha256 ||
    (report?.source?.mesh_sha256 === c.mesh_sha256 &&
      report?.source?.mesh_mm_per_unit === c.mesh_mm_per_unit);
  for (const rule of c.rules) {
    const k = rule.metric,
      spec = criteriaMetrics[k];
    let lo = null,
      hi = null,
      reason = 'Нет необходимых данных';
    if (report?.registration?.method === 'rigid_icp' && report.source?.geometry_comparison_blocked)
      reason = 'Автоматическое совмещение не подтверждено';
    else if (spec.surface) {
      const sc = report?.surface_comparison,
        v = sc?.[spec.path];
      if (
        report?.scan_representation !== 'stl_sampled_surface' ||
        report?.schema !== 'reverse-lab-surface-comparison-1'
      )
        reason = 'Критерий требует сравнения двух сеток STL';
      else if (!sourceOK) reason = 'Эталон STL или его единицы не соответствуют заданию';
      else if (
        report.source?.geometry_comparison_blocked !== false ||
        ![1, 10, 1000].includes(report.source?.scan_mm_per_unit) ||
        !report.source?.scan_sha256 ||
        !/^[a-f0-9]{64}$/.test(report.source.scan_sha256)
      )
        reason = 'Совмещение или единицы STL не подтверждены';
      else if (
        sc?.method_id !== rule.surface_method ||
        sc?.sample_count_per_direction !== rule.surface_samples ||
        report.sample_count !== rule.surface_samples ||
        sc?.source_sampling?.count !== rule.surface_samples ||
        sc?.reference_sampling?.count !== rule.surface_samples
      )
        reason = 'Метод или число выборок не совпадает с заданием';
      else if (!v || v.method !== 'bounded_triangle_bvh' || v.numerical_certification !== 'not_verified')
        reason = 'Нет диагностического результата для этого направления';
      else if (k.endsWith('_within') && v.threshold_mm !== rule.distance_threshold_mm)
        reason = 'Порог сравнения не совпадает с заданием';
      else if (
        Number.isFinite(v[spec.field]) &&
        v[spec.field] >= 0 &&
        (spec.field !== 'within' || v[spec.field] <= 1)
      )
        lo = hi = spec.field === 'within' ? 100 * v[spec.field] : v[spec.field];
    } else if (report?.scan_representation === 'stl_sampled_surface')
      reason = 'Это сеточная выборка STL, а не измеренное облако; выберите критерий STL';
    else if (k === 'point_count' && Number.isFinite(report?.point_count)) lo = hi = report.point_count;
    else if (k === 'duplicates' && Number.isFinite(report?.duplicate_count)) lo = hi = report.duplicate_count;
    else if (k === 'registration' && Number.isFinite(report?.registration?.check?.max))
      lo = hi = report.registration.check.max;
    else if (['rms', 'p95', 'max', 'within'].includes(k)) {
      const v = report?.comparison;
      if (!sourceOK) reason = 'Эталон STL не соответствует зафиксированному SHA-256';
      else if (v && k === 'within' && v.threshold_mm !== rule.distance_threshold_mm)
        reason = 'Порог сравнения не совпадает с заданием';
      else if (v && Number.isFinite(v[k])) lo = hi = k === 'within' ? 100 * v[k] : v[k];
    } else if (k === 'coverage') {
      const v = report?.site_coverage;
      if (
        report?.source?.reference_sha256 !== rule.reference_sha256 ||
        report?.source?.reference_mm_per_unit !== rule.reference_mm_per_unit
      )
        reason = 'Контрольный набор не совпадает с заданием';
      else if (v?.threshold_mm !== rule.radius_mm) reason = 'Радиус не совпадает с заданием';
      else if (v?.interval && v.unique_sites != null && v.interval.every(Number.isFinite)) {
        lo = v.interval[0] * 100;
        hi = v.interval[1] * 100;
      }
    }
    let status = 'UNKNOWN';
    if (lo !== null) {
      if (spec.op === 'max') {
        if (hi <= rule.limit) status = 'PASS';
        else if (lo > rule.limit) status = 'FAIL';
      } else {
        if (lo >= rule.limit) status = 'PASS';
        else if (hi < rule.limit) status = 'FAIL';
      }
      reason =
        status === 'UNKNOWN'
          ? 'Интервал пересекает границу критерия'
          : status === 'PASS'
            ? 'Выполнено по выбранной метрике'
            : 'Порог не выполнен по выбранной метрике';
    }
    if (status === 'PASS') {
      min += rule.weight;
      max += rule.weight;
    } else if (status === 'UNKNOWN') {
      max += rule.weight;
      unknown++;
    }
    if (rule.critical && status === 'FAIL') criticalFail = true;
    if (rule.critical && status === 'UNKNOWN') criticalUnknown = true;
    rows.push({
      ...rule,
      op: spec.op,
      unit: spec.unit,
      status,
      interval: lo === null ? null : [lo, hi],
      reason,
      points: status === 'PASS' ? [rule.weight, rule.weight] : status === 'FAIL' ? [0, 0] : [0, rule.weight],
    });
  }
  return {
    schema: 'reverse-lab-rubric-report-1',
    rubric: c,
    ...surfaceSiteBinding(c.surface_sites, report, sourceOK),
    score_interval: [min, max],
    score: unknown ? null : min,
    unknown,
    critical_fail: criticalFail,
    critical_unknown: criticalUnknown,
    registration_review: ['rigid_icp','datum_planes'].includes(report?.registration?.method),
    disposition: criticalFail
      ? 'CRITICAL_FAIL'
      : criticalUnknown ||
          unknown ||
          report?.registration?.method === 'rigid_icp' ||
          report?.scan_representation === 'stl_sampled_surface'
        ? 'REVIEW_REQUIRED'
        : 'DIAGNOSTIC_COMPLETE',
    rows,
    physical_accuracy: 'UNKNOWN',
    competence: 'UNKNOWN',
    ...(report?.scan_representation === 'stl_sampled_surface'
      ? { critical_region_evidence: 'NOT_EVALUATED', final_conformity: 'UNKNOWN' }
      : {}),
    note:
      'Диагностическая проверка критериев задания; не официальный итог конкурса. Независимость, подлинность и момент фиксации задания требуют организационного контроля.' +
      (report?.scan_representation === 'stl_sampled_surface'
        ? ' Баллы выборок не доказывают соответствие критических участков; их нужно отдельно проверить.'
        : ''),
  };
}

// Portable, self-contained expert assignment. No participant data is admitted.
const PACKAGE_LIMIT = 16 * 1024 * 1024,
  PACKAGE_STL_LIMIT = 8 * 1024 * 1024,
  PACKAGE_REF_LIMIT = 2 * 1024 * 1024;
function exactKeys(o, keys) {
  return (
    !!o &&
    typeof o === 'object' &&
    !Array.isArray(o) &&
    Object.keys(o).length === keys.length &&
    keys.every((k) => Object.hasOwn(o, k))
  );
}
async function packageHash(buffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), (x) =>
    x.toString(16).padStart(2, '0')
  ).join('');
}
function packageEncode(buffer) {
  const bytes = new Uint8Array(buffer);
  let chunks = [];
  for (let i = 0; i < bytes.length; i += 16384)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}
function packageDecode(data, limit) {
  if (
    typeof data !== 'string' ||
    !data.length ||
    data.length % 4 ||
    data.length > 4 * Math.ceil(limit / 3) ||
    /[^A-Za-z0-9+/=]/.test(data)
  )
    fail('Некорректный или слишком большой файл в пакете');
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  if (data.slice(0, data.length - pad).includes('=') || (data.length / 4) * 3 - pad > limit)
    fail('Некорректный размер файла в пакете');
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  if (packageEncode(bytes.buffer) !== data) fail('Неканоническая кодировка файла в пакете');
  return bytes.buffer;
}
function packageSpec(config) {
  const ref = config.surface_sites ?? config.rules.find((r) => r.metric === 'coverage');
  return {
    mesh: config.mesh_sha256
      ? { hash: config.mesh_sha256, scale: config.mesh_mm_per_unit, limit: PACKAGE_STL_LIMIT }
      : null,
    ref: ref
      ? { hash: ref.reference_sha256, scale: ref.reference_mm_per_unit, limit: PACKAGE_REF_LIMIT }
      : null,
  };
}
function verifyPackageGeometry(buffer, name, scale, kind, siteBinding) {
  if (kind === 'mesh') {
    if (isStepBuffer(buffer) !== (name === 'reference.step'))
      fail('Формат эталона не совпадает с содержимым');
    for (const t of parseSTL(buffer, scale)) {
      const mm = t.map((x) => x * scale);
      if (mm.some((x) => Math.abs(x) > 1e6)) fail('Координаты STL вне диапазона');
      triangle(mm);
    }
  } else {
    const p = parseScan(buffer, name);
    if (siteBinding) checkSiteCount(p);
    for (const x of p) if (Math.abs(x * scale) > 1e6) fail('Координаты контрольных точек вне диапазона');
  }
}
async function makeAssignmentPackage(config, sha, files) {
  const c = normalizeCriteria(config);
  if ((await criteriaFingerprint(c)) !== sha) fail('Хеш зафиксированного задания не совпадает');
  const spec = packageSpec(c),
    out = {
      schema: 'reverse-lab-assignment-package-1',
      rubric: c,
      rubric_sha256: sha,
      files: { mesh: null, ref: null },
    };
  for (const kind of ['mesh', 'ref']) {
    const s = spec[kind];
    if (!s) continue;
    const f = files?.[kind],
      buffer = f?.buffer;
    if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength || buffer.byteLength > s.limit)
      fail(kind === 'mesh' ? 'Нужен связанный STL или STEP до 8 МБ' : 'Нужен связанный CSV/PLY до 2 МБ');
    const name =
      kind === 'mesh'
        ? isStepBuffer(buffer)
          ? 'reference.step'
          : 'reference.stl'
        : /\.csv$/i.test(f.name)
          ? 'control.csv'
          : /\.ply$/i.test(f.name)
            ? 'control.ply'
            : null;
    if (!name || (await packageHash(buffer)) !== s.hash) fail('Файл не совпадает с заданием: ' + kind);
    verifyPackageGeometry(buffer, name, s.scale, kind, c.surface_sites);
    out.files[kind] = {
      name,
      sha256: s.hash,
      mm_per_unit: s.scale,
      bytes: buffer.byteLength,
      data: packageEncode(buffer),
    };
  }
  return out;
}
async function readAssignmentPackage(raw) {
  if (
    typeof raw !== 'string' ||
    raw.length > PACKAGE_LIMIT ||
    new TextEncoder().encode(raw).byteLength > PACKAGE_LIMIT
  )
    fail('Пакет больше 16 МБ');
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    fail('Некорректный JSON пакета');
  }
  if (
    !exactKeys(p, ['schema', 'rubric', 'rubric_sha256', 'files']) ||
    p.schema !== 'reverse-lab-assignment-package-1' ||
    !exactKeys(p.files, ['mesh', 'ref'])
  )
    fail('Неизвестный формат пакета задания');
  const c = normalizeCriteria(p.rubric);
  if (JSON.stringify(c) !== JSON.stringify(p.rubric) || (await criteriaFingerprint(c)) !== p.rubric_sha256)
    fail('Конфигурация или хеш задания не совпадают');
  const spec = packageSpec(c),
    out = { config: c, sha: p.rubric_sha256, files: {} };
  for (const kind of ['mesh', 'ref']) {
    const s = spec[kind],
      f = p.files[kind];
    if (!s) {
      if (f !== null) fail('Файл не предусмотрен заданием');
      continue;
    }
    if (
      !exactKeys(f, ['name', 'sha256', 'mm_per_unit', 'bytes', 'data']) ||
      f.sha256 !== s.hash ||
      f.mm_per_unit !== s.scale ||
      !Number.isInteger(f.bytes) ||
      f.bytes < 1 ||
      f.bytes > s.limit ||
      !(kind === 'mesh'
        ? ['reference.stl', 'reference.step'].includes(f.name)
        : ['control.csv', 'control.ply'].includes(f.name))
    )
      fail('Метаданные эталона не совпадают с заданием');
    const buffer = packageDecode(f.data, s.limit);
    if (buffer.byteLength !== f.bytes || (await packageHash(buffer)) !== s.hash)
      fail('Файл повреждён или заменён: ' + kind);
    verifyPackageGeometry(buffer, f.name, s.scale, kind, c.surface_sites);
    out.files[kind] = { name: f.name, buffer, scale: s.scale };
  }
  return out;
}

// Topology of the supplied triangle soup, without geometric repair.
// Exact welding in RAW input coordinates, not rounded/scaled coordinates.
function diagnoseSTL(mesh) {
  if (!Array.isArray(mesh) || !mesh.length || mesh.length > MAX_TRI)
    fail('Требуется 1–100 000 треугольников');
  const ids = new Map(),
    vertices = [],
    seen = new Map(),
    edges = new Map(),
    links = [],
    valid = [],
    parent = [],
    firstFace = [],
    pointParent = [],
    bits = new DataView(new ArrayBuffer(8));
  const evidence = {
    duplicate_faces: [],
    degenerate_faces: [],
    ill_conditioned_faces: [],
    boundary_edges: [],
    nonmanifold_edges: [],
    orientation_conflicts: [],
    nonmanifold_vertices: [],
  };
  const sample = (k, v) => {
    if (evidence[k].length < 20) evidence[k].push(v);
  };
  function vertex(t, i) {
    let p = t.slice(i, i + 3);
    p.forEach(coord);
    let key = p.join(',');
    if (!ids.has(key)) {
      ids.set(key, vertices.length);
      vertices.push(p);
      links.push([]);
    }
    return ids.get(key);
  }
  function root(p, x) {
    while (p[x] >= 0) {
      if (p[p[x]] >= 0) p[x] = p[p[x]];
      x = p[x];
    }
    return x;
  }
  function join(p, a, b) {
    a = root(p, a);
    b = root(p, b);
    if (a === b) return;
    if (p[a] > p[b]) [a, b] = [b, a];
    p[a] += p[b];
    p[b] = a;
  }
  function dyadic(x) {
    bits.setFloat64(0, x);
    let b = bits.getBigUint64(0),
      e = Number((b >> 52n) & 2047n),
      m = (b & ((1n << 52n) - 1n)) | (e ? 1n << 52n : 0n);
    return [b >> 63n ? -m : m, e ? e - 1075 : -1074];
  }
  function dif(a, b, c) {
    if (a === b && a === c) return [0n, 0n];
    if ([a, b, c].every(Number.isSafeInteger)) return [BigInt(b) - BigInt(a), BigInt(c) - BigInt(a)];
    let p = [a, b, c].map(dyadic),
      e = Math.min(...p.filter(([m]) => m !== 0n).map((x) => x[1]));
    let [x, y, z] = p.map(([m, k]) => (m === 0n ? 0n : m << BigInt(k - e)));
    return [y - x, z - x];
  }
  function collinear(a, b, c) {
    let [ux, vx] = dif(a[0], b[0], c[0]),
      [uy, vy] = dif(a[1], b[1], c[1]),
      [uz, vz] = dif(a[2], b[2], c[2]);
    return ux * vy === uy * vx && ux * vz === uz * vx && uy * vz === uz * vy;
  }
  let duplicate = 0,
    degenerate = 0,
    ill = 0;
  for (let i = 0; i < mesh.length; i++) {
    const t = mesh[i];
    if (!Array.isArray(t) || t.length !== 9) fail('Некорректный треугольник');
    let a = vertex(t, 0),
      b = vertex(t, 3),
      c = vertex(t, 6),
      key = [a, b, c].sort((x, y) => x - y).join(','),
      prev = seen.get(key);
    let bad = prev
      ? prev.bad
      : a === b || b === c || a === c || collinear(vertices[a], vertices[b], vertices[c]);
    if (bad) {
      degenerate++;
      sample('degenerate_faces', i + 1);
    } else {
      try {
        triangle(t);
      } catch {
        ill++;
        sample('ill_conditioned_faces', i + 1);
      }
    }
    if (prev) {
      duplicate++;
      sample('duplicate_faces', [prev.i + 1, i + 1]);
      continue;
    }
    seen.set(key, { i, bad });
    if (bad) continue;
    const f = valid.length;
    valid.push(i);
    parent.push(-1);
    pointParent.push(-1);
    for (const [x, y, z] of [
      [a, b, c],
      [b, c, a],
      [c, a, b],
    ]) {
      links[x].push([y, z]);
      if (firstFace[x] !== undefined) join(pointParent, f, firstFace[x]);
      else firstFace[x] = f;
      const lo = Math.min(x, y),
        hi = Math.max(x, y),
        k = lo + ',' + hi;
      let e = edges.get(k);
      if (!e) {
        e = { lo, hi, count: 0, forward: 0, face: f };
        edges.set(k, e);
      } else join(parent, f, e.face);
      e.count++;
      if (x === lo) e.forward++;
    }
  }
  let boundary = 0,
    nonmanifold = 0,
    orientation = 0,
    vertexBad = 0,
    active = 0;
  for (const e of edges.values()) {
    const example = () => [vertices[e.lo], vertices[e.hi]];
    if (e.count === 1) {
      boundary++;
      sample('boundary_edges', example());
    } else if (e.count > 2) {
      nonmanifold++;
      sample('nonmanifold_edges', example());
    } else if (e.forward === 0 || e.forward === 2) {
      orientation++;
      sample('orientation_conflicts', example());
    }
  }
  for (let i = 0; i < links.length; i++) {
    if (!links[i].length) continue;
    active++;
    const adj = new Map();
    for (const [a, b] of links[i]) {
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a).push(b);
      adj.get(b).push(a);
    }
    let ones = 0,
      bad = false;
    for (const ns of adj.values()) {
      if (ns.length === 1) ones++;
      else if (ns.length !== 2) bad = true;
    }
    if (ones !== 0 && ones !== 2) bad = true;
    const stack = [adj.keys().next().value],
      visited = new Set(stack);
    while (stack.length) {
      for (const x of adj.get(stack.pop()))
        if (!visited.has(x)) {
          visited.add(x);
          stack.push(x);
        }
    }
    if (visited.size !== adj.size) bad = true;
    if (bad) {
      vertexBad++;
      sample('nonmanifold_vertices', vertices[i]);
    }
  }
  const components = (p) => p.reduce((n, x) => n + (x < 0 ? 1 : 0), 0);
  return {
    schema: 'reverse-lab-stl-diagnostic-1',
    method:
      'exact raw-coordinate weld; unoriented duplicate/degenerate removal before incidence; binary64 exact collinearity',
    triangles: mesh.length,
    unique_valid_faces: valid.length,
    unique_vertices: vertices.length,
    active_vertices: active,
    edges: edges.size,
    duplicate_faces: duplicate,
    degenerate_faces: degenerate,
    ill_conditioned_faces_raw: ill,
    boundary_edges: boundary,
    nonmanifold_edges: nonmanifold,
    orientation_conflicts: orientation,
    nonmanifold_vertices: vertexBad,
    edge_components: components(parent),
    vertex_components: components(pointParent),
    closed_oriented_edge_and_link_conditions:
      !!valid.length && !duplicate && !degenerate && !boundary && !nonmanifold && !orientation && !vertexBad,
    example_indices_one_based: true,
    examples_raw_coordinates: evidence,
    solid_validity: 'UNKNOWN',
    self_intersections: 'NOT_TESTED',
  };
}

// Surface sampling is not a measurement, a completeness proof or continuous Hausdorff.
function surfaceSamples(mesh, count = 4096) {
  if (
    !Array.isArray(mesh) ||
    !mesh.length ||
    mesh.length > MAX_TRI ||
    !Number.isInteger(count) ||
    count < 10 ||
    count > 5000
  )
    fail('Выборка STL: 10–5000 точек, до 100 000 граней');
  let area = 0,
    cum = [];
  for (const f of mesh) {
    const t = triangle(f),
      a = 0.5 * Math.sqrt(t.nn);
    if (!Number.isFinite(a) || a <= 0) fail('Недопустимая площадь грани');
    area += a;
    cum.push(area);
  }
  if (!Number.isFinite(area) || area <= 0) fail('Недопустимая площадь STL');
  let out = new Float64Array(count * 3),
    facets = new Set(),
    j = 0;
  for (let i = 0; i < count; i++) {
    const p = (i + 0.5) * (area / count);
    while (j < cum.length - 1 && cum[j] < p) j++;
    facets.add(j);
    const a = mesh[j],
      h = Math.sqrt(((i + 0.5) * 0.6180339887498949) % 1),
      g = ((i + 0.5) * 0.7548776662466927) % 1,
      w = [1 - h, h * (1 - g), h * g];
    for (let k = 0; k < 3; k++) out[i * 3 + k] = meshCoord(w[0] * a[k] + w[1] * a[k + 3] + w[2] * a[k + 6]);
  }
  return {
    points: out,
    count,
    area_mm2: area,
    sampled_facets: facets.size,
    total_facets: mesh.length,
    method: 'deterministic equal-area CDF strata, low-discrepancy barycentric samples',
  };
}
function surfaceTopologyOK(t) {
  return !t.duplicate_faces && !t.degenerate_faces;
}
// These sites are points in the CAD frame, independent of the two surface
// samples. Preserve row numbers and duplicates for traceability to the input.
function checkSiteCount(points) {
  if (points.length / 3 > MAX_SURFACE_SITES)
    fail('Для проверки двух STL укажите не более ' + MAX_SURFACE_SITES + ' контрольных точек');
}
function readSurfaceSites(v) {
  checkSiteRadius(v.radius);
  const points = parseScan(v.ref, v.refName);
  checkSiteCount(points);
  const mm = scaledPoints(points, v.refScale);
  return Array.from({ length: mm.length / 3 }, (_, i) => [0, 1, 2].map((k) => meshCoord(mm[3 * i + k])));
}
function describeSurfaceSites(sites, toSource, toReference, tol, radius) {
  const result = {
    method: 'unsigned point-to-triangle distances at supplied CAD coordinates',
    count: sites.length,
    within: 0,
    outside: 0,
    off_reference: 0,
    threshold_mm: tol,
    reference_radius_mm: radius,
    rows: [],
    physical_visibility: 'UNKNOWN',
    contributes_to_score: false,
    region_conformity: 'UNKNOWN',
  };
  for (let i = 0; i < sites.length; i++) {
    const source_mm = toSource[i],
      reference_mm = toReference[i];
    const status = reference_mm > radius ? 'off_reference' : source_mm <= tol ? 'within' : 'outside';
    result[status]++;
    result.rows.push({ id: i + 1, xyz: sites[i], source_mm, reference_mm, status });
  }
  return result;
}
// File identity is separate from mesh equivalence. Ignore STL headers,
// winding, normal vectors and facet order. This signal only requests review.
async function meshSignature(mesh) {
  function compare(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  }
  const facets = mesh
    .map((t) => [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)].sort(compare).flat())
    .sort(compare);
  const bytes = new DataView(new ArrayBuffer(facets.length * 72));
  for (let i = 0; i < facets.length; i++)
    for (let j = 0; j < 9; j++) bytes.setFloat64((i * 9 + j) * 8, facets[i][j] || 0, true);
  return packageHash(bytes.buffer);
}
async function analyzeSurfaceSubmission(v) {
  if (![1, 10, 1000].includes(v.scale) || (v.mesh && ![1, 10, 1000].includes(v.meshScale)))
    fail('Для STL укажите единицы исходной и эталонной поверхности');
  if (v.mesh && !v.aligned && !v.registration && !v.icp && !v.datums && !v.prepareDatums)
    fail('Подтвердите совмещение координатных систем');
  checkRegistrationChoice(v);
  const raw = parseSTL(v.scan, v.scale),
    target = v.mesh ? parseSTL(v.mesh, v.meshScale) : null,
    srcTopo = diagnoseSTL(raw),
    tgtTopo = target ? diagnoseSTL(target) : null;
  if (!surfaceTopologyOK(srcTopo) || (tgtTopo && !surfaceTopologyOK(tgtTopo)))
    fail('STL содержит повторные или вырожденные грани. Для диагностики откройте его как эталон CAD.');
  const sha = async (buf) => (buf ? packageHash(buf) : null),
    scaleMesh = (m, s) => m.map((t) => t.map((x) => meshCoord(x * s)));
  let src = scaleMesh(raw, v.scale),
    tgt = target ? scaleMesh(target, v.meshScale) : null,
    reg = null,
    blocked = false;
  const geometrySignature = v.compareGeometry ? await meshSignature(src) : null;
  const targetSignature = v.compareGeometry && tgt ? await meshSignature(tgt) : null;
  for (const t of src) triangle(t);
  if (tgt) for (const t of tgt) triangle(t);
  if (v.prepareDatums) {
    // Surface selection only. No unaligned distances, ranking or provisional scores.
    return { datum_preview:true, map_geometry:[src,tgt].map(m=>{
      const packed = new Float64Array(m.length*9);
      for(let i=0;i<m.length;i++) packed.set(m[i],9*i);
      return packed;
    }) };
  }
  if (v.datums || v.registration || v.icp) {
    reg = v.datums ? fitDatums(src,tgt,v.datums) :
      v.icp ? fitICP(src, tgt, 1, 1, v.tol) : fitLandmarks(parseLandmarks(v.registration), v.regTol);
    blocked = reg.report.status !== 'OK';
    if (!blocked)
      src = src.map((t) =>
        [...reg.apply(t.slice(0, 3)), ...reg.apply(t.slice(3, 6)), ...reg.apply(t.slice(6, 9))].map(meshCoord)
      );
  }
  const count = SURFACE_COUNT,
    A = surfaceSamples(src, count),
    B = tgt && !blocked ? surfaceSamples(tgt, count) : null;
  const sites = B && v.ref ? readSurfaceSites(v) : null;
  const forward = { samples: [], sites },
    backward = { samples: [], sites };
  const r = analyzePoints(A.points, B ? tgt : null, 1, 1, v.tol, forward);
  const reverse = B ? analyzePoints(B.points, src, 1, 1, v.tol, backward) : null;
  const controls = sites
    ? describeSurfaceSites(sites, backward.siteDistances, forward.siteDistances, v.tol, v.radius)
    : null;
  // Use true vertex bbox rather than sample bbox for geometry extents.
  let lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const t of src)
    for (let j = 0; j < 9; j++) {
      let k = j % 3;
      lo[k] = Math.min(lo[k], t[j]);
      hi[k] = Math.max(hi[k], t[j]);
    }
  r.minimum = lo;
  r.maximum = hi;
  r.span = hi.map((x, i) => x - lo[i]);
  const desc = ({ points, ...meta }) => meta;
  r.schema = 'reverse-lab-surface-comparison-1';
  r.scan_representation = 'stl_sampled_surface';
  r.point_count = null;
  r.duplicate_count = null;
  r.sample_count = count;
  r.cad = target?.cad;
  r.work_cad = raw.cad;
  if (!blocked) r.measurements = measureFeatures(src, tgt, v.tol);
  if (B) {
    if (v.includeMap)
      r.map_geometry = [src, tgt].map((m) => {
        const packed = new Float64Array(m.length * 9);
        for (let i = 0; i < m.length; i++) packed.set(m[i], 9 * i);
        return packed;
      });
  }
  if (geometrySignature) {
    r.mesh_signature = geometrySignature;
    r.same_mesh_as_reference = geometrySignature === targetSignature;
  }
  r.source_topology = srcTopo;
  r.mesh_topology = tgtTopo;
  r.surface_comparison = {
    method_id: SURFACE_METHOD,
    method: 'bidirectional sampled distance between tessellated surfaces; unsigned',
    sample_count_per_direction: count,
    source_sampling: desc(A),
    reference_sampling: B ? desc(B) : null,
    source_to_reference: r.comparison,
    reference_to_source: reverse?.comparison ?? null,
    source_samples: forward.samples,
    reference_samples: backward.samples,
    sample_columns: ['x_mm', 'y_mm', 'z_mm', 'distance_mm'],
    control_sites: controls,
    continuous_hausdorff: 'NOT_ESTABLISHED',
    critical_region_evidence: 'NOT_EVALUATED',
    physical_visibility: 'UNKNOWN',
    cad_tessellation_error: 'UNKNOWN',
    bounds: 'No covering-radius or numerical certification; sampled statistics are not conformance bounds.',
  };
  if (r.comparison) r.comparison = { ...r.comparison, method: 'sampled_surface_to_reference_BVH' };
  r.registration = reg?.report ?? null;
  r.source = {
    type: v.surfaceDemo ? 'synthetic_surface_example' : 'user_file',
    scan_representation: raw.cad
      ? 'STEP B-rep tessellation, deterministic samples; not raw scan measurements'
      : 'STL reconstructed surface, deterministic samples; not raw scan measurements',
    scan_sha256: await sha(v.scan),
    mesh_sha256: await sha(v.mesh),
    reference_sha256: await sha(v.ref),
    registration_sha256: await sha(v.registration),
    scan_mm_per_unit: v.scale,
    mesh_mm_per_unit: tgt ? v.meshScale : null,
    reference_mm_per_unit: v.ref ? v.refScale : null,
    reference_independence: 'not_verified',
    reference_sites_status: controls
      ? 'POINT_DISTANCES_ONLY'
      : v.ref
        ? 'NOT_EVALUATED_FOR_MESH'
        : 'NOT_SUPPLIED',
    prealignment_status: v.datums ? 'datum_planes_requires_review' : v.icp
      ? blocked
        ? 'icp_blocked'
        : 'icp_requires_review'
      : reg
        ? blocked
          ? 'landmark_diagnostic_blocked'
          : 'landmark_diagnostic_within_threshold'
        : tgt
          ? 'declared_by_user_not_verified'
          : 'not_required',
    geometry_comparison_blocked: blocked,
  };
  if (
    !v.registration &&
    v.aligned &&
    v.scale === 1 &&
    v.meshScale === 1 &&
    r.source.scan_sha256 === '36aacc4dbcc813b6821004b2cdca6600073ae4cfe239159b9b6b0399827f1b4a' &&
    r.source.mesh_sha256 === 'bc0881ba4d7fe0e907d6476b3dcab133e74f12261f5c564e17d94f675b9c685c'
  ) {
    r.source.type = 'public_benchmark';
    r.source.dataset = 'T-LESS, object 19, reconstructed surface';
    r.source.dataset_url = 'https://cmp.felk.cvut.cz/t-less/';
    r.source.license = 'CC BY 4.0';
    r.source.prealignment_status = 'published model frames; physical registration not verified';
  }
  return r;
}
// Public synthetic demonstration, no external or private data. Source left half, reference whole plane.
async function surfaceDemo() {
  const stl = (mesh) => {
    let b = new ArrayBuffer(84 + 50 * mesh.length),
      d = new DataView(b);
    d.setUint32(80, mesh.length, true);
    mesh.forEach((t, i) => t.forEach((x, j) => d.setFloat32(84 + 50 * i + 12 + 4 * j, x, true)));
    return b;
  };
  const src = [
      [0, 0, 0, 20, 0, 0, 20, 20, 0],
      [0, 0, 0, 20, 20, 0, 0, 20, 0],
    ],
    tgt = [
      [0, 0, 0, 40, 0, 0, 40, 20, 0],
      [0, 0, 0, 40, 20, 0, 0, 20, 0],
    ];
  return analyzeSurfaceSubmission({
    scan: stl(src),
    scanName: 'synthetic-source.stl',
    mesh: stl(tgt),
    scale: 1,
    meshScale: 1,
    tol: 1,
    aligned: true,
    surfaceDemo: true,
    includeMap: true,
  });
}



// The map is an extra visual probe. It does not replace the two fixed scoring
// samples. Rasterize the frontmost facet, then query its point against the
// *whole* opposite mesh, including facets hidden from this camera.
function heatSegment(x, y, z, a, b) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2];
  x -= a[0];
  y -= a[1];
  z -= a[2];
  const k = Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz)));
  return (x - k * dx) ** 2 + (y - k * dy) ** 2 + (z - k * dz) ** 2;
}
function heatDistance2(x, y, z, t) {
  const { a, b, c, ab, ac, n, nn } = t;
  const px = x - a[0],
    py = y - a[1],
    pz = z - a[2];
  const u =
    (py * ac[2] - pz * ac[1]) * n[0] + (pz * ac[0] - px * ac[2]) * n[1] + (px * ac[1] - py * ac[0]) * n[2];
  const v =
    (ab[1] * pz - ab[2] * py) * n[0] + (ab[2] * px - ab[0] * pz) * n[1] + (ab[0] * py - ab[1] * px) * n[2];
  if (u >= 0 && v >= 0 && u + v <= nn) return (px * n[0] + py * n[1] + pz * n[2]) ** 2 / nn;
  return Math.min(heatSegment(x, y, z, a, b), heatSegment(x, y, z, b, c), heatSegment(x, y, z, c, a));
}
function heatBox(x, y, z, { lo, hi }) {
  const dx = Math.max(0, x - hi[0], lo[0] - x),
    dy = Math.max(0, y - hi[1], lo[1] - y),
    dz = Math.max(0, z - hi[2], lo[2] - z);
  return dx * dx + dy * dy + dz * dz;
}
function heatQuery(x, y, z, tree, limit, work) {
  if (++work.nodes > 60000000) throw Error('Слишком сложная поверхность. Увеличьте нужный участок.');
  const slack = limit * (1 + 1e-12) + 1e-24;
  if (heatBox(x, y, z, tree) > slack) return limit;
  if (tree.ts) {
    for (const t of tree.ts) limit = Math.min(limit, heatDistance2(x, y, z, t));
    return limit;
  }
  const left = tree.left,
    right = tree.right;
  const first = heatBox(x, y, z, left) <= heatBox(x, y, z, right);
  limit = heatQuery(x, y, z, first ? left : right, limit, work);
  return heatQuery(x, y, z, first ? right : left, limit, work);
}
function heatProbe(x, y, z, tree, work = { nodes: 0 }) {
  return Math.sqrt(heatQuery(x, y, z, tree, Infinity, work));
}
function heatRaster(mesh, tree, view) {
  const {
    width: W,
    height: H,
    axes: [u, v, w],
    cx,
    cy,
    k,
    center,
    limit,
    onlyExcess,
    colors,
  } = view;
  if (!(W > 0 && H > 0 && W * H <= 1200000 && k > 0 && limit > 0)) throw Error('Размер карты вне диапазона');
  const depth = new Float64Array(W * H).fill(-Infinity);
  const distance = new Float64Array(W * H).fill(NaN);
  const pixels = new Uint8ClampedArray(W * H * 4);
  const light = new Float32Array(W * H);
  const tmp = new Float64Array(9);
  let cost = 0;
  for (let f = 0; f < mesh.length; f += 9) {
    for (let i = 0; i < 9; i += 3) {
      const x = mesh[f + i] - center[0],
        y = mesh[f + i + 1] - center[1],
        z = mesh[f + i + 2] - center[2];
      tmp[i] = cx + k * (x * u[0] + y * u[1] + z * u[2]) - 0.5;
      tmp[i + 1] = cy - k * (x * v[0] + y * v[1] + z * v[2]) - 0.5;
      tmp[i + 2] = x * w[0] + y * w[1] + z * w[2];
    }
    const ax = tmp[0],
      ay = tmp[1],
      az = tmp[2];
    const bx = tmp[3] - ax,
      by = tmp[4] - ay,
      bz = tmp[5] - az;
    const dx = tmp[6] - ax,
      dy = tmp[7] - ay,
      dz = tmp[8] - az,
      det = bx * dy - by * dx;
    if (Math.abs(det) < 1e-13) continue;
    const loX = Math.max(0, Math.ceil(Math.min(ax, tmp[3], tmp[6]))),
      hiX = Math.min(W - 1, Math.floor(Math.max(ax, tmp[3], tmp[6])));
    const loY = Math.max(0, Math.ceil(Math.min(ay, tmp[4], tmp[7]))),
      hiY = Math.min(H - 1, Math.floor(Math.max(ay, tmp[4], tmp[7])));
    if (hiX < loX || hiY < loY) continue;
    cost += (hiX - loX + 1) * (hiY - loY + 1);
    if (cost > 100000000) throw Error('Слишком много перекрывающихся граней. Измените ракурс.');
    const nx = k * (by * dz - bz * dy),
      ny = k * (bz * dx - bx * dz);
    const shade = 0.67 + 0.36 * Math.abs((-0.27 * nx - 0.36 * ny + 0.89 * det) / Math.hypot(nx, ny, det));
    for (let y = loY; y <= hiY; y++)
      for (let x = loX; x <= hiX; x++) {
        const s = ((x - ax) * dy - (y - ay) * dx) / det,
          t = ((y - ay) * bx - (x - ax) * by) / det;
        if (s < -1e-10 || t < -1e-10 || s + t > 1 + 1e-10) continue;
        const z = az + s * bz + t * dz,
          i = y * W + x;
        if (z > depth[i]) {
          depth[i] = z;
          light[i] = shade;
        }
      }
  }
  const work = { nodes: 0 };
  let count = 0;
  for (let j = 0; j < W * H; j++) {
    const z = depth[j];
    if (z === -Infinity) continue;
    const x = ((j % W) + 0.5 - cx) / k,
      y = (cy - Math.floor(j / W) - 0.5) / k;
    const d = heatProbe(
      center[0] + x * u[0] + y * v[0] + z * w[0],
      center[1] + x * u[1] + y * v[1] + z * w[1],
      center[2] + x * u[2] + y * v[2] + z * w[2],
      tree,
      work
    );
    if (!Number.isFinite(d)) throw Error('Ошибка расстояния до поверхности');
    if (onlyExcess && d <= limit) {
      pixels.set([152, 169, 185, 65], 4 * j);
      continue;
    }
    const rgb = colors[d <= 0.5 * limit ? 0 : d <= limit ? 1 : d <= 1.5 * limit ? 2 : d <= 2 * limit ? 3 : 4];
    distance[j] = d;
    count++;
    for (let i = 0; i < 3; i++) pixels[4 * j + i] = rgb[i] * light[j];
    pixels[4 * j + 3] = 255;
  }
  return { depth, distance, pixels, count };
}
function heatPoint(view, depth, i) {
  const x = ((i % view.width) + 0.5 - view.cx) / view.k;
  const y = (view.cy - Math.floor(i / view.width) - 0.5) / view.k;
  const [u, v, w] = view.axes;
  return view.center.map((c, a) => c + x * u[a] + y * v[a] + depth * w[a]);
}
function createHeatRenderer(meshes) {
  let tree,
    active = -1;
  return (view) => {
    if (active !== view.group) {
      const opposite = meshes[1 - view.group],
        list = [];
      for (let i = 0; i < opposite.length; i += 9)
        list.push(triangle(Array.from(opposite.subarray(i, i + 9))));
      tree = buildTriangleBVH(list);
      active = view.group;
    }
    return heatRaster(meshes[active], tree, view);
  };
}



// Distances are inherited, without rounding or resampling, from source_samples.
// Classify only the side of a single closed reference shell. A deliberately
// conservative rejection is preferable to showing a misleading sign.
function signedRefIssue(topology) {
  if (!topology) return 'Нет диагностики эталона CAD.';
  if (topology.boundary_edges)
    return 'В эталоне CAD открытых рёбер — ' + topology.boundary_edges + '. Нужна замкнутая поверхность.';
  if (topology.orientation_conflicts)
    return 'В эталоне CAD есть грани с несогласованным обходом. Исправьте их ориентацию.';
  if (!topology.closed_oriented_edge_and_link_conditions || topology.ill_conditioned_faces_raw)
    return 'Проверьте рёбра, вершины и качество треугольников эталона CAD.';
  if (topology.edge_components !== 1 || topology.vertex_components !== 1)
    return 'Для определения знака нужен один связный замкнутый эталон CAD.';
  if (topology.solid_validity === 'INVALID' || topology.self_intersections === true)
    return 'В эталоне CAD отмечены ошибки твердого тела.';
  return '';
}

function classifySigned(cad, samples, topology, progress = () => {}) {
  const issue = signedRefIssue(topology);
  if (issue) return { status: 'BLOCKED', reason: issue };
  if (
    !cad ||
    cad.length !== topology.triangles * 9 ||
    !cad.length ||
    cad.length > 900000 ||
    !Array.isArray(samples) ||
    !samples.length ||
    samples.length > 5000
  )
    throw Error('Размер геометрии или выборки не совпадает с отчётом.');
  const faces = [];
  for (let i = 0; i < cad.length; i += 9) {
    const coords = Array.from(cad.subarray(i, i + 9));
    if (!coords.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6)) throw Error('Некорректная геометрия CAD.');
    const f = triangle(coords);
    f.index = i / 9;
    f.verts = [f.a, f.b, f.c];
    f.lo = f.a.map((x, j) => Math.min(x, f.b[j], f.c[j]));
    f.hi = f.a.map((x, j) => Math.max(x, f.b[j], f.c[j]));
    f.length = Math.sqrt(f.nn);
    faces.push(f);
  }
  const bvh = buildTriangleBVH(faces);
  const extent = Math.max(1, ...bvh.lo.map(Math.abs), ...bvh.hi.map(Math.abs));
  const eps = extent * 512 * Number.EPSILON;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const equal = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const plane = (p, f) => dot(sub(p, f.a), f.n) / f.length;
  function side(a, b, p, n) {
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2];
    const px = p[0] - a[0],
      py = p[1] - a[1],
      pz = p[2] - a[2];
    return (
      ((y * pz - z * py) * n[0] + (z * px - x * pz) * n[1] + (x * py - y * px) * n[2]) /
      Math.sqrt(x * x + y * y + z * z)
    );
  }
  function inFace(f, p) {
    return Math.min(side(f.a, f.b, p, f.n), side(f.b, f.c, p, f.n), side(f.c, f.a, p, f.n)) / f.length;
  }
  function segmentHits(a, b, f) {
    const ha = plane(a, f),
      hb = plane(b, f);
    if (Math.min(ha, hb) > eps || Math.max(ha, hb) < -eps) return false;
    if (Math.abs(ha) <= eps && Math.abs(hb) <= eps) {
      // Clip the coplanar segment to the three oriented half-planes.
      let lo = 0,
        hi = 1;
      for (let j = 0; j < 3; j++) {
        const s = f.verts[j],
          t = f.verts[(j + 1) % 3];
        const d0 = side(s, t, a, f.n) / f.length + eps,
          d1 = side(s, t, b, f.n) / f.length + eps;
        if (d0 < 0 && d1 < 0) return false;
        if (d0 < 0) lo = Math.max(lo, d0 / (d0 - d1));
        if (d1 < 0) hi = Math.min(hi, d0 / (d0 - d1));
      }
      return lo <= hi;
    }
    const t = Math.max(0, Math.min(1, ha / (ha - hb)));
    return (
      inFace(
        f,
        a.map((x, k) => x + t * (b[k] - x))
      ) >= -eps
    );
  }
  function intersects(f, g) {
    const free = f.verts.filter((a) => !g.verts.some((b) => equal(a, b)));
    if (!free.length) return true;
    const other = g.verts.filter((a) => !f.verts.some((b) => equal(a, b)));
    if (free.length === 1) {
      // A shared edge is legal. Coplanar overlap on the same side is not.
      if (Math.abs(plane(other[0], f)) > eps) return false;
      const [a, b] = f.verts.filter((p) => p !== free[0]);
      return side(a, b, free[0], f.n) * side(a, b, other[0], f.n) >= 0;
    }
    // With a shared vertex an additional intersection has an endpoint
    // on at least one of the opposite edges.
    for (let i = 0; i < (free.length === 2 ? 1 : 3); i++) {
      if (segmentHits(free[i], free[(i + 1) % 3], g) || segmentHits(other[i], other[(i + 1) % 3], f)) return true;
    }
    return false;
  }
  function disjoint(a, b) {
    for (let i = 0; i < 3; i++) if (a.lo[i] > b.hi[i] || a.hi[i] < b.lo[i]) return true;
    return false;
  }
  let steps = 0,
    pairs = 0;
  // AABB broad phase and explicit non-adjacent contact checks. This is a
  // binary64 diagnostic, not a certificate of solid validity.
  for (const f of faces) {
    const stack = [bvh];
    while (stack.length) {
      if (++steps > 25000000 || pairs > 3000000) throw Error('Слишком много близких граней. Знак не определён.');
      const node = stack.pop();
      if (disjoint(node, f)) continue;
      if (!node.ts) {
        stack.push(node.left, node.right);
        continue;
      }
      for (const g of node.ts) {
        if (f.index >= g.index || disjoint(f, g)) continue;
        pairs++;
        if (intersects(f, g))
          return {
            status: 'BLOCKED',
            reason:
              'Возможное самопересечение или касание граней CAD №' +
              (f.index + 1) +
              ' и №' +
              (g.index + 1) +
              '. Проверьте эталон.',
          };
      }
    }
  }
  const directions = [
    [1, 0.3761541, 0.5836103],
    [-0.4294171, 1, -0.6321253],
    [0.1738013, -0.4928361, 1],
    [-1, 0.7316157, -0.1714431],
    [0.8231133, -1, 0.2911867],
    [-0.6111151, -0.1580171, -1],
    [0.5192641, 1, 0.7526913],
  ];
  let cost = 0;
  function ray(p, d) {
    const stack = [bvh],
      hits = [];
    while (stack.length) {
      if (++cost > 40000000) throw Error('Превышена сложность классификации. Знак не определён.');
      const node = stack.pop();
      let lo = 0,
        hi = Infinity;
      for (let k = 0; k < 3; k++) {
        const a = (node.lo[k] - eps - p[k]) / d[k],
          b = (node.hi[k] + eps - p[k]) / d[k];
        lo = Math.max(lo, Math.min(a, b));
        hi = Math.min(hi, Math.max(a, b));
      }
      if (lo > hi) continue;
      if (!node.ts) {
        stack.push(node.left, node.right);
        continue;
      }
      for (const f of node.ts) {
        const den = dot(f.n, d) / f.length;
        const h = -plane(p, f);
        if (Math.abs(den) < 1e-10) {
          if (Math.abs(h) <= eps + Math.abs(den) * hi) return null;
          continue;
        }
        const t = h / den;
        if (t < lo - eps || t > hi + eps) continue;
        const a = inFace(f, [p[0] + t * d[0], p[1] + t * d[1], p[2] + t * d[2]]);
        if (a < -eps) continue;
        if (a <= eps || t <= eps) return null;
        hits.push([t, den]);
      }
    }
    hits.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < hits.length; i++) {
      if (hits[i][0] - hits[i - 1][0] <= eps || hits[i][1] * hits[i - 1][1] > 0) return null;
    }
    return hits.length % 2 ? -1 : 1;
  }
  const values = [],
    counts = { positive: 0, negative: 0, zero: 0, near: 0, ambiguous: 0 };
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i],
      dist = p[3];
    if (p.length !== 4 || !p.every(Number.isFinite) || dist < 0)
      throw Error('Некорректные данные точки №' + (i + 1) + '.');
    if (i % 128 === 0) progress(i, samples.length);
    if (dist === 0) {
      counts.zero++;
      values.push(0);
      continue;
    }
    if (dist <= eps) {
      counts.near++;
      values.push(null);
      continue;
    }
    let sign = null,
      agree = 0;
    for (const d of directions) {
      const s = ray(p, d);
      if (s === null) continue;
      if (s !== sign && agree) {
        sign = null;
        break;
      }
      sign = s;
      if (++agree === 3) break;
    }
    if (!sign || agree < 3) {
      values.push(null);
      counts.ambiguous++;
    } else {
      values.push(dist * sign);
      counts[sign === 1 ? 'positive' : 'negative']++;
    }
  }
  progress(samples.length, samples.length);
  return { status: 'OK', method: 'three-agreeing-rays-v1', values, counts, epsilon_mm: eps };
}

function summarizeSigned(signed, samples, limit, spaced = true) {
  if (!(limit > 0 && Number.isFinite(limit)) || signed.status !== 'OK' || samples.length !== signed.values.length)
    throw Error('Проверьте порог и результаты определения знака.');
  const values = signed.values,
    ranks = [];
  let min = null,
    max = null,
    above = 0,
    below = 0,
    unsignedOutside = 0;
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < values.length; i++) {
    const d = values[i];
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], samples[i][k]);
      hi[k] = Math.max(hi[k], samples[i][k]);
    }
    if (d == null) {
      if (samples[i][3] > limit) unsignedOutside++;
      continue;
    }
    if (d > limit) above++;
    if (d < -limit) below++;
    if (min === null || d < min) min = d;
    if (max === null || d > max) max = d;
    if (d !== 0) ranks.push(i);
  }
  ranks.sort((i, j) => Math.abs(values[j]) - Math.abs(values[i]) || i - j);
  const peaks = [];
  const extent = Math.hypot(...hi.map((x, i) => x - lo[i]));
  const gap = spaced ? extent / 20 : 0;
  for (const i of ranks) {
    const xyz = samples[i].slice(0, 3);
    if (peaks.some((p) => Math.hypot(...p.xyz_mm.map((x, k) => x - xyz[k])) <= gap)) continue;
    peaks.push({ sample: i + 1, xyz_mm: xyz, signed_mm: values[i] });
    if (peaks.length >= 9) break;
  }
  return {
    method: signed.method,
    direction: 'source_to_reference',
    positive: 'outside_reference',
    negative: 'inside_reference',
    threshold_mm: limit,
    contributes_to_score: false,
    counts: signed.counts,
    epsilon_mm: signed.epsilon_mm,
    sample_order: 'surface_comparison.source_samples',
    sample_key: { '+': 'outside', '-': 'inside', 0: 'on_surface', '~': 'near_zero', '?': 'ambiguous' },
    sample_signs: values
      .map((d, i) => (d === null ? (samples[i][3] <= signed.epsilon_mm ? '~' : '?') : d > 0 ? '+' : d < 0 ? '-' : '0'))
      .join(''),
    min_mm: min,
    max_mm: max,
    above,
    below,
    unsigned_outside: unsignedOutside,
    peak_policy: spaced ? 'spaced' : 'largest_absolute',
    min_separation_mm: gap,
    peaks,
  };
}



// Unsigned distances in mm from a finite, deterministic set to the other
// tessellation. This is neither a bound on all deviations nor a score.
// No camera, display decimation, sample budget or area weighting is involved.
function inspectMeshFeatures(meshes, threshold, progress = () => {}) {
  if (!Array.isArray(meshes) || meshes.length !== 2)
    throw new Error('Для проверки нужны две треугольные сетки в миллиметрах.');
  if (!Number.isFinite(threshold) || threshold < 1e-6 || threshold > 1e6)
    throw new Error('Порог проверки должен быть от 0,000001 до 1 000 000 мм.');

  function prepare(coords) {
    if (!(coords instanceof Float64Array) || !coords.length || coords.length % 9 || coords.length > 900000)
      throw new Error('Для каждой сетки требуется от 1 до 100 000 треугольников.');
    for (const x of coords)
      if (!Number.isFinite(x) || Math.abs(x) > 1e6)
        throw new Error('Координаты сетки должны быть в пределах ±1 000 000 мм.');
    // Stable ordering also picks a repeatable incident face normal at a shared
    // vertex or edge. Never reorder the user's original geometry in place.
    const offsets = Uint32Array.from({ length: coords.length / 9 }, (_, i) => i * 9);
    offsets.sort((a, b) => {
      for (let k = 0; k < 9; k++) {
        const d = coords[a + k] - coords[b + k];
        if (d) return d;
      }
      return 0;
    });
    return { offsets, read: (i) => triangle(Array.from(coords.subarray(i, i + 9))) };
  }
  const work = prepare(meshes[0]),
    cad = prepare(meshes[1]);
  const kinds = ['vertices', 'midpoints', 'centroids'];
  const total = kinds.length * (work.offsets.length + cad.offsets.length);
  const step = Math.ceil(total / 200);
  let done = 0;
  progress(0, total);

  function direction(src, dst) {
    const tree = buildTriangleBVH(Array.from(dst.offsets, dst.read));
    // One cumulative BVH traversal budget per direction, as in the main
    // comparison. Exceeding any limit aborts the entire inspection.
    const budget = { nodes: 0, pairs: 0, pruned: 0 };
    const result = { count: 0, outside: 0, max_mm: -1, worst: null };
    for (const kind of kinds) {
      // Only one set at a time (at most 300 000 coordinates). Number.toString
      // is round-trippable; no spatial rounding or tolerance-based merging.
      const seen = new Set();
      const stats = (result[kind] = { count: 0, outside: 0 });
      function check(p, t) {
        const key = p.join(',');
        if (seen.has(key)) return;
        seen.add(key);
        const d = Math.sqrt(nearestTriangle(tree, p, budget));
        if (!Number.isFinite(d)) throw new Error('Не удалось вычислить расстояние до сетки.');
        stats.count++;
        result.count++;
        if (d > threshold) {
          stats.outside++;
          result.outside++;
        }
        if (d > result.max_mm) {
          result.max_mm = d;
          result.worst = {
            xyz_mm: p.map((x) => x || 0),
            distance_mm: d,
            kind,
            normal: t.n.map((x) => x / Math.sqrt(t.nn) || 0),
          };
        }
      }
      const mid = (a, b) => a.map((x, i) => (x + b[i]) / 2);
      for (const i of src.offsets) {
        const t = src.read(i),
          { a, b, c } = t;
        if (kind === 'vertices') {
          check(a, t);
          check(b, t);
          check(c, t);
        } else if (kind === 'midpoints') {
          check(mid(a, b), t);
          check(mid(b, c), t);
          check(mid(c, a), t);
        } else {
          // A fixed summation order gives the same centroid for repeated
          // faces with cyclically permuted or reversed vertices.
          const [u, v, w] = [a, b, c].sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
          check(
            u.map((x, j) => (x + v[j] + w[j]) / 3),
            t
          );
        }
        done++;
        if (done === total || done % step === 0) progress(done, total);
      }
    }
    return result;
  }
  return { threshold_mm: threshold, directions: [direction(work, cad), direction(cad, work)] };
}





let renderHeat;
self.onmessage = async ({ data }) => {
  try {
    if (data.boot) {
      self.postMessage({ ready: true });
      return;
    }
    if (data.signed) {
      const signed = classifySigned(data.cad, data.samples, data.topology, (done,total) =>
        self.postMessage({ progress: { done, total } })
      );
      self.postMessage({ signed });
      return;
    }
    if (data.inspectFeatures) {
      const features = inspectMeshFeatures(data.meshes, data.threshold, (done, total) =>
        self.postMessage({ progress: { done, total } })
      );
      self.postMessage({ features });
      return;
    }
    if (data.heat) {
      if (data.meshes) renderHeat = createHeatRenderer(data.meshes);
      const frame = renderHeat(data.heat);
      const transfers = [frame.depth.buffer, frame.distance.buffer, frame.pixels.buffer];
      if (data.heat.split) {
        // Identical projection and pixel grid. Only the two input meshes swap places.
        const other = renderHeat({ ...data.heat, group: 1 - data.heat.group });
        frame.other = other;
        transfers.push(other.depth.buffer, other.distance.buffer, other.pixels.buffer);
      }
      self.postMessage(frame, transfers);
      return;
    }
    const report = await analyzeSubmission(data);
    self.postMessage({ report }, report.map_geometry?.map((a) => a.buffer) ?? []);
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
