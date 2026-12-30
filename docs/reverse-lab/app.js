const workerSource="if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', {\n  configurable:true, writable:true,\n  value:function (o,k) {return Object.prototype.hasOwnProperty.call(o,k);}\n});\nif (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', {\n  configurable:true, writable:true,\n  value:function (index) {\n    var i=Math.trunc(Number(index)) || 0;\n    if (i<0) i+=this.length;\n    return i<0 || i>=this.length ? undefined : this[i];\n  }\n});\n// ISO 10303-21 reader for single analytic B-reps. Coordinates and all lengths\n// returned here are in mm. Never skip a face, infer a unit or repair geometry.\nfunction isStepBuffer(buffer) {\n  return (\n    buffer instanceof ArrayBuffer &&\n    /^\\s*ISO-10303-21\\s*;/i.test(\n      new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(96, buffer.byteLength)))\n    )\n  );\n}\n\nfunction parseStep(buffer) {\n  const error = (text) => {\n    throw new Error('STEP · ' + text);\n  };\n  const requireStep = (ok, text = 'Повреждённая или неполная геометрия.') => {\n    if (!ok) error(text);\n  };\n  const unsupported = (text) => error(text + ' Для такой детали экспортируйте из САПР STL с известной точностью.');\n  requireStep(isStepBuffer(buffer), 'Не найден заголовок ISO-10303-21.');\n  requireStep(buffer.byteLength <= 16 * 1024 * 1024, 'Файл превышает лимит 16 МБ.');\n\n  // A bounded Part 21 tokenizer. Quoted labels (including escaped apostrophes)\n  // and comments never enter the entity graph as executable syntax.\n  const text = new TextDecoder('latin1').decode(buffer).replace(/^ï»¿/, '');\n  const token =\n    /\\s+|\\/\\*[\\s\\S]*?\\*\\/|'(?:[^']|'')*'|#[0-9]+|\\.[A-Z0-9_]+\\.|[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:E[+-]?\\d+)?|[A-Z_][A-Z_0-9-]*|[(),;=*$]/iy;\n  let index = 0,\n    budget = 2400000;\n  function next() {\n    while (index < text.length) {\n      requireStep(--budget > 0, 'Слишком много элементов в файле.');\n      token.lastIndex = index;\n      const match = token.exec(text);\n      if (!match) error('Ошибка формата около позиции ' + index + '.');\n      index = token.lastIndex;\n      const raw = match[0];\n      if (raw.startsWith('/*') || /^\\s/.test(raw)) continue;\n      if (raw[0] === \"'\") return \"''\";\n      requireStep(raw.length < 128, 'Слишком длинная лексема.');\n      return raw.toUpperCase();\n    }\n    return '';\n  }\n  let current = next();\n  const take = () => {\n    const val = current;\n    current = next();\n    return val;\n  };\n  const expect = (symbol) =>\n    requireStep(take() === symbol, 'Неверная структура данных около позиции ' + index + '.');\n  const idPattern = /^#[1-9]\\d*$/;\n  function call(depth) {\n    requireStep(/^[A-Z_][A-Z0-9_]*$/.test(current), 'Ошибка чтения типа объекта.');\n    return { type: take(), args: list(depth + 1) };\n  }\n  function list(depth) {\n    requireStep(depth < 28, 'Слишком глубокая вложенность параметров.');\n    expect('(');\n    const arr = [];\n    if (current !== ')')\n      for (;;) {\n        if (current === '(') arr.push(list(depth + 1));\n        else if (/^[A-Z_]/.test(current)) arr.push(call(depth + 1));\n        else if (idPattern.test(current) || /^\\.[A-Z_0-9]+\\.$/.test(current) || [\"''\", '*', '$'].includes(current))\n          arr.push(take());\n        else {\n          requireStep(current !== '' && Number.isFinite(+current), 'Неверное значение параметра.');\n          arr.push(+take());\n        }\n        if (current !== ',') break;\n        take();\n      }\n    expect(')');\n    return arr;\n  }\n\n  expect('ISO-10303-21');\n  expect(';');\n  expect('HEADER');\n  expect(';');\n  let fileSchema = false;\n  while (current !== 'ENDSEC') {\n    if (call(0).type === 'FILE_SCHEMA') fileSchema = true;\n    expect(';');\n  }\n  requireStep(fileSchema, 'Не указана схема файла.');\n  expect('ENDSEC');\n  expect(';');\n  expect('DATA');\n  expect(';');\n  const entities = new Map(),\n    byType = new Map();\n  while (current !== 'ENDSEC') {\n    const id = take();\n    requireStep(idPattern.test(id) && !entities.has(id), 'Неверный или повторный идентификатор объекта.');\n    requireStep(entities.size < 120000, 'Слишком сложная модель.');\n    expect('=');\n    const parts = [];\n    if (current === '(') {\n      take();\n      while (current !== ')') parts.push(call(0));\n      take();\n    } else parts.push(call(0));\n    expect(';');\n    requireStep(parts.length && parts.length <= 30, 'Некорректная запись объекта.');\n    const record = { id, ...parts[0], parts };\n    entities.set(id, record);\n    for (const { type } of parts) {\n      if (!byType.has(type)) byType.set(type, []);\n      byType.get(type).push(record);\n    }\n  }\n  expect('ENDSEC');\n  expect(';');\n  expect('END-ISO-10303-21');\n  expect(';');\n  requireStep(current === '', 'Лишние секции после завершения файла.');\n  const all = (type) => byType.get(type) ?? [];\n  const part = (entity, type) => entity.parts.find((p) => p.type === type)?.args;\n  function get(id, type) {\n    const r = entities.get(id);\n    requireStep(\n      r && (!type || r.type === type),\n      'Отсутствует объект или нарушена связь ' + (typeof id === 'string' ? id : '') + '.'\n    );\n    return r;\n  }\n  const args = (id, type) => get(id, type).args;\n  const array = (list, min = 1, max = 20000) => {\n    requireStep(Array.isArray(list) && list.length >= min && list.length <= max, 'Неверное количество параметров.');\n    return list;\n  };\n  const flag = (val) => {\n    requireStep(val === '.T.' || val === '.F.', 'Неверное направление элемента.');\n    return val === '.T.';\n  };\n  const real = (val) => {\n    requireStep(Number.isFinite(val), 'Не указано число.');\n    return val;\n  };\n  const positive = (val) => {\n    requireStep(real(val) > 0, 'Требуется положительное значение.');\n    return val;\n  };\n\n  // Read only units assigned to the 3D context. A conversion such as inches\n  // may include additional SI definitions which are not the model unit.\n  const contexts = all('GLOBAL_UNIT_ASSIGNED_CONTEXT').filter(\n    (c) => part(c, 'GEOMETRIC_REPRESENTATION_CONTEXT')?.[0] === 3\n  );\n  requireStep(contexts.length > 0, 'Не заданы единицы трёхмерной модели.');\n  function unitValue(id, kind, depth = 0) {\n    requireStep(depth < 4, 'Циклическая связь единиц.');\n    const r = get(id);\n    const si = part(r, 'SI_UNIT');\n    if (si) {\n      const prefix = { $: 1, '.MILLI.': 1e-3, '.CENTI.': 1e-2, '.DECI.': 1e-1, '.MICRO.': 1e-6, '.KILO.': 1e3 }[\n        si[0]\n      ];\n      requireStep(\n        prefix && si[1] === (kind === 'LENGTH_UNIT' ? '.METRE.' : '.RADIAN.'),\n        'Ошибка единицы измерения SI.'\n      );\n      return prefix * (kind === 'LENGTH_UNIT' ? 1000 : 1);\n    }\n    const based = part(r, 'CONVERSION_BASED_UNIT');\n    requireStep(based, 'Неизвестная единица измерения.');\n    const factor = get(based[1]);\n    const measure =\n      part(factor, 'MEASURE_WITH_UNIT') ??\n      part(factor, kind === 'LENGTH_UNIT' ? 'LENGTH_MEASURE_WITH_UNIT' : 'PLANE_ANGLE_MEASURE_WITH_UNIT');\n    requireStep(\n      measure && measure[0]?.type === (kind === 'LENGTH_UNIT' ? 'LENGTH_MEASURE' : 'PLANE_ANGLE_MEASURE'),\n      'Неверный коэффициент единиц.'\n    );\n    return positive(measure[0].args[0]) * unitValue(measure[1], kind, depth + 1);\n  }\n  function unit(kind, optional = false) {\n    const values = contexts.map((c) => {\n      const ids = array(part(c, 'GLOBAL_UNIT_ASSIGNED_CONTEXT')[0], 1, 32).filter((id) => part(get(id), kind));\n      if (optional && !ids.length) return null;\n      requireStep(ids.length === 1, 'Неоднозначные единицы модели.');\n      return positive(unitValue(ids[0], kind));\n    });\n    requireStep(\n      values.every((v) => v === values[0]),\n      'Смешанные системы единиц в модели.'\n    );\n    return values[0];\n  }\n  const unitMM = unit('LENGTH_UNIT');\n  const angleUnit = unit('PLANE_ANGLE_UNIT', true);\n  const solids = [...all('MANIFOLD_SOLID_BREP'), ...all('FACETED_BREP')];\n  if (\n    solids.length !== 1 ||\n    all('CLOSED_SHELL').length !== 1 ||\n    [\n      'NEXT_ASSEMBLY_USAGE_OCCURRENCE',\n      'ITEM_DEFINED_TRANSFORMATION',\n      'MAPPED_ITEM',\n      'OPEN_SHELL',\n      'BREP_WITH_VOIDS',\n      'TESSELLATED_SHAPE_REPRESENTATION',\n      'SHELL_BASED_SURFACE_MODEL',\n      'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION',\n      'CSG_SOLID',\n      'EXTRUDED_AREA_SOLID',\n      'REVOLVED_AREA_SOLID',\n      'BOOLEAN_RESULT',\n    ].some((type) => all(type).length)\n  )\n    unsupported('Требуется одна деталь с замкнутой оболочкой B-rep без сборочных преобразований.');\n  // A geometric B-rep representation must link this solid to a unit context.\n  const representations = [\n    'ADVANCED_BREP_SHAPE_REPRESENTATION',\n    'FACETED_BREP_SHAPE_REPRESENTATION',\n    'SHAPE_REPRESENTATION',\n  ]\n    .flatMap((type) => all(type))\n    .filter((r) => Array.isArray(r.args[1]) && r.args[1].includes(solids[0].id));\n  requireStep(\n    representations.length > 0 && representations.every((r) => contexts.some((c) => c.id === r.args[2])),\n    'Для тела не найдена связь с системой единиц.'\n  );\n  const faceIds = array(args(solids[0].args[1], 'CLOSED_SHELL')[1], 1);\n  const faceSet = new Set(faceIds);\n  const faces = [...all('ADVANCED_FACE'), ...all('FACE_SURFACE'), ...all('FACE')];\n  requireStep(\n    faceIds.length === faces.length && faceSet.size === faceIds.length && faces.every((f) => faceSet.has(f.id)),\n    'Найдены неучтённые или повторные грани.'\n  );\n  const mesh = [],\n    chord = 0.001,\n    tau = 2 * Math.PI;\n  const cad = {\n    schema: 'reverse-lab-step-brep-1',\n    solids: 1,\n    faces: faces.length,\n    planes: 0,\n    cylinders: 0,\n    cones: 0,\n    spheres: 0,\n    tori: 0,\n    radii_mm: [],\n    cylinder_faces: [],\n    plane_faces: [],\n    sphere_faces: [],\n    torus_faces: [],\n    cone_faces: [],\n    size_mm: [],\n    unit_mm: unitMM,\n    chord_mm: chord,\n    triangles: 0,\n  };\n  const eps = 1e-6;\n  const mul = (a, s) => a.map((v) => v * s);\n  const plus = (a, b) => a.map((v, i) => v + b[i]);\n  const minus = (a, b) => a.map((v, i) => v - b[i]);\n  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];\n  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];\n  const length = (a) => Math.hypot(...a);\n  const normalize = (a) => mul(a, 1 / positive(length(a)));\n  const near = (a, b) => length(minus(a, b)) <= eps;\n  const vector = (id, type) => array(args(id, type)[1], 3, 3).map(real);\n  const point = (id) => {\n    const v = mul(vector(id, 'CARTESIAN_POINT'), unitMM);\n    requireStep(\n      v.every((x) => Math.abs(x) <= 1e6),\n      'Координата превышает 1 000 000 мм.'\n    );\n    return v;\n  };\n  const direction = (id) => normalize(vector(id, 'DIRECTION'));\n  function frame(z, origin, ref = null) {\n    const a = ref ?? (Math.abs(z[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0]);\n    const y = normalize(cross(z, a));\n    return { origin, z, x: normalize(cross(y, z)), y };\n  }\n  function placement(id) {\n    const [, o, z, x] = args(id, 'AXIS2_PLACEMENT_3D');\n    return frame(z === '$' ? [0, 0, 1] : direction(z), point(o), x === '$' ? null : direction(x));\n  }\n  function emit(a, b, c, normal) {\n    requireStep(mesh.length < 100000, 'Более 100 000 треугольников после разбиения.');\n    const ab = minus(b, a),\n      ac = minus(c, a),\n      n = cross(ab, ac);\n    requireStep(\n      length(n) > 1e-8 * length(ab) * length(ac) && Math.abs(dot(n, normal)) > 0,\n      'После разбиения получена вырожденная грань.'\n    );\n    mesh.push(dot(n, normal) > 0 ? [...a, ...b, ...c] : [...a, ...c, ...b]);\n  }\n  const vertex = (id) => point(args(id, 'VERTEX_POINT')[1]);\n  const edgeCache = new Map();\n  let totalSegments = 0,\n    visits = 0;\n  function makeEdge(id) {\n    const [, start, end, shape, sense] = args(id, 'EDGE_CURVE');\n    const a = vertex(start),\n      b = vertex(end),\n      forward = flag(sense);\n    let curve = get(shape);\n    if (['SURFACE_CURVE', 'SEAM_CURVE'].includes(curve.type)) curve = get(curve.args[1]);\n    if (curve.type === 'LINE') {\n      const origin = point(curve.args[1]);\n      const [, dir, mag] = args(curve.args[2], 'VECTOR');\n      positive(mag);\n      const d = direction(dir);\n      requireStep(\n        [a, b].every((p) => length(cross(minus(p, origin), d)) < eps) &&\n          dot(minus(b, a), d) * (forward ? 1 : -1) > 0,\n        'Отрезок не согласован с вершинами ' + id + '.'\n      );\n      return { points: [a, b] };\n    }\n    if (curve.type !== 'CIRCLE') unsupported('Ребро ' + id + ' типа ' + curve.type + ' не поддерживается.');\n    const { origin, z } = placement(curve.args[1]);\n    const radius = positive(curve.args[2]) * unitMM;\n    const axis = mul(z, forward ? 1 : -1);\n    const u = minus(a, origin),\n      v = minus(b, origin);\n    requireStep(\n      [u, v].every((p) => Math.abs(dot(p, axis)) < eps && Math.abs(length(p) - radius) < eps),\n      'Круговая кромка ' + id + ' не согласована с вершинами.'\n    );\n    const x = normalize(u),\n      y = normalize(cross(axis, x));\n    let sweep = start === end ? tau : Math.atan2(dot(v, y), dot(v, x));\n    if (sweep < 0) sweep += tau;\n    requireStep(sweep > 1e-10, 'Дуга нулевой длины.');\n    // Uniform angular step; at least 64 segments on a full turn. Rounded\n    // quadrants reproduce axis-aligned extrema when the seam is axial.\n    const delta = Math.min(tau / 64, 2 * Math.acos(Math.max(0, 1 - chord / radius)));\n    const n = sweep === tau ? 4 * Math.ceil(sweep / delta / 4) : Math.max(1, Math.ceil(sweep / delta - 1e-10));\n    totalSegments += n;\n    requireStep(n <= 10000 && totalSegments <= 100000, 'Слишком много сегментов кривых.');\n    const points = [a];\n    for (let i = 1; i < n; i++) {\n      const angle = (sweep * i) / n;\n      points.push(plus(origin, plus(mul(x, radius * Math.cos(angle)), mul(y, radius * Math.sin(angle)))));\n    }\n    points.push(b);\n    return { points, origin, axis, radius, sweep };\n  }\n  function loop(id) {\n    const bound = get(id);\n    requireStep(['FACE_BOUND', 'FACE_OUTER_BOUND'].includes(bound.type), 'Неизвестная граница.');\n    const loop = get(bound.args[1]);\n    if (loop.type === 'VERTEX_LOOP') return { pole: vertex(loop.args[1]), edges: [], points: [] };\n    const ids = array(loop.args[1]);\n    visits += ids.length;\n    requireStep(visits <= 240000, 'Превышен лимит рёбер.');\n    let edges;\n    if (loop.type === 'POLY_LOOP') {\n      const points = ids.map(point);\n      edges = points.map((p, i) => ({ points: [p, points[(i + 1) % points.length]] }));\n    } else {\n      if (loop.type !== 'EDGE_LOOP') unsupported('Не поддерживается контур ' + loop.type + '.');\n      edges = ids.map((ref) => {\n        const [, , , edgeId, orient] = args(ref, 'ORIENTED_EDGE');\n        if (!edgeCache.has(edgeId)) edgeCache.set(edgeId, makeEdge(edgeId));\n        const edge = edgeCache.get(edgeId);\n        visits += edge.points.length;\n        requireStep(visits <= 500000, 'Превышен лимит сегментов.');\n        return flag(orient) ? edge : { ...edge, points: edge.points.slice().reverse() };\n      });\n    }\n    requireStep(\n      edges.every((e, i) => near(e.points.at(-1), edges[(i + 1) % edges.length].points[0])),\n      'Незамкнутая граница ' + id + '.'\n    );\n    let points = edges.flatMap((edge) => edge.points.slice(0, -1));\n    if (!flag(bound.args[2])) points.reverse();\n    return { edges, points, outer: bound.type === 'FACE_OUTER_BOUND' };\n  }\n  // Planar faces with fine rounded holes otherwise create hundreds of long\n  // coplanar slivers. Insert a small regular set of interior Steiner points\n  // and locally improve triangles without moving any original boundary.\n  function improve(indices, coords, vertices, f) {\n    if (vertices.length < 80 || vertices.length > 8000) return;\n    const x = (i) => coords[2 * i],\n      y = (i) => coords[2 * i + 1];\n    let x0 = Infinity,\n      y0 = Infinity,\n      x1 = -Infinity,\n      y1 = -Infinity;\n    for (let i = 0; i < vertices.length; i++) {\n      x0 = Math.min(x0, x(i));\n      x1 = Math.max(x1, x(i));\n      y0 = Math.min(y0, y(i));\n      y1 = Math.max(y1, y(i));\n    }\n    const size = Math.max(x1 - x0, y1 - y0);\n    const step = size / 16;\n    const cross2 = (a, b, u, v) => (x(b) - x(a)) * (v - y(a)) - (y(b) - y(a)) * (u - x(a));\n    const delta = step * step * 1e-8;\n    for (let i = 0; i < 16; i++)\n      for (let j = 0; j < 16; j++) {\n        const u = x0 + step * (i + 0.381966),\n          v = y0 + step * (j + 0.414214);\n        if (u >= x1 || v >= y1) continue;\n        for (let pos = 0; pos < indices.length; pos += 3) {\n          const a = indices[pos],\n            b = indices[pos + 1],\n            c = indices[pos + 2];\n          if (cross2(a, b, u, v) <= delta || cross2(b, c, u, v) <= delta || cross2(c, a, u, v) <= delta) continue;\n          const idx = vertices.length;\n          vertices.push(plus(f.origin, plus(mul(f.x, u), mul(f.y, v))));\n          coords.push(u, v);\n          indices[pos + 2] = idx;\n          indices.push(b, c, idx, c, a, idx);\n          break;\n        }\n      }\n    const stride = vertices.length,\n      queue = [],\n      edges = new Map();\n    const next = (i) => (i % 3 === 2 ? i - 2 : i + 1);\n    const prev = (i) => (i % 3 === 0 ? i + 2 : i - 1);\n    const insert = (i) => {\n      edges.set(indices[i] * stride + indices[next(i)], i);\n      queue.push(i);\n    };\n    for (let i = 0; i < indices.length; i++) insert(i);\n    const sq = (a, b) => (x(a) - x(b)) ** 2 + (y(a) - y(b)) ** 2;\n    for (let pos = 0; pos < queue.length && pos < indices.length * 20; pos++) {\n      const i = queue[pos],\n        a = indices[i],\n        b = indices[next(i)],\n        c = indices[prev(i)];\n      const j = edges.get(b * stride + a);\n      if (j === undefined) continue;\n      const d = indices[prev(j)];\n      if (\n        c === d ||\n        sq(c, d) >= sq(a, b) * 0.99999 ||\n        cross2(c, d, x(b), y(b)) <= delta ||\n        cross2(d, c, x(a), y(a)) <= delta\n      )\n        continue;\n      edges.delete(a * stride + b);\n      edges.delete(b * stride + a);\n      indices[i] = d;\n      indices[j] = c;\n      for (const k of [i, next(i), prev(i), j, next(j), prev(j)]) insert(k);\n    }\n  }\n  function planar(id, loops, f, sign) {\n    if (!f) {\n      // FACETED_BREP defines the normal by its outer polygon.\n      const { points } = loops.find((l) => l.outer) ?? loops[0];\n      requireStep(loops.length === 1 || loops.some((l) => l.outer), 'Неизвестен внешний полигон.');\n      let n = [0, 0, 0];\n      for (let j = 1; j + 1 < points.length; j++)\n        n = plus(n, cross(minus(points[j], points[0]), minus(points[j + 1], points[0])));\n      f = frame(normalize(n), points[0]);\n    }\n    const { x, y, z, origin } = f;\n    const normal = mul(z, sign);\n    const contours = loops\n      .map(({ points, outer }) => {\n        const xy = array(points, 3, 20000).map((p) => {\n          const offset = minus(p, origin);\n          requireStep(Math.abs(dot(z, offset)) < eps, 'Контур ' + id + ' выходит за пределы плоскости.');\n          return [dot(x, offset), dot(y, offset)];\n        });\n        const area =\n          Math.abs(\n            xy.reduce((sum, [u, v], i) => {\n              const [u1, v1] = xy[(i + 1) % xy.length];\n              return sum + u * v1 - v * u1;\n            }, 0)\n          ) / 2;\n        requireStep(area > 0, 'Нулевая площадь контура ' + id + '.');\n        return { points, xy, area, outer };\n      })\n      .sort((a, b) => b.area - a.area);\n    requireStep(\n      contours.slice(1).every((c) => !c.outer),\n      'Внутренний контур помечен как внешний.'\n    );\n    const coords = [],\n      holes = [],\n      vertices = [];\n    for (const c of contours) {\n      if (vertices.length) holes.push(vertices.length);\n      for (const xy of c.xy) coords.push(...xy);\n      for (const p of c.points) vertices.push(p);\n    }\n    requireStep(vertices.length <= 20000, 'Слишком сложная граница плоскости.');\n    const indices = stepPolygon.earcut(coords, holes, 2);\n    requireStep(\n      indices.length && stepPolygon.deviation(coords, holes, 2, indices) < 1e-8,\n      'Невозможно разбить грань ' + id + ' с сохранением площади и отверстий.'\n    );\n    improve(indices, coords, vertices, f);\n    for (let i = 0; i < indices.length; i += 3)\n      emit(vertices[indices[i]], vertices[indices[i + 1]], vertices[indices[i + 2]], normal);\n    cad.planes++;\n    cad.plane_faces.push({ id, origin_mm: origin, normal, inner_loops: holes.length });\n  }\n\n  // Two circular borders and zero or two straight generators. The zipper\n  // triangulation also preserves different segment counts on a chamfer.\n  function ruled(id, loops, surf, sign) {\n    const { origin, z } = placement(surf.args[1]);\n    const cylinder = surf.type === 'CYLINDRICAL_SURFACE';\n    const radius = real(surf.args[2]) * unitMM;\n    if (!cylinder) requireStep(angleUnit, 'Неизвестны угловые единицы конуса.');\n    const angle = cylinder ? 0 : real(surf.args[3]) * angleUnit;\n    requireStep(radius >= 0 && Math.abs(angle) < Math.PI / 2, 'Некорректный конус или цилиндр.');\n    const edges = loops.flatMap((l) => l.edges);\n    const arcs = edges.filter((e) => e.radius);\n    if (\n      arcs.length !== 2 ||\n      !((edges.length === 4 && loops.length === 1) || (edges.length === 2 && loops.length === 2))\n    )\n      unsupported('Составная или пересечённая поверхность ' + id + ' не поддерживается.');\n    const [a, b] = arcs;\n    for (const arc of arcs) {\n      const offset = minus(arc.origin, origin);\n      requireStep(\n        length(cross(offset, z)) < eps &&\n          length(cross(arc.axis, z)) < eps &&\n          Math.abs(radius + Math.tan(angle) * dot(offset, z) - arc.radius) < eps,\n        'Кромка и поверхность ' + id + ' не согласованы по оси или радиусу.'\n      );\n    }\n    const diff = minus(b.origin, a.origin),\n      axis = normalize(diff),\n      span = length(diff);\n    requireStep(\n      Math.abs(a.sweep - b.sweep) < 1e-8 && (loops.length === 1 || a.sweep === tau),\n      'Разные углы кромок ' + id + '.'\n    );\n    const radial = (p, c) => normalize(minus(p, c.origin));\n    const u = a.points,\n      v = b.points.slice();\n    const travel = (points, arc) => dot(cross(radial(points[0], arc), radial(points[1], arc)), axis);\n    if (travel(u, a) * travel(v, b) < 0) v.reverse();\n    if (!near(radial(u[0], a), radial(v[0], b)) || !near(radial(u.at(-1), a), radial(v.at(-1), b)))\n      unsupported('Угловое смещение швов ' + id + '.');\n    // Reject a swapped diagonal or an oblique boundary instead of bridging it.\n    for (const edge of edges.filter((e) => !e.radius)) {\n      const [p, q] = edge.points;\n      requireStep(\n        [0, -1].some((k) => (near(p, u.at(k)) && near(q, v.at(k))) || (near(q, u.at(k)) && near(p, v.at(k)))),\n        'Смещённое ребро поверхности ' + id + '.'\n      );\n    }\n    const n = u.length - 1,\n      m = v.length - 1;\n    let i = 0,\n      j = 0;\n    while (i < n || j < m) {\n      const normal = mul(radial(u[i], a), sign);\n      if (j === m || (i < n && (i + 1) * m <= (j + 1) * n)) {\n        emit(u[i], v[j], u[i + 1], normal);\n        i++;\n      } else {\n        emit(u[i], v[j], v[j + 1], normal);\n        j++;\n      }\n    }\n    if (cylinder) {\n      cad.cylinders++;\n      cad.cylinder_faces.push({\n        id,\n        origin_mm: a.origin,\n        axis,\n        span_mm: span,\n        radius_mm: radius,\n        internal: sign < 0,\n        sweep_deg: (a.sweep * 360) / tau,\n      });\n    } else {\n      cad.cones++;\n      cad.cone_faces.push({\n        id,\n        origin_mm: a.origin,\n        axis,\n        span_mm: span,\n        radii_mm: [a.radius, b.radius],\n        internal: sign < 0,\n        semi_angle_deg: (angle * 360) / tau,\n      });\n    }\n  }\n\n  // Three great-circle quarter arcs form the spherical corner of a box\n  // fillet. Reuse their exact boundary samples to avoid numerical cracks.\n  function spherePatch(ab, bc, ca, origin, radius, sign) {\n    const n = ab.length - 1;\n    requireStep(\n      n === bc.length - 1 && n === ca.length - 1 && n * n + mesh.length <= 100000,\n      'Слишком сложная сферическая грань.'\n    );\n    const tri = (a, b, c) => emit(a, b, c, mul(minus(a, origin), sign));\n    let last = [ab[0]];\n    for (let i = 1; i <= n; i++) {\n      let row = bc;\n      if (i < n) {\n        const p = ab[i],\n          q = ca[n - i];\n        const u = normalize(minus(p, origin)),\n          w = normalize(minus(q, origin));\n        const v = normalize(minus(w, mul(u, dot(w, u))));\n        const arc = Math.acos(Math.max(-1, Math.min(1, dot(u, w))));\n        row = [p];\n        for (let j = 1; j < i; j++) {\n          const t = (arc * j) / i;\n          row.push(plus(origin, mul(plus(mul(u, Math.cos(t)), mul(v, Math.sin(t))), radius)));\n        }\n        row.push(q);\n      }\n      for (let j = 0; j < i; j++) {\n        tri(last[j], row[j], row[j + 1]);\n        if (j > 0) tri(last[j - 1], last[j], row[j]);\n      }\n      last = row;\n    }\n  }\n  function spherical(id, loops, surf, sign) {\n    const { origin, x, y, z } = placement(surf.args[1]);\n    const radius = positive(surf.args[2]) * unitMM;\n    if (loops.length === 1 && loops[0].pole && faces.length === 1) {\n      requireStep(Math.abs(length(minus(loops[0].pole, origin)) - radius) <= eps, 'Полюс вне сферы.');\n      const n = Math.max(16, Math.ceil(tau / 8 / Math.acos(Math.max(0, 1 - chord / radius))));\n      requireStep(8 * n * n <= 100000, 'Превышен лимит разбиения сферы.');\n      // Reuse each edge for the two adjacent octants.\n      const octant = (u, v) =>\n        Array.from({ length: n + 1 }, (_, i) => {\n          const angle = (i * tau) / (4 * n);\n          const dir = i === 0 ? u : i === n ? v : plus(mul(u, Math.cos(angle)), mul(v, Math.sin(angle)));\n          return plus(origin, mul(dir, radius));\n        });\n      for (const i of [1, -1])\n        for (const j of [1, -1])\n          for (const k of [1, -1]) {\n            const a = mul(x, i),\n              b = mul(y, j),\n              c = mul(z, k);\n            spherePatch(octant(a, b), octant(b, c), octant(c, a), origin, radius, sign);\n          }\n    } else {\n      const edges = loops[0].edges;\n      if (\n        loops.length !== 1 ||\n        edges.length !== 3 ||\n        !edges.every(\n          (e) =>\n            e.radius &&\n            Math.abs(e.sweep - tau / 4) < 1e-8 &&\n            near(e.origin, origin) &&\n            Math.abs(e.radius - radius) < eps\n        )\n      )\n        unsupported('Составная сферическая поверхность ' + id + '.');\n      spherePatch(...edges.map((e) => e.points), origin, radius, sign);\n    }\n    cad.spheres++;\n    cad.sphere_faces.push({ id, origin_mm: origin, radius_mm: radius, internal: sign < 0 });\n  }\n\n  // A circular profile swept around an axis with two trimmed circular rims.\n  // Reject offsets and intersections for which the simple grid is invalid.\n  function toroidal(id, loops, surf, sign) {\n    const { origin, z } = placement(surf.args[1]);\n    const major = positive(surf.args[2]) * unitMM,\n      minor = positive(surf.args[3]) * unitMM;\n    const edges = loops[0].edges;\n    if (loops.length !== 1 || edges.length !== 4 || !edges.every((e) => e.radius) || major <= minor)\n      unsupported('Сложная тороидальная грань ' + id + '.');\n    const axial = (e) => length(cross(e.axis, z)) < eps;\n    const [a, d, b, c] = axial(edges[0]) ? edges : edges.slice(1).concat(edges[0]);\n    requireStep(\n      axial(a) &&\n        axial(b) &&\n        !axial(c) &&\n        !axial(d) &&\n        Math.abs(a.sweep - b.sweep) < 1e-8 &&\n        Math.abs(c.radius - minor) < eps &&\n        Math.abs(d.radius - minor) < eps &&\n        Math.abs(c.sweep - d.sweep) < 1e-8 &&\n        c.points.length === d.points.length,\n      'Несогласованные кромки тора ' + id + '.'\n    );\n    const shift = (p) => minus(p, origin),\n      height = (p) => dot(shift(p), z);\n    const xy = (p) => minus(shift(p), mul(z, height(p)));\n    const radial = (p) => normalize(xy(p));\n    const center = (p) => plus(origin, mul(radial(p), major));\n    const u = radial(a.points[0]),\n      v = cross(z, u);\n    const sweep = Math.sign(dot(radial(a.points[1]), v)) * a.sweep;\n    requireStep(\n      [a, b].every((e) => length(xy(e.origin)) < eps),\n      'Смещённая ось тора ' + id + '.'\n    );\n    const left = c.points.slice().reverse(),\n      right = d.points;\n    const levels = left.length - 1;\n    requireStep(\n      near(center(left[0]), c.origin) && near(center(right[0]), d.origin),\n      'Смещённая кромка тора ' + id + '.'\n    );\n    const inc = Math.min(tau / 64, 2 * Math.acos(Math.max(0, 1 - chord / (major + minor))));\n    const count = Math.ceil(Math.abs(sweep) / inc);\n    requireStep(2 * count * (levels - 1) <= 100000, 'Превышен лимит разбиения тора.');\n    const at = (t) => plus(mul(u, Math.cos(sweep * t)), mul(v, Math.sin(sweep * t)));\n    const tri = (p, q, r) => emit(p, q, r, mul(minus(p, center(p)), sign));\n    let last = null;\n    for (let i = 0; i <= levels; i++) {\n      const r = length(xy(left[i])),\n        h = height(left[i]);\n      const o = plus(origin, mul(z, h));\n      requireStep(\n        Math.abs(Math.hypot(r - major, h) - minor) < eps &&\n          near(left[i], plus(o, mul(u, r))) &&\n          near(right[i], plus(o, mul(at(1), r))),\n        'Неверный профиль тора ' + id + '.'\n      );\n      let row;\n      if (i === 0 || i === levels) {\n        row = i === 0 ? a.points : b.points.slice().reverse();\n        requireStep(\n          row.every((p, j) => near(p, plus(o, mul(at(j / (row.length - 1)), r)))),\n          'Неверная дуга тора ' + id + '.'\n        );\n      } else {\n        row = [left[i]];\n        for (let j = 1; j < count; j++) row.push(plus(o, mul(at(j / count), r)));\n        row.push(right[i]);\n      }\n      if (last) {\n        const n = last.length - 1,\n          m = row.length - 1;\n        let j = 0,\n          k = 0;\n        while (j < n || k < m) {\n          if (k === m || (j < n && (j + 1) * m <= (k + 1) * n)) {\n            tri(last[j], row[k], last[j + 1]);\n            j++;\n          } else {\n            tri(last[j], row[k], row[k + 1]);\n            k++;\n          }\n        }\n      }\n      last = row;\n    }\n    cad.tori++;\n    cad.torus_faces.push({\n      id,\n      origin_mm: origin,\n      axis: z,\n      major_radius_mm: major,\n      minor_radius_mm: minor,\n      internal: sign < 0,\n    });\n  }\n  for (const id of faceIds) {\n    const face = get(id),\n      plain = face.type === 'FACE';\n    const surface = plain ? null : get(face.args[2]),\n      sign = plain || flag(face.args[3]) ? 1 : -1;\n    const kind = surface?.type;\n    if (\n      !plain &&\n      !['PLANE', 'CYLINDRICAL_SURFACE', 'CONICAL_SURFACE', 'SPHERICAL_SURFACE', 'TOROIDAL_SURFACE'].includes(kind)\n    )\n      unsupported('Не поддерживается поверхность ' + kind + ' грани ' + id + '.');\n    const loops = array(face.args[1], 1, 1000).map(loop);\n    if (loops.some((l) => l.pole) && !(kind === 'SPHERICAL_SURFACE' && loops.length === 1 && faces.length === 1))\n      unsupported('Не поддерживается точечный контур грани ' + id + '.');\n    if (plain || kind === 'PLANE') planar(id, loops, plain ? null : placement(surface.args[1]), sign);\n    else if (kind === 'SPHERICAL_SURFACE') spherical(id, loops, surface, sign);\n    else if (kind === 'TOROIDAL_SURFACE') toroidal(id, loops, surface, sign);\n    else ruled(id, loops, surface, sign);\n  }\n\n  // Check that every tessellated edge has two opposite incidences. Relying\n  // only on CLOSED_SHELL would accept holes introduced by corrupt boundaries.\n  const lo = [Infinity, Infinity, Infinity],\n    hi = [-Infinity, -Infinity, -Infinity],\n    pairs = new Map();\n  const base = mesh[0].slice(0, 3);\n  let volume6 = 0;\n  for (const t of mesh) {\n    const a = t.slice(0, 3),\n      b = t.slice(3, 6),\n      c = t.slice(6, 9);\n    volume6 += dot(minus(a, base), cross(minus(b, base), minus(c, base)));\n    const keys = [a.join(','), b.join(','), c.join(',')];\n    for (let i = 0; i < 3; i++) {\n      lo[i] = Math.min(lo[i], a[i], b[i], c[i]);\n      hi[i] = Math.max(hi[i], a[i], b[i], c[i]);\n      const p = keys[i],\n        q = keys[(i + 1) % 3],\n        pos = p < q;\n      const key = pos ? p + '|' + q : q + '|' + p,\n        bit = pos ? 1 : 2;\n      const previous = pairs.get(key) ?? 0;\n      requireStep(!(previous & bit), 'Повторное ребро или неверная ориентация оболочки.');\n      pairs.set(key, previous | bit);\n    }\n  }\n  requireStep(\n    pairs.size * 2 === mesh.length * 3 && volume6 > 0,\n    'После разбиения оболочка не замкнута или вывернута.'\n  );\n  cad.volume_mesh_mm3 = volume6 / 6;\n  cad.radii_mm = [\n    ...new Set([\n      ...cad.cylinder_faces.map((f) => f.radius_mm),\n      ...cad.sphere_faces.map((f) => f.radius_mm),\n      ...cad.torus_faces.map((f) => f.minor_radius_mm),\n    ]),\n  ].sort((a, b) => a - b);\n  cad.size_mm = hi.map((x, i) => x - lo[i]);\n  cad.triangles = mesh.length;\n  return { mesh, cad };\n}\n\n/* Mapbox Earcut 3.0.2 (https://github.com/mapbox/earcut/tree/v3.0.2).\n   Bundled for offline use. Removed flatten and wrapped as a private namespace.\nISC License\n\nCopyright (c) 2024, Mapbox\n\nPermission to use, copy, modify, and/or distribute this software for any purpose\nwith or without fee is hereby granted, provided that the above copyright notice\nand this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH\nREGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND\nFITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,\nINDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS\nOF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER\nTORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF\nTHIS SOFTWARE.\n*/\nconst stepPolygon = (() => {\n  function earcut(data, holeIndices, dim = 2) {\n    const hasHoles = holeIndices && holeIndices.length;\n    const outerLen = hasHoles ? holeIndices[0] * dim : data.length;\n    let outerNode = linkedList(data, 0, outerLen, dim, true);\n    const triangles = [];\n\n    if (!outerNode || outerNode.next === outerNode.prev) return triangles;\n\n    let minX, minY, invSize;\n\n    if (hasHoles) outerNode = eliminateHoles(data, holeIndices, outerNode, dim);\n\n    // if the shape is not too simple, we'll use z-order curve hash later; calculate polygon bbox\n    if (data.length > 80 * dim) {\n      minX = data[0];\n      minY = data[1];\n      let maxX = minX;\n      let maxY = minY;\n\n      for (let i = dim; i < outerLen; i += dim) {\n        const x = data[i];\n        const y = data[i + 1];\n        if (x < minX) minX = x;\n        if (y < minY) minY = y;\n        if (x > maxX) maxX = x;\n        if (y > maxY) maxY = y;\n      }\n\n      // minX, minY and invSize are later used to transform coords into integers for z-order calculation\n      invSize = Math.max(maxX - minX, maxY - minY);\n      invSize = invSize !== 0 ? 32767 / invSize : 0;\n    }\n\n    earcutLinked(outerNode, triangles, dim, minX, minY, invSize, 0);\n\n    return triangles;\n  }\n\n  // create a circular doubly linked list from polygon points in the specified winding order\n  function linkedList(data, start, end, dim, clockwise) {\n    let last;\n\n    if (clockwise === signedArea(data, start, end, dim) > 0) {\n      for (let i = start; i < end; i += dim) last = insertNode((i / dim) | 0, data[i], data[i + 1], last);\n    } else {\n      for (let i = end - dim; i >= start; i -= dim) last = insertNode((i / dim) | 0, data[i], data[i + 1], last);\n    }\n\n    if (last && equals(last, last.next)) {\n      removeNode(last);\n      last = last.next;\n    }\n\n    return last;\n  }\n\n  // eliminate colinear or duplicate points\n  function filterPoints(start, end) {\n    if (!start) return start;\n    if (!end) end = start;\n\n    let p = start,\n      again;\n    do {\n      again = false;\n\n      if (!p.steiner && (equals(p, p.next) || area(p.prev, p, p.next) === 0)) {\n        removeNode(p);\n        p = end = p.prev;\n        if (p === p.next) break;\n        again = true;\n      } else {\n        p = p.next;\n      }\n    } while (again || p !== end);\n\n    return end;\n  }\n\n  // main ear slicing loop which triangulates a polygon (given as a linked list)\n  function earcutLinked(ear, triangles, dim, minX, minY, invSize, pass) {\n    if (!ear) return;\n\n    // interlink polygon nodes in z-order\n    if (!pass && invSize) indexCurve(ear, minX, minY, invSize);\n\n    let stop = ear;\n\n    // iterate through ears, slicing them one by one\n    while (ear.prev !== ear.next) {\n      const prev = ear.prev;\n      const next = ear.next;\n\n      if (invSize ? isEarHashed(ear, minX, minY, invSize) : isEar(ear)) {\n        triangles.push(prev.i, ear.i, next.i); // cut off the triangle\n\n        removeNode(ear);\n\n        // skipping the next vertex leads to less sliver triangles\n        ear = next.next;\n        stop = next.next;\n\n        continue;\n      }\n\n      ear = next;\n\n      // if we looped through the whole remaining polygon and can't find any more ears\n      if (ear === stop) {\n        // try filtering points and slicing again\n        if (!pass) {\n          earcutLinked(filterPoints(ear), triangles, dim, minX, minY, invSize, 1);\n\n          // if this didn't work, try curing all small self-intersections locally\n        } else if (pass === 1) {\n          ear = cureLocalIntersections(filterPoints(ear), triangles);\n          earcutLinked(ear, triangles, dim, minX, minY, invSize, 2);\n\n          // as a last resort, try splitting the remaining polygon into two\n        } else if (pass === 2) {\n          splitEarcut(ear, triangles, dim, minX, minY, invSize);\n        }\n\n        break;\n      }\n    }\n  }\n\n  // check whether a polygon node forms a valid ear with adjacent nodes\n  function isEar(ear) {\n    const a = ear.prev,\n      b = ear,\n      c = ear.next;\n\n    if (area(a, b, c) >= 0) return false; // reflex, can't be an ear\n\n    // now make sure we don't have other points inside the potential ear\n    const ax = a.x,\n      bx = b.x,\n      cx = c.x,\n      ay = a.y,\n      by = b.y,\n      cy = c.y;\n\n    // triangle bbox\n    const x0 = Math.min(ax, bx, cx),\n      y0 = Math.min(ay, by, cy),\n      x1 = Math.max(ax, bx, cx),\n      y1 = Math.max(ay, by, cy);\n\n    let p = c.next;\n    while (p !== a) {\n      if (\n        p.x >= x0 &&\n        p.x <= x1 &&\n        p.y >= y0 &&\n        p.y <= y1 &&\n        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p.x, p.y) &&\n        area(p.prev, p, p.next) >= 0\n      )\n        return false;\n      p = p.next;\n    }\n\n    return true;\n  }\n\n  function isEarHashed(ear, minX, minY, invSize) {\n    const a = ear.prev,\n      b = ear,\n      c = ear.next;\n\n    if (area(a, b, c) >= 0) return false; // reflex, can't be an ear\n\n    const ax = a.x,\n      bx = b.x,\n      cx = c.x,\n      ay = a.y,\n      by = b.y,\n      cy = c.y;\n\n    // triangle bbox\n    const x0 = Math.min(ax, bx, cx),\n      y0 = Math.min(ay, by, cy),\n      x1 = Math.max(ax, bx, cx),\n      y1 = Math.max(ay, by, cy);\n\n    // z-order range for the current triangle bbox;\n    const minZ = zOrder(x0, y0, minX, minY, invSize),\n      maxZ = zOrder(x1, y1, minX, minY, invSize);\n\n    let p = ear.prevZ,\n      n = ear.nextZ;\n\n    // look for points inside the triangle in both directions\n    while (p && p.z >= minZ && n && n.z <= maxZ) {\n      if (\n        p.x >= x0 &&\n        p.x <= x1 &&\n        p.y >= y0 &&\n        p.y <= y1 &&\n        p !== a &&\n        p !== c &&\n        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p.x, p.y) &&\n        area(p.prev, p, p.next) >= 0\n      )\n        return false;\n      p = p.prevZ;\n\n      if (\n        n.x >= x0 &&\n        n.x <= x1 &&\n        n.y >= y0 &&\n        n.y <= y1 &&\n        n !== a &&\n        n !== c &&\n        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, n.x, n.y) &&\n        area(n.prev, n, n.next) >= 0\n      )\n        return false;\n      n = n.nextZ;\n    }\n\n    // look for remaining points in decreasing z-order\n    while (p && p.z >= minZ) {\n      if (\n        p.x >= x0 &&\n        p.x <= x1 &&\n        p.y >= y0 &&\n        p.y <= y1 &&\n        p !== a &&\n        p !== c &&\n        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p.x, p.y) &&\n        area(p.prev, p, p.next) >= 0\n      )\n        return false;\n      p = p.prevZ;\n    }\n\n    // look for remaining points in increasing z-order\n    while (n && n.z <= maxZ) {\n      if (\n        n.x >= x0 &&\n        n.x <= x1 &&\n        n.y >= y0 &&\n        n.y <= y1 &&\n        n !== a &&\n        n !== c &&\n        pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, n.x, n.y) &&\n        area(n.prev, n, n.next) >= 0\n      )\n        return false;\n      n = n.nextZ;\n    }\n\n    return true;\n  }\n\n  // go through all polygon nodes and cure small local self-intersections\n  function cureLocalIntersections(start, triangles) {\n    let p = start;\n    do {\n      const a = p.prev,\n        b = p.next.next;\n\n      if (!equals(a, b) && intersects(a, p, p.next, b) && locallyInside(a, b) && locallyInside(b, a)) {\n        triangles.push(a.i, p.i, b.i);\n\n        // remove two nodes involved\n        removeNode(p);\n        removeNode(p.next);\n\n        p = start = b;\n      }\n      p = p.next;\n    } while (p !== start);\n\n    return filterPoints(p);\n  }\n\n  // try splitting polygon into two and triangulate them independently\n  function splitEarcut(start, triangles, dim, minX, minY, invSize) {\n    // look for a valid diagonal that divides the polygon into two\n    let a = start;\n    do {\n      let b = a.next.next;\n      while (b !== a.prev) {\n        if (a.i !== b.i && isValidDiagonal(a, b)) {\n          // split the polygon in two by the diagonal\n          let c = splitPolygon(a, b);\n\n          // filter colinear points around the cuts\n          a = filterPoints(a, a.next);\n          c = filterPoints(c, c.next);\n\n          // run earcut on each half\n          earcutLinked(a, triangles, dim, minX, minY, invSize, 0);\n          earcutLinked(c, triangles, dim, minX, minY, invSize, 0);\n          return;\n        }\n        b = b.next;\n      }\n      a = a.next;\n    } while (a !== start);\n  }\n\n  // link every hole into the outer loop, producing a single-ring polygon without holes\n  function eliminateHoles(data, holeIndices, outerNode, dim) {\n    const queue = [];\n\n    for (let i = 0, len = holeIndices.length; i < len; i++) {\n      const start = holeIndices[i] * dim;\n      const end = i < len - 1 ? holeIndices[i + 1] * dim : data.length;\n      const list = linkedList(data, start, end, dim, false);\n      if (list === list.next) list.steiner = true;\n      queue.push(getLeftmost(list));\n    }\n\n    queue.sort(compareXYSlope);\n\n    // process holes from left to right\n    for (let i = 0; i < queue.length; i++) {\n      outerNode = eliminateHole(queue[i], outerNode);\n    }\n\n    return outerNode;\n  }\n\n  function compareXYSlope(a, b) {\n    let result = a.x - b.x;\n    // when the left-most point of 2 holes meet at a vertex, sort the holes counterclockwise so that when we find\n    // the bridge to the outer shell is always the point that they meet at.\n    if (result === 0) {\n      result = a.y - b.y;\n      if (result === 0) {\n        const aSlope = (a.next.y - a.y) / (a.next.x - a.x);\n        const bSlope = (b.next.y - b.y) / (b.next.x - b.x);\n        result = aSlope - bSlope;\n      }\n    }\n    return result;\n  }\n\n  // find a bridge between vertices that connects hole with an outer ring and link it\n  function eliminateHole(hole, outerNode) {\n    const bridge = findHoleBridge(hole, outerNode);\n    if (!bridge) {\n      return outerNode;\n    }\n\n    const bridgeReverse = splitPolygon(bridge, hole);\n\n    // filter collinear points around the cuts\n    filterPoints(bridgeReverse, bridgeReverse.next);\n    return filterPoints(bridge, bridge.next);\n  }\n\n  // David Eberly's algorithm for finding a bridge between hole and outer polygon\n  function findHoleBridge(hole, outerNode) {\n    let p = outerNode;\n    const hx = hole.x;\n    const hy = hole.y;\n    let qx = -Infinity;\n    let m;\n\n    // find a segment intersected by a ray from the hole's leftmost point to the left;\n    // segment's endpoint with lesser x will be potential connection point\n    // unless they intersect at a vertex, then choose the vertex\n    if (equals(hole, p)) return p;\n    do {\n      if (equals(hole, p.next)) return p.next;\n      else if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {\n        const x = p.x + ((hy - p.y) * (p.next.x - p.x)) / (p.next.y - p.y);\n        if (x <= hx && x > qx) {\n          qx = x;\n          m = p.x < p.next.x ? p : p.next;\n          if (x === hx) return m; // hole touches outer segment; pick leftmost endpoint\n        }\n      }\n      p = p.next;\n    } while (p !== outerNode);\n\n    if (!m) return null;\n\n    // look for points inside the triangle of hole point, segment intersection and endpoint;\n    // if there are no points found, we have a valid connection;\n    // otherwise choose the point of the minimum angle with the ray as connection point\n\n    const stop = m;\n    const mx = m.x;\n    const my = m.y;\n    let tanMin = Infinity;\n\n    p = m;\n\n    do {\n      if (\n        hx >= p.x &&\n        p.x >= mx &&\n        hx !== p.x &&\n        pointInTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)\n      ) {\n        const tan = Math.abs(hy - p.y) / (hx - p.x); // tangential\n\n        if (\n          locallyInside(p, hole) &&\n          (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && sectorContainsSector(m, p)))))\n        ) {\n          m = p;\n          tanMin = tan;\n        }\n      }\n\n      p = p.next;\n    } while (p !== stop);\n\n    return m;\n  }\n\n  // whether sector in vertex m contains sector in vertex p in the same coordinates\n  function sectorContainsSector(m, p) {\n    return area(m.prev, m, p.prev) < 0 && area(p.next, m, m.next) < 0;\n  }\n\n  // interlink polygon nodes in z-order\n  function indexCurve(start, minX, minY, invSize) {\n    let p = start;\n    do {\n      if (p.z === 0) p.z = zOrder(p.x, p.y, minX, minY, invSize);\n      p.prevZ = p.prev;\n      p.nextZ = p.next;\n      p = p.next;\n    } while (p !== start);\n\n    p.prevZ.nextZ = null;\n    p.prevZ = null;\n\n    sortLinked(p);\n  }\n\n  // Simon Tatham's linked list merge sort algorithm\n  // http://www.chiark.greenend.org.uk/~sgtatham/algorithms/listsort.html\n  function sortLinked(list) {\n    let numMerges;\n    let inSize = 1;\n\n    do {\n      let p = list;\n      let e;\n      list = null;\n      let tail = null;\n      numMerges = 0;\n\n      while (p) {\n        numMerges++;\n        let q = p;\n        let pSize = 0;\n        for (let i = 0; i < inSize; i++) {\n          pSize++;\n          q = q.nextZ;\n          if (!q) break;\n        }\n        let qSize = inSize;\n\n        while (pSize > 0 || (qSize > 0 && q)) {\n          if (pSize !== 0 && (qSize === 0 || !q || p.z <= q.z)) {\n            e = p;\n            p = p.nextZ;\n            pSize--;\n          } else {\n            e = q;\n            q = q.nextZ;\n            qSize--;\n          }\n\n          if (tail) tail.nextZ = e;\n          else list = e;\n\n          e.prevZ = tail;\n          tail = e;\n        }\n\n        p = q;\n      }\n\n      tail.nextZ = null;\n      inSize *= 2;\n    } while (numMerges > 1);\n\n    return list;\n  }\n\n  // z-order of a point given coords and inverse of the longer side of data bbox\n  function zOrder(x, y, minX, minY, invSize) {\n    // coords are transformed into non-negative 15-bit integer range\n    x = ((x - minX) * invSize) | 0;\n    y = ((y - minY) * invSize) | 0;\n\n    x = (x | (x << 8)) & 0x00ff00ff;\n    x = (x | (x << 4)) & 0x0f0f0f0f;\n    x = (x | (x << 2)) & 0x33333333;\n    x = (x | (x << 1)) & 0x55555555;\n\n    y = (y | (y << 8)) & 0x00ff00ff;\n    y = (y | (y << 4)) & 0x0f0f0f0f;\n    y = (y | (y << 2)) & 0x33333333;\n    y = (y | (y << 1)) & 0x55555555;\n\n    return x | (y << 1);\n  }\n\n  // find the leftmost node of a polygon ring\n  function getLeftmost(start) {\n    let p = start,\n      leftmost = start;\n    do {\n      if (p.x < leftmost.x || (p.x === leftmost.x && p.y < leftmost.y)) leftmost = p;\n      p = p.next;\n    } while (p !== start);\n\n    return leftmost;\n  }\n\n  // check if a point lies within a convex triangle\n  function pointInTriangle(ax, ay, bx, by, cx, cy, px, py) {\n    return (\n      (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&\n      (ax - px) * (by - py) >= (bx - px) * (ay - py) &&\n      (bx - px) * (cy - py) >= (cx - px) * (by - py)\n    );\n  }\n\n  // check if a point lies within a convex triangle but false if its equal to the first point of the triangle\n  function pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, px, py) {\n    return !(ax === px && ay === py) && pointInTriangle(ax, ay, bx, by, cx, cy, px, py);\n  }\n\n  // check if a diagonal between two polygon nodes is valid (lies in polygon interior)\n  function isValidDiagonal(a, b) {\n    return (\n      a.next.i !== b.i &&\n      a.prev.i !== b.i &&\n      !intersectsPolygon(a, b) && // doesn't intersect other edges\n      ((locallyInside(a, b) &&\n        locallyInside(b, a) &&\n        middleInside(a, b) && // locally visible\n        (area(a.prev, a, b.prev) || area(a, b.prev, b))) || // does not create opposite-facing sectors\n        (equals(a, b) && area(a.prev, a, a.next) > 0 && area(b.prev, b, b.next) > 0))\n    ); // special zero-length case\n  }\n\n  // signed area of a triangle\n  function area(p, q, r) {\n    return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);\n  }\n\n  // check if two points are equal\n  function equals(p1, p2) {\n    return p1.x === p2.x && p1.y === p2.y;\n  }\n\n  // check if two segments intersect\n  function intersects(p1, q1, p2, q2) {\n    const o1 = sign(area(p1, q1, p2));\n    const o2 = sign(area(p1, q1, q2));\n    const o3 = sign(area(p2, q2, p1));\n    const o4 = sign(area(p2, q2, q1));\n\n    if (o1 !== o2 && o3 !== o4) return true; // general case\n\n    if (o1 === 0 && onSegment(p1, p2, q1)) return true; // p1, q1 and p2 are collinear and p2 lies on p1q1\n    if (o2 === 0 && onSegment(p1, q2, q1)) return true; // p1, q1 and q2 are collinear and q2 lies on p1q1\n    if (o3 === 0 && onSegment(p2, p1, q2)) return true; // p2, q2 and p1 are collinear and p1 lies on p2q2\n    if (o4 === 0 && onSegment(p2, q1, q2)) return true; // p2, q2 and q1 are collinear and q1 lies on p2q2\n\n    return false;\n  }\n\n  // for collinear points p, q, r, check if point q lies on segment pr\n  function onSegment(p, q, r) {\n    return (\n      q.x <= Math.max(p.x, r.x) &&\n      q.x >= Math.min(p.x, r.x) &&\n      q.y <= Math.max(p.y, r.y) &&\n      q.y >= Math.min(p.y, r.y)\n    );\n  }\n\n  function sign(num) {\n    return num > 0 ? 1 : num < 0 ? -1 : 0;\n  }\n\n  // check if a polygon diagonal intersects any polygon segments\n  function intersectsPolygon(a, b) {\n    let p = a;\n    do {\n      if (p.i !== a.i && p.next.i !== a.i && p.i !== b.i && p.next.i !== b.i && intersects(p, p.next, a, b))\n        return true;\n      p = p.next;\n    } while (p !== a);\n\n    return false;\n  }\n\n  // check if a polygon diagonal is locally inside the polygon\n  function locallyInside(a, b) {\n    return area(a.prev, a, a.next) < 0\n      ? area(a, b, a.next) >= 0 && area(a, a.prev, b) >= 0\n      : area(a, b, a.prev) < 0 || area(a, a.next, b) < 0;\n  }\n\n  // check if the middle point of a polygon diagonal is inside the polygon\n  function middleInside(a, b) {\n    let p = a;\n    let inside = false;\n    const px = (a.x + b.x) / 2;\n    const py = (a.y + b.y) / 2;\n    do {\n      if (\n        p.y > py !== p.next.y > py &&\n        p.next.y !== p.y &&\n        px < ((p.next.x - p.x) * (py - p.y)) / (p.next.y - p.y) + p.x\n      )\n        inside = !inside;\n      p = p.next;\n    } while (p !== a);\n\n    return inside;\n  }\n\n  // link two polygon vertices with a bridge; if the vertices belong to the same ring, it splits polygon into two;\n  // if one belongs to the outer ring and another to a hole, it merges it into a single ring\n  function splitPolygon(a, b) {\n    const a2 = createNode(a.i, a.x, a.y),\n      b2 = createNode(b.i, b.x, b.y),\n      an = a.next,\n      bp = b.prev;\n\n    a.next = b;\n    b.prev = a;\n\n    a2.next = an;\n    an.prev = a2;\n\n    b2.next = a2;\n    a2.prev = b2;\n\n    bp.next = b2;\n    b2.prev = bp;\n\n    return b2;\n  }\n\n  // create a node and optionally link it with previous one (in a circular doubly linked list)\n  function insertNode(i, x, y, last) {\n    const p = createNode(i, x, y);\n\n    if (!last) {\n      p.prev = p;\n      p.next = p;\n    } else {\n      p.next = last.next;\n      p.prev = last;\n      last.next.prev = p;\n      last.next = p;\n    }\n    return p;\n  }\n\n  function removeNode(p) {\n    p.next.prev = p.prev;\n    p.prev.next = p.next;\n\n    if (p.prevZ) p.prevZ.nextZ = p.nextZ;\n    if (p.nextZ) p.nextZ.prevZ = p.prevZ;\n  }\n\n  function createNode(i, x, y) {\n    return {\n      i, // vertex index in coordinates array\n      x,\n      y, // vertex coordinates\n      prev: null, // previous and next vertex nodes in a polygon ring\n      next: null,\n      z: 0, // z-order curve value\n      prevZ: null, // previous and next nodes in z-order\n      nextZ: null,\n      steiner: false, // indicates whether this is a steiner point\n    };\n  }\n\n  // return a percentage difference between the polygon area and its triangulation area;\n  // used to verify correctness of triangulation\n  function deviation(data, holeIndices, dim, triangles) {\n    const hasHoles = holeIndices && holeIndices.length;\n    const outerLen = hasHoles ? holeIndices[0] * dim : data.length;\n\n    let polygonArea = Math.abs(signedArea(data, 0, outerLen, dim));\n    if (hasHoles) {\n      for (let i = 0, len = holeIndices.length; i < len; i++) {\n        const start = holeIndices[i] * dim;\n        const end = i < len - 1 ? holeIndices[i + 1] * dim : data.length;\n        polygonArea -= Math.abs(signedArea(data, start, end, dim));\n      }\n    }\n\n    let trianglesArea = 0;\n    for (let i = 0; i < triangles.length; i += 3) {\n      const a = triangles[i] * dim;\n      const b = triangles[i + 1] * dim;\n      const c = triangles[i + 2] * dim;\n      trianglesArea += Math.abs(\n        (data[a] - data[c]) * (data[b + 1] - data[a + 1]) - (data[a] - data[b]) * (data[c + 1] - data[a + 1])\n      );\n    }\n\n    return polygonArea === 0 && trianglesArea === 0 ? 0 : Math.abs((trianglesArea - polygonArea) / polygonArea);\n  }\n\n  function signedArea(data, start, end, dim) {\n    let sum = 0;\n    for (let i = start, j = end - dim; i < end; i += dim) {\n      sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]);\n      j = i;\n    }\n    return sum;\n  }\n\n  return { earcut, deviation };\n})();\n\n\n\n// All lengths in this module are in mm. Fit against full target facets, never\n// against the decimated viewer mesh or vertex nearest neighbours.\nfunction fitICP(source, target, scale, meshScale, threshold) {\n  const fail = (msg) => {\n    throw Error('ICP · ' + msg);\n  };\n  if (!Array.isArray(target) || !target.length || target.length > 100000) fail('Добавьте эталон CAD.');\n  if (![1, 10, 1000].includes(scale) || ![1, 10, 1000].includes(meshScale))\n    fail('Выберите единицы работы и эталона.');\n  if (!Number.isFinite(threshold) || threshold <= 0) fail('Укажите положительный порог.');\n  const checked = (x) => {\n    if (!Number.isFinite(x) || Math.abs(x) > 1e6) fail('Координаты вне диапазона ±1 000 000 мм.');\n    return x;\n  };\n  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];\n  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];\n  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];\n  const times = (a, k) => [a[0] * k, a[1] * k, a[2] * k];\n  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];\n  const norm = (a) => Math.sqrt(dot(a, a));\n  const dist2 = (a, b) => {\n    const d = sub(a, b);\n    return dot(d, d);\n  };\n  const rot = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];\n  const det = (R) => dot(R[0], cross(R[1], R[2]));\n  const transpose = (A) => A[0].map((_, k) => A.map((row) => row[k]));\n  const product = (A, B) => {\n    const t = transpose(B);\n    return A.map((row) => rot(t, row));\n  };\n  const I = [\n    [1, 0, 0],\n    [0, 1, 0],\n    [0, 0, 1],\n  ];\n  const scaleMesh = (m, s) => m.map((t) => t.map((x) => checked(x * s)));\n  const tgt = scaleMesh(target, meshScale);\n  const ts = tgt.map((t) => {\n    const f = triangle(t);\n    f.unit = times(f.n, 1 / Math.sqrt(f.nn));\n    f.bc = sub(f.c, f.b);\n    f.ca = sub(f.a, f.c);\n    return f;\n  });\n  const tree = buildTriangleBVH(ts),\n    D = norm(sub(tree.hi, tree.lo));\n  if (!(D > 1e-8)) fail('Слишком малый размах эталона.');\n  const center = times(add(tree.lo, tree.hi), 0.5);\n  const tiny = Math.max(1e-10, D * 1e-10, 32 * Number.EPSILON * norm(center));\n  const isSurface = Array.isArray(source);\n  const src = isSurface ? scaleMesh(source, scale) : null;\n  if (!isSurface && (!(source instanceof Float64Array) || source.length % 3 || source.length < 72))\n    fail('Для автоматического совмещения нужно не менее 24 точек. Используйте реперы.');\n  const raw = isSurface ? surfaceSamples(src, 2048).points : source;\n  const n = Math.min(2048, raw.length / 3);\n  const train = [],\n    reserve = [],\n    seen = new Set();\n  for (let i = 0; i < n; i++) {\n    // Stratify file positions, with in-stratum jitter to avoid repeatedly\n    // selecting the same column in an organised depth map.\n    const offset = ((i + 0.5) * 0.7548776662466927) % 1;\n    const j = 3 * Math.floor(((i + offset) * (raw.length / 3)) / n);\n    const p = [0, 1, 2].map((k) => checked(raw[j + k] * (isSurface ? 1 : scale)));\n    // An exact copy must not count towards both fit and validation. This\n    // deduplication is confined to ICP; scoring still examines the full scan.\n    const key = p.join(',');\n    if (seen.has(key)) continue;\n    const k = seen.size;\n    seen.add(key);\n    const group = k >> 2;\n    ((k & 3) === ((Math.imul(group, 0x9e3779b1) >>> 30) & 3) ? reserve : train).push(p);\n  }\n  if (seen.size < 24) fail('В выборке меньше 24 различных точек. Используйте реперы.');\n\n  let nodes = 0,\n    pairs = 0;\n  const edge = (p, a, d) => {\n    const k = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)));\n    return add(a, times(d, k));\n  };\n  const nearest = (p) => {\n    // Candidate distances guide the fit only; the final scoring pass runs\n    // independently with the existing outward-rounded comparison BVH.\n    let best = Infinity,\n      q = null,\n      normal = null;\n    const stack = [tree];\n    while (stack.length) {\n      const t = stack.pop();\n      if (++nodes > 14000000) fail('Слишком сложная поверхность. Уточните положение по реперам.');\n      let lower = 0;\n      for (let k = 0; k < 3; k++) {\n        const d = Math.max(0, t.lo[k] - p[k], p[k] - t.hi[k]);\n        lower += d * d;\n      }\n      if (lower > best * (1 + 1e-12) + tiny * tiny) continue;\n      if (!t.ts) {\n        if (p[t.axis] < t.split) stack.push(t.right, t.left);\n        else stack.push(t.left, t.right);\n        continue;\n      }\n      for (const f of t.ts) {\n        if (++pairs > 12000000) fail('Слишком сложный поиск по граням. Используйте реперы.');\n        const N = f.unit;\n        const h = dot(sub(p, f.a), N);\n        if (h * h > best * (1 + 1e-12) + tiny * tiny) continue;\n        let v = sub(p, times(N, h));\n        if (\n          dot(cross(f.ab, sub(v, f.a)), N) < 0 ||\n          dot(cross(f.bc, sub(v, f.b)), N) < 0 ||\n          dot(cross(f.ca, sub(v, f.c)), N) < 0\n        ) {\n          const A = edge(p, f.a, f.ab),\n            B = edge(p, f.b, f.bc),\n            C = edge(p, f.c, f.ca);\n          v = dist2(p, A) <= dist2(p, B) ? A : B;\n          if (dist2(p, C) < dist2(p, v)) v = C;\n        }\n        const d2 = dist2(p, v);\n        if (d2 < best) {\n          best = d2;\n          q = v;\n          normal = N;\n        }\n      }\n    }\n    if (!Number.isFinite(best)) fail('Не удалось определить ближайшую поверхность.');\n    return { p, q, normal, d: Math.sqrt(best) };\n  };\n\n  // Stable symmetric eigensolver for PCA (3x3) and checking all six\n  // rigid degrees of freedom in the dimensionless normal system (6x6).\n  const zeros = (size) => Array.from({ length: size }, () => Array(size).fill(0));\n  function eigen(A) {\n    const n = A.length,\n      V = zeros(n);\n    const magnitude = Math.max(...A.flat().map(Math.abs));\n    const M = A.map((row) => row.map((x) => x / (magnitude || 1)));\n    for (let i = 0; i < n; i++) V[i][i] = 1;\n    for (let step = 0; step < 180; step++) {\n      let m = 0,\n        p,\n        q;\n      for (let i = 0; i < n; i++)\n        for (let j = i + 1; j < n; j++)\n          if (Math.abs(M[i][j]) > m) {\n            m = Math.abs(M[i][j]);\n            p = i;\n            q = j;\n          }\n      if (m < 2e-14) return V.map((v, i) => ({ v, d: M[i][i] * magnitude })).sort((a, b) => b.d - a.d);\n      const angle = Math.atan2(2 * M[p][q], M[q][q] - M[p][p]) / 2;\n      const s = Math.sin(angle),\n        c = Math.cos(angle);\n      const turn = (a, b) => [a * c - b * s, a * s + b * c];\n      for (let k = 0; k < n; k++) [M[p][k], M[q][k]] = turn(M[p][k], M[q][k]);\n      for (let k = 0; k < n; k++) [M[k][p], M[k][q]] = turn(M[k][p], M[k][q]);\n      for (let k = 0; k < n; k++) [V[p][k], V[q][k]] = turn(V[p][k], V[q][k]);\n    }\n    fail('Численно неустойчивое совмещение. Используйте реперы.');\n  }\n  function frame(mesh, points) {\n    // Integrate continuous triangle area moments for meshes. PCA is a source\n    // of initial poses, not an alignment constraint or a scale correction.\n    const origin = mesh ? mesh[0].slice(0, 3) : points[0];\n    const cov = zeros(3);\n    let sum = [0, 0, 0],\n      mass = 0;\n    function moment(v, w) {\n      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += w * v[i] * v[j];\n    }\n    if (mesh) {\n      for (const f of mesh) {\n        const a = sub(f.slice(0, 3), origin),\n          b = sub(f.slice(3, 6), origin),\n          c = sub(f.slice(6, 9), origin);\n        const area = norm(cross(sub(b, a), sub(c, a))) / 2;\n        const s = add(a, add(b, c));\n        mass += area;\n        sum = add(sum, times(s, area / 3));\n        for (const v of [s, a, b, c]) moment(v, area / 12);\n      }\n    } else {\n      for (const p of points) {\n        const v = sub(p, origin);\n        sum = add(sum, v);\n        mass++;\n        moment(v, 1);\n      }\n    }\n    const mean = times(sum, 1 / mass);\n    moment(mean, -mass);\n    return { mean: add(mean, origin), axes: eigen(cov).map((o) => o.v) };\n  }\n  const axes = [0, 1, 2];\n  const start = (R, S, T, seed) => ({ R, t: sub(T, rot(R, S)), seed });\n  const identity = { R: I, t: [0, 0, 0], seed: 'input' };\n  const transform = (pose, p) => add(rot(pose.R, p), pose.t);\n  const measure = (pose, pts) => pts.map((p) => nearest(transform(pose, p)));\n  const rms = (rows) => Math.sqrt(rows.reduce((s, r) => s + r.d * r.d, 0) / rows.length);\n  const ordered = (rows) => rows.slice().sort((a, b) => a.d - b.d);\n  const objective = (rows) => rms(ordered(rows).slice(0, Math.ceil(rows.length * 0.85)));\n  const subset = train.filter((_, k) => k % Math.max(1, Math.floor(train.length / 96)) === 0);\n  const coarse = (pose) => objective(measure(pose, subset));\n  let poses = [identity];\n  // Keep far scan outliers from dominating the PCA seed. The filter only\n  // affects this seed, never fit observations, validation or final scores.\n  const med = axes.map((k) => train.map((p) => p[k]).sort((a, b) => a - b)[train.length >> 1]);\n  const compact = train.filter((p) => dist2(p, med) <= D * D * 1.25);\n  const A = frame(src, compact.length >= train.length * 0.65 ? compact : train),\n    B = frame(tgt, null);\n  poses.push(start(I, A.mean, B.mean, 'centroid'));\n  const boxCenter = axes.map((k) => {\n    const v = train.map((p) => p[k]).sort((a, b) => a - b);\n    const j = Math.floor(0.08 * v.length);\n    return (v[j] + v[v.length - j - 1]) * 0.5;\n  });\n  poses.push(start(I, boxCenter, center, 'trimmed_center'));\n  for (const perm of [\n    [0, 1, 2],\n    [0, 2, 1],\n    [1, 0, 2],\n    [1, 2, 0],\n    [2, 0, 1],\n    [2, 1, 0],\n  ])\n    for (let mask = 0; mask < 8; mask++) {\n      const axesB = perm.map((k, j) => times(B.axes[k], mask & (1 << j) ? -1 : 1));\n      const R = product(transpose(axesB), A.axes);\n      if (det(R) > 0) poses.push(start(R, A.mean, B.mean, 'principal_axes'));\n    }\n  for (const pose of poses) pose.error = coarse(pose);\n  const local = poses.slice(0, 3).sort((a, b) => a.error - b.error)[0];\n  const candidates = poses.sort((a, b) => a.error - b.error);\n  const angleBetween = (R, Q) =>\n    Math.acos(Math.max(-1, Math.min(1, (R.reduce((s, r, i) => s + dot(r, Q[i]), 0) - 1) * 0.5)));\n  const rotation = (w) => {\n    const a = norm(w);\n    if (!a) return I;\n    const u = times(w, 1 / a),\n      c = Math.cos(a),\n      s = Math.sin(a);\n    return transpose(\n      I.map((v) => add(add(times(v, c), times(u, (1 - c) * dot(u, v))), times(cross(u, v), s)))\n    );\n  };\n  function solve(rows) {\n    const sorted = ordered(rows),\n      median = sorted[Math.floor(rows.length / 2)].d;\n    const radius = Math.max(tiny * 10, 4 * median);\n    const H = zeros(6),\n      b = Array(6).fill(0);\n    // Cauchy weights reduce the leverage of missing details and stray points.\n    // Normalise rotations by diagonal so the rank test is insensitive to units.\n    for (const { p, q, normal, d } of rows) {\n      const w = 1 / (1 + (d / radius) ** 2);\n      const J = [...cross(times(sub(p, center), 1 / D), normal), ...normal];\n      const residual = dot(sub(q, p), normal);\n      for (let i = 0; i < 6; i++) {\n        b[i] += w * J[i] * residual;\n        for (let j = 0; j < 6; j++) H[i][j] += w * J[i] * J[j];\n      }\n    }\n    const basis = eigen(H);\n    const condition = basis[0].d > 0 ? Math.max(0, basis[5].d / basis[0].d) : 0;\n    if (condition < 1e-8) return { condition };\n    const delta = Array(6).fill(0);\n    for (const { v, d } of basis) {\n      const coeff = v.reduce((s, x, i) => s + x * b[i], 0) / d;\n      for (let j = 0; j < 6; j++) delta[j] += v[j] * coeff;\n    }\n    return { condition, omega: times(delta.slice(0, 3), 1 / D), dt: delta.slice(3) };\n  }\n  function refine(seed, points, limit) {\n    let pose = seed,\n      rows = measure(pose, points),\n      error = objective(rows);\n    let iterations = 0,\n      condition = 0,\n      converged = false;\n    for (; iterations < limit; iterations++) {\n      const step = solve(rows);\n      condition = step.condition;\n      if (!step.omega) break;\n      const magnitude = Math.max(norm(step.omega) * D, norm(step.dt));\n      if (magnitude < Math.max(tiny, D * 1e-8) || error <= tiny) {\n        converged = true;\n        break;\n      }\n      let a = Math.min(1, (0.3 * D) / magnitude);\n      let accepted = false;\n      for (let trial = 0; trial < 5; trial++, a *= 0.5) {\n        const Q = rotation(times(step.omega, a));\n        const next = {\n          R: product(Q, pose.R),\n          t: add(add(center, times(step.dt, a)), rot(Q, sub(pose.t, center))),\n          seed: seed.seed,\n        };\n        const updated = measure(next, points),\n          loss = objective(updated);\n        if (loss <= error + tiny) {\n          if (Math.abs(error - loss) < Math.max(tiny, error * 1e-7)) converged = true;\n          pose = next;\n          rows = updated;\n          error = loss;\n          accepted = true;\n          break;\n        }\n      }\n      if (!accepted) {\n        // A robust normal step can cease to improve the trimmed objective at\n        // a noisy local minimum. Accept only if the residual is already small.\n        converged = error < D * 0.005 && magnitude < D * 0.002;\n        break;\n      }\n      if (converged) {\n        iterations++;\n        break;\n      }\n    }\n    return { pose, error, iterations, condition, converged };\n  }\n  const starts = [local];\n  for (const p of candidates) {\n    if (starts.length >= 4 || p.error > Math.max(D * 0.025, candidates[0].error * 1.6)) break;\n    if (!starts.some((q) => angleBetween(q.R, p.R) < 0.05)) starts.push(p);\n  }\n  const trials = starts.map((s) => refine(s, subset, 12)).sort((a, b) => a.error - b.error);\n  const close = trials.filter(\n    (t) => t.error <= trials[0].error + Math.max(tiny * 10, trials[0].error * 0.05)\n  );\n  // Prefer the smallest change from the input frame on equivalent fits but\n  // flag genuinely competing orientations for mandatory manual registration.\n  close.sort((a, b) => angleBetween(I, a.pose.R) - angleBetween(I, b.pose.R));\n  const choice = close[0];\n  // An asymmetric defect can bias source PCA enough that only one of\n  // several equivalent target orientations survives the seed shortlist.\n  // Independently probe half turns about the target's principal axes.\n  // Passing this sample means ambiguity is plausible, not proven symmetry.\n  const halfTurnAmbiguity = () => {\n    const probe = surfaceSamples(tgt, 160).points;\n    const epsilon = Math.max(50 * tiny, D * 2e-6);\n    return B.axes.some((axis) => {\n      for (let j = 0; j < probe.length; j += 3) {\n        const d = sub(probe.subarray(j, j + 3), B.mean);\n        const turned = add(B.mean, sub(times(axis, 2 * dot(d, axis)), d));\n        if (nearest(turned).d > epsilon) return false;\n      }\n      return true;\n    });\n  };\n  const equivalent = close.some((t) => angleBetween(t.pose.R, choice.pose.R) > 0.35);\n  const targetSymmetry = !equivalent && halfTurnAmbiguity();\n  const ambiguous = equivalent || targetSymmetry;\n  const result = refine(choice.pose, train, 30),\n    { pose } = result;\n  const before = measure(identity, reserve),\n    after = measure(pose, reserve);\n  const determinant = det(pose.R);\n  if (\n    !(Math.abs(determinant - 1) < 1e-9) ||\n    pose.R.some((r, i) => pose.R.some((s, j) => Math.abs(dot(r, s) - I[i][j]) > 1e-9))\n  )\n    fail('Получена неустойчивая матрица поворота.');\n  const capture = Math.max(D * 0.005, Math.min(D * 0.025, threshold * 3));\n  const fraction = after.filter((r) => r.d <= capture).length / after.length;\n  const overlap = measure(pose, train).filter((r) => r.d <= capture);\n  const constrained = overlap.length >= 12 ? solve(overlap).condition : 0;\n  const worse = objective(after) > objective(before) + Math.max(tiny * 10, D * 1e-5);\n  let issue = '';\n  if (result.condition < 1e-8 || constrained < 1e-8)\n    issue = 'Недостаточно независимых направлений поверхности для определения всех шести степеней свободы.';\n  else if (targetSymmetry)\n    issue = 'Эталон выглядит симметричным при повороте на 180°. Положение отдельных элементов неоднозначно.';\n  else if (ambiguous) issue = 'Найдено несколько почти равноценных ориентаций. Проверьте симметрию детали.';\n  else if (!result.converged) issue = 'Не достигнута устойчивая сходимость ICP.';\n  else if (fraction < 0.65 || overlap.length < train.length * 0.65)\n    issue = 'Недостаточно перекрытия поверхностей. Проверьте единицы и исходное положение.';\n  else if (objective(after) > capture * 0.5)\n    issue = 'Велика остаточная ошибка совмещения. Проверьте масштаб и ориентацию детали.';\n  else if (worse) issue = 'На отложенной выборке результат стал хуже исходного.';\n  const report = {\n    method: 'rigid_icp',\n    status: issue ? 'UNKNOWN' : 'OK',\n    version: 1,\n    reason: issue\n      ? issue + ' Сравнение остановлено. Используйте реперы или готовое совмещение.'\n      : 'Проверьте ориентацию детали и базовые поверхности. При симметрии или неполном скане возможен ложный минимум. Отложенная выборка взята из той же работы.',\n    rotation: pose.R,\n    translation_mm: pose.t,\n    determinant,\n    scale_fitted: false,\n    rotation_deg: (angleBetween(I, pose.R) * 180) / Math.PI,\n    before_rms_mm: rms(before),\n    after_rms_mm: rms(after),\n    fit_trimmed_rms_mm: result.error,\n    fit_count: train.length,\n    sampled_duplicates_excluded: n - seen.size,\n    check_count: reserve.length,\n    check_max_mm: Math.max(...after.map((r) => r.d)),\n    iterations: choice.iterations + result.iterations,\n    starts: starts.length,\n    candidate_count: poses.length,\n    initialization: pose.seed,\n    target_facets: ts.length,\n    inlier_fraction: fraction,\n    capture_mm: capture,\n    condition_ratio: constrained,\n    ambiguous,\n    ambiguity_source: equivalent ? 'equivalent_poses' : targetSymmetry ? 'sampled_target_half_turn' : null,\n    converged: result.converged,\n    algorithm: 'point-to-plane, nearest triangle, Cauchy weights, 85% trimmed search objective',\n    independence: 'same submission, reserved rows; not independent verification',\n    expert_review_required: true,\n    physical_accuracy: 'UNKNOWN',\n    competence: 'UNKNOWN',\n  };\n  return {\n    report,\n    apply: (p) => {\n      if (issue) fail('Совмещение требует уточнения.');\n      return transform(pose, p.map(checked)).map(checked);\n    },\n  };\n}\n\n// Diagnostic feature measurements on the full triangulation, in the CAD frame.\n// No sampling, topology repair or fitting to the expected dimensions. Never scored.\nfunction measureFeatures(src, tgt, tolerance, cloudSpan = null) {\n  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],\n    plus = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]],\n    dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],\n    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],\n    norm = (a) => Math.hypot(...a),\n    unit = (a) => {\n      const l = norm(a);\n      return a.map((x) => x / l);\n    },\n    distance = (a, b) => norm(sub(a, b)),\n    project = (v, n) => plus(v, n, -dot(v, n)),\n    angle = (a, b) => (Math.asin(Math.min(1, norm(cross(a, b)))) * 180) / Math.PI;\n  const maxCurves = 80,\n    maxPlanes = 24;\n  function bounds(points) {\n    const min = [Infinity, Infinity, Infinity],\n      max = [-Infinity, -Infinity, -Infinity];\n    for (const p of points)\n      for (let k = 0; k < 3; k++) {\n        min[k] = Math.min(min[k], p[k]);\n        max[k] = Math.max(max[k], p[k]);\n      }\n    const span = sub(max, min);\n    return { min, max, span, diag: norm(span) };\n  }\n\n  // Connected planar patches. Index vertices by EXACT coordinates and keep\n  // non-manifold edges separate. Grow around a seed plane, not by normal drift.\n  function extract(mesh) {\n    const ids = new Map(),\n      pts = [],\n      f = [],\n      edge = new Map(),\n      origin = mesh[0].slice(0, 3);\n    const vid = (p) => {\n      const key = p.join(',');\n      if (!ids.has(key)) {\n        ids.set(key, pts.length);\n        pts.push(p);\n      }\n      return ids.get(key);\n    };\n    const key = (a, b) => (a < b ? a * 1000000 + b : b * 1000000 + a);\n    let total = 0,\n      volume = 0,\n      closed = true;\n    for (const t of mesh) {\n      const vertices = [0, 3, 6].map((i) => vid(t.slice(i, i + 3)));\n      const [a, b, c] = vertices.map((i) => pts[i]),\n        normal = cross(sub(b, a), sub(c, a)),\n        area = norm(normal) / 2;\n      if (!(area > 0)) continue;\n      volume += dot(sub(a, origin), normal);\n      total += area;\n      const i = f.length;\n      f.push({ vertices, area, n: unit(normal), adj: [-1, -1, -1], group: -1 });\n      for (let j = 0; j < 3; j++) {\n        const a = vertices[j],\n          b = vertices[(j + 1) % 3],\n          h = key(a, b),\n          old = edge.get(h);\n        if (old === undefined) {\n          edge.set(h, 3 * i + j);\n          continue;\n        }\n        const k = Math.floor(old / 3),\n          l = old % 3,\n          other = f[k];\n        if (other.adj[l] !== -1) {\n          closed = false;\n          const prev = other.adj[l];\n          if (prev >= 0) f[prev].adj[f[prev].adj.indexOf(k)] = -2;\n          other.adj[l] = -2;\n          continue;\n        }\n        if (other.vertices[l] === a) closed = false;\n        other.adj[l] = i;\n        f[i].adj[j] = k;\n      }\n    }\n    ids.clear();\n    const box = bounds(pts),\n      eps = Math.max(1e-10, box.diag * 1e-6);\n    closed = closed && Math.abs(volume) > eps ** 3 && f.every((t) => t.adj.every((i) => i >= 0));\n    const planes = [],\n      curves = [],\n      openEdges = [],\n      coveredOpenEdges = new Set();\n    const seeds = f.map((_, i) => i).sort((a, b) => f[b].area - f[a].area);\n    for (const seed of seeds) {\n      if (f[seed].group >= 0) continue;\n      const first = f[seed],\n        anchor = pts[first.vertices[0]],\n        base = first.n;\n      const group = [seed];\n      first.group = seed;\n      for (let j = 0; j < group.length; j++) {\n        const t = f[group[j]];\n        for (let l = 0; l < 3; l++) {\n          const k = t.adj[l];\n          if (k < 0) {\n            if (k === -1) openEdges.push([t.vertices[l], t.vertices[(l + 1) % 3], -1]);\n            continue;\n          }\n          if (f[k].group >= 0 || Math.abs(dot(base, f[k].n)) < 1 - 5e-8) continue;\n          if (f[k].vertices.some((v) => Math.abs(dot(sub(pts[v], anchor), base)) > eps)) continue;\n          f[k].group = seed;\n          group.push(k);\n        }\n      }\n      if (group.length === 1 && first.area < total * 0.005) continue;\n      let area = 0,\n        center = [0, 0, 0],\n        n = [0, 0, 0];\n      const border = [],\n        vertices = new Set();\n      for (const index of group) {\n        const t = f[index];\n        area += t.area;\n        n = plus(n, t.n, dot(base, t.n) > 0 ? t.area : -t.area);\n        for (let j = 0; j < 3; j++) {\n          const v = t.vertices[j],\n            other = t.adj[j];\n          center = plus(center, sub(pts[v], anchor), t.area / 3);\n          vertices.add(v);\n          if (other < 0 || f[other].group !== seed)\n            border.push([v, t.vertices[(j + 1) % 3], other, t.vertices[(j + 2) % 3]]);\n        }\n      }\n      center = plus(anchor, center, 1 / area);\n      n = unit(n);\n      if (closed && volume < 0) n = n.map((x) => -x);\n      if (border.length >= 7) detect(border, n);\n      if (area < total * 0.001) continue;\n      const points = Array.from(vertices, (v) => pts[v]);\n      const size = bounds(points);\n      if (area < 0.04 * size.diag ** 2) continue;\n      let max = 0;\n      for (const p of points) max = Math.max(max, Math.abs(dot(n, sub(p, center))));\n      planes.push({ kind: 'plane', center, normal: n, area, points, faces: group.length, residual: max });\n    }\n    // A hollow cylindrical surface can have no end caps. Look for its free\n    // circular boundaries too, without asserting that such a rim is a bore.\n    if (openEdges.length >= 12)\n      detect(\n        openEdges.filter(([a, b]) => !coveredOpenEdges.has(key(a, b))),\n        null\n      );\n\n    function detect(edges, normal) {\n      const byVertex = new Map(),\n        seen = new Set();\n      for (const e of edges)\n        for (const id of [e[0], e[1]]) {\n          if (!byVertex.has(id)) byVertex.set(id, []);\n          byVertex.get(id).push(e);\n        }\n      for (const e of edges) {\n        if (seen.has(e)) continue;\n        let v = e[0],\n          cur = e,\n          loop = [],\n          walls = [],\n          valid = true;\n        while (!seen.has(cur)) {\n          seen.add(cur);\n          loop.push(v);\n          walls.push(cur[2]);\n          v = cur[0] === v ? cur[1] : cur[0];\n          const next = byVertex.get(v);\n          if (next.length !== 2) {\n            valid = false;\n            break;\n          }\n          cur = next[0] === cur ? next[1] : next[0];\n        }\n        if (!valid || v !== loop[0] || loop.length < 7) continue;\n        const p = loop.map((i) => pts[i]),\n          origin = p[0],\n          count = p.length;\n        let n = normal;\n        if (!n) {\n          let sum = [0, 0, 0];\n          for (let i = 1; i < count - 1; i++) sum = plus(sum, cross(sub(p[i], origin), sub(p[i + 1], origin)));\n          if (norm(sum) < eps ** 2) continue;\n          n = unit(sum);\n          if (p.some((x) => Math.abs(dot(n, sub(x, origin))) > eps)) continue;\n        }\n        // Least-squares circle in a local orthonormal plane. Recentring keeps\n        // small features well conditioned on models far from world origin.\n        const u = unit(cross(n, Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0])),\n          w = cross(n, u);\n        function circle(indices, full) {\n          if (full && count < 12) return null;\n          let avg = [0, 0, 0];\n          for (const j of indices) avg = plus(avg, sub(p[j], origin));\n          avg = plus(origin, avg, 1 / indices.length);\n          let xx = 0,\n            yy = 0,\n            xy = 0,\n            xb = 0,\n            yb = 0;\n          for (const j of indices) {\n            const d = sub(p[j], avg),\n              x = dot(d, u),\n              y = dot(d, w),\n              b = (x * x + y * y) / 2;\n            xx += x * x;\n            xy += x * y;\n            yy += y * y;\n            xb += x * b;\n            yb += y * b;\n          }\n          const det = xx * yy - xy * xy;\n          if (det < 1e-5 * (xx + yy) ** 2 || !det) return null;\n          const center = plus(plus(avg, u, (xb * yy - yb * xy) / det), w, (yb * xx - xb * xy) / det);\n          const lengths = indices.map((i) => distance(p[i], center)),\n            radius = lengths.reduce((a, b) => a + b) / indices.length;\n          if (!(radius > eps * 10)) return null;\n          let residual = 0,\n            sweep = 0,\n            step = 0;\n          for (let j = 0; j < indices.length; j++) {\n            residual = Math.max(residual, Math.abs(lengths[j] - radius));\n            if (residual > Math.max(eps, radius * 0.0005)) return null;\n            if (!full && !j) continue;\n            const a = sub(p[indices[(j || indices.length) - 1]], center),\n              b = sub(p[indices[j]], center);\n            const theta = Math.atan2(dot(n, cross(a, b)), dot(a, b));\n            if (sweep * theta < 0 || Math.abs(theta) > 0.65) return null;\n            sweep += theta;\n            step = Math.max(step, Math.abs(theta));\n          }\n          if (full ? Math.abs(Math.abs(sweep) - 2 * Math.PI) > 1e-4 : Math.abs(sweep) < Math.PI / 6)\n            return null;\n          let inner = false;\n          if (full && normal) {\n            // Does the adjacent planar triangle lie outside of the circle?\n            // This local side test also works for a reversed triangle winding.\n            // On a consistently oriented closed body also distinguish a raised boss.\n            let inward = 0,\n              outward = 0;\n            for (let i = 0; i < count; i++) {\n              const a = p[i],\n                b = p[(i + 1) % count],\n                r = byVertex\n                  .get(loop[i])\n                  .find((e) => e[0] === loop[(i + 1) % count] || e[1] === loop[(i + 1) % count]);\n              const x = cross(sub(b, a), sub(center, a)),\n                y = cross(sub(b, a), sub(pts[r[3]], a));\n              if (dot(x, y) < 0) inward++;\n              if (\n                closed &&\n                walls[i] >= 0 &&\n                f[walls[i]].vertices.some((v) => dot(sub(pts[v], a), normal) > eps)\n              )\n                outward++;\n            }\n            if (inward !== 0 && inward !== count) return null;\n            inner = inward === count && !outward;\n          }\n          return {\n            kind: inner ? 'hole' : 'radius',\n            center,\n            normal: n,\n            radius,\n            residual,\n            sweep: (Math.abs(sweep) * 180) / Math.PI,\n            full,\n            vertices: indices.map((i) => loop[i]),\n            sagitta: radius * (1 - Math.cos(step / 2)),\n            support: indices.length,\n            openRim: !normal,\n          };\n        }\n        const all = loop.map((_, i) => i),\n          round = circle(all, true);\n        if (round) {\n          curves.push(round);\n          if (normal)\n            for (let i = 0; i < loop.length; i++) coveredOpenEdges.add(key(loop[i], loop[(i + 1) % count]));\n          continue;\n        }\n        if (!normal) continue;\n        // A fillet in a polygonal profile appears as a run of vertices with\n        // near-constant signed curvature. A final residual check rejects ellipses.\n        const curvature = all.map((i) => {\n          const a = sub(p[i], p[(i + count - 1) % count]),\n            b = sub(p[(i + 1) % count], p[i]);\n          return (2 * dot(n, cross(a, b))) / (norm(a) * norm(b) * norm(plus(a, b)));\n        });\n        const same = (a, b) =>\n          Number.isFinite(a) && Math.abs(a) > 1e-12 && Math.abs(a - b) < 0.04 * Math.abs(a);\n        const start = all.find((i) => !same(curvature[i], curvature[(i + count - 1) % count]));\n        if (start === undefined) continue;\n        for (let j = start; j < start + count; ) {\n          let k = j + 1;\n          while (k < start + count && same(curvature[j % count], curvature[k % count])) k++;\n          if (k - j >= 5) {\n            const run = Array.from({ length: k - j + 2 }, (_, q) => (j + q + count - 1) % count);\n            const arc = circle(run, false);\n            if (arc) curves.push(arc);\n          }\n          j = k;\n        }\n      }\n    }\n    // Join opposite rims only when mesh edges actually connect them. Never\n    // merge coaxial but disconnected holes, counterbores or stacked parts.\n    curves.sort((a, b) => Number(b.kind === 'hole') - Number(a.kind === 'hole') || b.radius - a.radius);\n    const truncated = curves.length > 2 * maxCurves;\n    const pool = curves.slice(0, maxCurves * 2),\n      paired = [],\n      wallIds = new Map();\n    const neighbors = new Map();\n    for (const c of pool) for (const v of c.vertices) neighbors.set(v, []);\n    if (neighbors.size)\n      for (const { vertices: vv } of f)\n        for (let k = 0; k < 3; k++) {\n          const a = vv[k],\n            b = vv[(k + 1) % 3];\n          if (neighbors.has(a) && neighbors.has(b)) {\n            neighbors.get(a).push(b);\n            neighbors.get(b).push(a);\n          }\n        }\n    for (let i = 0; i < pool.length; i++) {\n      const a = pool[i];\n      if (a.skip) continue;\n      for (let j = i + 1; j < pool.length; j++) {\n        const b = pool[j];\n        if (\n          b.skip ||\n          a.kind !== b.kind ||\n          b.full !== a.full ||\n          a.openRim !== b.openRim ||\n          Math.abs(a.radius - b.radius) > eps * 4 ||\n          angle(a.normal, b.normal) > 0.01 ||\n          a.vertices.length !== b.vertices.length ||\n          Math.abs(a.sweep - b.sweep) > 0.1\n        )\n          continue;\n        const axis = sub(b.center, a.center);\n        if (norm(project(axis, a.normal)) > 4 * eps || norm(axis) < eps) continue;\n        // The circular profiles must agree in the tangential directions\n        // and be connected by one wall edge per vertex.\n        const other = new Set(b.vertices);\n        const links = new Set();\n        for (const v of a.vertices) {\n          for (const t of neighbors.get(v)) {\n            if (other.has(t) && distance(plus(pts[v], axis), pts[t]) < eps * 5) {\n              links.add(t);\n              break;\n            }\n          }\n          if (!links.size) break;\n        }\n        if (links.size !== other.size) continue;\n        for (const v of [...a.vertices, ...b.vertices]) wallIds.set(pts[v], a);\n        a.span = norm(axis);\n        a.center = plus(a.center, axis, 0.5);\n        a.residual = Math.max(a.residual, b.residual, Math.abs(a.radius - b.radius) / 2);\n        a.radius = (a.radius + b.radius) / 2;\n        b.skip = true;\n        break;\n      }\n      paired.push(a);\n    }\n    edge.clear();\n    const order = (a, b) => {\n      for (let k = 0; k < 3; k++) {\n        const d = Math.round((a.center[k] - box.min[k]) / eps) - Math.round((b.center[k] - box.min[k]) / eps);\n        if (d) return d;\n      }\n      return 0;\n    };\n    const main = planes\n      .filter((t) => {\n        const wall = wallIds.get(t.points[0]);\n        return (\n          !wall ||\n          t.points.length > 4 ||\n          !t.points.every((p) => wallIds.get(p) === wall) ||\n          Math.abs(dot(t.normal, wall.normal)) > 0.01\n        );\n      })\n      .sort((a, b) => b.area - a.area || order(a, b));\n    paired.sort((a, b) => Number(b.kind === 'hole') - Number(a.kind === 'hole') || order(a, b));\n    return {\n      box,\n      planes: main.slice(0, maxPlanes),\n      curves: paired.slice(0, maxCurves),\n      truncated: truncated || paired.length > maxCurves || main.length > maxPlanes,\n    };\n  }\n\n  const work = src?.length ? extract(src) : null,\n    cad = tgt?.length ? extract(tgt) : null;\n  const rows = [],\n    counts = { within: 0, outside: 0, review: 0, info: 0 };\n  const tol = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : null;\n  const statusOf = (delta, uncertainty, review) => {\n    if (!cad) return 'info';\n    if (review || delta == null || tol === null) return 'review';\n    const d = Math.abs(delta);\n    if (d + uncertainty <= tol) return 'within';\n    if (d - uncertainty > tol) return 'outside';\n    return 'review';\n  };\n  function add(kind, label, nominal, actual, evidence = {}, uncertainty = 0, reason = null) {\n    const delta = nominal == null || actual == null ? null : actual - nominal;\n    // If polygon scalloping exceeds the tolerance, a close vertex fit alone\n    // should not be read as trustworthy evidence about the intended circle.\n    const chord_guard_mm =\n      kind === 'hole' || kind === 'radius'\n        ? (kind === 'hole' ? 2 : 1) * Math.max(evidence.reference?.sagitta ?? 0, evidence.source?.sagitta ?? 0)\n        : 0;\n    let status = statusOf(delta, uncertainty, reason);\n    if (status === 'within' && chord_guard_mm > tol) status = 'review';\n    rows.push({\n      id: rows.length + 1,\n      kind,\n      label,\n      nominal,\n      actual,\n      delta,\n      tolerance: cad ? tol : null,\n      uncertainty,\n      chord_guard_mm,\n      status,\n      reason,\n      evidence,\n    });\n    counts[status]++;\n  }\n  for (const [i, axis] of [...'XYZ'].entries()) {\n    const actual = work?.box.span[i] ?? cloudSpan?.[i] ?? null;\n    add(\n      'dimension',\n      (cloudSpan ? 'Размах скана ' : 'Габарит ') + axis,\n      cad?.box.span[i] ?? null,\n      actual,\n      {\n        axis,\n        reference: cad ? [cad.box.min[i], cad.box.max[i]] : null,\n        source: work ? [work.box.min[i], work.box.max[i]] : null,\n      },\n      0,\n      cloudSpan ? 'Размах видимых точек зависит от полноты скана.' : null\n    );\n  }\n  const ref = cad ?? work;\n  const missing = 'Нет однозначной пары. Проверьте геометрию и совмещение.';\n  // A pair must be the unique best match from BOTH sides. The tolerance for\n  // judging the resulting lengths is deliberately not a matching parameter.\n  function match(a, b, cost) {\n    if (!b) return a.map(() => null);\n    const scores = a.map((x) => b.map((y) => cost(x, y)));\n    function winner(list) {\n      const ids = list\n        .map((d, i) => [d, i])\n        .filter(([d]) => Number.isFinite(d))\n        .sort(([x], [y]) => x - y);\n      return ids.length && !(ids.length > 1 && ids[1][0] - ids[0][0] < 0.015) ? ids[0][1] : -1;\n    }\n    const rev = b.map((_, j) => winner(scores.map((row) => row[j])));\n    return scores.map((row, i) => {\n      const j = winner(row);\n      return rev[j] === i ? b[j] : null;\n    });\n  }\n  function curveCost(a, b) {\n    if (a.kind !== b.kind || a.full !== b.full || a.openRim !== b.openRim || !!a.span !== !!b.span)\n      return Infinity;\n    const d = distance(a.center, b.center),\n      scale = Math.max(a.radius, ref.box.diag * 0.015),\n      ratio = Math.abs(Math.log(b.radius / a.radius)),\n      deg = angle(a.normal, b.normal);\n    if (ratio > Math.log(2) || d > scale || deg > 10 || Math.abs(a.sweep - b.sweep) > 15) return Infinity;\n    return d / scale + deg / 10 + ratio;\n  }\n  function describe(a) {\n    if (!a) return null;\n    const { center, normal, residual, support, sweep, sagitta, span, radius, area, faces } = a;\n    return { center, normal, residual, support, sweep, sagitta, span, radius, area, faces };\n  }\n  if (ref && !cloudSpan) {\n    const pairs = match(ref.curves, cad ? work?.curves : null, curveCost);\n    let diam = 0,\n      rad = 0;\n    const holes = [];\n    ref.curves.forEach((a, i) => {\n      const b = cad ? pairs[i] : a,\n        hole = a.kind === 'hole',\n        mul = hole ? 2 : 1,\n        num = hole ? ++diam : ++rad;\n      const title = hole ? 'Ø отверстия ' + num : 'Радиус ' + num;\n      const evidence = {\n        reference: cad ? describe(a) : null,\n        source: describe(b),\n        angle_deg: cad && b ? angle(a.normal, b.normal) : null,\n      };\n      const uncertainty = cad && b ? mul * (a.residual + b.residual) : 0;\n      const reason = cad && !b ? missing : null;\n      add(a.kind, title, cad ? mul * a.radius : null, b ? mul * b.radius : null, evidence, uncertainty, reason);\n      if (hole) holes.push({ a, b, num });\n      if (!cad || !b) return;\n      if (hole) {\n        const d = sub(b.center, a.center);\n        const centerOffset = norm(project(d, a.normal));\n        if (a.span && b.span) {\n          const ends = [-1, 1].map((s) => norm(project(plus(d, b.normal, (s * b.span) / 2), a.normal)));\n          add(\n            'position',\n            'Ось отверстия ' + num,\n            0,\n            Math.max(...ends),\n            { ...evidence, end_offsets_mm: ends, center_offset_mm: centerOffset },\n            uncertainty / 2\n          );\n          add('length', 'Длина стенки ' + num, a.span, b.span, evidence);\n        } else add('position', 'Центр отверстия ' + num, 0, centerOffset, evidence, uncertainty / 2);\n      }\n    });\n    if (cad && work)\n      for (const b of work.curves) {\n        if (!pairs.includes(b))\n          add(\n            b.kind,\n            b.kind === 'hole' ? 'Доп. контур Ø' : 'Доп. радиус',\n            null,\n            b.radius * (b.kind === 'hole' ? 2 : 1),\n            { reference: null, source: describe(b) },\n            0,\n            'В эталоне нет однозначной пары.'\n          );\n      }\n    // Nearest centre distances for adjacent, parallel holes in the same section.\n    const measured = new Set();\n    if (cad)\n      for (const { a, b, num } of holes) {\n        const near = holes\n          .filter(\n            (h) =>\n              h.num !== num &&\n              angle(a.normal, h.a.normal) < 0.05 &&\n              Math.abs(dot(a.normal, sub(a.center, h.a.center))) <= ref.box.diag * 1e-5\n          )\n          .sort((x, y) => distance(a.center, x.a.center) - distance(a.center, y.a.center));\n        for (const h of near.slice(0, 2)) {\n          const key = [h.num, num].sort((a, b) => a - b).join('–');\n          if (measured.has(key)) continue;\n          measured.add(key);\n          const actual = b && h.b ? norm(project(sub(b.center, h.b.center), a.normal)) : null;\n          add(\n            'spacing',\n            'Межосевое ' + key,\n            distance(a.center, h.a.center),\n            actual,\n            { reference: [a.center, h.a.center], source: actual == null ? null : [b.center, h.b.center] },\n            actual == null ? 0 : a.residual + b.residual + h.a.residual + h.b.residual,\n            actual == null ? missing : null\n          );\n        }\n      }\n    const planePairs = match(ref.planes, cad ? work?.planes : null, (a, b) => {\n      const deg = angle(a.normal, b.normal),\n        d = sub(a.center, b.center),\n        shift = norm(project(d, a.normal)) / Math.sqrt(a.area),\n        offset = Math.abs(dot(a.normal, d)) / ref.box.diag,\n        area = Math.abs(Math.log(a.area / b.area));\n      return deg <= 10 && shift < 0.4 && offset <= 0.15 && area < Math.log(2.1)\n        ? deg / 10 + shift + offset * 4 + area\n        : Infinity;\n    });\n    ref.planes.forEach((a, i) => {\n      const b = cad ? planePairs[i] : a;\n      const label = 'Плоскость ' + (i + 1);\n      const evidence = { reference: cad ? describe(a) : null, source: describe(b) };\n      if (!cad) {\n        add('plane', label + ' · разброс', null, a.residual, evidence);\n        return;\n      }\n      if (!b) {\n        add('plane', label, 0, null, evidence, 0, missing);\n        return;\n      }\n      // Maximum over a linear function on a triangle is attained at a vertex.\n      let min = Infinity,\n        max = -Infinity;\n      for (const p of b.points) {\n        const d = dot(sub(p, a.center), a.normal);\n        min = Math.min(min, d);\n        max = Math.max(max, d);\n      }\n      Object.assign(evidence, { min, max, angle_deg: angle(a.normal, b.normal), vertices: b.points.length });\n      add(\n        'plane',\n        label,\n        0,\n        Math.max(Math.abs(min), Math.abs(max)),\n        evidence,\n        a.residual,\n        Math.abs(a.area - b.area) > 0.2 * a.area ? 'Площади участков отличаются более чем на 20 %.' : null\n      );\n    });\n  }\n  return {\n    method: 'mesh-features-v1',\n    units: 'mm',\n    mode: cloudSpan ? 'cloud' : cad ? 'comparison' : 'single',\n    tolerance: cad ? tol : null,\n    contributes_to_score: false,\n    counts,\n    rows,\n    bounds: { reference: cad?.box ?? null, source: work?.box ?? null },\n    truncated: !!(work?.truncated || cad?.truncated),\n    limitations:\n      'Triangulated boundaries and planar patches only; not a B-rep feature tree. A ring does not establish a through hole. No coverage, manufacturing tolerance or physical accuracy is certified.',\n  };\n}\n\n\n\n\n\nconst MAX_BYTES = 64 * 1024 * 1024,\n  MAX_POINTS = 2_000_000,\n  MAX_TRI = 100_000,\n  MAX_PAIRS = 25_000_000,\n  MAX_NODES = 20_000_000;\nconst dec = new TextDecoder('utf-8', { fatal: true });\nconst TYPES = {\n  char: [1, 'getInt8', -128, 127],\n  int8: [1, 'getInt8', -128, 127],\n  uchar: [1, 'getUint8', 0, 255],\n  uint8: [1, 'getUint8', 0, 255],\n  short: [2, 'getInt16', -32768, 32767],\n  int16: [2, 'getInt16', -32768, 32767],\n  ushort: [2, 'getUint16', 0, 65535],\n  uint16: [2, 'getUint16', 0, 65535],\n  int: [4, 'getInt32', -2147483648, 2147483647],\n  int32: [4, 'getInt32', -2147483648, 2147483647],\n  uint: [4, 'getUint32', 0, 4294967295],\n  uint32: [4, 'getUint32', 0, 4294967295],\n  float: [4, 'getFloat32'],\n  float32: [4, 'getFloat32'],\n  double: [8, 'getFloat64'],\n  float64: [8, 'getFloat64'],\n};\nconst fail = (m) => {\n  throw Error(m);\n};\nconst number = (s) => {\n  if (!/^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?$/.test(s)) fail('Некорректное число');\n  let v = Number(s);\n  if (!Number.isFinite(v)) fail('Некорректное число');\n  return v;\n};\nconst coord = (x) => {\n  if (!Number.isFinite(x) || Math.abs(x) > 1e12) fail('Координаты вне допустимого диапазона');\n  return x;\n};\nfunction checkBuffer(buf) {\n  if (!(buf instanceof ArrayBuffer) || buf.byteLength > MAX_BYTES || buf.byteLength === 0)\n    fail('Размер файла должен быть от 1 байта до 64 МБ');\n}\nfunction lines(s) {\n  return s.replace(/\\r\\n/g, '\\n').split('\\n');\n}\nfunction parseScan(buf, name) {\n  checkBuffer(buf);\n  if (/\\.csv$/i.test(name)) {\n    let raw = lines(dec.decode(buf));\n    if (raw.at(-1) === '') raw.pop();\n    let headers = raw\n      .shift()\n      .split(',')\n      .map((s) => s.trim().toLowerCase());\n    if (new Set(headers).size !== headers.length) fail('Дублированные колонки CSV');\n    let idx = ['x', 'y', 'z'].map((k) => headers.indexOf(k));\n    if (idx.includes(-1) || !raw.length || raw.length > MAX_POINTS)\n      fail('CSV: требуются x,y,z, до 2 млн строк');\n    let out = new Float64Array(raw.length * 3);\n    raw.forEach((s, i) => {\n      let a = s.split(',');\n      if (a.length !== headers.length) fail('Неверное число колонок CSV');\n      idx.forEach((j, k) => (out[3 * i + k] = coord(number(a[j].trim()))));\n    });\n    return out;\n  }\n  if (!/\\.ply$/i.test(name)) fail('Поддерживаются PLY и CSV');\n  let b = new Uint8Array(buf),\n    end = 0,\n    hs = [];\n  while (end < Math.min(b.length, 65536)) {\n    let j = b.indexOf(10, end);\n    if (j < 0 || j > 65535) break;\n    let l = dec.decode(b.subarray(end, j)).replace(/\\r$/, '');\n    hs.push(l);\n    end = j + 1;\n    if (l === 'end_header') break;\n  }\n  if (hs[0] !== 'ply' || hs.at(-1) !== 'end_header') fail('Некорректный заголовок PLY');\n  let fmt = null,\n    n = null,\n    props = [],\n    vertex = false;\n  for (let l of hs.slice(1, -1)) {\n    let t = l.trim().split(/\\s+/);\n    if (t[0] === 'comment' || t[0] === 'obj_info') continue;\n    if (t[0] === 'format') {\n      if (\n        fmt ||\n        t.length !== 3 ||\n        t[2] !== '1.0' ||\n        !['ascii', 'binary_little_endian', 'binary_big_endian'].includes(t[1])\n      )\n        fail('Неизвестный формат PLY');\n      fmt = t[1];\n    } else if (t[0] === 'element') {\n      if (t[1] !== 'vertex' || n !== null || !/^\\d+$/.test(t[2])) fail('PLY должен содержать только вершины');\n      n = Number(t[2]);\n      vertex = true;\n    } else if (t[0] === 'property') {\n      if (\n        !vertex ||\n        t.length !== 3 ||\n        !Object.hasOwn(TYPES, t[1]) ||\n        props.some((p) => p.name === t[2]) ||\n        props.length >= 32\n      )\n        fail('Некорректные свойства PLY');\n      props.push({ type: t[1], name: t[2] });\n    } else fail('Неподдерживаемый заголовок PLY');\n  }\n  if (!fmt || !n || n > MAX_POINTS) fail('PLY: до 2 млн точек');\n  let idx = ['x', 'y', 'z'].map((k) => props.findIndex((p) => p.name === k));\n  if (idx.includes(-1)) fail('Нет координат x,y,z');\n  let out = new Float64Array(n * 3);\n  if (fmt === 'ascii') {\n    let rows = lines(dec.decode(b.subarray(end)));\n    if (rows.at(-1) === '') rows.pop();\n    if (rows.length !== n) fail('Число точек не соответствует заголовку');\n    for (let i = 0; i < n; i++) {\n      let vals = rows[i].trim().split(/\\s+/);\n      if (vals.length !== props.length) fail('Неверная строка PLY');\n      for (let j = 0; j < props.length; j++) {\n        let v = number(vals[j]),\n          type = TYPES[props[j].type];\n        if (type.length === 4 && (!Number.isInteger(v) || v < type[2] || v > type[3]))\n          fail('Неверное целочисленное свойство');\n        if (type[1] === 'getFloat32') {\n          v = Math.fround(v);\n          if (!Number.isFinite(v)) fail('Переполнение float32');\n        }\n        let k = idx.indexOf(j);\n        if (k >= 0) out[3 * i + k] = coord(v);\n      }\n    }\n  } else {\n    let stride = props.reduce((s, p) => s + TYPES[p.type][0], 0);\n    if (end + stride * n !== buf.byteLength) fail('Размер бинарного PLY не соответствует заголовку');\n    let d = new DataView(buf),\n      le = fmt === 'binary_little_endian',\n      pos = end;\n    for (let i = 0; i < n; i++)\n      for (let j = 0; j < props.length; j++) {\n        let [sz, method] = TYPES[props[j].type],\n          v = d[method](pos, le);\n        pos += sz;\n        if (!Number.isFinite(v)) fail('Некорректное свойство PLY');\n        let k = idx.indexOf(j);\n        if (k >= 0) out[3 * i + k] = coord(v);\n      }\n  }\n  return out;\n}\nfunction parseSTL(buf, scale = 1) {\n  checkBuffer(buf);\n  if (isStepBuffer(buf)) {\n    if (scale !== 1) fail('STEP содержит собственные единицы. Используйте миллиметры после импорта.');\n    const { mesh, cad } = parseStep(buf);\n    if (!mesh.length || mesh.length > MAX_TRI) fail('Для STEP требуется от 1 до 100 000 треугольников.');\n    mesh.cad = cad;\n    return mesh;\n  }\n  const dv = new DataView(buf),\n    n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;\n  if (n > 0 && 84 + n * 50 === buf.byteLength) {\n    if (n > MAX_TRI) fail('Слишком много треугольников STL');\n    const out = [];\n    for (let i = 0; i < n; i++) {\n      let a = [],\n        p = 84 + 50 * i;\n      for (let k = 0; k < 12; k++) {\n        let v = coord(dv.getFloat32(p + 4 * k, true));\n        if (k >= 3) a.push(v);\n      }\n      out.push(a);\n    }\n    return out;\n  }\n  const rows = lines(dec.decode(buf))\n      .map((l) => l.trim())\n      .filter(Boolean),\n    out = [];\n  if (!/^solid(?:\\s|$)/i.test(rows[0] ?? '') || !/^endsolid(?:\\s|$)/i.test(rows.at(-1) ?? ''))\n    fail('Неверный STL');\n  if (rows.length < 9 || (rows.length - 2) % 7 !== 0) fail('Некорректная структура ASCII STL');\n  const triple = (line, keyword) => {\n    let t = line.split(/\\s+/);\n    if (t.length !== keyword.length + 3 || keyword.some((v, i) => t[i].toLowerCase() !== v))\n      fail('Некорректная строка ASCII STL');\n    return t.slice(keyword.length).map((x) => coord(number(x)));\n  };\n  for (let i = 1; i < rows.length - 1; i += 7) {\n    triple(rows[i], ['facet', 'normal']);\n    if (\n      !/^outer\\s+loop$/i.test(rows[i + 1]) ||\n      !/^endloop$/i.test(rows[i + 5]) ||\n      !/^endfacet$/i.test(rows[i + 6])\n    )\n      fail('Некорректная грань ASCII STL');\n    out.push([0, 1, 2].flatMap((k) => triple(rows[i + 2 + k], ['vertex'])));\n    if (out.length > MAX_TRI) fail('Слишком много треугольников STL');\n  }\n  return out;\n}\nconst sub = (a, b) => a.map((v, i) => v - b[i]);\nconst dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);\nconst cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];\nconst add = (a, b, t) => a.map((v, i) => v + t * b[i]);\nconst sq = (a, b) => dot(sub(a, b), sub(a, b));\nfunction triangle(t) {\n  let [a, b, c] = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)],\n    ab = sub(b, a),\n    ac = sub(c, a),\n    n = cross(ab, ac),\n    nn = dot(n, n);\n  if (!(nn > 1e-16 * dot(ab, ab) * dot(ac, ac)) || Math.min(dot(ab, ab), dot(ac, ac), sq(b, c)) < 1e-24)\n    fail('Вырожденный или плохо обусловленный треугольник STL');\n  return { a, b, c, ab, ac, n, nn };\n}\nconst seg = (p, a, b) => {\n  let d = sub(b, a),\n    t = Math.max(0, Math.min(1, dot(sub(p, a), d) / dot(d, d)));\n  return sq(p, add(a, d, t));\n};\nfunction dist2(p, t) {\n  const { a, b, c, ab, ac, n, nn } = t;\n  let shift = dot(sub(p, a), n) / nn,\n    q = add(p, n, -shift);\n  if (\n    dot(cross(ab, sub(q, a)), n) >= 0 &&\n    dot(cross(sub(c, b), sub(q, b)), n) >= 0 &&\n    dot(cross(sub(a, c), sub(q, c)), n) >= 0\n  )\n    return shift * shift * nn;\n  return Math.min(seg(p, a, b), seg(p, b, c), seg(p, c, a));\n}\n// Outward-rounded BVH pruning bounds for exact binary64 input coordinates.\n// Leaf distances are floating-point diagnostics, not certified enclosures.\nconst bvhBits = new DataView(new ArrayBuffer(8));\nfunction nextDownNN(x) {\n  if (x === 0) return 0;\n  bvhBits.setFloat64(0, x);\n  let lo = bvhBits.getUint32(4),\n    hi = bvhBits.getUint32(0);\n  bvhBits.setUint32(4, (lo - 1) >>> 0);\n  if (lo === 0) bvhBits.setUint32(0, hi - 1);\n  return bvhBits.getFloat64(0);\n}\nfunction nextUpNN(x) {\n  bvhBits.setFloat64(0, x === 0 ? 0 : x);\n  let lo = bvhBits.getUint32(4),\n    hi = bvhBits.getUint32(0);\n  bvhBits.setUint32(4, (lo + 1) >>> 0);\n  if (lo === 0xffffffff) bvhBits.setUint32(0, hi + 1);\n  return bvhBits.getFloat64(0);\n}\nfunction boxLower2(p, { lo, hi }) {\n  let sum = 0;\n  for (let k = 0; k < 3; k++) {\n    let x = p[k];\n    if (x >= lo[k] && x <= hi[k]) continue;\n    let d = nextDownNN(x < lo[k] ? lo[k] - x : x - hi[k]);\n    sum = nextDownNN(sum + nextDownNN(d * d));\n  }\n  return sum;\n}\nfunction vertexUpper2(p, v) {\n  let sum = 0;\n  for (let k = 0; k < 3; k++) {\n    let x = p[k],\n      y = v[k];\n    if (x === y) continue;\n    let d = nextUpNN(Math.abs(x - y));\n    sum = nextUpNN(sum + nextUpNN(d * d));\n  }\n  return sum;\n}\nfunction meshCoord(x) {\n  if (!Number.isFinite(x) || Math.abs(x) > 1e6)\n    fail('Для сравнения STL координаты после перевода должны быть в пределах ±1 000 000 мм');\n  return x;\n}\nfunction buildTriangleBVH(ts) {\n  const center = (t, k) => (t.a[k] + t.b[k] + t.c[k]) / 3;\n  function build(items) {\n    let lo = [Infinity, Infinity, Infinity],\n      hi = [-Infinity, -Infinity, -Infinity];\n    for (let t of items)\n      for (let k = 0; k < 3; k++) {\n        lo[k] = Math.min(lo[k], t.a[k], t.b[k], t.c[k]);\n        hi[k] = Math.max(hi[k], t.a[k], t.b[k], t.c[k]);\n      }\n    if (items.length <= 4) return { lo, hi, ts: items };\n    let axis = 0;\n    for (let k = 1; k < 3; k++) if (hi[k] - lo[k] > hi[axis] - lo[axis]) axis = k;\n    items.sort((a, b) => center(a, axis) - center(b, axis));\n    let m = items.length >> 1;\n    return {\n      lo,\n      hi,\n      axis,\n      split: center(items[m], axis),\n      left: build(items.slice(0, m)),\n      right: build(items.slice(m)),\n    };\n  }\n  if (!ts.length || ts.length > MAX_TRI) fail('STL должен содержать 1–100 000 треугольников');\n  return build(ts.slice());\n}\nfunction nearestTriangle(\n  root,\n  p,\n  work = { nodes: 0, pairs: 0, pruned: 0 },\n  maxNodes = MAX_NODES,\n  maxPairs = MAX_PAIRS\n) {\n  let stack = [root],\n    best = Infinity,\n    upper = Infinity;\n  while (stack.length) {\n    if (work.nodes >= maxNodes) fail('Исчерпан лимит обхода дерева STL; частичный результат не используется');\n    let node = stack.pop();\n    work.nodes++;\n    // Strict greater-than preserves ties; slight extra review slack only widens traversal.\n    if (boxLower2(p, node) > upper) {\n      work.pruned++;\n      continue;\n    }\n    if (node.ts) {\n      for (let t of node.ts) {\n        if (work.pairs >= maxPairs)\n          fail('Исчерпан лимит проверок треугольников STL; частичный результат не используется');\n        work.pairs++;\n        let d = dist2(p, t);\n        if (!Number.isFinite(d) || d < 0) fail('Численно неустойчивое расстояние STL');\n        best = Math.min(best, d);\n        upper = Math.min(upper, vertexUpper2(p, t.a), vertexUpper2(p, t.b), vertexUpper2(p, t.c));\n      }\n    } else if (p[node.axis] < node.split) stack.push(node.right, node.left);\n    else stack.push(node.left, node.right);\n  }\n  return best;\n}\nfunction analyze(points, mesh, scale, meshScale, tol) {\n  return analyzePoints(points, mesh, scale, meshScale, tol, null);\n}\n// Keep the full ordered [x,y,z,d] rows only for bounded surface comparisons.\n// The preview stays decimated and the percentile calculation sorts distances separately.\nfunction analyzePoints(points, mesh, scale, meshScale, tol, detail) {\n  if (!(points instanceof Float64Array) || !points.length || points.length % 3) fail('Некорректные точки');\n  if (scale !== null && ![1, 10, 1000].includes(scale)) fail('Некорректные единицы');\n  const n = points.length / 3,\n    lo = [Infinity, Infinity, Infinity],\n    hi = [-Infinity, -Infinity, -Infinity];\n  const set = n <= 250000 ? new Set() : null,\n    preview = [],\n    stride = Math.max(1, Math.ceil(n / 3500));\n  const units = scale ? 'мм' : 'исходные единицы',\n    work = { nodes: 0, pairs: 0, pruned: 0 };\n  let dist = null,\n    ts = null,\n    tree = null;\n  if (mesh) {\n    if (!scale || ![1, 10, 1000].includes(meshScale) || !(Number.isFinite(tol) && tol > 0))\n      fail('Укажите единицы и положительный порог');\n    ts = mesh.map((t) => triangle(t.map((v) => meshCoord(v * meshScale))));\n    tree = buildTriangleBVH(ts);\n    dist = new Float64Array(n);\n  }\n  let sum = 0,\n    inside = 0,\n    max = -1,\n    critical = null,\n    criticalIndex = -1;\n  for (let i = 0; i < n; i++) {\n    const p = [0, 1, 2].map((k) => coord(points[i * 3 + k] * (scale ?? 1)));\n    p.forEach((v, k) => {\n      lo[k] = Math.min(lo[k], v);\n      hi[k] = Math.max(hi[k], v);\n    });\n    if (set) set.add(p.join(','));\n    let dd = null;\n    if (ts) {\n      p.forEach(meshCoord);\n      const d = nearestTriangle(tree, p, work);\n      dd = Math.sqrt(d);\n      dist[i] = dd;\n      sum += d;\n      if (dd <= tol) inside++;\n      if (dd > max) {\n        max = dd;\n        critical = [...p, dd];\n        criticalIndex = i;\n      }\n      if (detail) detail.samples.push([...p, dd]);\n    }\n    if (i % stride === 0) preview.push([...p, dd]);\n  }\n  let metrics = null;\n  if (dist) {\n    dist.sort();\n    metrics = {\n      triangles: ts.length,\n      rms: Math.sqrt(sum / n),\n      p95: dist[Math.ceil(0.95 * n) - 1],\n      max,\n      within: inside / n,\n      threshold_mm: tol,\n      method: 'bounded_triangle_bvh',\n      evaluated_pairs: work.pairs,\n      possible_pairs: n * ts.length,\n      node_visits: work.nodes,\n      pruned_subtrees: work.pruned,\n      numerical_certification: 'not_verified',\n    };\n    if (critical && criticalIndex % stride !== 0) preview.push(critical);\n    // Reuse this target's BVH before it is released. Explicit sites have a separate\n    // work budget, so neither the sampled metrics nor their work counters change.\n    if (detail?.sites) {\n      const siteWork = { nodes: 0, pairs: 0, pruned: 0 };\n      detail.siteDistances = detail.sites.map((p) => Math.sqrt(nearestTriangle(tree, p, siteWork)));\n    }\n  }\n  const meshStride = mesh ? Math.max(1, Math.ceil(mesh.length / 5000)) : 1;\n  return {\n    schema: 'reverse-lab-web-0.11',\n    point_count: n,\n    duplicate_count: set ? n - set.size : null,\n    units,\n    minimum: lo,\n    maximum: hi,\n    span: hi.map((x, i) => x - lo[i]),\n    comparison: metrics,\n    preview,\n    mesh_preview_indices: mesh ? mesh.map((_, i) => i).filter((i) => i % meshStride === 0) : [],\n    mesh_preview: mesh\n      ? mesh.filter((_, i) => i % meshStride === 0).map((t) => t.map((v) => v * meshScale))\n      : [],\n    coverage: 'UNKNOWN',\n    physical_accuracy: 'UNKNOWN',\n    competence: 'UNKNOWN',\n  };\n}\nfunction demo(mask = false) {\n  let p = [],\n    sites = [];\n  for (let x = 0; x <= 40; x++)\n    for (let y = 0; y <= 20; y++) {\n      sites.push(x, y, 0);\n      if (mask && x > 10 && x < 30 && y > 5 && y < 15) continue;\n      p.push(x, y, 0.1);\n    }\n  let mesh = [\n      [0, 0, 0, 40, 0, 0, 40, 20, 0],\n      [0, 0, 0, 40, 20, 0, 0, 20, 0],\n    ],\n    scan = new Float64Array(p),\n    r = analyze(scan, mesh, 1, 1, 0.15);\n  r.site_coverage = scanCoverage(scan, new Float64Array(sites), 0.15);\n  return r;\n}\n\nfunction largeDemo() {\n  const mesh = [];\n  for (let i = 0; i < 50; i++)\n    for (let j = 0; j < 50; j++)\n      mesh.push([i, j, 0, i + 1, j, 0, i + 1, j + 1, 0], [i, j, 0, i + 1, j + 1, 0, i, j + 1, 0]);\n  const p = new Float64Array(20000 * 3);\n  let s = 8721;\n  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;\n  for (let i = 0; i < 20000; i++) {\n    p[3 * i] = rand() * 50;\n    p[3 * i + 1] = rand() * 50;\n    p[3 * i + 2] = rand() * 0.4 - 0.2;\n  }\n  return analyze(p, mesh, 1, 1, 0.1);\n}\n// Diagnostic reference-site visibility; no physical or competence verdict.\nfunction scanCoverage(scan, sites, r, budget = 30_000_000, detail = false) {\n  const unknown = (reason) => ({\n    status: 'UNKNOWN',\n    reason,\n    threshold_mm: r,\n    unique_sites: null,\n    detected: null,\n    missing: null,\n    borderline: null,\n    interval: null,\n    preview: [],\n  });\n  if (\n    !(scan instanceof Float64Array) ||\n    !(sites instanceof Float64Array) ||\n    scan.length % 3 ||\n    sites.length % 3 ||\n    scan.length > 6_000_000 ||\n    sites.length > 300_000 ||\n    !Number.isSafeInteger(budget) ||\n    budget < 0 ||\n    budget > 50_000_000\n  )\n    return unknown('Недопустимый размер или бюджет расчёта');\n  if (!(r >= 1e-9 && r <= 1e9)) return unknown('Радиус вне допустимого диапазона 1e-9…1e9 мм');\n  const n = scan.length / 3,\n    m = sites.length / 3;\n  if (!m) return unknown('Нет эталонных точек');\n  if (detail && m > 1000) return unknown('Подробный режим: до 1000 точек');\n  const capacity = (count) => {\n    let c = 1;\n    while (c < 2 * count) c *= 2;\n    return c;\n  };\n  let bits, heads, next, seen;\n  try {\n    bits = new DataView(new ArrayBuffer(8));\n    heads = new Int32Array(capacity(n));\n    next = new Int32Array(n);\n    seen = new Int32Array(capacity(m));\n  } catch (e) {\n    if (e instanceof RangeError) return unknown('Недостаточно памяти');\n    throw e;\n  }\n  bits.setFloat64(0, r);\n  const exp = (bits.getUint32(0) >>> 20) & 2047;\n  bits.setUint32(0, (exp + 2) << 20);\n  bits.setUint32(4, 0);\n  const w = bits.getFloat64(0);\n  // Division by a normal power of two is exact when the result is normal.\n  // The conservative cell width is >2r, so any possible hit (including the review band) is in one of 27 neighbors.\n  for (const xyz of [scan, sites])\n    for (let i = 0; i < xyz.length; i++) {\n      let x = xyz[i],\n        q = Math.abs(x / w);\n      if (!(q <= 2 ** 30) || (x !== 0 && q < 1e-300))\n        return unknown('Отношение координат к радиусу слишком велико или мало');\n    }\n  const cell = (x) => Math.floor(x / w),\n    mix = (x) => {\n      x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);\n      x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);\n      return x ^ (x >>> 16);\n    };\n  const hash = (a, b, c) => mix(a ^ Math.imul(b, 0x9e3779b1) ^ Math.imul(c, 0x85ebca77));\n  const hashFloat = (x) => {\n    bits.setFloat64(0, x === 0 ? 0 : x);\n    return mix(bits.getInt32(0) ^ mix(bits.getInt32(4)));\n  };\n  let left = budget;\n  const gm = heads.length - 1,\n    sm = seen.length - 1;\n  function gridSlot(a, b, c) {\n    for (let p = hash(a, b, c) & gm; ; p = (p + 1) & gm) {\n      if (left-- <= 0) return -1;\n      let id = heads[p];\n      if (!id) return p;\n      let j = 3 * (id - 1);\n      if (cell(scan[j]) === a && cell(scan[j + 1]) === b && cell(scan[j + 2]) === c) return p;\n    }\n  }\n  for (let i = 0, k = 0; i < n; i++, k += 3) {\n    let p = gridSlot(cell(scan[k]), cell(scan[k + 1]), cell(scan[k + 2]));\n    if (p < 0) return unknown('Лимит работы исчерпан');\n    next[i] = heads[p];\n    heads[p] = i + 1;\n  }\n  // Numerical review band is a heuristic, not a certified uncertainty interval.\n  const lo = r * (1 - 32 * Number.EPSILON),\n    hi = r * (1 + 32 * Number.EPSILON);\n  let unique = 0,\n    hits = 0,\n    amb = 0,\n    miss = 0,\n    preview = [],\n    rows = [],\n    stride = Math.max(1, Math.ceil(m / 3500));\n  const min = [Infinity, Infinity, Infinity],\n    max = [-Infinity, -Infinity, -Infinity];\n  for (let i = 0, k = 0; i < m; i++, k += 3) {\n    let x = sites[k],\n      y = sites[k + 1],\n      z = sites[k + 2],\n      p = hash(hashFloat(x), hashFloat(y), hashFloat(z)) & sm;\n    for (;;) {\n      if (left-- <= 0) return unknown('Лимит работы исчерпан');\n      let id = seen[p];\n      if (!id) break;\n      let j = 3 * (id - 1);\n      if (sites[j] === x && sites[j + 1] === y && sites[j + 2] === z) break;\n      p = (p + 1) & sm;\n    }\n    if (seen[p]) continue;\n    seen[p] = i + 1;\n    unique++;\n    [x, y, z].forEach((v, j) => {\n      min[j] = Math.min(min[j], v);\n      max[j] = Math.max(max[j], v);\n    });\n    let hit = false,\n      borderline = false,\n      nearest = Infinity,\n      a = cell(x),\n      b = cell(y),\n      c = cell(z);\n    neighbors: for (let u = a - 1; u <= a + 1; u++)\n      for (let v = b - 1; v <= b + 1; v++)\n        for (let t = c - 1; t <= c + 1; t++) {\n          let slot = gridSlot(u, v, t);\n          if (slot < 0) return unknown('Лимит работы исчерпан');\n          for (let id = heads[slot]; id; id = next[id - 1]) {\n            if (left-- <= 0) return unknown('Лимит работы исчерпан');\n            let j = 3 * (id - 1),\n              d = Math.hypot(scan[j] - x, scan[j + 1] - y, scan[j + 2] - z);\n            if (d <= hi) nearest = Math.min(nearest, d);\n            if (d < lo) {\n              hit = true;\n              if (!detail) break neighbors;\n            }\n            if (d <= hi) borderline = true;\n          }\n        }\n    const kind = hit ? 'observed' : borderline ? 'boundary' : 'missing';\n    if (hit) hits++;\n    else if (borderline) amb++;\n    else miss++;\n    if ((unique - 1) % stride === 0) preview.push([x, y, z, kind]);\n    if (detail)\n      rows.push({ xyz: [x, y, z], status: kind, distance_mm: Number.isFinite(nearest) ? nearest : null });\n  }\n  return {\n    status: amb ? 'UNKNOWN' : 'OK',\n    reason: amb ? 'Есть точки на численной границе порога' : null,\n    threshold_mm: r,\n    unique_sites: unique,\n    duplicate_sites: m - unique,\n    detected: hits,\n    missing: miss,\n    borderline: amb,\n    interval: [hits / unique, (hits + amb) / unique],\n    fraction: amb ? null : hits / unique,\n    numerical_review_band_mm: [lo, hi],\n    cell_width_mm: w,\n    work_units: budget - left,\n    preview,\n    minimum: min,\n    maximum: max,\n    ...(detail ? { rows } : {}),\n  };\n}\nconst scaledPoints = (pts, scale) => {\n  if (![1, 10, 1000].includes(scale)) fail('Укажите единицы всех облаков');\n  return Float64Array.from(pts, (v) => coord(v * scale));\n};\n// Proper rigid registration: fixed matched landmarks only, no fitted scale or reflection.\n// Numerical conditioning guard and review margin are heuristic diagnostics, not certified uncertainty.\nfunction parseLandmarks(buf) {\n  checkBuffer(buf);\n  if (buf.byteLength > 256 * 1024) fail('Файл реперов должен быть до 256 КБ');\n  const rows = lines(dec.decode(buf).trim()),\n    head = rows\n      .shift()\n      .split(',')\n      .map((s) => s.trim().toLowerCase());\n  if (head.join(',') !== 'id,set,sx,sy,sz,tx,ty,tz' || rows.length < 6 || rows.length > 200)\n    fail('CSV реперов: id,set,sx,sy,sz,tx,ty,tz; 6–200 записей');\n  const ids = new Set();\n  return rows.map((line) => {\n    const a = line.split(',').map((x) => x.trim());\n    if (\n      a.length !== 8 ||\n      !/^[A-Za-z0-9_-]{1,48}$/.test(a[0]) ||\n      ids.has(a[0]) ||\n      !['fit', 'check'].includes(a[1])\n    )\n      fail('Некорректный или повторный ID репера, либо набор fit/check');\n    ids.add(a[0]);\n    const p = a.slice(2).map((s) => meshCoord(number(s)));\n    return { id: a[0], set: a[1], s: p.slice(0, 3), t: p.slice(3) };\n  });\n}\nfunction regJacobi(M) {\n  const n = M.length,\n    scale = Math.max(...M.flat().map(Math.abs));\n  if (!(scale > 0 && Number.isFinite(scale))) fail('Вырожденная матрица регистрации');\n  const A = M.map((r) => r.map((x) => x / scale)),\n    V = A.map((r, i) => r.map((_, j) => +(i === j)));\n  for (let step = 0; step <= 128; step++) {\n    let p = 0,\n      q = 1,\n      off = 0;\n    for (let i = 0; i < n; i++)\n      for (let j = i + 1; j < n; j++)\n        if (Math.abs(A[i][j]) > off) {\n          p = i;\n          q = j;\n          off = Math.abs(A[i][j]);\n        }\n    if (off <= 32 * Number.EPSILON) return { d: A.map((r, i) => r[i]), V };\n    if (step === 128) fail('Численная итерация регистрации не сошлась');\n    const b = A[p][q],\n      delta = (A[q][q] - A[p][p]) / 2,\n      u = delta === 0 ? 1 : b / (delta + Math.sign(delta) * Math.hypot(delta, b)),\n      c = 1 / Math.hypot(1, u),\n      s = u * c;\n    A[p][p] -= u * b;\n    A[q][q] += u * b;\n    A[p][q] = A[q][p] = 0;\n    for (let k = 0; k < n; k++) {\n      if (k !== p && k !== q) {\n        const x = A[k][p],\n          y = A[k][q];\n        A[k][p] = A[p][k] = c * x - s * y;\n        A[k][q] = A[q][k] = s * x + c * y;\n      }\n      const x = V[k][p],\n        y = V[k][q];\n      V[k][p] = c * x - s * y;\n      V[k][q] = s * x + c * y;\n    }\n  }\n}\nfunction fitLandmarks(rows, tol) {\n  if (\n    !Array.isArray(rows) ||\n    rows.length > 200 ||\n    rows.length < 6 ||\n    !(Number.isFinite(tol) && tol >= 1e-6 && tol <= 1e6)\n  )\n    fail('Некорректные реперы или порог (1e-6…1e6 мм)');\n  const ids = new Set(),\n    point = (p) =>\n      Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6);\n  for (const r of rows) {\n    if (\n      !r ||\n      typeof r.id !== 'string' ||\n      ids.has(r.id) ||\n      !['fit', 'check'].includes(r.set) ||\n      !point(r.s) ||\n      !point(r.t)\n    )\n      fail('Некорректные или повторные реперы');\n    ids.add(r.id);\n  }\n  const f = rows.filter((r) => r.set === 'fit'),\n    h = rows.filter((r) => r.set === 'check');\n  if (f.length < 4 || h.length < 2) fail('Требуются минимум 4 расчётных и 2 проверочных репера');\n  const norm = (v) => Math.hypot(...v),\n    zero = () => Array.from({ length: 3 }, () => [0, 0, 0]);\n  for (const k of ['s', 't'])\n    for (let i = 0; i < rows.length; i++)\n      for (let j = 0; j < i; j++)\n        if (norm(sub(rows[i][k], rows[j][k])) <= 1e-6)\n          fail('Совпадающие или слишком близкие реперы в одном кадре');\n  function prepare(P) {\n    const origin = P[0],\n      n = P.length,\n      mean = [0, 0, 0],\n      offsets = P.map((p) => sub(p, origin));\n    for (let v of offsets) for (let k = 0; k < 3; k++) mean[k] += v[k] / n;\n    const center = (p) => sub(sub(p, origin), mean),\n      pts = offsets.map((v) => sub(v, mean));\n    let spread = 0;\n    for (const p of pts) spread = Math.max(spread, ...p.map(Math.abs));\n    if (!(spread > 0)) fail('Нулевой размах реперов');\n    const U = pts.map((v) => v.map((x) => x / spread)),\n      C = zero();\n    for (let v of U) for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++) C[i][j] += (v[i] * v[j]) / n;\n    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) C[j][i] = C[i][j];\n    const { d } = regJacobi(C),\n      ratio = Math.min(...d) / Math.max(...d);\n    if (!(ratio > 1e-8)) fail('Расчётные реперы должны быть пространственно распределены, не в плоскости');\n    return { origin, mean, center, U, ratio };\n  }\n  const X = prepare(f.map((r) => r.s)),\n    Y = prepare(f.map((r) => r.t)),\n    S = zero(),\n    n = f.length;\n  for (let k = 0; k < n; k++)\n    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += (X.U[k][i] * Y.U[k][j]) / n;\n  const [[a, b, c], [d, e, g], [i, j, k]] = S; // source-centered * target-centered^T\n  const { d: evals, V } = regJacobi([\n    [a + e + k, g - j, i - c, b - d],\n    [g - j, a - e - k, b + d, c + i],\n    [i - c, b + d, -a + e - k, g + j],\n    [b - d, c + i, g + j, -a - e + k],\n  ]);\n  const [best, second] = [0, 1, 2, 3].sort((a, b) => evals[b] - evals[a]);\n  if (!(evals[best] - evals[second] > 1e-8 * Math.max(...evals.map(Math.abs))))\n    fail('Поворот не определяется однозначно');\n  const Q = V.map((r) => r[best]),\n    qn = norm(Q),\n    [w, x, y, z] = Q.map((v) => v / qn);\n  const R = [\n    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],\n    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],\n    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],\n  ];\n  const rot = (p) => R.map((r) => dot(r, p)),\n    det = dot(R[0], cross(R[1], R[2]));\n  if (\n    !(Math.abs(det - 1) < 1e-8) ||\n    R.some((row, i) => R.some((b, j) => Math.abs(dot(row, b) - (i === j ? 1 : 0)) > 1e-8))\n  )\n    fail('Неустойчивая матрица поворота');\n  const apply = (p) => {\n    if (!point(p)) fail('Координаты скана при регистрации вне диапазона ±1 000 000 мм');\n    const v = rot(X.center(p)).map((q, i) => Y.origin[i] + (Y.mean[i] + q));\n    return v.map(meshCoord);\n  };\n  const calc = (rs) => {\n    let values = rs.map((r) => ({ id: r.id, mm: norm(sub(rot(X.center(r.s)), Y.center(r.t))) }));\n    return {\n      count: values.length,\n      rms: Math.sqrt(values.reduce((acc, r) => acc + r.mm * r.mm, 0) / values.length),\n      max: Math.max(...values.map((r) => r.mm)),\n      values,\n    };\n  };\n  const fit = calc(f),\n    check = calc(h),\n    largest = Math.max(fit.max, check.max);\n  let maxCoord = 1;\n  for (const r of rows)\n    for (const p of [r.s, r.t]) for (const x of p) maxCoord = Math.max(maxCoord, Math.abs(x));\n  const review = Math.max(1e-8, 256 * Number.EPSILON * maxCoord),\n    status = largest > tol + review ? 'FAIL' : largest < tol - review ? 'OK' : 'UNKNOWN';\n  // t for report; centered calculation used for all points to limit cancellation.\n  const T = rot(X.center([0, 0, 0])).map((q, i) => Y.origin[i] + (Y.mean[i] + q));\n  const report = {\n    method: 'proper_rigid_horn_landmarks',\n    status,\n    fit,\n    check,\n    threshold_mm: tol,\n    numerical_review_mm: review,\n    rotation: R,\n    translation_mm: T,\n    determinant: det,\n    fit_condition_ratio: [X.ratio, Y.ratio],\n    scale_fitted: false,\n    independence: 'declared_not_verified',\n    physical_accuracy: 'UNKNOWN',\n    competence: 'UNKNOWN',\n  };\n  return { report, apply };\n}\nfunction transformScan(pts, scale, apply) {\n  if (![1, 10, 1000].includes(scale)) fail('Укажите единицы скана');\n  const out = new Float64Array(pts.length);\n  for (let i = 0; i < pts.length; i += 3) {\n    let p = apply([pts[i] * scale, pts[i + 1] * scale, pts[i + 2] * scale]);\n    out.set(p, i);\n  }\n  return out;\n}\nconst demoRows = () =>\n  [\n    [0, 0, 0],\n    [10, 0, 0],\n    [0, 10, 0],\n    [0, 0, 10],\n    [5, 5, 5],\n    [10, 5, 2],\n  ].map((p, i) => ({\n    id: (i < 4 ? 'F' : 'C') + (i + 1),\n    set: i < 4 ? 'fit' : 'check',\n    s: p,\n    t: [10 - p[1], 20 + p[0], 30 + p[2]],\n  }));\nfunction registeredDemo() {\n  const rows = demoRows(),\n    reg = fitLandmarks(rows, 0.1),\n    p = [],\n    sites = [];\n  for (let x = 10; x <= 30; x++)\n    for (let y = 20; y <= 40; y++) {\n      sites.push(x, y, 30);\n      p.push(y - 20, 10 - x, 0.1);\n    }\n  let transformed = transformScan(new Float64Array(p), 1, reg.apply),\n    mesh = [\n      [10, 20, 30, 30, 20, 30, 30, 40, 30],\n      [10, 20, 30, 30, 40, 30, 10, 40, 30],\n    ],\n    r = analyze(transformed, mesh, 1, 1, 0.15);\n  r.site_coverage = scanCoverage(transformed, new Float64Array(sites), 0.15);\n  r.registration = reg.report;\n  r.source = { type: 'synthetic', registration_demo: true };\n  return r;\n}\n\n// Expert points are defined on actual STL facets in mm; selection never uses residuals.\nfunction pickProjectedTriangle(projected, x, y) {\n  let best = null,\n    depth = -Infinity;\n  for (let i = 0; i < projected.length; i++) {\n    const [a, b, c] = projected[i],\n      u = b[0] - a[0],\n      v = b[1] - a[1],\n      s = c[0] - a[0],\n      t = c[1] - a[1],\n      det = u * t - v * s;\n    if (Math.abs(det) < 1e-10) continue;\n    const dx = x - a[0],\n      dy = y - a[1],\n      wb = (dx * t - dy * s) / det,\n      wc = (u * dy - v * dx) / det,\n      wa = 1 - wb - wc;\n    if (Math.min(wa, wb, wc) < -1e-10) continue;\n    const weights = [wa, wb, wc].map((q) => Math.max(0, q)),\n      sum = weights.reduce((a, b) => a + b, 0);\n    for (let j = 0; j < 3; j++) weights[j] /= sum;\n    const z = weights[0] * a[2] + weights[1] * b[2] + weights[2] * c[2];\n    if (z > depth) {\n      depth = z;\n      best = { index: i, weights };\n    }\n  }\n  return best;\n}\nfunction automaticControlPoints(mesh, count) {\n  if (\n    !Number.isInteger(count) ||\n    count < 10 ||\n    count > 1000 ||\n    !Array.isArray(mesh) ||\n    !mesh.length ||\n    mesh.length > MAX_TRI\n  )\n    fail('Автоматически: 10–1000 точек на STL');\n  let total = 0,\n    cum = [];\n  for (const a of mesh) {\n    const ab = [a[3] - a[0], a[4] - a[1], a[5] - a[2]],\n      ac = [a[6] - a[0], a[7] - a[1], a[8] - a[2]],\n      area =\n        0.5 *\n        Math.hypot(\n          ab[1] * ac[2] - ab[2] * ac[1],\n          ab[2] * ac[0] - ab[0] * ac[2],\n          ab[0] * ac[1] - ab[1] * ac[0]\n        );\n    if (!(area > 0 && Number.isFinite(area))) fail('Нулевая/некорректная площадь грани');\n    total += area;\n    cum.push(total);\n  }\n  let out = [],\n    idx = 0;\n  for (let i = 0; i < count; i++) {\n    const pos = ((i + 0.5) * total) / count;\n    while (idx < cum.length - 1 && cum[idx] < pos) idx++;\n    const f = ((i + 0.5) * 0.6180339887498949) % 1,\n      g = ((i + 0.5) * 0.7548776662466927) % 1,\n      h = Math.sqrt(f);\n    out.push({ facet: idx, weights: [1 - h, h * (1 - g), h * g] });\n  }\n  return out;\n}\nfunction validateControlPicks(mesh, picks, max = 1000) {\n  if (!Array.isArray(picks) || !picks.length || picks.length > max)\n    fail('Назначьте от 1 до ' + max + ' точек на поверхности CAD');\n  let sites = [],\n    seen = new Set(),\n    details = [];\n  for (const p of picks) {\n    if (\n      !p ||\n      !Number.isInteger(p.facet) ||\n      p.facet < 0 ||\n      p.facet >= mesh.length ||\n      !Array.isArray(p.weights) ||\n      p.weights.length !== 3 ||\n      p.weights.some((w) => !Number.isFinite(w) || w < 0 || w > 1) ||\n      Math.abs(p.weights.reduce((a, b) => a + b, 0) - 1) > 1e-9\n    )\n      fail('Контрольная точка должна находиться на выбранной грани');\n    let a = mesh[p.facet],\n      w = p.weights,\n      s = w.reduce((x, y) => x + y, 0),\n      point = [0, 1, 2].map((j) => (w[0] * a[j] + w[1] * a[j + 3] + w[2] * a[j + 6]) / s);\n    point.forEach(meshCoord);\n    let key = point.join(',');\n    if (seen.has(key)) continue;\n    seen.add(key);\n    sites.push(...point);\n    details.push({ facet: p.facet, weights: w, point });\n  }\n  return { sites: new Float64Array(sites), details };\n}\nfunction expertDemoGeometry(v) {\n  let p = [],\n    mesh,\n    scale = 1;\n  if (v.large) {\n    mesh = [];\n    for (let i = 0; i < 50; i++)\n      for (let j = 0; j < 50; j++)\n        mesh.push([i, j, 0, i + 1, j, 0, i + 1, j + 1, 0], [i, j, 0, i + 1, j + 1, 0, i, j + 1, 0]);\n    let s = 8721,\n      rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;\n    for (let i = 0; i < 20000; i++) p.push(rand() * 50, rand() * 50, rand() * 0.4 - 0.2);\n  } else if (v.registered) {\n    mesh = [\n      [10, 20, 30, 30, 20, 30, 30, 40, 30],\n      [10, 20, 30, 30, 40, 30, 10, 40, 30],\n    ];\n    for (let x = 10; x <= 30; x++) for (let y = 20; y <= 40; y++) p.push(x, y, 30.1);\n  } else {\n    mesh = [\n      [0, 0, 0, 40, 0, 0, 40, 20, 0],\n      [0, 0, 0, 40, 20, 0, 0, 20, 0],\n    ];\n    for (let x = 0; x <= 40; x++)\n      for (let y = 0; y <= 20; y++) {\n        if (v.masked && x > 10 && x < 30 && y > 5 && y < 15) continue;\n        p.push(x, y, 0.1);\n      }\n  }\n  return { scan: new Float64Array(p), mesh };\n}\n// Prepare a reference model without reading any participant scan. This is not a measurement.\nasync function prepareCAD(v) {\n  if (!v.mesh || ![1, 10, 1000].includes(v.meshScale))\n    fail('Для подготовки задания выберите STL и его единицы');\n  const raw = parseSTL(v.mesh, v.meshScale),\n    mesh = raw.map((t) => t.map((x) => meshCoord(x * v.meshScale))),\n    min = [Infinity, Infinity, Infinity],\n    max = [-Infinity, -Infinity, -Infinity];\n  let invalid = 0;\n  for (const t of mesh) {\n    try {\n      triangle(t);\n    } catch {\n      invalid++;\n    }\n    for (let j = 0; j < 9; j++) {\n      let i = j % 3;\n      min[i] = Math.min(min[i], t[j]);\n      max[i] = Math.max(max[i], t[j]);\n    }\n  }\n  const stride = Math.max(1, Math.ceil(mesh.length / 5000)),\n    indices = mesh.map((_, i) => i).filter((i) => i % stride === 0);\n  const cfg = v.expert;\n  if (cfg) {\n    if (invalid)\n      fail('Геометрия STL содержит вырожденные или плохо обусловленные грани; назначение точек недоступно');\n    if (!['auto', 'manual'].includes(cfg.mode) || !(cfg.radius >= 1e-9 && cfg.radius <= 1e9))\n      fail('Выберите режим и положительный радиус');\n    const picks = cfg.mode === 'auto' ? automaticControlPoints(mesh, cfg.count) : cfg.picks,\n      { details } = validateControlPicks(mesh, picks, cfg.mode === 'manual' ? 100 : 1000);\n    return {\n      mode: cfg.mode,\n      cad_only: true,\n      unique_sites: details.length,\n      rows: details.map((d, i) => ({\n        id: i + 1,\n        xyz: d.point,\n        facet: d.facet,\n        weights: d.weights,\n        status: 'planned',\n        distance_mm: null,\n      })),\n      threshold_mm: cfg.radius,\n      status: 'PLANNED',\n      physical_accuracy: 'UNKNOWN',\n      competence: 'UNKNOWN',\n      independence: 'CAD-derived planned sites; not measured',\n    };\n  }\n  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', v.mesh)), (x) =>\n    x.toString(16).padStart(2, '0')\n  ).join('');\n  return {\n    schema: 'reverse-lab-cad-preparation-1',\n    cad_only: true,\n    cad: raw.cad,\n    mesh_triangles: mesh.length,\n    mesh_topology: diagnoseSTL(raw),\n    mesh_invalid_for_distance: invalid,\n    mesh_preview: indices.map((i) => mesh[i]),\n    mesh_preview_indices: indices,\n    preview: [],\n    minimum: min,\n    maximum: max,\n    span: max.map((x, i) => x - min[i]),\n    units: 'мм',\n    point_count: null,\n    duplicate_count: null,\n    comparison: null,\n    site_coverage: null,\n    registration: null,\n    physical_accuracy: 'UNKNOWN',\n    competence: 'UNKNOWN',\n    source: {\n      type: 'cad_preparation',\n      mesh_sha256: sha,\n      mesh_mm_per_unit: v.meshScale,\n      scan_sha256: null,\n      reference_sha256: null,\n      geometry_comparison_blocked: true,\n    },\n  };\n}\nfunction checkRegistrationChoice(v) {\n  if ([v.registration, v.aligned, v.icp].filter(Boolean).length > 1) fail('Выберите один способ совмещения');\n  if (v.icp && (!v.mesh || ![1, 10, 1000].includes(v.meshScale) || !(v.tol > 0 && Number.isFinite(v.tol))))\n    fail('Для ICP нужны эталон, единицы и порог');\n}\nasync function analyzeExpertPoints(v) {\n  let scan,\n    mesh,\n    scale = v.scale;\n  if (v.demo) {\n    ({ scan, mesh } = expertDemoGeometry(v));\n  } else {\n    if (!v.mesh || (!v.aligned && !v.registration && !v.icp) || !scale || !v.meshScale)\n      fail('Для контрольных точек нужен совмещённый скан и CAD');\n    checkRegistrationChoice(v);\n    scan = parseScan(v.scan, v.scanName);\n    mesh = parseSTL(v.mesh, v.meshScale).map((t) => t.map((x) => meshCoord(x * v.meshScale)));\n    for (const t of mesh) triangle(t);\n    if (v.registration || v.icp) {\n      const reg = v.icp\n        ? fitICP(scan, mesh, scale, 1, v.tol)\n        : fitLandmarks(parseLandmarks(v.registration), v.regTol);\n      if (reg.report.status !== 'OK') fail('Совмещение не подтверждено');\n      scan = transformScan(scan, scale, reg.apply);\n      scale = 1;\n    }\n    scan = scaledPoints(scan, scale);\n  }\n  const cfg = v.expert;\n  if (!cfg || !['auto', 'manual'].includes(cfg.mode) || !(cfg.radius >= 1e-9 && cfg.radius <= 1e9))\n    fail('Выберите режим и положительный радиус');\n  const picks = cfg.mode === 'auto' ? automaticControlPoints(mesh, cfg.count) : cfg.picks;\n  const { sites, details } = validateControlPicks(mesh, picks, cfg.mode === 'manual' ? 100 : 1000);\n  const cv = scanCoverage(scan, sites, cfg.radius, 30_000_000, true);\n  if (cv.unique_sites == null) return { mode: cfg.mode, ...cv, rows: [], independence: 'not_verified' };\n  return {\n    mode: cfg.mode,\n    ...cv,\n    rows: cv.rows.map((r, i) => ({ ...r, id: i + 1, facet: details[i].facet, weights: details[i].weights })),\n    independence: 'CAD-derived; manual expert selection declared, independence not verified',\n    selection:\n      cfg.mode === 'auto'\n        ? 'deterministic area-stratified sampling of full STL'\n        : 'expert selected visible displayed facets',\n    physical_accuracy: 'UNKNOWN',\n    competence: 'UNKNOWN',\n  };\n}\n\nasync function analyzeSubmission(v) {\n  if (v.cadOnly) return prepareCAD(v);\n  if (v.surfaceDemo) return surfaceDemo();\n  if (/\\.(stl|step|stp)$/i.test(v.scanName ?? '')) {\n    if (v.expert) fail('Для STL-сетки физическая наблюдаемость контрольных точек не рассчитывается');\n    return analyzeSurfaceSubmission(v);\n  }\n  if (v.expert) return analyzeExpertPoints(v);\n  const sha = async (buf) =>\n    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (x) =>\n      x.toString(16).padStart(2, '0')\n    ).join('');\n  if (v.demo) {\n    if (v.registered) return registeredDemo();\n    let r = v.large ? largeDemo() : demo(v.masked);\n    r.source = { type: 'synthetic', masked: !!v.masked, large: !!v.large };\n    return r;\n  }\n  if ((v.mesh || v.ref) && v.aligned !== true && !v.registration && !v.icp)\n    fail('Подтвердите совмещение координатных систем');\n  checkRegistrationChoice(v);\n  let scan = parseScan(v.scan, v.scanName),\n    reg = null,\n    calcScan = scan,\n    scale = v.scale,\n    blocked = false;\n  const mesh = v.mesh ? parseSTL(v.mesh, v.meshScale) : null;\n  if (v.registration || v.icp) {\n    if (![1, 10, 1000].includes(scale)) fail('Укажите единицы скана');\n    reg = v.icp\n      ? fitICP(scan, mesh, scale, v.meshScale, v.tol)\n      : fitLandmarks(parseLandmarks(v.registration), v.regTol);\n    blocked = reg.report.status !== 'OK';\n    if (!blocked) {\n      calcScan = transformScan(scan, scale, reg.apply);\n      scale = 1;\n    }\n  }\n  let r = analyze(calcScan, blocked ? null : mesh, scale, v.meshScale, v.tol);\n  if (mesh) {\n    r.mesh_topology = diagnoseSTL(mesh);\n    r.cad = mesh.cad;\n    if (!blocked)\n      r.measurements = measureFeatures(\n        null,\n        mesh.map((t) => t.map((x) => x * v.meshScale)),\n        v.tol,\n        r.span\n      );\n  }\n  if (v.ref && !blocked) {\n    let sites = parseScan(v.ref, v.refName);\n    r.site_coverage = scanCoverage(scaledPoints(calcScan, scale), scaledPoints(sites, v.refScale), v.radius);\n  }\n  if (reg) r.registration = reg.report;\n  r.source = {\n    type: 'user_file',\n    scan_sha256: await sha(v.scan),\n    mesh_sha256: v.mesh ? await sha(v.mesh) : null,\n    reference_sha256: v.ref ? await sha(v.ref) : null,\n    registration_sha256: v.registration ? await sha(v.registration) : null,\n    scan_mm_per_unit: v.scale,\n    mesh_mm_per_unit: v.mesh ? v.meshScale : null,\n    reference_mm_per_unit: v.ref ? v.refScale : null,\n    reference_independence: 'not_verified',\n    prealignment_status: v.icp\n      ? blocked\n        ? 'icp_blocked'\n        : 'icp_requires_review'\n      : reg\n        ? blocked\n          ? 'landmark_diagnostic_blocked'\n          : 'landmark_diagnostic_within_threshold'\n        : v.mesh || v.ref\n          ? 'declared_by_user_not_verified'\n          : 'not_required',\n    geometry_comparison_blocked: blocked,\n  };\n  if (\n    r.source.scan_sha256 === '1f0c2d90c0a03424706bb0f2709cf90a504363c3ef62f7225c0e16edcc2d8c0b' &&\n    r.source.mesh_sha256 === 'bc0881ba4d7fe0e907d6476b3dcab133e74f12261f5c564e17d94f675b9c685c' &&\n    v.scale === 1 &&\n    v.meshScale === 1 &&\n    !v.registration &&\n    !v.icp\n  ) {\n    r.source.type = 'public_benchmark';\n    r.source.dataset = 'T-LESS, object 19';\n    r.source.dataset_url = 'https://cmp.felk.cvut.cz/t-less/';\n    r.source.license = 'CC BY 4.0';\n    r.source.scan_representation =\n      'all vertices of reconstructed Primesense RGB-D mesh, not raw range points';\n    r.source.prealignment_status = 'published model frames; physical registration not verified';\n  }\n  if (\n    r.source.scan_sha256 === 'f3a8d6ba55236d40588d953a278bc282a0f2e5aa4f4300072f6e07f5835ab2ef' &&\n    r.source.mesh_sha256 === 'e45c2016ce9b3cc923398164f916414ca7262b2e713ff1ca1cf5d4a895c5923a' &&\n    v.scale === 1 &&\n    v.meshScale === 1 &&\n    !v.registration &&\n    !v.icp\n  ) {\n    r.source.type = 'public_benchmark';\n    r.source.dataset = 'GigaBot N46 v1';\n    r.source.dataset_url = 'https://researchdata.tuwien.ac.at/records/7qe6e-wmw04';\n    r.source.license = 'CC BY 4.0';\n    r.source.scan_representation =\n      'real stereo depth points, finite and fixed crop, no distance-based removal';\n    r.source.prealignment_status =\n      'publisher estimated T_camera_object inverted; physical accuracy not verified';\n    if (\n      r.source.reference_sha256 === 'f224d7fd990404856e8dcc10342c2e2cbdbafb785e0d66489e114d226e42ff22' &&\n      v.refScale === 1\n    )\n      r.source.reference_independence =\n        'CAD triangle centroids; not independent measurements; unequal face areas';\n  }\n  return r;\n}\n\n// Config is data only. No executable expressions, weights must add to 100.\n// All numerical criteria use stated diagnostics, not physical conformity.\n// Only this frozen sampled diagnostic algorithm is admissible for STL scoring.\nconst SURFACE_METHOD = 'bidirectional-surface-sampling-v1',\n  SURFACE_COUNT = 4096;\nconst surfaceMetric = {};\nfor (const [direction, path, title] of [\n  ['forward', 'source_to_reference', 'Работа → эталон'],\n  ['reverse', 'reference_to_source', 'Эталон → работа'],\n]) {\n  for (const [suffix, field, label] of [\n    ['rms', 'rms', 'RMS'],\n    ['p95', 'p95', 'P95'],\n    ['max_sampled', 'max', 'Максимум выборки'],\n    ['within', 'within', 'Доля выборки в пороге'],\n  ]) {\n    const percent = field === 'within';\n    surfaceMetric['surface_' + direction + '_' + suffix] = {\n      label: 'STL · ' + title + ' · ' + label + ', ' + (percent ? '%' : 'мм'),\n      op: percent ? 'min' : 'max',\n      unit: percent ? '%' : 'мм',\n      min: 0,\n      ...(percent ? { max: 100, setting: 'distance_threshold_mm' } : {}),\n      surface: true,\n      path,\n      field,\n    };\n  }\n}\nconst criteriaMetrics = {\n  rms: { label: 'RMS расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },\n  p95: { label: 'P95 расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },\n  max: { label: 'Максимум расстояния скан→CAD, мм', op: 'max', unit: 'мм', min: 0 },\n  within: {\n    label: 'Доля скана в пороге, %',\n    op: 'min',\n    unit: '%',\n    min: 0,\n    max: 100,\n    setting: 'distance_threshold_mm',\n  },\n  point_count: { label: 'Количество измеренных точек', op: 'min', unit: 'шт.', min: 0 },\n  duplicates: { label: 'Количество повторных точек', op: 'max', unit: 'шт.', min: 0 },\n  registration: { label: 'Максимальный контрольный остаток реперов, мм', op: 'max', unit: 'мм', min: 0 },\n  coverage: {\n    label: 'Наблюдаемость загруженных эталонных точек, %',\n    op: 'min',\n    unit: '%',\n    min: 0,\n    max: 100,\n    setting: 'radius_mm',\n    reference: true,\n  },\n  ...surfaceMetric,\n};\nfunction getCriteriaMetrics() {\n  return criteriaMetrics;\n}\nconst MAX_SURFACE_SITES = 1000;\nfunction checkSiteRadius(radius) {\n  if (!Number.isFinite(radius) || radius < 1e-9 || radius > 1e9)\n    fail('Укажите радиус привязки точек к CAD от 1e-9 до 1e9 мм');\n}\nfunction normalizeSurfaceSites(s) {\n  if (\n    !exactKeys(s, ['reference_sha256', 'reference_mm_per_unit', 'radius_mm']) ||\n    typeof s.reference_sha256 !== 'string' ||\n    !/^[a-f0-9]{64}$/.test(s.reference_sha256) ||\n    ![1, 10, 1000].includes(s.reference_mm_per_unit)\n  )\n    fail('Для контрольных точек STL требуются SHA-256 файла, единицы и радиус');\n  checkSiteRadius(s.radius_mm);\n  return {\n    reference_sha256: s.reference_sha256,\n    reference_mm_per_unit: s.reference_mm_per_unit,\n    radius_mm: s.radius_mm,\n  };\n}\nfunction normalizeCriteria(c) {\n  if (\n    !c ||\n    typeof c !== 'object' ||\n    c.schema !== 'reverse-lab-rubric-1' ||\n    typeof c.name !== 'string' ||\n    !c.name.trim() ||\n    c.name.length > 120 ||\n    !Array.isArray(c.rules) ||\n    c.rules.length < 1 ||\n    c.rules.length > 20\n  )\n    fail('Некорректное задание: 1–20 критериев и название');\n  const ids = new Set(),\n    rules = c.rules.map((r, i) => {\n      if (\n        !r ||\n        typeof r.metric !== 'string' ||\n        !Object.hasOwn(criteriaMetrics, r.metric) ||\n        typeof r.id !== 'string' ||\n        !/^[A-Za-z0-9_-]{1,40}$/.test(r.id) ||\n        ids.has(r.id) ||\n        typeof r.label !== 'string' ||\n        !r.label.trim() ||\n        r.label.length > 120 ||\n        !Number.isFinite(r.weight) ||\n        !Number.isInteger(r.weight) ||\n        r.weight < 1 ||\n        r.weight > 100 ||\n        typeof r.critical !== 'boolean' ||\n        !Number.isFinite(r.limit)\n      )\n        fail('Некорректный критерий ' + (i + 1));\n      ids.add(r.id);\n      const spec = criteriaMetrics[r.metric];\n      if (r.limit < spec.min || r.limit > (spec.max ?? 1e12)) fail('Недопустимый порог критерия ' + (i + 1));\n      const result = {\n        id: r.id,\n        label: r.label.trim(),\n        metric: r.metric,\n        limit: r.limit,\n        weight: r.weight,\n        critical: r.critical,\n      };\n      if (spec.setting) {\n        if (!Number.isFinite(r[spec.setting]) || r[spec.setting] <= 0 || r[spec.setting] > 1e9)\n          fail('Укажите радиус/порог для критерия ' + (i + 1));\n        result[spec.setting] = r[spec.setting];\n      }\n      if (spec.surface) {\n        if (r.surface_method !== SURFACE_METHOD || r.surface_samples !== SURFACE_COUNT)\n          fail('Критерий STL требует фиксированный метод и 4096 выборок на направление');\n        result.surface_method = SURFACE_METHOD;\n        result.surface_samples = SURFACE_COUNT;\n      }\n      if (spec.reference) {\n        if (typeof r.reference_sha256 !== 'string' || !/^([a-f0-9]{64})$/.test(r.reference_sha256))\n          fail('Для наблюдаемости требуется SHA-256 заранее выбранного эталона');\n        result.reference_sha256 = r.reference_sha256;\n        if (![1, 10, 1000].includes(r.reference_mm_per_unit)) fail('Укажите единицы контрольного эталона');\n        result.reference_mm_per_unit = r.reference_mm_per_unit;\n      }\n      return result;\n    });\n  if (rules.reduce((a, r) => a + r.weight, 0) !== 100) fail('Сумма весов должна быть ровно 100');\n  let mesh_sha256 = c.mesh_sha256 ?? null;\n  if (mesh_sha256 !== null && (typeof mesh_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(mesh_sha256)))\n    fail('Неверный SHA-256 эталонного STL');\n  if (\n    rules.some(\n      (r) => ['rms', 'p95', 'max', 'within'].includes(r.metric) || criteriaMetrics[r.metric].surface\n    ) &&\n    (!mesh_sha256 || ![1, 10, 1000].includes(c.mesh_mm_per_unit))\n  )\n    fail('Для критериев сравнения требуется привязка к эталонному STL и его единицам');\n  const mesh_mm_per_unit = mesh_sha256 ? c.mesh_mm_per_unit : null;\n  if (mesh_sha256 && ![1, 10, 1000].includes(mesh_mm_per_unit)) fail('Неверные единицы эталонного STL');\n  const refs = rules.filter((r) => r.metric === 'coverage');\n  const result = { schema: c.schema, name: c.name.trim(), mesh_sha256, mesh_mm_per_unit, rules };\n  // Leave the canonical JSON of every pre-existing rubric untouched.\n  if (Object.hasOwn(c, 'surface_sites')) {\n    if (!rules.some((r) => criteriaMetrics[r.metric].surface))\n      fail('Для привязки контрольных точек STL добавьте критерий сравнения поверхностей');\n    result.surface_sites = normalizeSurfaceSites(c.surface_sites);\n    refs.push(result.surface_sites);\n  }\n  if (\n    refs.some(\n      (r) =>\n        r.reference_sha256 !== refs[0].reference_sha256 ||\n        r.reference_mm_per_unit !== refs[0].reference_mm_per_unit\n    )\n  )\n    fail('Один контрольный файл и его единицы на задание');\n  return result;\n}\nasync function criteriaFingerprint(config) {\n  const c = normalizeCriteria(config);\n  const b = new TextEncoder().encode(JSON.stringify(c));\n  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) =>\n    x.toString(16).padStart(2, '0')\n  ).join('');\n}\n// This matches input provenance only. It never grants or removes rubric points.\nfunction surfaceSiteBinding(binding, report, sourceOK) {\n  if (!binding) return {};\n  const s = report?.source,\n    sites = report?.surface_comparison?.control_sites;\n  const status = (code, reason) => ({ surface_sites_status: code, surface_sites_reason: reason });\n  if (\n    report?.scan_representation !== 'stl_sampled_surface' ||\n    !sourceOK ||\n    s?.geometry_comparison_blocked !== false\n  )\n    return status(\n      'NOT_EVALUATED',\n      'Для проверки привязанных точек нужны совмещённые STL работы и заданного эталона.'\n    );\n  if (!s.reference_sha256)\n    return status('MISSING', 'В задании есть контрольные точки. Файл точек не загружен.');\n  if (s.reference_sha256 !== binding.reference_sha256)\n    return status('FILE_MISMATCH', 'Загружен другой файл контрольных точек STL.');\n  if (s.reference_mm_per_unit !== binding.reference_mm_per_unit)\n    return status('UNIT_MISMATCH', 'Единицы контрольных точек STL отличаются от задания.');\n  if (\n    s.reference_sites_status !== 'POINT_DISTANCES_ONLY' ||\n    !sites?.count ||\n    sites.rows?.length !== sites.count\n  )\n    return status('NOT_EVALUATED', 'Расстояния до поверхностей в контрольных точках не рассчитаны.');\n  if (sites.reference_radius_mm !== binding.radius_mm)\n    return status('RADIUS_MISMATCH', 'Радиус привязки точек к CAD отличается от задания.');\n  const { count, within, outside, off_reference, threshold_mm, reference_radius_mm } = sites;\n  return {\n    ...status('MATCH', 'Файл контрольных точек, единицы и радиус привязки к CAD совпадают с заданием.'),\n    surface_sites_summary: {\n      count,\n      within,\n      outside,\n      off_reference,\n      threshold_mm,\n      reference_radius_mm,\n      contributes_to_score: false,\n    },\n  };\n}\nfunction evaluateCriteria(config, report) {\n  if (report?.cad_only) fail('Подготовка CAD не оценивает работу участника');\n  const c = normalizeCriteria(config),\n    rows = [];\n  let min = 0,\n    max = 0,\n    criticalFail = false,\n    criticalUnknown = false,\n    unknown = 0;\n  const sourceOK =\n    !c.mesh_sha256 ||\n    (report?.source?.mesh_sha256 === c.mesh_sha256 &&\n      report?.source?.mesh_mm_per_unit === c.mesh_mm_per_unit);\n  for (const rule of c.rules) {\n    const k = rule.metric,\n      spec = criteriaMetrics[k];\n    let lo = null,\n      hi = null,\n      reason = 'Нет необходимых данных';\n    if (report?.registration?.method === 'rigid_icp' && report.source?.geometry_comparison_blocked)\n      reason = 'Автоматическое совмещение не подтверждено';\n    else if (spec.surface) {\n      const sc = report?.surface_comparison,\n        v = sc?.[spec.path];\n      if (\n        report?.scan_representation !== 'stl_sampled_surface' ||\n        report?.schema !== 'reverse-lab-surface-comparison-1'\n      )\n        reason = 'Критерий требует сравнения двух сеток STL';\n      else if (!sourceOK) reason = 'Эталон STL или его единицы не соответствуют заданию';\n      else if (\n        report.source?.geometry_comparison_blocked !== false ||\n        ![1, 10, 1000].includes(report.source?.scan_mm_per_unit) ||\n        !report.source?.scan_sha256 ||\n        !/^[a-f0-9]{64}$/.test(report.source.scan_sha256)\n      )\n        reason = 'Совмещение или единицы STL не подтверждены';\n      else if (\n        sc?.method_id !== rule.surface_method ||\n        sc?.sample_count_per_direction !== rule.surface_samples ||\n        report.sample_count !== rule.surface_samples ||\n        sc?.source_sampling?.count !== rule.surface_samples ||\n        sc?.reference_sampling?.count !== rule.surface_samples\n      )\n        reason = 'Метод или число выборок не совпадает с заданием';\n      else if (!v || v.method !== 'bounded_triangle_bvh' || v.numerical_certification !== 'not_verified')\n        reason = 'Нет диагностического результата для этого направления';\n      else if (k.endsWith('_within') && v.threshold_mm !== rule.distance_threshold_mm)\n        reason = 'Порог сравнения не совпадает с заданием';\n      else if (\n        Number.isFinite(v[spec.field]) &&\n        v[spec.field] >= 0 &&\n        (spec.field !== 'within' || v[spec.field] <= 1)\n      )\n        lo = hi = spec.field === 'within' ? 100 * v[spec.field] : v[spec.field];\n    } else if (report?.scan_representation === 'stl_sampled_surface')\n      reason = 'Это сеточная выборка STL, а не измеренное облако; выберите критерий STL';\n    else if (k === 'point_count' && Number.isFinite(report?.point_count)) lo = hi = report.point_count;\n    else if (k === 'duplicates' && Number.isFinite(report?.duplicate_count)) lo = hi = report.duplicate_count;\n    else if (k === 'registration' && Number.isFinite(report?.registration?.check?.max))\n      lo = hi = report.registration.check.max;\n    else if (['rms', 'p95', 'max', 'within'].includes(k)) {\n      const v = report?.comparison;\n      if (!sourceOK) reason = 'Эталон STL не соответствует зафиксированному SHA-256';\n      else if (v && k === 'within' && v.threshold_mm !== rule.distance_threshold_mm)\n        reason = 'Порог сравнения не совпадает с заданием';\n      else if (v && Number.isFinite(v[k])) lo = hi = k === 'within' ? 100 * v[k] : v[k];\n    } else if (k === 'coverage') {\n      const v = report?.site_coverage;\n      if (\n        report?.source?.reference_sha256 !== rule.reference_sha256 ||\n        report?.source?.reference_mm_per_unit !== rule.reference_mm_per_unit\n      )\n        reason = 'Контрольный набор не совпадает с заданием';\n      else if (v?.threshold_mm !== rule.radius_mm) reason = 'Радиус не совпадает с заданием';\n      else if (v?.interval && v.unique_sites != null && v.interval.every(Number.isFinite)) {\n        lo = v.interval[0] * 100;\n        hi = v.interval[1] * 100;\n      }\n    }\n    let status = 'UNKNOWN';\n    if (lo !== null) {\n      if (spec.op === 'max') {\n        if (hi <= rule.limit) status = 'PASS';\n        else if (lo > rule.limit) status = 'FAIL';\n      } else {\n        if (lo >= rule.limit) status = 'PASS';\n        else if (hi < rule.limit) status = 'FAIL';\n      }\n      reason =\n        status === 'UNKNOWN'\n          ? 'Интервал пересекает границу критерия'\n          : status === 'PASS'\n            ? 'Выполнено по выбранной метрике'\n            : 'Порог не выполнен по выбранной метрике';\n    }\n    if (status === 'PASS') {\n      min += rule.weight;\n      max += rule.weight;\n    } else if (status === 'UNKNOWN') {\n      max += rule.weight;\n      unknown++;\n    }\n    if (rule.critical && status === 'FAIL') criticalFail = true;\n    if (rule.critical && status === 'UNKNOWN') criticalUnknown = true;\n    rows.push({\n      ...rule,\n      op: spec.op,\n      unit: spec.unit,\n      status,\n      interval: lo === null ? null : [lo, hi],\n      reason,\n      points: status === 'PASS' ? [rule.weight, rule.weight] : status === 'FAIL' ? [0, 0] : [0, rule.weight],\n    });\n  }\n  return {\n    schema: 'reverse-lab-rubric-report-1',\n    rubric: c,\n    ...surfaceSiteBinding(c.surface_sites, report, sourceOK),\n    score_interval: [min, max],\n    score: unknown ? null : min,\n    unknown,\n    critical_fail: criticalFail,\n    critical_unknown: criticalUnknown,\n    registration_review: report?.registration?.method === 'rigid_icp',\n    disposition: criticalFail\n      ? 'CRITICAL_FAIL'\n      : criticalUnknown ||\n          unknown ||\n          report?.registration?.method === 'rigid_icp' ||\n          report?.scan_representation === 'stl_sampled_surface'\n        ? 'REVIEW_REQUIRED'\n        : 'DIAGNOSTIC_COMPLETE',\n    rows,\n    physical_accuracy: 'UNKNOWN',\n    competence: 'UNKNOWN',\n    ...(report?.scan_representation === 'stl_sampled_surface'\n      ? { critical_region_evidence: 'NOT_EVALUATED', final_conformity: 'UNKNOWN' }\n      : {}),\n    note:\n      'Диагностическая проверка критериев задания; не официальный итог конкурса. Независимость, подлинность и момент фиксации задания требуют организационного контроля.' +\n      (report?.scan_representation === 'stl_sampled_surface'\n        ? ' Баллы выборок не доказывают соответствие критических участков; их нужно отдельно проверить.'\n        : ''),\n  };\n}\n\n// Portable, self-contained expert assignment. No participant data is admitted.\nconst PACKAGE_LIMIT = 16 * 1024 * 1024,\n  PACKAGE_STL_LIMIT = 8 * 1024 * 1024,\n  PACKAGE_REF_LIMIT = 2 * 1024 * 1024;\nfunction exactKeys(o, keys) {\n  return (\n    !!o &&\n    typeof o === 'object' &&\n    !Array.isArray(o) &&\n    Object.keys(o).length === keys.length &&\n    keys.every((k) => Object.hasOwn(o, k))\n  );\n}\nasync function packageHash(buffer) {\n  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), (x) =>\n    x.toString(16).padStart(2, '0')\n  ).join('');\n}\nfunction packageEncode(buffer) {\n  const bytes = new Uint8Array(buffer);\n  let chunks = [];\n  for (let i = 0; i < bytes.length; i += 16384)\n    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));\n  return btoa(chunks.join(''));\n}\nfunction packageDecode(data, limit) {\n  if (\n    typeof data !== 'string' ||\n    !data.length ||\n    data.length % 4 ||\n    data.length > 4 * Math.ceil(limit / 3) ||\n    /[^A-Za-z0-9+/=]/.test(data)\n  )\n    fail('Некорректный или слишком большой файл в пакете');\n  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;\n  if (data.slice(0, data.length - pad).includes('=') || (data.length / 4) * 3 - pad > limit)\n    fail('Некорректный размер файла в пакете');\n  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));\n  if (packageEncode(bytes.buffer) !== data) fail('Неканоническая кодировка файла в пакете');\n  return bytes.buffer;\n}\nfunction packageSpec(config) {\n  const ref = config.surface_sites ?? config.rules.find((r) => r.metric === 'coverage');\n  return {\n    mesh: config.mesh_sha256\n      ? { hash: config.mesh_sha256, scale: config.mesh_mm_per_unit, limit: PACKAGE_STL_LIMIT }\n      : null,\n    ref: ref\n      ? { hash: ref.reference_sha256, scale: ref.reference_mm_per_unit, limit: PACKAGE_REF_LIMIT }\n      : null,\n  };\n}\nfunction verifyPackageGeometry(buffer, name, scale, kind, siteBinding) {\n  if (kind === 'mesh') {\n    if (isStepBuffer(buffer) !== (name === 'reference.step'))\n      fail('Формат эталона не совпадает с содержимым');\n    for (const t of parseSTL(buffer, scale)) {\n      const mm = t.map((x) => x * scale);\n      if (mm.some((x) => Math.abs(x) > 1e6)) fail('Координаты STL вне диапазона');\n      triangle(mm);\n    }\n  } else {\n    const p = parseScan(buffer, name);\n    if (siteBinding) checkSiteCount(p);\n    for (const x of p) if (Math.abs(x * scale) > 1e6) fail('Координаты контрольных точек вне диапазона');\n  }\n}\nasync function makeAssignmentPackage(config, sha, files) {\n  const c = normalizeCriteria(config);\n  if ((await criteriaFingerprint(c)) !== sha) fail('Хеш зафиксированного задания не совпадает');\n  const spec = packageSpec(c),\n    out = {\n      schema: 'reverse-lab-assignment-package-1',\n      rubric: c,\n      rubric_sha256: sha,\n      files: { mesh: null, ref: null },\n    };\n  for (const kind of ['mesh', 'ref']) {\n    const s = spec[kind];\n    if (!s) continue;\n    const f = files?.[kind],\n      buffer = f?.buffer;\n    if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength || buffer.byteLength > s.limit)\n      fail(kind === 'mesh' ? 'Нужен связанный STL или STEP до 8 МБ' : 'Нужен связанный CSV/PLY до 2 МБ');\n    const name =\n      kind === 'mesh'\n        ? isStepBuffer(buffer)\n          ? 'reference.step'\n          : 'reference.stl'\n        : /\\.csv$/i.test(f.name)\n          ? 'control.csv'\n          : /\\.ply$/i.test(f.name)\n            ? 'control.ply'\n            : null;\n    if (!name || (await packageHash(buffer)) !== s.hash) fail('Файл не совпадает с заданием: ' + kind);\n    verifyPackageGeometry(buffer, name, s.scale, kind, c.surface_sites);\n    out.files[kind] = {\n      name,\n      sha256: s.hash,\n      mm_per_unit: s.scale,\n      bytes: buffer.byteLength,\n      data: packageEncode(buffer),\n    };\n  }\n  return out;\n}\nasync function readAssignmentPackage(raw) {\n  if (\n    typeof raw !== 'string' ||\n    raw.length > PACKAGE_LIMIT ||\n    new TextEncoder().encode(raw).byteLength > PACKAGE_LIMIT\n  )\n    fail('Пакет больше 16 МБ');\n  let p;\n  try {\n    p = JSON.parse(raw);\n  } catch {\n    fail('Некорректный JSON пакета');\n  }\n  if (\n    !exactKeys(p, ['schema', 'rubric', 'rubric_sha256', 'files']) ||\n    p.schema !== 'reverse-lab-assignment-package-1' ||\n    !exactKeys(p.files, ['mesh', 'ref'])\n  )\n    fail('Неизвестный формат пакета задания');\n  const c = normalizeCriteria(p.rubric);\n  if (JSON.stringify(c) !== JSON.stringify(p.rubric) || (await criteriaFingerprint(c)) !== p.rubric_sha256)\n    fail('Конфигурация или хеш задания не совпадают');\n  const spec = packageSpec(c),\n    out = { config: c, sha: p.rubric_sha256, files: {} };\n  for (const kind of ['mesh', 'ref']) {\n    const s = spec[kind],\n      f = p.files[kind];\n    if (!s) {\n      if (f !== null) fail('Файл не предусмотрен заданием');\n      continue;\n    }\n    if (\n      !exactKeys(f, ['name', 'sha256', 'mm_per_unit', 'bytes', 'data']) ||\n      f.sha256 !== s.hash ||\n      f.mm_per_unit !== s.scale ||\n      !Number.isInteger(f.bytes) ||\n      f.bytes < 1 ||\n      f.bytes > s.limit ||\n      !(kind === 'mesh'\n        ? ['reference.stl', 'reference.step'].includes(f.name)\n        : ['control.csv', 'control.ply'].includes(f.name))\n    )\n      fail('Метаданные эталона не совпадают с заданием');\n    const buffer = packageDecode(f.data, s.limit);\n    if (buffer.byteLength !== f.bytes || (await packageHash(buffer)) !== s.hash)\n      fail('Файл повреждён или заменён: ' + kind);\n    verifyPackageGeometry(buffer, f.name, s.scale, kind, c.surface_sites);\n    out.files[kind] = { name: f.name, buffer, scale: s.scale };\n  }\n  return out;\n}\n\n// Topology of the supplied triangle soup, without geometric repair.\n// Exact welding in RAW input coordinates, not rounded/scaled coordinates.\nfunction diagnoseSTL(mesh) {\n  if (!Array.isArray(mesh) || !mesh.length || mesh.length > MAX_TRI)\n    fail('Требуется 1–100 000 треугольников');\n  const ids = new Map(),\n    vertices = [],\n    seen = new Map(),\n    edges = new Map(),\n    links = [],\n    valid = [],\n    parent = [],\n    firstFace = [],\n    pointParent = [],\n    bits = new DataView(new ArrayBuffer(8));\n  const evidence = {\n    duplicate_faces: [],\n    degenerate_faces: [],\n    ill_conditioned_faces: [],\n    boundary_edges: [],\n    nonmanifold_edges: [],\n    orientation_conflicts: [],\n    nonmanifold_vertices: [],\n  };\n  const sample = (k, v) => {\n    if (evidence[k].length < 20) evidence[k].push(v);\n  };\n  function vertex(t, i) {\n    let p = t.slice(i, i + 3);\n    p.forEach(coord);\n    let key = p.join(',');\n    if (!ids.has(key)) {\n      ids.set(key, vertices.length);\n      vertices.push(p);\n      links.push([]);\n    }\n    return ids.get(key);\n  }\n  function root(p, x) {\n    while (p[x] >= 0) {\n      if (p[p[x]] >= 0) p[x] = p[p[x]];\n      x = p[x];\n    }\n    return x;\n  }\n  function join(p, a, b) {\n    a = root(p, a);\n    b = root(p, b);\n    if (a === b) return;\n    if (p[a] > p[b]) [a, b] = [b, a];\n    p[a] += p[b];\n    p[b] = a;\n  }\n  function dyadic(x) {\n    bits.setFloat64(0, x);\n    let b = bits.getBigUint64(0),\n      e = Number((b >> 52n) & 2047n),\n      m = (b & ((1n << 52n) - 1n)) | (e ? 1n << 52n : 0n);\n    return [b >> 63n ? -m : m, e ? e - 1075 : -1074];\n  }\n  function dif(a, b, c) {\n    if (a === b && a === c) return [0n, 0n];\n    if ([a, b, c].every(Number.isSafeInteger)) return [BigInt(b) - BigInt(a), BigInt(c) - BigInt(a)];\n    let p = [a, b, c].map(dyadic),\n      e = Math.min(...p.filter(([m]) => m !== 0n).map((x) => x[1]));\n    let [x, y, z] = p.map(([m, k]) => (m === 0n ? 0n : m << BigInt(k - e)));\n    return [y - x, z - x];\n  }\n  function collinear(a, b, c) {\n    let [ux, vx] = dif(a[0], b[0], c[0]),\n      [uy, vy] = dif(a[1], b[1], c[1]),\n      [uz, vz] = dif(a[2], b[2], c[2]);\n    return ux * vy === uy * vx && ux * vz === uz * vx && uy * vz === uz * vy;\n  }\n  let duplicate = 0,\n    degenerate = 0,\n    ill = 0;\n  for (let i = 0; i < mesh.length; i++) {\n    const t = mesh[i];\n    if (!Array.isArray(t) || t.length !== 9) fail('Некорректный треугольник');\n    let a = vertex(t, 0),\n      b = vertex(t, 3),\n      c = vertex(t, 6),\n      key = [a, b, c].sort((x, y) => x - y).join(','),\n      prev = seen.get(key);\n    let bad = prev\n      ? prev.bad\n      : a === b || b === c || a === c || collinear(vertices[a], vertices[b], vertices[c]);\n    if (bad) {\n      degenerate++;\n      sample('degenerate_faces', i + 1);\n    } else {\n      try {\n        triangle(t);\n      } catch {\n        ill++;\n        sample('ill_conditioned_faces', i + 1);\n      }\n    }\n    if (prev) {\n      duplicate++;\n      sample('duplicate_faces', [prev.i + 1, i + 1]);\n      continue;\n    }\n    seen.set(key, { i, bad });\n    if (bad) continue;\n    const f = valid.length;\n    valid.push(i);\n    parent.push(-1);\n    pointParent.push(-1);\n    for (const [x, y, z] of [\n      [a, b, c],\n      [b, c, a],\n      [c, a, b],\n    ]) {\n      links[x].push([y, z]);\n      if (firstFace[x] !== undefined) join(pointParent, f, firstFace[x]);\n      else firstFace[x] = f;\n      const lo = Math.min(x, y),\n        hi = Math.max(x, y),\n        k = lo + ',' + hi;\n      let e = edges.get(k);\n      if (!e) {\n        e = { lo, hi, count: 0, forward: 0, face: f };\n        edges.set(k, e);\n      } else join(parent, f, e.face);\n      e.count++;\n      if (x === lo) e.forward++;\n    }\n  }\n  let boundary = 0,\n    nonmanifold = 0,\n    orientation = 0,\n    vertexBad = 0,\n    active = 0;\n  for (const e of edges.values()) {\n    const example = () => [vertices[e.lo], vertices[e.hi]];\n    if (e.count === 1) {\n      boundary++;\n      sample('boundary_edges', example());\n    } else if (e.count > 2) {\n      nonmanifold++;\n      sample('nonmanifold_edges', example());\n    } else if (e.forward === 0 || e.forward === 2) {\n      orientation++;\n      sample('orientation_conflicts', example());\n    }\n  }\n  for (let i = 0; i < links.length; i++) {\n    if (!links[i].length) continue;\n    active++;\n    const adj = new Map();\n    for (const [a, b] of links[i]) {\n      if (!adj.has(a)) adj.set(a, []);\n      if (!adj.has(b)) adj.set(b, []);\n      adj.get(a).push(b);\n      adj.get(b).push(a);\n    }\n    let ones = 0,\n      bad = false;\n    for (const ns of adj.values()) {\n      if (ns.length === 1) ones++;\n      else if (ns.length !== 2) bad = true;\n    }\n    if (ones !== 0 && ones !== 2) bad = true;\n    const stack = [adj.keys().next().value],\n      visited = new Set(stack);\n    while (stack.length) {\n      for (const x of adj.get(stack.pop()))\n        if (!visited.has(x)) {\n          visited.add(x);\n          stack.push(x);\n        }\n    }\n    if (visited.size !== adj.size) bad = true;\n    if (bad) {\n      vertexBad++;\n      sample('nonmanifold_vertices', vertices[i]);\n    }\n  }\n  const components = (p) => p.reduce((n, x) => n + (x < 0 ? 1 : 0), 0);\n  return {\n    schema: 'reverse-lab-stl-diagnostic-1',\n    method:\n      'exact raw-coordinate weld; unoriented duplicate/degenerate removal before incidence; binary64 exact collinearity',\n    triangles: mesh.length,\n    unique_valid_faces: valid.length,\n    unique_vertices: vertices.length,\n    active_vertices: active,\n    edges: edges.size,\n    duplicate_faces: duplicate,\n    degenerate_faces: degenerate,\n    ill_conditioned_faces_raw: ill,\n    boundary_edges: boundary,\n    nonmanifold_edges: nonmanifold,\n    orientation_conflicts: orientation,\n    nonmanifold_vertices: vertexBad,\n    edge_components: components(parent),\n    vertex_components: components(pointParent),\n    closed_oriented_edge_and_link_conditions:\n      !!valid.length && !duplicate && !degenerate && !boundary && !nonmanifold && !orientation && !vertexBad,\n    example_indices_one_based: true,\n    examples_raw_coordinates: evidence,\n    solid_validity: 'UNKNOWN',\n    self_intersections: 'NOT_TESTED',\n  };\n}\n\n// Surface sampling is not a measurement, a completeness proof or continuous Hausdorff.\nfunction surfaceSamples(mesh, count = 4096) {\n  if (\n    !Array.isArray(mesh) ||\n    !mesh.length ||\n    mesh.length > MAX_TRI ||\n    !Number.isInteger(count) ||\n    count < 10 ||\n    count > 5000\n  )\n    fail('Выборка STL: 10–5000 точек, до 100 000 граней');\n  let area = 0,\n    cum = [];\n  for (const f of mesh) {\n    const t = triangle(f),\n      a = 0.5 * Math.sqrt(t.nn);\n    if (!Number.isFinite(a) || a <= 0) fail('Недопустимая площадь грани');\n    area += a;\n    cum.push(area);\n  }\n  if (!Number.isFinite(area) || area <= 0) fail('Недопустимая площадь STL');\n  let out = new Float64Array(count * 3),\n    facets = new Set(),\n    j = 0;\n  for (let i = 0; i < count; i++) {\n    const p = (i + 0.5) * (area / count);\n    while (j < cum.length - 1 && cum[j] < p) j++;\n    facets.add(j);\n    const a = mesh[j],\n      h = Math.sqrt(((i + 0.5) * 0.6180339887498949) % 1),\n      g = ((i + 0.5) * 0.7548776662466927) % 1,\n      w = [1 - h, h * (1 - g), h * g];\n    for (let k = 0; k < 3; k++) out[i * 3 + k] = meshCoord(w[0] * a[k] + w[1] * a[k + 3] + w[2] * a[k + 6]);\n  }\n  return {\n    points: out,\n    count,\n    area_mm2: area,\n    sampled_facets: facets.size,\n    total_facets: mesh.length,\n    method: 'deterministic equal-area CDF strata, low-discrepancy barycentric samples',\n  };\n}\nfunction surfaceTopologyOK(t) {\n  return !t.duplicate_faces && !t.degenerate_faces;\n}\n// These sites are points in the CAD frame, independent of the two surface\n// samples. Preserve row numbers and duplicates for traceability to the input.\nfunction checkSiteCount(points) {\n  if (points.length / 3 > MAX_SURFACE_SITES)\n    fail('Для проверки двух STL укажите не более ' + MAX_SURFACE_SITES + ' контрольных точек');\n}\nfunction readSurfaceSites(v) {\n  checkSiteRadius(v.radius);\n  const points = parseScan(v.ref, v.refName);\n  checkSiteCount(points);\n  const mm = scaledPoints(points, v.refScale);\n  return Array.from({ length: mm.length / 3 }, (_, i) => [0, 1, 2].map((k) => meshCoord(mm[3 * i + k])));\n}\nfunction describeSurfaceSites(sites, toSource, toReference, tol, radius) {\n  const result = {\n    method: 'unsigned point-to-triangle distances at supplied CAD coordinates',\n    count: sites.length,\n    within: 0,\n    outside: 0,\n    off_reference: 0,\n    threshold_mm: tol,\n    reference_radius_mm: radius,\n    rows: [],\n    physical_visibility: 'UNKNOWN',\n    contributes_to_score: false,\n    region_conformity: 'UNKNOWN',\n  };\n  for (let i = 0; i < sites.length; i++) {\n    const source_mm = toSource[i],\n      reference_mm = toReference[i];\n    const status = reference_mm > radius ? 'off_reference' : source_mm <= tol ? 'within' : 'outside';\n    result[status]++;\n    result.rows.push({ id: i + 1, xyz: sites[i], source_mm, reference_mm, status });\n  }\n  return result;\n}\n// File identity is separate from mesh equivalence. Ignore STL headers,\n// winding, normal vectors and facet order. This signal only requests review.\nasync function meshSignature(mesh) {\n  function compare(a, b) {\n    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];\n    return 0;\n  }\n  const facets = mesh\n    .map((t) => [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)].sort(compare).flat())\n    .sort(compare);\n  const bytes = new DataView(new ArrayBuffer(facets.length * 72));\n  for (let i = 0; i < facets.length; i++)\n    for (let j = 0; j < 9; j++) bytes.setFloat64((i * 9 + j) * 8, facets[i][j] || 0, true);\n  return packageHash(bytes.buffer);\n}\nasync function analyzeSurfaceSubmission(v) {\n  if (![1, 10, 1000].includes(v.scale) || (v.mesh && ![1, 10, 1000].includes(v.meshScale)))\n    fail('Для STL укажите единицы исходной и эталонной поверхности');\n  if (v.mesh && !v.aligned && !v.registration && !v.icp) fail('Подтвердите совмещение координатных систем');\n  checkRegistrationChoice(v);\n  const raw = parseSTL(v.scan, v.scale),\n    target = v.mesh ? parseSTL(v.mesh, v.meshScale) : null,\n    srcTopo = diagnoseSTL(raw),\n    tgtTopo = target ? diagnoseSTL(target) : null;\n  if (!surfaceTopologyOK(srcTopo) || (tgtTopo && !surfaceTopologyOK(tgtTopo)))\n    fail('STL содержит повторные или вырожденные грани. Для диагностики откройте его как эталон CAD.');\n  const sha = async (buf) => (buf ? packageHash(buf) : null),\n    scaleMesh = (m, s) => m.map((t) => t.map((x) => meshCoord(x * s)));\n  let src = scaleMesh(raw, v.scale),\n    tgt = target ? scaleMesh(target, v.meshScale) : null,\n    reg = null,\n    blocked = false;\n  const geometrySignature = v.compareGeometry ? await meshSignature(src) : null;\n  const targetSignature = v.compareGeometry && tgt ? await meshSignature(tgt) : null;\n  for (const t of src) triangle(t);\n  if (tgt) for (const t of tgt) triangle(t);\n  if (v.registration || v.icp) {\n    reg = v.icp ? fitICP(src, tgt, 1, 1, v.tol) : fitLandmarks(parseLandmarks(v.registration), v.regTol);\n    blocked = reg.report.status !== 'OK';\n    if (!blocked)\n      src = src.map((t) =>\n        [...reg.apply(t.slice(0, 3)), ...reg.apply(t.slice(3, 6)), ...reg.apply(t.slice(6, 9))].map(meshCoord)\n      );\n  }\n  const count = SURFACE_COUNT,\n    A = surfaceSamples(src, count),\n    B = tgt && !blocked ? surfaceSamples(tgt, count) : null;\n  const sites = B && v.ref ? readSurfaceSites(v) : null;\n  const forward = { samples: [], sites },\n    backward = { samples: [], sites };\n  const r = analyzePoints(A.points, B ? tgt : null, 1, 1, v.tol, forward);\n  const reverse = B ? analyzePoints(B.points, src, 1, 1, v.tol, backward) : null;\n  const controls = sites\n    ? describeSurfaceSites(sites, backward.siteDistances, forward.siteDistances, v.tol, v.radius)\n    : null;\n  // Use true vertex bbox rather than sample bbox for geometry extents.\n  let lo = [Infinity, Infinity, Infinity],\n    hi = [-Infinity, -Infinity, -Infinity];\n  for (const t of src)\n    for (let j = 0; j < 9; j++) {\n      let k = j % 3;\n      lo[k] = Math.min(lo[k], t[j]);\n      hi[k] = Math.max(hi[k], t[j]);\n    }\n  r.minimum = lo;\n  r.maximum = hi;\n  r.span = hi.map((x, i) => x - lo[i]);\n  const desc = ({ points, ...meta }) => meta;\n  r.schema = 'reverse-lab-surface-comparison-1';\n  r.scan_representation = 'stl_sampled_surface';\n  r.point_count = null;\n  r.duplicate_count = null;\n  r.sample_count = count;\n  r.cad = target?.cad;\n  r.work_cad = raw.cad;\n  if (!blocked) r.measurements = measureFeatures(src, tgt, v.tol);\n  if (B) {\n    if (v.includeMap)\n      r.map_geometry = [src, tgt].map((m) => {\n        const packed = new Float64Array(m.length * 9);\n        for (let i = 0; i < m.length; i++) packed.set(m[i], 9 * i);\n        return packed;\n      });\n  }\n  if (geometrySignature) {\n    r.mesh_signature = geometrySignature;\n    r.same_mesh_as_reference = geometrySignature === targetSignature;\n  }\n  r.source_topology = srcTopo;\n  r.mesh_topology = tgtTopo;\n  r.surface_comparison = {\n    method_id: SURFACE_METHOD,\n    method: 'bidirectional sampled distance between tessellated surfaces; unsigned',\n    sample_count_per_direction: count,\n    source_sampling: desc(A),\n    reference_sampling: B ? desc(B) : null,\n    source_to_reference: r.comparison,\n    reference_to_source: reverse?.comparison ?? null,\n    source_samples: forward.samples,\n    reference_samples: backward.samples,\n    sample_columns: ['x_mm', 'y_mm', 'z_mm', 'distance_mm'],\n    control_sites: controls,\n    continuous_hausdorff: 'NOT_ESTABLISHED',\n    critical_region_evidence: 'NOT_EVALUATED',\n    physical_visibility: 'UNKNOWN',\n    cad_tessellation_error: 'UNKNOWN',\n    bounds: 'No covering-radius or numerical certification; sampled statistics are not conformance bounds.',\n  };\n  if (r.comparison) r.comparison = { ...r.comparison, method: 'sampled_surface_to_reference_BVH' };\n  r.registration = reg?.report ?? null;\n  r.source = {\n    type: v.surfaceDemo ? 'synthetic_surface_example' : 'user_file',\n    scan_representation: raw.cad\n      ? 'STEP B-rep tessellation, deterministic samples; not raw scan measurements'\n      : 'STL reconstructed surface, deterministic samples; not raw scan measurements',\n    scan_sha256: await sha(v.scan),\n    mesh_sha256: await sha(v.mesh),\n    reference_sha256: await sha(v.ref),\n    registration_sha256: await sha(v.registration),\n    scan_mm_per_unit: v.scale,\n    mesh_mm_per_unit: tgt ? v.meshScale : null,\n    reference_mm_per_unit: v.ref ? v.refScale : null,\n    reference_independence: 'not_verified',\n    reference_sites_status: controls\n      ? 'POINT_DISTANCES_ONLY'\n      : v.ref\n        ? 'NOT_EVALUATED_FOR_MESH'\n        : 'NOT_SUPPLIED',\n    prealignment_status: v.icp\n      ? blocked\n        ? 'icp_blocked'\n        : 'icp_requires_review'\n      : reg\n        ? blocked\n          ? 'landmark_diagnostic_blocked'\n          : 'landmark_diagnostic_within_threshold'\n        : tgt\n          ? 'declared_by_user_not_verified'\n          : 'not_required',\n    geometry_comparison_blocked: blocked,\n  };\n  if (\n    !v.registration &&\n    v.aligned &&\n    v.scale === 1 &&\n    v.meshScale === 1 &&\n    r.source.scan_sha256 === '36aacc4dbcc813b6821004b2cdca6600073ae4cfe239159b9b6b0399827f1b4a' &&\n    r.source.mesh_sha256 === 'bc0881ba4d7fe0e907d6476b3dcab133e74f12261f5c564e17d94f675b9c685c'\n  ) {\n    r.source.type = 'public_benchmark';\n    r.source.dataset = 'T-LESS, object 19, reconstructed surface';\n    r.source.dataset_url = 'https://cmp.felk.cvut.cz/t-less/';\n    r.source.license = 'CC BY 4.0';\n    r.source.prealignment_status = 'published model frames; physical registration not verified';\n  }\n  return r;\n}\n// Public synthetic demonstration, no external or private data. Source left half, reference whole plane.\nasync function surfaceDemo() {\n  const stl = (mesh) => {\n    let b = new ArrayBuffer(84 + 50 * mesh.length),\n      d = new DataView(b);\n    d.setUint32(80, mesh.length, true);\n    mesh.forEach((t, i) => t.forEach((x, j) => d.setFloat32(84 + 50 * i + 12 + 4 * j, x, true)));\n    return b;\n  };\n  const src = [\n      [0, 0, 0, 20, 0, 0, 20, 20, 0],\n      [0, 0, 0, 20, 20, 0, 0, 20, 0],\n    ],\n    tgt = [\n      [0, 0, 0, 40, 0, 0, 40, 20, 0],\n      [0, 0, 0, 40, 20, 0, 0, 20, 0],\n    ];\n  return analyzeSurfaceSubmission({\n    scan: stl(src),\n    scanName: 'synthetic-source.stl',\n    mesh: stl(tgt),\n    scale: 1,\n    meshScale: 1,\n    tol: 1,\n    aligned: true,\n    surfaceDemo: true,\n    includeMap: true,\n  });\n}\n\n\n\n// The map is an extra visual probe. It does not replace the two fixed scoring\n// samples. Rasterize the frontmost facet, then query its point against the\n// *whole* opposite mesh, including facets hidden from this camera.\nfunction heatSegment(x, y, z, a, b) {\n  const dx = b[0] - a[0],\n    dy = b[1] - a[1],\n    dz = b[2] - a[2];\n  x -= a[0];\n  y -= a[1];\n  z -= a[2];\n  const k = Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz)));\n  return (x - k * dx) ** 2 + (y - k * dy) ** 2 + (z - k * dz) ** 2;\n}\nfunction heatDistance2(x, y, z, t) {\n  const { a, b, c, ab, ac, n, nn } = t;\n  const px = x - a[0],\n    py = y - a[1],\n    pz = z - a[2];\n  const u =\n    (py * ac[2] - pz * ac[1]) * n[0] + (pz * ac[0] - px * ac[2]) * n[1] + (px * ac[1] - py * ac[0]) * n[2];\n  const v =\n    (ab[1] * pz - ab[2] * py) * n[0] + (ab[2] * px - ab[0] * pz) * n[1] + (ab[0] * py - ab[1] * px) * n[2];\n  if (u >= 0 && v >= 0 && u + v <= nn) return (px * n[0] + py * n[1] + pz * n[2]) ** 2 / nn;\n  return Math.min(heatSegment(x, y, z, a, b), heatSegment(x, y, z, b, c), heatSegment(x, y, z, c, a));\n}\nfunction heatBox(x, y, z, { lo, hi }) {\n  const dx = Math.max(0, x - hi[0], lo[0] - x),\n    dy = Math.max(0, y - hi[1], lo[1] - y),\n    dz = Math.max(0, z - hi[2], lo[2] - z);\n  return dx * dx + dy * dy + dz * dz;\n}\nfunction heatQuery(x, y, z, tree, limit, work) {\n  if (++work.nodes > 60000000) throw Error('Слишком сложная поверхность. Увеличьте нужный участок.');\n  const slack = limit * (1 + 1e-12) + 1e-24;\n  if (heatBox(x, y, z, tree) > slack) return limit;\n  if (tree.ts) {\n    for (const t of tree.ts) limit = Math.min(limit, heatDistance2(x, y, z, t));\n    return limit;\n  }\n  const left = tree.left,\n    right = tree.right;\n  const first = heatBox(x, y, z, left) <= heatBox(x, y, z, right);\n  limit = heatQuery(x, y, z, first ? left : right, limit, work);\n  return heatQuery(x, y, z, first ? right : left, limit, work);\n}\nfunction heatProbe(x, y, z, tree, work = { nodes: 0 }) {\n  return Math.sqrt(heatQuery(x, y, z, tree, Infinity, work));\n}\nfunction heatRaster(mesh, tree, view) {\n  const {\n    width: W,\n    height: H,\n    axes: [u, v, w],\n    cx,\n    cy,\n    k,\n    center,\n    limit,\n    onlyExcess,\n    colors,\n  } = view;\n  if (!(W > 0 && H > 0 && W * H <= 1200000 && k > 0 && limit > 0)) throw Error('Размер карты вне диапазона');\n  const depth = new Float64Array(W * H).fill(-Infinity);\n  const distance = new Float64Array(W * H).fill(NaN);\n  const pixels = new Uint8ClampedArray(W * H * 4);\n  const light = new Float32Array(W * H);\n  const tmp = new Float64Array(9);\n  let cost = 0;\n  for (let f = 0; f < mesh.length; f += 9) {\n    for (let i = 0; i < 9; i += 3) {\n      const x = mesh[f + i] - center[0],\n        y = mesh[f + i + 1] - center[1],\n        z = mesh[f + i + 2] - center[2];\n      tmp[i] = cx + k * (x * u[0] + y * u[1] + z * u[2]) - 0.5;\n      tmp[i + 1] = cy - k * (x * v[0] + y * v[1] + z * v[2]) - 0.5;\n      tmp[i + 2] = x * w[0] + y * w[1] + z * w[2];\n    }\n    const ax = tmp[0],\n      ay = tmp[1],\n      az = tmp[2];\n    const bx = tmp[3] - ax,\n      by = tmp[4] - ay,\n      bz = tmp[5] - az;\n    const dx = tmp[6] - ax,\n      dy = tmp[7] - ay,\n      dz = tmp[8] - az,\n      det = bx * dy - by * dx;\n    if (Math.abs(det) < 1e-13) continue;\n    const loX = Math.max(0, Math.ceil(Math.min(ax, tmp[3], tmp[6]))),\n      hiX = Math.min(W - 1, Math.floor(Math.max(ax, tmp[3], tmp[6])));\n    const loY = Math.max(0, Math.ceil(Math.min(ay, tmp[4], tmp[7]))),\n      hiY = Math.min(H - 1, Math.floor(Math.max(ay, tmp[4], tmp[7])));\n    if (hiX < loX || hiY < loY) continue;\n    cost += (hiX - loX + 1) * (hiY - loY + 1);\n    if (cost > 100000000) throw Error('Слишком много перекрывающихся граней. Измените ракурс.');\n    const nx = k * (by * dz - bz * dy),\n      ny = k * (bz * dx - bx * dz);\n    const shade = 0.67 + 0.36 * Math.abs((-0.27 * nx - 0.36 * ny + 0.89 * det) / Math.hypot(nx, ny, det));\n    for (let y = loY; y <= hiY; y++)\n      for (let x = loX; x <= hiX; x++) {\n        const s = ((x - ax) * dy - (y - ay) * dx) / det,\n          t = ((y - ay) * bx - (x - ax) * by) / det;\n        if (s < -1e-10 || t < -1e-10 || s + t > 1 + 1e-10) continue;\n        const z = az + s * bz + t * dz,\n          i = y * W + x;\n        if (z > depth[i]) {\n          depth[i] = z;\n          light[i] = shade;\n        }\n      }\n  }\n  const work = { nodes: 0 };\n  let count = 0;\n  for (let j = 0; j < W * H; j++) {\n    const z = depth[j];\n    if (z === -Infinity) continue;\n    const x = ((j % W) + 0.5 - cx) / k,\n      y = (cy - Math.floor(j / W) - 0.5) / k;\n    const d = heatProbe(\n      center[0] + x * u[0] + y * v[0] + z * w[0],\n      center[1] + x * u[1] + y * v[1] + z * w[1],\n      center[2] + x * u[2] + y * v[2] + z * w[2],\n      tree,\n      work\n    );\n    if (!Number.isFinite(d)) throw Error('Ошибка расстояния до поверхности');\n    if (onlyExcess && d <= limit) {\n      pixels.set([152, 169, 185, 65], 4 * j);\n      continue;\n    }\n    const rgb = colors[d <= 0.5 * limit ? 0 : d <= limit ? 1 : d <= 1.5 * limit ? 2 : d <= 2 * limit ? 3 : 4];\n    distance[j] = d;\n    count++;\n    for (let i = 0; i < 3; i++) pixels[4 * j + i] = rgb[i] * light[j];\n    pixels[4 * j + 3] = 255;\n  }\n  return { depth, distance, pixels, count };\n}\nfunction heatPoint(view, depth, i) {\n  const x = ((i % view.width) + 0.5 - view.cx) / view.k;\n  const y = (view.cy - Math.floor(i / view.width) - 0.5) / view.k;\n  const [u, v, w] = view.axes;\n  return view.center.map((c, a) => c + x * u[a] + y * v[a] + depth * w[a]);\n}\nfunction createHeatRenderer(meshes) {\n  let tree,\n    active = -1;\n  return (view) => {\n    if (active !== view.group) {\n      const opposite = meshes[1 - view.group],\n        list = [];\n      for (let i = 0; i < opposite.length; i += 9)\n        list.push(triangle(Array.from(opposite.subarray(i, i + 9))));\n      tree = buildTriangleBVH(list);\n      active = view.group;\n    }\n    return heatRaster(meshes[active], tree, view);\n  };\n}\n\n\n\n// Unsigned distances in mm from a finite, deterministic set to the other\n// tessellation. This is neither a bound on all deviations nor a score.\n// No camera, display decimation, sample budget or area weighting is involved.\nfunction inspectMeshFeatures(meshes, threshold, progress = () => {}) {\n  if (!Array.isArray(meshes) || meshes.length !== 2)\n    throw new Error('Для проверки нужны две треугольные сетки в миллиметрах.');\n  if (!Number.isFinite(threshold) || threshold < 1e-6 || threshold > 1e6)\n    throw new Error('Порог проверки должен быть от 0,000001 до 1 000 000 мм.');\n\n  function prepare(coords) {\n    if (!(coords instanceof Float64Array) || !coords.length || coords.length % 9 || coords.length > 900000)\n      throw new Error('Для каждой сетки требуется от 1 до 100 000 треугольников.');\n    for (const x of coords)\n      if (!Number.isFinite(x) || Math.abs(x) > 1e6)\n        throw new Error('Координаты сетки должны быть в пределах ±1 000 000 мм.');\n    // Stable ordering also picks a repeatable incident face normal at a shared\n    // vertex or edge. Never reorder the user's original geometry in place.\n    const offsets = Uint32Array.from({ length: coords.length / 9 }, (_, i) => i * 9);\n    offsets.sort((a, b) => {\n      for (let k = 0; k < 9; k++) {\n        const d = coords[a + k] - coords[b + k];\n        if (d) return d;\n      }\n      return 0;\n    });\n    return { offsets, read: (i) => triangle(Array.from(coords.subarray(i, i + 9))) };\n  }\n  const work = prepare(meshes[0]),\n    cad = prepare(meshes[1]);\n  const kinds = ['vertices', 'midpoints', 'centroids'];\n  const total = kinds.length * (work.offsets.length + cad.offsets.length);\n  const step = Math.ceil(total / 200);\n  let done = 0;\n  progress(0, total);\n\n  function direction(src, dst) {\n    const tree = buildTriangleBVH(Array.from(dst.offsets, dst.read));\n    // One cumulative BVH traversal budget per direction, as in the main\n    // comparison. Exceeding any limit aborts the entire inspection.\n    const budget = { nodes: 0, pairs: 0, pruned: 0 };\n    const result = { count: 0, outside: 0, max_mm: -1, worst: null };\n    for (const kind of kinds) {\n      // Only one set at a time (at most 300 000 coordinates). Number.toString\n      // is round-trippable; no spatial rounding or tolerance-based merging.\n      const seen = new Set();\n      const stats = (result[kind] = { count: 0, outside: 0 });\n      function check(p, t) {\n        const key = p.join(',');\n        if (seen.has(key)) return;\n        seen.add(key);\n        const d = Math.sqrt(nearestTriangle(tree, p, budget));\n        if (!Number.isFinite(d)) throw new Error('Не удалось вычислить расстояние до сетки.');\n        stats.count++;\n        result.count++;\n        if (d > threshold) {\n          stats.outside++;\n          result.outside++;\n        }\n        if (d > result.max_mm) {\n          result.max_mm = d;\n          result.worst = {\n            xyz_mm: p.map((x) => x || 0),\n            distance_mm: d,\n            kind,\n            normal: t.n.map((x) => x / Math.sqrt(t.nn) || 0),\n          };\n        }\n      }\n      const mid = (a, b) => a.map((x, i) => (x + b[i]) / 2);\n      for (const i of src.offsets) {\n        const t = src.read(i),\n          { a, b, c } = t;\n        if (kind === 'vertices') {\n          check(a, t);\n          check(b, t);\n          check(c, t);\n        } else if (kind === 'midpoints') {\n          check(mid(a, b), t);\n          check(mid(b, c), t);\n          check(mid(c, a), t);\n        } else {\n          // A fixed summation order gives the same centroid for repeated\n          // faces with cyclically permuted or reversed vertices.\n          const [u, v, w] = [a, b, c].sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);\n          check(\n            u.map((x, j) => (x + v[j] + w[j]) / 3),\n            t\n          );\n        }\n        done++;\n        if (done === total || done % step === 0) progress(done, total);\n      }\n    }\n    return result;\n  }\n  return { threshold_mm: threshold, directions: [direction(work, cad), direction(cad, work)] };\n}\n\n\n\n\nlet renderHeat;\nself.onmessage = async ({ data }) => {\n  try {\n    if (data.boot) {\n      self.postMessage({ ready: true });\n      return;\n    }\n    if (data.inspectFeatures) {\n      const features = inspectMeshFeatures(data.meshes, data.threshold, (done, total) =>\n        self.postMessage({ progress: { done, total } })\n      );\n      self.postMessage({ features });\n      return;\n    }\n    if (data.heat) {\n      if (data.meshes) renderHeat = createHeatRenderer(data.meshes);\n      const frame = renderHeat(data.heat);\n      const transfers = [frame.depth.buffer, frame.distance.buffer, frame.pixels.buffer];\n      if (data.heat.split) {\n        // Identical projection and pixel grid. Only the two input meshes swap places.\n        const other = renderHeat({ ...data.heat, group: 1 - data.heat.group });\n        frame.other = other;\n        transfers.push(other.depth.buffer, other.distance.buffer, other.pixels.buffer);\n      }\n      self.postMessage(frame, transfers);\n      return;\n    }\n    const report = await analyzeSubmission(data);\n    self.postMessage({ report }, report.map_geometry?.map((a) => a.buffer) ?? []);\n  } catch (err) {\n    self.postMessage({ error: err.message });\n  }\n};\n";
const trainingFiles={"./example/icp-cad.stl": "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"};
/*!
JSZip is dual licensed. At your choice you may use it under the MIT license *or* the GPLv3
license.

The MIT License
===============

Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## pako (included in JSZip)

(The MIT License)

Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

*/
/*!

JSZip v3.10.1 - A JavaScript class for generating and reading zip files
<http://stuartk.com/jszip>

(c) 2009-2016 Stuart Knightley <stuart [at] stuartk.com>
Dual licenced under the MIT license or GPLv3. See https://raw.github.com/Stuk/jszip/main/LICENSE.markdown.

JSZip uses the library pako released under the MIT license :
https://github.com/nodeca/pako/blob/main/LICENSE
*/

!function(e){if("object"==typeof exports&&"undefined"!=typeof module)module.exports=e();else if("function"==typeof define&&define.amd)define([],e);else{("undefined"!=typeof window?window:"undefined"!=typeof global?global:"undefined"!=typeof self?self:this).JSZip=e()}}(function(){return function s(a,o,h){function u(r,e){if(!o[r]){if(!a[r]){var t="function"==typeof require&&require;if(!e&&t)return t(r,!0);if(l)return l(r,!0);var n=new Error("Cannot find module '"+r+"'");throw n.code="MODULE_NOT_FOUND",n}var i=o[r]={exports:{}};a[r][0].call(i.exports,function(e){var t=a[r][1][e];return u(t||e)},i,i.exports,s,a,o,h)}return o[r].exports}for(var l="function"==typeof require&&require,e=0;e<h.length;e++)u(h[e]);return u}({1:[function(e,t,r){"use strict";var d=e("./utils"),c=e("./support"),p="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";r.encode=function(e){for(var t,r,n,i,s,a,o,h=[],u=0,l=e.length,f=l,c="string"!==d.getTypeOf(e);u<e.length;)f=l-u,n=c?(t=e[u++],r=u<l?e[u++]:0,u<l?e[u++]:0):(t=e.charCodeAt(u++),r=u<l?e.charCodeAt(u++):0,u<l?e.charCodeAt(u++):0),i=t>>2,s=(3&t)<<4|r>>4,a=1<f?(15&r)<<2|n>>6:64,o=2<f?63&n:64,h.push(p.charAt(i)+p.charAt(s)+p.charAt(a)+p.charAt(o));return h.join("")},r.decode=function(e){var t,r,n,i,s,a,o=0,h=0,u="data:";if(e.substr(0,u.length)===u)throw new Error("Invalid base64 input, it looks like a data url.");var l,f=3*(e=e.replace(/[^A-Za-z0-9+/=]/g,"")).length/4;if(e.charAt(e.length-1)===p.charAt(64)&&f--,e.charAt(e.length-2)===p.charAt(64)&&f--,f%1!=0)throw new Error("Invalid base64 input, bad content length.");for(l=c.uint8array?new Uint8Array(0|f):new Array(0|f);o<e.length;)t=p.indexOf(e.charAt(o++))<<2|(i=p.indexOf(e.charAt(o++)))>>4,r=(15&i)<<4|(s=p.indexOf(e.charAt(o++)))>>2,n=(3&s)<<6|(a=p.indexOf(e.charAt(o++))),l[h++]=t,64!==s&&(l[h++]=r),64!==a&&(l[h++]=n);return l}},{"./support":30,"./utils":32}],2:[function(e,t,r){"use strict";var n=e("./external"),i=e("./stream/DataWorker"),s=e("./stream/Crc32Probe"),a=e("./stream/DataLengthProbe");function o(e,t,r,n,i){this.compressedSize=e,this.uncompressedSize=t,this.crc32=r,this.compression=n,this.compressedContent=i}o.prototype={getContentWorker:function(){var e=new i(n.Promise.resolve(this.compressedContent)).pipe(this.compression.uncompressWorker()).pipe(new a("data_length")),t=this;return e.on("end",function(){if(this.streamInfo.data_length!==t.uncompressedSize)throw new Error("Bug : uncompressed data size mismatch")}),e},getCompressedWorker:function(){return new i(n.Promise.resolve(this.compressedContent)).withStreamInfo("compressedSize",this.compressedSize).withStreamInfo("uncompressedSize",this.uncompressedSize).withStreamInfo("crc32",this.crc32).withStreamInfo("compression",this.compression)}},o.createWorkerFrom=function(e,t,r){return e.pipe(new s).pipe(new a("uncompressedSize")).pipe(t.compressWorker(r)).pipe(new a("compressedSize")).withStreamInfo("compression",t)},t.exports=o},{"./external":6,"./stream/Crc32Probe":25,"./stream/DataLengthProbe":26,"./stream/DataWorker":27}],3:[function(e,t,r){"use strict";var n=e("./stream/GenericWorker");r.STORE={magic:"\0\0",compressWorker:function(){return new n("STORE compression")},uncompressWorker:function(){return new n("STORE decompression")}},r.DEFLATE=e("./flate")},{"./flate":7,"./stream/GenericWorker":28}],4:[function(e,t,r){"use strict";var n=e("./utils");var o=function(){for(var e,t=[],r=0;r<256;r++){e=r;for(var n=0;n<8;n++)e=1&e?3988292384^e>>>1:e>>>1;t[r]=e}return t}();t.exports=function(e,t){return void 0!==e&&e.length?"string"!==n.getTypeOf(e)?function(e,t,r,n){var i=o,s=n+r;e^=-1;for(var a=n;a<s;a++)e=e>>>8^i[255&(e^t[a])];return-1^e}(0|t,e,e.length,0):function(e,t,r,n){var i=o,s=n+r;e^=-1;for(var a=n;a<s;a++)e=e>>>8^i[255&(e^t.charCodeAt(a))];return-1^e}(0|t,e,e.length,0):0}},{"./utils":32}],5:[function(e,t,r){"use strict";r.base64=!1,r.binary=!1,r.dir=!1,r.createFolders=!0,r.date=null,r.compression=null,r.compressionOptions=null,r.comment=null,r.unixPermissions=null,r.dosPermissions=null},{}],6:[function(e,t,r){"use strict";var n=null;n="undefined"!=typeof Promise?Promise:e("lie"),t.exports={Promise:n}},{lie:37}],7:[function(e,t,r){"use strict";var n="undefined"!=typeof Uint8Array&&"undefined"!=typeof Uint16Array&&"undefined"!=typeof Uint32Array,i=e("pako"),s=e("./utils"),a=e("./stream/GenericWorker"),o=n?"uint8array":"array";function h(e,t){a.call(this,"FlateWorker/"+e),this._pako=null,this._pakoAction=e,this._pakoOptions=t,this.meta={}}r.magic="\b\0",s.inherits(h,a),h.prototype.processChunk=function(e){this.meta=e.meta,null===this._pako&&this._createPako(),this._pako.push(s.transformTo(o,e.data),!1)},h.prototype.flush=function(){a.prototype.flush.call(this),null===this._pako&&this._createPako(),this._pako.push([],!0)},h.prototype.cleanUp=function(){a.prototype.cleanUp.call(this),this._pako=null},h.prototype._createPako=function(){this._pako=new i[this._pakoAction]({raw:!0,level:this._pakoOptions.level||-1});var t=this;this._pako.onData=function(e){t.push({data:e,meta:t.meta})}},r.compressWorker=function(e){return new h("Deflate",e)},r.uncompressWorker=function(){return new h("Inflate",{})}},{"./stream/GenericWorker":28,"./utils":32,pako:38}],8:[function(e,t,r){"use strict";function A(e,t){var r,n="";for(r=0;r<t;r++)n+=String.fromCharCode(255&e),e>>>=8;return n}function n(e,t,r,n,i,s){var a,o,h=e.file,u=e.compression,l=s!==O.utf8encode,f=I.transformTo("string",s(h.name)),c=I.transformTo("string",O.utf8encode(h.name)),d=h.comment,p=I.transformTo("string",s(d)),m=I.transformTo("string",O.utf8encode(d)),_=c.length!==h.name.length,g=m.length!==d.length,b="",v="",y="",w=h.dir,k=h.date,x={crc32:0,compressedSize:0,uncompressedSize:0};t&&!r||(x.crc32=e.crc32,x.compressedSize=e.compressedSize,x.uncompressedSize=e.uncompressedSize);var S=0;t&&(S|=8),l||!_&&!g||(S|=2048);var z=0,C=0;w&&(z|=16),"UNIX"===i?(C=798,z|=function(e,t){var r=e;return e||(r=t?16893:33204),(65535&r)<<16}(h.unixPermissions,w)):(C=20,z|=function(e){return 63&(e||0)}(h.dosPermissions)),a=k.getUTCHours(),a<<=6,a|=k.getUTCMinutes(),a<<=5,a|=k.getUTCSeconds()/2,o=k.getUTCFullYear()-1980,o<<=4,o|=k.getUTCMonth()+1,o<<=5,o|=k.getUTCDate(),_&&(v=A(1,1)+A(B(f),4)+c,b+="up"+A(v.length,2)+v),g&&(y=A(1,1)+A(B(p),4)+m,b+="uc"+A(y.length,2)+y);var E="";return E+="\n\0",E+=A(S,2),E+=u.magic,E+=A(a,2),E+=A(o,2),E+=A(x.crc32,4),E+=A(x.compressedSize,4),E+=A(x.uncompressedSize,4),E+=A(f.length,2),E+=A(b.length,2),{fileRecord:R.LOCAL_FILE_HEADER+E+f+b,dirRecord:R.CENTRAL_FILE_HEADER+A(C,2)+E+A(p.length,2)+"\0\0\0\0"+A(z,4)+A(n,4)+f+b+p}}var I=e("../utils"),i=e("../stream/GenericWorker"),O=e("../utf8"),B=e("../crc32"),R=e("../signature");function s(e,t,r,n){i.call(this,"ZipFileWorker"),this.bytesWritten=0,this.zipComment=t,this.zipPlatform=r,this.encodeFileName=n,this.streamFiles=e,this.accumulate=!1,this.contentBuffer=[],this.dirRecords=[],this.currentSourceOffset=0,this.entriesCount=0,this.currentFile=null,this._sources=[]}I.inherits(s,i),s.prototype.push=function(e){var t=e.meta.percent||0,r=this.entriesCount,n=this._sources.length;this.accumulate?this.contentBuffer.push(e):(this.bytesWritten+=e.data.length,i.prototype.push.call(this,{data:e.data,meta:{currentFile:this.currentFile,percent:r?(t+100*(r-n-1))/r:100}}))},s.prototype.openedSource=function(e){this.currentSourceOffset=this.bytesWritten,this.currentFile=e.file.name;var t=this.streamFiles&&!e.file.dir;if(t){var r=n(e,t,!1,this.currentSourceOffset,this.zipPlatform,this.encodeFileName);this.push({data:r.fileRecord,meta:{percent:0}})}else this.accumulate=!0},s.prototype.closedSource=function(e){this.accumulate=!1;var t=this.streamFiles&&!e.file.dir,r=n(e,t,!0,this.currentSourceOffset,this.zipPlatform,this.encodeFileName);if(this.dirRecords.push(r.dirRecord),t)this.push({data:function(e){return R.DATA_DESCRIPTOR+A(e.crc32,4)+A(e.compressedSize,4)+A(e.uncompressedSize,4)}(e),meta:{percent:100}});else for(this.push({data:r.fileRecord,meta:{percent:0}});this.contentBuffer.length;)this.push(this.contentBuffer.shift());this.currentFile=null},s.prototype.flush=function(){for(var e=this.bytesWritten,t=0;t<this.dirRecords.length;t++)this.push({data:this.dirRecords[t],meta:{percent:100}});var r=this.bytesWritten-e,n=function(e,t,r,n,i){var s=I.transformTo("string",i(n));return R.CENTRAL_DIRECTORY_END+"\0\0\0\0"+A(e,2)+A(e,2)+A(t,4)+A(r,4)+A(s.length,2)+s}(this.dirRecords.length,r,e,this.zipComment,this.encodeFileName);this.push({data:n,meta:{percent:100}})},s.prototype.prepareNextSource=function(){this.previous=this._sources.shift(),this.openedSource(this.previous.streamInfo),this.isPaused?this.previous.pause():this.previous.resume()},s.prototype.registerPrevious=function(e){this._sources.push(e);var t=this;return e.on("data",function(e){t.processChunk(e)}),e.on("end",function(){t.closedSource(t.previous.streamInfo),t._sources.length?t.prepareNextSource():t.end()}),e.on("error",function(e){t.error(e)}),this},s.prototype.resume=function(){return!!i.prototype.resume.call(this)&&(!this.previous&&this._sources.length?(this.prepareNextSource(),!0):this.previous||this._sources.length||this.generatedError?void 0:(this.end(),!0))},s.prototype.error=function(e){var t=this._sources;if(!i.prototype.error.call(this,e))return!1;for(var r=0;r<t.length;r++)try{t[r].error(e)}catch(e){}return!0},s.prototype.lock=function(){i.prototype.lock.call(this);for(var e=this._sources,t=0;t<e.length;t++)e[t].lock()},t.exports=s},{"../crc32":4,"../signature":23,"../stream/GenericWorker":28,"../utf8":31,"../utils":32}],9:[function(e,t,r){"use strict";var u=e("../compressions"),n=e("./ZipFileWorker");r.generateWorker=function(e,a,t){var o=new n(a.streamFiles,t,a.platform,a.encodeFileName),h=0;try{e.forEach(function(e,t){h++;var r=function(e,t){var r=e||t,n=u[r];if(!n)throw new Error(r+" is not a valid compression method !");return n}(t.options.compression,a.compression),n=t.options.compressionOptions||a.compressionOptions||{},i=t.dir,s=t.date;t._compressWorker(r,n).withStreamInfo("file",{name:e,dir:i,date:s,comment:t.comment||"",unixPermissions:t.unixPermissions,dosPermissions:t.dosPermissions}).pipe(o)}),o.entriesCount=h}catch(e){o.error(e)}return o}},{"../compressions":3,"./ZipFileWorker":8}],10:[function(e,t,r){"use strict";function n(){if(!(this instanceof n))return new n;if(arguments.length)throw new Error("The constructor with parameters has been removed in JSZip 3.0, please check the upgrade guide.");this.files=Object.create(null),this.comment=null,this.root="",this.clone=function(){var e=new n;for(var t in this)"function"!=typeof this[t]&&(e[t]=this[t]);return e}}(n.prototype=e("./object")).loadAsync=e("./load"),n.support=e("./support"),n.defaults=e("./defaults"),n.version="3.10.1",n.loadAsync=function(e,t){return(new n).loadAsync(e,t)},n.external=e("./external"),t.exports=n},{"./defaults":5,"./external":6,"./load":11,"./object":15,"./support":30}],11:[function(e,t,r){"use strict";var u=e("./utils"),i=e("./external"),n=e("./utf8"),s=e("./zipEntries"),a=e("./stream/Crc32Probe"),l=e("./nodejsUtils");function f(n){return new i.Promise(function(e,t){var r=n.decompressed.getContentWorker().pipe(new a);r.on("error",function(e){t(e)}).on("end",function(){r.streamInfo.crc32!==n.decompressed.crc32?t(new Error("Corrupted zip : CRC32 mismatch")):e()}).resume()})}t.exports=function(e,o){var h=this;return o=u.extend(o||{},{base64:!1,checkCRC32:!1,optimizedBinaryString:!1,createFolders:!1,decodeFileName:n.utf8decode}),l.isNode&&l.isStream(e)?i.Promise.reject(new Error("JSZip can't accept a stream when loading a zip file.")):u.prepareContent("the loaded zip file",e,!0,o.optimizedBinaryString,o.base64).then(function(e){var t=new s(o);return t.load(e),t}).then(function(e){var t=[i.Promise.resolve(e)],r=e.files;if(o.checkCRC32)for(var n=0;n<r.length;n++)t.push(f(r[n]));return i.Promise.all(t)}).then(function(e){for(var t=e.shift(),r=t.files,n=0;n<r.length;n++){var i=r[n],s=i.fileNameStr,a=u.resolve(i.fileNameStr);h.file(a,i.decompressed,{binary:!0,optimizedBinaryString:!0,date:i.date,dir:i.dir,comment:i.fileCommentStr.length?i.fileCommentStr:null,unixPermissions:i.unixPermissions,dosPermissions:i.dosPermissions,createFolders:o.createFolders}),i.dir||(h.file(a).unsafeOriginalName=s)}return t.zipComment.length&&(h.comment=t.zipComment),h})}},{"./external":6,"./nodejsUtils":14,"./stream/Crc32Probe":25,"./utf8":31,"./utils":32,"./zipEntries":33}],12:[function(e,t,r){"use strict";var n=e("../utils"),i=e("../stream/GenericWorker");function s(e,t){i.call(this,"Nodejs stream input adapter for "+e),this._upstreamEnded=!1,this._bindStream(t)}n.inherits(s,i),s.prototype._bindStream=function(e){var t=this;(this._stream=e).pause(),e.on("data",function(e){t.push({data:e,meta:{percent:0}})}).on("error",function(e){t.isPaused?this.generatedError=e:t.error(e)}).on("end",function(){t.isPaused?t._upstreamEnded=!0:t.end()})},s.prototype.pause=function(){return!!i.prototype.pause.call(this)&&(this._stream.pause(),!0)},s.prototype.resume=function(){return!!i.prototype.resume.call(this)&&(this._upstreamEnded?this.end():this._stream.resume(),!0)},t.exports=s},{"../stream/GenericWorker":28,"../utils":32}],13:[function(e,t,r){"use strict";var i=e("readable-stream").Readable;function n(e,t,r){i.call(this,t),this._helper=e;var n=this;e.on("data",function(e,t){n.push(e)||n._helper.pause(),r&&r(t)}).on("error",function(e){n.emit("error",e)}).on("end",function(){n.push(null)})}e("../utils").inherits(n,i),n.prototype._read=function(){this._helper.resume()},t.exports=n},{"../utils":32,"readable-stream":16}],14:[function(e,t,r){"use strict";t.exports={isNode:"undefined"!=typeof Buffer,newBufferFrom:function(e,t){if(Buffer.from&&Buffer.from!==Uint8Array.from)return Buffer.from(e,t);if("number"==typeof e)throw new Error('The "data" argument must not be a number');return new Buffer(e,t)},allocBuffer:function(e){if(Buffer.alloc)return Buffer.alloc(e);var t=new Buffer(e);return t.fill(0),t},isBuffer:function(e){return Buffer.isBuffer(e)},isStream:function(e){return e&&"function"==typeof e.on&&"function"==typeof e.pause&&"function"==typeof e.resume}}},{}],15:[function(e,t,r){"use strict";function s(e,t,r){var n,i=u.getTypeOf(t),s=u.extend(r||{},f);s.date=s.date||new Date,null!==s.compression&&(s.compression=s.compression.toUpperCase()),"string"==typeof s.unixPermissions&&(s.unixPermissions=parseInt(s.unixPermissions,8)),s.unixPermissions&&16384&s.unixPermissions&&(s.dir=!0),s.dosPermissions&&16&s.dosPermissions&&(s.dir=!0),s.dir&&(e=g(e)),s.createFolders&&(n=_(e))&&b.call(this,n,!0);var a="string"===i&&!1===s.binary&&!1===s.base64;r&&void 0!==r.binary||(s.binary=!a),(t instanceof c&&0===t.uncompressedSize||s.dir||!t||0===t.length)&&(s.base64=!1,s.binary=!0,t="",s.compression="STORE",i="string");var o=null;o=t instanceof c||t instanceof l?t:p.isNode&&p.isStream(t)?new m(e,t):u.prepareContent(e,t,s.binary,s.optimizedBinaryString,s.base64);var h=new d(e,o,s);this.files[e]=h}var i=e("./utf8"),u=e("./utils"),l=e("./stream/GenericWorker"),a=e("./stream/StreamHelper"),f=e("./defaults"),c=e("./compressedObject"),d=e("./zipObject"),o=e("./generate"),p=e("./nodejsUtils"),m=e("./nodejs/NodejsStreamInputAdapter"),_=function(e){"/"===e.slice(-1)&&(e=e.substring(0,e.length-1));var t=e.lastIndexOf("/");return 0<t?e.substring(0,t):""},g=function(e){return"/"!==e.slice(-1)&&(e+="/"),e},b=function(e,t){return t=void 0!==t?t:f.createFolders,e=g(e),this.files[e]||s.call(this,e,null,{dir:!0,createFolders:t}),this.files[e]};function h(e){return"[object RegExp]"===Object.prototype.toString.call(e)}var n={load:function(){throw new Error("This method has been removed in JSZip 3.0, please check the upgrade guide.")},forEach:function(e){var t,r,n;for(t in this.files)n=this.files[t],(r=t.slice(this.root.length,t.length))&&t.slice(0,this.root.length)===this.root&&e(r,n)},filter:function(r){var n=[];return this.forEach(function(e,t){r(e,t)&&n.push(t)}),n},file:function(e,t,r){if(1!==arguments.length)return e=this.root+e,s.call(this,e,t,r),this;if(h(e)){var n=e;return this.filter(function(e,t){return!t.dir&&n.test(e)})}var i=this.files[this.root+e];return i&&!i.dir?i:null},folder:function(r){if(!r)return this;if(h(r))return this.filter(function(e,t){return t.dir&&r.test(e)});var e=this.root+r,t=b.call(this,e),n=this.clone();return n.root=t.name,n},remove:function(r){r=this.root+r;var e=this.files[r];if(e||("/"!==r.slice(-1)&&(r+="/"),e=this.files[r]),e&&!e.dir)delete this.files[r];else for(var t=this.filter(function(e,t){return t.name.slice(0,r.length)===r}),n=0;n<t.length;n++)delete this.files[t[n].name];return this},generate:function(){throw new Error("This method has been removed in JSZip 3.0, please check the upgrade guide.")},generateInternalStream:function(e){var t,r={};try{if((r=u.extend(e||{},{streamFiles:!1,compression:"STORE",compressionOptions:null,type:"",platform:"DOS",comment:null,mimeType:"application/zip",encodeFileName:i.utf8encode})).type=r.type.toLowerCase(),r.compression=r.compression.toUpperCase(),"binarystring"===r.type&&(r.type="string"),!r.type)throw new Error("No output type specified.");u.checkSupport(r.type),"darwin"!==r.platform&&"freebsd"!==r.platform&&"linux"!==r.platform&&"sunos"!==r.platform||(r.platform="UNIX"),"win32"===r.platform&&(r.platform="DOS");var n=r.comment||this.comment||"";t=o.generateWorker(this,r,n)}catch(e){(t=new l("error")).error(e)}return new a(t,r.type||"string",r.mimeType)},generateAsync:function(e,t){return this.generateInternalStream(e).accumulate(t)},generateNodeStream:function(e,t){return(e=e||{}).type||(e.type="nodebuffer"),this.generateInternalStream(e).toNodejsStream(t)}};t.exports=n},{"./compressedObject":2,"./defaults":5,"./generate":9,"./nodejs/NodejsStreamInputAdapter":12,"./nodejsUtils":14,"./stream/GenericWorker":28,"./stream/StreamHelper":29,"./utf8":31,"./utils":32,"./zipObject":35}],16:[function(e,t,r){"use strict";t.exports=e("stream")},{stream:void 0}],17:[function(e,t,r){"use strict";var n=e("./DataReader");function i(e){n.call(this,e);for(var t=0;t<this.data.length;t++)e[t]=255&e[t]}e("../utils").inherits(i,n),i.prototype.byteAt=function(e){return this.data[this.zero+e]},i.prototype.lastIndexOfSignature=function(e){for(var t=e.charCodeAt(0),r=e.charCodeAt(1),n=e.charCodeAt(2),i=e.charCodeAt(3),s=this.length-4;0<=s;--s)if(this.data[s]===t&&this.data[s+1]===r&&this.data[s+2]===n&&this.data[s+3]===i)return s-this.zero;return-1},i.prototype.readAndCheckSignature=function(e){var t=e.charCodeAt(0),r=e.charCodeAt(1),n=e.charCodeAt(2),i=e.charCodeAt(3),s=this.readData(4);return t===s[0]&&r===s[1]&&n===s[2]&&i===s[3]},i.prototype.readData=function(e){if(this.checkOffset(e),0===e)return[];var t=this.data.slice(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./DataReader":18}],18:[function(e,t,r){"use strict";var n=e("../utils");function i(e){this.data=e,this.length=e.length,this.index=0,this.zero=0}i.prototype={checkOffset:function(e){this.checkIndex(this.index+e)},checkIndex:function(e){if(this.length<this.zero+e||e<0)throw new Error("End of data reached (data length = "+this.length+", asked index = "+e+"). Corrupted zip ?")},setIndex:function(e){this.checkIndex(e),this.index=e},skip:function(e){this.setIndex(this.index+e)},byteAt:function(){},readInt:function(e){var t,r=0;for(this.checkOffset(e),t=this.index+e-1;t>=this.index;t--)r=(r<<8)+this.byteAt(t);return this.index+=e,r},readString:function(e){return n.transformTo("string",this.readData(e))},readData:function(){},lastIndexOfSignature:function(){},readAndCheckSignature:function(){},readDate:function(){var e=this.readInt(4);return new Date(Date.UTC(1980+(e>>25&127),(e>>21&15)-1,e>>16&31,e>>11&31,e>>5&63,(31&e)<<1))}},t.exports=i},{"../utils":32}],19:[function(e,t,r){"use strict";var n=e("./Uint8ArrayReader");function i(e){n.call(this,e)}e("../utils").inherits(i,n),i.prototype.readData=function(e){this.checkOffset(e);var t=this.data.slice(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./Uint8ArrayReader":21}],20:[function(e,t,r){"use strict";var n=e("./DataReader");function i(e){n.call(this,e)}e("../utils").inherits(i,n),i.prototype.byteAt=function(e){return this.data.charCodeAt(this.zero+e)},i.prototype.lastIndexOfSignature=function(e){return this.data.lastIndexOf(e)-this.zero},i.prototype.readAndCheckSignature=function(e){return e===this.readData(4)},i.prototype.readData=function(e){this.checkOffset(e);var t=this.data.slice(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./DataReader":18}],21:[function(e,t,r){"use strict";var n=e("./ArrayReader");function i(e){n.call(this,e)}e("../utils").inherits(i,n),i.prototype.readData=function(e){if(this.checkOffset(e),0===e)return new Uint8Array(0);var t=this.data.subarray(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./ArrayReader":17}],22:[function(e,t,r){"use strict";var n=e("../utils"),i=e("../support"),s=e("./ArrayReader"),a=e("./StringReader"),o=e("./NodeBufferReader"),h=e("./Uint8ArrayReader");t.exports=function(e){var t=n.getTypeOf(e);return n.checkSupport(t),"string"!==t||i.uint8array?"nodebuffer"===t?new o(e):i.uint8array?new h(n.transformTo("uint8array",e)):new s(n.transformTo("array",e)):new a(e)}},{"../support":30,"../utils":32,"./ArrayReader":17,"./NodeBufferReader":19,"./StringReader":20,"./Uint8ArrayReader":21}],23:[function(e,t,r){"use strict";r.LOCAL_FILE_HEADER="PK",r.CENTRAL_FILE_HEADER="PK",r.CENTRAL_DIRECTORY_END="PK",r.ZIP64_CENTRAL_DIRECTORY_LOCATOR="PK",r.ZIP64_CENTRAL_DIRECTORY_END="PK",r.DATA_DESCRIPTOR="PK\b"},{}],24:[function(e,t,r){"use strict";var n=e("./GenericWorker"),i=e("../utils");function s(e){n.call(this,"ConvertWorker to "+e),this.destType=e}i.inherits(s,n),s.prototype.processChunk=function(e){this.push({data:i.transformTo(this.destType,e.data),meta:e.meta})},t.exports=s},{"../utils":32,"./GenericWorker":28}],25:[function(e,t,r){"use strict";var n=e("./GenericWorker"),i=e("../crc32");function s(){n.call(this,"Crc32Probe"),this.withStreamInfo("crc32",0)}e("../utils").inherits(s,n),s.prototype.processChunk=function(e){this.streamInfo.crc32=i(e.data,this.streamInfo.crc32||0),this.push(e)},t.exports=s},{"../crc32":4,"../utils":32,"./GenericWorker":28}],26:[function(e,t,r){"use strict";var n=e("../utils"),i=e("./GenericWorker");function s(e){i.call(this,"DataLengthProbe for "+e),this.propName=e,this.withStreamInfo(e,0)}n.inherits(s,i),s.prototype.processChunk=function(e){if(e){var t=this.streamInfo[this.propName]||0;this.streamInfo[this.propName]=t+e.data.length}i.prototype.processChunk.call(this,e)},t.exports=s},{"../utils":32,"./GenericWorker":28}],27:[function(e,t,r){"use strict";var n=e("../utils"),i=e("./GenericWorker");function s(e){i.call(this,"DataWorker");var t=this;this.dataIsReady=!1,this.index=0,this.max=0,this.data=null,this.type="",this._tickScheduled=!1,e.then(function(e){t.dataIsReady=!0,t.data=e,t.max=e&&e.length||0,t.type=n.getTypeOf(e),t.isPaused||t._tickAndRepeat()},function(e){t.error(e)})}n.inherits(s,i),s.prototype.cleanUp=function(){i.prototype.cleanUp.call(this),this.data=null},s.prototype.resume=function(){return!!i.prototype.resume.call(this)&&(!this._tickScheduled&&this.dataIsReady&&(this._tickScheduled=!0,n.delay(this._tickAndRepeat,[],this)),!0)},s.prototype._tickAndRepeat=function(){this._tickScheduled=!1,this.isPaused||this.isFinished||(this._tick(),this.isFinished||(n.delay(this._tickAndRepeat,[],this),this._tickScheduled=!0))},s.prototype._tick=function(){if(this.isPaused||this.isFinished)return!1;var e=null,t=Math.min(this.max,this.index+16384);if(this.index>=this.max)return this.end();switch(this.type){case"string":e=this.data.substring(this.index,t);break;case"uint8array":e=this.data.subarray(this.index,t);break;case"array":case"nodebuffer":e=this.data.slice(this.index,t)}return this.index=t,this.push({data:e,meta:{percent:this.max?this.index/this.max*100:0}})},t.exports=s},{"../utils":32,"./GenericWorker":28}],28:[function(e,t,r){"use strict";function n(e){this.name=e||"default",this.streamInfo={},this.generatedError=null,this.extraStreamInfo={},this.isPaused=!0,this.isFinished=!1,this.isLocked=!1,this._listeners={data:[],end:[],error:[]},this.previous=null}n.prototype={push:function(e){this.emit("data",e)},end:function(){if(this.isFinished)return!1;this.flush();try{this.emit("end"),this.cleanUp(),this.isFinished=!0}catch(e){this.emit("error",e)}return!0},error:function(e){return!this.isFinished&&(this.isPaused?this.generatedError=e:(this.isFinished=!0,this.emit("error",e),this.previous&&this.previous.error(e),this.cleanUp()),!0)},on:function(e,t){return this._listeners[e].push(t),this},cleanUp:function(){this.streamInfo=this.generatedError=this.extraStreamInfo=null,this._listeners=[]},emit:function(e,t){if(this._listeners[e])for(var r=0;r<this._listeners[e].length;r++)this._listeners[e][r].call(this,t)},pipe:function(e){return e.registerPrevious(this)},registerPrevious:function(e){if(this.isLocked)throw new Error("The stream '"+this+"' has already been used.");this.streamInfo=e.streamInfo,this.mergeStreamInfo(),this.previous=e;var t=this;return e.on("data",function(e){t.processChunk(e)}),e.on("end",function(){t.end()}),e.on("error",function(e){t.error(e)}),this},pause:function(){return!this.isPaused&&!this.isFinished&&(this.isPaused=!0,this.previous&&this.previous.pause(),!0)},resume:function(){if(!this.isPaused||this.isFinished)return!1;var e=this.isPaused=!1;return this.generatedError&&(this.error(this.generatedError),e=!0),this.previous&&this.previous.resume(),!e},flush:function(){},processChunk:function(e){this.push(e)},withStreamInfo:function(e,t){return this.extraStreamInfo[e]=t,this.mergeStreamInfo(),this},mergeStreamInfo:function(){for(var e in this.extraStreamInfo)Object.prototype.hasOwnProperty.call(this.extraStreamInfo,e)&&(this.streamInfo[e]=this.extraStreamInfo[e])},lock:function(){if(this.isLocked)throw new Error("The stream '"+this+"' has already been used.");this.isLocked=!0,this.previous&&this.previous.lock()},toString:function(){var e="Worker "+this.name;return this.previous?this.previous+" -> "+e:e}},t.exports=n},{}],29:[function(e,t,r){"use strict";var h=e("../utils"),i=e("./ConvertWorker"),s=e("./GenericWorker"),u=e("../base64"),n=e("../support"),a=e("../external"),o=null;if(n.nodestream)try{o=e("../nodejs/NodejsStreamOutputAdapter")}catch(e){}function l(e,o){return new a.Promise(function(t,r){var n=[],i=e._internalType,s=e._outputType,a=e._mimeType;e.on("data",function(e,t){n.push(e),o&&o(t)}).on("error",function(e){n=[],r(e)}).on("end",function(){try{var e=function(e,t,r){switch(e){case"blob":return h.newBlob(h.transformTo("arraybuffer",t),r);case"base64":return u.encode(t);default:return h.transformTo(e,t)}}(s,function(e,t){var r,n=0,i=null,s=0;for(r=0;r<t.length;r++)s+=t[r].length;switch(e){case"string":return t.join("");case"array":return Array.prototype.concat.apply([],t);case"uint8array":for(i=new Uint8Array(s),r=0;r<t.length;r++)i.set(t[r],n),n+=t[r].length;return i;case"nodebuffer":return Buffer.concat(t);default:throw new Error("concat : unsupported type '"+e+"'")}}(i,n),a);t(e)}catch(e){r(e)}n=[]}).resume()})}function f(e,t,r){var n=t;switch(t){case"blob":case"arraybuffer":n="uint8array";break;case"base64":n="string"}try{this._internalType=n,this._outputType=t,this._mimeType=r,h.checkSupport(n),this._worker=e.pipe(new i(n)),e.lock()}catch(e){this._worker=new s("error"),this._worker.error(e)}}f.prototype={accumulate:function(e){return l(this,e)},on:function(e,t){var r=this;return"data"===e?this._worker.on(e,function(e){t.call(r,e.data,e.meta)}):this._worker.on(e,function(){h.delay(t,arguments,r)}),this},resume:function(){return h.delay(this._worker.resume,[],this._worker),this},pause:function(){return this._worker.pause(),this},toNodejsStream:function(e){if(h.checkSupport("nodestream"),"nodebuffer"!==this._outputType)throw new Error(this._outputType+" is not supported by this method");return new o(this,{objectMode:"nodebuffer"!==this._outputType},e)}},t.exports=f},{"../base64":1,"../external":6,"../nodejs/NodejsStreamOutputAdapter":13,"../support":30,"../utils":32,"./ConvertWorker":24,"./GenericWorker":28}],30:[function(e,t,r){"use strict";if(r.base64=!0,r.array=!0,r.string=!0,r.arraybuffer="undefined"!=typeof ArrayBuffer&&"undefined"!=typeof Uint8Array,r.nodebuffer="undefined"!=typeof Buffer,r.uint8array="undefined"!=typeof Uint8Array,"undefined"==typeof ArrayBuffer)r.blob=!1;else{var n=new ArrayBuffer(0);try{r.blob=0===new Blob([n],{type:"application/zip"}).size}catch(e){try{var i=new(self.BlobBuilder||self.WebKitBlobBuilder||self.MozBlobBuilder||self.MSBlobBuilder);i.append(n),r.blob=0===i.getBlob("application/zip").size}catch(e){r.blob=!1}}}try{r.nodestream=!!e("readable-stream").Readable}catch(e){r.nodestream=!1}},{"readable-stream":16}],31:[function(e,t,s){"use strict";for(var o=e("./utils"),h=e("./support"),r=e("./nodejsUtils"),n=e("./stream/GenericWorker"),u=new Array(256),i=0;i<256;i++)u[i]=252<=i?6:248<=i?5:240<=i?4:224<=i?3:192<=i?2:1;u[254]=u[254]=1;function a(){n.call(this,"utf-8 decode"),this.leftOver=null}function l(){n.call(this,"utf-8 encode")}s.utf8encode=function(e){return h.nodebuffer?r.newBufferFrom(e,"utf-8"):function(e){var t,r,n,i,s,a=e.length,o=0;for(i=0;i<a;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),o+=r<128?1:r<2048?2:r<65536?3:4;for(t=h.uint8array?new Uint8Array(o):new Array(o),i=s=0;s<o;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),r<128?t[s++]=r:(r<2048?t[s++]=192|r>>>6:(r<65536?t[s++]=224|r>>>12:(t[s++]=240|r>>>18,t[s++]=128|r>>>12&63),t[s++]=128|r>>>6&63),t[s++]=128|63&r);return t}(e)},s.utf8decode=function(e){return h.nodebuffer?o.transformTo("nodebuffer",e).toString("utf-8"):function(e){var t,r,n,i,s=e.length,a=new Array(2*s);for(t=r=0;t<s;)if((n=e[t++])<128)a[r++]=n;else if(4<(i=u[n]))a[r++]=65533,t+=i-1;else{for(n&=2===i?31:3===i?15:7;1<i&&t<s;)n=n<<6|63&e[t++],i--;1<i?a[r++]=65533:n<65536?a[r++]=n:(n-=65536,a[r++]=55296|n>>10&1023,a[r++]=56320|1023&n)}return a.length!==r&&(a.subarray?a=a.subarray(0,r):a.length=r),o.applyFromCharCode(a)}(e=o.transformTo(h.uint8array?"uint8array":"array",e))},o.inherits(a,n),a.prototype.processChunk=function(e){var t=o.transformTo(h.uint8array?"uint8array":"array",e.data);if(this.leftOver&&this.leftOver.length){if(h.uint8array){var r=t;(t=new Uint8Array(r.length+this.leftOver.length)).set(this.leftOver,0),t.set(r,this.leftOver.length)}else t=this.leftOver.concat(t);this.leftOver=null}var n=function(e,t){var r;for((t=t||e.length)>e.length&&(t=e.length),r=t-1;0<=r&&128==(192&e[r]);)r--;return r<0?t:0===r?t:r+u[e[r]]>t?r:t}(t),i=t;n!==t.length&&(h.uint8array?(i=t.subarray(0,n),this.leftOver=t.subarray(n,t.length)):(i=t.slice(0,n),this.leftOver=t.slice(n,t.length))),this.push({data:s.utf8decode(i),meta:e.meta})},a.prototype.flush=function(){this.leftOver&&this.leftOver.length&&(this.push({data:s.utf8decode(this.leftOver),meta:{}}),this.leftOver=null)},s.Utf8DecodeWorker=a,o.inherits(l,n),l.prototype.processChunk=function(e){this.push({data:s.utf8encode(e.data),meta:e.meta})},s.Utf8EncodeWorker=l},{"./nodejsUtils":14,"./stream/GenericWorker":28,"./support":30,"./utils":32}],32:[function(e,t,a){"use strict";var o=e("./support"),h=e("./base64"),r=e("./nodejsUtils"),u=e("./external");function n(e){return e}function l(e,t){for(var r=0;r<e.length;++r)t[r]=255&e.charCodeAt(r);return t}e("setimmediate"),a.newBlob=function(t,r){a.checkSupport("blob");try{return new Blob([t],{type:r})}catch(e){try{var n=new(self.BlobBuilder||self.WebKitBlobBuilder||self.MozBlobBuilder||self.MSBlobBuilder);return n.append(t),n.getBlob(r)}catch(e){throw new Error("Bug : can't construct the Blob.")}}};var i={stringifyByChunk:function(e,t,r){var n=[],i=0,s=e.length;if(s<=r)return String.fromCharCode.apply(null,e);for(;i<s;)"array"===t||"nodebuffer"===t?n.push(String.fromCharCode.apply(null,e.slice(i,Math.min(i+r,s)))):n.push(String.fromCharCode.apply(null,e.subarray(i,Math.min(i+r,s)))),i+=r;return n.join("")},stringifyByChar:function(e){for(var t="",r=0;r<e.length;r++)t+=String.fromCharCode(e[r]);return t},applyCanBeUsed:{uint8array:function(){try{return o.uint8array&&1===String.fromCharCode.apply(null,new Uint8Array(1)).length}catch(e){return!1}}(),nodebuffer:function(){try{return o.nodebuffer&&1===String.fromCharCode.apply(null,r.allocBuffer(1)).length}catch(e){return!1}}()}};function s(e){var t=65536,r=a.getTypeOf(e),n=!0;if("uint8array"===r?n=i.applyCanBeUsed.uint8array:"nodebuffer"===r&&(n=i.applyCanBeUsed.nodebuffer),n)for(;1<t;)try{return i.stringifyByChunk(e,r,t)}catch(e){t=Math.floor(t/2)}return i.stringifyByChar(e)}function f(e,t){for(var r=0;r<e.length;r++)t[r]=e[r];return t}a.applyFromCharCode=s;var c={};c.string={string:n,array:function(e){return l(e,new Array(e.length))},arraybuffer:function(e){return c.string.uint8array(e).buffer},uint8array:function(e){return l(e,new Uint8Array(e.length))},nodebuffer:function(e){return l(e,r.allocBuffer(e.length))}},c.array={string:s,array:n,arraybuffer:function(e){return new Uint8Array(e).buffer},uint8array:function(e){return new Uint8Array(e)},nodebuffer:function(e){return r.newBufferFrom(e)}},c.arraybuffer={string:function(e){return s(new Uint8Array(e))},array:function(e){return f(new Uint8Array(e),new Array(e.byteLength))},arraybuffer:n,uint8array:function(e){return new Uint8Array(e)},nodebuffer:function(e){return r.newBufferFrom(new Uint8Array(e))}},c.uint8array={string:s,array:function(e){return f(e,new Array(e.length))},arraybuffer:function(e){return e.buffer},uint8array:n,nodebuffer:function(e){return r.newBufferFrom(e)}},c.nodebuffer={string:s,array:function(e){return f(e,new Array(e.length))},arraybuffer:function(e){return c.nodebuffer.uint8array(e).buffer},uint8array:function(e){return f(e,new Uint8Array(e.length))},nodebuffer:n},a.transformTo=function(e,t){if(t=t||"",!e)return t;a.checkSupport(e);var r=a.getTypeOf(t);return c[r][e](t)},a.resolve=function(e){for(var t=e.split("/"),r=[],n=0;n<t.length;n++){var i=t[n];"."===i||""===i&&0!==n&&n!==t.length-1||(".."===i?r.pop():r.push(i))}return r.join("/")},a.getTypeOf=function(e){return"string"==typeof e?"string":"[object Array]"===Object.prototype.toString.call(e)?"array":o.nodebuffer&&r.isBuffer(e)?"nodebuffer":o.uint8array&&e instanceof Uint8Array?"uint8array":o.arraybuffer&&e instanceof ArrayBuffer?"arraybuffer":void 0},a.checkSupport=function(e){if(!o[e.toLowerCase()])throw new Error(e+" is not supported by this platform")},a.MAX_VALUE_16BITS=65535,a.MAX_VALUE_32BITS=-1,a.pretty=function(e){var t,r,n="";for(r=0;r<(e||"").length;r++)n+="\\x"+((t=e.charCodeAt(r))<16?"0":"")+t.toString(16).toUpperCase();return n},a.delay=function(e,t,r){setImmediate(function(){e.apply(r||null,t||[])})},a.inherits=function(e,t){function r(){}r.prototype=t.prototype,e.prototype=new r},a.extend=function(){var e,t,r={};for(e=0;e<arguments.length;e++)for(t in arguments[e])Object.prototype.hasOwnProperty.call(arguments[e],t)&&void 0===r[t]&&(r[t]=arguments[e][t]);return r},a.prepareContent=function(r,e,n,i,s){return u.Promise.resolve(e).then(function(n){return o.blob&&(n instanceof Blob||-1!==["[object File]","[object Blob]"].indexOf(Object.prototype.toString.call(n)))&&"undefined"!=typeof FileReader?new u.Promise(function(t,r){var e=new FileReader;e.onload=function(e){t(e.target.result)},e.onerror=function(e){r(e.target.error)},e.readAsArrayBuffer(n)}):n}).then(function(e){var t=a.getTypeOf(e);return t?("arraybuffer"===t?e=a.transformTo("uint8array",e):"string"===t&&(s?e=h.decode(e):n&&!0!==i&&(e=function(e){return l(e,o.uint8array?new Uint8Array(e.length):new Array(e.length))}(e))),e):u.Promise.reject(new Error("Can't read the data of '"+r+"'. Is it in a supported JavaScript type (String, Blob, ArrayBuffer, etc) ?"))})}},{"./base64":1,"./external":6,"./nodejsUtils":14,"./support":30,setimmediate:54}],33:[function(e,t,r){"use strict";var n=e("./reader/readerFor"),i=e("./utils"),s=e("./signature"),a=e("./zipEntry"),o=e("./support");function h(e){this.files=[],this.loadOptions=e}h.prototype={checkSignature:function(e){if(!this.reader.readAndCheckSignature(e)){this.reader.index-=4;var t=this.reader.readString(4);throw new Error("Corrupted zip or bug: unexpected signature ("+i.pretty(t)+", expected "+i.pretty(e)+")")}},isSignature:function(e,t){var r=this.reader.index;this.reader.setIndex(e);var n=this.reader.readString(4)===t;return this.reader.setIndex(r),n},readBlockEndOfCentral:function(){this.diskNumber=this.reader.readInt(2),this.diskWithCentralDirStart=this.reader.readInt(2),this.centralDirRecordsOnThisDisk=this.reader.readInt(2),this.centralDirRecords=this.reader.readInt(2),this.centralDirSize=this.reader.readInt(4),this.centralDirOffset=this.reader.readInt(4),this.zipCommentLength=this.reader.readInt(2);var e=this.reader.readData(this.zipCommentLength),t=o.uint8array?"uint8array":"array",r=i.transformTo(t,e);this.zipComment=this.loadOptions.decodeFileName(r)},readBlockZip64EndOfCentral:function(){this.zip64EndOfCentralSize=this.reader.readInt(8),this.reader.skip(4),this.diskNumber=this.reader.readInt(4),this.diskWithCentralDirStart=this.reader.readInt(4),this.centralDirRecordsOnThisDisk=this.reader.readInt(8),this.centralDirRecords=this.reader.readInt(8),this.centralDirSize=this.reader.readInt(8),this.centralDirOffset=this.reader.readInt(8),this.zip64ExtensibleData={};for(var e,t,r,n=this.zip64EndOfCentralSize-44;0<n;)e=this.reader.readInt(2),t=this.reader.readInt(4),r=this.reader.readData(t),this.zip64ExtensibleData[e]={id:e,length:t,value:r}},readBlockZip64EndOfCentralLocator:function(){if(this.diskWithZip64CentralDirStart=this.reader.readInt(4),this.relativeOffsetEndOfZip64CentralDir=this.reader.readInt(8),this.disksCount=this.reader.readInt(4),1<this.disksCount)throw new Error("Multi-volumes zip are not supported")},readLocalFiles:function(){var e,t;for(e=0;e<this.files.length;e++)t=this.files[e],this.reader.setIndex(t.localHeaderOffset),this.checkSignature(s.LOCAL_FILE_HEADER),t.readLocalPart(this.reader),t.handleUTF8(),t.processAttributes()},readCentralDir:function(){var e;for(this.reader.setIndex(this.centralDirOffset);this.reader.readAndCheckSignature(s.CENTRAL_FILE_HEADER);)(e=new a({zip64:this.zip64},this.loadOptions)).readCentralPart(this.reader),this.files.push(e);if(this.centralDirRecords!==this.files.length&&0!==this.centralDirRecords&&0===this.files.length)throw new Error("Corrupted zip or bug: expected "+this.centralDirRecords+" records in central dir, got "+this.files.length)},readEndOfCentral:function(){var e=this.reader.lastIndexOfSignature(s.CENTRAL_DIRECTORY_END);if(e<0)throw!this.isSignature(0,s.LOCAL_FILE_HEADER)?new Error("Can't find end of central directory : is this a zip file ? If it is, see https://stuk.github.io/jszip/documentation/howto/read_zip.html"):new Error("Corrupted zip: can't find end of central directory");this.reader.setIndex(e);var t=e;if(this.checkSignature(s.CENTRAL_DIRECTORY_END),this.readBlockEndOfCentral(),this.diskNumber===i.MAX_VALUE_16BITS||this.diskWithCentralDirStart===i.MAX_VALUE_16BITS||this.centralDirRecordsOnThisDisk===i.MAX_VALUE_16BITS||this.centralDirRecords===i.MAX_VALUE_16BITS||this.centralDirSize===i.MAX_VALUE_32BITS||this.centralDirOffset===i.MAX_VALUE_32BITS){if(this.zip64=!0,(e=this.reader.lastIndexOfSignature(s.ZIP64_CENTRAL_DIRECTORY_LOCATOR))<0)throw new Error("Corrupted zip: can't find the ZIP64 end of central directory locator");if(this.reader.setIndex(e),this.checkSignature(s.ZIP64_CENTRAL_DIRECTORY_LOCATOR),this.readBlockZip64EndOfCentralLocator(),!this.isSignature(this.relativeOffsetEndOfZip64CentralDir,s.ZIP64_CENTRAL_DIRECTORY_END)&&(this.relativeOffsetEndOfZip64CentralDir=this.reader.lastIndexOfSignature(s.ZIP64_CENTRAL_DIRECTORY_END),this.relativeOffsetEndOfZip64CentralDir<0))throw new Error("Corrupted zip: can't find the ZIP64 end of central directory");this.reader.setIndex(this.relativeOffsetEndOfZip64CentralDir),this.checkSignature(s.ZIP64_CENTRAL_DIRECTORY_END),this.readBlockZip64EndOfCentral()}var r=this.centralDirOffset+this.centralDirSize;this.zip64&&(r+=20,r+=12+this.zip64EndOfCentralSize);var n=t-r;if(0<n)this.isSignature(t,s.CENTRAL_FILE_HEADER)||(this.reader.zero=n);else if(n<0)throw new Error("Corrupted zip: missing "+Math.abs(n)+" bytes.")},prepareReader:function(e){this.reader=n(e)},load:function(e){this.prepareReader(e),this.readEndOfCentral(),this.readCentralDir(),this.readLocalFiles()}},t.exports=h},{"./reader/readerFor":22,"./signature":23,"./support":30,"./utils":32,"./zipEntry":34}],34:[function(e,t,r){"use strict";var n=e("./reader/readerFor"),s=e("./utils"),i=e("./compressedObject"),a=e("./crc32"),o=e("./utf8"),h=e("./compressions"),u=e("./support");function l(e,t){this.options=e,this.loadOptions=t}l.prototype={isEncrypted:function(){return 1==(1&this.bitFlag)},useUTF8:function(){return 2048==(2048&this.bitFlag)},readLocalPart:function(e){var t,r;if(e.skip(22),this.fileNameLength=e.readInt(2),r=e.readInt(2),this.fileName=e.readData(this.fileNameLength),e.skip(r),-1===this.compressedSize||-1===this.uncompressedSize)throw new Error("Bug or corrupted zip : didn't get enough information from the central directory (compressedSize === -1 || uncompressedSize === -1)");if(null===(t=function(e){for(var t in h)if(Object.prototype.hasOwnProperty.call(h,t)&&h[t].magic===e)return h[t];return null}(this.compressionMethod)))throw new Error("Corrupted zip : compression "+s.pretty(this.compressionMethod)+" unknown (inner file : "+s.transformTo("string",this.fileName)+")");this.decompressed=new i(this.compressedSize,this.uncompressedSize,this.crc32,t,e.readData(this.compressedSize))},readCentralPart:function(e){this.versionMadeBy=e.readInt(2),e.skip(2),this.bitFlag=e.readInt(2),this.compressionMethod=e.readString(2),this.date=e.readDate(),this.crc32=e.readInt(4),this.compressedSize=e.readInt(4),this.uncompressedSize=e.readInt(4);var t=e.readInt(2);if(this.extraFieldsLength=e.readInt(2),this.fileCommentLength=e.readInt(2),this.diskNumberStart=e.readInt(2),this.internalFileAttributes=e.readInt(2),this.externalFileAttributes=e.readInt(4),this.localHeaderOffset=e.readInt(4),this.isEncrypted())throw new Error("Encrypted zip are not supported");e.skip(t),this.readExtraFields(e),this.parseZIP64ExtraField(e),this.fileComment=e.readData(this.fileCommentLength)},processAttributes:function(){this.unixPermissions=null,this.dosPermissions=null;var e=this.versionMadeBy>>8;this.dir=!!(16&this.externalFileAttributes),0==e&&(this.dosPermissions=63&this.externalFileAttributes),3==e&&(this.unixPermissions=this.externalFileAttributes>>16&65535),this.dir||"/"!==this.fileNameStr.slice(-1)||(this.dir=!0)},parseZIP64ExtraField:function(){if(this.extraFields[1]){var e=n(this.extraFields[1].value);this.uncompressedSize===s.MAX_VALUE_32BITS&&(this.uncompressedSize=e.readInt(8)),this.compressedSize===s.MAX_VALUE_32BITS&&(this.compressedSize=e.readInt(8)),this.localHeaderOffset===s.MAX_VALUE_32BITS&&(this.localHeaderOffset=e.readInt(8)),this.diskNumberStart===s.MAX_VALUE_32BITS&&(this.diskNumberStart=e.readInt(4))}},readExtraFields:function(e){var t,r,n,i=e.index+this.extraFieldsLength;for(this.extraFields||(this.extraFields={});e.index+4<i;)t=e.readInt(2),r=e.readInt(2),n=e.readData(r),this.extraFields[t]={id:t,length:r,value:n};e.setIndex(i)},handleUTF8:function(){var e=u.uint8array?"uint8array":"array";if(this.useUTF8())this.fileNameStr=o.utf8decode(this.fileName),this.fileCommentStr=o.utf8decode(this.fileComment);else{var t=this.findExtraFieldUnicodePath();if(null!==t)this.fileNameStr=t;else{var r=s.transformTo(e,this.fileName);this.fileNameStr=this.loadOptions.decodeFileName(r)}var n=this.findExtraFieldUnicodeComment();if(null!==n)this.fileCommentStr=n;else{var i=s.transformTo(e,this.fileComment);this.fileCommentStr=this.loadOptions.decodeFileName(i)}}},findExtraFieldUnicodePath:function(){var e=this.extraFields[28789];if(e){var t=n(e.value);return 1!==t.readInt(1)?null:a(this.fileName)!==t.readInt(4)?null:o.utf8decode(t.readData(e.length-5))}return null},findExtraFieldUnicodeComment:function(){var e=this.extraFields[25461];if(e){var t=n(e.value);return 1!==t.readInt(1)?null:a(this.fileComment)!==t.readInt(4)?null:o.utf8decode(t.readData(e.length-5))}return null}},t.exports=l},{"./compressedObject":2,"./compressions":3,"./crc32":4,"./reader/readerFor":22,"./support":30,"./utf8":31,"./utils":32}],35:[function(e,t,r){"use strict";function n(e,t,r){this.name=e,this.dir=r.dir,this.date=r.date,this.comment=r.comment,this.unixPermissions=r.unixPermissions,this.dosPermissions=r.dosPermissions,this._data=t,this._dataBinary=r.binary,this.options={compression:r.compression,compressionOptions:r.compressionOptions}}var s=e("./stream/StreamHelper"),i=e("./stream/DataWorker"),a=e("./utf8"),o=e("./compressedObject"),h=e("./stream/GenericWorker");n.prototype={internalStream:function(e){var t=null,r="string";try{if(!e)throw new Error("No output type specified.");var n="string"===(r=e.toLowerCase())||"text"===r;"binarystring"!==r&&"text"!==r||(r="string"),t=this._decompressWorker();var i=!this._dataBinary;i&&!n&&(t=t.pipe(new a.Utf8EncodeWorker)),!i&&n&&(t=t.pipe(new a.Utf8DecodeWorker))}catch(e){(t=new h("error")).error(e)}return new s(t,r,"")},async:function(e,t){return this.internalStream(e).accumulate(t)},nodeStream:function(e,t){return this.internalStream(e||"nodebuffer").toNodejsStream(t)},_compressWorker:function(e,t){if(this._data instanceof o&&this._data.compression.magic===e.magic)return this._data.getCompressedWorker();var r=this._decompressWorker();return this._dataBinary||(r=r.pipe(new a.Utf8EncodeWorker)),o.createWorkerFrom(r,e,t)},_decompressWorker:function(){return this._data instanceof o?this._data.getContentWorker():this._data instanceof h?this._data:new i(this._data)}};for(var u=["asText","asBinary","asNodeBuffer","asUint8Array","asArrayBuffer"],l=function(){throw new Error("This method has been removed in JSZip 3.0, please check the upgrade guide.")},f=0;f<u.length;f++)n.prototype[u[f]]=l;t.exports=n},{"./compressedObject":2,"./stream/DataWorker":27,"./stream/GenericWorker":28,"./stream/StreamHelper":29,"./utf8":31}],36:[function(e,l,t){(function(t){"use strict";var r,n,e=t.MutationObserver||t.WebKitMutationObserver;if(e){var i=0,s=new e(u),a=t.document.createTextNode("");s.observe(a,{characterData:!0}),r=function(){a.data=i=++i%2}}else if(t.setImmediate||void 0===t.MessageChannel)r="document"in t&&"onreadystatechange"in t.document.createElement("script")?function(){var e=t.document.createElement("script");e.onreadystatechange=function(){u(),e.onreadystatechange=null,e.parentNode.removeChild(e),e=null},t.document.documentElement.appendChild(e)}:function(){setTimeout(u,0)};else{var o=new t.MessageChannel;o.port1.onmessage=u,r=function(){o.port2.postMessage(0)}}var h=[];function u(){var e,t;n=!0;for(var r=h.length;r;){for(t=h,h=[],e=-1;++e<r;)t[e]();r=h.length}n=!1}l.exports=function(e){1!==h.push(e)||n||r()}}).call(this,"undefined"!=typeof global?global:"undefined"!=typeof self?self:"undefined"!=typeof window?window:{})},{}],37:[function(e,t,r){"use strict";var i=e("immediate");function u(){}var l={},s=["REJECTED"],a=["FULFILLED"],n=["PENDING"];function o(e){if("function"!=typeof e)throw new TypeError("resolver must be a function");this.state=n,this.queue=[],this.outcome=void 0,e!==u&&d(this,e)}function h(e,t,r){this.promise=e,"function"==typeof t&&(this.onFulfilled=t,this.callFulfilled=this.otherCallFulfilled),"function"==typeof r&&(this.onRejected=r,this.callRejected=this.otherCallRejected)}function f(t,r,n){i(function(){var e;try{e=r(n)}catch(e){return l.reject(t,e)}e===t?l.reject(t,new TypeError("Cannot resolve promise with itself")):l.resolve(t,e)})}function c(e){var t=e&&e.then;if(e&&("object"==typeof e||"function"==typeof e)&&"function"==typeof t)return function(){t.apply(e,arguments)}}function d(t,e){var r=!1;function n(e){r||(r=!0,l.reject(t,e))}function i(e){r||(r=!0,l.resolve(t,e))}var s=p(function(){e(i,n)});"error"===s.status&&n(s.value)}function p(e,t){var r={};try{r.value=e(t),r.status="success"}catch(e){r.status="error",r.value=e}return r}(t.exports=o).prototype.finally=function(t){if("function"!=typeof t)return this;var r=this.constructor;return this.then(function(e){return r.resolve(t()).then(function(){return e})},function(e){return r.resolve(t()).then(function(){throw e})})},o.prototype.catch=function(e){return this.then(null,e)},o.prototype.then=function(e,t){if("function"!=typeof e&&this.state===a||"function"!=typeof t&&this.state===s)return this;var r=new this.constructor(u);this.state!==n?f(r,this.state===a?e:t,this.outcome):this.queue.push(new h(r,e,t));return r},h.prototype.callFulfilled=function(e){l.resolve(this.promise,e)},h.prototype.otherCallFulfilled=function(e){f(this.promise,this.onFulfilled,e)},h.prototype.callRejected=function(e){l.reject(this.promise,e)},h.prototype.otherCallRejected=function(e){f(this.promise,this.onRejected,e)},l.resolve=function(e,t){var r=p(c,t);if("error"===r.status)return l.reject(e,r.value);var n=r.value;if(n)d(e,n);else{e.state=a,e.outcome=t;for(var i=-1,s=e.queue.length;++i<s;)e.queue[i].callFulfilled(t)}return e},l.reject=function(e,t){e.state=s,e.outcome=t;for(var r=-1,n=e.queue.length;++r<n;)e.queue[r].callRejected(t);return e},o.resolve=function(e){if(e instanceof this)return e;return l.resolve(new this(u),e)},o.reject=function(e){var t=new this(u);return l.reject(t,e)},o.all=function(e){var r=this;if("[object Array]"!==Object.prototype.toString.call(e))return this.reject(new TypeError("must be an array"));var n=e.length,i=!1;if(!n)return this.resolve([]);var s=new Array(n),a=0,t=-1,o=new this(u);for(;++t<n;)h(e[t],t);return o;function h(e,t){r.resolve(e).then(function(e){s[t]=e,++a!==n||i||(i=!0,l.resolve(o,s))},function(e){i||(i=!0,l.reject(o,e))})}},o.race=function(e){var t=this;if("[object Array]"!==Object.prototype.toString.call(e))return this.reject(new TypeError("must be an array"));var r=e.length,n=!1;if(!r)return this.resolve([]);var i=-1,s=new this(u);for(;++i<r;)a=e[i],t.resolve(a).then(function(e){n||(n=!0,l.resolve(s,e))},function(e){n||(n=!0,l.reject(s,e))});var a;return s}},{immediate:36}],38:[function(e,t,r){"use strict";var n={};(0,e("./lib/utils/common").assign)(n,e("./lib/deflate"),e("./lib/inflate"),e("./lib/zlib/constants")),t.exports=n},{"./lib/deflate":39,"./lib/inflate":40,"./lib/utils/common":41,"./lib/zlib/constants":44}],39:[function(e,t,r){"use strict";var a=e("./zlib/deflate"),o=e("./utils/common"),h=e("./utils/strings"),i=e("./zlib/messages"),s=e("./zlib/zstream"),u=Object.prototype.toString,l=0,f=-1,c=0,d=8;function p(e){if(!(this instanceof p))return new p(e);this.options=o.assign({level:f,method:d,chunkSize:16384,windowBits:15,memLevel:8,strategy:c,to:""},e||{});var t=this.options;t.raw&&0<t.windowBits?t.windowBits=-t.windowBits:t.gzip&&0<t.windowBits&&t.windowBits<16&&(t.windowBits+=16),this.err=0,this.msg="",this.ended=!1,this.chunks=[],this.strm=new s,this.strm.avail_out=0;var r=a.deflateInit2(this.strm,t.level,t.method,t.windowBits,t.memLevel,t.strategy);if(r!==l)throw new Error(i[r]);if(t.header&&a.deflateSetHeader(this.strm,t.header),t.dictionary){var n;if(n="string"==typeof t.dictionary?h.string2buf(t.dictionary):"[object ArrayBuffer]"===u.call(t.dictionary)?new Uint8Array(t.dictionary):t.dictionary,(r=a.deflateSetDictionary(this.strm,n))!==l)throw new Error(i[r]);this._dict_set=!0}}function n(e,t){var r=new p(t);if(r.push(e,!0),r.err)throw r.msg||i[r.err];return r.result}p.prototype.push=function(e,t){var r,n,i=this.strm,s=this.options.chunkSize;if(this.ended)return!1;n=t===~~t?t:!0===t?4:0,"string"==typeof e?i.input=h.string2buf(e):"[object ArrayBuffer]"===u.call(e)?i.input=new Uint8Array(e):i.input=e,i.next_in=0,i.avail_in=i.input.length;do{if(0===i.avail_out&&(i.output=new o.Buf8(s),i.next_out=0,i.avail_out=s),1!==(r=a.deflate(i,n))&&r!==l)return this.onEnd(r),!(this.ended=!0);0!==i.avail_out&&(0!==i.avail_in||4!==n&&2!==n)||("string"===this.options.to?this.onData(h.buf2binstring(o.shrinkBuf(i.output,i.next_out))):this.onData(o.shrinkBuf(i.output,i.next_out)))}while((0<i.avail_in||0===i.avail_out)&&1!==r);return 4===n?(r=a.deflateEnd(this.strm),this.onEnd(r),this.ended=!0,r===l):2!==n||(this.onEnd(l),!(i.avail_out=0))},p.prototype.onData=function(e){this.chunks.push(e)},p.prototype.onEnd=function(e){e===l&&("string"===this.options.to?this.result=this.chunks.join(""):this.result=o.flattenChunks(this.chunks)),this.chunks=[],this.err=e,this.msg=this.strm.msg},r.Deflate=p,r.deflate=n,r.deflateRaw=function(e,t){return(t=t||{}).raw=!0,n(e,t)},r.gzip=function(e,t){return(t=t||{}).gzip=!0,n(e,t)}},{"./utils/common":41,"./utils/strings":42,"./zlib/deflate":46,"./zlib/messages":51,"./zlib/zstream":53}],40:[function(e,t,r){"use strict";var c=e("./zlib/inflate"),d=e("./utils/common"),p=e("./utils/strings"),m=e("./zlib/constants"),n=e("./zlib/messages"),i=e("./zlib/zstream"),s=e("./zlib/gzheader"),_=Object.prototype.toString;function a(e){if(!(this instanceof a))return new a(e);this.options=d.assign({chunkSize:16384,windowBits:0,to:""},e||{});var t=this.options;t.raw&&0<=t.windowBits&&t.windowBits<16&&(t.windowBits=-t.windowBits,0===t.windowBits&&(t.windowBits=-15)),!(0<=t.windowBits&&t.windowBits<16)||e&&e.windowBits||(t.windowBits+=32),15<t.windowBits&&t.windowBits<48&&0==(15&t.windowBits)&&(t.windowBits|=15),this.err=0,this.msg="",this.ended=!1,this.chunks=[],this.strm=new i,this.strm.avail_out=0;var r=c.inflateInit2(this.strm,t.windowBits);if(r!==m.Z_OK)throw new Error(n[r]);this.header=new s,c.inflateGetHeader(this.strm,this.header)}function o(e,t){var r=new a(t);if(r.push(e,!0),r.err)throw r.msg||n[r.err];return r.result}a.prototype.push=function(e,t){var r,n,i,s,a,o,h=this.strm,u=this.options.chunkSize,l=this.options.dictionary,f=!1;if(this.ended)return!1;n=t===~~t?t:!0===t?m.Z_FINISH:m.Z_NO_FLUSH,"string"==typeof e?h.input=p.binstring2buf(e):"[object ArrayBuffer]"===_.call(e)?h.input=new Uint8Array(e):h.input=e,h.next_in=0,h.avail_in=h.input.length;do{if(0===h.avail_out&&(h.output=new d.Buf8(u),h.next_out=0,h.avail_out=u),(r=c.inflate(h,m.Z_NO_FLUSH))===m.Z_NEED_DICT&&l&&(o="string"==typeof l?p.string2buf(l):"[object ArrayBuffer]"===_.call(l)?new Uint8Array(l):l,r=c.inflateSetDictionary(this.strm,o)),r===m.Z_BUF_ERROR&&!0===f&&(r=m.Z_OK,f=!1),r!==m.Z_STREAM_END&&r!==m.Z_OK)return this.onEnd(r),!(this.ended=!0);h.next_out&&(0!==h.avail_out&&r!==m.Z_STREAM_END&&(0!==h.avail_in||n!==m.Z_FINISH&&n!==m.Z_SYNC_FLUSH)||("string"===this.options.to?(i=p.utf8border(h.output,h.next_out),s=h.next_out-i,a=p.buf2string(h.output,i),h.next_out=s,h.avail_out=u-s,s&&d.arraySet(h.output,h.output,i,s,0),this.onData(a)):this.onData(d.shrinkBuf(h.output,h.next_out)))),0===h.avail_in&&0===h.avail_out&&(f=!0)}while((0<h.avail_in||0===h.avail_out)&&r!==m.Z_STREAM_END);return r===m.Z_STREAM_END&&(n=m.Z_FINISH),n===m.Z_FINISH?(r=c.inflateEnd(this.strm),this.onEnd(r),this.ended=!0,r===m.Z_OK):n!==m.Z_SYNC_FLUSH||(this.onEnd(m.Z_OK),!(h.avail_out=0))},a.prototype.onData=function(e){this.chunks.push(e)},a.prototype.onEnd=function(e){e===m.Z_OK&&("string"===this.options.to?this.result=this.chunks.join(""):this.result=d.flattenChunks(this.chunks)),this.chunks=[],this.err=e,this.msg=this.strm.msg},r.Inflate=a,r.inflate=o,r.inflateRaw=function(e,t){return(t=t||{}).raw=!0,o(e,t)},r.ungzip=o},{"./utils/common":41,"./utils/strings":42,"./zlib/constants":44,"./zlib/gzheader":47,"./zlib/inflate":49,"./zlib/messages":51,"./zlib/zstream":53}],41:[function(e,t,r){"use strict";var n="undefined"!=typeof Uint8Array&&"undefined"!=typeof Uint16Array&&"undefined"!=typeof Int32Array;r.assign=function(e){for(var t=Array.prototype.slice.call(arguments,1);t.length;){var r=t.shift();if(r){if("object"!=typeof r)throw new TypeError(r+"must be non-object");for(var n in r)r.hasOwnProperty(n)&&(e[n]=r[n])}}return e},r.shrinkBuf=function(e,t){return e.length===t?e:e.subarray?e.subarray(0,t):(e.length=t,e)};var i={arraySet:function(e,t,r,n,i){if(t.subarray&&e.subarray)e.set(t.subarray(r,r+n),i);else for(var s=0;s<n;s++)e[i+s]=t[r+s]},flattenChunks:function(e){var t,r,n,i,s,a;for(t=n=0,r=e.length;t<r;t++)n+=e[t].length;for(a=new Uint8Array(n),t=i=0,r=e.length;t<r;t++)s=e[t],a.set(s,i),i+=s.length;return a}},s={arraySet:function(e,t,r,n,i){for(var s=0;s<n;s++)e[i+s]=t[r+s]},flattenChunks:function(e){return[].concat.apply([],e)}};r.setTyped=function(e){e?(r.Buf8=Uint8Array,r.Buf16=Uint16Array,r.Buf32=Int32Array,r.assign(r,i)):(r.Buf8=Array,r.Buf16=Array,r.Buf32=Array,r.assign(r,s))},r.setTyped(n)},{}],42:[function(e,t,r){"use strict";var h=e("./common"),i=!0,s=!0;try{String.fromCharCode.apply(null,[0])}catch(e){i=!1}try{String.fromCharCode.apply(null,new Uint8Array(1))}catch(e){s=!1}for(var u=new h.Buf8(256),n=0;n<256;n++)u[n]=252<=n?6:248<=n?5:240<=n?4:224<=n?3:192<=n?2:1;function l(e,t){if(t<65537&&(e.subarray&&s||!e.subarray&&i))return String.fromCharCode.apply(null,h.shrinkBuf(e,t));for(var r="",n=0;n<t;n++)r+=String.fromCharCode(e[n]);return r}u[254]=u[254]=1,r.string2buf=function(e){var t,r,n,i,s,a=e.length,o=0;for(i=0;i<a;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),o+=r<128?1:r<2048?2:r<65536?3:4;for(t=new h.Buf8(o),i=s=0;s<o;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),r<128?t[s++]=r:(r<2048?t[s++]=192|r>>>6:(r<65536?t[s++]=224|r>>>12:(t[s++]=240|r>>>18,t[s++]=128|r>>>12&63),t[s++]=128|r>>>6&63),t[s++]=128|63&r);return t},r.buf2binstring=function(e){return l(e,e.length)},r.binstring2buf=function(e){for(var t=new h.Buf8(e.length),r=0,n=t.length;r<n;r++)t[r]=e.charCodeAt(r);return t},r.buf2string=function(e,t){var r,n,i,s,a=t||e.length,o=new Array(2*a);for(r=n=0;r<a;)if((i=e[r++])<128)o[n++]=i;else if(4<(s=u[i]))o[n++]=65533,r+=s-1;else{for(i&=2===s?31:3===s?15:7;1<s&&r<a;)i=i<<6|63&e[r++],s--;1<s?o[n++]=65533:i<65536?o[n++]=i:(i-=65536,o[n++]=55296|i>>10&1023,o[n++]=56320|1023&i)}return l(o,n)},r.utf8border=function(e,t){var r;for((t=t||e.length)>e.length&&(t=e.length),r=t-1;0<=r&&128==(192&e[r]);)r--;return r<0?t:0===r?t:r+u[e[r]]>t?r:t}},{"./common":41}],43:[function(e,t,r){"use strict";t.exports=function(e,t,r,n){for(var i=65535&e|0,s=e>>>16&65535|0,a=0;0!==r;){for(r-=a=2e3<r?2e3:r;s=s+(i=i+t[n++]|0)|0,--a;);i%=65521,s%=65521}return i|s<<16|0}},{}],44:[function(e,t,r){"use strict";t.exports={Z_NO_FLUSH:0,Z_PARTIAL_FLUSH:1,Z_SYNC_FLUSH:2,Z_FULL_FLUSH:3,Z_FINISH:4,Z_BLOCK:5,Z_TREES:6,Z_OK:0,Z_STREAM_END:1,Z_NEED_DICT:2,Z_ERRNO:-1,Z_STREAM_ERROR:-2,Z_DATA_ERROR:-3,Z_BUF_ERROR:-5,Z_NO_COMPRESSION:0,Z_BEST_SPEED:1,Z_BEST_COMPRESSION:9,Z_DEFAULT_COMPRESSION:-1,Z_FILTERED:1,Z_HUFFMAN_ONLY:2,Z_RLE:3,Z_FIXED:4,Z_DEFAULT_STRATEGY:0,Z_BINARY:0,Z_TEXT:1,Z_UNKNOWN:2,Z_DEFLATED:8}},{}],45:[function(e,t,r){"use strict";var o=function(){for(var e,t=[],r=0;r<256;r++){e=r;for(var n=0;n<8;n++)e=1&e?3988292384^e>>>1:e>>>1;t[r]=e}return t}();t.exports=function(e,t,r,n){var i=o,s=n+r;e^=-1;for(var a=n;a<s;a++)e=e>>>8^i[255&(e^t[a])];return-1^e}},{}],46:[function(e,t,r){"use strict";var h,c=e("../utils/common"),u=e("./trees"),d=e("./adler32"),p=e("./crc32"),n=e("./messages"),l=0,f=4,m=0,_=-2,g=-1,b=4,i=2,v=8,y=9,s=286,a=30,o=19,w=2*s+1,k=15,x=3,S=258,z=S+x+1,C=42,E=113,A=1,I=2,O=3,B=4;function R(e,t){return e.msg=n[t],t}function T(e){return(e<<1)-(4<e?9:0)}function D(e){for(var t=e.length;0<=--t;)e[t]=0}function F(e){var t=e.state,r=t.pending;r>e.avail_out&&(r=e.avail_out),0!==r&&(c.arraySet(e.output,t.pending_buf,t.pending_out,r,e.next_out),e.next_out+=r,t.pending_out+=r,e.total_out+=r,e.avail_out-=r,t.pending-=r,0===t.pending&&(t.pending_out=0))}function N(e,t){u._tr_flush_block(e,0<=e.block_start?e.block_start:-1,e.strstart-e.block_start,t),e.block_start=e.strstart,F(e.strm)}function U(e,t){e.pending_buf[e.pending++]=t}function P(e,t){e.pending_buf[e.pending++]=t>>>8&255,e.pending_buf[e.pending++]=255&t}function L(e,t){var r,n,i=e.max_chain_length,s=e.strstart,a=e.prev_length,o=e.nice_match,h=e.strstart>e.w_size-z?e.strstart-(e.w_size-z):0,u=e.window,l=e.w_mask,f=e.prev,c=e.strstart+S,d=u[s+a-1],p=u[s+a];e.prev_length>=e.good_match&&(i>>=2),o>e.lookahead&&(o=e.lookahead);do{if(u[(r=t)+a]===p&&u[r+a-1]===d&&u[r]===u[s]&&u[++r]===u[s+1]){s+=2,r++;do{}while(u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&s<c);if(n=S-(c-s),s=c-S,a<n){if(e.match_start=t,o<=(a=n))break;d=u[s+a-1],p=u[s+a]}}}while((t=f[t&l])>h&&0!=--i);return a<=e.lookahead?a:e.lookahead}function j(e){var t,r,n,i,s,a,o,h,u,l,f=e.w_size;do{if(i=e.window_size-e.lookahead-e.strstart,e.strstart>=f+(f-z)){for(c.arraySet(e.window,e.window,f,f,0),e.match_start-=f,e.strstart-=f,e.block_start-=f,t=r=e.hash_size;n=e.head[--t],e.head[t]=f<=n?n-f:0,--r;);for(t=r=f;n=e.prev[--t],e.prev[t]=f<=n?n-f:0,--r;);i+=f}if(0===e.strm.avail_in)break;if(a=e.strm,o=e.window,h=e.strstart+e.lookahead,u=i,l=void 0,l=a.avail_in,u<l&&(l=u),r=0===l?0:(a.avail_in-=l,c.arraySet(o,a.input,a.next_in,l,h),1===a.state.wrap?a.adler=d(a.adler,o,l,h):2===a.state.wrap&&(a.adler=p(a.adler,o,l,h)),a.next_in+=l,a.total_in+=l,l),e.lookahead+=r,e.lookahead+e.insert>=x)for(s=e.strstart-e.insert,e.ins_h=e.window[s],e.ins_h=(e.ins_h<<e.hash_shift^e.window[s+1])&e.hash_mask;e.insert&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[s+x-1])&e.hash_mask,e.prev[s&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=s,s++,e.insert--,!(e.lookahead+e.insert<x)););}while(e.lookahead<z&&0!==e.strm.avail_in)}function Z(e,t){for(var r,n;;){if(e.lookahead<z){if(j(e),e.lookahead<z&&t===l)return A;if(0===e.lookahead)break}if(r=0,e.lookahead>=x&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart),0!==r&&e.strstart-r<=e.w_size-z&&(e.match_length=L(e,r)),e.match_length>=x)if(n=u._tr_tally(e,e.strstart-e.match_start,e.match_length-x),e.lookahead-=e.match_length,e.match_length<=e.max_lazy_match&&e.lookahead>=x){for(e.match_length--;e.strstart++,e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart,0!=--e.match_length;);e.strstart++}else e.strstart+=e.match_length,e.match_length=0,e.ins_h=e.window[e.strstart],e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+1])&e.hash_mask;else n=u._tr_tally(e,0,e.window[e.strstart]),e.lookahead--,e.strstart++;if(n&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=e.strstart<x-1?e.strstart:x-1,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}function W(e,t){for(var r,n,i;;){if(e.lookahead<z){if(j(e),e.lookahead<z&&t===l)return A;if(0===e.lookahead)break}if(r=0,e.lookahead>=x&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart),e.prev_length=e.match_length,e.prev_match=e.match_start,e.match_length=x-1,0!==r&&e.prev_length<e.max_lazy_match&&e.strstart-r<=e.w_size-z&&(e.match_length=L(e,r),e.match_length<=5&&(1===e.strategy||e.match_length===x&&4096<e.strstart-e.match_start)&&(e.match_length=x-1)),e.prev_length>=x&&e.match_length<=e.prev_length){for(i=e.strstart+e.lookahead-x,n=u._tr_tally(e,e.strstart-1-e.prev_match,e.prev_length-x),e.lookahead-=e.prev_length-1,e.prev_length-=2;++e.strstart<=i&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart),0!=--e.prev_length;);if(e.match_available=0,e.match_length=x-1,e.strstart++,n&&(N(e,!1),0===e.strm.avail_out))return A}else if(e.match_available){if((n=u._tr_tally(e,0,e.window[e.strstart-1]))&&N(e,!1),e.strstart++,e.lookahead--,0===e.strm.avail_out)return A}else e.match_available=1,e.strstart++,e.lookahead--}return e.match_available&&(n=u._tr_tally(e,0,e.window[e.strstart-1]),e.match_available=0),e.insert=e.strstart<x-1?e.strstart:x-1,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}function M(e,t,r,n,i){this.good_length=e,this.max_lazy=t,this.nice_length=r,this.max_chain=n,this.func=i}function H(){this.strm=null,this.status=0,this.pending_buf=null,this.pending_buf_size=0,this.pending_out=0,this.pending=0,this.wrap=0,this.gzhead=null,this.gzindex=0,this.method=v,this.last_flush=-1,this.w_size=0,this.w_bits=0,this.w_mask=0,this.window=null,this.window_size=0,this.prev=null,this.head=null,this.ins_h=0,this.hash_size=0,this.hash_bits=0,this.hash_mask=0,this.hash_shift=0,this.block_start=0,this.match_length=0,this.prev_match=0,this.match_available=0,this.strstart=0,this.match_start=0,this.lookahead=0,this.prev_length=0,this.max_chain_length=0,this.max_lazy_match=0,this.level=0,this.strategy=0,this.good_match=0,this.nice_match=0,this.dyn_ltree=new c.Buf16(2*w),this.dyn_dtree=new c.Buf16(2*(2*a+1)),this.bl_tree=new c.Buf16(2*(2*o+1)),D(this.dyn_ltree),D(this.dyn_dtree),D(this.bl_tree),this.l_desc=null,this.d_desc=null,this.bl_desc=null,this.bl_count=new c.Buf16(k+1),this.heap=new c.Buf16(2*s+1),D(this.heap),this.heap_len=0,this.heap_max=0,this.depth=new c.Buf16(2*s+1),D(this.depth),this.l_buf=0,this.lit_bufsize=0,this.last_lit=0,this.d_buf=0,this.opt_len=0,this.static_len=0,this.matches=0,this.insert=0,this.bi_buf=0,this.bi_valid=0}function G(e){var t;return e&&e.state?(e.total_in=e.total_out=0,e.data_type=i,(t=e.state).pending=0,t.pending_out=0,t.wrap<0&&(t.wrap=-t.wrap),t.status=t.wrap?C:E,e.adler=2===t.wrap?0:1,t.last_flush=l,u._tr_init(t),m):R(e,_)}function K(e){var t=G(e);return t===m&&function(e){e.window_size=2*e.w_size,D(e.head),e.max_lazy_match=h[e.level].max_lazy,e.good_match=h[e.level].good_length,e.nice_match=h[e.level].nice_length,e.max_chain_length=h[e.level].max_chain,e.strstart=0,e.block_start=0,e.lookahead=0,e.insert=0,e.match_length=e.prev_length=x-1,e.match_available=0,e.ins_h=0}(e.state),t}function Y(e,t,r,n,i,s){if(!e)return _;var a=1;if(t===g&&(t=6),n<0?(a=0,n=-n):15<n&&(a=2,n-=16),i<1||y<i||r!==v||n<8||15<n||t<0||9<t||s<0||b<s)return R(e,_);8===n&&(n=9);var o=new H;return(e.state=o).strm=e,o.wrap=a,o.gzhead=null,o.w_bits=n,o.w_size=1<<o.w_bits,o.w_mask=o.w_size-1,o.hash_bits=i+7,o.hash_size=1<<o.hash_bits,o.hash_mask=o.hash_size-1,o.hash_shift=~~((o.hash_bits+x-1)/x),o.window=new c.Buf8(2*o.w_size),o.head=new c.Buf16(o.hash_size),o.prev=new c.Buf16(o.w_size),o.lit_bufsize=1<<i+6,o.pending_buf_size=4*o.lit_bufsize,o.pending_buf=new c.Buf8(o.pending_buf_size),o.d_buf=1*o.lit_bufsize,o.l_buf=3*o.lit_bufsize,o.level=t,o.strategy=s,o.method=r,K(e)}h=[new M(0,0,0,0,function(e,t){var r=65535;for(r>e.pending_buf_size-5&&(r=e.pending_buf_size-5);;){if(e.lookahead<=1){if(j(e),0===e.lookahead&&t===l)return A;if(0===e.lookahead)break}e.strstart+=e.lookahead,e.lookahead=0;var n=e.block_start+r;if((0===e.strstart||e.strstart>=n)&&(e.lookahead=e.strstart-n,e.strstart=n,N(e,!1),0===e.strm.avail_out))return A;if(e.strstart-e.block_start>=e.w_size-z&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=0,t===f?(N(e,!0),0===e.strm.avail_out?O:B):(e.strstart>e.block_start&&(N(e,!1),e.strm.avail_out),A)}),new M(4,4,8,4,Z),new M(4,5,16,8,Z),new M(4,6,32,32,Z),new M(4,4,16,16,W),new M(8,16,32,32,W),new M(8,16,128,128,W),new M(8,32,128,256,W),new M(32,128,258,1024,W),new M(32,258,258,4096,W)],r.deflateInit=function(e,t){return Y(e,t,v,15,8,0)},r.deflateInit2=Y,r.deflateReset=K,r.deflateResetKeep=G,r.deflateSetHeader=function(e,t){return e&&e.state?2!==e.state.wrap?_:(e.state.gzhead=t,m):_},r.deflate=function(e,t){var r,n,i,s;if(!e||!e.state||5<t||t<0)return e?R(e,_):_;if(n=e.state,!e.output||!e.input&&0!==e.avail_in||666===n.status&&t!==f)return R(e,0===e.avail_out?-5:_);if(n.strm=e,r=n.last_flush,n.last_flush=t,n.status===C)if(2===n.wrap)e.adler=0,U(n,31),U(n,139),U(n,8),n.gzhead?(U(n,(n.gzhead.text?1:0)+(n.gzhead.hcrc?2:0)+(n.gzhead.extra?4:0)+(n.gzhead.name?8:0)+(n.gzhead.comment?16:0)),U(n,255&n.gzhead.time),U(n,n.gzhead.time>>8&255),U(n,n.gzhead.time>>16&255),U(n,n.gzhead.time>>24&255),U(n,9===n.level?2:2<=n.strategy||n.level<2?4:0),U(n,255&n.gzhead.os),n.gzhead.extra&&n.gzhead.extra.length&&(U(n,255&n.gzhead.extra.length),U(n,n.gzhead.extra.length>>8&255)),n.gzhead.hcrc&&(e.adler=p(e.adler,n.pending_buf,n.pending,0)),n.gzindex=0,n.status=69):(U(n,0),U(n,0),U(n,0),U(n,0),U(n,0),U(n,9===n.level?2:2<=n.strategy||n.level<2?4:0),U(n,3),n.status=E);else{var a=v+(n.w_bits-8<<4)<<8;a|=(2<=n.strategy||n.level<2?0:n.level<6?1:6===n.level?2:3)<<6,0!==n.strstart&&(a|=32),a+=31-a%31,n.status=E,P(n,a),0!==n.strstart&&(P(n,e.adler>>>16),P(n,65535&e.adler)),e.adler=1}if(69===n.status)if(n.gzhead.extra){for(i=n.pending;n.gzindex<(65535&n.gzhead.extra.length)&&(n.pending!==n.pending_buf_size||(n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),F(e),i=n.pending,n.pending!==n.pending_buf_size));)U(n,255&n.gzhead.extra[n.gzindex]),n.gzindex++;n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),n.gzindex===n.gzhead.extra.length&&(n.gzindex=0,n.status=73)}else n.status=73;if(73===n.status)if(n.gzhead.name){i=n.pending;do{if(n.pending===n.pending_buf_size&&(n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),F(e),i=n.pending,n.pending===n.pending_buf_size)){s=1;break}s=n.gzindex<n.gzhead.name.length?255&n.gzhead.name.charCodeAt(n.gzindex++):0,U(n,s)}while(0!==s);n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),0===s&&(n.gzindex=0,n.status=91)}else n.status=91;if(91===n.status)if(n.gzhead.comment){i=n.pending;do{if(n.pending===n.pending_buf_size&&(n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),F(e),i=n.pending,n.pending===n.pending_buf_size)){s=1;break}s=n.gzindex<n.gzhead.comment.length?255&n.gzhead.comment.charCodeAt(n.gzindex++):0,U(n,s)}while(0!==s);n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),0===s&&(n.status=103)}else n.status=103;if(103===n.status&&(n.gzhead.hcrc?(n.pending+2>n.pending_buf_size&&F(e),n.pending+2<=n.pending_buf_size&&(U(n,255&e.adler),U(n,e.adler>>8&255),e.adler=0,n.status=E)):n.status=E),0!==n.pending){if(F(e),0===e.avail_out)return n.last_flush=-1,m}else if(0===e.avail_in&&T(t)<=T(r)&&t!==f)return R(e,-5);if(666===n.status&&0!==e.avail_in)return R(e,-5);if(0!==e.avail_in||0!==n.lookahead||t!==l&&666!==n.status){var o=2===n.strategy?function(e,t){for(var r;;){if(0===e.lookahead&&(j(e),0===e.lookahead)){if(t===l)return A;break}if(e.match_length=0,r=u._tr_tally(e,0,e.window[e.strstart]),e.lookahead--,e.strstart++,r&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=0,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}(n,t):3===n.strategy?function(e,t){for(var r,n,i,s,a=e.window;;){if(e.lookahead<=S){if(j(e),e.lookahead<=S&&t===l)return A;if(0===e.lookahead)break}if(e.match_length=0,e.lookahead>=x&&0<e.strstart&&(n=a[i=e.strstart-1])===a[++i]&&n===a[++i]&&n===a[++i]){s=e.strstart+S;do{}while(n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&i<s);e.match_length=S-(s-i),e.match_length>e.lookahead&&(e.match_length=e.lookahead)}if(e.match_length>=x?(r=u._tr_tally(e,1,e.match_length-x),e.lookahead-=e.match_length,e.strstart+=e.match_length,e.match_length=0):(r=u._tr_tally(e,0,e.window[e.strstart]),e.lookahead--,e.strstart++),r&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=0,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}(n,t):h[n.level].func(n,t);if(o!==O&&o!==B||(n.status=666),o===A||o===O)return 0===e.avail_out&&(n.last_flush=-1),m;if(o===I&&(1===t?u._tr_align(n):5!==t&&(u._tr_stored_block(n,0,0,!1),3===t&&(D(n.head),0===n.lookahead&&(n.strstart=0,n.block_start=0,n.insert=0))),F(e),0===e.avail_out))return n.last_flush=-1,m}return t!==f?m:n.wrap<=0?1:(2===n.wrap?(U(n,255&e.adler),U(n,e.adler>>8&255),U(n,e.adler>>16&255),U(n,e.adler>>24&255),U(n,255&e.total_in),U(n,e.total_in>>8&255),U(n,e.total_in>>16&255),U(n,e.total_in>>24&255)):(P(n,e.adler>>>16),P(n,65535&e.adler)),F(e),0<n.wrap&&(n.wrap=-n.wrap),0!==n.pending?m:1)},r.deflateEnd=function(e){var t;return e&&e.state?(t=e.state.status)!==C&&69!==t&&73!==t&&91!==t&&103!==t&&t!==E&&666!==t?R(e,_):(e.state=null,t===E?R(e,-3):m):_},r.deflateSetDictionary=function(e,t){var r,n,i,s,a,o,h,u,l=t.length;if(!e||!e.state)return _;if(2===(s=(r=e.state).wrap)||1===s&&r.status!==C||r.lookahead)return _;for(1===s&&(e.adler=d(e.adler,t,l,0)),r.wrap=0,l>=r.w_size&&(0===s&&(D(r.head),r.strstart=0,r.block_start=0,r.insert=0),u=new c.Buf8(r.w_size),c.arraySet(u,t,l-r.w_size,r.w_size,0),t=u,l=r.w_size),a=e.avail_in,o=e.next_in,h=e.input,e.avail_in=l,e.next_in=0,e.input=t,j(r);r.lookahead>=x;){for(n=r.strstart,i=r.lookahead-(x-1);r.ins_h=(r.ins_h<<r.hash_shift^r.window[n+x-1])&r.hash_mask,r.prev[n&r.w_mask]=r.head[r.ins_h],r.head[r.ins_h]=n,n++,--i;);r.strstart=n,r.lookahead=x-1,j(r)}return r.strstart+=r.lookahead,r.block_start=r.strstart,r.insert=r.lookahead,r.lookahead=0,r.match_length=r.prev_length=x-1,r.match_available=0,e.next_in=o,e.input=h,e.avail_in=a,r.wrap=s,m},r.deflateInfo="pako deflate (from Nodeca project)"},{"../utils/common":41,"./adler32":43,"./crc32":45,"./messages":51,"./trees":52}],47:[function(e,t,r){"use strict";t.exports=function(){this.text=0,this.time=0,this.xflags=0,this.os=0,this.extra=null,this.extra_len=0,this.name="",this.comment="",this.hcrc=0,this.done=!1}},{}],48:[function(e,t,r){"use strict";t.exports=function(e,t){var r,n,i,s,a,o,h,u,l,f,c,d,p,m,_,g,b,v,y,w,k,x,S,z,C;r=e.state,n=e.next_in,z=e.input,i=n+(e.avail_in-5),s=e.next_out,C=e.output,a=s-(t-e.avail_out),o=s+(e.avail_out-257),h=r.dmax,u=r.wsize,l=r.whave,f=r.wnext,c=r.window,d=r.hold,p=r.bits,m=r.lencode,_=r.distcode,g=(1<<r.lenbits)-1,b=(1<<r.distbits)-1;e:do{p<15&&(d+=z[n++]<<p,p+=8,d+=z[n++]<<p,p+=8),v=m[d&g];t:for(;;){if(d>>>=y=v>>>24,p-=y,0===(y=v>>>16&255))C[s++]=65535&v;else{if(!(16&y)){if(0==(64&y)){v=m[(65535&v)+(d&(1<<y)-1)];continue t}if(32&y){r.mode=12;break e}e.msg="invalid literal/length code",r.mode=30;break e}w=65535&v,(y&=15)&&(p<y&&(d+=z[n++]<<p,p+=8),w+=d&(1<<y)-1,d>>>=y,p-=y),p<15&&(d+=z[n++]<<p,p+=8,d+=z[n++]<<p,p+=8),v=_[d&b];r:for(;;){if(d>>>=y=v>>>24,p-=y,!(16&(y=v>>>16&255))){if(0==(64&y)){v=_[(65535&v)+(d&(1<<y)-1)];continue r}e.msg="invalid distance code",r.mode=30;break e}if(k=65535&v,p<(y&=15)&&(d+=z[n++]<<p,(p+=8)<y&&(d+=z[n++]<<p,p+=8)),h<(k+=d&(1<<y)-1)){e.msg="invalid distance too far back",r.mode=30;break e}if(d>>>=y,p-=y,(y=s-a)<k){if(l<(y=k-y)&&r.sane){e.msg="invalid distance too far back",r.mode=30;break e}if(S=c,(x=0)===f){if(x+=u-y,y<w){for(w-=y;C[s++]=c[x++],--y;);x=s-k,S=C}}else if(f<y){if(x+=u+f-y,(y-=f)<w){for(w-=y;C[s++]=c[x++],--y;);if(x=0,f<w){for(w-=y=f;C[s++]=c[x++],--y;);x=s-k,S=C}}}else if(x+=f-y,y<w){for(w-=y;C[s++]=c[x++],--y;);x=s-k,S=C}for(;2<w;)C[s++]=S[x++],C[s++]=S[x++],C[s++]=S[x++],w-=3;w&&(C[s++]=S[x++],1<w&&(C[s++]=S[x++]))}else{for(x=s-k;C[s++]=C[x++],C[s++]=C[x++],C[s++]=C[x++],2<(w-=3););w&&(C[s++]=C[x++],1<w&&(C[s++]=C[x++]))}break}}break}}while(n<i&&s<o);n-=w=p>>3,d&=(1<<(p-=w<<3))-1,e.next_in=n,e.next_out=s,e.avail_in=n<i?i-n+5:5-(n-i),e.avail_out=s<o?o-s+257:257-(s-o),r.hold=d,r.bits=p}},{}],49:[function(e,t,r){"use strict";var I=e("../utils/common"),O=e("./adler32"),B=e("./crc32"),R=e("./inffast"),T=e("./inftrees"),D=1,F=2,N=0,U=-2,P=1,n=852,i=592;function L(e){return(e>>>24&255)+(e>>>8&65280)+((65280&e)<<8)+((255&e)<<24)}function s(){this.mode=0,this.last=!1,this.wrap=0,this.havedict=!1,this.flags=0,this.dmax=0,this.check=0,this.total=0,this.head=null,this.wbits=0,this.wsize=0,this.whave=0,this.wnext=0,this.window=null,this.hold=0,this.bits=0,this.length=0,this.offset=0,this.extra=0,this.lencode=null,this.distcode=null,this.lenbits=0,this.distbits=0,this.ncode=0,this.nlen=0,this.ndist=0,this.have=0,this.next=null,this.lens=new I.Buf16(320),this.work=new I.Buf16(288),this.lendyn=null,this.distdyn=null,this.sane=0,this.back=0,this.was=0}function a(e){var t;return e&&e.state?(t=e.state,e.total_in=e.total_out=t.total=0,e.msg="",t.wrap&&(e.adler=1&t.wrap),t.mode=P,t.last=0,t.havedict=0,t.dmax=32768,t.head=null,t.hold=0,t.bits=0,t.lencode=t.lendyn=new I.Buf32(n),t.distcode=t.distdyn=new I.Buf32(i),t.sane=1,t.back=-1,N):U}function o(e){var t;return e&&e.state?((t=e.state).wsize=0,t.whave=0,t.wnext=0,a(e)):U}function h(e,t){var r,n;return e&&e.state?(n=e.state,t<0?(r=0,t=-t):(r=1+(t>>4),t<48&&(t&=15)),t&&(t<8||15<t)?U:(null!==n.window&&n.wbits!==t&&(n.window=null),n.wrap=r,n.wbits=t,o(e))):U}function u(e,t){var r,n;return e?(n=new s,(e.state=n).window=null,(r=h(e,t))!==N&&(e.state=null),r):U}var l,f,c=!0;function j(e){if(c){var t;for(l=new I.Buf32(512),f=new I.Buf32(32),t=0;t<144;)e.lens[t++]=8;for(;t<256;)e.lens[t++]=9;for(;t<280;)e.lens[t++]=7;for(;t<288;)e.lens[t++]=8;for(T(D,e.lens,0,288,l,0,e.work,{bits:9}),t=0;t<32;)e.lens[t++]=5;T(F,e.lens,0,32,f,0,e.work,{bits:5}),c=!1}e.lencode=l,e.lenbits=9,e.distcode=f,e.distbits=5}function Z(e,t,r,n){var i,s=e.state;return null===s.window&&(s.wsize=1<<s.wbits,s.wnext=0,s.whave=0,s.window=new I.Buf8(s.wsize)),n>=s.wsize?(I.arraySet(s.window,t,r-s.wsize,s.wsize,0),s.wnext=0,s.whave=s.wsize):(n<(i=s.wsize-s.wnext)&&(i=n),I.arraySet(s.window,t,r-n,i,s.wnext),(n-=i)?(I.arraySet(s.window,t,r-n,n,0),s.wnext=n,s.whave=s.wsize):(s.wnext+=i,s.wnext===s.wsize&&(s.wnext=0),s.whave<s.wsize&&(s.whave+=i))),0}r.inflateReset=o,r.inflateReset2=h,r.inflateResetKeep=a,r.inflateInit=function(e){return u(e,15)},r.inflateInit2=u,r.inflate=function(e,t){var r,n,i,s,a,o,h,u,l,f,c,d,p,m,_,g,b,v,y,w,k,x,S,z,C=0,E=new I.Buf8(4),A=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];if(!e||!e.state||!e.output||!e.input&&0!==e.avail_in)return U;12===(r=e.state).mode&&(r.mode=13),a=e.next_out,i=e.output,h=e.avail_out,s=e.next_in,n=e.input,o=e.avail_in,u=r.hold,l=r.bits,f=o,c=h,x=N;e:for(;;)switch(r.mode){case P:if(0===r.wrap){r.mode=13;break}for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(2&r.wrap&&35615===u){E[r.check=0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0),l=u=0,r.mode=2;break}if(r.flags=0,r.head&&(r.head.done=!1),!(1&r.wrap)||(((255&u)<<8)+(u>>8))%31){e.msg="incorrect header check",r.mode=30;break}if(8!=(15&u)){e.msg="unknown compression method",r.mode=30;break}if(l-=4,k=8+(15&(u>>>=4)),0===r.wbits)r.wbits=k;else if(k>r.wbits){e.msg="invalid window size",r.mode=30;break}r.dmax=1<<k,e.adler=r.check=1,r.mode=512&u?10:12,l=u=0;break;case 2:for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(r.flags=u,8!=(255&r.flags)){e.msg="unknown compression method",r.mode=30;break}if(57344&r.flags){e.msg="unknown header flags set",r.mode=30;break}r.head&&(r.head.text=u>>8&1),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0)),l=u=0,r.mode=3;case 3:for(;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.head&&(r.head.time=u),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,E[2]=u>>>16&255,E[3]=u>>>24&255,r.check=B(r.check,E,4,0)),l=u=0,r.mode=4;case 4:for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.head&&(r.head.xflags=255&u,r.head.os=u>>8),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0)),l=u=0,r.mode=5;case 5:if(1024&r.flags){for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.length=u,r.head&&(r.head.extra_len=u),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0)),l=u=0}else r.head&&(r.head.extra=null);r.mode=6;case 6:if(1024&r.flags&&(o<(d=r.length)&&(d=o),d&&(r.head&&(k=r.head.extra_len-r.length,r.head.extra||(r.head.extra=new Array(r.head.extra_len)),I.arraySet(r.head.extra,n,s,d,k)),512&r.flags&&(r.check=B(r.check,n,d,s)),o-=d,s+=d,r.length-=d),r.length))break e;r.length=0,r.mode=7;case 7:if(2048&r.flags){if(0===o)break e;for(d=0;k=n[s+d++],r.head&&k&&r.length<65536&&(r.head.name+=String.fromCharCode(k)),k&&d<o;);if(512&r.flags&&(r.check=B(r.check,n,d,s)),o-=d,s+=d,k)break e}else r.head&&(r.head.name=null);r.length=0,r.mode=8;case 8:if(4096&r.flags){if(0===o)break e;for(d=0;k=n[s+d++],r.head&&k&&r.length<65536&&(r.head.comment+=String.fromCharCode(k)),k&&d<o;);if(512&r.flags&&(r.check=B(r.check,n,d,s)),o-=d,s+=d,k)break e}else r.head&&(r.head.comment=null);r.mode=9;case 9:if(512&r.flags){for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(u!==(65535&r.check)){e.msg="header crc mismatch",r.mode=30;break}l=u=0}r.head&&(r.head.hcrc=r.flags>>9&1,r.head.done=!0),e.adler=r.check=0,r.mode=12;break;case 10:for(;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}e.adler=r.check=L(u),l=u=0,r.mode=11;case 11:if(0===r.havedict)return e.next_out=a,e.avail_out=h,e.next_in=s,e.avail_in=o,r.hold=u,r.bits=l,2;e.adler=r.check=1,r.mode=12;case 12:if(5===t||6===t)break e;case 13:if(r.last){u>>>=7&l,l-=7&l,r.mode=27;break}for(;l<3;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}switch(r.last=1&u,l-=1,3&(u>>>=1)){case 0:r.mode=14;break;case 1:if(j(r),r.mode=20,6!==t)break;u>>>=2,l-=2;break e;case 2:r.mode=17;break;case 3:e.msg="invalid block type",r.mode=30}u>>>=2,l-=2;break;case 14:for(u>>>=7&l,l-=7&l;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if((65535&u)!=(u>>>16^65535)){e.msg="invalid stored block lengths",r.mode=30;break}if(r.length=65535&u,l=u=0,r.mode=15,6===t)break e;case 15:r.mode=16;case 16:if(d=r.length){if(o<d&&(d=o),h<d&&(d=h),0===d)break e;I.arraySet(i,n,s,d,a),o-=d,s+=d,h-=d,a+=d,r.length-=d;break}r.mode=12;break;case 17:for(;l<14;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(r.nlen=257+(31&u),u>>>=5,l-=5,r.ndist=1+(31&u),u>>>=5,l-=5,r.ncode=4+(15&u),u>>>=4,l-=4,286<r.nlen||30<r.ndist){e.msg="too many length or distance symbols",r.mode=30;break}r.have=0,r.mode=18;case 18:for(;r.have<r.ncode;){for(;l<3;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.lens[A[r.have++]]=7&u,u>>>=3,l-=3}for(;r.have<19;)r.lens[A[r.have++]]=0;if(r.lencode=r.lendyn,r.lenbits=7,S={bits:r.lenbits},x=T(0,r.lens,0,19,r.lencode,0,r.work,S),r.lenbits=S.bits,x){e.msg="invalid code lengths set",r.mode=30;break}r.have=0,r.mode=19;case 19:for(;r.have<r.nlen+r.ndist;){for(;g=(C=r.lencode[u&(1<<r.lenbits)-1])>>>16&255,b=65535&C,!((_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(b<16)u>>>=_,l-=_,r.lens[r.have++]=b;else{if(16===b){for(z=_+2;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(u>>>=_,l-=_,0===r.have){e.msg="invalid bit length repeat",r.mode=30;break}k=r.lens[r.have-1],d=3+(3&u),u>>>=2,l-=2}else if(17===b){for(z=_+3;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}l-=_,k=0,d=3+(7&(u>>>=_)),u>>>=3,l-=3}else{for(z=_+7;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}l-=_,k=0,d=11+(127&(u>>>=_)),u>>>=7,l-=7}if(r.have+d>r.nlen+r.ndist){e.msg="invalid bit length repeat",r.mode=30;break}for(;d--;)r.lens[r.have++]=k}}if(30===r.mode)break;if(0===r.lens[256]){e.msg="invalid code -- missing end-of-block",r.mode=30;break}if(r.lenbits=9,S={bits:r.lenbits},x=T(D,r.lens,0,r.nlen,r.lencode,0,r.work,S),r.lenbits=S.bits,x){e.msg="invalid literal/lengths set",r.mode=30;break}if(r.distbits=6,r.distcode=r.distdyn,S={bits:r.distbits},x=T(F,r.lens,r.nlen,r.ndist,r.distcode,0,r.work,S),r.distbits=S.bits,x){e.msg="invalid distances set",r.mode=30;break}if(r.mode=20,6===t)break e;case 20:r.mode=21;case 21:if(6<=o&&258<=h){e.next_out=a,e.avail_out=h,e.next_in=s,e.avail_in=o,r.hold=u,r.bits=l,R(e,c),a=e.next_out,i=e.output,h=e.avail_out,s=e.next_in,n=e.input,o=e.avail_in,u=r.hold,l=r.bits,12===r.mode&&(r.back=-1);break}for(r.back=0;g=(C=r.lencode[u&(1<<r.lenbits)-1])>>>16&255,b=65535&C,!((_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(g&&0==(240&g)){for(v=_,y=g,w=b;g=(C=r.lencode[w+((u&(1<<v+y)-1)>>v)])>>>16&255,b=65535&C,!(v+(_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}u>>>=v,l-=v,r.back+=v}if(u>>>=_,l-=_,r.back+=_,r.length=b,0===g){r.mode=26;break}if(32&g){r.back=-1,r.mode=12;break}if(64&g){e.msg="invalid literal/length code",r.mode=30;break}r.extra=15&g,r.mode=22;case 22:if(r.extra){for(z=r.extra;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.length+=u&(1<<r.extra)-1,u>>>=r.extra,l-=r.extra,r.back+=r.extra}r.was=r.length,r.mode=23;case 23:for(;g=(C=r.distcode[u&(1<<r.distbits)-1])>>>16&255,b=65535&C,!((_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(0==(240&g)){for(v=_,y=g,w=b;g=(C=r.distcode[w+((u&(1<<v+y)-1)>>v)])>>>16&255,b=65535&C,!(v+(_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}u>>>=v,l-=v,r.back+=v}if(u>>>=_,l-=_,r.back+=_,64&g){e.msg="invalid distance code",r.mode=30;break}r.offset=b,r.extra=15&g,r.mode=24;case 24:if(r.extra){for(z=r.extra;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.offset+=u&(1<<r.extra)-1,u>>>=r.extra,l-=r.extra,r.back+=r.extra}if(r.offset>r.dmax){e.msg="invalid distance too far back",r.mode=30;break}r.mode=25;case 25:if(0===h)break e;if(d=c-h,r.offset>d){if((d=r.offset-d)>r.whave&&r.sane){e.msg="invalid distance too far back",r.mode=30;break}p=d>r.wnext?(d-=r.wnext,r.wsize-d):r.wnext-d,d>r.length&&(d=r.length),m=r.window}else m=i,p=a-r.offset,d=r.length;for(h<d&&(d=h),h-=d,r.length-=d;i[a++]=m[p++],--d;);0===r.length&&(r.mode=21);break;case 26:if(0===h)break e;i[a++]=r.length,h--,r.mode=21;break;case 27:if(r.wrap){for(;l<32;){if(0===o)break e;o--,u|=n[s++]<<l,l+=8}if(c-=h,e.total_out+=c,r.total+=c,c&&(e.adler=r.check=r.flags?B(r.check,i,c,a-c):O(r.check,i,c,a-c)),c=h,(r.flags?u:L(u))!==r.check){e.msg="incorrect data check",r.mode=30;break}l=u=0}r.mode=28;case 28:if(r.wrap&&r.flags){for(;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(u!==(4294967295&r.total)){e.msg="incorrect length check",r.mode=30;break}l=u=0}r.mode=29;case 29:x=1;break e;case 30:x=-3;break e;case 31:return-4;case 32:default:return U}return e.next_out=a,e.avail_out=h,e.next_in=s,e.avail_in=o,r.hold=u,r.bits=l,(r.wsize||c!==e.avail_out&&r.mode<30&&(r.mode<27||4!==t))&&Z(e,e.output,e.next_out,c-e.avail_out)?(r.mode=31,-4):(f-=e.avail_in,c-=e.avail_out,e.total_in+=f,e.total_out+=c,r.total+=c,r.wrap&&c&&(e.adler=r.check=r.flags?B(r.check,i,c,e.next_out-c):O(r.check,i,c,e.next_out-c)),e.data_type=r.bits+(r.last?64:0)+(12===r.mode?128:0)+(20===r.mode||15===r.mode?256:0),(0==f&&0===c||4===t)&&x===N&&(x=-5),x)},r.inflateEnd=function(e){if(!e||!e.state)return U;var t=e.state;return t.window&&(t.window=null),e.state=null,N},r.inflateGetHeader=function(e,t){var r;return e&&e.state?0==(2&(r=e.state).wrap)?U:((r.head=t).done=!1,N):U},r.inflateSetDictionary=function(e,t){var r,n=t.length;return e&&e.state?0!==(r=e.state).wrap&&11!==r.mode?U:11===r.mode&&O(1,t,n,0)!==r.check?-3:Z(e,t,n,n)?(r.mode=31,-4):(r.havedict=1,N):U},r.inflateInfo="pako inflate (from Nodeca project)"},{"../utils/common":41,"./adler32":43,"./crc32":45,"./inffast":48,"./inftrees":50}],50:[function(e,t,r){"use strict";var D=e("../utils/common"),F=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258,0,0],N=[16,16,16,16,16,16,16,16,17,17,17,17,18,18,18,18,19,19,19,19,20,20,20,20,21,21,21,21,16,72,78],U=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577,0,0],P=[16,16,16,16,17,17,18,18,19,19,20,20,21,21,22,22,23,23,24,24,25,25,26,26,27,27,28,28,29,29,64,64];t.exports=function(e,t,r,n,i,s,a,o){var h,u,l,f,c,d,p,m,_,g=o.bits,b=0,v=0,y=0,w=0,k=0,x=0,S=0,z=0,C=0,E=0,A=null,I=0,O=new D.Buf16(16),B=new D.Buf16(16),R=null,T=0;for(b=0;b<=15;b++)O[b]=0;for(v=0;v<n;v++)O[t[r+v]]++;for(k=g,w=15;1<=w&&0===O[w];w--);if(w<k&&(k=w),0===w)return i[s++]=20971520,i[s++]=20971520,o.bits=1,0;for(y=1;y<w&&0===O[y];y++);for(k<y&&(k=y),b=z=1;b<=15;b++)if(z<<=1,(z-=O[b])<0)return-1;if(0<z&&(0===e||1!==w))return-1;for(B[1]=0,b=1;b<15;b++)B[b+1]=B[b]+O[b];for(v=0;v<n;v++)0!==t[r+v]&&(a[B[t[r+v]]++]=v);if(d=0===e?(A=R=a,19):1===e?(A=F,I-=257,R=N,T-=257,256):(A=U,R=P,-1),b=y,c=s,S=v=E=0,l=-1,f=(C=1<<(x=k))-1,1===e&&852<C||2===e&&592<C)return 1;for(;;){for(p=b-S,_=a[v]<d?(m=0,a[v]):a[v]>d?(m=R[T+a[v]],A[I+a[v]]):(m=96,0),h=1<<b-S,y=u=1<<x;i[c+(E>>S)+(u-=h)]=p<<24|m<<16|_|0,0!==u;);for(h=1<<b-1;E&h;)h>>=1;if(0!==h?(E&=h-1,E+=h):E=0,v++,0==--O[b]){if(b===w)break;b=t[r+a[v]]}if(k<b&&(E&f)!==l){for(0===S&&(S=k),c+=y,z=1<<(x=b-S);x+S<w&&!((z-=O[x+S])<=0);)x++,z<<=1;if(C+=1<<x,1===e&&852<C||2===e&&592<C)return 1;i[l=E&f]=k<<24|x<<16|c-s|0}}return 0!==E&&(i[c+E]=b-S<<24|64<<16|0),o.bits=k,0}},{"../utils/common":41}],51:[function(e,t,r){"use strict";t.exports={2:"need dictionary",1:"stream end",0:"","-1":"file error","-2":"stream error","-3":"data error","-4":"insufficient memory","-5":"buffer error","-6":"incompatible version"}},{}],52:[function(e,t,r){"use strict";var i=e("../utils/common"),o=0,h=1;function n(e){for(var t=e.length;0<=--t;)e[t]=0}var s=0,a=29,u=256,l=u+1+a,f=30,c=19,_=2*l+1,g=15,d=16,p=7,m=256,b=16,v=17,y=18,w=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0],k=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13],x=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,3,7],S=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15],z=new Array(2*(l+2));n(z);var C=new Array(2*f);n(C);var E=new Array(512);n(E);var A=new Array(256);n(A);var I=new Array(a);n(I);var O,B,R,T=new Array(f);function D(e,t,r,n,i){this.static_tree=e,this.extra_bits=t,this.extra_base=r,this.elems=n,this.max_length=i,this.has_stree=e&&e.length}function F(e,t){this.dyn_tree=e,this.max_code=0,this.stat_desc=t}function N(e){return e<256?E[e]:E[256+(e>>>7)]}function U(e,t){e.pending_buf[e.pending++]=255&t,e.pending_buf[e.pending++]=t>>>8&255}function P(e,t,r){e.bi_valid>d-r?(e.bi_buf|=t<<e.bi_valid&65535,U(e,e.bi_buf),e.bi_buf=t>>d-e.bi_valid,e.bi_valid+=r-d):(e.bi_buf|=t<<e.bi_valid&65535,e.bi_valid+=r)}function L(e,t,r){P(e,r[2*t],r[2*t+1])}function j(e,t){for(var r=0;r|=1&e,e>>>=1,r<<=1,0<--t;);return r>>>1}function Z(e,t,r){var n,i,s=new Array(g+1),a=0;for(n=1;n<=g;n++)s[n]=a=a+r[n-1]<<1;for(i=0;i<=t;i++){var o=e[2*i+1];0!==o&&(e[2*i]=j(s[o]++,o))}}function W(e){var t;for(t=0;t<l;t++)e.dyn_ltree[2*t]=0;for(t=0;t<f;t++)e.dyn_dtree[2*t]=0;for(t=0;t<c;t++)e.bl_tree[2*t]=0;e.dyn_ltree[2*m]=1,e.opt_len=e.static_len=0,e.last_lit=e.matches=0}function M(e){8<e.bi_valid?U(e,e.bi_buf):0<e.bi_valid&&(e.pending_buf[e.pending++]=e.bi_buf),e.bi_buf=0,e.bi_valid=0}function H(e,t,r,n){var i=2*t,s=2*r;return e[i]<e[s]||e[i]===e[s]&&n[t]<=n[r]}function G(e,t,r){for(var n=e.heap[r],i=r<<1;i<=e.heap_len&&(i<e.heap_len&&H(t,e.heap[i+1],e.heap[i],e.depth)&&i++,!H(t,n,e.heap[i],e.depth));)e.heap[r]=e.heap[i],r=i,i<<=1;e.heap[r]=n}function K(e,t,r){var n,i,s,a,o=0;if(0!==e.last_lit)for(;n=e.pending_buf[e.d_buf+2*o]<<8|e.pending_buf[e.d_buf+2*o+1],i=e.pending_buf[e.l_buf+o],o++,0===n?L(e,i,t):(L(e,(s=A[i])+u+1,t),0!==(a=w[s])&&P(e,i-=I[s],a),L(e,s=N(--n),r),0!==(a=k[s])&&P(e,n-=T[s],a)),o<e.last_lit;);L(e,m,t)}function Y(e,t){var r,n,i,s=t.dyn_tree,a=t.stat_desc.static_tree,o=t.stat_desc.has_stree,h=t.stat_desc.elems,u=-1;for(e.heap_len=0,e.heap_max=_,r=0;r<h;r++)0!==s[2*r]?(e.heap[++e.heap_len]=u=r,e.depth[r]=0):s[2*r+1]=0;for(;e.heap_len<2;)s[2*(i=e.heap[++e.heap_len]=u<2?++u:0)]=1,e.depth[i]=0,e.opt_len--,o&&(e.static_len-=a[2*i+1]);for(t.max_code=u,r=e.heap_len>>1;1<=r;r--)G(e,s,r);for(i=h;r=e.heap[1],e.heap[1]=e.heap[e.heap_len--],G(e,s,1),n=e.heap[1],e.heap[--e.heap_max]=r,e.heap[--e.heap_max]=n,s[2*i]=s[2*r]+s[2*n],e.depth[i]=(e.depth[r]>=e.depth[n]?e.depth[r]:e.depth[n])+1,s[2*r+1]=s[2*n+1]=i,e.heap[1]=i++,G(e,s,1),2<=e.heap_len;);e.heap[--e.heap_max]=e.heap[1],function(e,t){var r,n,i,s,a,o,h=t.dyn_tree,u=t.max_code,l=t.stat_desc.static_tree,f=t.stat_desc.has_stree,c=t.stat_desc.extra_bits,d=t.stat_desc.extra_base,p=t.stat_desc.max_length,m=0;for(s=0;s<=g;s++)e.bl_count[s]=0;for(h[2*e.heap[e.heap_max]+1]=0,r=e.heap_max+1;r<_;r++)p<(s=h[2*h[2*(n=e.heap[r])+1]+1]+1)&&(s=p,m++),h[2*n+1]=s,u<n||(e.bl_count[s]++,a=0,d<=n&&(a=c[n-d]),o=h[2*n],e.opt_len+=o*(s+a),f&&(e.static_len+=o*(l[2*n+1]+a)));if(0!==m){do{for(s=p-1;0===e.bl_count[s];)s--;e.bl_count[s]--,e.bl_count[s+1]+=2,e.bl_count[p]--,m-=2}while(0<m);for(s=p;0!==s;s--)for(n=e.bl_count[s];0!==n;)u<(i=e.heap[--r])||(h[2*i+1]!==s&&(e.opt_len+=(s-h[2*i+1])*h[2*i],h[2*i+1]=s),n--)}}(e,t),Z(s,u,e.bl_count)}function X(e,t,r){var n,i,s=-1,a=t[1],o=0,h=7,u=4;for(0===a&&(h=138,u=3),t[2*(r+1)+1]=65535,n=0;n<=r;n++)i=a,a=t[2*(n+1)+1],++o<h&&i===a||(o<u?e.bl_tree[2*i]+=o:0!==i?(i!==s&&e.bl_tree[2*i]++,e.bl_tree[2*b]++):o<=10?e.bl_tree[2*v]++:e.bl_tree[2*y]++,s=i,u=(o=0)===a?(h=138,3):i===a?(h=6,3):(h=7,4))}function V(e,t,r){var n,i,s=-1,a=t[1],o=0,h=7,u=4;for(0===a&&(h=138,u=3),n=0;n<=r;n++)if(i=a,a=t[2*(n+1)+1],!(++o<h&&i===a)){if(o<u)for(;L(e,i,e.bl_tree),0!=--o;);else 0!==i?(i!==s&&(L(e,i,e.bl_tree),o--),L(e,b,e.bl_tree),P(e,o-3,2)):o<=10?(L(e,v,e.bl_tree),P(e,o-3,3)):(L(e,y,e.bl_tree),P(e,o-11,7));s=i,u=(o=0)===a?(h=138,3):i===a?(h=6,3):(h=7,4)}}n(T);var q=!1;function J(e,t,r,n){P(e,(s<<1)+(n?1:0),3),function(e,t,r,n){M(e),n&&(U(e,r),U(e,~r)),i.arraySet(e.pending_buf,e.window,t,r,e.pending),e.pending+=r}(e,t,r,!0)}r._tr_init=function(e){q||(function(){var e,t,r,n,i,s=new Array(g+1);for(n=r=0;n<a-1;n++)for(I[n]=r,e=0;e<1<<w[n];e++)A[r++]=n;for(A[r-1]=n,n=i=0;n<16;n++)for(T[n]=i,e=0;e<1<<k[n];e++)E[i++]=n;for(i>>=7;n<f;n++)for(T[n]=i<<7,e=0;e<1<<k[n]-7;e++)E[256+i++]=n;for(t=0;t<=g;t++)s[t]=0;for(e=0;e<=143;)z[2*e+1]=8,e++,s[8]++;for(;e<=255;)z[2*e+1]=9,e++,s[9]++;for(;e<=279;)z[2*e+1]=7,e++,s[7]++;for(;e<=287;)z[2*e+1]=8,e++,s[8]++;for(Z(z,l+1,s),e=0;e<f;e++)C[2*e+1]=5,C[2*e]=j(e,5);O=new D(z,w,u+1,l,g),B=new D(C,k,0,f,g),R=new D(new Array(0),x,0,c,p)}(),q=!0),e.l_desc=new F(e.dyn_ltree,O),e.d_desc=new F(e.dyn_dtree,B),e.bl_desc=new F(e.bl_tree,R),e.bi_buf=0,e.bi_valid=0,W(e)},r._tr_stored_block=J,r._tr_flush_block=function(e,t,r,n){var i,s,a=0;0<e.level?(2===e.strm.data_type&&(e.strm.data_type=function(e){var t,r=4093624447;for(t=0;t<=31;t++,r>>>=1)if(1&r&&0!==e.dyn_ltree[2*t])return o;if(0!==e.dyn_ltree[18]||0!==e.dyn_ltree[20]||0!==e.dyn_ltree[26])return h;for(t=32;t<u;t++)if(0!==e.dyn_ltree[2*t])return h;return o}(e)),Y(e,e.l_desc),Y(e,e.d_desc),a=function(e){var t;for(X(e,e.dyn_ltree,e.l_desc.max_code),X(e,e.dyn_dtree,e.d_desc.max_code),Y(e,e.bl_desc),t=c-1;3<=t&&0===e.bl_tree[2*S[t]+1];t--);return e.opt_len+=3*(t+1)+5+5+4,t}(e),i=e.opt_len+3+7>>>3,(s=e.static_len+3+7>>>3)<=i&&(i=s)):i=s=r+5,r+4<=i&&-1!==t?J(e,t,r,n):4===e.strategy||s===i?(P(e,2+(n?1:0),3),K(e,z,C)):(P(e,4+(n?1:0),3),function(e,t,r,n){var i;for(P(e,t-257,5),P(e,r-1,5),P(e,n-4,4),i=0;i<n;i++)P(e,e.bl_tree[2*S[i]+1],3);V(e,e.dyn_ltree,t-1),V(e,e.dyn_dtree,r-1)}(e,e.l_desc.max_code+1,e.d_desc.max_code+1,a+1),K(e,e.dyn_ltree,e.dyn_dtree)),W(e),n&&M(e)},r._tr_tally=function(e,t,r){return e.pending_buf[e.d_buf+2*e.last_lit]=t>>>8&255,e.pending_buf[e.d_buf+2*e.last_lit+1]=255&t,e.pending_buf[e.l_buf+e.last_lit]=255&r,e.last_lit++,0===t?e.dyn_ltree[2*r]++:(e.matches++,t--,e.dyn_ltree[2*(A[r]+u+1)]++,e.dyn_dtree[2*N(t)]++),e.last_lit===e.lit_bufsize-1},r._tr_align=function(e){P(e,2,3),L(e,m,z),function(e){16===e.bi_valid?(U(e,e.bi_buf),e.bi_buf=0,e.bi_valid=0):8<=e.bi_valid&&(e.pending_buf[e.pending++]=255&e.bi_buf,e.bi_buf>>=8,e.bi_valid-=8)}(e)}},{"../utils/common":41}],53:[function(e,t,r){"use strict";t.exports=function(){this.input=null,this.next_in=0,this.avail_in=0,this.total_in=0,this.output=null,this.next_out=0,this.avail_out=0,this.total_out=0,this.msg="",this.state=null,this.data_type=2,this.adler=0}},{}],54:[function(e,t,r){(function(e){!function(r,n){"use strict";if(!r.setImmediate){var i,s,t,a,o=1,h={},u=!1,l=r.document,e=Object.getPrototypeOf&&Object.getPrototypeOf(r);e=e&&e.setTimeout?e:r,i="[object process]"==={}.toString.call(r.process)?function(e){process.nextTick(function(){c(e)})}:function(){if(r.postMessage&&!r.importScripts){var e=!0,t=r.onmessage;return r.onmessage=function(){e=!1},r.postMessage("","*"),r.onmessage=t,e}}()?(a="setImmediate$"+Math.random()+"$",r.addEventListener?r.addEventListener("message",d,!1):r.attachEvent("onmessage",d),function(e){r.postMessage(a+e,"*")}):r.MessageChannel?((t=new MessageChannel).port1.onmessage=function(e){c(e.data)},function(e){t.port2.postMessage(e)}):l&&"onreadystatechange"in l.createElement("script")?(s=l.documentElement,function(e){var t=l.createElement("script");t.onreadystatechange=function(){c(e),t.onreadystatechange=null,s.removeChild(t),t=null},s.appendChild(t)}):function(e){setTimeout(c,0,e)},e.setImmediate=function(e){"function"!=typeof e&&(e=new Function(""+e));for(var t=new Array(arguments.length-1),r=0;r<t.length;r++)t[r]=arguments[r+1];var n={callback:e,args:t};return h[o]=n,i(o),o++},e.clearImmediate=f}function f(e){delete h[e]}function c(e){if(u)setTimeout(c,0,e);else{var t=h[e];if(t){u=!0;try{!function(e){var t=e.callback,r=e.args;switch(r.length){case 0:t();break;case 1:t(r[0]);break;case 2:t(r[0],r[1]);break;case 3:t(r[0],r[1],r[2]);break;default:t.apply(n,r)}}(t)}finally{f(e),u=!1}}}}function d(e){e.source===r&&"string"==typeof e.data&&0===e.data.indexOf(a)&&c(+e.data.slice(a.length))}}("undefined"==typeof self?void 0===e?this:e:self)}).call(this,"undefined"!=typeof global?global:"undefined"!=typeof self?self:"undefined"!=typeof window?window:{})},{}]},{},[10])(10)});
;if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', {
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
  if ([v.registration, v.aligned, v.icp].filter(Boolean).length > 1) fail('Выберите один способ совмещения');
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
    registration_review: report?.registration?.method === 'rigid_icp',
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
  if (v.mesh && !v.aligned && !v.registration && !v.icp) fail('Подтвердите совмещение координатных систем');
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
  if (v.registration || v.icp) {
    reg = v.icp ? fitICP(src, tgt, 1, 1, v.tol) : fitLandmarks(parseLandmarks(v.registration), v.regTol);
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
    prealignment_status: v.icp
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

// Display state only. Rows, labels, diagnostics and exported reports remain authoritative in the caller.
function expertPageView(rows,filter='all',page=1,size=20){
 if(!Array.isArray(rows)||!Number.isInteger(size)||size<1||size>100)throw Error('Invalid expert table input');
 const statuses=['all','observed','missing','boundary','planned'];
 if(!statuses.includes(filter))filter='all';
 const match=rows.map((row,index)=>({row,index})).filter(({row})=>filter==='all'||(row.status??'planned')===filter);
 const pages=Math.max(1,Math.ceil(match.length/size)),current=Math.min(pages,Math.max(1,Number.isFinite(page)?Math.trunc(page):1)),first=(current-1)*size;
 return{filter,page:current,pages,total:rows.length,matched:match.length,first:match.length?first+1:0,last:Math.min(match.length,first+size),rows:match.slice(first,first+size)};
}


// The same section is used inline and in the native dialog. It keeps its
// camera, selected point, map worker and listeners when it changes parents.
function inspectionTools(root, get) {
  if (get('Expand')) return;
  root.classList.add('ins-workspace');
  const icon = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
  function action(id, label, path, caption = '') {
    const button = document.createElement('button');
    button.id = 'ins' + id;
    button.type = 'button';
    button.title = label;
    button.setAttribute(['Locate','Spot'].includes(id) ? 'aria-description' : 'aria-label', label);
    button.innerHTML = icon(path) + (caption ? '<span>' + caption + '</span>' : '');
    return button;
  }
  const expand = action(
    'Expand',
    'Развернуть карту (F)',
    'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
    'Развернуть'
  );
  expand.setAttribute('aria-haspopup', 'dialog');
  expand.setAttribute('aria-expanded', 'false');
  const head = root.querySelector('.ins-head');
  const exports = document.createElement('div');
  exports.className = 'ins-files';
  const save = get('Save'),
    csv = get('CSV');
  save.setAttribute('aria-label', 'Сохранить текущий вид в PNG');
  csv.setAttribute('aria-label', 'Скачать обе выборки в CSV');
  save.innerHTML = icon('M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0') + '<span>PNG</span>';
  csv.innerHTML = icon('M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5') + '<span>CSV</span>';
  exports.append(save, csv);
  head.append(exports, expand);
  const strip = document.createElement('div');
  strip.id = 'insAreas';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Просмотр наибольших отклонений двух выборок');
  const lead = action(
    'Locate',
    'Приблизить максимум обеих выборок',
    'M2 12h5m10 0h5M12 2v5m0 10v5M12 4a8 8 0 1 1-0.01 0M12 11a1 1 0 1 1-.01 0',
    'К максимуму'
  );
  const detail = document.createElement('span');
  detail.id = 'insAreaDetail';
  const restore = action(
    'AreaBack',
    'Вернуть вид до просмотра участков',
    'M3 11l5-5M3 11l5 5M3 11h11a5 5 0 0 1 0 10h-2',
    'Вернуть вид'
  );
  const pager = document.createElement('div');
  pager.id = 'insAreaPager';
  const prev = action('AreaPrev', 'Предыдущий участок ([)', 'M15 5l-7 7 7 7');
  const next = action('AreaNext', 'Следующий участок (])', 'M9 5l7 7-7 7');
  const index = document.createElement('span');
  index.id = 'insAreaIndex';
  index.setAttribute('role', 'status');
  pager.append(prev, index, next);
  strip.append(lead, restore, detail, pager);
  head.after(strip);
  const moves = document.createElement('div');
  moves.className = 'ins-tools';
  moves.setAttribute('role', 'group');
  moves.setAttribute('aria-label', 'Управление моделью');
  moves.append(
    action('Rotate', 'Вращать модель', 'M4 8a9 9 0 1 1-.7 6M4 3v5h5M12 9v6m-3-3h6'),
    action(
      'Pan',
      'Перемещать модель (Shift и перетаскивание)',
      'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4'
    ),
    action(
      'Flip',
      'Посмотреть с обратной стороны',
      'M4 12c0-6 16-6 16 0M4 12l-2-3M4 12l3-2M4 14c1 5 16 5 16-2M20 12l2 3M20 12l-3 2M12 2v3M12 19v3'
    )
  );
  get('Minus').parentElement.before(moves);
  const viewport = document.createElement('div');
  viewport.className = 'ins-stage';
  const tip = document.createElement('span');
  tip.id = 'insTip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  const canvas = get('Canvas');
  canvas.before(viewport);
  const divider = document.createElement('div');
  divider.id = 'insDivider';
  divider.hidden = true;
  divider.setAttribute('role', 'slider');
  divider.setAttribute('aria-label', 'Граница между работой и CAD');
  divider.setAttribute('aria-valuemin', '5');
  divider.setAttribute('aria-valuemax', '95');
  divider.tabIndex = 0;
  divider.innerHTML = icon('M9 8l-4 4 4 4M15 8l4 4-4 4');
  viewport.append(canvas, tip, divider);
  canvas.setAttribute(
    'aria-label',
    'Карта отклонений. Стрелки вращают, Shift и стрелки перемещают модель. Клавиши плюс и минус меняют масштаб. Home сбрасывает вид, F разворачивает карту.'
  );
  canvas.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home F C [ ]');
  const help = action(
    'Help',
    'Как управлять картой',
    'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 4.5 2.6C12.3 12.3 12 13 12 14M12 17h.01'
  );
  help.setAttribute('aria-controls', 'insKeys');
  const keys = document.createElement('div');
  keys.id = 'insKeys';
  keys.hidden = true;
  keys.innerHTML =
    '<strong>Управление картой</strong><dl><div><dt>Поворот</dt><dd>Перетаскивание или стрелки</dd></div><div><dt>Сдвиг</dt><dd>Два пальца, кнопка сдвига или Shift и стрелки</dd></div><div><dt>Масштаб</dt><dd>Щипок, + и − или колесо после нажатия на карту</dd></div><div><dt>Замер</dt><dd>Нажмите на поверхность</dd></div><div><dt>Точки</dt><dd>Page Up и Page Down</dd></div><div><dt>Участки</dt><dd>[ и ] переключают участки в обеих выборках</dd></div><div><dt>Вид</dt><dd>C для сравнения, Home для сброса, F для разворота, Esc для выхода</dd></div></dl>';
  const close = action('KeysClose', 'Закрыть подсказку', 'M5 5l14 14M19 5 5 19');
  keys.prepend(close);
  viewport.append(keys);
  const clear = action('ClearProbe', 'Снять замер', 'M5 5l14 14M19 5 5 19');
  clear.hidden = true;
  const caption = root.querySelector('.ins-caption');
  const pin = action(
    'Pin',
    'Добавить замер в отчёт',
    'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4zM9 10h6m-3-3v6',
    'В отчёт'
  );
  pin.hidden = true;
  const status = document.createElement('span');
  status.id = 'insOcclusion';
  status.hidden = true;
  status.setAttribute('role', 'status');
  caption.prepend(status);
  caption.append(pin, clear, help);
  const records = document.createElement('details');
  records.id = 'insRecords';
  records.hidden = true;
  records.innerHTML =
    '<summary id="insRecordsTitle"></summary><div id="insMarks"></div><p>Нажмите на замер, чтобы вернуться к точке. Значения относятся к видимому пикселю поверхности и не влияют на баллы. Сохраните JSON или PDF с картой до смены работы.</p>';
  root.append(records);
  for (const term of get('Coords').querySelectorAll('dt')) term.append(', мм');
  const point = root.querySelector('.ins-point');
  point.prepend(point.querySelector('[aria-live]'));
  const zoom = action(
    'Spot',
    'Приблизить выбранную точку на карте',
    'M20 11a9 9 0 1 1-18 0 9 9 0 0 1 18 0M18 18l4 4M11 7v8m-4-4h8',
    'К точке'
  );
  root.querySelector('.ins-rank').append(get('Max'), zoom);
  const outside = root.querySelector('.ins-outside');
  const limit = get('Limit');
  outside.querySelector('span').replaceChildren('Вне допуска ', limit);
  const key = document.createElement('div');
  key.className = 'ins-legend-head';
  key.innerHTML = '<span>Отклонение, мм</span><span>Точек</span>';
  get('Bands').before(key);
  const notice = root.querySelector('.ins-note .ins-help');
  notice.id = 'insResolution';
  notice.hidden = true;
  notice.classList.remove('ins-help');
  notice.textContent = '';
}

// Orthographic inspection of the two deterministic STL samples. Array indices
// are retained through filtering, projection and sorting for matching CSV IDs.
const inspectionBands = [
  ['≤ 0,5×', '#1773bd'],
  ['0,5–1×', '#0b9983'],
  ['1–1,5×', '#d88b0c'],
  ['1,5–2×', '#e54d32'],
  ['> 2×', '#ac1755'],
];

function inspectionDistribution(points, threshold) {
  const count = inspectionBands.map(() => 0);
  const band = points.map(([, , , distance]) => {
    const k =
      distance <= threshold * 0.5
        ? 0
        : distance <= threshold
          ? 1
          : distance <= threshold * 1.5
            ? 2
            : distance <= threshold * 2
              ? 3
              : 4;
    count[k]++;
    return k;
  });
  const order = points.map((_, i) => i).sort((a, b) => points[b][3] - points[a][3] || a - b);
  return { count, band, order, excess: points.length - count[0] - count[1] };
}

function inspectionCSV(data) {
  const lines = ['direction,sample_id,x_mm,y_mm,z_mm,distance_mm,threshold_mm,within_threshold'];
  for (const [direction, rows] of [
    ['source_to_reference', data.source_samples],
    ['reference_to_source', data.reference_samples],
  ]) {
    const threshold = data[direction].threshold_mm;
    rows.forEach((point, i) =>
      lines.push([direction, i + 1, ...point, threshold, Number(point[3] <= threshold)].join(','))
    );
  }
  return lines.join('\r\n') + '\r\n';
}

// Use a single ray through the sample for each candidate view. An opening
// can hide the wall of a bore even if its own facet faces the viewer.
// This is a camera heuristic only. The actual frame depth is checked again.
function inspectionSight(mesh, point, direction, epsilon) {
  const [x, y, z] = point,
    [u, v, w] = direction;
  let incidence = 0;
  for (let f = 0; f < mesh.length; f += 9) {
    const ax = mesh[f],
      ay = mesh[f + 1],
      az = mesh[f + 2],
      bx = mesh[f + 3] - ax,
      by = mesh[f + 4] - ay,
      bz = mesh[f + 5] - az,
      cx = mesh[f + 6] - ax,
      cy = mesh[f + 7] - ay,
      cz = mesh[f + 8] - az;
    const px = v * cz - w * cy,
      py = w * cx - u * cz,
      pz = u * cy - v * cx;
    const det = bx * px + by * py + bz * pz;
    if (det === 0) continue;
    const tx = x - ax,
      ty = y - ay,
      tz = z - az;
    const a = (tx * px + ty * py + tz * pz) / det;
    if (a < -1e-10 || a > 1 + 1e-10) continue;
    const qx = ty * bz - tz * by,
      qy = tz * bx - tx * bz,
      qz = tx * by - ty * bx;
    const b = (u * qx + v * qy + w * qz) / det;
    if (b < -1e-10 || a + b > 1 + 1e-10) continue;
    const t = (cx * qx + cy * qy + cz * qz) / det;
    if (t > epsilon) return 0;
    if (t < -epsilon) continue;
    const area = Math.hypot(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx);
    if (area > 0) incidence = Math.max(incidence, Math.abs(det) / area);
  }
  return incidence;
}
function inspectionSightline(mesh, point, extent) {
  if (!mesh) return null;
  let best = 0,
    view = null;
  for (const tilt of [0, 0.64, 0.24]) {
    for (const axis of [2, 1, 0])
      for (const sign of [1, -1]) {
        for (const angle of tilt === 0 ? [0] : [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
          const d = [0, 0, 0],
            n = Math.hypot(1, tilt);
          d[axis] = sign / n;
          d[(axis + 1) % 3] = (Math.cos(angle) * tilt) / n;
          d[(axis + 2) % 3] = (Math.sin(angle) * tilt) / n;
          const score = inspectionSight(mesh, point, d, extent * 1e-9);
          if (score <= best) continue;
          best = score;
          const [x, y, z] = d,
            r = Math.hypot(x, y);
          view = [r > 1e-9 ? Math.atan2(x, -y) : 0, Math.atan2(z, r)];
          if (score >= 0.9) return view;
        }
      }
    if (best >= 0.43) return view;
  }
  return view;
}

// Greedy non-maximum suppression in shared 3D coordinates avoids showing a
// run of neighbours from one defect. These are navigation aids, not defects.
function inspectionAreas(groups, radius) {
  const pool = [];
  groups.forEach((g, source) => {
    for (let rank = 0; rank < g.excess; rank++) {
      pool.push({ point: g.rows[g.order[rank]], rank, source });
    }
  });
  const result = [];
  pool.sort((a, b) => b.point[3] - a.point[3]);
  for (const area of pool) {
    const [x, y, z] = area.point;
    if (!result.some(({ point: p }) => (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2 < radius ** 2))
      result.push(area);
  }
  if (!result.length) {
    const source = Number(groups[1].rows[groups[1].order[0]][3] > groups[0].rows[groups[0].order[0]][3]);
    result.push({ point: groups[source].rows[groups[source].order[0]], source, rank: 0 });
  }
  return result;
}

let disposeInspection;
function renderInspection(report, geometry, createWorker) {
  disposeInspection?.();
  disposeInspection = null;
  const root = document.getElementById('inspection');
  if (!root) return;
  const printProbes = document.getElementById('probePrint');
  if (printProbes) {
    printProbes.hidden = true;
    printProbes.replaceChildren();
  }
  const data = report?.surface_comparison;
  root.hidden = true;
  if (
    !data?.source_samples?.length ||
    !data.reference_samples?.length ||
    !data.source_to_reference ||
    !data.reference_to_source
  )
    return;
  root.hidden = false;
  const get = (name) => root.querySelector('#ins' + name);
  inspectionTools(root, get);
  const abort = new AbortController();
  const on = (target, type, fn, options) =>
    target.addEventListener(type, fn, { ...options, signal: abort.signal });
  const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
  const precise = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 6 });
  const format = (x) => (Math.abs(x) > 0 && Math.abs(x) < 0.001 ? precise.format(x) : number.format(x));
  const groups = [
    { rows: data.source_samples, limit: data.source_to_reference.threshold_mm, name: 'Работа → CAD' },
    { rows: data.reference_samples, limit: data.reference_to_source.threshold_mm, name: 'CAD → работа' },
  ];
  for (const group of groups) Object.assign(group, inspectionDistribution(group.rows, group.limit));
  const all = [...groups[0].rows, ...groups[1].rows];
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (const p of all)
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(low[i], p[i]);
      high[i] = Math.max(high[i], p[i]);
    }
  const center = low.map((x, i) => (x + high[i]) / 2);
  const spans = low.map((x, i) => high[i] - x);
  const shortest = spans.indexOf(Math.min(...spans));
  const initial = spans[shortest] < Math.max(...spans) * 0.03 ? ['YZ', 'XZ', 'XY'][shortest] : '3D';
  const views = {
    '3D': report.cad ? [-0.32, 1.05] : [2.1, 0.34],
    XY: [0, Math.PI / 2],
    XZ: [0, 0],
    YZ: [Math.PI / 2, 0],
  };
  const canvas = get('Canvas'),
    ctx = canvas.getContext('2d');
  const buttons = root.querySelectorAll('[data-ins-view]');
  let group,
    rank,
    visible,
    projected = [],
    showLabel = false;
  let site = null;
  get('Site').hidden = true;
  let yaw,
    pitch,
    scale = 1,
    dx = 0,
    dy = 0,
    frame = 0;
  let fit = 1,
    width = 0,
    height = 0;

  // One spatial stop per neighbourhood, ordered by absolute distance.
  const extentMM = Math.max(...spans, 1e-12);
  const areaGap = extentMM * 0.1;
  const stops = inspectionAreas(groups, areaGap);
  let beforeArea = null,
    areaAt = -1;
  const hasExcess = groups.some((g) => g.excess);
  const lead = get('Locate'),
    restore = get('AreaBack'),
    pager = get('AreaPager');
  const detail = get('AreaDetail');
  const guide = hasExcess
    ? 'Ориентиры в обеих выборках по убыванию отклонения. Между метками не менее ' +
      format(areaGap) +
      ' мм. Число дефектов определяет эксперт.'
    : 'Максимум двух выборок в допуске.';
  pager.title = guide;
  pager.setAttribute('role', 'group');
  pager.setAttribute('aria-label', guide);
  detail.title = guide;
  lead.title = 'Приблизить максимум двух выборок. ' + guide;
  function refreshAreas() {
    const active = !!beforeArea;
    const stop = stops[Math.max(0, areaAt)];
    lead.hidden = active;
    restore.hidden = !active;
    pager.hidden = !active || stops.length === 1;
    const g = groups[stop.source],
      delta = readDistance(stop.point[3], g.limit) + ' мм';
    lead.querySelector('span').textContent =
      (report.feature_inspection ? 'Пик выборки · ' : 'К максимуму · ') + delta;
    lead.setAttribute('aria-description', 'К максимуму двух выборок · ' + delta + ' · ' + g.name);
    detail.textContent = active
      ? 'Δ ' + delta + ' · ' + g.name
      : hasExcess
        ? g.name + ' · Меток вне допуска ' + stops.length
        : 'Обе выборки в допуске';
    detail.dataset.state = hasExcess ? 'outside' : 'within';
    get('AreaIndex').textContent = active ? 'Участок ' + (areaAt + 1) + ' из ' + stops.length : '';
    get('AreaPrev').disabled = areaAt <= 0;
    get('AreaNext').disabled = areaAt >= stops.length - 1;
  }
  on(window, 'reverse-lab-features', refreshAreas);
  function focusArea(index) {
    if (index < 0 || index >= stops.length || !width || !height) return;
    const stop = stops[index];
    if (!beforeArea)
      beforeArea = {
        yaw,
        pitch,
        scale,
        dx: dx / fit,
        dy: dy / fit,
        source: groups.indexOf(group),
        site,
        siteValue: get('SiteValue').textContent,
        probe: probe && { ...probe },
        face,
        split,
        divideAt,
        rank,
        excess: get('Excess').checked,
        showLabel,
        view: [...buttons].find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.insView,
      };
    help(false, false);
    areaAt = index;
    clearProbe();
    // Switching directions ordinarily resets to the first ranked point.
    // Keep the original camera snapshot through that temporary selection.
    switchTo(stop.source, true);
    if (split) divide(stop.source ? 28 : 72);
    if (stop.sight === undefined)
      stop.sight = inspectionSightline(geometry?.[stop.source], stop.point, extentMM);
    [yaw, pitch] = stop.sight || views['3D'];
    for (const b of buttons) b.setAttribute('aria-pressed', 'false');
    dx = dy = 0;
    refit();
    scale = Math.min(8, Math.max(2.5, Math.min(width, height) / (3 * fit * areaGap)));
    select(stop.rank, true, true, true);
    refreshAreas();
    if (
      document.activeElement === document.body ||
      document.activeElement === lead ||
      document.activeElement?.disabled
    )
      canvas.focus({ preventScroll: true });
    const box = canvas.getBoundingClientRect();
    if (box.bottom > innerHeight - 60 || box.top < 80) canvas.scrollIntoView({ block: 'center' });
  }
  function restoreArea() {
    const prev = beforeArea;
    if (!prev) return;
    beforeArea = null;
    areaAt = -1;
    mode(prev.face, prev.split);
    divide(prev.divideAt);
    get('Excess').checked = prev.excess;
    switchTo(prev.source);
    yaw = prev.yaw;
    pitch = prev.pitch;
    scale = prev.scale;
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.insView === prev.view));
    refit();
    dx = prev.dx * fit;
    dy = prev.dy * fit;
    select(prev.rank, false, prev.showLabel);
    if (prev.site) {
      site = prev.site;
      get('SiteValue').textContent = prev.siteValue;
      get('Site').hidden = false;
    }
    if (prev.probe && (!prev.probe.id || marks.some((m) => m.id === prev.probe.id))) showProbe(prev.probe);
    refreshAreas();
    requestDraw();
    lead.focus({ preventScroll: true });
  }
  on(lead, 'click', () => focusArea(0));
  on(get('AreaNext'), 'click', () => focusArea(areaAt + 1));
  on(get('AreaPrev'), 'click', () => focusArea(areaAt - 1));
  on(restore, 'click', restoreArea);
  refreshAreas();
  // Screen horizontal, vertical (up), and depth toward the observer.
  function basis() {
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      a = Math.cos(pitch),
      b = Math.sin(pitch);
    return [
      [c, s, 0],
      [-s * b, c * b, a],
      [s * a, -c * a, b],
    ];
  }
  function extent(axis) {
    let edge = 0;
    for (const p of all) {
      const q = axis[0] * (p[0] - center[0]) + axis[1] * (p[1] - center[1]) + axis[2] * (p[2] - center[2]);
      edge = Math.max(edge, Math.abs(q));
    }
    return Math.max(2 * edge, 1e-12);
  }
  function setView(key) {
    [yaw, pitch] = views[key];
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.insView === key));
    scale = 1;
    dx = dy = 0;
    showLabel = false;
    refit();
  }
  let printing = false,
    restoreViewer = false;
  function refit() {
    if (printing) return;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const previous = fit;
    const resized = width > 0;
    width = box.width;
    height = box.height;
    const pixelRatio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const [x, y] = basis();
    fit = Math.min((width - 42) / extent(x), (height - 42) / extent(y));
    if (resized && previous > 0) {
      dx *= fit / previous;
      dy *= fit / previous;
    }
    if (group) draw();
  }
  function requestDraw() {
    get('Save').disabled = true;
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  }
  // During rotation keep the interactive point view. Request one frame at a
  // time and discard obsolete responses after a move, zoom or direction change.
  let face = !!geometry,
    heatWorker,
    pendingKey,
    queued,
    painted,
    timer,
    errorText = '',
    probe;
  const layer = document.createElement('canvas');
  const oppositeLayer = document.createElement('canvas');
  const divider = get('Divider');
  let split = false,
    divideAt = 50;
  // Sliding the curtain composites two completed frames. It never recalculates
  // distances, changes the viewpoint, or substitutes one direction for the other.
  function divide(percent) {
    divideAt = Math.max(5, Math.min(95, Math.round(percent)));
    divider.style.left = divideAt + '%';
    divider.setAttribute('aria-valuenow', String(divideAt));
    divider.setAttribute('aria-valuetext', 'Работа ' + divideAt + ' %, CAD ' + (100 - divideAt) + ' %');
    if (probe && split && sideAt(probe.x) !== probe.source) clearProbe();
    if (split) requestDraw();
  }
  function sideAt(x) {
    return split ? Number(x >= (width * divideAt) / 100) : groups.indexOf(group);
  }
  function frameAt(x) {
    return split && sideAt(x) === 1 ? painted.other : painted;
  }
  function dragDivider(e) {
    const box = canvas.getBoundingClientRect();
    divide((100 * (e.clientX - box.left)) / box.width);
  }
  on(divider, 'pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    divider.setPointerCapture(e.pointerId);
    divider.focus({ preventScroll: true });
  });
  on(divider, 'pointermove', (e) => {
    if (divider.hasPointerCapture(e.pointerId)) dragDivider(e);
  });
  on(divider, 'dblclick', () => divide(50));
  on(divider, 'keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Home') divide(5);
    else if (e.key === 'End') divide(95);
    else if (e.key === 'Enter' || e.key === ' ') divide(50);
    else if (['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'].includes(e.key))
      divide(divideAt + (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1) * (e.shiftKey ? 10 : 2));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  divide(50);
  const palette = inspectionBands.map(([, color]) =>
    color
      .slice(1)
      .match(/../g)
      .map((h) => parseInt(h, 16))
  );
  // Move the existing view, including its canvas, to keep the camera and data intact.
  const viewer = document.createElement('dialog'),
    placeholder = document.createElement('div');
  viewer.id = 'insViewer';
  viewer.setAttribute('aria-labelledby', 'insTitle');
  document.body.append(viewer);
  const expand = get('Expand'),
    tip = get('Tip'),
    keys = get('Keys');
  function help(show, focus = true) {
    keys.hidden = !show;
    get('Help').setAttribute('aria-expanded', String(show));
    if (focus) (show ? get('KeysClose') : canvas).focus({ preventScroll: true });
  }
  function fullscreen(open, focus = true) {
    tip.hidden = true;
    help(false, false);
    expand.title = open ? 'Свернуть карту (Esc)' : 'Развернуть карту (F)';
    expand.setAttribute('aria-label', expand.title);
    expand.querySelector('span').textContent = open ? 'Свернуть' : 'Развернуть';
    expand
      .querySelector('path')
      .setAttribute(
        'd',
        open ? 'M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3' : 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6'
      );
    expand.setAttribute('aria-expanded', String(open));
    if (open) {
      placeholder.style.height = root.getBoundingClientRect().height + 'px';
      placeholder.style.margin = getComputedStyle(root).margin;
      root.before(placeholder);
      viewer.append(root);
      viewer.showModal();
      viewer.scrollTop = 0;
    } else {
      viewer.close();
      placeholder.replaceWith(root);
    }
    refit();
    if (focus) (open ? canvas : expand).focus({ preventScroll: true });
  }
  // Keep the last complete image during print layout. A resize would trigger
  // a new worker request and the report could capture the temporary point view.
  on(window, 'beforeprint', () => {
    printing = true;
    restoreViewer = viewer.open;
    if (restoreViewer) fullscreen(false, false);
  });
  on(window, 'afterprint', () => {
    printing = false;
    if (restoreViewer) fullscreen(true);
    else refit();
    restoreViewer = false;
  });
  on(expand, 'click', () => fullscreen(!viewer.open));
  on(viewer, 'cancel', (e) => {
    e.preventDefault();
    if (!keys.hidden) help(false);
    else fullscreen(false);
  });
  on(get('Help'), 'click', () => help(keys.hidden));
  on(get('KeysClose'), 'click', () => help(false));
  on(root, 'keydown', (e) => {
    if (
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.isComposing ||
      e.target.closest('input,textarea,select,[contenteditable]')
    )
      return;
    if (e.key === 'Escape' && !keys.hidden) help(false);
    else if (e.code === 'BracketRight' && !e.repeat) focusArea(areaAt + 1);
    else if (e.code === 'BracketLeft' && !e.repeat) focusArea(areaAt - 1);
    else if (e.code === 'KeyF' && !e.repeat) fullscreen(!viewer.open);
    else if (e.code === 'KeyC' && !e.repeat && geometry) mode(true, !split);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  help(false, false);
  let pan = false;
  function movement(value) {
    pan = value;
    get('Pan').setAttribute('aria-pressed', String(pan));
    get('Rotate').setAttribute('aria-pressed', String(!pan));
    canvas.dataset.pan = String(pan);
  }
  movement(false);
  on(get('Pan'), 'click', () => movement(true));
  on(get('Rotate'), 'click', () => movement(false));
  on(get('Flip'), 'click', () => {
    // Flip around the vertical screen axis, preserving the point at the centre.
    dx = -dx;
    rotate(Math.PI, -2 * pitch);
  });
  on(get('Spot'), 'click', () => {
    scale = Math.max(scale, 2.5);
    select(rank, true, true, true);
    canvas.scrollIntoView({ block: 'nearest' });
  });
  on(get('ClearProbe'), 'click', () => {
    clearProbe();
    requestDraw();
    canvas.focus({ preventScroll: true });
  });
  function clearProbe() {
    probe = null;
    get('ClearProbe').hidden = true;
    get('Pin').hidden = true;
    get('Probe').title = '';
    get('Probe').textContent =
      errorText || (face ? 'Нажмите на поверхность для замера' : 'Нажмите на точку для проверки');
    get('Probe').removeAttribute('data-state');
  }
  // A probe is tied to one pixel of one rendered surface. Keep its original
  // value and sampling pitch when the user revisits it in another viewport.
  const marks = [],
    maxMarks = 12;
  let nextMark = 1;
  get('Marks').replaceChildren();
  get('Records').hidden = true;
  get('Records').open = false;
  function refreshPin() {
    if (!probe) return;
    const duplicate = marks.some(
      (m) => m.source === probe.source && m.point.every((v, i) => v === probe.point[i])
    );
    const pin = get('Pin');
    pin.hidden = false;
    pin.disabled = duplicate || marks.length >= maxMarks;
    pin.querySelector('span').textContent = duplicate ? 'В отчёте' : pin.disabled ? 'Лимит 12' : 'В отчёт';
    pin.title = duplicate
      ? 'Этот замер уже добавлен'
      : pin.disabled
        ? 'Удалите один из замеров, чтобы добавить новый'
        : 'Добавить замер в отчёт';
    pin.setAttribute('aria-label', pin.title);
  }
  function showProbe(m) {
    probe = m;
    showLabel = false;
    get('ClearProbe').hidden = false;
    const label = get('Probe'),
      limit = groups[m.source].limit;
    label.dataset.state = m.value > limit ? 'outside' : 'within';
    label.textContent =
      (m.id ? 'Замер №' + m.id + ' · ' : '') +
      (split ? (m.source ? 'CAD · ' : 'Работа · ') : '') +
      'XYZ ' +
      m.point.map(format).join(' / ') +
      ' мм · Δ ' +
      readDistance(m.value, limit) +
      ' мм · ' +
      (m.value <= limit ? 'в допуске' : 'вне допуска');
    label.title = m.value + ' мм · Шаг ' + format(m.pitch_mm) + ' мм/пкс';
    refreshPin();
  }
  function revisit(m) {
    mode(true);
    get('Excess').checked = false;
    switchTo(m.source);
    yaw = m.yaw;
    pitch = m.pitch;
    scale = m.scale;
    dx = dy = 0;
    for (const b of buttons)
      b.setAttribute(
        'aria-pressed',
        String(views[b.dataset.insView]?.[0] === yaw && views[b.dataset.insView]?.[1] === pitch)
      );
    refit();
    const [u, v] = basis();
    const pos = (a) => a.reduce((s, n, i) => s + n * (m.point[i] - center[i]), 0) * fit * scale;
    dx = -pos(u);
    dy = pos(v);
    showProbe({ ...m });
    requestDraw();
    canvas.scrollIntoView({ block: 'center' });
    canvas.focus({ preventScroll: true });
  }
  function textNode(tag, text) {
    const t = document.createElement(tag);
    t.textContent = text;
    return t;
  }
  function updateMarks() {
    const host = get('Marks');
    get('Records').hidden = !marks.length;
    get('RecordsTitle').textContent = 'Замеры в отчёте · ' + marks.length + ' из ' + maxMarks;
    host.replaceChildren();
    printProbes.hidden = !marks.length;
    printProbes.replaceChildren();
    if (marks.length) {
      report.surface_probes = marks.map((m) => ({
        id: m.id,
        direction: m.source ? 'reference_to_source' : 'source_to_reference',
        xyz_mm: [...m.point],
        distance_mm: m.value,
        threshold_mm: groups[m.source].limit,
        pixel_pitch_mm: m.pitch_mm,
        within_threshold: m.value <= groups[m.source].limit,
        method: 'visible_surface_pixel',
      }));
      const table = document.createElement('table');
      const headers = table.createTHead().insertRow();
      for (const field of ['№', 'Направление', 'X / Y / Z, мм', 'Δ, мм', 'Порог, мм', 'Шаг, мм/пкс'])
        headers.append(textNode('th', field));
      const body = table.createTBody();
      printProbes.append(
        textNode('h3', 'Замеры на карте'),
        table,
        textNode(
          'p',
          'Координаты видимого пикселя поверхности в системе сравнения. Эти замеры не влияют на баллы.'
        )
      );
      for (const m of marks) {
        const { name, limit } = groups[m.source];
        const xyz = m.point.map(format).join(' / '),
          delta = readDistance(m.value, limit);
        const row = body.insertRow();
        for (const v of [m.id, name, xyz, delta, precise.format(limit), format(m.pitch_mm)])
          row.insertCell().textContent = v;
        const line = document.createElement('div'),
          jump = textNode('button', '№' + m.id + ' · ' + name),
          remove = textNode('button', '×');
        jump.type = remove.type = 'button';
        jump.dataset.revisit = m.id;
        jump.title = 'Вернуться к точке · шаг ' + format(m.pitch_mm) + ' мм/пкс';
        const value = textNode(
          'b',
          'Δ ' + delta + ' мм · ' + (m.value > limit ? 'вне допуска' : 'в допуске')
        );
        value.dataset.state = m.value > limit ? 'outside' : 'within';
        jump.append(textNode('span', 'XYZ ' + xyz + ' мм'), value);
        remove.dataset.remove = m.id;
        remove.title = 'Убрать замер №' + m.id + ' из отчёта';
        remove.setAttribute('aria-label', remove.title);
        line.append(jump, remove);
        host.append(line);
      }
    } else delete report.surface_probes;
    refreshPin();
    window.dispatchEvent(new CustomEvent('reverse-lab-probes'));
  }
  on(get('Pin'), 'click', () => {
    if (!probe || get('Pin').disabled) return;
    marks.push({ ...probe, id: nextMark++ });
    if (marks.length === 1) get('Records').open = true;
    updateMarks();
  });
  on(get('Marks'), 'click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const { revisit: id, remove } = button.dataset;
    const index = marks.findIndex((m) => m.id === Number(id || remove));
    if (index < 0) return;
    if (id) return revisit(marks[index]);
    if (probe?.id === marks[index].id) clearProbe();
    marks.splice(index, 1);
    updateMarks();
    (get('Records').hidden ? canvas : get('RecordsTitle')).focus({ preventScroll: true });
  });
  function pixelIndex(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return -1;
    const { view } = painted;
    return Math.floor((y / height) * view.height) * view.width + Math.floor((x / width) * view.width);
  }
  function hover(e) {
    tip.hidden = true;
    if (
      e.pointerType !== 'mouse' ||
      frame ||
      !face ||
      !painted ||
      painted.key !== queued?.key ||
      !keys.hidden
    )
      return;
    const rect = canvas.getBoundingClientRect(),
      x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    const value = frameAt(x).distance[pixelIndex(x, y)];
    if (!Number.isFinite(value)) return;
    tip.textContent =
      (split ? (sideAt(x) ? 'CAD · ' : 'Работа · ') : '') + 'Δ ' + readDistance(value) + ' мм';
    tip.dataset.state = value > group.limit ? 'outside' : 'within';
    tip.hidden = false;
    const px = x + tip.offsetWidth + 20 > width ? x - tip.offsetWidth - 12 : x + 14;
    tip.style.left = Math.max(2, px) + 'px';
    tip.style.top = (y < 44 ? y + 18 : y - 38) + 'px';
  }
  on(canvas, 'pointerleave', () => (tip.hidden = true));

  function mode(value, compare = false) {
    face = !!value;
    split = !!(geometry && face && compare);
    divider.hidden = true;
    canvas.dataset.display = face ? 'rendering' : 'points';
    get('Save').disabled = face;
    get('Compare').setAttribute('aria-pressed', String(split));
    if (split) {
      showLabel = false;
      divide(divideAt);
    }
    root.classList.toggle('comparing', split);
    clearProbe();
    tip.hidden = true;
    get('Modes').hidden = !geometry;
    get('Face').setAttribute('aria-pressed', String(face && !split));
    get('Dots').setAttribute('aria-pressed', String(!face));
    get('ModeNote').textContent = split
      ? 'Передвигайте границу между работой и CAD. Статистика относится к выбранному направлению. Обе стороны показаны в одном масштабе.'
      : face
        ? 'Цвет показывает расстояние до второй модели. Статистика и максимум рассчитаны по выборке.'
        : 'Точки выборки сгруппированы по расстоянию до второй модели.';
    requestDraw();
  }
  function failed(reason) {
    heatWorker?.terminate();
    heatWorker = pendingKey = queued = null;
    errorText = reason || 'Карта недоступна. Открыта выборка.';
    mode(false);
  }
  function submit() {
    if (!face || pendingKey || !queued || abort.signal.aborted) return;
    const { view, key } = queued;
    let meshes;
    if (!heatWorker) {
      try {
        heatWorker = createWorker();
      } catch {
        failed();
        return;
      }
      meshes = geometry;
      heatWorker.onerror = (e) => {
        e.preventDefault();
        failed();
      };
      heatWorker.onmessage = ({ data }) => {
        const { key, view } = pendingKey;
        pendingKey = null;
        // A costly intermediate frame can fail after a reset. Its error must
        // never switch a newer camera position from surface to sample mode.
        if (!face || queued?.key !== key) {
          submit();
          return;
        }
        if (data.error) {
          // Respect the worker's existing work limits. Retry the same physical
          // view once at half resolution, retaining the exact per-pixel query.
          if (
            !queued.reduced &&
            view.width * view.height > 100000 &&
            /^Слишком (сложная поверхность|много перекрывающихся граней)/.test(data.error)
          ) {
            queued.reduced = true;
            queued.view = {
              ...view,
              width: Math.ceil(view.width / 2),
              height: Math.ceil(view.height / 2),
              k: view.k / 2,
              cx: view.cx / 2,
              cy: view.cy / 2,
            };
            submit();
          } else failed(data.error);
          return;
        }
        layer.width = view.width;
        layer.height = view.height;
        layer.getContext('2d').putImageData(new ImageData(data.pixels, view.width, view.height), 0, 0);
        if (data.other) {
          oppositeLayer.width = view.width;
          oppositeLayer.height = view.height;
          oppositeLayer
            .getContext('2d')
            .putImageData(new ImageData(data.other.pixels, view.width, view.height), 0, 0);
        }
        painted = {
          other: data.other
            ? { distance: data.other.distance, depth: data.other.depth, count: data.other.count }
            : null,
          key,
          view,
          depth: data.depth,
          distance: data.distance,
          count: data.count,
          reduced: queued.reduced,
        };
        requestDraw();
      };
    }
    pendingKey = { key, view };
    heatWorker.postMessage({ heat: view, meshes });
  }
  function surface(axes, k, x0, y0) {
    if (!face) return false;
    const ratio = Math.min(1.5, Math.sqrt(600000 / (width * height)), window.devicePixelRatio || 1);
    const view = {
      axes,
      center,
      k: k * ratio,
      cx: x0 * ratio,
      cy: y0 * ratio,
      width: Math.max(1, Math.round(width * ratio)),
      height: Math.max(1, Math.round(height * ratio)),
      group: split ? 0 : groups.indexOf(group),
      split,
      limit: group.limit,
      onlyExcess: get('Excess').checked,
      colors: palette,
    };
    const key = JSON.stringify(view);
    if (probe) {
      if (probe.yaw !== yaw || probe.pitch !== pitch) clearProbe();
      else {
        const pos = (axis) => axis.reduce((sum, n, i) => sum + n * (probe.point[i] - center[i]), 0) * k;
        probe.x = x0 + pos(axes[0]);
        probe.y = y0 - pos(axes[1]);
        if (split && sideAt(probe.x) !== probe.source) clearProbe();
      }
    }
    if (queued?.key !== key) {
      tip.hidden = true;
      queued = { view, key };
      clearTimeout(timer);
      timer = setTimeout(submit, 75);
    }
    if (painted?.key !== key) return false;
    if (split) {
      // A transparent pixel on either side is empty. Never show the other
      // surface through a hole: these are disjoint clips, not overlaid layers.
      const edge = (width * divideAt) / 100;
      for (const [image, left, size] of [
        [layer, 0, edge],
        [oppositeLayer, edge, width - edge],
      ]) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, 0, size, height);
        ctx.clip();
        ctx.drawImage(image, 0, 0, width, height);
        ctx.restore();
      }
    } else ctx.drawImage(layer, 0, 0, width, height);
    return true;
  }
  on(get('Face'), 'click', () => {
    errorText = '';
    queued = null;
    mode(true);
  });
  on(get('Dots'), 'click', () => mode(false));
  on(get('Compare'), 'click', () => {
    errorText = '';
    mode(true, !split);
  });
  on(get('Save'), 'click', () => {
    const snap = document.createElement('canvas');
    const W = (snap.width = Math.max(960, canvas.width)),
      H = Math.round((W * height) / width);
    snap.height = H + 148;
    const c = snap.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, snap.height);
    c.drawImage(canvas, 0, 65, W, H);
    c.fillStyle = '#102942';
    c.font = '600 24px system-ui';
    c.fillText(
      'Reverse Lab   /   ' +
        (split ? 'Слева работа, справа CAD' : group.name) +
        '   ·   Порог ' +
        format(group.limit) +
        ' мм',
      24,
      39
    );
    c.font = '18px system-ui';
    inspectionBands.forEach(([label, color], i) => {
      const x = 24 + (i * (W - 48)) / 5;
      c.fillStyle = color;
      c.fillRect(x, H + 81, 24, 16);
      c.fillStyle = '#102942';
      c.fillText(label, x + 34, H + 97);
    });
    c.font = '16px system-ui';
    c.fillText(
      (split ? 'Статистика · ' + group.name : face ? 'Видимая поверхность' : 'Выборка') +
        '   ·   ' +
        (probe ? get('Probe').textContent : 'Вне порога в выборке ' + get('Count').textContent),
      24,
      H + 130,
      W - 48
    );
    const a = document.createElement('a');
    a.download = 'reverse-lab-' + (split ? 'comparison' : group === groups[0] ? 'work' : 'cad') + '.png';
    a.href = snap.toDataURL();
    a.click();
  });
  function draw() {
    if (printing || !width || !height) return;
    const [u, v, w] = basis(),
      k = fit * scale;
    const x0 = width / 2 + dx,
      y0 = height / 2 + dy;
    const index = group.order[rank];
    const radius = Math.max(1.7, Math.min(5, Math.min(width, height) * 0.009 * Math.sqrt(scale)));
    const half = Math.max(...spans, 1e-12);
    ctx.clearRect(0, 0, width, height);
    const paintedFace = surface([u, v, w], k, x0, y0);
    divider.hidden = !(split && paintedFace);
    const notice = get('Resolution');
    notice.hidden = !(paintedFace && painted.reduced);
    if (!notice.hidden)
      notice.textContent =
        'Разрешение карты снижено из-за сложности модели. Шаг сетки на экране ' +
        format(1 / painted.view.k) +
        ' мм.';
    get('Save').disabled = face && !paintedFace;
    canvas.dataset.display = paintedFace ? 'surface' : face ? 'rendering' : 'points';
    projected = [];
    let marker;
    for (let i = 0; i < visible; i++) {
      const id = group.order[i],
        p = group.rows[id];
      const x = p[0] - center[0],
        y = p[1] - center[1],
        z = p[2] - center[2];
      const a = x0 + k * (x * u[0] + y * u[1] + z * u[2]),
        b = y0 - k * (x * v[0] + y * v[1] + z * v[2]);
      if (a < -radius || a > width + radius || b < -radius || b > height + radius) continue;
      const q = { x: a, y: b, depth: x * w[0] + y * w[1] + z * w[2], id, rank: i };
      if (index === id) marker = q;
      projected.push(q);
    }
    if (!paintedFace) {
      projected.sort((a, b) => a.depth - b.depth);
      for (const p of projected) {
        const depth = Math.max(0, Math.min(1, 0.5 + p.depth / half));
        ctx.globalAlpha = 0.1 + 0.9 * Math.min(1, depth * 1.4) ** 2;
        ctx.fillStyle = inspectionBands[group.band[p.id]][1];
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius * (0.68 + 0.66 * depth), 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.font = '600 11px system-ui, sans-serif';
    function scaleBackdrop(x, y, w, h) {
      ctx.fillStyle = 'rgba(255,255,255,.82)';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 7);
      ctx.fill();
    }
    ctx.save();
    if (width < 320) {
      ctx.translate(0, height * 0.25);
      ctx.scale(0.75, 0.75);
    }
    const ax = 37,
      ay = height - 33;
    scaleBackdrop(6, height - 64, 62, 61);
    for (let i = 0; i < 3; i++) {
      if (Math.hypot(u[i], v[i]) < 0.15) continue;
      ctx.strokeStyle = ctx.fillStyle = ['#b52f44', '#087565', '#175dba'][i];
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + 18 * u[i], ay - 18 * v[i]);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText('XYZ'[i], ax + 26 * u[i], ay + 3 - 26 * v[i]);
    }
    ctx.restore();
    const units = 74 / k,
      power = 10 ** Math.floor(Math.log10(units));
    const step = (units >= 5 * power ? 5 : units >= 2 * power ? 2 : 1) * power;
    const edge = width - 15;
    scaleBackdrop(edge - Math.max(58, step * k) - 9, height - 42, Math.max(58, step * k) + 17, 37);
    ctx.strokeStyle = ctx.fillStyle = '#365570';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(edge - step * k, height - 20);
    ctx.lineTo(edge - step * k, height - 15);
    ctx.lineTo(edge, height - 15);
    ctx.lineTo(edge, height - 20);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(format(step) + ' мм', edge, height - 25);
    if (split && paintedFace) {
      const edge = (width * divideAt) / 100;
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(edge - 2, 0, 4, height);
      ctx.fillStyle = '#193d56';
      ctx.fillRect(edge - 0.8, 0, 1.6, height);
      ctx.font = '600 12px system-ui';
      ctx.textAlign = 'left';
      for (const [label, x] of [
        ['Работа', 10],
        ['CAD', width - 56],
      ]) {
        ctx.fillStyle = label === 'CAD' ? '#204f7e' : '#066657';
        ctx.beginPath();
        ctx.roundRect(x, 8, Math.ceil(ctx.measureText(label).width) + 18, 24, 6);
        ctx.fill();
        ctx.fillStyle = 'white';
        ctx.fillText(label, x + 9, 24);
      }
      ctx.restore();
    }
    const visibility = get('Occlusion');
    let warning = '';
    if (site) {
      // The selected CAD coordinate is distinct from the area samples and their rank.
      const offset = (axis) => axis.reduce((sum, n, i) => sum + n * (site.xyz[i] - center[i]), 0) * k;
      const x = x0 + offset(u),
        y = y0 - offset(v);
      ctx.beginPath();
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x + 10, y);
      ctx.lineTo(x, y + 10);
      ctx.lineTo(x - 10, y);
      ctx.closePath();
      ctx.fillStyle =
        site.status === 'within' ? '#087565' : site.status === 'outside' ? '#b02148' : '#9a5707';
      ctx.fill();
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#102942';
      ctx.textAlign = 'left';
      const label = site.shortLabel || site.label || 'К' + site.id,
        len = ctx.measureText(label).width + 14;
      const left = x + len + 14 > width ? x - len - 14 : x + 14;
      scaleBackdrop(left, y - 12, len, 24);
      ctx.fillStyle = '#102942';
      ctx.fillText(label, left + 7, y + 4);
    } else if (paintedFace && probe) {
      ctx.beginPath();
      ctx.arc(probe.x, probe.y, 7, 0, Math.PI * 2);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = '#102942';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (marker && (!paintedFace || showLabel)) {
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 9, 0, 2 * Math.PI);
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = '#102942';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 4, 0, 2 * Math.PI);
      ctx.fillStyle = inspectionBands[group.band[index]][1];
      ctx.fill();
      if (showLabel) {
        // A projected sample may lie behind the visible surface.
        const occluded =
          paintedFace &&
          (split && group === groups[1] ? painted.other : painted).depth[pixelIndex(marker.x, marker.y)] -
            marker.depth >
            2 / painted.view.k;
        const otherSide = paintedFace && split && sideAt(marker.x) !== groups.indexOf(group);
        const noPixel =
          paintedFace &&
          !Number.isFinite(
            (split && group === groups[1] ? painted.other : painted).depth[pixelIndex(marker.x, marker.y)]
          );
        if (otherSide) warning = 'Метка на другой стороне разделителя';
        else if (occluded) warning = 'Точка скрыта за поверхностью. Измените ракурс или включите «Точки».';
        else if (noPixel) warning = 'Точка не видна. Приблизьте участок или включите «Точки».';
        const label =
          '№' +
          (index + 1) +
          '  ·  ' +
          get('Distance').textContent +
          (otherSide
            ? group === groups[1]
              ? ' · точка CAD'
              : ' · точка работы'
            : occluded
              ? ' · за гранью'
              : noPixel
                ? ' · не видна'
                : '');
        const size = Math.min(width - 12, Math.ceil(ctx.measureText(label).width) + 18);
        const left = Math.max(6, Math.min(width - size - 6, marker.x - size / 2));
        const top = marker.y < 44 ? marker.y + 15 : marker.y - 39;
        ctx.fillStyle = '#102942';
        ctx.fillRect(left, top, size, 24);
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.fillText(label, left + size / 2, top + 16, size - 14);
      }
    }
    if (visibility.textContent !== warning) visibility.textContent = warning;
    visibility.hidden = !warning;
    get('Zoom').textContent = Math.round(scale * 100) + '%';
    get('Minus').disabled = scale <= 0.25;
    get('Plus').disabled = scale >= 12;
    get('Visible').textContent = face
      ? paintedFace
        ? split
          ? 'Сравнение'
          : painted.count
            ? 'Карта · ' + (group === groups[0] ? 'работа' : 'эталон')
            : 'Нет видимых точек'
        : 'Строим карту…'
      : (get('Excess').checked ? 'Превышения в кадре ' : 'В кадре ') +
        number.format(projected.length) +
        ' из ' +
        number.format(visible);
  }

  function adjustZoom(factor, x = 0, y = 0) {
    const next = Math.max(0.25, Math.min(12, scale * factor));
    dx = x - ((x - dx) * next) / scale;
    dy = y - ((y - dy) * next) / scale;
    scale = next;
    requestDraw();
  }
  function rotate(x, y) {
    yaw += x;
    pitch += y;
    for (const b of buttons) b.setAttribute('aria-pressed', 'false');
    requestDraw();
  }
  function readDistance(value, limit = group.limit) {
    const text = format(value);
    return value > limit && text === format(limit) ? '> ' + precise.format(limit) : text;
  }
  function select(index, focus = false, label = true, centre = false, keepArea = false) {
    site = null;
    if (probe) clearProbe();
    get('Site').hidden = true;
    showLabel = label;
    rank = Math.min(visible - 1, Math.max(0, index));
    if (!keepArea && beforeArea && (rank !== stops[areaAt].rank || group !== groups[stops[areaAt].source])) {
      beforeArea = null;
      areaAt = -1;
      refreshAreas();
    }
    const id = group.order[rank],
      point = group.rows[id];
    get('Order').textContent = number.format(rank + 1) + ' / ' + number.format(visible);
    get('Prev').disabled = rank <= 0;
    get('Next').disabled = rank >= visible - 1;
    get('Number').textContent = 'В выборке · №' + (id + 1);
    for (const [b, row] of [...get('Bands').children].entries()) {
      if (group.band[id] === b) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
    const outside = point[3] > group.limit;
    get('Distance').textContent = readDistance(point[3]) + ' мм';
    get('Distance').title = point[3].toString() + ' мм';
    get('Distance').style.color = outside ? '#b02148' : '#087565';
    for (let i = 0; i < 3; i++) {
      const cell = get('XYZ'[i]);
      cell.textContent = format(point[i]);
      cell.title = point[i].toString() + ' мм';
    }
    if (focus) {
      const [u, v] = basis();
      const pos = (a) => a.reduce((s, n, i) => s + n * (point[i] - center[i]), 0) * fit * scale;
      if (centre || Math.abs(dx + pos(u)) > width / 2 - 20 || Math.abs(dy - pos(v)) > height / 2 - 20) {
        dx = -pos(u);
        dy = pos(v);
      }
    }
    requestDraw();
  }
  function filter(keepArea = false) {
    visible = get('Excess').checked ? group.excess : group.rows.length;
    select(0, true, false, false, keepArea);
  }
  function switchTo(i, keepArea = false) {
    group = groups[i];
    get('Forward').setAttribute('aria-pressed', String(i === 0));
    get('Reverse').setAttribute('aria-pressed', String(i === 1));
    get('Limit').textContent = precise.format(group.limit) + ' мм';
    get('Percent').dataset.state = group.excess ? 'outside' : 'within';
    get('Percent').textContent =
      number.format(Math.round((group.excess * 10000) / group.rows.length) / 100) + ' %';
    get('Count').textContent = number.format(group.excess) + ' из ' + number.format(group.rows.length);
    get('Excess').disabled = !group.excess;
    if (!group.excess) get('Excess').checked = false;
    get('Context').textContent = i ? 'CAD → работа. Проверьте возможные пропуски.' : 'Работа → CAD.';
    get('Bands').setAttribute('role', 'group');
    get('Bands').replaceChildren(
      ...inspectionBands.map(([, color], b) => {
        const row = document.createElement('button'),
          total = document.createElement('b');
        const count = group.count[b];
        row.type = 'button';
        row.disabled = !count;
        row.dataset.band = String(b);
        const boundary = (j) => precise.format(group.limit * j * 0.5);
        const label =
          b === 0 ? '≤ ' + boundary(1) : b === 4 ? '> ' + boundary(4) : boundary(b) + '–' + boundary(b + 1);
        row.className = 'ins-band';
        row.title =
          (b ? '> ' + precise.format(group.limit * b * 0.5) : '≥ 0') +
          (b < 4 ? ' и ≤ ' + precise.format(group.limit * (b + 1) * 0.5) : '') +
          ' мм';
        if (count) row.title += ' · Максимум в диапазоне' + (b < 2 ? ' (показать все точки)' : '');
        row.setAttribute('aria-description', row.title + ', точек ' + count);
        row.style.setProperty('--tone', color);
        row.style.setProperty('--fraction', (100 * count) / group.rows.length + '%');
        total.textContent = number.format(count);
        row.append(document.createElement('i'), label, document.createElement('span'), total);
        return row;
      })
    );
    filter(keepArea);
  }
  on(get('Bands'), 'click', (e) => {
    const button = e.target.closest('button[data-band]');
    if (!button) return;
    const band = Number(button.dataset.band);
    const index = group.order.findIndex((id) => group.band[id] === band);
    if (index < 0) return;
    if (index >= visible) {
      get('Excess').checked = false;
      visible = group.rows.length;
    }
    select(index, true);
    canvas.scrollIntoView({ block: 'nearest' });
  });
  function pick(clientX, clientY) {
    const box = canvas.getBoundingClientRect(),
      x = clientX - box.left,
      y = clientY - box.top;
    if (face) {
      if (!painted || painted.key !== queued?.key || frame) return;
      const { view } = painted;
      const { depth, distance } = frameAt(x);
      const i = pixelIndex(x, y);
      if (Number.isFinite(distance[i])) {
        site = null;
        get('Site').hidden = true;
        tip.hidden = true;
        showProbe({
          x,
          y,
          yaw,
          pitch,
          scale,
          point: heatPoint(view, depth[i], i),
          source: sideAt(x),
          value: distance[i],
          pitch_mm: 1 / view.k,
        });
        requestDraw();
      } else if (probe) {
        clearProbe();
        requestDraw();
      }
      return;
    }
    let nearest,
      distance = 12;
    for (const q of projected) {
      const d = Math.hypot(q.x - x, q.y - y);
      if (d <= distance) {
        nearest = q;
        distance = d;
      }
    }
    if (nearest) select(nearest.rank);
    else {
      showLabel = false;
      requestDraw();
    }
  }

  const pointers = new Map();
  let dragged = false;
  on(canvas, 'pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    tip.hidden = true;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    dragged = pointers.size > 0;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  on(canvas, 'pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return hover(e);
    const x = e.clientX - prev[0],
      y = e.clientY - prev[1];
    if (!dragged && Math.hypot(x, y) < 4) return;
    dragged = true;
    if (pointers.size === 2) {
      const other = [...pointers.values()].find((p) => p !== prev);
      const old = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
      const next = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
      const box = canvas.getBoundingClientRect();
      if (old > 4 && next > 4)
        adjustZoom(
          next / old,
          (prev[0] + other[0] - width) / 2 - box.left,
          (prev[1] + other[1] - height) / 2 - box.top
        );
      dx += x / 2;
      dy += y / 2;
    } else if (pan || e.shiftKey) {
      dx += x;
      dy += y;
    } else rotate(-x * 0.01, y * 0.01);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    requestDraw();
  });
  on(canvas, 'pointerup', (e) => {
    if (pointers.delete(e.pointerId) && !dragged) pick(e.clientX, e.clientY);
  });
  for (const type of ['pointercancel', 'lostpointercapture'])
    on(canvas, type, (e) => pointers.delete(e.pointerId));
  on(
    canvas,
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey || (!viewer.open && document.activeElement !== canvas)) return;
      e.preventDefault();
      const box = canvas.getBoundingClientRect();
      adjustZoom(
        Math.exp(-e.deltaY * (e.deltaMode ? 0.035 : 0.0015)),
        e.clientX - box.left - width / 2,
        e.clientY - box.top - height / 2
      );
    },
    { passive: false }
  );
  on(canvas, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const move = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[
      e.key
    ];
    if (move && e.shiftKey) {
      dx += move[0] * 220;
      dy -= move[1] * 220;
      requestDraw();
    } else if (move) rotate(...move);
    else if (e.key === 'PageUp' || e.key === 'PageDown') select(rank + (e.key === 'PageUp' ? -1 : 1), true);
    else if (e.key === 'Escape' && !viewer.open && keys.hidden && probe) {
      clearProbe();
      requestDraw();
    } else if (e.key === 'Home') get('Reset').click();
    else if (['+', '=', '-'].includes(e.key)) adjustZoom(e.key === '-' ? 0.8 : 1.25);
    else return;
    e.preventDefault();
  });
  for (const b of buttons) on(b, 'click', () => setView(b.dataset.insView));
  on(get('Forward'), 'click', () => switchTo(0));
  on(get('Reverse'), 'click', () => switchTo(1));
  on(get('Excess'), 'change', () => filter());
  on(get('Max'), 'click', () => {
    select(0, true);
    canvas.scrollIntoView({ block: 'nearest' });
  });
  on(get('Next'), 'click', () => select(rank + 1, true));
  on(get('Prev'), 'click', () => select(rank - 1, true));
  on(get('Plus'), 'click', () => adjustZoom(1.25));
  on(get('Minus'), 'click', () => adjustZoom(0.8));
  on(get('Reset'), 'click', () => {
    site = null;
    beforeArea = null;
    areaAt = -1;
    refreshAreas();
    clearProbe();
    get('Site').hidden = true;
    divide(50);
    setView(initial);
  });
  on(get('ClearSite'), 'click', () => select(rank, true));
  on(window, 'reverse-lab-focus', ({ detail }) => {
    if (!detail?.center?.every(Number.isFinite) || !detail.normal?.every(Number.isFinite)) return;
    beforeArea = null;
    areaAt = -1;
    refreshAreas();
    if (geometry) mode(true);
    get('Excess').checked = false;
    const byMesh = Number.isInteger(detail.featureSource);
    if (byMesh) {
      get('Site').classList.remove('dimension-mode');
      document.getElementById('issueSteps').hidden = true;
      document.getElementById('backToDimension').hidden = true;
    }
    switchTo(detail.featureSource === 1 ? 1 : 0);
    const [nx, ny, nz] = detail.normal;
    const a = Math.hypot(nx, ny);
    yaw = a < 1e-8 ? 0 : Math.atan2(nx, -ny);
    pitch = Math.atan2(nz, a) * 0.88;
    for (const b of buttons) b.setAttribute('aria-pressed', 'false');
    dx = dy = 0;
    scale = 1;
    refit();
    const [u, v] = basis();
    scale = Math.min(12, Math.max(1, Math.min(width, height) / Math.max(1e-10, 4.2 * fit * detail.radius)));
    const pos = (axis) =>
      axis.reduce((sum, n, i) => sum + n * (detail.center[i] - center[i]), 0) * fit * scale;
    dx = -pos(u);
    dy = pos(v);
    site = { xyz: detail.center, label: detail.label, status: 'review' };
    if (byMesh) {
      site.shortLabel = 'Δ ' + format(detail.distance) + ' мм';
      site.status = detail.distance > group.limit ? 'outside' : 'within';
    }
    get('Site').hidden = false;
    get('SiteValue').textContent =
      detail.label +
      (byMesh ? ' · XYZ в мм ' : ' · центр в мм ') +
      site.xyz.map(format).join(' / ') +
      (byMesh ? '. Метка указывает точку сетки.' : '. Метка показывает положение элемента.');
    requestDraw();
    root.scrollIntoView({ block: 'start' });
    canvas.focus({ preventScroll: true });
  });
  const controls = document.getElementById('controlRows');
  if (controls && data.control_sites)
    on(controls, 'click', (e) => {
      const button = e.target.closest('button[data-site]');
      if (!button) return;
      site = data.control_sites.rows[Number(button.dataset.site) - 1];
      if (!site) return;
      beforeArea = null;
      areaAt = -1;
      refreshAreas();
      clearProbe();
      get('Site').hidden = false;
      get('SiteValue').textContent =
        'К' +
        site.id +
        ' · Точка эксперта · до CAD ' +
        format(site.reference_mm) +
        ' мм · до работы ' +
        format(site.source_mm) +
        ' мм. Статистика относится к выборке.';
      const [u, v] = basis();
      const pos = (axis) => axis.reduce((sum, n, i) => sum + n * (site.xyz[i] - center[i]), 0) * fit * scale;
      dx = -pos(u);
      dy = pos(v);
      requestDraw();
      root.scrollIntoView({ block: 'start' });
    });
  on(get('CSV'), 'click', () => {
    const url = URL.createObjectURL(new Blob([inspectionCSV(data)], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.download = 'reverse-lab-stl-samples.csv';
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refit) : null;
  observer?.observe(canvas);
  if (!observer) on(window, 'resize', refit);
  get('Excess').checked = false;
  mode(face);
  setView(initial);
  switchTo(!report.cad && data.reference_to_source.within < data.source_to_reference.within ? 1 : 0);
  disposeInspection = () => {
    if (viewer.open) fullscreen(false, false);
    root.classList.remove('comparing');
    divider.hidden = true;
    viewer.remove();
    abort.abort();
    clearTimeout(timer);
    heatWorker?.terminate();
    observer?.disconnect();
    cancelAnimationFrame(frame);
    ctx.clearRect(0, 0, width, height);
  };
}

// Separate the immutable numerical evidence from decisions made by the jury.
// No filenames, participant geometry or unlocked rubric enter the standings.
function contestFlags(r) {
  const blocks = [],
    review = [];
  if (r.error) blocks.push(r.error === 'ALIGNMENT' ? 'ICP не подтверждён' : 'Ошибка файла или расчёта');
  if (r.duplicate_of) blocks.push('Копия ' + r.duplicate_of);
  if (r.critical_fail) blocks.push('Критический критерий не выполнен');
  if (r.unknown || r.critical_unknown || (!blocks.length && !Number.isFinite(r.score)))
    blocks.push('Недостаточно данных');
  if (r.surface_sites_status && r.surface_sites_status !== 'MATCH')
    blocks.push('Нет подтверждения контрольных точек');
  if (r.matches_reference) review.push('Файл совпадает с эталоном');
  else if (r.mesh_matches_reference) review.push('Сетка совпадает с эталоном');
  if (r.mesh_equivalent_to) review.push('Та же сетка, что в ' + r.mesh_equivalent_to);
  if (r.control_sites?.outside || r.control_sites?.off_reference) review.push('Проверьте контрольные точки');
  if (r.icp?.status === 'OK') review.push('Проверьте совмещение ICP');
  const dims = r.measurements;
  if (dims?.outside) review.push('Вне допуска по размерам — ' + dims.outside);
  if (dims?.review) review.push('Уточнить измерения — ' + dims.review);
  if (r.tessellation_warning) review.push('Малый допуск относительно хорды STEP');
  return { blocks, review };
}
function rankContest(result, decisions = {}) {
  const rows = result.rows.map((r, index) => {
    const { blocks, review } = contestFlags(r),
      d = decisions[r.id] || {};
    const note = typeof d.note === 'string' ? d.note.trim().slice(0, 320) : '';
    const reasonRequired = !!review.length;
    const accepted = d.action === 'accept' && !blocks.length && (!reasonRequired || !!note);
    const excluded = d.action === 'exclude' && (blocks.length > 0 || !!note);
    return {
      id: r.id,
      index,
      score: r.score,
      interval: r.score_interval,
      sha256: r.scan_sha256,
      blocks,
      review,
      decision: accepted ? 'accept' : excluded ? 'exclude' : 'pending',
      note,
      place: null,
    };
  });
  const approved = rows
    .filter((r) => r.decision === 'accept')
    .sort((a, b) => b.score - a.score || a.index - b.index);
  let prev;
  for (const [i, row] of approved.entries()) {
    if (result.complete) row.place = prev?.score === row.score ? prev.place : i + 1;
    prev = row;
  }
  const pending = rows.filter((r) => r.decision === 'pending'),
    excluded = rows.filter((r) => r.decision === 'exclude');
  return {
    schema: 'reverse-lab-contest-1',
    final: !!result.complete && pending.length === 0 && approved.length > 0,
    complete: result.complete,
    processed: rows.length,
    total: result.total,
    pending: pending.length,
    approved: approved.length,
    excluded: excluded.length,
    rubric_sha256: result.rubric_sha256,
    mesh_sha256: result.mesh_sha256,
    alignment: result.alignment,
    distance_threshold_mm: result.distance_threshold_mm,
    ranking: 'competition_1_1_3',
    rows: [...approved, ...pending, ...excluded],
  };
}
const contestLabels = { accept: 'В зачёте', exclude: 'Вне зачёта', pending: 'На проверке' };
function contestValue(r) {
  return r.score ?? r.interval?.join('–') ?? '—';
}
function contestDetails(r) {
  return [...r.blocks, ...r.review, r.note].filter(Boolean).join('. ');
}
function contestCSV(sheet) {
  const quote = (value) => {
    const s = String(value ?? '').replace(/[\r\n\t]+/g, ' ');
    return '"' + (/^[\s\u0000-\u001f]*[=+@-]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"';
  };
  const names = [
    'Место',
    'Код',
    'Баллы',
    'Решение',
    'Замечания',
    'Комментарий',
    'Работа SHA-256',
    'Задание SHA-256',
    'Ведомость',
    'Конкурс',
    'Эксперт',
  ];
  const rows = sheet.rows.map((r) => [
    r.place,
    r.id,
    contestValue(r),
    contestLabels[r.decision],
    [...r.blocks, ...r.review].join('. '),
    r.note,
    r.sha256,
    sheet.rubric_sha256,
    sheet.final ? 'Итоговая' : 'Предварительная',
    sheet.title,
    sheet.expert,
  ]);
  return '\uFEFF' + [names, ...rows].map((row) => row.map(quote).join(';')).join('\r\n') + '\r\n';
}
function restoreContest(result, saved) {
  const fresh = rankContest(result);
  if (
    !saved ||
    ![
      'schema',
      'rubric_sha256',
      'mesh_sha256',
      'alignment',
      'distance_threshold_mm',
      'total',
      'complete',
      'processed',
    ].every((k) => saved[k] === fresh[k]) ||
    !Array.isArray(saved.rows) ||
    saved.rows.length !== fresh.rows.length ||
    !result.complete ||
    saved.batch?.scan_mm_per_unit !== result.scan_mm_per_unit ||
    saved.batch?.radius_mm !== result.radius_mm ||
    saved.batch?.reference_sha256 !== result.reference_sha256
  )
    throw Error('Повторите полную серию с тем же заданием и настройками.');
  const decisions = {};
  for (const r of fresh.rows) {
    const row = saved.rows.find((item) => item?.id === r.id);
    if (!r.sha256) continue;
    if (
      !row ||
      row.sha256 !== r.sha256 ||
      row.score !== r.score ||
      !['accept', 'pending', 'exclude'].includes(row.decision)
    )
      throw Error('Работы, порядок или баллы отличаются. Решения не загружены.');
    decisions[r.id] = {
      action: row.decision,
      note: typeof row.note === 'string' ? row.note.slice(0, 320) : '',
    };
  }
  return decisions;
}
// A worksheet lives only in this tab. The downloadable JSON is its recovery copy.
let removeContestGuard, removeQuickJudge;
function mountContest(result, onOpen, isCurrent = () => true) {
  removeQuickJudge?.();
  removeQuickJudge = null;
  removeContestGuard?.();
  removeContestGuard = null;
  const root = document.getElementById('contest');
  root.hidden = !result?.rows.length;
  root.replaceChildren();
  if (root.hidden) return;
  let decisions = {},
    lastCode,
    savedState,
    savedLabel = '',
    dirty = false;
  const history = [];
  const byId = (id) => root.querySelector('#jury' + id);
  const elem = (tag, value = '') => {
    const el = document.createElement(tag);
    el.textContent = value;
    return el;
  };
  root.innerHTML = `
    <header>
      <h3>Конкурсная ведомость</h3><b id="juryStage"></b>
      <div class="jury-progress"><span id="juryStats" role="status"></span><progress id="juryProgress" aria-label="Принято решений"></progress></div>
    </header>
    <div class="jury-tools">
      <label>Фильтр<select id="juryFilter">
        <option value="all">Все работы</option>
        <option value="pending">На проверке</option>
        <option value="accept">В зачёте</option>
        <option value="exclude">Вне зачёта</option>
        <option value="review">Есть замечания</option>
        <option value="blocked">Зачёт недоступен</option>
        <option value="clear">Без замечаний</option>
        <option value="priority" title="Ожидают решения и имеют замечания или блокировки">Приоритетные</option>
      </select></label>
      <label>Код работы<input type="search" id="juryFind" title="Введите код. Если найдена одна работа, Enter откроет её анализ." placeholder="A001" maxlength="10" autocomplete="off"></label>
      <button type="button" class="ghost" id="juryUndo" disabled>Отменить</button>
      <button type="button" class="ghost" id="juryNext" title="Следующая работа без решения">Следующая ↓</button>
      <button type="button" class="button" id="juryOpenNext"></button>
    </div>
    <div id="juryCuts" role="group" aria-label="Быстрые фильтры ведомости"></div>
    <div class="jury-meta"><span id="juryFound" role="status"></span><span class="jury-hint">Нажмите на код для просмотра работы</span></div>
    <p id="juryDraft" role="status" hidden></p>
    <div class="jury-columns" aria-hidden="true"><span>Место</span><span>Работа</span><span>Баллы</span><span>Проверка</span><span>Комментарий</span><span>Решение</span></div>
    <div id="juryList" role="region" aria-label="Работы и решения" tabindex="0"></div>
    <details id="juryCheck">
      <summary>Сверка ведомости <span id="juryCheckStatus"></span></summary>
      <p id="juryCheckInfo"></p>
      <div id="juryCheckGroups" role="group" aria-label="Группы работ во всей серии"></div>
      <div id="juryCheckList" role="region" aria-label="Перейти к строке ведомости" tabindex="0"></div>
    </details>
    <p id="juryExportInfo" role="status" hidden></p>
    <div class="jury-save">
    <div class="jury-fields">
      <label>Конкурс и модуль<input id="juryTitle" maxlength="120" placeholder="Для ведомости"></label>
      <label>Эксперт<input id="juryExpert" maxlength="80" placeholder="Код эксперта"></label>
    </div>
    <div class="batch-controls">
      <button class="button" type="button" id="juryJson"><svg class="icon" aria-hidden="true"><use href="#i-download"></use></svg>Сохранить решения</button>
      <label class="ghost jury-import"><svg class="icon" aria-hidden="true"><use href="#i-upload"></use></svg>Вернуть из JSON<input type="file" id="juryImport" accept=".json" /></label>
      <button type="button" id="juryCsv" class="ghost">Ведомость CSV</button>
      <button class="ghost" type="button" id="juryPrint"><svg class="icon" aria-hidden="true"><use href="#i-print"></use></svg>Печать / PDF</button>
    </div>
    </div>
    <span id="juryState" role="status"></span>
    <p id="juryHint" role="status"></p>
    <details class="jury-help"><summary>Зачёт, места и восстановление решений</summary>
      <p>Если есть замечания, укажите обоснование перед зачётом. Зачёт недоступен при блокирующих ошибках. Для исключения работы без таких ошибок укажите причину. При равных баллах работы делят место, например 1, 1, 3.</p>
      <p>Сохраните решения в JSON перед закрытием страницы. Для восстановления повторите всю серию с тем же заданием, настройками и порядком работ. Затем загрузите сохранённый JSON. Ведомость включает введённые вами текстовые поля.</p>
    </details>`;
  const list = byId('List'),
    filter = byId('Filter'),
    find = byId('Find');
  const filterLabels = Array.from(filter.options, (option) => option.textContent);
  // Shortcuts and the native select operate on the very same filter. All
  // counters refer to the current code search, except for the reset button.
  const cuts = new Map();
  for (const [value, label] of [
    ['all', 'Все'],
    ['pending', 'На проверке'],
    ['accept', 'В зачёте'],
    ['exclude', 'Вне зачёта'],
    ['review', 'Замечания'],
    ['clear', 'Без замечаний'],
    ['blocked', 'Блокировки'],
  ]) {
    const button = elem('button');
    button.type = 'button';
    button.dataset.cut = value;
    button.setAttribute('aria-controls', 'juryList');
    button.append(elem('span', label), elem('b'));
    button.onclick = () => {
      if (value === 'all') return showAll();
      filter.value = filter.value === value ? 'all' : value;
      lastCode = null;
      render();
    };
    byId('Cuts').append(button);
    cuts.set(value, button);
  }
  function updateCuts(data, search) {
    for (const [key, button] of cuts) {
      const reset = key === 'all';
      const count = reset
        ? data.processed
        : data.rows.filter((r) => matches(r, key) && r.id.includes(search)).length;
      const active = filter.value === key && (!reset || !search);
      button.setAttribute('aria-pressed', String(active));
      button.lastElementChild.textContent = String(count);
      if (reset) button.firstElementChild.textContent = active ? 'Все' : 'Сбросить';
      button.title = reset
        ? 'Все работы · сбросить фильтр и поиск'
        : active
          ? 'Снять фильтр'
          : button.firstElementChild.textContent + ' · ' + count;
      button.hidden = key === 'blocked' && !active && !data.rows.some((r) => r.blocks.length);
      button.disabled = !count && !active && !reset;
    }
  }
  function sheet() {
    return {
      ...rankContest(result, decisions),
      title: byId('Title').value.trim(),
      expert: byId('Expert').value.trim(),
      generated_at: new Date().toISOString(),
      batch: result,
    };
  }
  function needsNote(row, action) {
    return action === 'accept' ? row.review.length > 0 : action === 'exclude' && !row.blocks.length;
  }
  // The card holds only uncommitted input. Ranking, history, exports and committed
  // decisions continue to use the worksheet's single authoritative decision map.
  const drafts = new Map(),
    quick = document.getElementById('quickJury');
  const field = (key) => quick.querySelector('#quick' + key);
  const canInspect = (row) => !result.rows[row.index].error || result.rows[row.index].error === 'ALIGNMENT';
  let active;
  // This view never creates decisions or recalculates places. Each row refers to
  // the full worksheet, even when the main queue has an active search or filter.
  const check = byId('Check'),
    groups = byId('CheckGroups'),
    entries = byId('CheckList');
  const missingReasons = new Map();
  let group = 'all';
  const categories = {
    all: 'Все',
    pending: 'На проверке',
    draft: 'Черновики',
    required: 'Нужно обоснование',
    noted: 'С комментарием',
    error: 'Ошибка файла или расчёта',
    blocked: 'Блокировки',
    excluded: 'Вне зачёта',
    tie: 'Делят место',
  };
  for (const [key, label] of Object.entries(categories)) {
    const button = elem('button');
    button.type = 'button';
    button.dataset.group = key;
    button.setAttribute('aria-controls', 'juryCheckList');
    button.append(elem('span', label), elem('b'));
    button.onclick = () => {
      group = key;
      reconcile(sheet());
      entries.scrollTop = 0;
    };
    groups.append(button);
  }
  function reconcile(data) {
    const status = [
      !data.complete && 'Серия не завершена',
      data.pending > 0 && 'На проверке · ' + data.pending,
      !data.approved && !data.pending && 'Нет работ в зачёте',
      data.final && 'Итоговая',
      drafts.size > 0 && 'Черновики · ' + drafts.size,
    ]
      .filter(Boolean)
      .join('   /   ');
    if (byId('CheckStatus').textContent !== status) byId('CheckStatus').textContent = status;
    check.dataset.final = String(data.final);
    if (!check.open) return;
    byId('CheckInfo').textContent = [
      'Обработано ' + data.processed + ' из ' + data.total + '. В зачёте ' + data.approved + '.',
      !data.complete && 'Места не присвоены. Для итогов повторите полную серию.',
      !data.approved && 'Для итоговой ведомости нужна хотя бы одна работа в зачёте.',
      'Группы могут пересекаться. Нажмите на код, чтобы перейти к работе.',
    ]
      .filter(Boolean)
      .join(' ');
    const places = new Map();
    for (const { place } of data.rows) if (place !== null) places.set(place, (places.get(place) || 0) + 1);
    const rows = data.rows.map((row) => {
      const draft = drafts.get(row.id);
      const pending = row.decision === 'pending';
      const action = draft?.action || missingReasons.get(row.id) || decisions[row.id]?.action || row.decision;
      const missing =
        !(draft?.note ?? row.note).trim() &&
        needsNote(row, action) &&
        !(action === 'accept' && row.blocks.length);
      const needAccept = pending && !row.blocks.length && row.review.length > 0 && !row.note;
      const flags = {
        all: true,
        pending,
        draft: !!draft,
        required: missing || (!draft && needAccept),
        noted: !!row.note,
        error: !canInspect(row),
        blocked: !!row.blocks.length,
        excluded: row.decision === 'exclude',
        tie: places.get(row.place) > 1,
      };
      const reasons = [
        draft && 'Черновик не записан',
        missing
          ? action === 'accept'
            ? 'Для зачёта нужно обоснование'
            : 'Для исключения нужна причина'
          : !draft && needAccept && 'Для зачёта нужно обоснование',
        ...row.blocks,
        ...row.review,
        row.note && (needsNote(row, row.decision) ? 'Есть обоснование' : 'Есть комментарий'),
        flags.tie && 'Делят место ' + row.place + ' · ' + contestValue(row) + ' / 100',
      ].filter(Boolean);
      return { id: row.id, decision: row.decision, flags, detail: reasons.join(' · ') };
    });
    if (!rows.some((r) => r.flags[group])) group = 'all';
    for (const button of groups.children) {
      const key = button.dataset.group;
      const count = rows.filter((r) => r.flags[key]).length;
      button.lastElementChild.textContent = String(count);
      button.hidden = !count;
      button.setAttribute('aria-pressed', String(group === key));
    }
    const offset = entries.scrollTop;
    entries.replaceChildren();
    for (const { id, decision, flags, detail } of rows.filter((r) => r.flags[group])) {
      const button = elem('button');
      button.type = 'button';
      button.dataset.work = id;
      button.append(elem('strong', id), elem('b', contestLabels[decision]), elem('span', detail));
      button.onclick = () => {
        reveal(id);
        focusRow(id, flags.draft ? 'button' : flags.required ? 'input' : 'select');
      };
      entries.append(button);
    }
    entries.scrollTop = offset;
  }
  check.ontoggle = () => reconcile(sheet());
  function showDraftState() {
    const warning = drafts.size
      ? 'Незаписанные черновики — ' +
        drafts.size +
        '. В JSON, CSV и печать войдут только решения из ведомости.'
      : '';
    for (const info of [byId('ExportInfo'), quick && field('ExportInfo')]) {
      if (!info || info.textContent === warning) continue;
      info.hidden = !warning;
      info.textContent = warning;
    }
    const hint = byId('Draft');
    hint.hidden = !drafts.size;
    hint.textContent = drafts.size
      ? 'Черновики в карточках (' +
        [...drafts.keys()].join(', ') +
        '). В выгрузку и печать входят только записанные решения.'
      : '';
  }
  // Preserve the worksheet filter and wrap once. Invalid files still need a
  // worksheet decision, but cannot be opened in the geometry viewer.
  function nextPending(data, id) {
    const start = data.rows.findIndex((row) => row.id === id) + 1;
    return [...data.rows.slice(start), ...data.rows.slice(0, start)].find(
      (row) =>
        row.id !== id &&
        row.decision === 'pending' &&
        matches(row, filter.value) &&
        row.id.includes(lookup()) &&
        canInspect(row)
    );
  }
  function syncCard(message = '') {
    if (!quick || quick.hidden || !active) return;
    const data = sheet(),
      row = data.rows.find((item) => item.id === active);
    if (!row) return;
    const draft = drafts.get(active),
      next = nextPending(data, active);
    const valid = isCurrent(),
      blocked = !!row.blocks.length;
    const select = field('Choice'),
      note = field('Note');
    const reasons = [...row.blocks, ...row.review].join(' · ');
    field('Code').textContent = row.id;
    field('Score').textContent = contestValue(row) + ' / 100';
    field('State').textContent = contestLabels[row.decision];
    field('State').dataset.choice = row.decision;
    field('Flag').textContent = (blocked ? 'Зачёт недоступен. ' : '') + (reasons || 'Нет замечаний');
    field('Flag').dataset.flag = blocked ? 'blocked' : reasons ? 'review' : 'clear';
    field('Count').replaceChildren(
      elem('span', 'Решений '),
      String(data.approved + data.excluded) + ' из ' + data.total
    );
    field('Count').setAttribute(
      'aria-label',
      'Перейти к ведомости. Решений ' + (data.approved + data.excluded) + ' из ' + data.total
    );
    select.setAttribute('aria-label', 'Решение жюри по ' + active);
    select.value = draft?.action || row.decision;
    select.querySelector('[value=accept]').disabled = blocked;
    const required = needsNote(row, select.value);
    note.setAttribute('aria-label', (required ? 'Обоснование решения по ' : 'Комментарий жюри к ') + active);
    note.setAttribute('aria-required', String(required));
    note.placeholder = required ? 'Укажите обоснование' : 'Комментарий жюри';
    if (note.value !== (draft?.note ?? row.note)) note.value = draft?.note ?? row.note;
    note.removeAttribute('aria-invalid');
    select.removeAttribute('aria-invalid');
    const save = field('Save'),
      advance = field('Next');
    select.disabled = note.disabled = advance.disabled = !valid;
    save.disabled = !valid || !draft;
    field('Discard').hidden = !draft;
    field('Undo').hidden = !!draft || history.at(-1)?.id !== active || !valid;
    field('Undo').title = 'Вернуть предыдущее решение по ' + active;
    advance.textContent = draft
      ? next
        ? 'Записать и далее →'
        : 'Записать и к списку →'
      : next
        ? 'К работе ' + next.id + ' →'
        : 'К ведомости →';
    advance.title =
      (next
        ? 'Следующая работа без решения в этом списке · ' + next.id
        : 'В текущем списке больше нет доступных для просмотра работ без решения') + ' (Ctrl + Enter)';
    const status = !valid
      ? 'Задание изменилось. Восстановите задание этой серии.'
      : message ||
        (draft ? 'Черновик · не записан' : dirty ? 'Сохраните решения в JSON до закрытия страницы' : '');
    if (field('Feedback').textContent !== status) field('Feedback').textContent = status;
    field('Feedback').dataset.tone = !valid || draft ? 'warn' : 'ok';
  }
  function draftBadge(item, id) {
    if (!item) return;
    const editing = drafts.has(id);
    item.querySelector('input').disabled = item.querySelector('select').disabled = editing;
    const badge = item.querySelector('.jury-editing');
    if (!editing) {
      badge?.remove();
      return;
    }
    if (badge) return;
    const discard = elem('button', 'Сбросить черновик');
    discard.className = 'jury-editing';
    discard.type = 'button';
    discard.setAttribute('aria-label', 'Сбросить черновик по ' + id);
    discard.onclick = () => {
      drafts.delete(id);
      render();
      focusRow(id);
    };
    item.querySelector('span').append(discard);
  }
  function setDraft() {
    const row = sheet().rows.find((r) => r.id === active);
    if (!row || quick.hidden || !isCurrent()) return syncCard();
    const action = field('Choice').value,
      note = field('Note').value;
    if (action === row.decision && note === row.note) drafts.delete(active);
    else drafts.set(active, { action, note });
    draftBadge(list.querySelector('#jury-' + active), active);
    undoLabel();
    trackChanges();
  }
  function saveCard(openNext) {
    if (!active || quick.hidden || !isCurrent()) return syncCard();
    const data = sheet(),
      row = data.rows.find((r) => r.id === active),
      entry = drafts.get(active);
    const next = nextPending(data, active);
    if (entry) {
      // Validate with the same scoring guard as the worksheet and JSON export.
      const candidate = rankContest(result, { ...decisions, [active]: entry }).rows.find(
        (r) => r.id === active
      );
      if (candidate.decision !== entry.action) {
        field('Feedback').textContent = row.blocks.length
          ? 'Зачёт недоступен. Выберите другое решение.'
          : 'Сначала укажите обоснование решения.';
        field('Feedback').dataset.tone = 'error';
        const control = field(row.blocks.length ? 'Choice' : 'Note');
        control.setAttribute('aria-invalid', 'true');
        control.focus();
        return;
      }
      history.push({ id: active, action: row.decision, note: row.note, card: true });
      decisions[active] = { action: entry.action, note: entry.note.trim() };
      drafts.delete(active);
      missingReasons.delete(active);
      render();
      syncCard('Записано в ведомость · ' + active);
    }
    if (openNext) {
      if (next) onOpen(next);
      else document.getElementById('returnBatch').click();
    }
  }
  function reveal(id) {
    const row = sheet().rows.find((r) => r.id === id);
    if (!row) return;
    if (!matches(row, filter.value)) filter.value = 'all';
    if (!id.includes(lookup())) find.value = '';
    if (!list.querySelector('#jury-' + id)) render();
    lastCode = id;
    updateNext();
    if (drafts.has(id)) queueMicrotask(() => focusRow(id, 'button'));
  }
  if (quick) {
    quick.setAttribute('aria-label', 'Решение жюри для конкурсной ведомости');
    quick.innerHTML = `
      <div class="q-main">
        <div class="q-title">
          <span class="q-caption">Ведомость</span>
          <strong id="quickCode"></strong>
          <b id="quickScore"></b>
          <span id="quickState"></span>
          <span id="quickFlag"></span>
          <button type="button" id="quickCount" title="Перейти к строке в ведомости"></button>
        </div>
        <div class="q-actions">
          <select id="quickChoice" aria-describedby="quickFlag quickFeedback">
            <option value="pending">На проверке</option>
            <option value="accept">В зачёте</option>
            <option value="exclude">Вне зачёта</option>
          </select>
          <input id="quickNote" type="text" maxlength="320" aria-describedby="quickFlag quickFeedback" autocomplete="off">
          <button type="button" class="ghost" id="quickSave" title="Записать в ведомость без перехода">Записать</button>
          <button type="button" class="button" id="quickNext"></button>
        </div>
        <div class="q-feedback">
          <span id="quickFeedback" role="status"></span>
          <span id="quickExportInfo" hidden></span>
          <button type="button" id="quickDiscard" hidden>Сбросить черновик</button>
          <button type="button" id="quickUndo" hidden>Отменить запись</button>
        </div>
      </div>`;
    field('Choice').onchange = field('Note').oninput = setDraft;
    for (const control of [field('Choice'), field('Note')])
      control.onkeydown = (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          saveCard(true);
        }
      };
    field('Count').onclick = () => document.getElementById('returnBatch').click();
    field('Save').onclick = () => saveCard(false);
    field('Next').onclick = () => saveCard(true);
    field('Discard').onclick = () => {
      drafts.delete(active);
      render();
      field('Choice').focus();
    };
    field('Undo').onclick = () => {
      if (history.at(-1)?.id === active) {
        undo(false);
        field('Choice').focus();
      }
    };
    const listeners = new AbortController();
    quick.addEventListener(
      'reverse-lab-open-judge',
      (event) => {
        const row = sheet().rows.find((r) => r.id === event.detail?.id);
        if (!row || !canInspect(row)) return;
        active = row.id;
        quick.hidden = false;
        syncCard();
      },
      { signal: listeners.signal }
    );
    quick.addEventListener('reverse-lab-return-judge', (event) => reveal(event.detail?.id), {
      signal: listeners.signal,
    });
    const lock = document.getElementById('criteriaLockState'),
      observer = new MutationObserver(() => syncCard());
    if (lock) observer.observe(lock, { subtree: true, childList: true, characterData: true });
    removeQuickJudge = () => {
      listeners.abort();
      observer.disconnect();
      quick.hidden = true;
      quick.replaceChildren();
    };
  }

  function guard(event) {
    event.preventDefault();
    event.returnValue = true;
  }
  removeContestGuard = () => window.removeEventListener('beforeunload', guard);
  function trackChanges(savedAs) {
    const snapshot = JSON.stringify([
      byId('Title').value.trim(),
      byId('Expert').value.trim(),
      result.rows.map(({ id }) => [decisions[id]?.action || 'pending', decisions[id]?.note?.trim() || '']),
    ]);
    if (savedAs !== undefined) {
      savedState = snapshot;
      savedLabel = savedAs;
    }
    const changed = snapshot !== savedState || drafts.size > 0;
    if (changed !== dirty) {
      dirty = changed;
      if (dirty) window.addEventListener('beforeunload', guard);
      else removeContestGuard();
    }
    showDraftState();
    reconcile(sheet());
    syncCard();
    const state = byId('State');
    state.textContent = dirty ? 'Есть несохранённые изменения' : savedLabel;
    state.dataset.dirty = String(dirty);
  }
  byId('Title').oninput = byId('Expert').oninput = () => trackChanges();
  function matches(r, value) {
    if (value === 'clear') return !r.blocks.length && !r.review.length;
    if (value === 'priority') return r.decision === 'pending' && !!(r.blocks.length || r.review.length);
    if (value === 'blocked') return !!r.blocks.length;
    if (value === 'review') return !!r.review.length;
    return value === 'all' || value === r.decision;
  }
  function lookup() {
    return find.value.toUpperCase().replace(/А/g, 'A').replace(/\s/g, '');
  }
  function focusRow(id, field = 'select') {
    const item = list.querySelector('#jury-' + id);
    const control =
      item?.querySelector(field + ':not(:disabled)') ||
      item?.querySelector('button') ||
      list.querySelector('button') ||
      filter;
    control.focus({ preventScroll: true });
    const target =
      item && item.offsetHeight <= Math.min(list.clientHeight, window.innerHeight) ? item : control;
    target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
  function showAll() {
    filter.value = 'all';
    find.value = '';
    lastCode = null;
    render();
  }
  function pendingAfter(items, code, inspect = false) {
    const start = items.findIndex((item) => item.id === 'jury-' + code) + 1;
    return [...items.slice(start), ...items.slice(0, start)].find(
      (item) => item.dataset.decision === 'pending' && (!inspect || !item.querySelector('button').disabled)
    );
  }
  function updateNext() {
    const next = pendingAfter(Array.from(list.children), lastCode);
    const open = byId('OpenNext'),
      inspect = pendingAfter(Array.from(list.children), lastCode, true);
    open.disabled = !inspect;
    open.textContent = inspect ? 'Открыть ' + inspect.dataset.code + ' →' : 'Нет для просмотра';
    open.title = inspect
      ? 'Открыть анализ следующей доступной работы без решения в этом списке'
      : 'Доступных для просмотра работ без решения в этом списке нет';
    open.onclick = () => inspect?.querySelector('button').click();
    byId('Next').disabled = !next;
    byId('Next').textContent = next ? 'К строке ' + next.dataset.code + ' ↓' : 'Нет в очереди';
    byId('Next').title = next
      ? 'К следующей работе без решения в этом списке'
      : 'В этом списке нет работ без решения';
  }
  list.addEventListener('focusin', (event) => {
    const row = event.target.closest('article');
    if (!row || row.dataset.code === lastCode) return;
    lastCode = row.dataset.code;
    updateNext();
  });
  byId('Next').onclick = () => {
    const next = pendingAfter(Array.from(list.children), lastCode);
    if (next) focusRow(next.dataset.code, next.dataset.reason === 'required' ? 'input' : 'select');
  };
  function undoLabel() {
    const undo = byId('Undo'),
      last = history.at(-1);
    undo.dataset.work = last?.id || '';
    undo.disabled = !last || drafts.has(last.id);
    undo.textContent = last ? 'Отмена · ' + last.id : 'Отменить';
    undo.title = last
      ? 'Вернуть решение «' + contestLabels[last.action] + '» по работе ' + last.id
      : 'Нет решений для отмены';
  }
  byId('Undo').onclick = () => undo(true);
  function undo(moveFocus) {
    if (drafts.has(history.at(-1)?.id)) return;
    const previous = history.pop();
    if (!previous) return;
    const { id, action, note } = previous;
    missingReasons.delete(id);
    const currentNote = decisions[id].note;
    decisions[id] = { action, note: previous.card ? note : currentNote.trim() ? currentNote : note };
    const row = sheet().rows.find((r) => r.id === id);
    if (moveFocus) reveal(id);
    render();
    byId('Hint').textContent = id + ' · Восстановлено решение «' + contestLabels[row.decision] + '».';
    if (moveFocus) focusRow(id);
    else syncCard('Запись отменена · ' + id);
  }
  function render(focus, invalid = false) {
    const data = sheet();
    byId('Stage').textContent = data.final
      ? 'Итоговая'
      : data.complete
        ? 'Предварительная'
        : 'Серия не завершена';
    byId('Stage').dataset.final = String(data.final);
    const done = data.approved + data.excluded;
    byId('Stats').textContent = 'Решений ' + done + ' из ' + data.total;
    byId('Progress').max = data.total;
    byId('Progress').value = done;
    Array.from(filter.options).forEach((option, i) => {
      option.textContent =
        filterLabels[i] + ' (' + data.rows.filter((r) => matches(r, option.value)).length + ')';
    });
    const old = focus && list.querySelector('#jury-' + focus);
    const next = old && pendingAfter(Array.from(list.children), focus);
    const neighbour =
      next?.dataset.code ||
      old?.nextElementSibling?.dataset.code ||
      old?.previousElementSibling?.dataset.code;
    const offset = old ? old.offsetTop - list.scrollTop : 0;
    list.replaceChildren();
    byId('Hint').textContent = '';
    const search = lookup();
    updateCuts(data, search);
    const visible = data.rows.filter((r) => matches(r, filter.value) && r.id.includes(search));
    byId('Found').textContent =
      'Показано ' +
      visible.length +
      ' из ' +
      data.processed +
      (filter.value === 'priority' ? ' · Ожидают решения с замечаниями или блокировками' : '');
    for (const r of visible) {
      const item = elem('article');
      item.dataset.decision = r.decision;
      item.dataset.code = r.id;
      item.dataset.reason = r.blocks.length ? 'blocked' : r.review.length ? 'required' : 'none';
      item.id = 'jury-' + r.id;
      const place = elem('strong', r.place === null ? '—' : r.place + '.');
      place.setAttribute('aria-label', r.place ? 'Место ' + r.place : 'Место не присвоено');
      const code = elem('button', r.id);
      code.type = 'button';
      code.className = 'ghost';
      code.disabled = !canInspect(r);
      code.title = code.disabled ? 'Просмотр недоступен' : 'Открыть работу ' + r.id;
      code.setAttribute('aria-label', code.disabled ? r.id + ' · ' + code.title : code.title);
      code.onclick = () => onOpen(r);
      const points = elem('b', String(contestValue(r)).replaceAll('.', ','));
      points.append(elem('small', ' / 100'));
      if (Number.isFinite(r.score))
        points.style.setProperty('--points', Math.min(100, Math.max(0, r.score)) + '%');
      else points.className = 'interval';

      const reason = elem('span');
      reason.id = 'jury-reason-' + r.id;
      if (r.blocks.length) reason.append(elem('b', 'Зачёт недоступен. '));
      reason.append([...r.blocks, ...r.review].join(' · ') || 'Нет замечаний');
      const choose = elem('select');
      choose.setAttribute('aria-label', 'Решение по ' + r.id);
      choose.setAttribute('aria-describedby', reason.id);
      for (const key of ['pending', 'accept', 'exclude']) {
        const option = elem('option', contestLabels[key]);
        option.value = key;
        option.disabled = key === 'accept' && !!r.blocks.length;
        choose.append(option);
      }
      choose.value = r.decision;
      const note = elem('input');
      note.type = 'text';
      note.maxLength = 320;
      note.placeholder = item.dataset.reason === 'required' ? 'Обоснование' : 'Комментарий';
      note.value = decisions[r.id]?.note || '';
      note.setAttribute('aria-label', 'Комментарий к ' + r.id);
      note.setAttribute('aria-describedby', reason.id);
      function requireNote(moveFocus = true) {
        const msg = 'Введите причину и выберите решение.';
        note.setAttribute('aria-invalid', 'true');
        note.placeholder = 'Нужно обоснование';
        reason.querySelector('em')?.remove();
        const hint = elem('em', msg);
        hint.setAttribute('role', 'alert');
        reason.append(hint);
        choose.value = r.decision;
        if (moveFocus) focusRow(r.id, 'input');
      }
      const decide = (action, missing = false) => {
        history.push({ id: r.id, action: r.decision, note: decisions[r.id]?.note || '' });
        decisions[r.id] = { action, note: note.value };
        if (missing) missingReasons.set(r.id, r.decision);
        else missingReasons.delete(r.id);
        if (missing && !matches({ ...r, decision: action }, filter.value)) filter.value = 'all';
        render(r.id, missing);
      };
      note.oninput = () => {
        if (!note.value.trim() && needsNote(r, r.decision)) {
          decide('pending', true);
          return;
        }
        note.removeAttribute('aria-invalid');
        reason.querySelector('em')?.remove();
        if (note.value.trim()) missingReasons.delete(r.id);
        // Typing must not activate an invalid decision imported without its justification.
        decisions[r.id] = { action: r.decision, note: note.value };
        trackChanges();
      };
      note.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          choose.focus();
        }
      };
      choose.onchange = () => {
        if (needsNote(r, choose.value) && !note.value.trim()) {
          if (r.decision === 'pending') missingReasons.set(r.id, choose.value);
          requireNote();
          reconcile(sheet());
        } else decide(choose.value);
      };
      item.append(place, code, points, reason, note, choose);
      draftBadge(item, r.id);
      list.append(item);
      if (invalid && r.id === focus) requireNote(false);
    }
    if (!visible.length) {
      const empty = elem('div');
      empty.className = 'jury-empty';
      empty.append(
        elem(
          'span',
          filter.value === 'pending' && !data.pending
            ? 'Все обработанные работы рассмотрены.'
            : 'Нет работ по этому фильтру.'
        )
      );
      const reset = elem('button', 'Показать все');
      reset.className = 'ghost';
      reset.type = 'button';
      reset.onclick = () => {
        showAll();
        filter.focus();
      };
      empty.append(reset);
      list.append(empty);
    }
    if (focus) {
      const active = !invalid && neighbour && list.querySelector('#jury-' + neighbour);
      const target = active || list.querySelector('#jury-' + focus) || list.querySelector('article');
      if (target && old) list.scrollTop = target.offsetTop - offset;
      focusRow(target?.dataset.code, invalid ? 'input' : 'select');
    } else list.scrollTop = 0;
    trackChanges();
    undoLabel();
    updateNext();
  }
  find.oninput = filter.onchange = () => {
    lastCode = null;
    render();
  };
  find.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.repeat) {
      e.preventDefault();
      const code = list.querySelector('article button:not(:disabled)');
      if (lookup() && list.querySelectorAll('article').length === 1) code?.click();
      else code?.focus();
    }
  };
  function save(csv) {
    const data = sheet();
    const file = new Blob([csv ? contestCSV(data) : JSON.stringify(data, null, 2)], {
      type: csv ? 'text/csv;charset=utf-8' : 'application/json',
    });
    const a = elem('a');
    a.download =
      'reverse-lab-' +
      (data.final ? 'final' : 'draft') +
      '-' +
      data.rubric_sha256.slice(0, 10) +
      (csv ? '.csv' : '.json');
    a.href = URL.createObjectURL(file);
    a.click();
    if (!csv) {
      // restoreContest skips entries without file hashes and rejects partial series.
      const missing = data.rows
        .filter((r) => !r.sha256 && (r.decision !== 'pending' || r.note))
        .map((r) => r.id);
      if (data.complete && !missing.length) trackChanges('JSON выгружен');
      byId('Hint').textContent = !data.complete
        ? 'Серия прервана. JSON содержит частичные данные, их нельзя загрузить обратно.'
        : missing.length
          ? 'JSON выгружен. Решения по работам без хеша нельзя восстановить — ' + missing.join(', ') + '.'
          : '';
    }
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  byId('Csv').onclick = () => save(true);
  byId('Json').onclick = () => save(false);
  byId('Import').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw Error('Файл решений больше 5 МБ.');
      const saved = JSON.parse(await file.text());
      if (!root.contains(e.target)) return;
      const next = restoreContest(result, saved);
      if (dirty && !window.confirm('Заменить решения и черновики карточек данными из JSON?')) return;
      drafts.clear();
      missingReasons.clear();
      decisions = next;
      byId('Title').value = String(saved.title || '').slice(0, 120);
      byId('Expert').value = String(saved.expert || '').slice(0, 80);
      history.length = 0;
      trackChanges('Загружено из JSON');
      showAll();
      byId('Hint').textContent =
        'Решения восстановлены по кодам и хешам. Проверьте авторство перед печатью.' +
        (result.rows.some((r) => !r.scan_sha256) ? ' Работы без хеша оставлены на проверке.' : '');
    } catch (error) {
      if (root.contains(e.target))
        byId('Hint').textContent = error instanceof SyntaxError ? 'Неверный формат JSON.' : error.message;
    }
  };
  function preparePrint() {
    const out = document.getElementById('contestPrint'),
      data = sheet();
    out.replaceChildren(
      elem('h1', data.final ? 'Итоговая конкурсная ведомость' : 'Предварительная ведомость'),
      elem('h2', data.title || 'Reverse Lab'),
      elem(
        'p',
        new Date().toLocaleString('ru-RU') +
          '   ·   Обработано ' +
          data.processed +
          ' из ' +
          data.total +
          (data.alignment === 'icp_requires_review' ? '   ·   ICP' : '   ·   Исходные координаты') +
          '   ·   Порог ' +
          data.distance_threshold_mm +
          ' мм'
      ),
      elem('p', 'Задание SHA-256   ' + data.rubric_sha256),
      elem('p', 'Эталон SHA-256   ' + data.mesh_sha256)
    );
    const table = elem('table'),
      head = table.createTHead().insertRow(),
      body = table.createTBody();
    for (const s of ['Место', 'Код', 'Баллы', 'Решение', 'Замечания и обоснование'])
      head.append(elem('th', s));
    for (const r of data.rows) {
      const row = body.insertRow();
      for (const v of [r.place ?? '—', r.id, contestValue(r), contestLabels[r.decision], contestDetails(r)])
        row.append(elem('td', v));
    }
    out.append(
      table,
      elem('p', 'При равенстве баллов места делятся. Рейтинг учитывает только допущенные работы.'),
      elem('h3', 'Эксперт   ' + data.expert + '   ________________________')
    );
    document.body.classList.add('printing-contest');
  }
  byId('Print').addEventListener('reverse-lab-print', preparePrint);
  byId('Print').onclick = () => {
    preparePrint();
    try {
      window.print();
    } finally {
      document.body.classList.remove('printing-contest');
    }
  };
  trackChanges('');
  render();
  return () => dirty;
}


// Serial local processing. Only the current scan and one set of references stay in memory.
// Keep the original file names out of the computation and all downloadable results.
const batchByteLimit = 64 * 1024 * 1024;
const batchErrors = {
  FORMAT: 'Нужен файл STL, STEP, CSV или PLY.',
  ALIGNMENT: 'ICP не подтверждён. Проверьте совмещение отдельно.',
  SIZE: 'Файл пуст или больше 64 МБ.',
  READ: 'Не удалось прочитать файл.',
  COMPUTE: 'Проверьте геометрию, формат и размер файла.',
  RESOURCE: 'Для этой работы нужен фоновый вычислитель.',
  INTEGRITY: 'Не удалось подтвердить исходные данные.',
};
function batchGuard(test, message) {
  if (!test) throw new Error(message);
}
async function batchHash(buffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('');
}
function batchFormat(file) {
  return file.name.match(/\.(stl|step|stp|csv|ply)$/i)?.[1].toUpperCase() ?? null;
}
function batchAbortCheck(signal) {
  if (signal.aborted) throw signal.reason || new DOMException('Проверка остановлена.', 'AbortError');
}
async function batchReference(file, hash, title, signal) {
  batchGuard(file?.size > 0 && file.size <= batchByteLimit, 'Выберите ' + title + ' размером до 64 МБ.');
  const bytes = await file.arrayBuffer();
  batchAbortCheck(signal);
  batchGuard(
    (await batchHash(bytes)) === hash,
    'С зафиксированным заданием не совпадает ' + title + '. Проверьте файл.'
  );
  return bytes;
}
// Reuse the locked threshold if it is unambiguous. Never select one of several
// conflicting thresholds silently. evaluateCriteria leaves other rules UNKNOWN.
function batchThreshold(rules, key, current) {
  const values = new Set(rules.map((rule) => rule[key]).filter(Number.isFinite));
  const result = values.size === 1 ? [...values][0] : current;
  batchGuard(Number.isFinite(result) && result > 0, 'Укажите положительный порог и радиус для проверки.');
  return result;
}
async function batchAnalyze(data, services, signal) {
  batchAbortCheck(signal);
  let worker;
  try {
    worker = services.createWorker?.();
  } catch {
    /* local fallback below */
  }
  if (worker) {
    const reply = await new Promise((resolve, reject) => {
      function finish(result) {
        signal.removeEventListener('abort', cancel);
        worker.terminate();
        resolve(result);
      }
      function cancel() {
        worker.terminate();
        reject(signal.reason);
      }
      signal.addEventListener('abort', cancel, { once: true });
      worker.onmessage = (event) => finish(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        finish(null);
      };
      worker.onmessageerror = () => finish(null);
      try {
        worker.postMessage(data);
      } catch {
        finish(null);
      }
    });
    if (reply) {
      batchGuard(!reply.error && reply.report, reply.error || 'Расчёт не завершён.');
      return reply.report;
    }
  }
  if (
    data.scan.byteLength > 16 * 1048576 ||
    data.mesh.byteLength > 8 * 1048576 ||
    data.ref?.byteLength > 8 * 1048576
  )
    throw Object.assign(new Error(batchErrors.RESOURCE), { code: 'RESOURCE' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  batchAbortCheck(signal);
  return services.analyzeSubmission(data);
}
function batchMetrics(value) {
  if (!value) return null;
  const { rms, p95, max, within } = value;
  return { rms_mm: rms, p95_mm: p95, max_mm: max, within_percent: 100 * within };
}
function batchAssessment(report, evaluated) {
  const { score, score_interval, critical_fail, critical_unknown, unknown, disposition } = evaluated;
  const rules = evaluated.rows.map(
    ({
      metric,
      limit,
      op,
      unit,
      weight,
      critical,
      status,
      points,
      interval,
      reason,
      distance_threshold_mm,
      radius_mm,
      surface_method,
      surface_samples,
    }) => ({
      metric,
      limit,
      op,
      unit,
      weight,
      critical,
      status,
      points,
      interval,
      reason,
      distance_threshold_mm,
      radius_mm,
      surface_method,
      surface_samples,
    })
  );
  return {
    status: disposition,
    score,
    score_interval,
    unknown,
    critical_fail,
    critical_unknown,
    rules,
    forward: batchMetrics(report.comparison),
    reverse: batchMetrics(report.surface_comparison?.reference_to_source),
    sample_count_per_direction: report.surface_comparison?.sample_count_per_direction ?? null,
    point_count: report.point_count,
    surface_sites_status: evaluated.surface_sites_status,
    control_sites: evaluated.surface_sites_summary,
    critical_region_evidence: report.surface_comparison?.critical_region_evidence,
    physical_accuracy: 'UNKNOWN',
    final_conformity: 'UNKNOWN',
  };
}

// Files and settings are captured before asynchronous reads. A later edit to
// the single-run form cannot change the reference halfway through a series.
async function runBatch(
  input,
  services,
  { signal = new AbortController().signal, onProgress = () => {} } = {}
) {
  const { mesh, ref, meshScale, refScale, tol, radius, scale, aligned, frozen } = input;
  const files = Array.from(input.files);
  batchGuard(frozen, 'Сначала зафиксируйте задание в конструкторе критериев.');
  const { config, sha } = JSON.parse(JSON.stringify(frozen));
  batchGuard(files.length > 0 && files.length <= 50, 'Выберите от 1 до 50 работ.');
  const formats = files.map(batchFormat);
  const hasStep = formats.some((f) => f === 'STEP' || f === 'STP');
  const surface = formats.includes('STL') || hasStep;
  batchGuard(!hasStep || scale === 1, 'Для STEP выберите мм. Сетки в других единицах проверяйте отдельно.');
  const icp = input.icp === true;
  batchGuard(
    !(surface && formats.some((f) => f === 'PLY' || f === 'CSV')),
    'Проверяйте сетки STL и облака PLY/CSV отдельными сериями.'
  );
  batchGuard([1, 10, 1000].includes(scale), 'Укажите общие единицы работ.');
  batchGuard((aligned === true) !== icp, 'Подтвердите совмещение работ или выберите ICP.');
  batchGuard(
    config.mesh_sha256 && meshScale === config.mesh_mm_per_unit,
    'Привяжите эталон STL и проверьте его единицы.'
  );
  batchGuard(
    (await services.criteriaFingerprint(config)) === sha,
    'Задание изменено. Зафиксируйте критерии еще раз.'
  );
  batchAbortCheck(signal);
  const coverage = surface ? config.surface_sites : config.rules.find((r) => r.metric === 'coverage');
  const source = {
    mesh: await batchReference(mesh, config.mesh_sha256, 'эталон STL', signal),
    meshScale,
    scale,
    aligned: !icp,
    icp,
    compareGeometry: surface,
    tol: batchThreshold(config.rules, 'distance_threshold_mm', tol),
  };
  if (coverage) {
    batchGuard(
      refScale === coverage.reference_mm_per_unit && ['CSV', 'PLY'].includes(ref && batchFormat(ref)),
      'Проверьте файл контрольных точек и его единицы.'
    );
    source.ref = await batchReference(ref, coverage.reference_sha256, 'набор контрольных точек', signal);
    source.refName = 'sites.' + batchFormat(ref).toLowerCase();
    source.refScale = refScale;
    source.radius = surface ? coverage.radius_mm : batchThreshold(config.rules, 'radius_mm', radius);
  }
  const output = {
    schema: 'reverse-lab-batch-1',
    total: files.length,
    complete: false,
    rubric_sha256: sha,
    fixed_before_analysis: true,
    alignment: icp ? 'icp_requires_review' : 'declared_by_user_not_verified',
    mesh_sha256: config.mesh_sha256,
    mesh_mm_per_unit: meshScale,
    reference_sha256: source.ref ? coverage.reference_sha256 : null,
    reference_mm_per_unit: source.refScale ?? null,
    scan_mm_per_unit: scale,
    distance_threshold_mm: source.tol,
    radius_mm: source.radius ?? null,
    rows: [],
  };
  const seen = new Map(),
    seenMesh = new Map();
  for (const [i, file] of files.entries()) {
    batchAbortCheck(signal);
    const id = 'A' + String(i + 1).padStart(3, '0'),
      format = formats[i];
    const row = { id, format, scan_sha256: null, status: 'ERROR', score: null, score_interval: null };
    let error = 'READ',
      detail = '';
    try {
      if (!format) row.error = 'FORMAT';
      else if (file.size < 1 || file.size > batchByteLimit) row.error = 'SIZE';
      else {
        const scan = await file.arrayBuffer();
        batchAbortCheck(signal);
        const hash = (row.scan_sha256 = await batchHash(scan));
        batchAbortCheck(signal);
        if (seen.has(hash)) {
          row.status = 'DUPLICATE';
          row.duplicate_of = seen.get(hash);
        } else {
          error = 'COMPUTE';
          const report = await batchAnalyze(
            { ...source, scan, scanName: id + '.' + format.toLowerCase() },
            services,
            signal
          );
          batchAbortCheck(signal);
          if (icp && report.registration?.method === 'rigid_icp') {
            const { status, before_rms_mm, after_rms_mm, iterations, reason } = report.registration;
            row.icp = { status, before_rms_mm, after_rms_mm, iterations, reason };
            if (status !== 'OK') {
              error = 'ALIGNMENT';
              throw Error(batchErrors.ALIGNMENT);
            }
          }
          error = 'INTEGRITY';
          const s = report.source;
          batchGuard(
            s?.scan_sha256 === hash &&
              s.scan_mm_per_unit === scale &&
              s.mesh_sha256 === config.mesh_sha256 &&
              s.mesh_mm_per_unit === meshScale &&
              !s.registration_sha256 &&
              (icp ? row.icp?.status === 'OK' : !report.registration) &&
              s.geometry_comparison_blocked === false &&
              (!source.ref ||
                (s.reference_sha256 === coverage.reference_sha256 && s.reference_mm_per_unit === refScale)) &&
              report.comparison?.threshold_mm === source.tol,
            batchErrors.INTEGRITY
          );
          Object.assign(row, batchAssessment(report, services.evaluateCriteria(config, report)));
          if (report.measurements?.counts) row.measurements = report.measurements.counts;
          const chord = Math.max(report.cad?.chord_mm ?? 0, report.work_cad?.chord_mm ?? 0);
          if (chord && source.tol <= 2 * chord) row.tessellation_warning = true;
          row.matches_reference = hash === config.mesh_sha256;
          if (report.mesh_signature) {
            row.mesh_equivalent_to = seenMesh.get(report.mesh_signature) ?? null;
            row.mesh_matches_reference = !!report.same_mesh_as_reference;
            if (!row.mesh_equivalent_to) seenMesh.set(report.mesh_signature, id);
          }
          seen.set(hash, id);
        }
      }
    } catch (e) {
      batchAbortCheck(signal);
      row.error = e.code === 'RESOURCE' ? 'RESOURCE' : error;
      // Only show parser diagnostics locally. Native file errors may contain names.
      if (row.error === 'COMPUTE') detail = e.message;
    }
    output.rows.push(row);
    onProgress(output, detail);
  }
  batchAbortCheck(signal);
  output.complete = true;
  return output;
}

// Positive numbers, hashes and enumerated status codes only. No raw metadata.
function batchCsvText(result) {
  const header = [
    'id',
    'format',
    'status',
    'error',
    'duplicate_of',
    'matches_reference',
    'score',
    'min',
    'max',
    'unknown',
    'critical_fail',
    'critical_unknown',
    'forward_rms_mm',
    'forward_p95_mm',
    'forward_max_mm',
    'forward_within_pct',
    'reverse_rms_mm',
    'reverse_p95_mm',
    'reverse_max_mm',
    'reverse_within_pct',
    'threshold_mm',
    'radius_mm',
    'scan_mm_per_unit',
    'mesh_mm_per_unit',
    'reference_mm_per_unit',
    'scan_sha256',
    'mesh_sha256',
    'reference_sha256',
    'rubric_sha256',
    'series_complete',
    'processed',
    'total',
    'surface_sites_status',
    'sites_count',
    'sites_within',
    'sites_outside',
    'sites_off_reference',
    'mesh_equivalent_to',
    'mesh_matches_reference',
    'alignment',
    'icp_status',
    'icp_before_rms_mm',
    'icp_after_rms_mm',
    'dimensions_outside',
    'dimensions_review',
  ];
  const metrics = (v) => [v?.rms_mm, v?.p95_mm, v?.max_mm, v?.within_percent];
  const lines = result.rows.map((row) => [
    row.id,
    row.format,
    row.status,
    row.error,
    row.duplicate_of,
    row.matches_reference,
    row.score,
    row.score_interval?.[0],
    row.score_interval?.[1],
    row.unknown,
    row.critical_fail,
    row.critical_unknown,
    ...metrics(row.forward),
    ...metrics(row.reverse),
    result.distance_threshold_mm,
    result.radius_mm,
    result.scan_mm_per_unit,
    result.mesh_mm_per_unit,
    result.reference_mm_per_unit,
    row.scan_sha256,
    result.mesh_sha256,
    result.reference_sha256,
    result.rubric_sha256,
    result.complete,
    result.rows.length,
    result.total,
    row.surface_sites_status,
    row.control_sites?.count,
    row.control_sites?.within,
    row.control_sites?.outside,
    row.control_sites?.off_reference,
    row.mesh_equivalent_to,
    row.mesh_matches_reference,
    result.alignment,
    row.icp?.status,
    row.icp?.before_rms_mm,
    row.icp?.after_rms_mm,
    row.measurements?.outside,
    row.measurements?.review,
  ]);
  const quote = (value) => {
    let str = String(value ?? '');
    if (/^\s*[=+@-]/.test(str)) str = "'" + str;
    return '"' + str.replace(/"/g, '""') + '"';
  };
  return '\uFEFF' + [header, ...lines].map((line) => line.map(quote).join(',')).join('\r\n') + '\r\n';
}

function mountBatch(services) {
  const ui = (name) => document.getElementById('batch' + name);
  if (!ui('Panel')) return;
  let hasDecisions = null;
  let controller = null,
    result = null;
  const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
  const metricNames = {
    rms: 'RMS',
    p95: 'P95',
    max: 'Максимум',
    max_sampled: 'Максимум выборки',
    within: 'Доля в пороге',
    point_count: 'Число точек',
    duplicates: 'Повторные точки',
    registration: 'Остаток по реперам',
    coverage: 'Наблюдаемость точек',
  };
  function metricLabel(metric) {
    const direction = metric.startsWith('surface_forward_')
      ? 'Работа → CAD · '
      : metric.startsWith('surface_reverse_')
        ? 'CAD → работа · '
        : '';
    const key = metric.replace(/^surface_(forward|reverse)_/, '');
    return direction + (metricNames[key] || 'Критерий');
  }
  const fmt = (number) => (number > 0 && number < 0.0001 ? '<0,0001' : format.format(number));
  const text = (tag, value) => {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  };
  // Keep the locked assignment separate from the captured settings of a completed run.
  const panel = ui('Panel');
  const body = panel.querySelector('.batch-body');
  const controls = ui('Start').parentElement;
  const inputs = body.querySelector('.batch-inputs');
  const picker = ui('Files').closest('label');
  const training = document.getElementById('trainingSeries');
  const setup = text('div', '');
  setup.id = 'batchSetup';
  const briefing = text('div', '');
  briefing.className = 'batch-brief';
  briefing.innerHTML = `
    <div><strong id="batchTask"></strong><span id="batchTaskInfo"></span></div>
    <button id="batchCriteria" type="button" class="ghost">К критериям</button>`;
  body.querySelector(':scope > p:first-child:not(#trainingSeries)')?.remove();
  controls.before(setup);
  setup.append(briefing, inputs);
  ui('Criteria').onclick = () => document.getElementById('criteriaOpen').click();
  picker.replaceChildren(ui('Files'));
  picker.insertAdjacentHTML(
    'beforeend',
    `
    <svg class="icon" aria-hidden="true"><use href="#i-upload"></use></svg>
    <span><b id="batchChoice">Выбрать работы</b><small id="batchTypes">STL, STEP, STP, PLY или CSV</small></span>`
  );
  const modes = text('fieldset', '');
  modes.className = 'batch-modes';
  modes.append(text('legend', 'Совмещение с эталоном'));
  for (const [id, label, help] of [
    ['Aligned', 'Работы уже совмещены', 'Подтверждаю общее положение с CAD. Реперы не используются.'],
    ['ICP', 'Совместить по ICP', 'Каждое совмещение нужно проверить вручную.'],
  ]) {
    const input = ui(id),
      option = input.closest('label');
    const copy = text('span', '');
    copy.append(text('b', label), text('small', help));
    option.replaceChildren(input, copy);
    modes.append(option);
  }
  setup.append(modes);
  const help = text('details', '');
  help.className = 'batch-info';
  help.append(text('summary', 'Форматы, ограничения и пороги'), ui('Help'));
  setup.append(help);
  const toggle = text('button', 'Настройки серии');
  toggle.type = 'button';
  toggle.id = 'batchEdit';
  toggle.className = 'ghost';
  toggle.setAttribute('aria-controls', setup.id);
  toggle.hidden = true;
  controls.prepend(toggle);
  const outcome = text('div', '');
  outcome.className = 'batch-outcome';
  controls.before(outcome);
  outcome.append(ui('Status'), controls);
  const protocol = text('div', '');
  protocol.className = 'batch-protocol';
  ui('Protocol').before(protocol);
  protocol.append(ui('Protocol'), ui('Csv').parentElement);
  const toList = text('button', 'К ведомости ↑');
  toList.type = 'button';
  toList.className = 'ghost';
  toList.hidden = true;
  ui('Csv').parentElement.append(toList);
  toList.onclick = () => {
    const contest = document.getElementById('contest');
    contest.scrollIntoView({ block: 'start', behavior: 'instant' });
    document.getElementById('juryFilter')?.focus({ preventScroll: true });
  };
  function showSetup(open) {
    setup.hidden = !open;
    toggle.hidden = !result?.rows.length || !!controller;
    toggle.textContent = open ? 'Свернуть настройки' : 'Настройки серии';
    toggle.setAttribute('aria-expanded', String(open));
    ui('Start').hidden = !open;
    ui('Start').textContent = result?.rows.length && !controller ? 'Повторить проверку' : 'Проверить серию';
    toList.hidden = !result?.rows.length || !!controller;
  }
  toggle.onclick = () => {
    showSetup(setup.hidden);
    if (!setup.hidden) setup.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    else toggle.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  };
  function describeTask() {
    const { frozen, mesh, meshScale } = services.getContext();
    const bound = frozen?.config.mesh_sha256 && mesh && meshScale === frozen.config.mesh_mm_per_unit;
    const previous = result?.rows?.length && result.rubric_sha256 !== frozen?.sha;
    briefing.dataset.ready = String(!!bound && !previous);
    ui('Task').textContent = previous
      ? 'Задание изменилось'
      : bound
        ? 'Задание зафиксировано'
        : frozen
          ? 'Проверьте эталон'
          : 'Сначала зафиксируйте задание';
    ui('TaskInfo').textContent = previous
      ? 'Для просмотра работ восстановите задание этой серии. При повторном запуске серия заменится.'
      : bound
        ? [frozen.config.name, frozen.sha.slice(0, 12)].filter(Boolean).join(' · ')
        : 'Привяжите эталон CAD и зафиксируйте общие критерии для всех работ.';
  }
  const lockState = document.getElementById('criteriaLockState');
  if (lockState)
    new MutationObserver(describeTask).observe(lockState, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  panel.addEventListener('toggle', describeTask);
  panel.addEventListener('reverse-lab-batch-open', describeTask);
  for (const id of ['mesh', 'meshScale'])
    document.getElementById(id)?.addEventListener('change', describeTask);
  describeTask();
  let selectedFiles = ui('Files').files;
  let stepOnly = false;
  function describeSelection() {
    const files = Array.from(selectedFiles);
    const formats = files.map(batchFormat);
    const count = files.length;
    const counts = new Map();
    for (const format of formats) counts.set(format, (counts.get(format) || 0) + 1);
    const wasStep = stepOnly;
    stepOnly = !!count && formats.every((f) => f === 'STEP' || f === 'STP');
    if (stepOnly) ui('Scale').value = '1';
    else if (wasStep) ui('Scale').value = '';
    ui('Count').textContent = count ? 'Выбрано ' + count : 'До 50 файлов';
    ui('Choice').textContent = count ? 'Выбрано ' + count + ' · Изменить' : 'Выбрать работы';
    ui('Types').textContent = count
      ? [...counts].map(([format, number]) => (format || 'Другой формат') + ' × ' + number).join('  ·  ') +
        (stepOnly ? '  ·  только мм' : '')
      : 'STL, STEP, STP, PLY или CSV';
    const mixed =
      formats.some((f) => ['STL', 'STEP', 'STP'].includes(f)) &&
      formats.some((f) => ['CSV', 'PLY'].includes(f));
    const warning =
      count > 50
        ? 'В серии не больше 50 работ. Уменьшите выбор.'
        : mixed
          ? 'Разделите модели STL/STEP и облака PLY/CSV на две серии.'
          : formats.includes(null)
            ? 'Есть неподдерживаемые форматы. Такие работы получат отметку об ошибке.'
            : '';
    picker.dataset.selected = String(count > 0);
    status(warning, !!warning);
  }
  function status(message, warning = false) {
    ui('Status').dataset.warning = String(warning);
    ui('Status').textContent = message;
  }
  function setBusy(busy) {
    for (const id of ['Files', 'Aligned', 'ICP', 'Scale', 'Start']) ui(id).disabled = busy;
    ui('Scale').disabled = busy || stepOnly;
    ui('Cancel').hidden = !busy;
    ui('Clear').hidden = busy || !selectedFiles.length;
    ui('Progress').hidden = !busy;
    ui('Csv').disabled = ui('Json').disabled = busy || !result?.rows.length;
  }
  function reset(files = selectedFiles) {
    hasDecisions = null;
    services.onReset?.();
    mountContest(null);
    ui('ICP').checked = false;
    result = null;
    ui('Names').checked = ui('Aligned').checked = false;
    ui('Rows').replaceChildren();
    ui('Output').hidden = true;
    selectedFiles = files;
    describeSelection();
    describeTask();
    showSetup(true);
    setBusy(false);
  }
  function updateName(node, index) {
    node.hidden = !ui('Names').checked;
    node.textContent = node.hidden ? '' : selectedFiles[index]?.name;
  }
  function appendRow(row, index, detail) {
    const tr = document.createElement('tr');
    function cell(title, value) {
      const td = text('td', value);
      td.dataset.label = title;
      tr.append(td);
      return td;
    }
    const filename = text('small', '');
    filename.className = 'batch-filename';
    updateName(filename, index);
    cell('Работа', row.id).append(text('small', row.format || '—'), filename);
    const pair = (key) =>
      row.forward ? fmt(row.forward[key]) + (row.reverse ? ' / ' + fmt(row.reverse[key]) : '') : '—';
    cell('RMS, мм', pair('rms_mm'));
    cell('В пороге', row.forward ? pair('within_percent') + ' %' : '—');
    cell('Баллы', row.score ?? row.score_interval?.join('–') ?? '—');
    const notes = cell('Протокол', '');
    if (row.error) {
      tr.dataset.flag = 'error';
      notes.textContent = detail || batchErrors[row.error];
    } else if (row.duplicate_of) {
      tr.dataset.flag = 'review';
      notes.textContent = 'Копия ' + row.duplicate_of;
    } else {
      const review =
        row.status === 'REVIEW_REQUIRED' ||
        row.matches_reference ||
        (row.surface_sites_status && row.surface_sites_status !== 'MATCH');
      tr.dataset.flag = row.critical_fail ? 'error' : review ? 'review' : 'normal';
      const box = document.createElement('details'),
        list = document.createElement('ol');
      const verdict = row.critical_fail ? 'Критерий не пройден ⚑' : review ? 'Нужен эксперт' : 'Рассчитано';
      box.append(text('summary', verdict + (row.unknown ? ' · без данных ' + row.unknown : '')));
      if (row.icp)
        notes.append(
          text('small', 'ICP · RMS ' + fmt(row.icp.before_rms_mm) + ' → ' + fmt(row.icp.after_rms_mm) + ' мм')
        );
      if (row.matches_reference) notes.append(text('small', 'Файл совпадает с CAD.'));
      else if (row.mesh_matches_reference) notes.append(text('small', 'Треугольники совпадают с эталоном.'));
      if (row.mesh_equivalent_to)
        notes.append(text('small', 'Та же сетка, что в ' + row.mesh_equivalent_to + '.'));
      if (row.control_sites) {
        const c = row.control_sites;
        notes.append(
          text(
            'small',
            'Точки в пороге — ' +
              c.within +
              ' из ' +
              c.count +
              '. Вне порога — ' +
              c.outside +
              '. Вне эталона — ' +
              c.off_reference +
              '.'
          )
        );
      }
      if (row.surface_sites_status && row.surface_sites_status !== 'MATCH')
        notes.append(text('small', 'Проверьте контрольные точки.'));
      const labels = { PASS: 'Выполнен', FAIL: 'Не выполнен', UNKNOWN: 'Без оценки' };
      for (const rule of row.rules) {
        const value = rule.interval
          ? ' · ' + [...new Set(rule.interval)].map(fmt).join('–') + ' ' + rule.unit
          : '';
        const reason = rule.status === 'UNKNOWN' ? '. ' + rule.reason : '';
        const score = [...new Set(rule.points)].join('–') + ' из ' + rule.weight;
        const goal = (rule.op === 'max' ? ' ≤ ' : ' ≥ ') + fmt(rule.limit) + ' ' + rule.unit;
        list.append(
          text(
            'li',
            metricLabel(rule.metric) +
              goal +
              (rule.critical ? ' ⚑' : '') +
              '. ' +
              labels[rule.status] +
              value +
              ' · ' +
              score +
              reason
          )
        );
      }
      box.append(list);
      notes.append(box);
    }
    ui('Rows').append(tr);
  }
  function progress(output, detail) {
    result = output;
    const count = result.rows.length;
    if (count === 1) {
      ui('Output').hidden = false;
      const units = { 1: 'мм', 10: 'см', 1000: 'м' };
      ui('Settings').textContent =
        'Задание ' +
        result.rubric_sha256.slice(0, 12) +
        (result.alignment === 'icp_requires_review' ? ' · ICP' : ' · исходные координаты') +
        ' · единицы работ ' +
        units[result.scan_mm_per_unit] +
        ' · порог ' +
        fmt(result.distance_threshold_mm) +
        ' мм' +
        (result.radius_mm ? ' · радиус ' + fmt(result.radius_mm) + ' мм' : '');
    }
    appendRow(result.rows[count - 1], count - 1, detail);
    ui('Progress').value = count;
    status('Обработано ' + count + ' из ' + result.total + '…');
  }
  function summary() {
    const rows = result.rows,
      errors = rows.filter((r) => r.error).length;
    const copies = rows.filter((r) => r.duplicate_of).length;
    return (
      'Обработано ' +
      rows.length +
      ' из ' +
      result.total +
      ' · проверено ' +
      (rows.length - errors - copies) +
      ' · копий ' +
      copies +
      ' · ошибок ' +
      errors +
      '.'
    );
  }
  function save(csv) {
    if (!result?.rows.length || controller) return;
    const data = csv ? batchCsvText(result) : JSON.stringify(result, null, 2);
    const blob = new Blob([data], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download =
      'reverse-lab-batch-' +
      result.rubric_sha256.slice(0, 10) +
      (result.complete ? '' : '-partial') +
      (csv ? '.csv' : '.json');
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  ui('ICP').onchange = () => {
    if (ui('ICP').checked) ui('Aligned').checked = false;
  };
  ui('Aligned').onchange = () => {
    if (ui('Aligned').checked) ui('ICP').checked = false;
  };
  function canDiscard() {
    return (
      !hasDecisions?.() ||
      window.confirm('Очистить текущую ведомость и решения? Сохраните JSON, если они понадобятся.')
    );
  }
  ui('Files').title = 'Выбрать файлы работ';
  ui('Files').onchange = () => {
    if (!canDiscard()) {
      if (Array.isArray(selectedFiles)) ui('Files').value = '';
      else ui('Files').files = selectedFiles;
      return;
    }
    if (training) training.hidden = true;
    reset(ui('Files').files);
  };
  ui('Scale').onchange = () => {
    if (!canDiscard()) {
      ui('Scale').value = String(result.scan_mm_per_unit);
      return;
    }
    reset();
  };
  ui('Names').onchange = () => ui('Rows').querySelectorAll('.batch-filename').forEach(updateName);
  ui('Clear').onclick = () => {
    if (!canDiscard()) return;
    if (training) training.hidden = true;
    ui('Files').value = '';
    ui('Scale').value = '';
    reset(ui('Files').files);
  };
  ui('Csv').onclick = () => save(true);
  ui('Json').onclick = () => save(false);
  ui('Cancel').onclick = () => controller?.abort();
  ui('Start').onclick = async () => {
    if (controller || !canDiscard()) return;
    services.onReset?.();
    mountContest(null);
    hasDecisions = null;
    controller = new AbortController();
    const files = Array.from(selectedFiles);
    const context = services.getContext();
    const signal = controller.signal;
    result = null;
    ui('Rows').replaceChildren();
    ui('Output').hidden = true;
    ui('Progress').max = files.length || 1;
    ui('Progress').value = 0;
    showSetup(true);
    setBusy(true);
    status('Проверяю задание и эталон…');
    try {
      result = await runBatch(
        {
          ...context,
          files,
          icp: ui('ICP').checked,
          scale: Number(ui('Scale').value),
          aligned: ui('Aligned').checked,
        },
        services,
        { signal, onProgress: progress }
      );
      status(
        summary(),
        result.rows.some((r) => r.error)
      );
    } catch (e) {
      status(
        signal.aborted
          ? 'Проверка остановлена. ' + (result ? summary() + ' Можно сохранить частичный протокол.' : '')
          : e.message,
        true
      );
    } finally {
      controller = null;
      setBusy(false);
      showSetup(!result?.rows.length || !result.complete);
      describeTask();
      if (result?.rows.length) {
        hasDecisions = mountContest(
          result,
          (r) => {
            if (services.getContext().frozen?.sha !== result.rubric_sha256) {
              showSetup(true);
              describeTask();
              ui('Criteria').focus();
              return;
            }
            services.inspect(files[r.index], context, result, r.id);
          },
          () => services.getContext().frozen?.sha === result.rubric_sha256
        );
      }
    }
  };
  // Some embedded browsers cannot construct a FileList from in-memory examples.
  return (files) => reset(files);
}

// Display diagnostic measurements. Filters never alter exports; tolerance edits
// are recorded in the individual JSON and have no effect on a frozen rubric.
function renderMeasurements(data) {
  const panel = document.getElementById('measurementsPanel');
  if (!panel) return;
  const back = document.getElementById('backToDimension');
  function clearBack() {
    if (!back) return;
    back.hidden = true;
    back.onclick = null;
  }
  clearBack();
  delete panel.dataset.mappable;
  const strip = document.getElementById('issueSteps');
  if (strip) {
    strip.replaceChildren();
    strip.hidden = true;
    strip.parentElement.classList.remove('dimension-mode');
  }
  panel.replaceChildren();
  panel.hidden = !data?.rows?.length;
  if (panel.hidden) return;
  const compare = data.mode === 'comparison',
    cloud = data.mode === 'cloud',
    rows = data.rows;
  const statusText = { within: 'В допуске', outside: 'Вне допуска', review: 'Проверить', info: 'Справочно' };
  const nfmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 5 });
  const fmt = (x) =>
    x == null
      ? '—'
      : Math.abs(x) < 1e-10
        ? '0'
        : Math.abs(x) < 0.00001
          ? x.toExponential(2).replace('.', ',')
          : nfmt.format(x);
  const xyz = (p) => p.map(fmt).join(' / ');
  const ce = (tag, cls = '', text = null) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (label, fn, cls = '') => {
    const b = ce('button', cls, label);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
  const section = ce('div', 'me-head'),
    title = ce('h3', '', 'Размеры и элементы');
  title.id = 'meTitle';
  panel.setAttribute('aria-labelledby', title.id);
  const exportBtn = button('CSV ↓', exportCsv, 'me-export');
  exportBtn.id = 'meCSV';
  exportBtn.title = 'Скачать все измерения, включая скрытые фильтром';
  section.append(title, ce('span', 'me-unit', 'мм'), exportBtn);
  const sub = ce(
    'p',
    'me-sub',
    compare
      ? 'По вершинам сеток. Выберите строку, чтобы проверить расчёт и задать допуск.'
      : cloud
        ? 'Размах точек зависит от полноты скана. Для проверки отверстий, радиусов и плоскостей загрузите две поверхности.'
        : 'Измерения по одной сетке. Добавьте эталон, чтобы сравнить размеры и положение элементов.'
  );
  const controls = ce('div', 'me-controls');
  const tools = ce('div', 'me-tools');
  const search = ce('input');
  search.id = 'meFind';
  search.type = 'search';
  search.autocomplete = 'off';
  search.placeholder = 'Элемент, № или Ø';
  search.setAttribute('aria-label', 'Найти по названию, номеру строки или размеру');
  search.title = 'Например, ось 3, №10, Ø24 или R5. Поиск по значениям эталона и работы.';
  const sort = ce('select');
  sort.id = 'meSort';
  sort.setAttribute('aria-label', 'Порядок измерений');
  for (const [key, caption] of [
    ...(compare
      ? [
          ['priority', 'По результату'],
          ['delta', 'По |Δ| ↓'],
          ['nominal', 'По эталону ↑'],
        ]
      : []),
    ['id', 'По номеру ↑'],
    ['actual', 'По работе ↑'],
    ['label', 'По названию'],
  ]) {
    const option = ce('option', '', caption);
    option.value = key;
    sort.append(option);
  }
  const clear = button('Сбросить фильтры', clearFilters, 'me-clear');
  clear.id = 'meClear';
  const review = ce('div', 'me-queue');
  review.setAttribute('role', 'group');
  review.setAttribute('aria-label', 'Замечания в текущем списке');
  review.title = 'Размеры вне допуска и элементы, требующие проверки';
  const position = ce('span');
  const previousIssue = button('←', () => stepIssue(-1)),
    nextIssue = button('→', () => stepIssue(1));
  previousIssue.id = 'meIssuePrev';
  nextIssue.id = 'meIssueNext';
  for (const [b, label, key] of [
    [previousIssue, 'Предыдущее замечание', '↑'],
    [nextIssue, 'Следующее замечание', '↓'],
  ]) {
    b.setAttribute('aria-label', label);
    b.title = label + ' (Alt + ' + key + ')';
  }
  review.append(previousIssue, position, nextIssue);
  const scope = ce('span', 'me-found');
  scope.id = 'meFound';
  scope.setAttribute('role', 'status');
  const toolbar = ce('div', 'me-toolbar');
  toolbar.append(scope, clear);

  const undoTol = button('Отменить правку', restoreTolerance, 'me-undo');
  undoTol.id = 'meUndoTolerance';
  undoTol.hidden = true;
  let undo = null;
  const filters = ce('div', 'me-filters'),
    types = ce('select');
  types.id = 'meKind';
  types.setAttribute('aria-label', 'Тип измерения');
  const groups = [
    ['Все элементы', null],
    ['Габариты', ['dimension']],
    ['Отверстия', ['hole', 'length', 'position']],
    ['Радиусы', ['radius']],
    ['Межосевые', ['spacing']],
    ['Плоскости', ['plane']],
  ];
  for (const [title, ids] of groups) {
    if (ids && !rows.some((r) => ids.includes(r.kind))) continue;
    const o = ce('option', '', title);
    o.value = ids?.join(',') ?? '';
    types.append(o);
  }
  let filter = 'all',
    page = 0,
    expanded = null;
  const size = 8;
  const bar = ce('div', 'me-settings');
  const summary = ce('p', 'me-summary');
  const list = ce('div', 'me-list');
  const pager = ce('div', 'me-pager'),
    count = ce('span');
  count.setAttribute('aria-live', 'polite');
  const prev = button('← Назад', () => goTo(visible()[(page - 1) * size], false));
  const next = button('Далее →', () => goTo(visible()[(page + 1) * size], false));
  pager.append(count, prev, next);
  const foot = ce(
    'p',
    'me-foot',
    compare
      ? 'Диагностика не меняет баллы. Ø и R рассчитаны по контурам, сквозной проход не подтверждён. Плоскость показывает наибольшее расстояние от вершин участка до плоскости эталона.'
      : 'Результаты приведены для справки и не влияют на баллы.'
  );
  if (data.truncated)
    foot.textContent += ' Показана часть элементов. Предел на модель составляет 80 контуров и 24 плоскости.';
  const print = ce('div', 'me-print');
  const instruction = ce('span', 'me-keys', '↑ ↓ Строки · Enter Подробности · Alt + ↑ ↓ Замечания');
  if (!compare) instruction.textContent = '↑ ↓ Строки · Enter Подробности';
  instruction.setAttribute('aria-hidden', 'true');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Результат измерения');
  controls.append(filters);
  tools.append(search, types, sort);
  toolbar.append(summary, undoTol);
  section.append(review);
  toolbar.append(instruction);
  panel.append(section, sub, controls, tools, toolbar, bar, list, pager, foot, print);
  if (cloud) {
    toolbar.hidden = tools.hidden = true;
  }
  function restart() {
    page = 0;
    expanded = null;
    show();
  }
  function clearFilters() {
    filter = 'all';
    types.value = search.value = '';
    sort.selectedIndex = 0;
    restart();
    search.focus({ preventScroll: true });
  }
  types.onchange = sort.onchange = search.oninput = restart;
  search.onkeydown = (event) => {
    if (event.isComposing) return;
    if (['ArrowDown', 'Enter'].includes(event.key)) {
      event.preventDefault();
      goTo(visible()[0], event.key === 'Enter');
    }
  };
  const choices = new Map();
  if (compare) {
    for (const id of ['all', 'outside', 'review', 'within']) {
      const b = button('', () => {
        filter = id;
        restart();
      });
      b.dataset.meFilter = id;
      choices.set(id, b);
      filters.append(b);
    }
    const settings = button('Допуски', () => {
      bar.hidden = !bar.hidden;
      settings.setAttribute('aria-expanded', String(!bar.hidden));
      if (!bar.hidden) {
        editGlobal.value = String(data.default_tolerance ?? data.tolerance).replace('.', ',');
        editGlobal.focus();
      }
    });
    settings.id = 'meSettings';
    settings.setAttribute('aria-expanded', 'false');
    bar.id = 'meApply';
    bar.hidden = true;
    settings.setAttribute('aria-controls', bar.id);
    toolbar.append(settings);
    const editGlobal = editor(bar, 'Общий допуск ±', null);
    const reset = button('Сбросить все', () => {
      change(data.tolerance, null, true);
      editGlobal.value = String(data.tolerance).replace('.', ',');
    });
    bar.append(
      reset,
      ce(
        'p',
        '',
        'Общий допуск заменяет все индивидуальные значения. Изменения сохраняются в отчёте этой работы.'
      )
    );
  } else {
    controls.hidden = true;
    bar.hidden = true;
  }
  function editor(box, label, row) {
    const form = ce('form'),
      wrap = ce('label', '', label),
      input = ce('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.required = true;
    input.autocomplete = 'off';
    input.value = String(row?.tolerance ?? data.default_tolerance ?? data.tolerance).replace('.', ',');
    input.oninput = () => input.setCustomValidity('');
    wrap.append(input, document.createTextNode('мм'));
    const ok = ce('button', '', 'Применить');
    ok.type = 'submit';
    form.append(wrap, ok);
    form.onsubmit = (e) => {
      e.preventDefault();
      const raw = input.value.trim(),
        v = Number(raw.replace(',', '.'));
      if (!/^([0-9]+([.,][0-9]*)?|[.,][0-9]+)(e[+-]?[0-9]+)?$/i.test(raw) || !(v >= 1e-9 && v <= 1e9)) {
        input.setCustomValidity('Введите положительное число от 0,000000001 до 1 000 000 000 мм.');
        input.reportValidity();
        return;
      }
      change(v, row);
    };
    box.append(form);
    return input;
  }
  // Keep a single reversible snapshot of the tolerance fields, not copies of geometric evidence.
  function restoreTolerance() {
    if (!undo) return;
    for (const [row, saved] of undo.rows) {
      data.counts[row.status]--;
      row.tolerance = saved.tolerance;
      row.status = saved.status;
      if (saved.initial_status == null) delete row.initial_status;
      else row.initial_status = saved.initial_status;
      data.counts[row.status]++;
    }
    const row = undo.target;
    if (undo.default == null) delete data.default_tolerance;
    else data.default_tolerance = undo.default;
    if (undo.modified == null) delete data.modified_after_analysis;
    else data.modified_after_analysis = undo.modified;
    const input = bar.querySelector('input');
    input.value = String(data.default_tolerance ?? data.tolerance).replace('.', ',');
    input.setCustomValidity('');
    undo = null;
    undoTol.hidden = true;
    restart();
    refreshWalk();
    panel.dispatchEvent(new CustomEvent('reverse-lab-tolerance'));
    if (row && visible().includes(row)) goTo(row, true);
    else document.getElementById('meSettings').focus();
  }
  function change(v, row, reset = false) {
    undo = {
      target: row,
      default: data.default_tolerance,
      modified: data.modified_after_analysis,
      rows: (row ? [row] : rows).map((r) => [
        r,
        { tolerance: r.tolerance, status: r.status, initial_status: r.initial_status },
      ]),
    };
    undoTol.hidden = false;
    data.default_tolerance = row ? (data.default_tolerance ?? data.tolerance) : v;
    for (const r of row ? [row] : rows) {
      if (r.initial_status === undefined) r.initial_status = r.status;
      data.counts[r.status]--;
      r.tolerance = v;
      const d = Math.abs(r.delta);
      r.status =
        r.delta == null || r.reason
          ? 'review'
          : d + r.uncertainty <= v
            ? 'within'
            : d - r.uncertainty > v
              ? 'outside'
              : 'review';
      if (r.status === 'within' && r.chord_guard_mm > v) r.status = 'review';
      data.counts[r.status]++;
      if (reset) delete r.initial_status;
    }
    data.modified_after_analysis = rows.some((r) => r.tolerance !== data.tolerance);
    if (!row) {
      page = 0;
      expanded = null;
    }
    if (row && filter !== 'all' && filter !== row.status) filter = 'all';
    if (row) page = Math.floor(visible().indexOf(row) / size);
    show();
    refreshWalk();
    panel.dispatchEvent(new CustomEvent('reverse-lab-tolerance'));
    if (row) focusRow(row, true);
  }
  const priority = { outside: 0, review: 1, within: 2, info: 3 };
  const names = new Intl.Collator('ru', { numeric: true });
  function normalize(text) {
    return text
      .toLowerCase()
      .replaceAll('ё', 'е')
      .replaceAll(',', '.')
      .replace(/[–—]/g, '-')
      .replace(/отверсти[еяй]/g, 'отв')
      .trim();
  }
  function matcher() {
    const term = normalize(search.value);
    const id = term.match(/^(?:№|#)\s*(\d+)$/);
    if (id) return (row) => row.id === Number(id[1]);
    // Match displayed sizes to avoid excluding a nominal Ø8 tessellated as 7.999999999999999.
    const sizeQuery = term.match(/^(ø|⌀|ф|d|диаметр|r|р)\s*(\d*(?:\.\d+)?)\s*(?:мм|mm)?$/i);
    const equalSize = (r, value) =>
      [r.nominal, r.actual].some(
        (v) => v != null && Number(normalize(fmt(v)).replace(/\s/g, '')) === Number(value)
      );
    if (sizeQuery) {
      const kind = ['r', 'р'].includes(sizeQuery[1]) ? 'radius' : 'hole';
      return (row) => row.kind === kind && (!sizeQuery[2] || equalSize(row, sizeQuery[2]));
    }
    const number = term.match(/^(\d+(?:\.\d+)?)\s*(?:мм|mm)$/);
    if (number) return (row) => equalSize(row, number[1]);
    const terms = term.split(/\s+/);
    return (row) => {
      const label = normalize(row.label);
      return terms.every((part) => {
        if (/^\d+(?:\.\d+)?$/.test(part)) {
          return (
            label.split(/[ \-]+/).includes(part) ||
            (terms.length === 1 && (row.id === Number(part) || equalSize(row, part)))
          );
        }
        return label.includes(part);
      });
    };
  }
  function visible() {
    const allowed = types.value.split(',');
    const include = matcher();
    function order(a, b) {
      switch (sort.value) {
        case 'priority':
          return priority[a.status] - priority[b.status];
        case 'label':
          return names.compare(a.label, b.label);
        case 'delta':
          return (b.delta == null ? -1 : Math.abs(b.delta)) - (a.delta == null ? -1 : Math.abs(a.delta));
        case 'actual':
        case 'nominal': {
          const x = a[sort.value],
            y = b[sort.value];
          return x == null || y == null ? Number(x == null) - Number(y == null) : x - y;
        }
        default:
          return a.id - b.id;
      }
    }
    return rows
      .filter(
        (r) =>
          (filter === 'all' || r.status === filter) &&
          (!types.value || allowed.includes(r.kind)) &&
          include(r)
      )
      .sort((a, b) => order(a, b) || a.id - b.id);
  }
  const marked = (r) => r.status === 'outside' || r.status === 'review';
  function focusRow(row, open) {
    const b = list.querySelector('[data-me-id="' + row.id + '"]');
    if (!b) return;
    b.focus({ preventScroll: true });
    const area = b.getBoundingClientRect();
    const proof = open && b.nextElementSibling?.classList.contains('me-proof') ? b.nextElementSibling : null;
    const bottom = proof ? proof.getBoundingClientRect().bottom : area.bottom;
    const style = getComputedStyle(document.documentElement);
    const topLimit = parseFloat(style.scrollPaddingTop) || 115,
      bottomLimit = innerHeight - (parseFloat(style.scrollPaddingBottom) || 20);
    if (area.top < topLimit || bottom > bottomLimit)
      b.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function goTo(row, open) {
    if (!row) return;
    const index = visible().indexOf(row);
    if (index < 0) return;
    page = Math.floor(index / size);
    expanded = open ? row.id : null;
    show();
    focusRow(row, open);
  }
  function stepIssue(step, from = expanded) {
    const items = visible(),
      index = items.findIndex((r) => r.id === from);
    const start = index < 0 ? (step > 0 ? -1 : items.length) : index;
    for (let n = 1; n <= items.length; n++) {
      const row = items[(start + n * step + items.length) % items.length];
      if (marked(row)) return goTo(row, true);
    }
  }
  panel.onkeydown = (event) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.target.closest('input,textarea,select,[contenteditable]')
    )
      return;
    const b = event.target.closest('[data-me-id]');
    const from = b ? Number(b.dataset.meId) : expanded;
    const dir = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (event.altKey && dir && compare) {
      event.preventDefault();
      stepIssue(dir, from);
      return;
    }
    if (event.altKey) return;
    if (!b && !(event.key === 'Escape' && expanded)) return;
    const items = visible(),
      index = items.findIndex((r) => r.id === from);
    if (index < 0) return;
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      goTo(items[index], false);
      return;
    }
    if (!dir && !['Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) return;
    event.preventDefault();
    const to = dir
      ? index + dir
      : event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : index + (event.key === 'PageUp' ? -size : size);
    goTo(items[Math.min(items.length - 1, Math.max(0, to))], expanded != null);
  };
  function show() {
    clearBack();
    for (const [id, b] of choices) {
      const qty = id === 'all' ? rows.length : data.counts[id];
      b.textContent = (id === 'all' ? 'Все' : statusText[id]) + ' ' + qty;
      b.setAttribute('aria-pressed', String(filter === id));
      b.disabled = !qty && filter !== id;
    }
    summary.hidden = !compare;
    if (compare) {
      const t = data.default_tolerance ?? data.tolerance,
        n = rows.filter((r) => r.tolerance !== t).length;
      summary.textContent =
        'Допуск ±' +
        fmt(t) +
        ' мм' +
        (n ? ' · Индивидуальных значений ' + n : '') +
        (data.modified_after_analysis
          ? ' · Изменено после расчёта. Исходный допуск ±' + fmt(data.tolerance) + ' мм'
          : '');
    }
    const result = visible();
    page = Math.min(page, Math.max(0, Math.ceil(result.length / size) - 1));
    const issues = result.filter(marked);
    const index = issues.findIndex((row) => row.id === expanded);
    review.hidden = !compare || !issues.length;
    previousIssue.disabled = nextIssue.disabled = issues.length === 1 && index === 0;
    position.textContent =
      index < 0 ? 'Замечания · ' + issues.length : 'Замечание ' + (index + 1) + ' из ' + issues.length;
    clear.hidden = !(search.value || types.value || filter !== 'all' || sort.selectedIndex);
    scope.textContent = 'Найдено ' + result.length + ' из ' + rows.length;
    const first = size * page,
      last = Math.min(first + size, result.length);
    pager.hidden = result.length <= size;
    prev.disabled = !page;
    next.disabled = last >= result.length;
    count.textContent = result.length ? first + 1 + '–' + last + ' из ' + result.length : '';
    list.replaceChildren();
    if (!result.length) {
      list.append(
        ce('p', 'me-empty', 'Измерений по этим условиям нет. Попробуйте другой запрос или сбросьте фильтры.')
      );
    } else {
      const head = ce('div', 'me-line me-columns');
      for (const name of ['Элемент', 'Эталон', 'Работа', 'Разница', 'Допуск ±', 'Результат'])
        head.append(ce('span', '', name));
      list.append(head);
      for (const row of result.slice(first, last)) {
        const active = expanded === row.id;
        const b = button('', () => goTo(row, !active), 'me-line');
        b.dataset.meId = row.id;
        b.setAttribute('aria-expanded', String(active));
        b.dataset.status = row.status;
        const rowLabel = ce('span', 'me-name');
        rowLabel.append(ce('small', 'me-id', '№' + row.id), ce('span', '', row.label));
        b.append(rowLabel);
        if (active) b.setAttribute('aria-controls', 'meEvidence');
        if (compare) b.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
        for (const [value, label] of [
          [row.nominal, 'Эталон'],
          [row.actual, 'Работа'],
          [row.delta, 'Разница'],
          [row.tolerance, 'Допуск ±'],
        ]) {
          const cell = ce('span', 'me-value');
          const val = (label === 'Разница' && value > 1e-10 ? '+' : '') + fmt(value);
          cell.append(ce('span', 'me-cap', label), document.createTextNode(val));
          if (value != null) cell.title = String(value).replace('.', ',') + ' мм';
          b.append(cell);
        }
        b.append(ce('span', 'me-status', statusText[row.status]));
        list.append(b);
        if (active) list.append(detail(row));
      }
    }
    print.replaceChildren(
      ce(
        'p',
        '',
        Object.keys(data.counts)
          .filter((k) => data.counts[k])
          .map((k) => statusText[k] + ' ' + data.counts[k])
          .join(' · ')
      )
    );
    const featured = compare
      ? rows.filter(
          (r) =>
            r.status === 'outside' || r.kind === 'dimension' || (r.status === 'review' && r.kind === 'hole')
        )
      : rows.slice(0, 3);
    for (const r of featured.slice(0, 12)) {
      print.append(
        ce(
          'p',
          '',
          r.label +
            ' · ' +
            fmt(r.nominal) +
            ' → ' +
            fmt(r.actual) +
            (compare ? ' мм (±' + fmt(r.tolerance) + ')' : ' мм') +
            ' · ' +
            statusText[r.status]
        )
      );
    }
    if (featured.length < rows.length || featured.length > 12)
      print.append(ce('p', '', 'Полный список измерений доступен в CSV и JSON.'));
  }
  // The walk only includes individual features with a known axis and
  // position. For a missing match we show the location on the reference.
  function featureOf(row) {
    const v = row.evidence.reference ?? row.evidence.source;
    return v?.center?.every(Number.isFinite) &&
      v.normal?.every(Number.isFinite) &&
      Number.isFinite(v.radius ?? v.area)
      ? v
      : null;
  }
  function issues() {
    return rows
      .filter((r) => marked(r) && featureOf(r))
      .sort((a, b) => priority[a.status] - priority[b.status] || a.id - b.id);
  }
  function refreshWalk() {
    delete panel.dataset.mappable;
    if (!strip) return;
    const total = compare ? issues().length : 0;
    if (total) panel.dataset.mappable = String(total);
    if (!strip.hidden) {
      document.getElementById('insClearSite').click();
      strip.hidden = true;
    }
  }
  // The panel is replaced between reports. Its own launch button is rebuilt
  // on each render to avoid retaining listeners from previous calculations.
  const walk = button('Открыть первое замечание на карте', () => inspectRow(issues()[0]));
  walk.id = 'meWalkFirst';
  walk.hidden = true;
  panel.append(walk);
  refreshWalk();
  function inspectRow(row) {
    if (!row) return;
    const feature = featureOf(row);
    if (!feature) return;
    const detail = {
      center: [...feature.center],
      normal: [...feature.normal],
      radius: feature.radius ?? Math.sqrt(feature.area / Math.PI),
      label: row.label,
    };
    function reveal() {
      if (document.getElementById('insViewer')?.open) document.getElementById('insExpand').click();
      clearBack();
      if (!visible().includes(row)) clearFilters();
      goTo(row, true);
    }
    if (back) {
      back.textContent = '← Размер №' + row.id;
      back.title = 'Вернуться к измерению «' + row.label + '»';
      back.setAttribute('aria-controls', 'measurementsPanel');
      back.hidden = false;
      back.onclick = reveal;
      back.parentElement.scrollLeft = 0;
    }
    const items = issues();
    const i = items.indexOf(row);
    if (strip) {
      strip.parentElement.classList.toggle('dimension-mode', i >= 0);
      strip.replaceChildren();
      strip.hidden = i < 0;
      if (i >= 0) {
        const info = ce('div', 'walk-details');
        const status = ce('span', 'walk-status', statusText[row.status]);
        status.dataset.state = row.status;
        const show = button('№' + row.id + ' · ' + row.label, reveal, 'walk-row');
        show.title = 'Перейти к строке и допуску';
        const summary = ce('div', 'walk-values');
        if (row.delta != null) {
          summary.append(
            ce('span', '', 'Эталон ' + fmt(row.nominal)),
            ce('span', '', 'Работа ' + fmt(row.actual)),
            ce('b', '', 'Δ ' + (row.delta > 1e-10 ? '+' : '') + fmt(row.delta)),
            ce('span', '', 'Допуск ±' + fmt(row.tolerance) + ' мм')
          );
        } else summary.append(ce('span', '', row.reason || 'Необходимо проверить элемент вручную.'));
        info.append(status, show, summary);
        const buttons = ce('div', 'walk-buttons');
        const step = (direction) => inspectRow(items[(i + direction + items.length) % items.length]);
        for (const [delta, text, hint] of [
          [-1, '‹', 'Предыдущее замечание на карте'],
          [1, '›', 'Следующее замечание на карте'],
        ]) {
          const arrow = button(text, () => step(delta));
          arrow.disabled = items.length < 2;
          arrow.setAttribute('aria-label', hint);
          arrow.title = hint;
          arrow.id = delta < 0 ? 'issuePrev' : 'issueNext';
          buttons.append(arrow);
          if (delta < 0) {
            const pos = ce('span', '', i + 1 + ' / ' + items.length);
            pos.title = 'Замечания с известным положением на карте';
            buttons.append(pos);
          }
        }
        strip.append(info, buttons);
      }
    }
    window.dispatchEvent(new CustomEvent('reverse-lab-focus', { detail }));
  }
  function detail(row) {
    const box = ce('div', 'me-proof'),
      content = ce('div', 'me-numbers'),
      e = row.evidence;
    box.id = 'meEvidence';
    if (compare && row.delta != null && row.tolerance > 0) {
      const gauge = ce('div', 'me-gauge');
      const d = Math.abs(row.delta),
        t = row.tolerance,
        u = row.uncertainty;
      const number = (x) =>
        x !== 0 && Math.abs(x) < 0.00001 ? x.toExponential(3).replace('.', ',') : fmt(x);
      const summary = ce('div', 'me-gap');
      summary.append(ce('b', '', '|Δ| ' + number(d) + ' мм'), ce('span', '', 'Допуск ±' + number(t) + ' мм'));
      if (row.status === 'outside') summary.append(ce('strong', '', 'Превышение ' + number(d - t) + ' мм'));
      if (row.status === 'within') summary.append(ce('b', '', 'Запас ' + number(t - d) + ' мм'));
      gauge.dataset.status = row.status;
      const track = ce('div', 'me-track');
      track.setAttribute('aria-hidden', 'true');
      track.title = 'Цветная полоса показывает модуль отклонения, чёрная метка отмечает предел допуска.';
      const fraction = 100 / Math.max(t * 1.35, d + u, t);
      track.style.setProperty('--me-limit', t * fraction + '%');
      track.style.setProperty('--me-value', d * fraction + '%');
      gauge.append(summary, track);
      if (u > 1e-10) gauge.append(ce('span', '', 'Остаток подгонки в расчёте · ±' + number(u) + ' мм'));
      content.append(gauge);
    }
    const why =
      row.reason ||
      (row.status === 'review' && row.chord_guard_mm > row.tolerance
        ? 'Для этого допуска контур слишком грубый. Уточните разбиение дуги.'
        : null) ||
      (row.status === 'review'
        ? 'Отклонение близко к допуску с учётом остатка подгонки. Проверьте элемент вручную.'
        : '');
    if (why) content.append(ce('strong', '', why));
    const descriptions = {
      dimension: 'Крайние координаты по оси ' + e.axis + ' в общей системе координат.',
      plane: compare
        ? 'Наибольшее абсолютное отклонение вершин от плоскости эталона.'
        : 'Наибольшее отклонение вершин от плоскости участка.',
      hole: 'Диаметр по вершинам внутреннего круглого контура. Форма стенки по глубине требует отдельной проверки.',
      position: e.end_offsets_mm
        ? 'Наибольшее расстояние от центров двух кромок до оси эталона. Смещения ' +
          e.end_offsets_mm.map(fmt).join(' и ') +
          ' мм.'
        : 'Смещение центра в плоскости эталонного контура.',
      radius: 'Радиус по вершинам круглого контура или его дуги.',
      spacing: 'Расстояние между центрами в плоскости эталонных отверстий.',
      length: 'Расстояние между центрами двух ободков, соединённых стенкой.',
    };
    content.append(ce('p', '', descriptions[row.kind]));
    for (const [side, v] of [
      ['Эталон', e.reference],
      ['Работа', e.source],
    ]) {
      if (!v) continue;
      let text = '';
      if (row.kind === 'dimension') text = fmt(v[0]) + ' … ' + fmt(v[1]) + ' мм';
      else if (row.kind === 'spacing') text = 'XYZ (' + xyz(v[0]) + ') и (' + xyz(v[1]) + ') мм';
      else {
        text = 'XYZ (' + xyz(v.center) + ') мм · нормаль (' + xyz(v.normal) + ')';
        if (v.support)
          text +=
            ' · ' +
            v.support +
            ' вершин · дуга ' +
            fmt(v.sweep) +
            '° · стрела хорды до ' +
            fmt(v.sagitta) +
            ' мм';
        if (v.faces) text += ' · ' + v.faces + ' граней · ' + fmt(v.area) + ' мм²';
        text += ' · остаток до ' + fmt(v.residual) + ' мм';
      }
      const line = ce('p');
      line.append(ce('b', '', side + '  '), document.createTextNode(text));
      content.append(line);
    }
    if (e.angle_deg != null)
      content.append(
        ce(
          'p',
          '',
          'Угол нормалей ' +
            fmt(e.angle_deg) +
            '°' +
            (e.vertices
              ? ' · ' + e.vertices + ' вершин · от ' + fmt(e.min) + ' до ' + fmt(e.max) + ' мм'
              : '')
        )
      );
    if (compare && row.delta != null) {
      const input = editor(content, 'Допуск строки ±', row);
      input.setAttribute('aria-label', 'Допуск для «' + row.label + '», мм');
      if (row.tolerance !== (data.default_tolerance ?? data.tolerance)) {
        content.append(button('Общий допуск', () => change(data.default_tolerance ?? data.tolerance, row)));
      }
    }
    const loc = locator(row);
    if (loc) {
      box.append(loc);
      const feature = e.reference ?? e.source;
      if (compare && feature?.center?.every(Number.isFinite) && feature.normal?.every(Number.isFinite)) {
        const focus = button('Показать на карте', () => inspectRow(row));
        focus.id = 'meFocus';
        focus.setAttribute('aria-controls', 'inspection');
        loc.append(focus);
      }
    }
    box.append(content);
    if (compare && visible().filter(marked).length > (marked(row) ? 1 : 0)) {
      const nearby = ce('div', 'me-nearby');
      nearby.append(
        button('← Предыдущее', () => stepIssue(-1)),
        button('Следующее замечание →', () => stepIssue(1))
      );
      content.append(nearby);
    }
    return box;
  }
  // Schematic projected positions, not a reconstruction of the part.
  function locator(row) {
    const g = row.evidence.reference ?? row.evidence.source;
    if (!g || row.kind === 'dimension') return;
    const box = data.bounds.reference ?? data.bounds.source;
    const n = g.normal ?? [0, 0, 1],
      drop = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
    const [i, j] = [0, 1, 2].filter((k) => k !== drop);
    const scale = 146 / Math.max(box.span[i], box.span[j], 1e-9);
    const x = (p) => 88 + (p[i] - (box.min[i] + box.max[i]) / 2) * scale,
      y = (p) => 86 - (p[j] - (box.min[j] + box.max[j]) / 2) * scale;
    const element = (tag, props = {}) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(props)) e.setAttribute(k, String(v));
      return e;
    };
    const figure = ce('div', 'me-loc'),
      svg = element('svg', { viewBox: '0 0 176 172', 'aria-hidden': 'true' });
    svg.append(
      element('rect', {
        x: x(box.min),
        y: y(box.max),
        width: box.span[i] * scale,
        height: box.span[j] * scale,
        rx: 1,
        fill: '#fff',
        stroke: '#9cafbc',
      })
    );
    for (const r of rows.filter((r) => r.kind === 'hole')) {
      const f = r.evidence.reference ?? r.evidence.source;
      if (f && Math.abs(f.normal[drop]) > 0.999)
        svg.append(
          element('circle', {
            cx: x(f.center),
            cy: y(f.center),
            r: f.radius * scale,
            fill: 'none',
            stroke: '#98b2c2',
          })
        );
    }
    const tone = row.status === 'outside' ? '#ad351e' : row.status === 'review' ? '#9b5800' : '#087565';
    if (row.kind === 'spacing')
      svg.append(
        element('line', {
          x1: x(g[0]),
          y1: y(g[0]),
          x2: x(g[1]),
          y2: y(g[1]),
          stroke: tone,
          'stroke-width': 2,
        })
      );
    for (const p of row.kind === 'spacing' ? g : [g.center]) {
      svg.append(
        element('circle', { cx: x(p), cy: y(p), r: 7, stroke: tone, fill: 'none', 'stroke-width': 1.5 }),
        element('circle', { cx: x(p), cy: y(p), r: 3, fill: tone })
      );
    }
    figure.append(
      svg,
      ce(
        'span',
        '',
        'Центр · ' + 'XYZ'[i] + 'XYZ'[j] + ' · ' + (row.evidence.reference ? 'эталон' : 'работа')
      )
    );
    return figure;
  }
  function exportCsv() {
    const line = (values) =>
      values
        .map((v) =>
          v == null
            ? ''
            : typeof v === 'number'
              ? String(v).replace('.', ',')
              : '"' + String(v).replaceAll('"', '""') + '"'
        )
        .join(';');
    const lines = [
      line([
        '№',
        'Элемент',
        'Эталон, мм',
        'Работа, мм',
        'Разница, мм',
        'Допуск, мм',
        'Результат',
        'Примечание',
        'Исходный допуск, мм',
        'Изменён после расчёта',
        'Данные измерения, JSON',
      ]),
    ];
    for (const r of rows)
      lines.push(
        line([
          r.id,
          r.label,
          r.nominal,
          r.actual,
          r.delta,
          r.tolerance,
          statusText[r.status],
          r.reason,
          data.tolerance,
          r.tolerance !== data.tolerance ? 'Да' : 'Нет',
          JSON.stringify(r.evidence),
        ])
      );
    const a = ce('a');
    a.download = 'Reverse-Lab-measurements.csv';
    a.href = URL.createObjectURL(
      new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  show();
}

// Progressive enhancement of the assignment editor. All scoring and freezing
// still use the original rubric and its canonical validation function.
function mountRubricUX({ draft, validate, selected, decimalValue }) {
  const get = (id) => document.getElementById(id);
  const card = get('criteriaCard');
  if (!card || card.dataset.editor) return;
  card.dataset.editor = 'ready';
  const inner = card.querySelector('.criteria-inner'),
    intro = inner.querySelector('.criteria-intro'),
    fields = inner.querySelector('.criteria-fields'),
    sites = inner.querySelector('.assignment-sites'),
    rows = get('criteriaRows'),
    foot = inner.querySelector('.criteria-foot'),
    sum = get('criteriaSum'),
    status = get('criteriaStatus'),
    lock = get('criteriaLockState'),
    name = get('criteriaName'),
    mesh = get('criteriaMesh'),
    ref = get('criteriaRef'),
    meshUnit = get('criteriaMeshScale'),
    refUnit = get('criteriaRefScale'),
    bind = get('criteriaBind'),
    add = get('criteriaAdd'),
    freeze = get('criteriaFreeze'),
    rerun = get('criteriaRerun');
  const make = (tag, cls = '', text = '') => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  function button(id, label, cls = 'ghost') {
    const b = make('button', cls, label);
    b.type = 'button';
    b.id = id;
    return b;
  }
  const linkToFiles = () => document.querySelector('[data-step="files"]')?.click();
  const toolbar = make('div', 'rb-tools');
  const replacement = make('div', 'rb-replace');
  const acceptTemplate = button('rubricReplace', 'Заменить критерии', 'ghost');
  const cancelTemplate = button('rubricCancel', 'Оставить черновик', 'ghost');
  const replacementInfo = make('span', '', 'Шаблон заменит текущие критерии и название задания.');
  replacementInfo.id = 'rubricReplaceInfo';
  replacement.setAttribute('role', 'group');
  replacement.setAttribute('aria-labelledby', replacementInfo.id);
  replacement.append(replacementInfo, cancelTemplate, acceptTemplate);
  replacement.hidden = true;
  const templates = make('div', 'rb-templates'),
    imports = make('div', 'rb-imports'),
    exports = make('div', 'rb-exports');
  const setup = make('div', 'rb-setup');
  const lockedName = make('strong', 'rb-title');
  const hashes = make('details', 'rb-technical');
  const summary = make('summary', '', 'Единицы и SHA-256');
  const attachment = make('div', 'rb-bound');
  const fileLabel = make('span', 'rb-file');
  const fileInfo = make('span', 'rb-source');
  const fileLink = button('rubricFiles', 'К файлам', 'rb-link');
  const names = make('div');
  const help = make('details', 'rb-help');
  const guide = make('summary', '', 'Как передать задание');
  const progress = make('div', 'rb-progress'),
    weight = make('div', 'rb-weight'),
    meter = make('div', 'rb-meter');
  const counts = make('span', 'rb-counts'),
    balance = make('b', 'rb-balance'),
    distribute = button('rubricBalance', 'Разделить поровну', 'rb-link');
  const ready = make('div', 'rb-ready'),
    hint = make('div', 'rb-hint'),
    jump = button('rubricFix', 'Исправить', 'rb-link');
  const batch = button('rubricBatch', 'Перейти к серии →', 'button');
  const helpText = make(
    'p',
    'muted',
    'Пример содержит учебные пороги и веса. Согласуйте их с жюри до начала проверки. Привязка сверяет выбранные файлы по их контрольным суммам.'
  );
  const empty = make('div', 'rb-empty');
  const legend = make(
    'p',
    'rb-legend',
    'Вес задаёт число баллов за выполненное условие. Нарушение критического условия отмечается в протоколе независимо от суммы баллов.'
  );
  const settings = make('div', 'rb-settings');
  const divider = make('div', 'rb-heading');
  const lockedTable = make('div', 'rb-read');
  const readOnly = make('div', 'rb-lock-note');
  const pointNote = make('span', 'rb-points');

  // Retain original input and button nodes, their handlers and their focusability.
  const [pkgText, sessionText] = inner.querySelectorAll(':scope > p.muted');
  const previousTools = Array.from(inner.querySelectorAll(':scope > .criteria-actions'));
  const packImport = get('packageImport').closest('label'),
    criteriaImport = get('criteriaImport').closest('label');
  get('criteriaExample').textContent = 'Скан и CAD';
  get('criteriaSurfaceExample').textContent = 'Две модели';
  get('criteriaExample').title =
    'Заменить критерии учебным шаблоном для PLY или CSV и привязать выбранные файлы';
  get('criteriaSurfaceExample').title =
    'Заменить критерии учебным шаблоном для STL или STEP и привязать выбранные файлы';
  const renameImport = (label, caption) => {
    for (const node of label.childNodes) if (node.nodeType === Node.TEXT_NODE) node.textContent = '';
    label.prepend(document.createTextNode(caption));
  };
  renameImport(packImport, 'Открыть пакет');
  renameImport(criteriaImport, 'Импорт критериев');
  get('criteriaExport').textContent = 'Критерии JSON';
  get('criteriaExport').title = 'Сохранить критерии без файлов эталона';
  const exampleLabel = make('span', 'rb-caption', 'Учебный шаблон');
  templates.append(exampleLabel, get('criteriaSurfaceExample'), get('criteriaExample'));
  imports.append(criteriaImport, packImport);
  exports.append(get('criteriaExport'), get('packageExport'));
  toolbar.append(templates, imports, exports);
  intro.after(toolbar, replacement);
  for (const old of previousTools) old.remove();

  names.append(fileLabel, fileInfo);
  fileLink.onclick = linkToFiles;
  attachment.append(names, bind, fileLink);
  bind.textContent = 'Привязать файлы';
  const nameLabel = name.closest('label');
  nameLabel.append(lockedName);
  setup.append(nameLabel, attachment);
  hashes.append(summary);
  fields.before(setup, settings);
  hashes.append(fields);
  settings.append(hashes, sites);
  sites.querySelector('label').lastChild.textContent = ' Контрольные точки на модели';
  sites.querySelector('label').append(pointNote);
  sites.querySelector('p').textContent =
    'Отклонения в точках проверяются отдельно и не меняют баллы выборки.';

  meter.setAttribute('aria-hidden', 'true');
  weight.setAttribute('role', 'status');
  weight.append(sum, meter, balance);
  progress.append(weight, counts, distribute);
  divider.append(make('h3', '', 'Критерии'), add);
  add.textContent = '+ Добавить критерий';
  empty.append(
    make('strong', '', 'Пока нет критериев'),
    make('span', '', 'Выберите шаблон или добавьте первое условие.')
  );
  rows.before(divider, progress, empty);
  rows.after(lockedTable, legend);
  ready.append(hint, jump);
  hint.setAttribute('role', 'status');
  foot.prepend(ready);
  foot.append(batch);
  batch.onclick = () => get('batchOpen').click();
  readOnly.textContent = 'После фиксации изменения доступны в новом черновике.';
  help.append(guide, helpText, pkgText, sessionText);
  status.after(readOnly, help);
  const context = new WeakMap();
  let focusTarget,
    undo = null,
    balanceInProgress = false;
  // The host template handlers replace the full draft. Ask in place only if
  // an expert has already customized it, without interrupting the first use.
  let edited = false,
    pendingTemplate = null;
  function closeReplacement() {
    pendingTemplate = null;
    replacement.hidden = true;
  }
  templates.addEventListener(
    'click',
    (event) => {
      const target = event.target.closest('button');
      if (!target || !edited || freeze.hidden) return;
      event.stopPropagation();
      event.preventDefault();
      pendingTemplate = target;
      replacementInfo.textContent =
        'Шаблон «' + target.textContent + '» заменит текущие критерии и название задания.';
      replacement.hidden = false;
      cancelTemplate.focus();
    },
    true
  );
  cancelTemplate.onclick = () => {
    pendingTemplate?.focus();
    closeReplacement();
  };
  replacement.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') cancelTemplate.click();
  });
  acceptTemplate.onclick = () => {
    const target = pendingTemplate;
    closeReplacement();
    edited = false;
    target?.focus();
    target?.click();
  };
  // Only verify local files already bound by the user or a loaded assignment.
  // Never update the actual rubric from these visual consistency checks.
  function identity(file, expected) {
    if (!file || !expected) return null;
    if (file.size > 64 * 1024 * 1024) return 'unavailable';
    if (!context.has(file)) {
      context.set(file, 'pending');
      Promise.resolve()
        .then(() => file.arrayBuffer())
        .then((buf) => crypto.subtle.digest('SHA-256', buf))
        .then((digest) => Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(''))
        .catch(() => 'unavailable')
        .then((value) => {
          context.set(file, value);
          refresh();
        });
    }
    const val = context.get(file);
    return val === 'pending' || val === 'unavailable' ? val : val === expected ? 'match' : 'mismatch';
  }
  function focusField(field) {
    if (!field) return;
    if (hashes.contains(field)) hashes.open = true;
    field.scrollIntoView({ block: 'center', behavior: 'instant' });
    field.focus({ preventScroll: true });
  }
  function numberValid(field, min, max, int) {
    const value = decimalValue(field);
    return Number.isFinite(value) && value >= min && value <= max && (!int || Number.isInteger(value));
  }
  function rowFields(row) {
    const list = row.querySelectorAll('input[data-rule-number]');
    return {
      title: row.querySelector('input[type="text"]:not([data-rule-number])'),
      metric: row.querySelector('select'),
      limit: list[0],
      weight: list[1],
      setting: list[2],
      critical: row.querySelector('input[type="checkbox"]'),
    };
  }
  function annotate(row, i) {
    if (row.dataset.rb) return;
    row.dataset.rb = String(i + 1);
    const fields = rowFields(row);
    const label = (field, text) => {
      if (!field) return;
      field.setAttribute('aria-label', text + ' · критерий ' + (i + 1));
      field.title = field === fields.title ? field.value : text;
    };
    const limitText = fields.limit.closest('label').firstElementChild.textContent;
    label(fields.title, 'Название');
    label(fields.limit, 'Значение ' + limitText);
    label(fields.weight, 'Вес в баллах');
    label(fields.critical, 'Критический');
    if (fields.setting) label(fields.setting, fields.setting.closest('label').firstElementChild.textContent);
    label(row.querySelector('button.remove'), 'Удалить');
    fields.metric.title = fields.metric.selectedOptions[0]?.title || 'Метрика';
    for (const g of fields.metric.querySelectorAll('optgroup'))
      g.label = g.label.replace(/^STL · /, 'Модель · ');
    row.classList.toggle('rb-extra', !!fields.setting);
    const error = make('small', 'rb-row-error');
    error.id = 'rubricRuleError' + (i + 1);
    error.hidden = true;
    row.append(error);
  }
  function displayIssue(row, fields, i) {
    const problem = row.querySelector('.rb-row-error');
    const percent = fields.limit.closest('label').firstElementChild.textContent.includes('%');
    const issues = [
      [fields.title, !fields.title.value.trim(), 'Укажите название'],
      [
        fields.limit,
        !numberValid(fields.limit, 0, percent ? 100 : 1e12),
        percent ? 'Нужна доля от 0 до 100 %' : 'Укажите значение от 0 до 10¹²',
      ],
      [fields.weight, !numberValid(fields.weight, 1, 100, true), 'Вес должен быть целым числом от 1 до 100'],
      [
        fields.setting,
        fields.setting && !numberValid(fields.setting, Number.MIN_VALUE, 1e9),
        'Для расстояния укажите положительное число до 10⁹ мм',
      ],
    ];
    for (const [field, invalid] of issues) {
      if (!field) continue;
      if (invalid) {
        field.setAttribute('aria-invalid', 'true');
        field.setAttribute('aria-describedby', problem.id);
      } else {
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-describedby');
      }
    }
    const first = issues.find((x) => x[1]);
    problem.hidden = !first;
    problem.textContent = first ? first[2] : '';
    fields.title.title = fields.title.value;
    row.classList.toggle('rb-critical', fields.critical.checked);
    if (first) return { field: first[0], message: 'Критерий ' + (i + 1) + '. ' + first[2] + '.' };
  }
  function frozenRows(items) {
    const table = make('table'),
      header = table.createTHead().insertRow(),
      body = table.createTBody();
    const columns = ['Критерий', 'Метрика', 'Условие', 'Баллы'];
    for (const col of columns) header.append(make('th', '', col));
    for (const [i, row] of items.entries()) {
      const f = rowFields(row),
        tr = body.insertRow();
      const parts = f.limit.closest('label').firstElementChild.textContent.split(' ');
      const fmt = (x) => decimalValue(x).toLocaleString('ru-RU', { maximumSignificantDigits: 15 });
      const targets = [
        f.title.value,
        f.metric.selectedOptions[0].textContent,
        parts[0] + ' ' + fmt(f.limit) + ' ' + parts.slice(1).join(' '),
        fmt(f.weight),
      ];
      for (const [j, value] of targets.entries()) {
        const td = tr.insertCell();
        td.textContent = value;
        td.dataset.label = columns[j];
        if (!j && f.critical.checked) td.append(make('small', '', 'Критический'));
        if (j === 2 && f.setting)
          td.append(
            make(
              'span',
              '',
              f.metric.value === 'coverage'
                ? 'Радиус ' + fmt(f.setting) + ' мм'
                : 'Порог ' + fmt(f.setting) + ' мм'
            )
          );
      }
      tr.setAttribute('aria-rowindex', String(i + 2));
    }
    lockedTable.replaceChildren(table);
  }
  function refresh() {
    const config = draft(),
      locked = freeze.hidden;
    const items = Array.from(rows.children),
      total = config.rules.reduce((sum, r) => sum + (Number(r.weight) || 0), 0);
    const marked = config.rules.filter((r) => r.critical).length;
    const attached = mesh.value.length === 64,
      pointBound = ref.value.length === 64;
    const surface = config.rules.some((r) => r.metric.startsWith('surface_'));
    const cloud = config.rules.some((r) => !r.metric.startsWith('surface_'));
    const usesMesh = surface || config.rules.some((r) => ['rms', 'p95', 'max', 'within'].includes(r.metric));
    const usesRef = !!config.surface_sites || config.rules.some((r) => r.metric === 'coverage');
    const meshFile = selected('mesh'),
      refFile = selected('ref'),
      scanFile = selected('scan');
    const incompatibleWork =
      (surface && !cloud && /\.(csv|ply)$/i.test(scanFile?.name)) ||
      (cloud && !surface && /\.(stl|stp|step)$/i.test(scanFile?.name));
    const meshCheck = identity(meshFile, mesh.value),
      pointCheck = identity(refFile, usesRef && ref.value);
    const unit = (node) => (node.value ? node.selectedOptions[0]?.textContent : 'нет единиц');
    const mismatch = meshCheck === 'mismatch' || pointCheck === 'mismatch';
    const missing = (attached && !meshFile) || (usesRef && pointBound && !refFile);
    const unavailable = [meshCheck, pointCheck].includes('unavailable');
    const reviewing = [meshCheck, pointCheck].includes('pending');
    const unitMismatch =
      (attached && meshFile && meshUnit.value && meshUnit.value !== get('meshScale').value) ||
      (usesRef && pointBound && refFile && refUnit.value && refUnit.value !== get('refScale').value);
    card.dataset.locked = String(locked);
    name.hidden = locked;
    lockedName.textContent = locked ? name.value : '';
    lockedName.hidden = !locked;
    if (locked) {
      edited = false;
      closeReplacement();
    }
    intro.querySelector('p').textContent = locked
      ? 'Задание зафиксировано для этой сессии. Сохраните пакет для передачи другому эксперту.'
      : 'Распределите 100 баллов и зафиксируйте задание до проверки работ.';
    templates.hidden = imports.hidden = add.hidden = locked;
    get('packageExport').hidden = !locked;
    rows.hidden = locked;
    lockedTable.hidden = !locked;
    readOnly.hidden = !locked;
    sites.hidden = (!surface && !get('includeSites').checked) || (locked && !get('includeSites').checked);
    empty.hidden = !!items.length;
    legend.hidden = !items.length;
    batch.hidden = !locked || !attached;
    add.disabled = locked || items.length >= 20;
    add.title = items.length >= 20 ? 'В одном задании доступно до 20 критериев' : 'Добавить условие';
    distribute.hidden = locked || items.length === 0;
    distribute.textContent = undo ? 'Вернуть веса' : 'Разделить поровну';
    distribute.title = undo
      ? 'Восстановить веса до выравнивания'
      : 'Разделить 100 баллов между всеми критериями, остаток добавить первым по одному баллу';
    counts.textContent = 'Критериев ' + items.length + ' из 20 · Критических ' + marked;
    const delta = Number((100 - total).toFixed(8));
    balance.textContent =
      total === 100 ? 'Распределено' : delta > 0 ? 'Осталось ' + delta : 'Сверх лимита ' + Math.abs(delta);
    meter.style.setProperty('--weight', Math.min(100, Math.max(0, total)) + '%');
    weight.dataset.state = total === 100 ? 'complete' : total > 100 ? 'over' : 'under';
    progress.hidden = !items.length;
    fileLabel.textContent = meshFile?.name ?? (attached ? 'Эталон задан по SHA-256' : 'Эталон не выбран');
    fileLabel.title = fileLabel.textContent;
    const hints = [];
    const bindingLabel = {
      match: 'Эталон привязан',
      pending: 'Сверка эталона',
      mismatch: 'Другой эталон',
      unavailable: 'Эталон не проверен',
    };
    if (meshFile && attached) hints.push(bindingLabel[meshCheck]);
    else if (meshFile) hints.push('Без привязки');
    else if (!attached) hints.push('Нужен для сравнения с CAD');
    if (attached) hints.push(unit(meshUnit));
    if (usesRef && pointBound) hints.push('Точки · ' + unit(refUnit));
    fileInfo.textContent = hints.join(' · ');
    attachment.dataset.warning = String(mismatch || missing || unavailable || !!unitMismatch);
    pointNote.textContent = config.surface_sites && pointBound ? ' · привязаны' : '';
    bind.hidden = locked || (!meshFile && !refFile);
    bind.textContent = attached && meshCheck === 'match' ? 'Обновить привязку' : 'Привязать файлы';
    const errors = [];
    name.setAttribute('aria-invalid', String(!name.value.trim()));
    if (!name.value.trim()) errors.push({ field: name, message: 'Укажите название задания.' });
    if (!items.length)
      errors.push({
        field: get('criteriaSurfaceExample'),
        message: 'Начните с шаблона или своего критерия.',
      });
    for (const [i, row] of items.entries()) {
      annotate(row, i);
      const issue = displayIssue(row, rowFields(row), i);
      if (issue) errors.push(issue);
    }
    if (total !== 100 && items.length)
      errors.push({ field: rowFields(items[0]).weight, message: 'Распределите ровно 100 баллов.' });
    if (usesMesh && !attached)
      errors.push({
        field: meshFile ? bind : fileLink,
        message: meshFile ? 'Привяжите выбранный эталон.' : 'Выберите эталон CAD и привяжите его к заданию.',
      });
    if (attached && !meshUnit.value)
      errors.push({ field: meshUnit, message: 'Выберите единицы эталона CAD.' });
    if (usesRef && !pointBound)
      errors.push({
        field: refFile ? bind : fileLink,
        message: refFile ? 'Привяжите контрольные точки.' : 'Выберите или назначьте контрольные точки.',
      });
    if (usesRef && pointBound && !refUnit.value)
      errors.push({ field: refUnit, message: 'Выберите единицы контрольных точек.' });
    if (config.surface_sites && !surface)
      errors.push({
        field: get('includeSites'),
        message: 'Для контрольных точек на модели выберите критерий сравнения поверхностей.',
      });
    const radiusInvalid = !!config.surface_sites && !numberValid(get('sitesRadius'), 1e-9, 1e9);
    get('sitesRadius').setAttribute('aria-invalid', String(radiusInvalid));
    if (radiusInvalid)
      errors.push({ field: get('sitesRadius'), message: 'Укажите радиус привязки от 10⁻⁹ до 10⁹ мм.' });
    if (!errors.length) {
      try {
        validate(config);
      } catch (e) {
        errors.push({ message: e.message });
      }
    }
    const repeatedly = (key) =>
      new Set(
        config.rules
          .filter((r) => (key === 'radius_mm' ? r.metric === 'coverage' : r.metric.endsWith('within')))
          .map((r) => r[key])
          .filter(Number.isFinite)
      ).size > 1;
    const registration = config.rules.some((r) => r.metric === 'registration');
    const notice = [
      [mismatch, 'Выбран другой файл. Сверьте его с заданием.'],
      [missing, 'Для проверки выберите файлы из задания.'],
      [unitMismatch, 'Единицы файлов отличаются от задания. Проверьте их перед расчётом.'],
      [unavailable, 'Не удалось сверить файлы на устройстве.'],
      [surface && cloud, 'Метрики облака и модели нельзя оценить в одном прогоне.'],
      [
        incompatibleWork,
        surface
          ? 'Для этих критериев нужна работа STL или STEP.'
          : 'Для этих критериев нужен скан PLY или CSV.',
      ],
      [
        repeatedly('distance_threshold_mm') || repeatedly('radius_mm'),
        'Заданы разные пороги для одного типа проверки. Часть критериев потребует отдельного расчёта.',
      ],
      [registration, 'Реперы проверяются только в индивидуальном режиме.'],
      [reviewing, 'Сверяем привязанные файлы…'],
    ].find(([condition]) => condition)?.[1];
    if (locked) frozenRows(items);
    const issue = errors[0];
    focusTarget = issue?.field ?? (unitMismatch || mismatch || missing || incompatibleWork ? fileLink : null);
    ready.dataset.state =
      issue && items.length ? 'error' : notice ? 'warning' : items.length ? 'good' : 'start';
    const message =
      issue?.message ||
      notice ||
      (locked
        ? attached
          ? 'Можно проверить серию работ.'
          : 'Задание для индивидуальной проверки.'
        : 'Задание можно зафиксировать.');
    if (hint.textContent !== message) hint.textContent = message;
    jump.hidden = !focusTarget || !items.length;
    jump.textContent = focusTarget === fileLink ? 'К файлам' : 'Исправить';
    if (focusTarget === fileLink) jump.onclick = linkToFiles;
    else jump.onclick = () => focusField(focusTarget);
    rerun.textContent = 'Повторить проверку';
    if (locked) rerun.classList.replace('button', 'ghost');
    return issue;
  }
  distribute.onclick = () => {
    if (freeze.hidden) return;
    const fields = Array.from(rows.children, (row) => rowFields(row).weight);
    const previous = undo;
    undo = previous ? null : fields.map((f) => f.value);
    balanceInProgress = true;
    fields.forEach((f, i) => {
      f.value = previous
        ? previous[i]
        : String(Math.floor(100 / fields.length) + (i < 100 % fields.length ? 1 : 0));
      f.dispatchEvent(new Event('input', { bubbles: true }));
    });
    balanceInProgress = false;
    refresh();
  };
  const editorEvent = (e) => {
    if (!freeze.hidden) {
      edited = true;
      closeReplacement();
      if (e.target.type !== 'file') status.hidden = true;
    }
    if (balanceInProgress) return;
    if (
      rows.contains(e.target) &&
      e.target.closest('label') === e.target.closest('.criteria-rule')?.children[3]
    )
      undo = null;
    refresh();
  };
  inner.addEventListener('input', editorEvent);
  inner.addEventListener('change', editorEvent);
  // The host rerenders every row after structural changes. Keep the expert in
  // the same part of the list, including during keyboard-only editing.
  add.addEventListener('click', () => {
    edited = true;
    closeReplacement();
    const title = rows.lastElementChild?.querySelector('input[type=text]:not([data-rule-number])');
    if (title) {
      focusField(title);
      title.select();
    }
  });
  let restoreFocus = null;
  rows.addEventListener(
    'change',
    (e) => {
      if (!e.target.matches('select')) return;
      const i = Number(e.target.closest('.criteria-rule')?.dataset.rb) - 1;
      restoreFocus = () => rows.children[i]?.querySelector('select')?.focus({ preventScroll: true });
    },
    true
  );
  rows.addEventListener(
    'click',
    (e) => {
      if (!e.target.matches('button.remove')) return;
      edited = true;
      closeReplacement();
      const i = Number(e.target.closest('.criteria-rule')?.dataset.rb) - 1;
      restoreFocus = () =>
        focusField(
          (rows.children[i] || rows.lastElementChild)?.querySelector(
            'input[type=text]:not([data-rule-number])'
          ) || add
        );
    },
    true
  );
  freeze.addEventListener('click', () => {
    const issue = refresh();
    if (issue?.field) focusField(issue.field);
  });
  const onRules = new MutationObserver(() => {
    undo = null;
    refresh();
    restoreFocus?.();
    restoreFocus = null;
  });
  onRules.observe(rows, { childList: true });
  const onContext = new MutationObserver((changes) => {
    if (changes.some((change) => status.contains(change.target))) status.hidden = false;
    refresh();
  });
  for (const node of [
    lock,
    status,
    ...document.querySelectorAll('[data-name="mesh"],[data-name="ref"],[data-name="scan"]'),
  ]) {
    if (node) onContext.observe(node, { childList: true, characterData: true, subtree: true });
  }
  for (const id of ['meshScale', 'refScale']) get(id)?.addEventListener('change', refresh);
  refresh();
}

// UI state lives in this tab. The report and the frozen rubric remain authoritative.
function mountDesk({
  selected,
  pickedWithoutTransfer,
  getReport,
  changeInput,
  closeNavigation,
  decimalValue,
}) {
  const $ = (id) => document.getElementById(id);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const main = $('start'),
    sidebar = $('navigation'),
    narrow = matchMedia('(max-width:970px)');
  const sections = {
    files: 'Файлы и параметры',
    results: 'Анализ',
    criteria: 'Критерии задания',
    batch: 'Серия и ведомость',
  };
  const names = { files: 'Файлы', results: 'Анализ', criteria: 'Критерии', batch: 'Серия' };
  const nav = all('[data-desk],[data-go]'),
    anchors = all('#inspectionNav a');
  const menu = $('examplesToggle'),
    dialog = $('replaceDialog'),
    finder = $('finder');
  const samples = new WeakSet();
  const markSamples = (files) => {
    for (const file of files) if (file) samples.add(file);
  };
  let waiting = false,
    follow = true;
  let dirty = false,
    previous = null,
    reroute = null,
    allowOnce = null;
  const make = (tag, cls, label) => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = label;
    return node;
  };
  function jump(node, center = false) {
    if (!node) return;
    if (node.tagName === 'DETAILS') node.open = true;
    if (!node.matches('input,button,select,a,textarea,summary')) node.tabIndex = -1;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: center ? 'center' : 'start', behavior: 'instant' });
  }
  const positions = new Map();
  function show(view, restore = false) {
    if (view === 'results' && !getReport()) return;
    const from = main.dataset.view;
    if (from !== view) positions.set(from, window.scrollY);
    if (waiting) follow = false;
    main.classList.remove('loading-series');
    if (view === 'criteria') $('criteriaCard').open = true;
    if (view === 'batch') $('batchPanel').open = true;
    closeNavigation();
    menuState();
    main.dataset.view = view;
    sync();
    const top = restore && from !== view ? positions.get(view) || 0 : 0;
    window.scrollTo({ top, behavior: 'instant' });
    if (document.activeElement?.closest('#navigation,#mobileNav,.main')) main.focus({ preventScroll: true });
  }
  function sync() {
    if (main.dataset.view === 'results' && !getReport()) main.dataset.view = 'files';
    const view = main.dataset.view;
    const judged = !$('quickJury').hidden;
    $('judgeJump').hidden = !judged;
    main.classList.toggle('judging', judged);
    $('newCheck').hidden = judged && view === 'results';
    $('goJudge').hidden = !$('newCheck').hidden;
    $('viewTitle').textContent =
      judged && view === 'results'
        ? 'Работа ' + $('returnBatch').textContent.split('·').at(-1).trim()
        : (narrow.matches ? names : sections)[view];
    for (const node of nav) {
      const key = node.dataset.desk || node.dataset.go;
      if (key === view) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
      if (key === 'results') {
        node.setAttribute('aria-disabled', String(!getReport()));
        node.title = getReport() ? 'Открыть текущий расчёт' : 'Сначала выполните проверку';
      }
    }
    const empty = !selected('scan') && !selected('mesh') && !selected('ref') && !getReport();
    $('quickExamples').hidden = !empty || !!$('regFile').files?.length || waiting;
    const label =
      empty && view === 'files'
        ? 'Выбрать работу'
        : all('.example[aria-pressed=true]').length || empty
          ? 'Свои файлы'
          : 'Новая проверка';
    $('newCheck').querySelector('span').textContent = label;
    $('newCheck').dataset.pick = String(empty && view === 'files' && !$('status').classList.contains('busy'));
    if (view === 'results') requestAnimationFrame(markSection);
  }
  $('criteriaCard').querySelector('summary').onclick = $('batchPanel').querySelector('summary').onclick = (
    e
  ) => e.preventDefault();
  for (const node of all('[data-step]'))
    node.addEventListener('click', (e) => {
      e.preventDefault();
      show(node.dataset.step, true);
    });
  for (const node of all('[data-go]'))
    node.onclick = () => document.querySelector('[data-desk="' + node.dataset.go + '"]').click();
  for (const node of all('[data-fire]')) node.onclick = () => $(node.dataset.fire).click();
  document.querySelector('.edit-link').onclick = (e) => {
    e.preventDefault();
    show('files');
    jump($('settingsCard'));
  };
  document.querySelector('.brand').onclick = (e) => {
    e.preventDefault();
    show(getReport() ? 'results' : 'files');
  };
  $('railToggle').onclick = () => {
    const folded = document.body.classList.toggle('folded');
    $('railToggle').setAttribute('aria-expanded', String(!folded));
    window.dispatchEvent(new Event('resize'));
  };
  function menuState() {
    const open = narrow.matches && menu.getAttribute('aria-expanded') === 'true';
    document.body.classList.toggle('menu-open', open);
    for (const node of [main, $('mobileNav'), document.querySelector('.topbar')]) node.inert = open;
    if (open) $('closeMenu').focus({ preventScroll: true });
  }
  new MutationObserver(menuState).observe(menu, { attributes: true, attributeFilter: ['aria-expanded'] });
  $('closeMenu').onclick = () => {
    closeNavigation();
    queueMicrotask(() => menu.focus());
  };
  narrow.addEventListener('change', () => {
    closeNavigation();
    menuState();
    sync();
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (!document.body.classList.contains('menu-open')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeNavigation();
        menuState();
        menu.focus();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = all('#navigation a[href], #navigation button').filter((n) => n.getClientRects().length);
      if (e.shiftKey && document.activeElement === items[0]) {
        e.preventDefault();
        items.at(-1).focus();
      } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
        e.preventDefault();
        items[0].focus();
      }
    },
    true
  );
  // A preflight hint routes to the precise unresolved field. The worker's validation still runs.
  const units = { scan: 'scale', mesh: 'meshScale', ref: 'refScale' };
  const fix = $('fixInput'),
    caption = $('runCaption');
  function preflight() {
    const validDistance = (field) => {
      const n = decimalValue(field);
      return n >= 1e-6 && n <= 1e6;
    };
    const scan = selected('scan'),
      mesh = selected('mesh'),
      ref = selected('ref'),
      reg = $('regFile').files[0];
    const labels = { scan: 'работа', mesh: 'эталон CAD', ref: 'контрольные точки' };
    const retained = Object.keys(units).filter((id) => samples.has(selected(id)));
    const mixed =
      retained.length && Object.keys(units).some((id) => selected(id) && !samples.has(selected(id)));
    const info = $('demoWarning');
    info.hidden = !mixed;
    info.textContent = mixed
      ? 'В проверке остались учебные данные (' +
        retained.map((id) => labels[id]).join(', ') +
        '). Проверьте выбор файлов.'
      : '';
    for (const id of Object.keys(units))
      $(id).closest('article').classList.toggle('sample-file', retained.includes(id));
    const model = /\.(stl|step|stp)$/i.test(scan?.name || '');
    const unresolved = Object.keys(units).filter((id) => selected(id) && !$(units[id]).value);
    $('setMM').hidden = !unresolved.length;
    $('setMM').textContent =
      'Указать мм для ' + (unresolved.length === 1 ? 'файла' : 'всех (' + unresolved.length + ')');
    $('setMM').onclick = () => {
      for (const id of unresolved) $(units[id]).value = '1';
      changeInput('settings');
    };
    for (const id of Object.keys(units)) {
      const field = $(units[id]);
      const auto = field.disabled && !!selected(id);
      field.closest('.file-units').classList.toggle('auto-unit', auto);
      field.closest('.file-units').querySelector('label').textContent = auto
        ? 'Из STEP → мм'
        : { scan: 'Единицы работы', mesh: 'Единицы CAD', ref: 'Единицы точек' }[id];
    }
    const cadMode = !scan && mesh;
    let issue;
    for (const id of ['scan', 'mesh', 'ref']) {
      const file = selected(id);
      if (!file) continue;
      const limit = /\.(step|stp)$/i.test(file.name) ? 16 : 64;
      if (
        !$(id)
          .accept.split(',')
          .some((ext) => file.name.toLowerCase().endsWith(ext))
      )
        issue = [id, 'Проверьте формат файла', $(id).accept, 'Заменить файл'];
      else if (!file.size || file.size > limit * 1048576)
        issue = [
          id,
          !file.size ? 'Пустой файл' : 'Превышен размер файла',
          'До ' + limit + ' МБ на файл.',
          'Заменить файл',
        ];
      if (issue) break;
    }
    if (!issue) {
      if (!scan && !mesh)
        issue = [
          'scan',
          'Добавьте работу или эталон',
          'Выберите файл на устройстве или откройте учебный пример.',
          'Выбрать работу',
        ];
      else if (scan && (model || mesh || ref || reg) && !$('scale').value)
        issue = ['scale', 'Укажите единицы работы', 'Проверьте масштаб исходного файла.', 'Выбрать единицы'];
      else if (mesh && !$('meshScale').value)
        issue = [
          'meshScale',
          'Укажите единицы эталона',
          'Масштаб работы и эталона задаётся отдельно.',
          'Выбрать единицы',
        ];
      else if (!cadMode && ref && !$('refScale').value)
        issue = [
          'refScale',
          'Укажите единицы контрольных точек',
          'Выберите единицы для CSV или PLY.',
          'Выбрать единицы',
        ];
      else if (scan && mesh && !validDistance($('tol')))
        issue = [
          'tol',
          'Проверьте порог отклонения',
          'От 0,000001 до 1 000 000 мм. Например, 0,15.',
          'Указать порог',
        ];
      else if (scan && ref && !validDistance($('radius')))
        issue = [
          'radius',
          'Проверьте радиус контроля',
          'От 0,000001 до 1 000 000 мм. Например, 0,15.',
          'Указать радиус',
        ];
      else if (scan && reg && ($('aligned').checked || $('icp').checked))
        issue = [
          'regClear',
          'Выберите один способ совмещения',
          'Удалите CSV реперов или снимите флажок совмещения.',
          'Проверить реперы',
        ];
      else if (
        scan &&
        reg &&
        (!(decimalValue($('regTol')) >= 1e-6 && decimalValue($('regTol')) <= 1e6) || reg.size > 262144)
      )
        issue = [
          'regTol',
          'Проверьте файл и порог реперов',
          'Порог от 0,000001 до 1 000 000 мм. CSV до 256 КБ.',
          'К реперам',
        ];
      else if (scan && !mesh && ($('icp').checked || (model && ref)))
        issue = [
          'mesh',
          'Требуется эталон CAD',
          'Загрузите модель эталона в формате STL или STEP.',
          'Выбрать эталон',
        ];
      else if (scan && (mesh || ref) && !reg && !$('aligned').checked && !$('icp').checked)
        issue = [
          'aligned',
          'Укажите способ совмещения',
          mesh
            ? 'Подтвердите координаты, выберите ICP или загрузите реперы.'
            : 'Подтвердите координаты или загрузите реперы.',
          'К совмещению',
        ];
    }
    const [target, title, detail, action] =
      issue ||
      (cadMode
        ? ['', 'Эталон готов к настройке', 'Назначьте точки без загрузки работы.']
        : [
            '',
            mesh || ref ? 'Всё готово к сравнению' : 'Готово к диагностике',
            mesh || ref
              ? 'Проверьте единицы, пороги и способ совмещения.'
              : 'Проверка одного файла без сравнения с эталоном.',
          ]);
    caption.querySelector('b').textContent = title;
    caption.querySelector('span').textContent = detail;
    fix.hidden = !issue;
    fix.textContent = action || '';
    $('run').hidden = !!issue || !!cadMode;
    $('cadOnly').hidden = !mesh || !$('meshScale').value || !!(cadMode && issue);
    $('cadOnly').className = cadMode ? 'button' : 'ghost';
    fix.onclick = () => {
      if (target.startsWith('reg')) $('regOptions').open = true;
      const field = $(target);
      if (field.type === 'file') field.click();
      else jump(field, true);
    };
  }
  for (const node of all('#settingsCard input[inputmode=decimal]')) node.addEventListener('input', preflight);
  for (const item of all('.align-choices .alignment'))
    item.onclick = (e) => {
      if (!e.target.closest('label,input')) item.querySelector('input').click();
    };
  $('nextWork').onclick = () => {
    document.querySelector('[data-clear=scan]').click();
    $('regFile').value = '';
    $('regOptions').open = false;
    $('icp').checked = $('aligned').checked = false;
    $('scale').value = '';
    changeInput();
    show('files');
    jump($('scan'), true);
  };
  const navBox = $('inspectionNav');
  new MutationObserver(() => {
    document.querySelector('.back-to-list').hidden = $('returnBatch').hidden;
  }).observe($('returnBatch'), { attributes: true, attributeFilter: ['hidden'] });
  $('goJudge').onclick = () => $('judgeJump').click();
  new MutationObserver(sync).observe($('quickJury'), { attributes: true, attributeFilter: ['hidden'] });
  function markSection() {
    if (main.dataset.view !== 'results') return;
    const visible = anchors.filter((a) => !a.hidden && a.id !== 'judgeJump');
    const line = navBox.getBoundingClientRect().bottom + 24;
    let current = visible[0];
    let closest = -Infinity;
    for (const a of visible) {
      const top = $(a.hash.slice(1)).getBoundingClientRect().top;
      if (top <= line && top >= closest) {
        closest = top;
        current = a;
      }
    }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4)
      current = visible.at(-1);
    for (const a of visible) {
      if (a === current) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    }
  }
  let frame = 0;
  window.addEventListener(
    'scroll',
    () => {
      if (!frame && main.dataset.view === 'results')
        frame = requestAnimationFrame(() => {
          frame = 0;
          markSection();
        });
    },
    { passive: true }
  );
  for (const a of anchors)
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const id = a.hash.slice(1);
      if (id === 'controlSummary') $('controlDetails').open = true;
      if (id === 'criteriaOutcome') $('criteriaOutcome').querySelector('details').open = true;
      jump($(id));
      if (id === 'quickJury') $('quickChoice')?.focus({ preventScroll: true });
      if (id === 'reviewPanel') $('reviewCode').focus({ preventScroll: true });
      const edge = a.getBoundingClientRect().left - navBox.getBoundingClientRect().left;
      if (edge < 0 || edge + a.offsetWidth > navBox.clientWidth) navBox.scrollLeft += edge - 16;
      markSection();
    });
  const watch = $('watchList');
  function summary() {
    const r = getReport();
    if (!r) return;
    $('nextWork').hidden =
      !selected('mesh') ||
      !!document.querySelector('.example[aria-pressed=true]') ||
      !$('returnBatch').hidden;
    for (const a of anchors) {
      const node = $(a.hash.slice(1));
      a.hidden = node.hidden || (node === $('primaryOrbit') && !node.children.length);
      a.removeAttribute('aria-current');
    }
    navBox.hidden = false;
    navBox.scrollLeft = 0;
    watch.replaceChildren();
    function action(text, id, warn = false, before) {
      const btn = make('button', warn ? 'attention' : '', text + ' →');
      btn.type = 'button';
      btn.onclick = () => {
        before?.();
        navBox.querySelector('[href="#' + id + '"]').click();
      };
      watch.append(btn);
      return btn;
    }
    document.querySelector('.back-to-list').hidden = $('returnBatch').hidden;
    if (!$('demoWarning').hidden) {
      const warning = make('button', 'attention', 'Используются учебные файлы →');
      warning.onclick = () => show('files');
      watch.append(warning);
    }
    const reg = r.registration;
    if (reg) {
      const icp = reg.method === 'rigid_icp',
        ok = reg.status === 'OK';
      action(
        ok
          ? icp
            ? 'ICP · проверьте ориентацию'
            : 'Реперы · проверено'
          : icp
            ? 'ICP · совмещение не подтверждено'
            : 'Проверьте совмещение',
        'registrationPanel',
        !ok || icp
      );
    }
    if (r.source?.geometry_comparison_blocked || r.mesh_invalid_for_distance)
      action('Сравнение ограничено · проверьте сетку', 'geometryDetails', true);
    if (/Порог близок/.test($('cadInfo').textContent))
      action('Порог близок к погрешности STEP', 'cadInfo', true);
    const extra = r.feature_inspection;
    if (extra?.directions.some((d) => d.outside)) {
      const max = Math.max(...extra.directions.map((d) => d.max_mm));
      const btn = action(
        'Сетка · до ' + max.toLocaleString('ru-RU', { maximumSignificantDigits: 6 }) + ' мм',
        'featureCheck',
        true
      );
      btn.id = 'showFeatureMax';
      btn.title = 'Показать на карте наибольшее отклонение среди проверенных точек сеток';
      btn.onclick = () => {
        const i = extra.directions.findIndex((d) => d.max_mm === max);
        $('featureResults')
          .querySelector('[data-direction="' + i + '"]')
          .click();
      };
    }
    const sites = r.surface_comparison?.control_sites;
    if (sites)
      action(
        'Точки вне допуска или эталона · ' + (sites.outside + sites.off_reference),
        'controlSummary',
        !!(sites.outside + sites.off_reference)
      );
    const data = r.measurements;
    if (data?.mode === 'comparison') {
      for (const [key, label] of [
        ['outside', 'Размеры вне допуска'],
        ['review', 'Требуют проверки'],
      ]) {
        if (data.counts[key]) {
          const warning = action(label + ' · ' + data.counts[key], 'measurementsPanel', true, () => {
            $('meKind').value = '';
            if ($('meFind')) $('meFind').value = '';
            document.querySelector('[data-me-filter="' + key + '"]').click();
          });
          warning.dataset.issue = key;
          warning.title = 'Открыть список · ' + label;
          warning.replaceChildren(
            make('span', 'wide-label', label),
            make('span', 'short-label', key === 'outside' ? 'Вне допуска' : 'Проверить'),
            make('b', '', String(data.counts[key]))
          );
        }
      }
      if (data.modified_after_analysis) action('Допуски изменены', 'measurementsPanel', true);
    }
    if (!$('criteriaOutcome').hidden) {
      const cr = r.criteria_report;
      const preliminary = !cr.fixed_before_analysis;
      action(
        (preliminary ? 'Демо · ' : 'Баллы · ') + $('criteriaScore').textContent,
        'criteriaOutcome',
        preliminary || cr.critical_fail || cr.unknown
      );
    }
    if (r.surface_probes?.length) {
      const poses = make('button', '', 'Замеры на карте · ' + r.surface_probes.length + ' →');
      poses.type = 'button';
      poses.onclick = () => {
        const el = $('insRecords');
        el.open = true;
        jump(el);
      };
      watch.append(poses);
    }
    if (
      !$('inspection').hidden &&
      !$('measurementsPanel').hidden &&
      $('measurementsPanel').dataset.mappable
    ) {
      const total = $('measurementsPanel').dataset.mappable;
      const button = make('button', 'map-issues', '');
      button.append(
        make('span', 'wide-label', 'Показать на карте'),
        make('span', 'short-label', 'На карте'),
        make('b', '', total)
      );
      button.setAttribute(
        'aria-description',
        'Показать замечания на карте · ' + total + ' из ' + (data.counts.outside + data.counts.review)
      );
      button.id = 'walkIssues';
      button.type = 'button';
      button.title =
        'Можно показать на карте ' +
        total +
        ' из ' +
        (data.counts.outside + data.counts.review) +
        ' замечаний. Для остальных откройте список размеров.';
      button.setAttribute('aria-controls', 'inspection');
      button.onclick = () => $('meWalkFirst')?.click();
      watch.append(button);
    }
    watch.hidden = !watch.children.length;
    watch.classList.toggle(
      'dim-only',
      !!watch.children.length &&
        Array.from(watch.children).every((b) => b.dataset.issue || b.id === 'walkIssues')
    );
    $('snapshot').classList.toggle(
      'paired',
      !$('inspection').hidden && !$('insight').hidden && $('insight').children.length === 2
    );
    $('snapshot').classList.toggle('few', watch.children.length > 0 && watch.children.length <= 3);
    requestAnimationFrame(markSection);
  }
  $('measurementsPanel').addEventListener('reverse-lab-tolerance', () => {
    dirty = true;
    summary();
  });
  window.addEventListener('reverse-lab-features', (e) => {
    if (e.detail === 'done') summary();
  });
  window.addEventListener('reverse-lab-probes', () => {
    dirty = true;
    $('reportHint').textContent = 'Изменения в этой вкладке';
    summary();
  });
  // Guard intentional replacement and keep a single recoverable report in memory on an input edit.
  const recover = make('button', 'ghost', 'Скачать прошлый отчёт');
  recover.type = 'button';
  recover.hidden = true;
  document.querySelector('.hero').append(recover);
  recover.onclick = () => {
    const a = make('a', '', '');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(previous, null, 2)], { type: 'application/json' }));
    a.download = 'reverse-lab-previous.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    previous = null;
    recover.hidden = true;
  };
  function beforeReset() {
    positions.delete('results');
    if (dirty && getReport()) {
      previous = getReport();
      recover.hidden = false;
    }
    dirty = false;
    $('reportHint').textContent = '';
  }
  $('reviewPanel').addEventListener('input', () => {
    dirty = true;
    $('reportHint').textContent = 'Изменения в этой вкладке';
  });
  function saved() {
    dirty = false;
    $('reportHint').textContent = 'Начата загрузка JSON';
  }
  window.addEventListener('beforeunload', (event) => {
    if (dirty || previous) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  document.addEventListener(
    'click',
    (e) => {
      const button = e.target.closest('button.example,#newCheck,#nextWork');
      if (!button || button === allowOnce) return;
      if (button.id === 'newCheck' && button.dataset.pick === 'true' && !waiting) {
        e.stopImmediatePropagation();
        e.preventDefault();
        $('scan').click();
        return;
      }
      const own = ['mesh', 'scan', 'ref', 'regFile'].some(
        (id) => $(id).files?.length || pickedWithoutTransfer.has(selected(id))
      );
      if (!dirty && (!own || button.id === 'nextWork')) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      closeNavigation();
      reroute = button;
      dialog.returnValue = '';
      dialog.querySelector('p').textContent =
        button.id === 'nextWork'
          ? 'Работа и её заключение будут сброшены. Эталон, точки и пороги сохранятся.'
          : 'Открытый расчёт и файлы будут сброшены. Задание и ведомость останутся в этой вкладке.';
      $('saveBefore').hidden = !getReport();
      dialog.showModal();
    },
    true
  );
  // A worksheet decision is already stored in the series. Only prompt if
  // there are separate individual observations that the next run would clear.
  function guardInspection(id, open) {
    if (!dirty || !getReport()) return false;
    reroute = open;
    dialog.returnValue = '';
    dialog.querySelector('p').textContent =
      'В индивидуальном отчёте есть несохранённые изменения. Перед открытием ' +
      id +
      ' можно скачать JSON с замерами и заключением. Записанные решения останутся в ведомости.';
    $('saveBefore').hidden = false;
    dialog.showModal();
    return true;
  }
  dialog.onclose = () => {
    const next = reroute;
    reroute = null;
    if (!next || !['save', 'replace'].includes(dialog.returnValue)) return;
    if (dialog.returnValue === 'save') $('download').click();
    dirty = false;
    if (typeof next === 'function') return next();
    allowOnce = next;
    next.click();
    allowOnce = null;
  };
  function opening() {
    if (main.dataset.view === 'files') {
      main.classList.add('loading-series');
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }
  function status(kind) {
    if (kind !== 'busy') main.classList.remove('loading-series');
    if (kind === 'busy' && !waiting) follow = true;
    waiting = kind === 'busy';
    const feedback = $('status').parentElement;
    feedback.hidden = !$('status').textContent || kind === 'done';
    feedback.dataset.running = String(waiting);
    $('cancelBusy').hidden = !waiting;
    sync();
    if (kind === 'warn' && !getReport()) {
      if (main.dataset.view !== 'files' && follow) show('files');
      $('status').scrollIntoView({ block: 'center' });
    }
    main.setAttribute('aria-busy', String(kind === 'busy'));
  }
  // Palette commands call existing controls, preserving all validation and confirmation handlers.
  const query = $('findQuery'),
    list = $('findList');
  let choices = [],
    index = 0,
    demosOnly = false;
  function paintChoice() {
    for (const [i, b] of choices.entries()) b.classList.toggle('highlight', index === i);
    choices[index]?.scrollIntoView({ block: 'nearest' });
  }
  function results() {
    list.replaceChildren();
    choices = [];
    index = 0;
    const term = query.value.trim().toLowerCase().replaceAll('ё', 'е');
    const add = (name, action, group, keys = '') => {
      if (!(name + ' ' + keys).toLowerCase().replaceAll('ё', 'е').includes(term)) return;
      const b = make('button', 'find-result', name);
      b.append(make('small', '', group));
      b.type = 'button';
      b.onclick = () => {
        finder.close();
        action();
      };
      list.append(b);
      choices.push(b);
    };
    if (!demosOnly) {
      for (const [key, title] of Object.entries(sections))
        if (key !== 'results' || getReport())
          add(title, () => document.querySelector('[data-desk="' + key + '"]').click(), 'Раздел');
      if (getReport()) {
        for (const a of anchors)
          if (!a.hidden)
            add(
              a.textContent,
              () => {
                show('results');
                a.click();
              },
              'Анализ'
            );
        add('Скачать отчёт JSON', () => $('download').click(), 'Отчёт');
        add(
          'Печать / PDF',
          () => {
            show('results');
            $('print').click();
          },
          'Отчёт'
        );
      }
      add(
        'Методика, форматы и ограничения',
        () => {
          show('files');
          jump($('methods'));
        },
        'Справка',
        'помощь'
      );
      if (!recover.hidden) add('Скачать прошлый отчёт', () => recover.click(), 'Отчёт', 'JSON');
      if (!$('quickJury').hidden)
        add(
          'К решению по работе',
          () => {
            show('results');
            $('goJudge').click();
          },
          'Серия',
          'эксперт'
        );
      add('Оценочный лист · Excel', () => $('openSheet').click(), 'Жюри', 'Профессионалы чемпионат форма ведомость xlsx субкритерии');
      add('Начать новую проверку', () => $('newCheck').click(), 'Действие', 'свои файлы');
    }
    for (const node of all('.example'))
      add(
        node.querySelector('b').textContent,
        () => node.click(),
        'Пример',
        node.querySelector('small').textContent
      );
    if (!choices.length) list.append(make('p', '', 'Совпадений нет. Измените запрос.'));
    paintChoice();
  }
  function openSearch(demos = false) {
    closeNavigation();
    demosOnly = demos;
    query.value = '';
    query.placeholder = demos ? 'Поиск примера…' : 'Действие или пример…';
    finder.showModal();
    query.focus();
    results();
  }
  query.oninput = results;
  query.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      choices[index]?.click();
    }
    if (!choices.length || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    index = (index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
    paintChoice();
  };
  $('openFinder').onclick = () => openSearch();
  $('findDemo').onclick = () => openSearch(true);
  $('findClose').onclick = () => finder.close();
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.isComposing) return;
    if (
      ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') ||
      (e.key === '?' && !e.target.closest('input,select,textarea,[contenteditable]'))
    ) {
      e.preventDefault();
      openSearch();
    }
  });
  sync();
  preflight();
  function displayResult() {
    if (follow) show('results');
    else sync();
  }
  return {
    show,
    sync,
    status,
    preflight,
    opening,
    guardInspection,
    hasEdits: () => dirty,
    beforeReset,
    summary,
    saved,
    displayResult,
    markSamples,
  };
}


// Build the preview and A4 pages from the same whitelisted fields. Never clone
// application markup into the report: hidden panels can contain personal data.
function mountPrintUX({ getReport }) {
  const $ = (id) => document.getElementById(id);
  const read = (id) => $(id)?.textContent.trim() || '';
  const shown = (id) => !!$(id) && !$(id).hidden;
  const active = (id) => $(id)?.getAttribute('aria-pressed') === 'true';
  const create = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  if (!$('print') || $('pdfStudio')) return;
  const dlg = create('dialog');
  dlg.id = 'pdfStudio';
  dlg.setAttribute('aria-labelledby', 'pdfTitle');
  dlg.innerHTML =
    '<header><div><h2 id="pdfTitle">Печатный отчёт</h2><p id="pdfSubtitle"></p></div><button type="button" aria-label="Закрыть" id="pdfClose">×</button></header>' +
    '<div class="pdf-layout"><form id="pdfSetup" autocomplete="off">' +
    '<div class="pdf-shield"><label><input id="pdfPrivate" type="checkbox" checked> Без личных данных</label><p>Скрыты имена файлов, введённые вручную коды и тексты. Коды серии и контрольные суммы остаются.</p></div>' +
    '<div id="pdfPersonal" hidden><label>Конкурс и модуль<input id="pdfContest" type="text" maxlength="120" placeholder="Например, модуль Б"></label>' +
    '<label>Эксперт<input id="pdfAuthor" type="text" maxlength="80" placeholder="Фамилия или код"></label>' +
    '<label><input id="pdfNotes" type="checkbox" checked> Код, комментарий и названия</label>' +
    '<label><input id="pdfNames" type="checkbox"> Имена файлов</label></div>' +
    '<fieldset><legend>Разделы</legend>' +
    '<label><input id="pdfChart" type="checkbox" checked> <span id="pdfChartLabel">Карта отклонений</span></label>' +
    '<label><input id="pdfRules" type="checkbox" checked> Таблица критериев</label>' +
    '<label><input id="pdfMesh" type="checkbox" checked> Подробности сетки</label>' +
    '<label><input id="pdfSign" type="checkbox" checked> Строка для подписи</label>' +
    '<label>Размеры, мм<select id="pdfDims"><option value="flag">Вне допуска и спорные</option><option value="all">Все измерения</option><option value="counts">Только сводка</option></select></label>' +
    '</fieldset><p>Настройки действуют для текущего отчёта. Результаты расчёта, баллы и JSON сохраняются без изменений.</p>' +
    '<p>Для PDF выберите «Сохранить как PDF» в окне печати. Отключите колонтитулы браузера, если в них есть путь к файлу.</p></form>' +
    '<section tabindex="0" aria-label="Предпросмотр отчёта" id="pdfPreview"></section></div>' +
    '<footer><button type="button" class="ghost" id="pdfCancel">Назад</button><button type="button" class="ghost" id="pdfSwitch" aria-controls="pdfPreview">Предпросмотр</button><button type="button" class="button" id="pdfRun"><svg class="icon" aria-hidden="true"><use href="#i-print"/></svg> Печатать</button></footer>';
  const sheet = create('div');
  sheet.id = 'pdfPages';
  document.body.append(dlg, sheet);
  const num = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
  const fmt = (n) =>
    !Number.isFinite(n)
      ? '—'
      : n && Math.abs(n) < 1e-6
        ? n.toExponential(3).replace('.', ',')
        : num.format(n);
  const state = { within: 'В допуске', outside: 'Вне допуска', review: 'Проверить', info: 'Справочно' };
  const checked = (id) => $(id).checked;
  const value = (id) => $(id).value.trim();
  const privateMode = () => checked('pdfPrivate');
  const useNotes = () => !privateMode() && checked('pdfNotes');
  const sameReport = new WeakMap();
  function configure(r) {
    // Reset on a new calculation even when two participants have the same code.
    if (!sameReport.has(r)) {
      $('pdfSetup').reset();
      sameReport.set(r, true);
      $('pdfDims').value = r.measurements?.rows.some((x) => x.status === 'outside' || x.status === 'review')
        ? 'flag'
        : 'all';
    }
    $('pdfChartLabel').textContent = shown('inspection')
      ? shown('probePrint')
        ? 'Карта и закладки замеров'
        : 'Карта в текущем ракурсе'
      : r.site_coverage
        ? '3D-вид и покрытие'
        : '3D-вид';
    $('pdfRules').closest('label').hidden = !r.criteria_report;
    $('pdfMesh').closest('label').hidden = !(r.source_topology || r.mesh_topology);
    $('pdfDims').closest('label').hidden = !r.measurements?.rows.length;
    $('pdfDims').options[0].disabled = r.measurements?.mode !== 'comparison';
    $('pdfPersonal').hidden = privateMode();
    $('pdfSubtitle').textContent = read('resultHeading') + ' · A4';
  }
  function section(dest, title, cls = '') {
    const s = create('section', 'paper-section ' + cls);
    s.append(create('h3', null, title));
    dest.append(s);
    return s;
  }
  function table(dest, labels, rows, cls) {
    if (!rows.length) return;
    const t = create('table', cls),
      head = t.createTHead().insertRow(),
      body = t.createTBody();
    for (const l of labels) head.append(create('th', null, l));
    for (const [cells, status] of rows) {
      const tr = body.insertRow();
      tr.dataset.status = status || '';
      for (const field of cells) tr.insertCell().textContent = field;
    }
    dest.append(t);
  }
  function note(dest, text, attention = false) {
    if (text) dest.append(create('p', attention ? 'paper-warn' : '', text));
  }
  function metrics(dest, id) {
    const cards = create('div', 'paper-cards');
    for (const metric of $(id).querySelectorAll('.metric')) {
      const cell = create('div');
      cell.append(
        create('span', '', metric.querySelector('span').textContent),
        create('b', '', metric.querySelector('b').textContent)
      );
      cards.append(cell);
    }
    if (cards.children.length) dest.append(cards);
  }
  function picture(dest, source) {
    const canvas = $(source);
    if (!canvas?.width || !canvas.height) return;
    const image = create('canvas');
    const scale = Math.min(1, 1450 / Math.max(canvas.width, canvas.height));
    image.width = Math.round(canvas.width * scale);
    image.height = Math.round(canvas.height * scale);
    image.getContext('2d').drawImage(canvas, 0, 0, image.width, image.height);
    dest.append(image);
  }
  function plot(dest) {
    if (!checked('pdfChart')) return;
    if (!shown('inspection')) {
      const view = section(dest, read('orbitTitle'), 'paper-card');
      picture(view, 'orbitPlot');
      note(view, read('orbitLegend'));
      return;
    }
    const mode = $('insCanvas').dataset.display;
    const split = active('insCompare') && mode === 'surface';
    const which = active('insReverse') ? 'CAD → работа' : 'Работа → CAD';
    const map = section(
      dest,
      'Карта отклонений · ' + (split ? 'слева работа, справа CAD' : which),
      'paper-card'
    );
    const layout = create('div', 'paper-map'),
      frame = create('div'),
      legend = create('div', 'paper-key');
    map.append(layout);
    layout.append(frame, legend);
    picture(frame, 'insCanvas');
    legend.append(create('b', '', which + ' · мм'));
    for (const band of $('insBands').children) {
      const line = create('div'),
        swatch = create('i');
      swatch.style.backgroundColor = band.style.getPropertyValue('--tone');
      line.append(
        swatch,
        create('span', '', band.childNodes[1].textContent),
        create('b', '', band.querySelector('b').textContent)
      );
      legend.append(line);
    }
    note(legend, 'Вне порога ' + read('insLimit') + ' · ' + read('insCount'));
    if (mode === 'rendering') note(map, 'Поверхность ещё строится. На рисунке показаны точки выборки.', true);
    else if (!split) note(map, read('insModeNote'));
    if (shown('insResolution')) note(map, read('insResolution'), true);
    if (checked('insExcess'))
      note(map, 'Фильтр «Только превышения» включён. Статистика относится ко всей выборке.');
    if (mode === 'points' && read('insVisible')) note(map, read('insVisible'));
    if (split)
      note(
        map,
        'Обе модели показаны в одном масштабе. Количество точек в легенде относится к направлению «' +
          which +
          '».'
      );
    if (shown('probePrint')) {
      const root = $('probePrint');
      const saved = section(
        dest,
        root.querySelector('h3')?.textContent || 'Закладки на карте',
        'paper-probes'
      );
      const cells = (node) => Array.from(node.cells, (cell) => cell.textContent);
      const head = root.querySelector('thead tr');
      if (head)
        table(
          saved,
          cells(head),
          Array.from(root.querySelectorAll('tbody tr'), (tr) => [cells(tr)]),
          'paper-probe-list'
        );
      for (const p of root.querySelectorAll('p')) note(saved, p.textContent);
    }
  }
  function dimensions(dest, data) {
    if (!data?.rows.length) return;
    const compare = data.mode === 'comparison',
      mode = value('pdfDims');
    const rows = data.rows.filter(
      (row) => mode === 'all' || (mode === 'flag' && ['outside', 'review'].includes(row.status))
    );
    const s = section(
      dest,
      'Размеры и элементы · мм' +
        (rows.length !== data.rows.length ? ' · строки ' + rows.length + ' из ' + data.rows.length : '')
    );
    const intro = create('div', 'paper-note');
    s.append(intro);
    note(
      intro,
      Object.entries(data.counts)
        .filter(([, n]) => n)
        .map(([k, n]) => state[k] + ' ' + n)
        .join('  ·  ')
    );
    note(
      intro,
      data.mode === 'cloud'
        ? 'Размах точек зависит от полноты скана.'
        : 'Измерения по сетке. Контур отверстия не подтверждает сквозной проход. Размеры не изменяют баллы.'
    );
    if (data.truncated)
      note(intro, 'Достигнут предел распознавания. Часть элементов не вошла в анализ.', true);
    if (data.modified_after_analysis)
      note(
        intro,
        'Допуски менялись после расчёта. Первоначальный допуск ±' + fmt(data.tolerance) + ' мм.',
        true
      );
    if (rows.length < data.rows.length)
      note(intro, 'Сокращённая таблица. Все полученные измерения доступны в CSV и JSON.');
    table(
      s,
      compare
        ? ['Элемент', 'Эталон', 'Работа', 'Разность', '± допуск', 'Результат']
        : ['Элемент', 'Значение', 'Статус'],
      rows.map((row) => {
        const label = row.label + (row.reason ? ' · ' + row.reason : '');
        return [
          compare
            ? [
                label,
                fmt(row.nominal),
                fmt(row.actual),
                fmt(row.delta),
                fmt(row.tolerance),
                state[row.status],
              ]
            : [label, fmt(row.actual), state[row.status]],
          row.status,
        ];
      }),
      'paper-dims'
    );
  }
  function compose(r) {
    configure(r);
    const page = create('article', 'rl-paper' + (r.site_coverage ? ' paper-coverage' : ''));
    const serial = shown('returnBatch') ? read('returnBatch').match(/\bA\d{3,}\b/)?.[0] : null;
    const src = r.source || {},
      review = r.expert_review,
      grade = r.criteria_report;
    const code = serial || (useNotes() && review?.work_code) || '';
    const time = new Date(r.generated_at).toLocaleString('ru-RU');
    const banner = create('header');
    banner.append(create('b', '', 'Reverse Lab ' + r.software.version), create('span', '', time));
    page.append(banner);
    if (!privateMode() && value('pdfContest')) page.append(create('p', 'paper-event', value('pdfContest')));
    page.append(create('h2', '', read('resultHeading') + (code ? ' · ' + code : '')));
    const omissions = [];
    if (!checked('pdfChart')) omissions.push(shown('probePrint') ? 'карта и замеры на ней' : 'иллюстрации');
    if (grade && !checked('pdfRules')) omissions.push('таблица критериев');
    if ((r.source_topology || r.mesh_topology) && !checked('pdfMesh')) omissions.push('подробности сетки');
    if (r.measurements?.rows.length && value('pdfDims') !== 'all') {
      if (value('pdfDims') === 'counts') omissions.push('таблица размеров');
      else if (r.measurements.rows.some((row) => !['outside', 'review'].includes(row.status)))
        omissions.push('часть размеров');
    }
    const edition = [];
    if (privateMode()) edition.push('Без личных данных');
    if (omissions.length) edition.push('Сокращённая копия. Исключено — ' + omissions.join(', '));
    if (edition.length) note(page, edition.join(' · '));
    const demo =
      shown('exampleBanner') ||
      shown('fixtureInfo') ||
      src.type?.startsWith('synthetic_') ||
      (serial && shown('trainingSeries')) ||
      shown('demoWarning');
    if (demo)
      note(
        page,
        shown('fixtureInfo') ? 'Учебный пример · ' + read('fixtureName') : 'Использованы учебные данные.',
        true
      );
    if (!privateMode() && checked('pdfNames')) note(page, r.input_label);
    if (src.geometry_comparison_blocked)
      note(page, 'Совмещение не подтверждено. Сравнение остановлено.', true);
    if (r.comparison) {
      const per = r.surface_comparison?.sample_count_per_direction;
      note(
        page,
        'Порог ' +
          fmt(r.comparison.threshold_mm) +
          ' мм' +
          (per ? ' · по ' + fmt(per) + ' точек на каждой сетке' : '')
      );
    }
    if (r.surface_comparison?.reference_to_source) {
      const cards = create('div', 'paper-insights');
      for (const [label, m] of [
        ['Работа → CAD', r.comparison],
        ['CAD → работа', r.surface_comparison.reference_to_source],
      ]) {
        const cell = create('div');
        cell.append(
          create('b', '', label),
          create('strong', '', fmt(Math.round(m.within * 10000) / 100) + ' %')
        );
        note(
          cell,
          'В допуске по выборке · RMS ' +
            fmt(m.rms) +
            ' · P95 ' +
            fmt(m.p95) +
            ' · макс. ' +
            fmt(m.max) +
            ' мм'
        );
        cards.append(cell);
      }
      page.append(cards);
    } else metrics(page, 'metrics');
    if (r.registration) {
      const reg = section(page, read('regTitle') + ' · ' + read('regStatus'), 'paper-card');
      metrics(reg, 'regMetrics');
      note(reg, read('regInterpret'), r.registration.status !== 'OK');
    }
    plot(page);
    if (r.feature_inspection) {
      const extra = section(page, 'Мелкие детали · дополнительная проверка', 'paper-card');
      table(
        extra,
        ['Направление', 'Проверок', 'Вне порога', 'Макс., мм', 'X / Y / Z, мм'],
        r.feature_inspection.directions.map((d, i) => [
          [
            i ? 'CAD → работа' : 'Работа → CAD',
            d.count,
            d.outside,
            fmt(d.max_mm),
            d.worst.xyz_mm.map(fmt).join(' / '),
          ],
          d.outside ? 'outside' : 'within',
        ]),
        'paper-feature-table'
      );
      note(
        extra,
        'Порог ' +
          fmt(r.feature_inspection.threshold_mm) +
          ' мм. Вершины, середины рёбер и центры граней. Число проверок вне порога не равно числу дефектов. На баллы не влияет.'
      );
    }
    if (!r.cad_only) {
      const final = section(
        page,
        'Заключение эксперта · ' + $('reviewDecision').selectedOptions[0].textContent,
        'paper-card'
      );
      if (review?.comment) note(final, useNotes() ? review.comment : 'Комментарий скрыт в этой копии.');
      note(final, 'Индивидуальное заключение не изменяет решение в ведомости.');
    }
    if (grade) {
      const rules = section(page, 'Критерии задания · ' + read('criteriaScore'), 'paper-rules');
      if (useNotes()) note(rules, grade.rubric.name);
      note(
        rules,
        read('criteriaDisposition'),
        !grade.fixed_before_analysis || grade.critical_fail || grade.unknown
      );
      if (checked('pdfRules')) {
        table(
          rules,
          ['Критерий', 'Требование', 'Измерение', 'Результат', 'Баллы'],
          grade.rows.map((rule, i) => {
            const cells = Array.from($('criteriaOutcomeRows').rows[i].cells, (cell) => cell.textContent);
            if (!useNotes())
              cells[0] =
                i +
                1 +
                '. ' +
                (getCriteriaMetrics()[rule.metric]?.label || rule.metric) +
                (rule.critical ? ' · критический' : '');
            return [
              cells,
              rule.status === 'FAIL' ? 'outside' : rule.status === 'UNKNOWN' ? 'review' : 'within',
            ];
          }),
          'paper-score'
        );
      } else note(rules, 'Показана только сводка по критериям.');
    }
    if (shown('controlSummary')) {
      const ctrl = section(page, 'Контрольные точки', 'paper-card');
      note(ctrl, read('controlMessage'));
      note(ctrl, read('controlNote'));
    }
    if (r.site_coverage) {
      const cov = section(page, 'Покрытие эталонных точек', 'paper-card');
      metrics(cov, 'coverageMetrics');
      note(cov, read('coverageText'));
      if (checked('pdfChart') && shown('coveragePlot')) {
        picture(cov, 'coveragePlot');
        note(cov, read('coverageLegend'));
      }
      note(
        cov,
        'Доля относится к уникальным точкам. Соседняя точка может находиться на другой стороне тонкой стенки.'
      );
    }
    if (shown('expertResults') && $('expertStats').children.length && !shown('inspection')) {
      const extra = section(page, read('expertResultTitle'), 'paper-card');
      note(extra, Array.from($('expertStats').children, (c) => c.textContent).join(' · '));
      note(extra, read('expertDistanceNote'));
    }
    dimensions(page, r.measurements);
    const meta = section(page, 'Основания и ограничения');
    note(meta, read('interpret'));
    if (shown('cadInfo')) for (const node of $('cadInfo').children) note(meta, node.textContent);
    if (r.source_topology) {
      if (checked('pdfMesh')) metrics(meta, 'sourceSurfaceMetrics');
      note(meta, read('sourceSurfaceNote'));
    }
    if (r.mesh_topology) {
      if (checked('pdfMesh')) metrics(meta, 'topologyMetrics');
      note(
        meta,
        read('topologyStatus') + ' ' + read('topologyNote'),
        !r.mesh_topology.closed_oriented_edge_and_link_conditions
      );
    }
    note(
      meta,
      'Физическая точность и квалификация участника этим отчётом не подтверждаются. Итог утверждает жюри.'
    );
    const foot = create('footer');
    for (const [name, sha] of [
      ['Работа', src.scan_sha256],
      ['Эталон', src.mesh_sha256],
      ['Точки', src.reference_sha256],
      ['Задание', grade?.rubric_sha256],
    ]) {
      if (sha) foot.append(create('div', '', name + ' · SHA-256  ' + sha));
    }
    if (!privateMode() && value('pdfAuthor')) note(foot, 'Эксперт · ' + value('pdfAuthor'));
    if (checked('pdfSign'))
      foot.append(
        create('div', 'paper-sign', 'Подпись эксперта ________________________     Дата __________________')
      );
    page.append(foot);
    return page;
  }
  function preview() {
    const report = getReport();
    if (report) $('pdfPreview').replaceChildren(compose(report));
  }
  function open() {
    if (!getReport() || dlg.open) return;
    preview();
    dlg.classList.remove('pdf-show');
    $('pdfSwitch').textContent = 'Предпросмотр';
    dlg.showModal();
    $('pdfSetup').scrollTop = $('pdfPreview').scrollTop = 0;
  }
  $('print').onclick = open;
  if ($('reportOptions')) $('reportOptions').onclick = open;
  $('pdfSetup').onsubmit = (e) => e.preventDefault();
  $('pdfSetup').oninput = preview;
  $('pdfClose').onclick = $('pdfCancel').onclick = () => dlg.close();
  $('pdfSwitch').onclick = () => {
    const visible = dlg.classList.toggle('pdf-show');
    $('pdfSwitch').textContent = visible ? 'Настройки' : 'Предпросмотр';
    if (visible) $('pdfPreview').focus();
  };
  $('pdfRun').onclick = () => {
    dlg.close();
    window.print();
  };
  dlg.onclose = () => {
    if (!dlg.open) $('pdfPreview').replaceChildren();
  };
  const refresh = new MutationObserver(() => {
    if (dlg.open) preview();
  });
  refresh.observe($('insCanvas'), { attributes: true, attributeFilter: ['data-display'] });
  window.addEventListener('beforeprint', () => {
    // The default print stylesheet also shows the last analysis on the files
    // and criteria tabs. Apply the same privacy controls when using Ctrl+P.
    if ($('start').dataset.view === 'batch' || document.body.classList.contains('printing-contest')) return;
    const r = getReport();
    if (!r || !shown('results')) return;
    document.body.classList.add('printing-individual');
    sheet.replaceChildren(compose(r));
  });
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-individual');
    sheet.replaceChildren();
  });
}

// The worksheet owns drafts, history, exports and validation. These shortcuts
// dispatch the same user actions without a second copy of the decision map.
function mountVerdictTools({ getReport = () => null } = {}) {
  const $ = (id) => document.getElementById(id);
  const card = $('quickJury');
  if (!card || $('verdictFacts')) return;

  const create = (tag, text, id) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (id) node.id = id;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const button = (id, text) => create('button', text, id);
  const facts = create('dialog', '', 'verdictFacts');
  facts.setAttribute('aria-labelledby', 'verdictHeading');
  const heading = create('h2', '', 'verdictHeading');
  const close = button('verdictClose', '×');
  close.setAttribute('aria-label', 'Закрыть список');
  close.onclick = () => facts.close();
  const header = create('header');
  header.append(heading, close);
  const items = create('div', '', 'verdictItems');
  facts.append(
    header,
    create('p', 'Выберите факт для комментария и дополните его обоснованием. Решение и баллы не изменятся.'),
    items
  );
  document.body.append(facts);
  const fmt = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 6, useGrouping: false });
  const mm = (n) => (Number.isFinite(n) ? fmt.format(n) : '—');
  const code = () => $('quickCode')?.textContent;
  function activeReport() {
    const report = getReport();
    return report?.expert_review?.work_code === code() ? report : null;
  }
  function evidence(report) {
    const lines = [];
    const edited = report?.measurements?.modified_after_analysis;
    for (const row of report?.measurements?.rows || []) {
      if (!['outside', 'review'].includes(row.status)) continue;
      const label = '№' + row.id + ' · ' + row.label;
      const change = Number.isFinite(row.delta)
        ? ' · Δ ' + (row.delta > 0 ? '+' : '') + mm(row.delta) + ' мм'
        : '';
      const tolerance = Number.isFinite(row.tolerance)
        ? ' · ' + (edited ? 'текущий допуск ' : 'допуск ') + '±' + mm(row.tolerance) + ' мм'
        : '';
      const result = row.status === 'outside' ? 'Вне допуска' : 'Требует проверки';
      lines.push({
        tag: result,
        text: label + ' · ' + mm(row.nominal) + ' → ' + mm(row.actual) + ' мм' + change + tolerance,
      });
    }
    report?.feature_inspection?.directions.forEach((d, i) => {
      if (!d.outside) return;
      lines.push({
        tag: 'Мелкие детали',
        text:
          (i ? 'CAD → работа' : 'Работа → CAD') +
          ' · сетка · XYZ ' +
          d.worst.xyz_mm.map(mm).join(' / ') +
          ' мм · Δ ' +
          mm(d.max_mm) +
          ' мм · порог ' +
          mm(report.feature_inspection.threshold_mm) +
          ' мм',
      });
    });
    for (const point of report?.surface_probes || []) {
      const direction = point.direction === 'source_to_reference' ? 'работа → CAD' : 'CAD → работа';
      lines.push({
        tag: 'Карта · видимый пиксель',
        text:
          'Замер №' +
          point.id +
          ' · ' +
          direction +
          ' · XYZ ' +
          point.xyz_mm.map(mm).join(' / ') +
          ' мм · Δ ' +
          mm(point.distance_mm) +
          ' мм · порог ' +
          mm(point.threshold_mm) +
          ' мм',
      });
    }
    if ($('quickFlag').dataset.flag !== 'clear') {
      for (const note of $('quickFlag').textContent.split(' · ')) {
        if (note.trim()) lines.push({ tag: 'Ведомость', text: 'Замечание «' + note.trim() + '»' });
      }
    }
    return lines;
  }
  function chooseFact() {
    const report = activeReport(),
      id = code(),
      note = $('quickNote');
    const before = note.value;
    const pos = before.trimEnd();
    heading.textContent = 'В комментарий · ' + id;
    items.replaceChildren();
    for (const { text, tag } of evidence(report)) {
      const option = create('button');
      const value = pos + (pos ? ' · ' : '') + text;
      const blocked = before.includes(text)
        ? 'Уже добавлено'
        : value.length > note.maxLength
          ? 'Не поместится · сократите комментарий'
          : '';
      option.disabled = !!blocked;
      option.append(create('b', tag), create('span', text));
      if (blocked) option.append(create('em', blocked));
      option.onclick = () => {
        facts.close();
        if (
          card.hidden ||
          code() !== id ||
          note !== $('quickNote') ||
          note.disabled ||
          activeReport() !== report ||
          note.value !== before ||
          option.disabled
        )
          return;
        note.value = value;
        note.dispatchEvent(new Event('input', { bubbles: true }));
        note.focus();
        note.setSelectionRange(value.length, value.length);
      };
      items.append(option);
    }
    if (items.childElementCount) facts.showModal();
  }
  function isClean() {
    const rpt = getReport();
    if (!rpt || rpt?.expert_review?.work_code !== code()) return false;
    return (
      !card.hidden &&
      $('quickFlag').dataset.flag === 'clear' &&
      $('quickState').dataset.choice === 'pending' &&
      $('quickChoice').value === 'pending' &&
      !$('quickChoice').disabled &&
      !$('quickChoice').querySelector('[value=accept]').disabled &&
      $('quickDiscard').hidden &&
      !$('quickNote').value &&
      $('quickSave').disabled &&
      !$('quickNext').disabled &&
      !rpt.measurements?.modified_after_analysis &&
      !rpt.measurements?.counts?.outside &&
      !rpt.measurements?.counts?.review &&
      !rpt.feature_inspection?.directions.some((d) => d.outside) &&
      !['running', 'cancelled', 'failed'].includes($('featureCheck')?.dataset.state) &&
      !rpt.surface_probes?.some((p) => !p.within_threshold) &&
      !['repeat', 'discuss'].includes(rpt.expert_review?.decision) &&
      rpt.criteria_report?.score === 100
    );
  }
  let processing = false;
  // Require a deliberate press on an unedited 100-point work. This merely
  // selects accept and invokes the guarded save-and-next path in contest.mjs.
  function accept(event) {
    if (processing || event.detail > 1 || !isClean()) return;
    processing = true;
    const id = code(),
      select = $('quickChoice');
    try {
      select.value = 'accept';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      if (code() === id && !card.hidden && !$('quickSave').disabled && select.value === 'accept')
        $('quickNext').click();
    } finally {
      processing = false;
    }
  }
  const lastId = () => $('juryUndo')?.dataset.work || $('juryUndo')?.textContent.match(/A\d{3,}/)?.[0];
  function undo() {
    if (
      !$('juryUndo') ||
      $('juryUndo').disabled ||
      $('verdictUndo').dataset.work !== lastId() ||
      lastId() === code() ||
      $('quickChoice').disabled
    )
      return;
    $('juryUndo').click();
    $('quickChoice').focus({ preventScroll: true });
  }
  function install() {
    const backup = button('verdictExport', '');
    backup.innerHTML =
      '<svg class="icon" aria-hidden="true"><use href="#i-download"></use></svg><span>Решения</span>';
    backup.title = 'Скачать JSON ведомости без черновиков';
    backup.setAttribute('aria-label', backup.title);
    const signal = create('span', '', 'verdictMessage');
    signal.setAttribute('role', 'status');
    backup.onclick = () => {
      if ($('juryJson').disabled) return;
      $('juryJson').click();
      signal.textContent =
        $('juryHint').textContent ||
        (!$('juryDraft').hidden ? 'JSON выгружен без черновиков' : 'JSON ведомости выгружен');
    };
    $('quickCount').after(backup);
    const chooser = button('verdictInsert', '+ В комментарий');
    chooser.title = 'Вставить данные измерения или замечание в комментарий жюри';
    chooser.setAttribute('aria-haspopup', 'dialog');
    chooser.onclick = chooseFact;
    const flag = $('quickFlag'),
      line = create('div', '', 'verdictContext');
    flag.before(line);
    line.append(flag, chooser);
    const fast = button('verdictAccept', 'В зачёт и далее');
    fast.className = 'button';
    fast.onclick = accept;
    $('quickSave').after(fast);
    const back = button('verdictUndo', '');
    back.onclick = undo;
    $('quickUndo').after(back, signal);
    for (const id of [
      'quickChoice',
      'quickNote',
      'quickSave',
      'quickNext',
      'quickUndo',
      'quickDiscard',
      'verdictUndo',
      'verdictAccept',
    ]) {
      const n = $(id);
      n.addEventListener(n.tagName === 'BUTTON' ? 'click' : 'input', () => {
        signal.textContent = '';
      });
    }
  }
  function sync() {
    if (card.hidden || !$('quickCode')) {
      if (facts.open) facts.close();
      return;
    }
    if (!$('verdictAccept')) install();
    const fast = $('verdictAccept'),
      back = $('verdictUndo'),
      insert = $('verdictInsert');
    const active = code(),
      last = lastId(),
      rpt = activeReport();
    const clean = isClean();
    fast.hidden = !clean;
    $('quickSave').hidden = clean;
    card.classList.toggle('verdict-clean', clean);
    if (clean) {
      fast.title = 'Записать зачёт по ' + active + ' и перейти дальше';
      fast.setAttribute('aria-label', fast.title);
    }
    insert.hidden =
      $('quickFlag').dataset.flag === 'clear' &&
      !rpt?.feature_inspection?.directions.some((d) => d.outside) &&
      !rpt?.surface_probes?.length &&
      !rpt?.measurements?.counts?.outside &&
      !rpt?.measurements?.counts?.review;
    insert.disabled = $('quickChoice').disabled;
    back.hidden = !last || last === active || $('juryUndo').disabled || $('quickChoice').disabled;
    if (!back.hidden) {
      back.textContent = 'Отменить запись · ' + last;
      back.dataset.work = last;
      back.title = $('juryUndo').title;
    }
    const message = $('verdictMessage');
    if (message.dataset.code !== active) message.textContent = '';
    message.dataset.code = active;
    $('verdictExport').disabled = $('juryJson').disabled;
  }
  // The card is recreated for each series. Observe only fields managed by
  // contest.mjs so that updating our own labels never triggers another render.
  const obs = new MutationObserver((changes) => {
    if (
      changes.some(
        ({ target }) =>
          target === card || /^(quick(Code|State|Flag|Choice|Discard|Next)|jury(Undo|State))$/.test(target.id)
      )
    )
      sync();
  });
  const options = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden', 'data-choice', 'data-flag', 'data-work', 'data-dirty'],
  };
  obs.observe(card, options);
  obs.observe($('contest'), options);
  $('reviewPanel')?.addEventListener('input', sync);
  $('measurementsPanel')?.addEventListener('reverse-lab-tolerance', sync);
  window.addEventListener('reverse-lab-probes', sync);
  window.addEventListener('reverse-lab-features', sync);
  sync();
}

// UI conveniences do not modify measurement, ranking or comparison data.
function mountWorkbench({ desk, selected, getReport, applyPair, decimalValue }) {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, content) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (content != null) node.textContent = content;
    return node;
  };
  const makeIcon = (key) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + key);
    svg.append(use);
    return svg;
  };
  // Keep the example's provenance close to its name, including in the compact header.
  const source = $('exampleBanner'),
    slot = $('sampleSlot'),
    detail = source.querySelector('details');
  const shortName = el('span', 'sample-short');
  source.querySelector('.demo-tag').after(shortName);
  function exampleName() {
    const title = $('exampleTitle').textContent;
    shortName.textContent = title.includes('STEP')
      ? 'STEP'
      : title.includes('T-LESS')
        ? 'T-LESS'
        : title.includes('ICP')
          ? 'ICP'
          : title.includes('GigaBot')
            ? 'GigaBot'
            : '';
  }
  new MutationObserver(exampleName).observe($('exampleTitle'), { childList: true });
  exampleName();
  const place = document.createComment('example banner');
  source.before(place);
  const main = $('start');
  function placeExample() {
    const report = main.dataset.view === 'results';
    detail.open = false;
    if (report && source.parentElement !== slot) slot.append(source);
    if (!report && source.parentElement === slot) place.after(source);
  }
  new MutationObserver(placeExample).observe(main, { attributes: true, attributeFilter: ['data-view'] });
  placeExample();
  document.addEventListener('pointerdown', (e) => {
    if (!source.contains(e.target)) detail.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && detail.open) {
      detail.open = false;
      detail.querySelector('summary').focus();
    }
  });
  const targets = {
    inspection: 'scan',
    featureCheck: 'target',
    distribution: 'histogram',
    measurementsPanel: 'list',
    geometryDetails: 'cube',
    reviewPanel: 'edit',
    registrationPanel: 'target',
    criteriaOutcome: 'grid',
  };
  for (const a of document.querySelectorAll('#inspectionNav a')) {
    const name = targets[a.hash.slice(1)];
    if (name) a.prepend(makeIcon(name));
  }
  // Surface cards act as direction selectors. All numeric labels still come
  // from renderInsight and remain available even if the canvas is unavailable.
  const insight = $('insight');
  const dirs = ['insForward', 'insReverse'];
  function syncCards() {
    for (const card of insight.querySelectorAll('[data-dir]')) {
      card.setAttribute('aria-pressed', $(card.dataset.dir).getAttribute('aria-pressed') || 'false');
    }
  }
  function decorate() {
    const report = getReport();
    if (!report?.surface_comparison?.reference_to_source || $('inspection').hidden) return;
    const sc = report.surface_comparison;
    const metrics = [sc.source_to_reference, sc.reference_to_source];
    Array.from(insight.children).forEach((card, i) => {
      if (card.dataset.dir || !metrics[i]) return;
      const m = metrics[i],
        id = dirs[i],
        foot = card.querySelector('.insight-foot');
      card.dataset.dir = id;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.title = 'Открыть на карте · ' + card.getAttribute('aria-label');
      card.removeAttribute('aria-label');
      const ring = el('span', 'metric-ring');
      ring.setAttribute('aria-hidden', 'true');
      ring.style.setProperty('--extent', 360 * Math.min(1, Math.max(0, m.within)) + 'deg');
      ring.append(makeIcon(i ? 'cube' : 'scan'));
      card.prepend(ring);
      // The detail line is revealed on small screens by the shared summary control.
      foot.title =
        'RMS — среднеквадратичное отклонение. P95 — 95-й процентиль расстояний. Максимум по выборке.';
      card.onclick = () => {
        $(id).click();
        $('toMap').click();
        $('insCanvas').focus({ preventScroll: true });
      };
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.click();
        }
      };
    });
    syncCards();
  }
  new MutationObserver(decorate).observe(insight, { childList: true });
  for (const id of dirs)
    new MutationObserver(syncCards).observe($(id), { attributes: true, attributeFilter: ['aria-pressed'] });
  const more = el('button', 'metric-toggle', 'Отклонения · RMS, P95 и максимум');
  more.type = 'button';
  more.id = 'showMetrics';
  more.setAttribute('aria-controls', 'insight');
  more.setAttribute('aria-expanded', 'false');
  more.onclick = () => {
    const active = $('snapshot').classList.toggle('show-details');
    more.textContent = active ? 'Свернуть показатели' : 'Отклонения · RMS, P95 и максимум';
    more.setAttribute('aria-expanded', String(active));
  };
  $('snapshot').after(more);
  // A location tag is reused by dimensions and control sites. Avoid leaving
  // dimension actions beside an unrelated control point.
  const site = $('insSite'),
    steps = $('issueSteps');
  function resetSite() {
    if (site.hidden || !site.classList.contains('dimension-mode')) {
      site.classList.remove('dimension-mode');
      steps.hidden = true;
    }
  }
  new MutationObserver(resetSite).observe(site, { attributes: true, attributeFilter: ['hidden'] });
  $('controlRows').addEventListener(
    'click',
    (e) => {
      if (e.target.closest('[data-site]')) {
        site.classList.remove('dimension-mode');
        resetSite();
      }
    },
    true
  );

  const dialog = $('pairDialog'),
    input = $('pairFiles'),
    hint = $('pairHint');
  const units = [$('pairUnitA'), $('pairUnitB')];
  let pair = [],
    unitValues = [],
    needsConsent = false;
  const mesh = (f) => /\.(stp|step|stl)$/i.test(f.name);
  const step = (f) => /\.(stp|step)$/i.test(f.name);
  function openPicker() {
    input.value = '';
    input.click();
  }
  $('openPair').onclick = $('pairPick').onclick = openPicker;
  $('pairClose').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    pair = [];
    unitValues = [];
    input.value = '';
  });
  function ready() {
    const tol = decimalValue($('pairTol'));
    const ok = Number.isFinite(tol) && tol >= 1e-6 && tol <= 1e6;
    $('pairTol').setAttribute('aria-invalid', String(!ok));
    $('pairLimitError').hidden = ok;
    $('pairRun').disabled = !(
      ok &&
      pair.length === 2 &&
      units.every((s) => s.value) &&
      ($('pairAligned').checked || $('pairIcp').checked) &&
      (!needsConsent || $('pairReplace').checked)
    );
    $('pairMm').hidden = units.every((s) => s.disabled || s.value === '1');
    $('pairMm').textContent = units.some((s) => s.disabled)
      ? 'Указать мм для файла без единиц'
      : 'Оба файла в миллиметрах';
  }
  function drawRoles() {
    pair.forEach((f, i) => {
      const s = units[i];
      s.disabled = step(f);
      s.replaceChildren();
      if (s.disabled) s.add(new Option('Из STEP → мм', '1'));
      else
        for (const [val, text] of [
          ['', 'Единицы…'],
          ['1', 'мм'],
          ['10', 'см'],
          ['1000', 'м'],
        ])
          s.add(new Option(text, val));
      s.value = unitValues[i];
      $('pairName' + (i ? 'B' : 'A')).textContent = f.name;
    });
    $('pairSwap').disabled = !mesh(pair[0]);
    ready();
  }
  $('pairSwap').onclick = () => {
    if (!pair.every(mesh)) return;
    pair.reverse();
    unitValues.reverse();
    $('pairAligned').checked = $('pairIcp').checked = false;
    drawRoles();
  };
  for (const [i, s] of units.entries())
    s.onchange = () => {
      unitValues[i] = s.value;
      ready();
    };
  $('pairMm').onclick = () => {
    unitValues = ['1', '1'];
    drawRoles();
  };
  dialog.addEventListener('input', ready);
  function stage(files) {
    if (!files.length) return;
    const invalid =
      files.length !== 2
        ? 'Выберите ровно два файла. Для проверки нескольких участников откройте «Серия работ».'
        : files.some((f) => !/\.(stp|step|stl|csv|ply)$/i.test(f.name))
          ? 'Поддерживаются STL, STEP, STP, PLY и CSV.'
          : !files.some(mesh)
            ? 'Нужен эталон в формате STL, STEP или STP.'
            : files.some((f) => !f.size || f.size > (step(f) ? 16 : 64) * 1048576)
              ? 'Пустой или слишком большой файл. Лимит для STEP — 16 МБ, для остальных файлов — 64 МБ.'
              : '';
    pair = [];
    $('pairSetup').hidden = $('pairRun').hidden = !!invalid;
    hint.textContent = invalid || 'Проверьте назначение файлов и единицы. Расчёт пройдёт на этом устройстве.';
    hint.classList.toggle('pair-invalid', !!invalid);
    if (!invalid) {
      pair = mesh(files[1]) ? files : files.reverse();
      unitValues = pair.map((f) => (step(f) ? '1' : ''));
      $('pairTol').value = source.hidden && $('tol').value ? $('tol').value : '0.15';
      $('pairAligned').checked = $('pairIcp').checked = $('pairReplace').checked = false;
      needsConsent =
        desk.hasEdits() ||
        (source.hidden && !!(getReport() || ['scan', 'mesh', 'ref', 'regFile'].some((id) => selected(id))));
      $('pairConfirm').hidden = !needsConsent;
      $('pairWarning').hidden = !needsConsent;
      $('pairWarning').textContent = desk.hasEdits()
        ? 'После замены прошлый отчёт можно скачать с экрана файлов. Сохраните его до следующей замены.'
        : 'Контрольные точки и файл реперов будут сняты. Задание и ведомость сохранятся.';
      drawRoles();
    }
    if (!dialog.open) dialog.showModal();
  }
  input.onchange = () => stage(Array.from(input.files));
  $('pairRun').onclick = () => {
    ready();
    if ($('pairRun').disabled || pair.length !== 2 || !mesh(pair[1])) return;
    const roles = [...pair],
      scales = units.map((s) => s.value),
      limit = $('pairTol').value,
      icp = $('pairIcp').checked;
    dialog.close();
    applyPair(roles, scales, limit, icp);
  };
  const canDrop = (e) =>
    ['files', 'results'].includes(main.dataset.view) &&
    !document.querySelector('dialog[open]') &&
    e.dataTransfer?.types.includes('Files') &&
    !e.target.closest('#batchPanel,#criteriaCard');
  document.addEventListener(
    'dragover',
    (e) => {
      if (canDrop(e)) e.preventDefault();
    },
    true
  );
  document.addEventListener(
    'drop',
    (e) => {
      if (!canDrop(e)) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files);
      if (files.length < 2) return;
      e.stopPropagation();
      stage(files);
    },
    true
  );
}

// A separate read-only view over the same samples as the surface map.
// Keep the two distributions independent, even when sample sizes differ.
function renderDistribution(report) {
  const panel = document.getElementById('distribution');
  if (!panel) return;
  panel.hidden = true;
  panel.open = false;
  panel.replaceChildren();
  const data = report?.surface_comparison,
    limit = data?.source_to_reference?.threshold_mm;
  if (
    !data?.source_samples?.length ||
    !data.reference_samples?.length ||
    !(limit > 0) ||
    !Number.isFinite(limit) ||
    limit !== data.reference_to_source?.threshold_mm
  )
    return;
  const make = (tag, cls, label) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (label != null) node.textContent = label;
    return node;
  };
  const button = (cls, label, fn) => {
    const b = make('button', cls, label);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
  const format = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 6 });
  const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const fmt = (x) => format.format(x);
  const pct = (x) =>
    x > 0 && x < 0.00005 ? '<0,01 %' : x < 1 && x >= 0.99995 ? '>99,99 %' : percent.format(100 * x) + ' %';
  const exact = (x) => String(x).replace('.', ',');
  const plural = new Intl.PluralRules('ru-RU');
  const points = (x) =>
    x.toLocaleString('ru-RU') + ' ' + ({ one: 'точка', few: 'точки' }[plural.select(x)] || 'точек');
  // Upper bound (not lower bound): samples exactly at the limit count as within.
  function through(sorted, x) {
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid] <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function series(key, label, samples) {
    const values = samples.map((p) => p[3]).sort((a, b) => a - b),
      n = values.length;
    const median = (values[(n - 1) >> 1] + values[n >> 1]) / 2;
    return { key, label, values, n, median, p95: values[Math.ceil(0.95 * n) - 1], max: values[n - 1] };
  }
  const sets = [
    series('source_to_reference', 'Работа → CAD', data.source_samples),
    series('reference_to_source', 'CAD → работа', data.reference_samples),
  ];
  if (sets.some((s) => s.values.some((v) => !Number.isFinite(v) || v < 0))) return;
  function compare(t) {
    const counts = sets.map((s) => through(s.values, t)),
      fractions = counts.map((c, i) => c / sets[i].n);
    const [a, b] = fractions;
    return { counts, fractions, f: a + b === 0 ? 0 : (2 * a * b) / (a + b) };
  }
  const nominal = compare(limit);
  const summary = make('summary');
  summary.append(
    make('strong', '', 'Распределение отклонений'),
    make('span', 'ds-badge', 'F-мера ' + pct(nominal.f) + ' при ' + fmt(limit) + ' мм')
  );
  const box = make('div', 'ds-body');
  box.innerHTML =
    '<div class="ds-controls"><label>Пробный порог, мм <input type="text" inputmode="decimal" id="dsThreshold" autocomplete="off" maxlength="32" aria-describedby="dsNotice dsError"></label><button type="button" class="ghost" id="dsRestore">Порог отчёта</button><label>Интервалы <select id="dsSize"><option>8</option><option selected>16</option></select></label><button type="button" class="ghost" id="dsDownload" title="Выгрузить обе гистограммы и пробный расчёт">Гистограммы CSV</button></div><p id="dsError" role="alert" hidden></p><div id="dsReadout" role="status" aria-atomic="true"></div><div class="ds-pair"></div><p class="ds-help">Выберите столбец, чтобы задать порог по его правой границе. Пунктир — порог отчёта. Цвета совпадают с картой. Последний столбец собирает все отклонения выше двойного порога. При выборе он задаёт максимум двух выборок. Высота равна корню из доли точек, чтобы были видны редкие превышения. Средняя линия — 25 %, верхняя — 100 %.</p><p id="dsNotice">P95 — расстояние, в пределах которого лежат не менее 95 % точек. F-мера — среднее гармоническое двух долей точек с расстоянием ≤ порога. Пробный расчёт по выборкам не меняет карту, порог отчёта или баллы.</p>';
  panel.append(summary, box);
  const $ = (id) => box.querySelector('#ds' + id);
  const field = $('Threshold'),
    restore = $('Restore'),
    csv = $('Download'),
    size = $('Size'),
    output = $('Readout');
  const error = $('Error');
  const pair = box.querySelector('.ds-pair');
  const palette = ['#1773bd', '#0b9983', '#d88b0c', '#e54d32', '#ac1755'];
  const max = Math.max(...sets.map((s) => s.max));
  let intervals = [],
    selected = -1;
  for (const s of sets) {
    const chart = make('section', 'ds-chart');
    s.graph = make('div', 'ds-graph');
    s.graph.setAttribute('role', 'group');
    s.graph.setAttribute('aria-label', s.label + '. Расстояния по интервалам, стрелки перемещают выбор.');
    s.note = make('div', 'ds-note');
    const ticks = make('div', 'ds-ticks');
    for (const n of [0, limit, 2 * limit]) ticks.append(make('span', '', fmt(n)));
    const parts = make('div', 'ds-metrics');
    for (const [text, x] of [
      ['Медиана', s.median],
      ['P95', s.p95],
      ['Максимум', s.max],
    ]) {
      const v = make('span', '', text);
      const number = make('b', '', fmt(x) + ' мм');
      number.title = exact(x) + ' мм';
      v.append(number);
      parts.append(v);
    }
    chart.append(make('h4', '', s.label), s.graph, ticks, s.note, parts);
    pair.append(chart);
  }
  function apply(t, idx = -1) {
    const valid = Number.isFinite(t) && t >= 0;
    csv.disabled = !valid;
    field.setAttribute('aria-invalid', String(!valid));
    error.hidden = valid;
    error.textContent = valid ? '' : 'Введите расстояние в миллиметрах, например 0,15. Допустим ноль.';
    output.replaceChildren();
    restore.disabled = valid && t === limit && idx === -1;
    selected = valid ? idx : -1;
    for (const s of sets) {
      const buttons = Array.from(s.graph.children);
      for (const [i, b] of buttons.entries()) b.setAttribute('aria-pressed', String(i === selected));
      const over = valid ? s.n - through(s.values, t) : 0;
      s.defaultNote =
        selected >= 0
          ? buttons[selected].getAttribute('aria-label')
          : valid
            ? 'Выше порога · ' + points(over) + ' · ' + pct(over / s.n)
            : '';
      s.note.textContent = s.defaultNote;
    }
    if (!valid) return;
    const result = compare(t);
    const stats = sets.map((s, i) => [
      s.label,
      result.counts[i].toLocaleString('ru-RU') + ' из ' + s.n.toLocaleString('ru-RU'),
      pct(result.fractions[i]),
    ]);
    stats.push(['F-мера', t === limit ? 'Порог отчёта' : '≤ ' + fmt(t) + ' мм', pct(result.f)]);
    for (const [label, count, value] of stats) {
      const item = make('div');
      item.append(make('span', '', label), make('strong', '', value), make('small', '', count));
      output.append(item);
    }
  }
  function read() {
    const raw = field.value.trim().replace(',', '.');
    return /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?\d+)?$/i.test(raw) ? Number(raw) : NaN;
  }
  function inspect(i) {
    const upper = intervals[i];
    const t = upper ?? max;
    field.value = exact(t);
    apply(t, i);
  }
  function rebuild() {
    const number = Number(size.value);
    intervals = Array.from({ length: number }, (_, i) => limit * ((2 * (i + 1)) / number));
    intervals.push(null);
    const step = 100 / (number + 1);
    pair.style.setProperty('--ds-step', step + '%');
    for (const s of sets) {
      s.graph.replaceChildren();
      s.bins = [];
      let cumulative = 0;
      for (const [i, hi] of intervals.entries()) {
        const lo = i === 0 ? 0 : intervals[i - 1];
        const sum = hi == null ? s.n : through(s.values, hi);
        const count = sum - cumulative;
        cumulative = sum;
        const range = hi == null ? '> ' + fmt(lo) : i === 0 ? '≤ ' + fmt(hi) : fmt(lo) + ' < d ≤ ' + fmt(hi);
        const label = range + ' мм · ' + points(count) + ' · ' + pct(count / s.n);
        s.bins.push({ lo, hi, count, sum });
        const bar = button('ds-bin', '', () => inspect(i));
        bar.setAttribute('aria-label', label);
        bar.title = label;
        bar.tabIndex = i === number / 2 - 1 ? 0 : -1;
        const color = hi == null ? 4 : Math.floor((i * 4) / number);
        const fill = make('i');
        fill.style.backgroundColor = palette[color];
        fill.style.height = 100 * Math.sqrt(count / s.n) + '%';
        bar.append(fill);
        if (i === number / 2 - 1) bar.classList.add('ds-report');
        bar.onpointerenter = () => {
          for (const g of sets) g.note.textContent = g.graph.children[i].getAttribute('aria-label');
        };
        bar.onpointerleave = () => {
          for (const g of sets) g.note.textContent = g.defaultNote;
        };
        bar.onkeydown = (e) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const j =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? number
                : Math.min(number, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)));
          s.graph.children[j].focus({ preventScroll: true });
          inspect(j);
        };
        bar.onfocus = () => {
          for (const b of s.graph.children) b.tabIndex = b === bar ? 0 : -1;
        };
        s.graph.append(bar);
      }
    }
    apply(read());
  }
  csv.onclick = () => {
    const threshold = read();
    if (!Number.isFinite(threshold) || threshold < 0) return;
    const result = compare(threshold);
    const lines = [
      'direction,bin_lower_mm,lower_inclusive,bin_upper_mm,upper_inclusive,count,total_count,fraction,cumulative_count,report_threshold_mm,trial_threshold_mm,trial_within_count,trial_within_fraction,trial_f_measure,median_mm,p95_mm,max_mm',
    ];
    for (const [k, s] of sets.entries())
      for (const [i, b] of s.bins.entries()) {
        lines.push(
          [
            s.key,
            b.lo,
            Number(i === 0),
            b.hi ?? '',
            Number(b.hi !== null),
            b.count,
            s.n,
            b.count / s.n,
            b.sum,
            limit,
            threshold,
            result.counts[k],
            result.fractions[k],
            result.f,
            s.median,
            s.p95,
            s.max,
          ].join(',')
        );
      }
    const a = make('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
    a.download = 'reverse-lab-distribution.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  field.oninput = () => apply(read());
  size.onchange = rebuild;
  restore.onclick = () => {
    field.value = exact(limit);
    apply(limit);
    field.focus();
  };
  field.value = exact(limit);
  rebuild();
  panel.hidden = false;
}

let disposeFeatureCheck;

function renderFeatureCheck(report, geometry, createWorker) {
  disposeFeatureCheck?.();
  disposeFeatureCheck = null;
  const panel = document.getElementById('featureCheck');
  panel.replaceChildren();
  panel.hidden = true;
  delete panel.dataset.state;
  const sc = report?.surface_comparison;
  if (!sc?.reference_to_source || !sc.source_to_reference || geometry?.length !== 2) return;
  const threshold = sc.source_to_reference.threshold_mm;
  if (threshold !== sc.reference_to_source.threshold_mm) return;
  const n = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 7 });
  const fmt = (x) => n.format(x);
  const kinds = [
    ['vertices', 'Вершины', 'вершина'],
    ['midpoints', 'Середины рёбер', 'середина ребра'],
    ['centroids', 'Центры граней', 'центр грани'],
  ];
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  panel.hidden = false;
  panel.innerHTML =
    '<header><div><h3 id="featureTitle">Мелкие детали</h3>' +
    '<p>Обе сетки · порог ' +
    fmt(threshold) +
    ' мм</p></div>' +
    '<button id="featureRun" class="ghost" type="button">Проверить сетки</button></header>' +
    '<p id="featureStatus" role="status" aria-atomic="true"></p>' +
    '<progress hidden aria-label="Ход проверки сеток"></progress><div id="featureResults"></div>' +
    '<p class="feature-limit">Проверяем вершины, середины рёбер и центры граней. Между этими точками возможны другие отклонения. На баллы не влияет.</p>';
  const run = panel.querySelector('#featureRun'),
    status = panel.querySelector('#featureStatus'),
    progress = panel.querySelector('progress'),
    output = panel.querySelector('#featureResults');
  let task;
  const stop = () => {
    task?.terminate();
    task = null;
  };
  disposeFeatureCheck = () => {
    stop();
    run.onclick = null;
  };
  function announce(state, message) {
    panel.dataset.state = state;
    progress.hidden = state !== 'running';
    status.textContent = message;
    run.textContent = state === 'running' ? 'Отменить' : 'Повторить проверку';
    window.dispatchEvent(new CustomEvent('reverse-lab-features', { detail: state }));
  }
  function show(features) {
    const exceeded = features.directions.some((d) => d.outside);
    const missed = [sc.source_to_reference, sc.reference_to_source].some(
      (s, i) => s.within === 1 && features.directions[i].outside
    );
    for (const [i, d] of features.directions.entries()) {
      const title = i ? 'CAD → работа' : 'Работа → CAD',
        card = node('div', '', 'feature-direction'),
        point = d.worst,
        kindName = kinds.find(([key]) => point.kind === key)[2];
      card.dataset.alert = String(!!d.outside);
      const row = node('div', '', 'feature-summary');
      row.append(node('h4', title), node('strong', 'Δ до ' + fmt(d.max_mm) + ' мм'));
      card.append(row, node('p', 'Вне порога ' + fmt(d.outside) + ' из ' + fmt(d.count) + ' проверок'));
      const dl = node('dl');
      for (const [key, label] of kinds)
        dl.append(node('dt', label), node('dd', fmt(d[key].outside) + ' из ' + fmt(d[key].count)));
      card.append(dl);
      const footer = node('div', '', 'feature-spot');
      const map = node('button', 'На карте', 'ghost');
      map.type = 'button';
      map.dataset.direction = String(i);
      map.setAttribute('aria-label', 'Показать максимум на карте · ' + title);
      map.onclick = () =>
        window.dispatchEvent(
          new CustomEvent('reverse-lab-focus', {
            detail: {
              center: point.xyz_mm,
              normal: point.normal,
              featureSource: i,
              distance: d.max_mm,
              radius: Math.max(threshold * 3, d.max_mm, 0.1),
              label: 'Сетка · ' + title + ' · ' + kindName + ' · Δ ' + fmt(d.max_mm) + ' мм',
            },
          })
        );
      const position = node('span', 'Максимум · ' + kindName);
      position.append(node('small', 'XYZ ' + point.xyz_mm.map(fmt).join(' / ') + ' мм'));
      footer.append(position, map);
      card.append(footer);
      output.append(card);
    }
    status.classList.toggle('feature-warn', exceeded);
    report.feature_inspection = features;
    announce(
      'done',
      missed
        ? 'Обнаружено отклонение, которое пропустила выборка. Откройте максимум на карте.'
        : exceeded
          ? 'Есть точки вне порога. Несколько точек могут относиться к одному дефекту.'
          : 'Во всех проверенных точках расстояние в пределах порога.'
    );
    const dir = features.directions[1].max_mm > features.directions[0].max_mm ? 1 : 0;
    run.textContent = 'На карте · Δ ' + fmt(features.directions[dir].max_mm) + ' мм';
    run.title = 'Максимум по точкам обеих сеток';
    run.className = 'button';
    run.onclick = () => output.querySelector('[data-direction="' + dir + '"]').click();
  }
  function failed(reason) {
    stop();
    announce('failed', 'Проверка не завершена. ' + reason + ' Частичные результаты не используются.');
  }
  run.onclick = () => {
    if (task) {
      stop();
      announce('cancelled', 'Проверка отменена. Частичные результаты не используются.');
      return;
    }
    progress.removeAttribute('value');
    announce('running', 'Проверяем обе сетки. Можно продолжать работу с картой.');
    try {
      const worker = (task = createWorker());
      worker.onmessage = ({ data }) => {
        if (worker !== task) return;
        if (data.progress) {
          progress.max = data.progress.total;
          progress.value = data.progress.done;
        } else if (data.features) {
          stop();
          show(data.features);
        } else failed(data.error || 'Нет данных.');
      };
      worker.onerror = worker.onmessageerror = () => {
        if (worker === task) failed('Не удалось выполнить расчёт.');
      };
      worker.postMessage({ inspectFeatures: true, meshes: geometry, threshold });
    } catch {
      failed('Не удалось запустить расчёт.');
    }
  };
  if (report.source?.type === 'synthetic_tab_example') run.click();
  else panel.dataset.state = 'ready';
}

// Regional 2026 profile. Original short prompts, numerical weights by source row.
// The stage's approved scheme and the report supplied by the contestant take precedence.
function regionalJuryScheme() {
  const criteria = [],
    rows = [];
  let criterion,
    sub,
    subName,
    index = 0,
    method = '';
  const group = (code, name, max) => {
    criterion = code;
    criteria.push({ code, name, max });
  };
  const part = (n, name, how) => {
    sub = criterion + n;
    subName = name;
    index = 0;
    method = how;
  };
  const each = (n, fn) => {
    for (let i = 1; i <= n; i++) fn(i);
  };
  const scan = [
    'Элемент не восстановить',
    'Восстановим с заметными пробелами',
    'Почти полные данные',
    'Вся нужная геометрия получена',
  ];
  const print = [
    'Серьёзные дефекты печати',
    'Единичные дефекты поверхности',
    'Малозаметные дефекты',
    'Выставочное качество',
  ];
  function add(src, name, max, task, options = {}) {
    const { levels, steps, rule } = options;
    const conflict = {
      10: 0.5,
      11: 0.5,
      12: 0.5,
      13: 0.5,
      14: 1,
      15: 1,
      23: 1,
      278: 1,
      279: 1,
      280: 1,
      281: 1,
      315: 2,
      322: 2,
    }[src];
    const warning = conflict
      ? 'Строка ' +
        src +
        ' · в тексте ' +
        String(conflict).replace('.', ',') +
        ', в столбце I ' +
        String(max).replace('.', ',') +
        '. Сверьте с главным экспертом.'
      : '';
    const requirement =
      rule ||
      (levels ? 'Независимые отметки по шкале ниже.' : steps ? 'По шкале задания.' : 'Выполнено полностью или 0.');
    rows.push({
      criterion,
      sub,
      subName,
      id: sub + '.' + ++index,
      name,
      rule: method + ' ' + requirement,
      type: levels ? 'J' : 'M',
      max,
      task: String(task),
      method,
      requirement,
      levels: levels || [],
      warning,
      src,
      steps: levels ? [] : steps || [0, max],
    });
  }
  group('А', 'Ручные измерения и чертежи', 12);
  part(1, 'Обмер и восстановление деталей', 'Сопоставьте CAD с измерениями и заданием.');
  each(6, (i) => add(7 + i, 'Деталь ' + Math.ceil(i / 3) + ' · наличие элемента ' + (((i - 1) % 3) + 1), 0.25, 3));
  each(10, (i) => add(13 + i, 'Деталь ' + Math.ceil(i / 5) + ' · размер элемента ' + (((i - 1) % 5) + 1), 0.5, 3));
  add(24, 'Моделирование крепёжной резьбы', 0.5, 3, {
    steps: [0, 0.25, 0.5],
    rule: 'Две резьбы дают 0,25. Полный комплект даёт 0,5.',
  });
  add(25, 'Моделирование присоединительной резьбы', 1, 3, {
    steps: [0, 0.25, 0.5, 1],
    rule: 'Одна резьба даёт 0,25, две дают 0,5, весь комплект даёт 1.',
  });
  each(2, (i) => add(25 + i, 'Деталь ' + i + ' · заданная система координат', 0.5, 3));
  part(2, 'Чертежи', 'Сверьте полноту параметров с эталонным чертежом.');
  each(2, (i) => add(27 + i, 'Чертёж детали ' + i, 1, 5));
  part(3, 'Порядок выполнения задания', 'Проверьте журнал наблюдений.');
  add(30, 'Соблюдение регламента', 1, 1);
  group('Б', '3D-сканирование', 25);
  each(2, (p) => {
    part(p, p === 1 ? 'Скан крупной детали' : 'Сканы малых деталей', 'Оцените исходную сетку по контрольному образцу.');
    each(18, (i) =>
      add(
        (p === 1 ? 33 : 130) + (i - 1) * 5,
        'Полнота оцифровки элемента ' + i,
        p === 1 ? (i >= 9 && i <= 16 ? 0.25 : 0.5) : i >= 13 && i <= 17 ? 1 : 0.5,
        4,
        { levels: scan }
      )
    );
    const base = p === 1 ? 123 : 220;
    [
      'Ориентация сетки относительно осей',
      'Нет автоматического заполнения пропусков',
      'Нет посторонней геометрии',
    ].forEach((name, i) => add(base + i, name, 0.5, 4));
    if (p === 1) add(126, 'Подготовка поверхности и разметка', 0.5, 4);
    add(
      p === 1 ? 127 : 223,
      p === 1 ? 'Безопасная работа' : 'Работа в разрешённой программе',
      p === 1 ? 1 : 0.5,
      p === 1 ? 2 : 1
    );
    add(
      p === 1 ? 128 : 224,
      p === 1 ? 'Работа в разрешённой программе' : 'Безопасная работа',
      p === 1 ? 0.5 : 1,
      p === 1 ? 1 : 2
    );
  });
  group('В', 'Восстановление геометрии', 25);
  part(1, 'Восстановление сетки', 'Проверьте геометрию в исходной системе координат.');
  each(7, (i) => add(226 + i, 'Сетка · восстановление элемента ' + i, 1, 5));
  part(2, 'Параметрическая модель', 'Сверьте параметры CAD и расположение в заданной системе координат.');
  each(40, (i) =>
    add(
      234 + i,
      'Элемент ' + i + (i <= 7 ? ' · восстановление с припуском' : ' · восстановление по заданию'),
      i <= 7 || i >= 36 ? 0.25 : 0.5,
      5
    )
  );
  const penalty = { steps: [0, 0.25, 0.5, 0.75, 1], rule: 'Вычтите 0,25 за каждое нарушение, минимум 0.' };
  add(275, 'Соблюдение регламента работы', 1, 1, penalty);
  group('Г', 'Проектирование оснастки', 17);
  part(1, 'Функции оснастки и качество STL', 'Проверьте в сборке и на экспортированных моделях.');
  each(4, (i) => add(277 + i, 'Устойчивость закрепления · позиция ' + i, 1.5, 6));
  each(4, (i) => add(281 + i, 'Доступность поверхностей · группа ' + i, 1.25, 5));
  [
    'Быстрая смена позиции',
    'Габариты по заданию',
    'Согласованная ориентация граней',
    'Замкнутая сетка',
    'Одно связное тело на модель',
  ].forEach((name, i) => add(286 + i, name, 1, i < 2 ? 5 : 6));
  add(291, 'Соблюдение регламента работы', 1, 1, penalty);
  group('Д', 'Анализ отклонений', 10);
  part(1, 'Сверка отчётов об отклонениях', 'Сверьте все три отчёта участника с заданием и чертежом.');
  add(294, 'Комплектность и форма отчётов', 1, 1, {
    steps: [0, 0.5, 1],
    rule: 'Пропущен один пункт — 0,5 балла. Два и более — 0.',
  });
  add(295, 'Выравнивание по заданным плоскостям', 0.5, 4);
  add(296, 'Указан эталон STEP', 0.5, 4);
  add(297, 'Базирование по заданным поверхностям', 1, 4, {
    steps: [0, 0.5, 1],
    rule: 'Несколько совмещений — 0,5. Отсутствие — 0.',
  });
  add(298, 'Карта отклонений · допуск 0,15 мм', 0.5, 3);
  add(299, 'Наличие данных по чертежу', 0.5, 4);
  each(4, (i) => add(299 + i, 'Отклонение элемента ' + i, 0.5, 3));
  [
    'Сечение А с размерами',
    'Сечение Б с размерами',
    'Отклонение в первом сечении',
    'Отклонение во втором сечении',
    'Карта ±0,1 мм · девять экстремумов',
    'Размерная группа 1',
    'Размерная группа 2',
    'Расчёт объёма',
  ].forEach((n, i) => add(304 + i, n, 0.5, i === 7 ? 4 : 3));
  group('Е', 'Печать и испытания', 11);
  part(1, 'Изготовление деталей по технологии DLP', 'Проверьте изделие физически и зафиксируйте результат.');
  add(314, 'Компенсация усадки по размерам', 1, 6);
  each(2, (i) => {
    const j = i === 1 ? 315 : 322;
    add(j, 'Деталь ' + i + ' · проверка функций', 1.5, 6);
    add(j + 1, 'Деталь ' + i + ' · соответствие формы', 1, 5);
    add(j + 2, 'Деталь ' + i + ' · качество печати', 1, 6, { levels: print });
  });
  add(329, 'Безопасность изготовления', 1.5, 2);
  add(330, 'Порядок после сдачи изделий', 1.5, 2, {
    steps: [0, 0.5, 1, 1.5],
    rule: 'Вычтите 0,5 за каждое нарушение, минимум 0.',
  });
  return { title: 'Профессионалы', skill: 'Реверсивный инжиниринг', criteria, rows };
}

function checkJuryScheme(s) {
  function check(condition, message) {
    if (!condition) throw Error(message);
  }
  check(
    s && Array.isArray(s.criteria) && s.criteria.length >= 3 && s.criteria.length <= 9,
    'Нужно от 3 до 9 критериев.'
  );
  check(
    Array.isArray(s.rows) && s.rows.length > 0 && s.rows.length <= 500,
    'Проверьте количество аспектов. Поддерживается до 500.'
  );
  const valid = (n) => Number.isFinite(n) && n > 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-8;
  const ids = new Set(),
    totals = new Map(),
    subs = new Map();
  for (const c of s.criteria) {
    check(
      typeof c.code === 'string' && !totals.has(c.code) && c.name && valid(c.max),
      'Проверьте коды, названия и веса критериев.'
    );
    totals.set(c.code, 0);
  }
  for (const r of s.rows) {
    check(
      r.id &&
        !ids.has(r.id) &&
        r.name &&
        r.sub &&
        totals.has(r.criterion) &&
        (!subs.has(r.sub) || subs.get(r.sub) === r.criterion),
      'Ошибка привязки аспекта ' + r.id
    );
    check(valid(r.max) && r.max <= 2, 'Недопустимый максимум ' + r.id + ' · от 0,01 до 2.');
    check(r.type === 'M' || (r.type === 'J' && r.levels?.length === 4), 'Проверьте шкалу аспекта ' + r.id);
    ids.add(r.id);
    subs.set(r.sub, r.criterion);
    totals.set(r.criterion, totals.get(r.criterion) + Math.round(100 * r.max));
  }
  let sum = 0;
  for (const c of s.criteria) {
    const value = totals.get(c.code);
    check(
      value === Math.round(c.max * 100),
      'Критерий ' + c.code + ' · сумма аспектов ' + value / 100 + ' вместо ' + c.max + '. Исправьте таблицу.'
    );
    sum += value;
  }
  check(sum === 10000, 'Сумма весов должна быть 100. Получено ' + sum / 100 + '.');
  return s;
}

function assessJuryRow(row, entry = {}) {
  const marks = entry.marks || [null, null, null];
  if (row.type === 'J') {
    if (marks.length !== 3 || marks.some((x) => x != null && (!Number.isInteger(x) || x < 0 || x > 3)))
      return { error: 'Нужны отметки 0–3', score: null };
    const present = marks.filter((x) => x != null);
    if (Math.max(...present) - Math.min(...present) > 1) return { error: 'Нужна переоценка', score: null };
    if (present.length < 3) return { score: null };
    return { score: Math.round((Math.round(row.max * 100) * marks.reduce((a, b) => a + b, 0)) / 9) / 100 };
  }
  const raw = String(entry.value ?? '').trim();
  if (!raw) return { score: null };
  const score = Number(raw.replace(',', '.'));
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw) || score > row.max || (row.steps?.length && !row.steps.includes(score)))
    return {
      error: row.steps?.length ? 'Допустимо ' + row.steps.join(' / ') : 'От 0 до ' + row.max + ' · до двух знаков',
      score: null,
    };
  return { score };
}

// The championship workbook has one criteria sheet. Only data in A:I is read.
// Scores are never imported, formulas are never executed, links are never opened.
async function importJuryScheme(file) {
  function fail(message) {
    throw new Error(message);
  }
  const MiB = 1024 * 1024;
  if (!file || !file.size || file.size > 5 * MiB) fail('Выберите непустую книгу XLSX до 5 МБ.');
  if (!globalThis.JSZip) fail('Модуль чтения XLSX не загружен. Обновите страницу.');
  let zip;
  try {
    const bytes = await file.arrayBuffer();
    const view = new DataView(bytes);
    if (bytes.byteLength > 5 * MiB || view.getUint32(0, true) !== 0x04034b50) throw Error();
    // Bound the entry count before JSZip parses the directory. No ZIP64 or split archives.
    let p = bytes.byteLength - 22;
    while (p >= Math.max(0, bytes.byteLength - 65557) && view.getUint32(p, true) !== 0x06054b50) p--;
    if (
      p < 0 ||
      view.getUint32(p, true) !== 0x06054b50 ||
      view.getUint32(p + 4, true) !== 0 ||
      p + 22 + view.getUint16(p + 20, true) !== bytes.byteLength ||
      view.getUint32(p + 12, true) + view.getUint32(p + 16, true) !== p
    )
      throw Error();
    const count = view.getUint16(p + 10, true);
    if (count < 3 || count > 180 || count !== view.getUint16(p + 8, true)) throw Error();
    zip = await globalThis.JSZip.loadAsync(bytes);
    if (Object.keys(zip.files).length !== count) throw Error();
  } catch {
    fail('Не удалось прочитать книгу. Сохраните её в формате XLSX без пароля и повторите импорт.');
  }

  let total = 0;
  for (const z of Object.values(zip.files)) {
    if (z.dir) continue;
    if (z.name !== z.unsafeOriginalName || /(?:^|\/)(?:vbaProject\.bin|externalLinks\/)/i.test(z.name))
      fail('Для импорта нужна книга без макросов и внешних связей.');
    const n = z._data.uncompressedSize;
    if (!Number.isSafeInteger(n) || n < 0 || n > 4 * MiB || (total += n) > 12 * MiB)
      fail('Слишком большая книга. Оставьте только лист с критериями и перечень задач.');
  }

  // JSZip 3.10 streams output. Check actual bytes as well as advertised sizes.
  const crc = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let k = 0; k < 8; k++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
    return i;
  });
  const all = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
  async function xml(path, tag) {
    const entry = zip.file(path);
    if (!entry || !entry._data.uncompressedSize) fail('В книге отсутствует обязательный раздел XLSX.');
    let source;
    try {
      const buf = new Uint8Array(entry._data.uncompressedSize);
      await new Promise((resolve, reject) => {
        let used = 0,
          hash = -1;
        const stream = entry.internalStream('uint8array');
        stream
          .on('data', (chunk) => {
            if (used + chunk.length > buf.length) {
              stream.pause();
              reject();
              return;
            }
            buf.set(chunk, used);
            used += chunk.length;
            for (const b of chunk) hash = crc[(hash ^ b) & 255] ^ (hash >>> 8);
          })
          .on('error', reject)
          .on('end', () => {
            if (used !== buf.length || ~hash !== entry._data.crc32) reject();
            else resolve();
          })
          .resume();
      });
      source = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      fail('Не удалось распаковать XLSX. Проверьте целостность файла.');
    }
    if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) fail('В XML книги обнаружены недопустимые инструкции.');
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.documentElement.localName !== tag || all(doc, 'parsererror').length)
      fail('Нарушена структура XML. Пересохраните книгу в формате XLSX.');
    return doc;
  }

  const book = await xml('xl/workbook.xml', 'workbook');
  const sheets = all(book, 'sheet');
  const sheet = sheets.find((s) => /^критерии\s+оценки$/i.test(s.getAttribute('name')?.trim())) || sheets[0];
  if (sheet?.getAttribute('name') === 'Сводка' && sheets.some((s) => s.getAttribute('name') === 'Аспекты'))
    fail('Это рабочая ведомость Reverse Lab. Для импорта схемы выберите исходную книгу с листом «Критерии оценки».');
  const rid = sheet && Array.from(sheet.attributes).find((a) => a.localName === 'id')?.value;
  const rels = all(await xml('xl/_rels/workbook.xml.rels', 'Relationships'), 'Relationship');
  const rel = rels.find((r) => r.getAttribute('Id') === rid && /\/worksheet$/.test(r.getAttribute('Type')));
  const target = rel?.getAttribute('Target') || '';
  if (
    !/^(?:\/xl\/)?worksheets\/[a-zA-Z0-9_-]+\.xml$/.test(target) ||
    (rel.hasAttribute('TargetMode') && rel.getAttribute('TargetMode') !== 'Internal')
  )
    fail('Не найден лист «Критерии оценки».');
  const sheetDoc = await xml(target.startsWith('/') ? target.slice(1) : 'xl/' + target, 'worksheet');
  const textRuns = (node) =>
    all(node, 't')
      .map((t) => t.textContent)
      .join('');
  const strings = zip.file('xl/sharedStrings.xml')
    ? all(await xml('xl/sharedStrings.xml', 'sst'), 'si').map(textRuns)
    : [];
  const sourceRows = all(sheetDoc, 'row');
  if (sourceRows.length > 3000 || strings.length > 15000) fail('Схема слишком велика. Допустимо до 3000 строк.');
  const table = [];
  let previous = 0,
    chars = 0;
  for (const row of sourceRows) {
    const r = Number(row.getAttribute('r'));
    if (!Number.isInteger(r) || r <= previous || r > 3000) fail('Нарушена нумерация строк. Допустимо до 3000 строк.');
    previous = r;
    const data = Object.create(null);
    const cols = new Set();
    for (const cell of all(row, 'c')) {
      const ref = cell.getAttribute('r') || '';
      const pos = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!pos || Number(pos[2]) !== r || cols.has(pos[1])) fail('Проверьте адреса ячеек в строке ' + r + '.');
      const col = pos[1];
      cols.add(col);
      const type = cell.getAttribute('t') || 'n';
      const formulas = all(cell, 'f');
      let value = all(cell, 'v')[0]?.textContent || '';
      if (formulas.length) {
        const f = formulas[0].textContent.trim();
        // Accept only the standard criterion subtotal. Validate its range after reading the aspects.
        const m = /^SUM\(\$?I\$?(\d+):\$?I\$?(\d+)\)$/i.exec(f);
        if (formulas.length !== 1 || col !== 'I' || !m || type !== 'n')
          fail('В ' + ref + ' нужна константа. Формулы разрешены только для суммы критерия.');
        data.sum = [Number(m[1]), Number(m[2])];
      }
      if (type === 's') {
        if (!/^\d+$/.test(value) || strings[Number(value)] == null) fail('Повреждён текст в ' + ref + '.');
        value = strings[Number(value)];
      } else if (type === 'inlineStr') value = textRuns(cell);
      else if (type !== 'n' && type !== 'str') fail('Проверьте тип данных и ошибки в ' + ref + '.');
      value = value.trim().replace(/\s+/g, ' ');
      if (!value) continue;
      if (!/^[A-I]$/.test(col))
        fail('Обнаружены данные за пределами A–I в строке ' + r + '. Нужен исходный шаблон критериев.');
      const size = { A: 12, B: 550, C: 50, D: 550, E: 50, F: 1000, G: 1000, H: 100, I: 50 }[col];
      if (value.length > size || (chars += value.length) > 2000000) fail('Слишком длинный текст в ' + ref + '.');
      if (/^[=]|<\s*\/?\s*[a-z][^>]*>|[\u202a-\u202e\u2066-\u2069]/i.test(value))
        fail('Удалите разметку или неподдерживаемые символы в ' + ref + '.');
      data[col] = value;
    }
    if (Object.keys(data).length) table.push({ ...data, r });
  }

  const head = table.findIndex(
    (v) =>
      /^код$/i.test(v.A) &&
      /^субкритерий$/i.test(v.B) &&
      /^тип аспекта$/i.test(v.C) &&
      /^аспект$/i.test(v.D) &&
      /^судейский балл/i.test(v.E) &&
      /^методика/i.test(v.F) &&
      /^требование/i.test(v.G) &&
      /^проф/i.test(v.H) &&
      /^макс/i.test(v.I)
  );
  if (head < 0) fail('Нужны девять столбцов от «Код» до «Макс. балл» на листе «Критерии оценки».');
  const before = table.slice(0, head);
  const title = before.find((v) => /^мероприятие/i.test(v.B))?.D;
  const skill = before.find((v) => /компетенци/i.test(v.B))?.D;
  if (!title || !skill) fail('Заполните мероприятие и наименование компетенции в шапке.');
  const number = (s, r) => {
    if (!/^\d{1,3}([.,]\d{1,2})?$/.test(s) || Number(s.replace(',', '.')) <= 0)
      fail('Укажите положительный балл с точностью до сотых в I' + r + '.');
    return Number(s.replace(',', '.'));
  };
  function warning(s, max, r) {
    // Identify explicit awards. A deduction per mistake is not a maximum.
    const awards = Array.from(
      s.matchAll(/(?:прис[а-яё]*|начисл[а-яё]*|став[а-яё]*|да[её]тся)\s+(\d+(?:[.,]\d+)?)\s*балл/gi),
      (m) => Number(m[1].replace(',', '.'))
    );
    if (!awards.length || Math.max(...awards) === max) return '';
    return (
      'Строка ' +
      r +
      '. По тексту ' +
      String(Math.max(...awards)).replace('.', ',') +
      ', в I' +
      r +
      ' указано ' +
      String(max).replace('.', ',') +
      '. Сверьте с утверждённой схемой.'
    );
  }

  const rows = [],
    criteria = [],
    subs = new Set();
  let current,
    group,
    sub,
    subName,
    n = 0,
    ended = false;
  function finish(r) {
    if (!current) return;
    if (!n) fail('У критерия ' + current.code + ' есть незаполненный субкритерий.');
    const subset = rows.filter((v) => v.criterion === current.code);
    if (group.sum) {
      const [a, b] = group.sum;
      if (a <= group.r || a > subset[0].src || b < subset.at(-1).src || b >= r)
        fail('Проверьте диапазон суммы в I' + group.r + '. Он должен охватывать все аспекты одного критерия.');
    }
    if (current.max == null) current.max = subset.reduce((sum, v) => sum + Math.round(v.max * 100), 0) / 100;
  }
  for (let i = head + 1; i < table.length; i++) {
    const v = table[i],
      r = v.r;
    const issue = (msg) => fail('Строка ' + r + '. ' + msg);
    if (ended) issue('Данные после строки «Итого».');
    if (!v.A && !v.C && !v.D && /^итого\s*:?$/i.test(v.G || v.B || '')) {
      if (v.sum || (v.I && number(v.I, r) !== 100)) issue('Проверьте итоговый балл.');
      ended = true;
      continue;
    }
    if (/^[А-ЯЁA-Z]$/.test(v.A)) {
      finish(r);
      if (!v.B || v.C || v.D || v.E || v.F || v.G || v.H || criteria.some((c) => c.code === v.A))
        issue('Нужен уникальный код критерия и его название.');
      group = v;
      current = { code: v.A, name: v.B, max: v.sum && !v.I ? null : number(v.I, r) };
      criteria.push(current);
      sub = subName = '';
      n = 0;
      continue;
    }
    if (!current || v.sum) issue('Проверьте заголовок критерия и формулы.');
    if (v.A) {
      if (sub && !n) issue('В предыдущем субкритерии нет аспектов.');
      sub = current.code + v.A;
      subName = v.B;
      n = 0;
      if (!/^[1-9]\d{0,2}$/.test(v.A) || !subName || subs.has(sub)) issue('Проверьте номер и название субкритерия.');
      subs.add(sub);
      if (!v.C && !v.D && !v.E && !v.F && !v.G && !v.H && !v.I) continue;
    } else if (v.B) issue('Укажите номер субкритерия в столбце A.');
    if (!sub || !['И', 'С'].includes(v.C) || !v.D || v.E)
      issue('Для аспекта нужны субкритерий, тип И или С и название.');
    const type = v.C === 'И' ? 'M' : 'J';
    const max = number(v.I, r),
      method = v.F || '',
      requirement = v.G || '',
      task = v.H || '';
    if (!method && !requirement) issue('Заполните методику или требование.');
    if (max > 2) issue('Максимальный балл аспекта не должен превышать 2.');
    const levels = [];
    if (type === 'J') {
      for (let j = 0; j < 4; j++) {
        const l = table[++i];
        if (!l || l.A || l.B || l.C || l.D || l.G || l.H || l.I || l.sum || l.E !== String(j) || !l.F)
          issue('Для судейского аспекта нужны четыре описания уровней 0–3 в E и F.');
        levels.push(l.F);
      }
    }
    const rule = [method, requirement].filter(Boolean).join('\n');
    rows.push({
      criterion: current.code,
      sub,
      subName,
      id: sub + '.' + ++n,
      name: v.D,
      rule,
      type,
      max,
      src: r,
      warning: warning(rule, max, r),
      task,
      method,
      requirement,
      levels,
    });
    if (rows.length > 500) fail('В одной схеме допускается до 500 аспектов.');
  }
  finish((table.at(-1)?.r || 0) + 1);
  if (!rows.length) fail('В книге не найдены аспекты оценки.');
  return { title, skill, criteria, rows };
}

// A small, offline OOXML writer. All formulas are built from trusted column names
// and row numbers. User text is always an inline string, never a formula.
function exportJurySheet(data) {
  if (!globalThis.JSZip) throw Error('Для экспорта Excel нужен JSZip. Обновите страницу или автономную версию.');
  const zip = new globalThis.JSZip();
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml = (s) =>
    String(s ?? '')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF\uD800-\uDFFF]/gu, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const label = (s) =>
    xml(
      String(s ?? '')
        .slice(0, 32767)
        .replace(/_x([A-Fa-f0-9]{4})_/g, '_x005F_x$1_')
    );
  const part = (path, body) => zip.file(path, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body);
  const rounded = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const col = (i) => String.fromCharCode(65 + i);
  const notice = 'Рабочая ведомость для сверки. Официальный бланк выгружается из ЦСО.';
  const group = Array.from({ length: 4 }, (_, i) => String(data.groups?.[data.scope]?.[i] || data.experts?.[i] || ''));
  const role = (i) => (i ? 'Эксперт ' + i : 'Руководитель');
  const depth = (str, w) =>
    String(str ?? '')
      .split('\n')
      .reduce((n, t) => n + Math.max(1, Math.ceil(t.length / w)), 0);
  const scope = data.scope;
  const input = (data.rows || []).filter((r) => !scope || r.sub === scope);
  const criteria = !scope
    ? data.criteria || []
    : (data.criteria || [])
        .filter((c) => input.some((r) => r.criterion === c.code))
        .map((c) => ({
          ...c,
          name: scope + '   ' + (input.find((r) => r.criterion === c.code).subName || c.name),
          max: rounded(input.reduce((v, r) => v + (r.criterion === c.code ? r.max : 0), 0)),
        }));
  const evidence = data.blank ? [] : data.evidence || [];
  const isAmount = (v) => typeof v === 'number' && Number.isFinite(v) && rounded(v) === v;
  if (
    !criteria.length ||
    criteria.some((c) => !c.code || !isAmount(c.max) || c.max <= 0) ||
    new Set(criteria.map((c) => c.code.toUpperCase())).size !== criteria.length
  )
    throw Error('Проверьте коды и максимумы критериев.');
  const rows = criteria.flatMap((c) => input.filter((r) => r.criterion === c.code));
  if (
    rows.length !== input.length ||
    rows.some((r) => !['J', 'M'].includes(r.type) || !isAmount(r.max) || r.max <= 0 || r.max > 2)
  )
    throw Error('Укажите для каждого аспекта критерий, тип и максимум от 0,01 до 2 баллов.');
  const sheets = [];
  const fonts = [
    [10, '18334A'],
    [10, 'FFFFFF', true],
    [16, 'FFFFFF', true],
    [10, '0E6160', true],
    [9, '425C70'],
    [10, '0F3460', true],
    [10, '127651', true],
    [9, 'FFFFFF', true],
    [9, '8C4314', true],
    [9, '18334A'],
  ];
  const fills = ['none', 'gray125', '132E47', '0A6869', 'E5F4F2', 'F0F5F8', 'EAF2FF', 'FFFFFF', 'FFF0D6'];
  // Each style records font, fill, alignment, border and number format.
  const formats = {
    plain: [0, 7],
    hero: [2, 2],
    bar: [1, 3],
    light: [5, 5],
    caption: [4, 5],
    head: [7, 2, 'center', 1],
    body: [0, 7, 'left', 1],
    mid: [0, 7, 'center', 1],
    id: [5, 5, 'center', 1],
    num: [0, 7, 'center', 1, 164],
    output: [3, 4, 'center', 1, 164],
    state: [3, 4, 'center', 1],
    total: [1, 3, 'center', 1, 164],
    sum: [1, 3, 'center', 1],
    edit: [5, 6, 'center', 1],
    points: [5, 6, 'center', 1, 164],
    off: [4, 5, 'center', 1],
    note: [0, 6, 'left', 1],
    soft: [3, 4],
    hint: [4, 7],
    sign: [0, 7, 'left', 1],
    alert: [8, 8, 'left', 1],
    small: [9, 7, 'left', 1],
    warn: [8, 8, 'center', 1],
    group: [3, 4, 'left', 1],
  };
  const styles = Object.keys(formats);
  part(
    'xl/styles.xml',
    `<styleSheet xmlns="${ns}">
    <numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts>
    <fonts count="${fonts.length}">${fonts
      .map(
        ([size, color, bold]) =>
          `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`
      )
      .join('')}</fonts>
    <fills count="${fills.length}">${fills
      .map((fill, i) =>
        i < 2
          ? `<fill><patternFill patternType="${fill}"/></fill>`
          : `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`
      )
      .join('')}</fills>
    <borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>
    <border>${['left', 'right', 'top', 'bottom'].map((side) => `<${side} style="thin"><color rgb="FFD1DFE7"/></${side}>`).join('')}<diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${styles.length}">${Object.values(formats)
      .map(
        ([font, fill, align = 'left', border = 0, fmt = 0]) =>
          `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1" applyProtection="1"><alignment horizontal="${align}" vertical="center" wrapText="1" indent="${align === 'left' ? 1 : 0}"/><protection locked="${fill === 6 ? 0 : 1}"/></xf>`
      )
      .join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    <dxfs count="2"><dxf><font><b/><color rgb="FF962319"/></font><fill><patternFill><bgColor rgb="FFFFE9DF"/></patternFill></fill></dxf>
    <dxf><font><b/><color rgb="FF08613F"/></font><fill><patternFill><bgColor rgb="FFDAF5E9"/></patternFill></fill></dxf></dxfs>
  </styleSheet>`
  );

  function sheet(name, widths, landscape = false) {
    const lines = [],
      merges = [],
      validations = [],
      highlights = [];
    const last = col(widths.length - 1);
    const book = { name, last, lines, repeat: 0 };
    sheets.push(book);
    function row(height, cells) {
      const n = lines.length + 1;
      let i = 0;
      const body = cells
        .map(([value, style = 'body', span = 1, formula = '']) => {
          const addr = col(i) + n;
          i += span;
          if (span > 1) merges.push(`${addr}:${col(i - 1)}${n}`);
          const cell = `<c r="${addr}" s="${styles.indexOf(style)}"`;
          const number = Number.isFinite(value);
          if (formula) return `${cell} t="${number ? 'n' : 'str'}"><f>${xml(formula)}</f><v>${xml(value)}</v></c>`;
          if (value == null || value === '') return cell + '/>';
          if (number) return `${cell} t="n"><v>${value}</v></c>`;
          return `${cell} t="inlineStr"><is><t xml:space="preserve">${label(value)}</t></is></c>`;
        })
        .join('');
      if (i !== widths.length) throw Error('Проверьте ширину строки в ведомости.');
      lines.push(`<row r="${n}" ht="${Math.min(409, height)}" customHeight="1">${body}</row>`);
      return n;
    }
    const band = (message, style = 'caption', height = 22) => row(height, [[message, style, widths.length]]);
    const head = (names, height = 27) =>
      row(
        height,
        names.map((x) => [x, 'head'])
      );
    const status = (column, start, end) => {
      const ref = column + start;
      highlights.push(`<conditionalFormatting sqref="${ref}:${column + end}">
      <cfRule type="expression" dxfId="0" priority="1"><formula>OR(${ref}="Переоценка",${ref}="Проверьте",${ref}="Избыток")</formula></cfRule>
      <cfRule type="expression" dxfId="1" priority="2"><formula>${ref}="Готово"</formula></cfRule></conditionalFormatting>`);
    };
    const validate = (range, type, upper, error) => {
      const rule =
        type === 'custom'
          ? '<formula1>' + xml(upper) + '</formula1>'
          : '<formula1>0</formula1><formula2>' + upper + '</formula2>';
      validations.push(
        `<dataValidation type="${type}" allowBlank="1" showErrorMessage="1" errorStyle="stop" errorTitle="Проверьте балл" error="${xml(error)}" sqref="${range}">${rule}</dataValidation>`
      );
    };
    function finish(freeze, left = 0, filter = '') {
      book.repeat = freeze;
      const top = col(left) + (freeze + 1);
      const pane = left ? 'bottomRight' : 'bottomLeft';
      part(
        `xl/worksheets/sheet${sheets.length}.xml`,
        `<worksheet xmlns="${ns}" xmlns:r="${rel}">
        <sheetPr><tabColor rgb="${landscape ? 'FF0A6869' : 'FF144B71'}"/><pageSetUpPr fitToPage="1"/></sheetPr>
        <dimension ref="A1:${last}${lines.length}"/>
        <sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="${landscape ? 85 : 95}">
          <pane ${left ? 'xSplit="' + left + '"' : ''} ySplit="${freeze}" topLeftCell="${top}" activePane="${pane}" state="frozen"/>
          <selection pane="${pane}" activeCell="${top}" sqref="${top}"/>
        </sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>
        <cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
        <sheetData>${lines.join('')}</sheetData>
        ${name === 'Аспекты' && data.locked ? '<sheetProtection sheet="1" objects="1" scenarios="1" autoFilter="0"/>' : ''}
        ${filter ? '<autoFilter ref="' + filter + '"/>' : ''}
        <mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
        ${highlights.join('')}
        ${validations.length ? '<dataValidations count="' + validations.length + '">' + validations.join('') + '</dataValidations>' : ''}
        <printOptions horizontalCentered="1"/>
        <pageMargins left="0.36" right="0.36" top="0.42" bottom="0.52" header="0.19" footer="0.22"/>
        <pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="${name === 'Сводка' ? 1 : 0}"/>
        <headerFooter><oddFooter>&amp;LReverse Lab     /     &amp;A&amp;RСтраница &amp;P из &amp;N</oddFooter></headerFooter>
      </worksheet>`
      );
    }
    return { row, band, head, status, validate, finish };
  }

  const identity =
    'Работа  ' +
    (data.code || '____________') +
    '     /     ' +
    (data.date || '________________') +
    (scope ? '     /     ' + scope : '');
  const warnings = rows.filter((r) => r.warning).length;
  const title =
    [data.title, data.stage].filter(Boolean).join('   ·   ') || 'Конкурс  _________________________________________';
  const description = [data.skill, data.version && 'Схема ' + data.version].filter(Boolean).join('   ·   ');
  const measured = rows.map((r) => {
    const judging = r.type === 'J';
    const marks = Array.from({ length: 3 }, (_, i) => (data.blank ? null : (r.marks?.[i] ?? null)));
    const measurement = data.blank ? null : (r.score ?? null);
    let score = null,
      state = 'Ожидает';
    if (judging) {
      if (marks.some((v) => v != null && (!Number.isInteger(v) || v < 0 || v > 3))) state = 'Проверьте';
      else if (Math.max(...marks.filter((v) => v != null)) - Math.min(...marks.filter((v) => v != null)) > 1)
        state = 'Переоценка';
      else if (marks.every((v) => v != null)) score = rounded((r.max * marks.reduce((s, v) => s + v, 0)) / 9);
    } else if (measurement != null) {
      if (
        !isAmount(measurement) ||
        measurement < 0 ||
        measurement > r.max ||
        (r.steps?.length && !r.steps.includes(measurement))
      )
        state = 'Проверьте';
      else score = measurement;
    }
    if (score !== null) state = r.warning ? 'Сверить' : 'Готово';
    return { r, marks, measurement, score, state };
  });
  const first = 7,
    end = Math.max(first, first + rows.length - 1);
  const sum = (items, pick) => rounded(items.reduce((s, x) => s + pick(x), 0));
  const stats = criteria.map((c) => {
    const items = measured.filter((a) => a.r.criterion === c.code);
    const maximum = sum(items, (a) => a.r.max);
    const count = items.filter((a) => a.score !== null).length;
    const complete = maximum === c.max && count === items.length;
    const ready = items.some((a) => a.r.warning) ? 'Сверить' : 'Готово';
    return {
      c,
      maximum,
      count,
      points: complete ? sum(items, (a) => a.score) : null,
      ready,
      state: maximum < c.max ? 'Неполная схема' : maximum > c.max ? 'Избыток' : complete ? ready : 'Ожидает',
    };
  });

  // Overview. Numeric zero is a decision, a blank is pending. No provisional
  // result is presented as a total when even one criterion is incomplete.
  {
    const s = sheet('Сводка', [7, 49, 9, 9, 11, 10, 16]);
    s.band(data.blank ? 'Оценочный лист    /    Бланк' : 'Оценочный лист    /    Сводка', 'hero', 34);
    s.band(title, 'bar', Math.max(27, 8 + 14 * depth(title, 87)));
    s.band(description, 'light', Math.max(25, 8 + 14 * depth(description, 87)));
    s.row(24, [
      [identity, 'soft', 4],
      [data.locked ? 'Схема зафиксирована' : 'Схема редактируется', 'soft', 3],
    ]);
    s.band(notice, 'caption', 24);
    s.head(['Код', scope ? 'Субкритерий' : 'Критерий', 'План', 'Макс.', 'Оценено', 'Баллы', 'Статус']);
    const ref = (letter) => `'Аспекты'!$${letter}$${first}:$${letter}$${end}`;
    stats.forEach(({ c, maximum, count, points, state, ready }, i) => {
      const n = first + i;
      const match = `--(${ref('A')}=A${n})`;
      const limit = `ROUND(SUMPRODUCT(${match},${ref('G')}),2)`;
      const number = `SUMPRODUCT(${match},--ISNUMBER(${ref('L')}))`;
      const value = `IF(AND(D${n}=C${n},E${n}=SUMPRODUCT(${match})),ROUND(SUMPRODUCT(${match},${ref('L')}),2),"")`;
      const flag = `IF(D${n}<C${n},"Неполная схема",IF(D${n}>C${n},"Избыток",IF(ISNUMBER(F${n}),"${ready}","Ожидает")))`;
      s.row(Math.max(32, 13 * depth(c.name, 40) + 9), [
        [c.code, 'id'],
        [c.name, 'small'],
        [c.max, 'num'],
        [maximum, 'num', 1, limit],
        [count, 'mid', 1, number],
        [points, 'output', 1, value],
        [state, ready === 'Готово' ? 'state' : 'warn', 1, flag],
      ]);
    });
    const tail = first + stats.length - 1;
    const plan = sum(criteria, (c) => c.max);
    const complete = (scope || plan === 100) && stats.every((x) => x.points !== null);
    const ready = warnings ? 'Сверить' : 'Готово';
    const total = complete ? sum(stats, (x) => x.points) : null;
    const n = tail + 1;
    s.row(30, [
      [scope ? 'ИТОГО ПО СУБКРИТЕРИЮ' : 'ИТОГО', 'sum', 2],
      [plan, 'total', 1, `ROUND(SUM(C7:C${tail}),2)`],
      [sum(stats, (x) => x.maximum), 'total', 1, `ROUND(SUM(D7:D${tail}),2)`],
      [sum(stats, (x) => x.count), 'sum', 1, `SUM(E7:E${tail})`],
      [
        total,
        'total',
        1,
        `IF(AND(C${n}=${scope ? plan : 100},COUNT(F7:F${tail})=ROWS(F7:F${tail})),ROUND(SUM(F7:F${tail}),2),"")`,
      ],
      [complete ? ready : 'Не завершено', 'sum', 1, `IF(ISNUMBER(F${n}),"${ready}","Не завершено")`],
    ]);
    s.band(
      scope
        ? 'Выгружен только выбранный субкритерий. Итог относится к его аспектам.'
        : 'План — вес критерия. Макс. — сумма максимумов его аспектов. «Оценено» показывает число проверенных аспектов. Итог доступен при полном заполнении схемы на 100 баллов.',
      'caption',
      35
    );
    if (warnings)
      s.band(
        'Сверьте расхождения с документами этапа. Число отмеченных аспектов — ' + warnings + '. См. лист «Методика».',
        'alert',
        30
      );
    if (data.groups && !scope)
      s.band('Состав и подписи экспертов по субкритериям приведены на листе «Группы».', 'bar', 25);
    else {
      s.band('Экспертная группа    /    Подписи', 'bar', 24);
      s.row(21, [
        ['№', 'head'],
        ['Фамилия, имя, отчество', 'head', 3],
        ['Роль', 'head', 2],
        ['Подпись', 'head'],
      ]);
      group.forEach((name, i) =>
        s.row(Math.max(31, 8 + 14 * depth(name, 52)), [
          [i + 1, 'id'],
          [name, 'sign', 3],
          [role(i), 'mid', 2],
          ['', 'sign'],
        ])
      );
    }
    s.band('Перед подписанием сверьте коды, правила, оценки и состав группы с документами своего этапа.', 'hint', 25);
    s.status('G', first, tail);
    s.finish(6);
  }

  // The evaluator can fill the tinted cells in Excel or print a clean form.
  {
    const s = sheet('Аспекты', [6, 8, 10, 33, 27, 6, 8, 5, 5, 5, 8, 9, 18, 15], true);
    s.band('Аспекты оценки    /    ' + identity, 'hero', 32);
    s.band(
      title + '    /    ' + description,
      'bar',
      Math.max(26, 7 + 14 * depth(title + '    /    ' + description, 125))
    );
    s.band(
      'И — измеримый аспект. Введите баллы в столбец «И». С — судейский аспект. Эксперты 1–3 ставят от 0 до 3, четвёртый проверяет. Голубые ячейки предназначены для ввода.',
      'light',
      31
    );
    s.band(
      'С = максимум × сумма оценок / 9 с округлением до сотых. При разбросе больше 1 нужна повторная оценка. Пустая ячейка означает, что оценку ещё не внесли.',
      'caption',
      29
    );
    s.band(notice, 'soft', 21);
    s.head(
      [
        'Код',
        'Субкр.',
        'Аспект',
        'Что проверяем',
        'Правило оценки',
        'Тип',
        'Макс.',
        'Э1',
        'Э2',
        'Э3',
        'И',
        'Баллы',
        'Замечание',
        'Статус',
      ],
      26
    );
    measured.forEach(({ r, marks, measurement, score, state }, i) => {
      const n = first + i;
      const j = r.type === 'J',
        range = `H${n}:J${n}`;
      const validJ = `AND(COUNT(${range})=COUNTA(${range}),MIN(${range})>=0,MAX(${range})<=3,H${n}=INT(H${n}),I${n}=INT(I${n}),J${n}=INT(J${n}))`;
      const spread = `MAX(${range})-MIN(${range})>1`;
      const choices = (r.steps || []).filter((v) => isAmount(v) && v >= 0 && v <= r.max);
      const steps = choices.map((v) => String(v).replace('.', ',')).join(' / ');
      const allowed = choices.length ? ',OR(' + choices.map((v) => 'K' + n + '=' + v).join(',') + ')' : '';
      const validM = `AND(ISNUMBER(K${n}),K${n}>=0,K${n}<=G${n},ROUND(K${n},2)=K${n}${allowed})`;
      const result = j
        ? `IFERROR(IF(AND(COUNT(${range})=3,${validJ},NOT(${spread})),ROUND(G${n}*SUM(${range})/9,2),""),"")`
        : `IFERROR(IF(${validM},K${n},""),"")`;
      const pending = j
        ? `IFERROR(IF(${validJ},IF(${spread},"Переоценка","Ожидает"),"Проверьте"),"Проверьте")`
        : `IF(ISBLANK(K${n}),"Ожидает","Проверьте")`;
      const flag = `IF(ISNUMBER(L${n}),"${r.warning ? 'Сверить' : 'Готово'}",${pending})`;
      const note = data.blank ? '' : r.note || '';
      const guide = j ? 'Шкала 0–3 · см. лист «Методика»' : steps || r.requirement || r.rule;
      const rule = (r.warning ? 'Сверить · ' : '') + (String(guide).length > 90 ? 'См. лист «Методика»' : guide);
      const h = 10 + 13 * Math.max(2, depth(r.name, 27), depth(rule, 21), depth(note, 13));
      s.row(h, [
        [r.criterion, 'id'],
        [r.sub, 'mid'],
        [r.id, 'mid'],
        [r.name, 'small'],
        [rule, r.warning ? 'alert' : 'small'],
        [j ? 'С' : 'И', 'id'],
        [r.max, 'num'],
        ...marks.map((m) => (j ? [m, 'edit'] : [null, 'off'])),
        j ? [null, 'off'] : [measurement, 'points'],
        [score, 'output', 1, result],
        [note, 'note'],
        [state, r.warning ? 'warn' : 'state', 1, flag],
      ]);
      if (j) s.validate(range, 'whole', '3', 'Допустимы целые числа от 0 до 3.');
      else
        s.validate(
          'K' + n,
          'custom',
          validM,
          steps
            ? 'Допустимые баллы — ' + steps
            : 'Балл должен быть в пределах максимума аспекта, до двух знаков после запятой.'
        );
    });
    if (!rows.length) s.band('Добавьте аспекты в схему оценки.', 'hint', 28);
    s.band(
      data.groups && !scope
        ? 'Подписи экспертов по каждому субкритерию см. на листе «Группы».'
        : 'Руководитель   __________________        Эксперт 1   __________________        Эксперт 2   __________________        Эксперт 3   __________________',
      'light',
      32
    );
    if (rows.length) s.status('N', first, end);
    s.finish(6, 3, rows.length ? `A6:N${end}` : '');
  }

  // The regional criteria form uses columns A through I. Keep source row
  // references separate from the aspect code so discrepancies can be traced.
  {
    const s = sheet('Методика', [9, 12, 10, 35, 12, 36, 35, 10, 9], true);
    s.band('Методика проверки    /    ' + identity, 'hero', 31);
    s.row(Math.max(28, 8 + 14 * depth(title, 104)), [
      ['', 'light'],
      ['Мероприятие', 'light', 2],
      [title, 'light', 6],
    ]);
    s.row(Math.max(30, 8 + 14 * depth(description, 104)), [
      ['', 'light'],
      ['Наименование компетенции', 'light', 2],
      [description, 'light', 6],
    ]);
    s.band(notice + '   ·   № указывает на строку исходной схемы.', 'caption', 24);
    s.head(
      [
        'Код',
        'Субкритерий',
        'Тип аспекта',
        'Аспект',
        'Судейский балл',
        'Методика проверки аспекта',
        'Требование или номинальный размер',
        'Проф. задача',
        'Макс. балл',
      ],
      35
    );
    for (const c of criteria) {
      const source = data.criteria.find((x) => x.code === c.code);
      s.row(Math.max(26, 9 + 14 * depth(source.name, 103)), [
        [c.code, 'sum'],
        [source.name, 'bar', 7],
        [c.max, 'total'],
      ]);
      let prev = null;
      for (const r of rows.filter((x) => x.criterion === c.code)) {
        if (r.sub !== prev) {
          const subName = r.subName || r.sub;
          s.row(Math.max(23, 9 + 14 * depth(subName, 110)), [
            [r.sub, 'state'],
            [subName, 'group', 8],
          ]);
          prev = r.sub;
        }
        const method = r.method || (!r.requirement ? r.rule : '');
        const more = r.warning ? 'Сверить. ' + r.warning : '';
        const req = [r.requirement, more].filter(Boolean).join('\n');
        const h = 10 + 13 * Math.max(2, depth(r.name, 28), depth(method, 29), depth(req, 27), depth(r.task, 7));
        s.row(h, [
          [r.src ? '№ ' + r.src : '', 'off'],
          [r.id, 'id'],
          [r.type === 'J' ? 'С' : 'И', 'mid'],
          [r.name, 'small'],
          ['', 'off'],
          [method, 'small'],
          [req, more ? 'alert' : 'small'],
          [r.task, 'mid'],
          [r.max, 'num'],
        ]);
        if (r.type === 'J')
          for (let k = 0; k < 4; k++) {
            const detail = r.levels?.[k] || 'См. утверждённую шкалу.';
            s.row(Math.max(21, 8 + 13 * depth(detail, 73)), [
              [r.id, 'off', 4],
              [k, 'id'],
              [detail, 'small', 4],
            ]);
          }
      }
    }
    s.finish(5, 2);
  }

  {
    const s = sheet('Измерения', [7, 31, 34, 10, 18]);
    s.band('Измерения    /    ' + identity, 'hero', 34);
    s.band(title, 'bar', Math.max(27, 8 + 14 * depth(title, 77)));
    s.band(description, 'light', Math.max(25, 8 + 14 * depth(description, 77)));
    s.band(
      'Данные проверки служат для сверки. Решение по каждому аспекту эксперт вносит отдельно на листе «Аспекты».',
      'caption',
      33
    );
    s.head(['№', 'Показатель', 'Значение', 'Ед. изм.', 'Примечание']);
    const labels = [
      'Средство измерений и номер',
      'Сведения о калибровке',
      'Базы и метод совмещения',
      'Неопределённость U и k',
      'Работа и эталон',
      'Порог, мм',
      'Результат сверки',
      'Замечания',
    ];
    const count = evidence.length || labels.length;
    for (let i = 0; i < count; i++) {
      const item = evidence[i];
      const h = item ? Math.max(29, 8 + 14 * Math.max(depth(item.name, 23), depth(item.value, 25))) : 42;
      s.row(h, [
        [i + 1, 'id'],
        [item?.name || labels[i], 'body'],
        [item?.value, item ? 'mid' : 'edit'],
        [item?.unit, item ? 'mid' : 'edit'],
        ['', 'note'],
      ]);
    }
    s.band('Проверил   ____________________________________       Подпись   ________________________', 'light', 33);
    s.band(notice, 'caption', 25);
    s.finish(5);
  }

  if (data.groups && !scope) {
    const s = sheet('Группы', [10, 18, 50, 22]);
    s.band('Экспертные группы    /    ' + identity, 'hero', 34);
    s.band(title, 'bar', Math.max(27, 8 + 14 * depth(title, 77)));
    s.band(notice, 'caption', 24);
    s.head(['Код', 'Роль', 'Фамилия, имя, отчество', 'Подпись']);
    const subs = new Map(rows.map((r) => [r.sub, r.subName]));
    for (const [sub, name] of subs) {
      s.band([sub, name].filter(Boolean).join('     /     '), 'group', Math.max(24, 7 + 14 * depth(name, 70)));
      for (let i = 0; i < 4; i++) {
        const person = data.groups[sub]?.[i] || '';
        s.row(Math.max(26, 8 + 14 * depth(person, 41)), [
          [sub, 'id'],
          [role(i), 'mid'],
          [person, 'sign'],
          ['', 'sign'],
        ]);
      }
    }
    s.finish(4);
  }

  const rels = (links) =>
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    links
      .map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`)
      .join('') +
    '</Relationships>';
  part('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']]));
  part(
    'xl/_rels/workbook.xml.rels',
    rels([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']])
  );
  part(
    'xl/workbook.xml',
    `<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView/></bookViews>
    <sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
    <definedNames>${sheets
      .map(
        (s, i) =>
          `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${s.name}'!$1:$${s.repeat}</definedName>` +
          `<definedName name="_xlnm.Print_Area" localSheetId="${i}">'${s.name}'!$A$1:$${s.last}$${s.lines.length}</definedName>`
      )
      .join('')}</definedNames>
    <calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1"/></workbook>`
  );
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  part(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>
    ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${mime}worksheet+xml"/>`).join('')}</Types>`
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}





// Explicit, immutable snapshot. Switching to another model never changes a participant's sheet.
function juryEvidence(report) {
  const values = [];
  if (!report || report.cad_only || !report.comparison) return values;
  const src = report.source || {},
    c = report.comparison;
  function put(name, value, unit = '') {
    if (value != null && value !== '') values.push({ name, value: String(value), unit });
  }
  put('Работа', report.input_label || 'Проверка модели');
  put('Дата расчёта UTC', report.generated_at);
  put('Версия Reverse Lab', report.software?.version);
  put(
    'Совмещение',
    report.registration?.method === 'rigid_icp'
      ? 'ICP · проверьте базы отдельно'
      : report.registration
        ? 'По реперам · сверьте с заданными базами'
        : 'По исходным координатам · базы не проверены'
  );
  put('Состояние регистрации', report.registration?.status || src.prealignment_status);
  put('Порог', c.threshold_mm, 'мм');
  const dirs = ['Работа → CAD', 'CAD → работа'];
  [c, report.surface_comparison?.reference_to_source].forEach((m, i) => {
    if (!m) return;
    for (const [key, label] of [
      ['rms', 'RMS'],
      ['p95', 'P95'],
      ['max', 'максимум выборки'],
    ])
      if (Number.isFinite(m[key])) put(dirs[i] + ' · ' + label, m[key], 'мм');
    if (Number.isFinite(m.within)) put(dirs[i] + ' · в пороге', Number((100 * m.within).toFixed(6)), '%');
    const d = report.feature_inspection?.directions?.[i];
    if (d) {
      put(dirs[i] + ' · контроль сетки, максимум', d.max_mm, 'мм');
      put(dirs[i] + ' · за порогом', d.outside + ' из ' + d.count);
    }
  });
  if (report.surface_comparison && !report.feature_inspection)
    put('Контроль особенностей сетки', 'Дополнительный результат не приложен');
  put(
    'Значение результатов',
    'Расстояния по выборке, без подтверждения точности средств измерений. Проверьте сечения, базирование и объём отдельно.'
  );
  const dims = report.measurements?.rows || [];
  const state = { within: 'В допуске', outside: 'Вне допуска', review: 'Проверить вручную', info: 'Для сведения' };
  const value = (n) => (Number.isFinite(n) ? String(n).replace('.', ',') : '—');
  if (dims.length)
    put(
      'Размеры · ' + dims.length,
      'В порядке таблицы. Пустое значение означает отсутствие измерения. Полная детализация в JSON.'
    );
  for (const d of dims.slice(0, 100)) {
    put(
      '№' + d.id + ' · ' + d.label,
      [
        state[d.status] || d.status,
        'Номинал ' + value(d.nominal),
        'Факт ' + value(d.actual),
        'Δ ' + value(d.delta),
        'Порог ' + value(d.tolerance),
        d.reason,
      ]
        .filter(Boolean)
        .join(' · '),
      'мм'
    );
  }
  if (dims.length > 100)
    put('Продолжение', 'Включены первые 100 из ' + dims.length + ' размеров. Остальные смотрите в отчёте JSON.');
  put('SHA-256 работы', src.scan_sha256);
  put('SHA-256 эталона', src.mesh_sha256);
  put('SHA-256 реперов', src.registration_sha256);
  return values;
}

function mountJurySheet({ getReport, closeNavigation }) {
  const $ = (id) => document.getElementById(id),
    modal = $('jurySheet');
  const esc = (x) =>
    String(x ?? '').replace(
      /[<>"'&]/g,
      (k) => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '&': '&amp;' })[k]
    );
  const fmt = (n) => (n == null ? '—' : Number(n.toFixed(2)).toLocaleString('ru-RU'));
  const qs = (s, n = modal) => Array.from(n.querySelectorAll(s));
  const key = 'reverse-lab:sheet:22';
  const date = new Date(),
    today = new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const meta = [
    'Средство измерений и номер',
    'Сведения о калибровке',
    'Базы и метод совмещения',
    'Неопределённость U, мм и k',
  ];
  const emptyWork = (code = '') => ({ code, entries: {}, evidence: [], metrology: [] });
  function create(scheme = regionalJuryScheme(), source = '') {
    checkJuryScheme(scheme);
    return {
      scheme,
      source,
      version: source ? 'Загруженная схема' : 'Профиль РЭ 2026',
      stage: 'Региональный этап',
      date: today,
      locked: false,
      sub: scheme.rows[0].sub,
      works: [emptyWork()],
      at: 0,
      groups: {},
    };
  }
  let state,
    filter = '',
    search = '',
    available = true,
    dirty = false,
    reading = false;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved?.works?.[saved.at] && checkJuryScheme(saved.scheme) && saved.scheme.rows.some((r) => r.sub === saved.sub))
      state = saved;
  } catch {}
  const work = () => state.works[state.at];
  const rows = () => state.scheme.rows;
  const part = () => rows().filter((r) => r.sub === state.sub);
  const group = () => state.groups[state.sub] || ['', '', '', ''];
  const item = (r) => work().entries[r.id] || {};
  const score = (r) => assessJuryRow(r, item(r));
  const total = (list) => list.reduce((a, r) => a + Math.round(r.max * 100), 0) / 100;
  const sum = (list) => list.reduce((a, r) => a + Math.round((score(r).score ?? 0) * 100), 0) / 100;
  const done = (list) => list.filter((r) => score(r).score != null).length;
  function message(text = '', warning = false) {
    $('jsMessage').textContent = text;
    $('jsMessage').classList.toggle('js-warn', warning);
  }
  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
      available = true;
    } catch {
      available = false;
    }
    $('jsSave').textContent = available ? 'Черновик в этой вкладке' : 'Память вкладки недоступна · выгрузите Excel';
  }
  function resetView() {
    search = filter = '';
    $('jsQuery').value = '';
    $('jsFilter').value = '';
    $('jsBody').scrollTop = 0;
    message();
  }
  function init() {
    state = state || create();
    modal.innerHTML = `<div class="js-frame">
    <header class="js-head"><div class="js-title"><h2 id="jsTitle">Оценочный лист</h2><span id="jsSubtitle"></span></div>
      <button id="jsImport" class="js-soft">Загрузить схему XLSX</button>
      <input type="file" id="jsFile" accept=".xlsx" hidden>
      <button id="jsSettings" aria-expanded="false" aria-controls="jsFields">Реквизиты</button>
      <button id="jsClose" aria-label="Закрыть оценочный лист">×</button></header>
    <div id="jsBody">
    <section id="jsFields" hidden>
      <div class="js-grid">
       <label>Мероприятие<input maxlength="240" id="jsEvent"></label>
       <label>Этап<input maxlength="100" id="jsStage"></label>
       <label>Редакция схемы<input maxlength="100" id="jsVersion"></label>
       <label>Дата<input type="date" id="jsDate"></label>
      </div>
      <div class="js-details"><b id="jsTeam"></b><button id="jsCopy">На все субкритерии</button></div>
      <div class="js-grid">${['Руководитель', 'Эксперт 1', 'Эксперт 2', 'Эксперт 3'].map((name, i) => `<label>${name}<input data-expert="${i}" maxlength="100" placeholder="Фамилия И. О."></label>`).join('')}</div>
      <div class="js-details"><b id="jsInstrument"></b></div>
      <div class="js-grid">${meta.map((name, i) => `<label>${name}<input data-meta="${i}" maxlength="140"></label>`).join('')}</div>
      <div class="js-details"><span>Вкладка хранит черновики до закрытия. Сохраните нужные ведомости в Excel.</span>
       <button id="jsReset">Очистить сессию</button></div>
    </section>
    <div class="js-line">
      <label id="jsCodeBox">Код работы<input id="jsCode" maxlength="50" autocomplete="off" placeholder="Например, А001"></label>
      <select id="jsWorks" aria-label="Открыть работу" hidden></select>
      <button id="jsNew">+ Работа</button>
      <button id="jsAttach" hidden>Приложить измерения</button>
      <span class="js-grow"></span>
      <div id="jsCount"></div>
      <button id="jsLock" class="js-main">Зафиксировать схему</button>
    </div>
    <details id="jsGuide"><summary><span id="jsOrigin"></span></summary>
      <div id="jsInstructions"></div>
      <p>Для каждого кода можно приложить до трёх расчётов. Сведения о средствах измерения вносятся в реквизитах. Рабочий лист для сверки. Официальную ведомость выгружают из ЦСО. Импортируйте «Критерии оценки» со столбцами A–I из комплекта этапа. До фиксации доступен пустой бланк.</p>
      <p>И — измеримый аспект. С — три независимые отметки от 0 до 3. Рабочий пересчёт за аспект равен максимуму, умноженному на сумму отметок и делённому на 9, с округлением до сотых. Разброс больше 1 требует переоценки. Процент совпадения моделей в баллы не переводится.</p>
      <p><a href="https://irkat.ru/wp-content/docs/2025/Chempionat_Professionali/RI/Konkursnoe_zadanie.pdf#page=10" target="_blank" rel="noopener">Задание РЭ 2026</a> · <a href="https://irkat.ru/wp-content/docs/2025/Chempionat_Professionali/RI/Kriterii_ocenki.xlsx" target="_blank" rel="noopener">Исходная схема XLSX</a> · <a href="https://step3dlab.github.io/STEP_3D/reverse-lab/audit.html" target="_blank" rel="noopener">Аудит и ограничения</a></p>
    </details>
    <details id="jsEvidence" hidden><summary id="jsEvidenceTitle"></summary><dl></dl><button id="jsDetach">Убрать последний расчёт</button></details>
    <div class="js-layout">
      <nav id="jsModules" aria-label="Критерии чемпионата"></nav>
      <section class="js-list">
        <div class="js-top">
         <div class="js-tools">
          <select id="jsSub" aria-label="Субкритерий"></select>
          <input type="search" id="jsQuery" placeholder="Поиск по схеме" aria-label="Поиск по схеме">
          <select id="jsFilter" aria-label="Фильтр аспектов"><option value="">Все аспекты</option><option value="missing">Без оценки</option><option value="conflict">Расхождения</option><option value="error">Ошибки ввода</option><option value="J">Судейские</option><option value="M">Измеримые</option></select>
         </div>
         <div class="js-status"><b id="jsPart"></b><span id="jsPoints"></span></div>
         <progress id="jsProgress" aria-label="Оценено аспектов"></progress>
        </div>
        <div id="jsRows"></div>
        <button id="jsNext">К следующему пропуску →</button>
      </section>
    </div>
    </div>
    <footer class="js-foot">
      <div class="js-grow"><span id="jsMessage" role="status"></span><small id="jsSave"></small></div>
      <select id="jsScope" aria-label="Состав Excel"><option value="all">Вся ведомость</option><option value="sub">Субкритерий</option></select>
      <button id="jsBlank">Пустой бланк</button>
      <button id="jsExport" class="js-main">Скачать Excel</button>
    </footer></div>`;
    $('jsClose').onclick = () => modal.close();
    $('jsSettings').onclick = () => {
      const f = $('jsFields');
      f.hidden = !f.hidden;
      $('jsSettings').setAttribute('aria-expanded', String(!f.hidden));
      $('jsBody').scrollTop = 0;
    };
    $('jsCode').oninput = (e) => {
      work().code = e.target.value;
      $('jsInstrument').textContent = 'Метрологические сведения · ' + (work().code || 'текущая работа');
      save();
    };
    for (const [id, key] of [
      ['jsEvent', 'title'],
      ['jsStage', 'stage'],
      ['jsVersion', 'version'],
      ['jsDate', 'date'],
    ]) {
      $(id).oninput = (e) => {
        (key === 'title' ? state.scheme : state)[key] = e.target.value;
        save();
      };
    }
    qs('[data-expert]').forEach(
      (node, i) =>
        (node.oninput = () => {
          const experts = group();
          experts[i] = node.value;
          state.groups[state.sub] = experts;
          save();
        })
    );
    qs('[data-meta]').forEach(
      (node, i) =>
        (node.oninput = () => {
          work().metrology ??= [];
          work().metrology[i] = node.value;
          dirty = true;
          save();
        })
    );
    $('jsCopy').onclick = () => {
      if (!confirm('Назначить эту группу на все субкритерии? Другие составы групп будут заменены.')) return;
      for (const r of rows()) state.groups[r.sub] = [...group()];
      save();
      message('Группа назначена на все субкритерии.');
    };
    $('jsReset').onclick = () => {
      if (!confirm('Удалить из этой вкладки все работы, оценки, ФИО и схему? Сначала сохраните ведомости.')) return;
      state = create();
      dirty = false;
      resetView();
      render();
    };
    $('jsWorks').onchange = (e) => {
      state.at = Number(e.target.value);
      resetView();
      render();
    };
    $('jsNew').onclick = () => {
      if (state.works.length >= 50) return message('До 50 работ. Выгрузите Excel и начните новую сессию.', true);
      if (!state.locked) return;
      const code = prompt('Код новой работы. Оценки и измерения останутся в прежней ведомости.', '')?.trim();
      if (!code) return;
      if (code.length > 50 || state.works.some((w) => w.code.toLowerCase() === code.toLowerCase()))
        return message('Укажите уникальный код длиной до 50 знаков.', true);
      state.works.push(emptyWork(code));
      state.at = state.works.length - 1;
      state.sub = rows()[0].sub;
      resetView();
      render();
    };
    $('jsLock').onclick = () => {
      const code = work().code.trim();
      if (!code) {
        message('Введите код работы. Для пустого бланка код не нужен.', true);
        $('jsCode').focus();
        return;
      }
      if (!state.scheme.title.trim() || !state.version.trim() || !state.date) {
        if ($('jsFields').hidden) $('jsSettings').click();
        return message('Укажите мероприятие, редакцию и дату.', true);
      }
      const warnings = rows().filter((r) => r.warning).length;
      if (
        !confirm(
          'Зафиксировать схему для этой сессии? ' +
            (warnings
              ? 'Расхождений в тексте и максимумах — ' +
                warnings +
                '. Для рабочей сверки будут использованы числа из столбца I. Подтвердите их с главным экспертом. '
              : '') +
            'Изменить схему можно будет только после очистки сессии.'
        )
      )
        return;
      work().code = code;
      state.locked = true;
      state.lockTime = new Date().toISOString();
      $('jsGuide').open = false;
      render();
      message('Схема зафиксирована. Выберите аспект для оценки.');
    };
    $('jsImport').onclick = () => $('jsFile').click();
    $('jsFile').onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file || state.locked || reading) return;
      reading = true;
      $('jsReset').disabled = true;
      $('jsLock').disabled = $('jsImport').disabled = true;
      message('Читаю критерии…');
      try {
        const scheme = checkJuryScheme(await importJuryScheme(file));
        const next = create(scheme, file.name);
        next.works[0].code = work().code;
        next.works[0].metrology = work().metrology;
        if (
          !confirm(
            'Применить «' +
              scheme.skill +
              '»? Аспектов — ' +
              scheme.rows.length +
              '. Текущие реквизиты и состав групп заменятся.'
          )
        )
          return message('Загрузка отменена.');
        state = next;
        resetView();
        render();
        message('Загружено из XLSX · ' + rows().length + ' аспектов.');
      } catch (err) {
        message('Схема не изменена. ' + err.message, true);
      } finally {
        reading = false;
        $('jsReset').disabled = false;
        $('jsLock').disabled = $('jsImport').disabled = false;
      }
    };
    $('jsAttach').onclick = () => {
      const evidence = juryEvidence(getReport());
      if (!evidence.length) return message('Сначала завершите сравнение двух моделей.', true);
      if (
        !confirm(
          'Приложить результаты «' +
            evidence[0].value +
            '» к работе ' +
            work().code +
            '? Проверьте код и соответствие файлов.'
        )
      )
        return;
      if (work().evidence.some((x) => x.name === 'Дата расчёта UTC' && x.value === getReport()?.generated_at))
        return message('Этот расчёт уже приложен к работе.', true);
      work().evidence.push(...evidence);
      showEvidence();
      $('jsEvidence').open = true;
      dirty = true;
      save();
    };
    $('jsDetach').onclick = () => {
      if (confirm('Убрать последний приложенный расчёт из этой ведомости?')) {
        const data = work().evidence;
        data.splice(data.map((x) => x.name).lastIndexOf('Работа'));
        showEvidence();
        save();
      }
    };
    $('jsSub').onchange = (e) => selectSub(e.target.value);
    $('jsQuery').oninput = (e) => {
      search = e.target.value.trim().toLowerCase();
      renderRows();
    };
    $('jsFilter').onchange = (e) => {
      filter = e.target.value;
      renderRows();
    };
    $('jsNext').onclick = () => {
      const n = rows().findIndex((r) => r.sub === state.sub);
      const next = [...rows().slice(n), ...rows().slice(0, n)].find((r) => score(r).score == null);
      if (next) reveal(next);
    };
    $('jsBlank').onclick = () => download(true);
    $('jsExport').onclick = () => download(false);
    modal.addEventListener('keydown', (e) => e.stopPropagation());
    window.addEventListener('beforeunload', (e) => {
      if (dirty && !available) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }
  function selectSub(sub) {
    state.sub = sub;
    resetView();
    render();
    if ($('jsBody').scrollHeight > $('jsBody').clientHeight * 1.1)
      modal.querySelector('.js-layout').scrollIntoView({ block: 'start' });
  }
  function reveal(r) {
    selectSub(r.sub);
    const card = $('jsRow' + rows().indexOf(r));
    card.scrollIntoView({ block: 'center' });
    card
      .querySelector('input:not(:disabled),button:not(:disabled),select:not(:disabled),summary')
      ?.focus({ preventScroll: true });
  }
  function showEvidence() {
    const list = work().evidence;
    const count = list.filter((entry) => entry.name === 'Работа').length;
    $('jsAttach').hidden = !state.locked || !getReport()?.comparison || count >= 3;
    $('jsAttach').textContent = count ? 'Приложить расчёт ' + (count + 1) : 'Приложить измерения';
    $('jsEvidence').hidden = !list.length;
    $('jsEvidenceTitle').textContent =
      'Измерения · ' +
      count +
      ' из 3 · ' +
      list
        .filter((x) => x.name === 'Работа')
        .map((x) => x.value)
        .join(' / ');
    $('jsEvidence').querySelector('dl').innerHTML = list
      .map((x) => `<dt>${esc(x.name)}</dt><dd>${esc(x.value)} ${esc(x.unit)}</dd>`)
      .join('');
  }
  function render() {
    const s = state.scheme,
      list = rows(),
      warnings = list.filter((r) => r.warning);
    $('jsSubtitle').textContent = s.skill + ' · ' + state.version;
    $('jsCode').value = work().code;
    $('jsWorks').hidden = state.works.length === 1;
    $('jsCodeBox').hidden = state.works.length !== 1;
    $('jsWorks').innerHTML = state.works
      .map(
        (w, i) =>
          `<option value="${i}">${esc(w.code)} · ${
            Object.keys(w.entries).filter((id) => {
              const r = list.find((r) => r.id === id);
              return r && assessJuryRow(r, w.entries[id]).score != null;
            }).length
          }/${list.length}</option>`
      )
      .join('');
    $('jsWorks').value = String(state.at);
    $('jsLock').hidden = $('jsImport').hidden = state.locked;
    $('jsNew').hidden = !state.locked;
    $('jsExport').disabled = !state.locked;
    $('jsEvent').value = s.title;
    $('jsStage').value = state.stage;
    $('jsDate').value = state.date;
    $('jsVersion').value = state.version;
    for (const id of ['jsCode', 'jsEvent', 'jsVersion', 'jsStage', 'jsDate']) $(id).readOnly = state.locked;
    $('jsTeam').textContent = 'Группа оценки · ' + state.sub;
    $('jsInstrument').textContent = 'Метрологические сведения · ' + (work().code || 'текущая работа');
    qs('[data-meta]').forEach((node, i) => (node.value = work().metrology?.[i] || ''));
    qs('[data-expert]').forEach((node, i) => (node.value = group()[i] || ''));
    $('jsOrigin').textContent =
      (state.source || 'РЭ 2026 · адаптированная схема') +
      '   ·   ' +
      list.length +
      ' аспектов   ·   ' +
      warnings.length +
      ' расхождений' +
      (state.locked ? '   ·   Зафиксирована' : '   ·   Как оценивать');
    $('jsInstructions').textContent =
      (state.source
        ? 'Схема загружена из Excel.'
        : 'Встроенный профиль с сокращёнными подсказками. Сверьте его с редакцией своего этапа.') +
      (warnings.length
        ? ' Различаются текст правила и максимум в строках ' +
          warnings.map((r) => r.src).join(', ') +
          '. В расчёте используются числа из столбца I.'
        : '') +
      (state.locked ? ' Зафиксировано ' + new Date(state.lockTime).toLocaleString('ru-RU') + '.' : '');
    $('jsModules').innerHTML = s.criteria
      .map(
        (c, i) =>
          `<button data-module="${i}" title="${esc(c.name)}" aria-pressed="${part()[0].criterion === c.code}"><b>${esc(c.code)}</b><span>${esc(c.name)}<small></small></span></button>`
      )
      .join('');
    qs('[data-module]').forEach(
      (b, i) => (b.onclick = () => selectSub(list.find((r) => r.criterion === s.criteria[i].code).sub))
    );
    const subs = new Map(list.map((r) => [r.sub, r.subName]));
    $('jsSub').innerHTML = Array.from(
      subs,
      ([sub, name]) => `<option value="${esc(sub)}">${esc(sub)} · ${esc(name)}</option>`
    ).join('');
    $('jsSub').value = state.sub;
    $('jsScope').options[1].textContent = 'Только ' + state.sub;
    $('jsEvidence').open = false;
    showEvidence();
    renderRows();
    save();
  }
  function refresh() {
    const list = rows(),
      current = part(),
      count = done(list);
    $('jsCount').textContent =
      count === list.length ? 'Сумма · ' + fmt(sum(list)) + ' / 100' : 'Оценено ' + count + ' из ' + list.length;
    $('jsNext').hidden = !state.locked || count === list.length;
    const active = part()[0];
    $('jsPart').textContent =
      search || filter
        ? 'Фильтр по всем модулям'
        : active.criterion + ' · ' + state.scheme.criteria.find((c) => c.code === active.criterion).name;
    $('jsScope').options[1].disabled = !!(search || filter);
    if (search || filter) $('jsScope').value = 'all';
    $('jsPoints').textContent =
      done(current) +
      ' / ' +
      current.length +
      ' оценено   ·   ' +
      (done(current) ? fmt(sum(current)) : '—') +
      ' из ' +
      fmt(total(current)) +
      ' б.';
    if (search || filter) $('jsPoints').textContent = count + ' / ' + list.length + ' оценено';
    $('jsProgress').max = current.length;
    $('jsProgress').value = done(current);
    if (search || filter) {
      $('jsProgress').max = list.length;
      $('jsProgress').value = count;
    }
    qs('[data-module]').forEach((b, i) => {
      const group = list.filter((r) => r.criterion === state.scheme.criteria[i].code);
      b.querySelector('small').textContent = done(group) + ' / ' + group.length + '   ·   ' + fmt(total(group)) + ' б.';
    });
    if (state.works.length > 1)
      $('jsWorks').selectedOptions[0].textContent = work().code + ' · ' + count + '/' + list.length;
  }
  function renderRows() {
    const list = rows();
    const found = (search || filter ? list : part()).filter(
      (r) =>
        (!filter ||
          (filter === 'missing' && score(r).score == null) ||
          (filter === 'error' && score(r).error) ||
          (filter === 'conflict' && r.warning) ||
          filter === r.type) &&
        (!search || [r.id, r.name, r.rule, r.subName, r.src].join(' ').toLowerCase().includes(search))
    );
    const root = $('jsRows');
    root.innerHTML =
      (search || filter
        ? `<div class="js-matches">По всей схеме · ${found.length} <button id="jsClear">Сбросить</button></div>`
        : '') +
      found
        .map((r) => {
          const i = list.indexOf(r),
            entry = item(r),
            label = esc(r.id + ' · ' + r.name);
          const disabled = state.locked ? '' : ' disabled';
          const controls =
            r.type === 'J'
              ? [0, 1, 2]
                  .map(
                    (j) =>
                      `<label>Э${j + 1}<select data-mark="${j}" aria-label="${label} · эксперт ${j + 1}"${disabled}><option value="">—</option>${[0, 1, 2, 3].map((x) => `<option ${entry.marks?.[j] === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`
                  )
                  .join('')
              : (r.steps || [0, r.max])
                  .map(
                    (n) =>
                      `<button data-value="${n}" aria-label="${label} · ${fmt(n)} балла"${disabled}>${fmt(n)}</button>`
                  )
                  .join('') +
                (!r.steps
                  ? `<input data-value-input inputmode="decimal" maxlength="5" aria-label="${label} · балл по шкале" value="${esc(entry.value)}" placeholder="Балл"${disabled}>`
                  : '');
          return `<article class="js-row" id="jsRow${i}" data-index="${i}">
      <div class="js-desc"><small>${esc(r.id)} · ${r.type === 'J' ? 'Судейский' : 'Измеримый'} · до ${fmt(r.max)} б.</small>
      <strong>${esc(r.name)}</strong>
      ${r.warning ? `<div class="js-warn">${esc(r.warning)}</div>` : ''}
      <details><summary>Методика и заметка</summary><p>${esc(r.rule)}</p>
      ${(r.levels || []).map((v, n) => `<p><b>${n}</b> · ${esc(v)}</p>`).join('')}
      <p>Строка ${esc(r.src)} · проф. задача ${esc(r.task || '—')}</p>
      <textarea maxlength="500" rows="2" placeholder="Основание оценки или ссылка на измерение" aria-label="Заметка ${esc(r.id)}"${disabled}>${esc(entry.note)}</textarea>
      </details></div><div class="js-controls"><div>${controls}<button class="js-del" aria-label="Сбросить оценку ${esc(r.id)}" title="Сбросить оценку"${disabled}>×</button></div><output></output></div></article>`;
        })
        .join('');
    if ($('jsClear'))
      $('jsClear').onclick = () => {
        resetView();
        renderRows();
      };
    for (const n of qs('.js-row')) {
      const r = list[Number(n.dataset.index)];
      function paint() {
        const result = score(r);
        n.dataset.result = result.error ? 'error' : result.score == null ? 'pending' : 'done';
        n.querySelector('output').textContent =
          result.error ||
          (result.score == null ? (state.locked ? 'Без оценки' : 'Предпросмотр') : fmt(result.score) + ' б.');
        for (const b of qs('[data-value]', n))
          b.setAttribute('aria-pressed', String(result.score === Number(b.dataset.value)));
        n.querySelector('summary').textContent = item(r).note ? 'Методика · есть заметка' : 'Методика и заметка';
      }
      function change(patch) {
        if (!state.locked) return;
        work().entries[r.id] = { ...item(r), ...patch };
        dirty = true;
        paint();
        refresh();
        save();
        message();
      }
      const input = n.querySelector('[data-value-input]');
      for (const b of qs('[data-value]', n))
        b.onclick = () => {
          if (input) input.value = b.dataset.value;
          change({ value: b.dataset.value });
        };
      if (input) input.oninput = () => change({ value: input.value });
      const selects = qs('[data-mark]', n);
      selects.forEach(
        (node) =>
          (node.onchange = () => change({ marks: selects.map((x) => (x.value === '' ? null : Number(x.value))) }))
      );
      const notes = n.querySelector('textarea');
      notes.oninput = () => change({ note: notes.value });
      n.querySelector('.js-del').onclick = () => {
        selects.forEach((x) => (x.value = ''));
        if (input) input.value = '';
        change({ value: '', marks: [null, null, null] });
      };
      paint();
    }
    refresh();
  }
  async function download(blank) {
    const scope = $('jsScope').value === 'sub' ? state.sub : '';
    const list = scope ? part() : rows();
    const bad = list.find((r) => score(r).error);
    if (!blank && bad) {
      reveal(bad);
      return message(bad.id + ' · ' + score(bad).error, true);
    }
    if (!blank && !state.locked) return;
    const at = state.at,
      code = work().code.trim();
    const teams = new Set(rows().map((r) => JSON.stringify(state.groups[r.sub] || ['', '', '', ''])));
    const data = {
      ...state.scheme,
      code,
      version: state.version + (state.locked ? ' · ' + new Date(state.lockTime).toLocaleString('ru-RU') : ''),
      stage: state.stage,
      date: state.date,
      locked: state.locked,
      blank,
      scope,
      experts: scope || teams.size === 1 ? group() : [],
      groups: state.groups,
      evidence: blank
        ? []
        : [
            ...meta.map((name, i) => ({ name, value: work().metrology?.[i], unit: '' })).filter((x) => x.value),
            ...work().evidence,
          ],
      rows: list.map((r) => ({
        ...r,
        score: blank ? null : score(r).score,
        marks: blank ? [null, null, null] : item(r).marks || [null, null, null],
        note: blank ? '' : item(r).note || '',
      })),
    };
    const filename =
      ['Reverse-Lab', code, scope, blank ? 'blank' : 'sheet']
        .filter(Boolean)
        .join('-')
        .replace(/[^\p{L}\d.-]/gu, '_') + '.xlsx';
    const btn = $(blank ? 'jsBlank' : 'jsExport');
    btn.disabled = true;
    try {
      const bytes = await exportJurySheet(data);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      );
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      if (!blank && !scope && at === state.at && state.works.length === 1) dirty = false;
      message(
        blank
          ? 'Пустой бланк подготовлен.'
          : 'Excel · ' + code + ' · оценено ' + done(list) + ' из ' + list.length + '.'
      );
    } catch (err) {
      message('Не удалось создать Excel. ' + err.message, true);
    } finally {
      btn.disabled = false;
    }
  }
  function open() {
    if (!modal.firstChild) init();
    closeNavigation();
    render();
    modal.showModal();
    document.body.classList.add('js-open');
    $('jsBody').scrollTop = 0;
    if (!state.locked && !matchMedia('(pointer:coarse)').matches) $('jsCode').focus({ preventScroll: true });
  }
  modal.addEventListener('close', () => document.body.classList.remove('js-open'));
  document.querySelectorAll('[data-sheet]').forEach((b) => (b.onclick = open));
  if (new URLSearchParams(location.search).get('start') === 'sheet') open();
}


if (getComputedStyle(document.documentElement).getPropertyValue('--rl-ui-build').trim() !== '220') {
  window.dispatchEvent(new Event('reverse-lab-load-error'));
} else if (!window.crypto || !window.crypto.subtle || !window.crypto.subtle.digest) {
  window.dispatchEvent(new Event('reverse-lab-no-crypto'));
} else {
let desk;
// Chromium can discard a decimal comma during keyboard input in type=number,
// silently turning 0,05 into 005. Keep the text until it passes a strict parse.
function decimalValue(field) {
  const raw = String(field.value).trim().replace(',', '.');
  if (!/^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i.test(raw)) return NaN;
  const value = Number(raw);
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(raw.split(/e/i)[0]))) return NaN;
  return value;
}
const el = (id) => document.getElementById(id);
const formatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const fmt = (x) =>
  x == null
    ? '—'
    : x !== 0 && Math.abs(x) < 0.0001
      ? x.toExponential(3).replace('.', ',')
      : formatter.format(x);
const percent = (x) => fmt(Math.round(x * 10000) / 100) + ' %';
const preciseDistance = (x) => (x > 0 && x < 0.0001 ? '<0,0001' : fmt(x));

const fmtResidual = (n) => (n > 0 && n < 0.0001 ? '<0,0001' : fmt(n));
const bytes = (n) => (n < 1024 ? n + ' Б' : n < 1048576 ? fmt(n / 1024) + ' КБ' : fmt(n / 1048576) + ' МБ');
const fileIds = ['scan', 'mesh', 'ref'];
const initialText = { scan: 'Выбрать работу', mesh: 'Выбрать эталон', ref: 'Выбрать точки' };
const selectIds = ['scale', 'meshScale', 'refScale', 'tol', 'radius', 'aligned'];
const planes = { XY: [0, 1], XZ: [0, 2], YZ: [1, 2] };
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
let worker = null,
  report = null,
  generation = 0,
  scanPlane = 'XY',
  covPlane = 'XY';
let criteriaDraft = [],
  criteriaFrozen = null,
  criteriaSeq = 0,
  criteriaRunSeq = 0,
  criteriaPending = 0,
  criteriaId = 0;
let lastInput = null,
  expertWorker = null,
  expertSerial = 0,
  expertMode = 'auto',
  expertPicks = [],
  expertLabels = [],
  expertReport = null,
  orbitProjection = null;
let expertPage = 1,
  expertFilter = 'all',
  expertPointUid = 0;
let builtIn = {},
  exampleReady = false,
  orbitYaw = 0.62,
  orbitPitch = -0.38,
  orbitLayer = 'both',
  orbitDrag = null;
const selected = (id) => el(id).files?.[0] ?? builtIn[id];
function clearExample() {
  batchReviewFile = null;
  el('icp').checked = false;
  markExample(null);
  builtIn = {};
  exampleReady = false;
  document.querySelector('.main').classList.remove('example-ready');
  el('exampleBanner').hidden = true;
}
function drawOrbit() {
  if (!report) return;

  const canvas = el('orbitPlot');
  if (typeof matchMedia === 'function') {
    const mobile = matchMedia('(max-width:620px)').matches;
    const cw = mobile ? 600 : 820,
      ch = mobile ? 450 : 360;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
  }
  const ctx = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height,
    mesh = report.mesh_preview ?? [],
    pts = report.preview,
    hasMesh = mesh.length > 0;
  el('orbitCard').hidden = !pts.length && !hasMesh;
  if (!pts.length && !hasMesh) return;
  if (report.cad_only) orbitLayer = 'cad';
  else if (!hasMesh && orbitLayer === 'cad') orbitLayer = 'scan';
  for (const b of document.querySelectorAll('[data-layer]')) {
    b.disabled = report.cad_only ? b.dataset.layer !== 'cad' : b.dataset.layer === 'cad' && !hasMesh;
    b.setAttribute('aria-pressed', String(b.dataset.layer === orbitLayer));
  }
  const mn = [...report.minimum],
    mx = [...report.maximum];
  for (const t of mesh)
    for (let i = 0; i < 9; i++) {
      let k = i % 3;
      mn[k] = Math.min(mn[k], t[i]);
      mx[k] = Math.max(mx[k], t[i]);
    }
  const center = mn.map((q, i) => (q + mx[i]) / 2),
    extent = Math.max(1e-12, Math.hypot(...mx.map((q, i) => q - mn[i]))),
    k = (Math.min(w, h) * 0.82) / extent;
  const cy = Math.cos(orbitYaw),
    sy = Math.sin(orbitYaw),
    cp = Math.cos(orbitPitch),
    sp = Math.sin(orbitPitch);
  const project = (p) => {
    let x = p[0] - center[0],
      y = p[1] - center[1],
      z = p[2] - center[2];
    let a = cy * x - sy * y,
      b = sy * x + cy * y;
    return [w / 2 + k * a, h / 2 - k * (cp * z - sp * b), cp * b + sp * z];
  };
  orbitProjection = {
    project,
    mesh,
    projected: mesh.map((t) => [project(t.slice(0, 3)), project(t.slice(3, 6)), project(t.slice(6, 9))]),
  };
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#f3f6fa';
  ctx.fillRect(0, 0, w, h);
  if (hasMesh && orbitLayer !== 'scan') {
    let tris = orbitProjection.projected.slice();
    tris.sort((a, b) => a.reduce((v, p) => v + p[2], 0) - b.reduce((v, p) => v + p[2], 0));
    for (let t of tris) {
      ctx.beginPath();
      ctx.moveTo(t[0][0], t[0][1]);
      ctx.lineTo(t[1][0], t[1][1]);
      ctx.lineTo(t[2][0], t[2][1]);
      ctx.lineTo(t[0][0], t[0][1]);
      if (ctx.fill) {
        ctx.fillStyle = orbitLayer === 'cad' ? '#9aaec3' : '#d6e0e9';
        ctx.fill();
      }
      ctx.strokeStyle = orbitLayer === 'cad' ? '#788da3' : '#a2b3c4';
      ctx.lineWidth = 0.4;
      ctx.stroke();
    }
  }
  if (orbitLayer !== 'cad') {
    const p = pts.map((q) => ({ v: project(q), d: q[3] })).sort((a, b) => a.v[2] - b.v[2]);
    for (const q of p) {
      ctx.fillStyle = q.d == null ? '#2869a8' : q.d <= report.comparison.threshold_mm ? '#108978' : '#ce4140';
      ctx.fillRect(q.v[0] - 1.4, q.v[1] - 1.4, 2.8, 2.8);
    }
  }
  if (el('showExpertMarkers').checked && (expertPicks.length || expertReport?.rows?.length)) {
    const marks =
      expertMode === 'manual'
        ? expertPicks.map((p, i) => ({ xyz: p.xyz, status: expertReport?.rows?.[i]?.status, id: i + 1 }))
        : expertReport.rows;
    for (const m of marks) {
      let q = project(m.xyz);
      ctx.strokeStyle =
        m.status === 'missing'
          ? '#d08b07'
          : m.status === 'observed'
            ? '#245ab4'
            : m.status === 'boundary'
              ? '#8a4bb8'
              : '#64748b';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(q[0] - 3, q[1] - 3, 6, 6);
      if (expertMode === 'manual') {
        ctx.fillStyle = '#203856';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(String(m.id), q[0] + 5, q[1] - 5);
      }
    }
  }
  if (report.scan_representation === 'stl_sampled_surface') {
    text(
      'orbitLegend',
      fmt(pts.length) +
        ' отображаемых выборочных точек STL и ' +
        fmt(mesh.length) +
        ' граней эталона. ' +
        (report.comparison ? 'Цвет — расстояние от выборки исходной сетки к эталону. ' : '') +
        'Это точки поверхности, а не измерения.'
    );
    return;
  }
  if (report.cad_only) {
    text(
      'orbitLegend',
      fmt(mesh.length) +
        ' граней для визуализации. Нет скана: серые маркеры только назначены, не проверены. Вращайте CAD.'
    );
    return;
  }
  text(
    'orbitLegend',
    fmt(pts.length) +
      ' точек и ' +
      fmt(mesh.length) +
      ' граней для визуализации. ' +
      (report.comparison
        ? 'Зелёный ≤ ' + fmt(report.comparison.threshold_mm) + ' мм; красный — вне порога. '
        : '') +
      ' Контуры контрольных точек: синий — найдена, янтарный — нет, фиолетовый — граница, серый — не проверена. Метрики по всем загруженным точкам. Вращайте модель.'
  );
}
function orbitMove(y, p) {
  orbitYaw += y;
  orbitPitch = Math.max(-1.5, Math.min(1.5, orbitPitch + p));
  drawOrbit();
}

const text = (id, value) => {
  el(id).textContent = value;
};
function state(msg = '', kind = '') {
  el('status').className = 'status' + (kind ? ' ' + kind : '');
  text('status', msg);
  desk?.status(kind);
}
function currentStep(step) {
  if (desk) return desk.sync();
  for (const a of document.querySelectorAll('[data-step]')) {
    if (a.dataset.step === step) a.setAttribute('aria-current', 'step');
    else a.removeAttribute('aria-current');
    a.dataset.complete = String(
      (a.dataset.step === 'files' && !!(selected('scan') || selected('mesh'))) ||
        (a.dataset.step === 'settings' && !!report)
    );
    if (a.dataset.step === 'results') a.setAttribute('aria-disabled', String(!report));
  }
}
function metric(label, value, emphasis) {
  let card = document.createElement('div'),
    b = document.createElement('b'),
    s = document.createElement('span');
  card.className = 'metric';
  if (emphasis) card.dataset.emphasis = emphasis;
  b.textContent = value;
  s.textContent = label;
  card.append(b, s);
  return card;
}
function metrics(id, values) {
  el(id).replaceChildren(...values.map((v) => metric(...v)));
}
function setActivePlane(kind, p) {
  const key = kind === 'scan' ? 'plane' : 'covPlane';
  for (const b of document.querySelectorAll(kind === 'scan' ? '[data-plane]' : '[data-cov-plane]'))
    b.setAttribute('aria-pressed', String(b.dataset[key] === p));
}
const safeAxis = (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? Math.max(0, y - x) : 0);
function draw(canvas, points, min, max, plane, color) {
  const [a, b] = planes[plane],
    ctx = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#fbfcfe';
  ctx.fillRect(0, 0, w, h);
  // Use one physical scale for both axes; a line or point stays centered.
  const left = 50,
    right = 18,
    top = 18,
    bottom = 37,
    ww = w - left - right,
    hh = h - top - bottom,
    dx = safeAxis(min[a], max[a]),
    dy = safeAxis(min[b], max[b]);
  const k = Math.min(ww / Math.max(dx, 1e-12), hh / Math.max(dy, 1e-12)),
    rx = left + (ww - dx * k) / 2,
    ry = top + (hh - dy * k) / 2;
  ctx.strokeStyle = '#e3eaf3';
  ctx.lineWidth = 1;
  for (let j = 0; j <= 4; j++) {
    let x = left + (j * ww) / 4,
      y = top + (j * hh) / 4;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + hh);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + ww, y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#becbdc';
  ctx.strokeRect(left, top, ww, hh);
  ctx.fillStyle = '#65768b';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(plane[0] + ' ' + fmt(min[a]), left, h - 14);
  ctx.textAlign = 'right';
  ctx.fillText(fmt(max[a]), left + ww, h - 14);
  ctx.textAlign = 'left';
  ctx.fillText(plane[1], 8, top + 11);
  ctx.fillText(fmt(max[b]), 8, top + 25);
  ctx.fillText(fmt(min[b]), 8, top + hh);
  for (const p of points) {
    ctx.fillStyle = color(p);
    let x = rx + (p[a] - min[a]) * k,
      y = ry + (max[b] - p[b]) * k;
    ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
  }
}
function drawScan() {
  if (!report) return;
  let r = report,
    c = r.comparison;
  draw(el('plot'), r.preview, r.minimum, r.maximum, scanPlane, (p) =>
    p[3] == null ? '#4374b5' : p[3] <= c.threshold_mm ? '#108978' : '#c53c3a'
  );
  text(
    'plotLegend',
    scanPlane +
      ' · Точек для экрана: ' +
      fmt(r.preview.length) +
      (r.scan_representation === 'stl_sampled_surface'
        ? '. Метрики по выборке поверхности, не по измерениям. '
        : '. Метрики по всем точкам. ') +
      (c ? 'Зелёный: в пороге; красный: вне порога.' : 'Синий: точки скана.')
  );
  setActivePlane('scan', scanPlane);
}
function drawCoverage() {
  const c = report?.site_coverage;
  if (!c || c.unique_sites == null) return;
  draw(el('coveragePlot'), c.preview, c.minimum, c.maximum, covPlane, (p) =>
    p[3] === 'observed' ? '#108978' : p[3] === 'boundary' ? '#d1901a' : '#c53c3a'
  );
  text(
    'coverageLegend',
    covPlane +
      ' · Зелёный: найдены; красный: нет близкой точки; оранжевый: граница. ' +
      'Точек на экране: ' +
      fmt(c.preview.length) +
      '.'
  );
  setActivePlane('coverage', covPlane);
}
function renderCoverage(cov) {
  el('coveragePanel').hidden = !cov;
  el('coverageMetrics').replaceChildren();
  text('coverageLegend', '');
  if (!cov) return;
  if (cov.unique_sites == null) {
    text('coverageText', 'Недостаточно данных: ' + cov.reason + '. Частичный результат не используется.');
    el('coveragePlot').hidden = true;
    return;
  }
  el('coveragePlot').hidden = false;
  metrics('coverageMetrics', [
    ['Уникальные точки', fmt(cov.unique_sites)],
    ['Наблюдаемые', fmt(cov.detected)],
    ['Не найдены', fmt(cov.missing), cov.missing ? 'red' : undefined],
    ['На границе', fmt(cov.borderline)],
    [
      'Доля наблюдаемых',
      cov.fraction == null
        ? fmt(cov.interval[0] * 100) + '–' + fmt(cov.interval[1] * 100) + '%'
        : fmt(cov.fraction * 100) + '%',
    ],
  ]);
  text(
    'coverageText',
    'Радиус: ' +
      fmt(cov.threshold_mm) +
      ' мм. ' +
      (cov.status === 'UNKNOWN'
        ? 'У границы порога есть численно неопределённые точки; указана диагностическая вилка.'
        : 'Все заданные точки классифицированы.') +
      (cov.duplicate_sites ? ' Повторы эталона исключены: ' + fmt(cov.duplicate_sites) + '.' : '')
  );
  drawCoverage();
}
function renderInsight(r) {
  const root = el('insight');
  root.replaceChildren();
  let items = [];
  function bar(label, value, fraction, note, kind) {
    const card = document.createElement('div'),
      head = document.createElement('div'),
      l = document.createElement('span'),
      v = document.createElement('strong'),
      meter = document.createElement('div'),
      fill = document.createElement('span'),
      foot = document.createElement('div');
    card.className = 'insight-item';
    card.dataset.kind = kind;
    head.className = 'insight-head';
    l.textContent = label;
    if (r.scan_representation === 'stl_sampled_surface' && desk) {
      const hint = document.createElement('small');
      hint.textContent = 'Точек в допуске';
      l.append(hint);
    }
    v.textContent = value;
    head.append(l, v);
    meter.className = 'meter';
    meter.setAttribute('aria-hidden', 'true');
    fill.style.width = Math.max(0, Math.min(100, fraction * 100)) + '%';
    meter.append(fill);
    foot.className = 'insight-foot';
    foot.textContent = note;
    card.append(head, meter, foot);
    return card;
  }
  const c = r.comparison,
    cv = r.site_coverage,
    reverse = r.surface_comparison?.reference_to_source;
  if (r.scan_representation === 'stl_sampled_surface') {
    for (const [label, metrics, kind] of [
      ['Работа → CAD', c, 'distance'],
      ['CAD → работа', reverse, 'reverse'],
    ]) {
      if (!metrics) continue;
      const foot =
        'RMS ' +
        preciseDistance(metrics.rms) +
        ' · P95 ' +
        preciseDistance(metrics.p95) +
        ' · Макс. ' +
        preciseDistance(metrics.max) +
        ' мм';
      const item = bar(label, percent(metrics.within), metrics.within, foot, kind);
      item.setAttribute(
        'aria-label',
        label + '. В допуске по выборке ' + percent(metrics.within) + '. ' + foot
      );
      items.push(item);
    }
    root.hidden = !items.length;
    root.classList.toggle('one', items.length === 1);
    root.replaceChildren(...items);
    return;
  }
  if (c)
    items.push(
      bar(
        'Точки в пределах порога',
        percent(c.within),
        c.within,
        'Скан → STL · порог ' + fmt(c.threshold_mm) + ' мм',
        'distance'
      )
    );
  if (cv && cv.unique_sites != null)
    items.push(
      bar(
        'Наблюдаемость загруженного эталона',
        cv.fraction == null
          ? fmt(cv.interval[0] * 100) + '–' + fmt(cv.interval[1] * 100) + '%'
          : percent(cv.fraction),
        cv.interval[0],
        fmt(cv.detected) + ' из ' + fmt(cv.unique_sites) + ' · ' + fmt(cv.missing) + ' не найдены',
        'coverage'
      )
    );
  root.hidden = !items.length;
  root.classList.toggle('one', items.length === 1);
  root.replaceChildren(...items);
  if (c && cv?.unique_sites != null && cv.missing > 0) {
    const note = document.createElement('div');
    note.className = 'insight-note';
    note.textContent =
      'За пределами радиуса поиска остались ' +
      fmt(cv.missing) +
      ' из ' +
      fmt(cv.unique_sites) +
      ' контрольных точек. ';
    const a = document.createElement('a');
    a.href = '#coveragePanel';
    a.textContent = 'Открыть карту';
    note.append(a);
    root.append(note);
  }
}
function renderRegistration(reg) {
  el('registrationPanel').hidden = !reg;
  if (!reg) return;
  const ok = reg.status === 'OK',
    s = el('regStatus');
  const icp = reg.method === 'rigid_icp';
  text('regTitle', icp ? 'Автосовмещение ICP' : 'Совмещение по реперам');
  text('regDetail', icp ? 'Преобразование и параметры расчёта' : 'Остатки отдельных реперов');
  if (icp) {
    s.className = ok ? 'reg-ok' : 'uncertain';
    s.textContent = ok ? 'Проверьте ориентацию' : 'Сравнение остановлено';
    metrics('regMetrics', [
      ['RMS до', fmtResidual(reg.before_rms_mm) + ' мм'],
      ['RMS после', fmtResidual(reg.after_rms_mm) + ' мм'],
      ['Итераций', fmt(reg.iterations)],
      [
        'В пределах ' + fmt(reg.capture_mm) + ' мм',
        Number.isFinite(reg.inlier_fraction) ? percent(reg.inlier_fraction) : '—',
      ],
    ]);
    text(
      'regInterpret',
      [reg.reason, 'RMS по отложенным точкам. Для симметричных деталей проверьте положение отверстий и баз.']
        .filter(Boolean)
        .join(' ')
    );
    text('regResid', JSON.stringify(reg, null, 2));
    return;
  }
  s.textContent = ok ? 'В пределах порога' : reg.status === 'FAIL' ? 'Вне порога' : 'На границе порога';
  s.className = ok ? 'reg-ok' : 'uncertain';
  metrics('regMetrics', [
    ['Расчётных реперов', fmt(reg.fit.count)],
    ['Проверочных реперов', fmt(reg.check.count)],
    ['RMS расчёта', fmtResidual(reg.fit.rms) + ' мм'],
    ['Максимум проверки', fmtResidual(reg.check.max) + ' мм'],
  ]);
  text(
    'regInterpret',
    ok
      ? 'Жёсткое преобразование выполнено. Остатки расчётных и проверочных реперов в заданном пороге ' +
          fmt(reg.threshold_mm) +
          ' мм. Это не метрологическая аттестация; независимость соответствий не подтверждена.'
      : 'Совмещение не подтверждено по заданным точкам, сравнение со STL и эталонными точками не выполнялось. Порог ' +
          fmt(reg.threshold_mm) +
          ' мм. Показана исходная геометрия скана.'
  );
  text(
    'regResid',
    reg.fit.values
      .map((r) => 'fit · ' + r.id + ': ' + fmt(r.mm) + ' мм')
      .concat(reg.check.values.map((r) => 'check · ' + r.id + ': ' + fmt(r.mm) + ' мм'))
      .join('\n')
  );
}
function renderTopology(r) {
  const t = r.mesh_topology;
  el('topologyPanel').hidden = !t;
  if (!t) return;
  metrics('topologyMetrics', [
    ['Граней сетки', fmt(t.triangles)],
    ['Повторных граней', fmt(t.duplicate_faces)],
    ['Вырожденных граней', fmt(t.degenerate_faces)],
    ['Открытых ребер', fmt(t.boundary_edges)],
    ['Неманифолдных ребер', fmt(t.nonmanifold_edges)],
    ['Конфликтов ориентации', fmt(t.orientation_conflicts)],
    ['Неманифолдных вершин', fmt(t.nonmanifold_vertices)],
    ['Компонентов по ребрам / вершинам', fmt(t.edge_components) + ' / ' + fmt(t.vertex_components)],
  ]);
  text(
    'topologyStatus',
    t.closed_oriented_edge_and_link_conditions
      ? 'Проверенные локальные условия замкнутости и ориентации соблюдены.'
      : 'Обнаружены отклонения от условий замкнутой ориентированной сетки.'
  );
  text(
    'topologyNote',
    'Диагностика эталонной сетки, не работа участника. Точное совпадение исходных координат, без ремонта; при подсчете ребер исключены повторные и вырожденные грани. Самопересечения и валидность твердого тела не проверены.' +
      (r.mesh_invalid_for_distance
        ? ' ' +
          fmt(r.mesh_invalid_for_distance) +
          ' граней непригодны для расчета расстояний; назначение точек заблокировано.'
        : '')
  );
  text('topologyEvidence', JSON.stringify(t.examples_raw_coordinates, null, 2));
}
function renderSourceSurface(r) {
  const x = r.surface_comparison;
  el('sourceSurfacePanel').hidden = !x;
  if (!x) return;
  const t = r.source_topology,
    back = x.reference_to_source;
  metrics('sourceSurfaceMetrics', [
    ['Граней работы', fmt(t.triangles)],
    ['Открытых ребер', fmt(t.boundary_edges)],
    ['Неманифолдных ребер / вершин', fmt(t.nonmanifold_edges) + ' / ' + fmt(t.nonmanifold_vertices)],
    ['Конфликтов ориентации', fmt(t.orientation_conflicts)],
    [
      'Граней с выборочными точками',
      fmt(x.source_sampling.sampled_facets) + ' / ' + fmt(x.source_sampling.total_facets),
    ],
  ]);
  metrics(
    'reverseMetrics',
    back
      ? [
          ['RMS', fmt(back.rms) + ' мм'],
          ['P95', fmt(back.p95) + ' мм'],
          ['Максимум выборки', fmt(back.max) + ' мм'],
          ['В допуске по выборке', fmt(back.within * 100) + '%'],
        ]
      : []
  );
  el('reverseTitle').hidden = !back;
  text(
    'sourceSurfaceNote',
    (x.control_sites
      ? 'Проверены заданные точки. Проверка не охватывает участок целиком. '
      : 'Критические участки отдельно не проверены. ') +
      ' Даже 100% выборки не исключают небольшую пропущенную деталь. Точное совпадение исходных координат, без ремонта. Сеточные выборки не доказывают видимость при сканировании, точное расстояние Хаусдорфа, валидность твердого тела или физическую точность. ' +
      (r.source?.reference_sites_status === 'NOT_EVALUATED_FOR_MESH'
        ? 'Загруженные контрольные точки не оцениваются для сетки STL.'
        : '')
  );
}
function render(r, name) {
  r.input_label = name;
  r.software = { name: 'Reverse Lab', version: '0.22' };
  r.generated_at = new Date().toISOString();
  if (
    selected('scan')?.name === 'tab-panel.stl' &&
    builtIn.scan === selected('scan') &&
    builtIn.mesh === selected('mesh') &&
    r.source &&
    !r.cad_only &&
    lastInput?.scan
  ) {
    r.source.type = 'synthetic_tab_example';
    el('fixtureInfo').hidden = false;
    text(
      'fixtureName',
      'На работе нет выступа высотой 1 мм. Обе выборки пропустили его. Проверьте точку №1 на вершине.'
    );
  } else if (lastInput?.surfaceDemo) {
    el('fixtureInfo').hidden = false;
    text('fixtureName', 'Половина плоскости отсутствует. Сравните результаты в двух направлениях.');
  }

  if (r.cad_only) {
    renderCAD(r, name);
    return;
  }
  const surface = r.scan_representation === 'stl_sampled_surface';
  el('scanPlotCard').hidden = false;
  text('orbitTitle', surface ? '3D · Выборка и эталон' : '3D · Скан и CAD');
  text('scanPlotTitle', surface ? 'Проекция выборки' : 'Проекция скана');
  text(
    'resultHeading',
    surface
      ? r.comparison
        ? r.cad || r.work_cad
          ? 'Сравнение моделей'
          : 'Сравнение двух STL'
        : r.work_cad
          ? 'Диагностика STEP'
          : 'Диагностика STL'
      : 'Проверка скана'
  );
  text('resultEyebrow', '03 · Отчёт');
  report = r;
  document.querySelector('.main').classList.add('has-result');
  scanPlane = 'XY';
  covPlane = 'XY';
  text('name', name);
  el('results').hidden = false;
  desk?.displayResult();
  let data = [
    [surface ? 'Точек выборки' : 'Точек', fmt(surface ? r.sample_count : r.point_count)],
    [
      surface ? 'Треугольников работы' : 'Дубликатов',
      fmt(surface ? r.source_topology.triangles : r.duplicate_count),
    ],
    ['Габарит X', fmt(r.span[0]) + ' ' + r.units],
    ['Габарит Y / Z', fmt(r.span[1]) + ' / ' + fmt(r.span[2]) + ' ' + r.units],
  ];
  if (r.comparison) {
    let c = r.comparison;
    data.push(
      ['RMS', fmt(c.rms) + ' мм'],
      ['P95', fmt(c.p95) + ' мм'],
      [surface ? 'Максимум выборки' : 'Максимум', fmt(c.max) + ' мм'],
      [surface ? 'В допуске по выборке' : 'В пороге', fmt(c.within * 100) + '%']
    );
  }
  renderRegistration(r.registration);
  renderTopology(r);
  renderSourceSurface(r);
  renderInsight(r);
  metrics('metrics', data);
  arrangeResult(r);
  resetExpert(r);
  orbitYaw = 0.62;
  orbitPitch = -0.38;
  orbitLayer = 'both';
  drawOrbit();
  drawScan();
  text(
    'interpret',
    surface
      ? (r.source?.geometry_comparison_blocked
          ? 'Совмещение не подтверждено; сравнение не выполнялось.'
          : r.comparison
            ? 'Две направленные выборки по поверхности сетки. Большая обратная ошибка может выявить геометрический пропуск, даже если исходная сетка близка к эталону. Ни один показатель не представляет наблюдаемость физического скана.'
            : 'Диагностика сетки работы без эталона. Для сравнения загрузите вторую поверхность.') +
          ' Сеточные данные не оцениваются по критериям измеренного облака.'
      : r.source?.dataset === 'GigaBot N46 v1'
        ? 'Суммарные отклонения измеренных точек от CAD после опубликованного оценочного совмещения. ' +
          (r.source.reference_independence?.startsWith('CAD triangle centroids')
            ? 'Контрольные точки — центры граней CAD, не независимый эталон и не процент всей поверхности.'
            : 'Наблюдаемость относится к выбранному контрольному набору, не ко всей площади поверхности.')
        : r.source?.geometry_comparison_blocked
          ? 'Сравнение остановлено. Совмещение не подтверждено. Диагностические сведения относятся к исходному скану.'
          : r.comparison
            ? 'Односторонние расстояния до CAD. Это диагностический показатель, не метрологически сертифицированный результат. Пропуски проверяются отдельно по эталонным точкам.'
            : 'Проверены структура и координаты скана. Без поверхности сравнения нельзя оценить отклонения от CAD.'
  );
  const c = r.comparison;
  text(
    'detail',
    'Диапазон координат: ' +
      r.minimum.map(fmt).join(' / ') +
      ' … ' +
      r.maximum.map(fmt).join(' / ') +
      ' (' +
      r.units +
      '). ' +
      (surface
        ? 'Площадь сетки работы: ' +
          fmt(r.surface_comparison.source_sampling.area_mm2) +
          ' мм²; ' +
          fmt(r.sample_count) +
          ' детерминированных точек. '
        : r.duplicate_count == null
          ? 'Дубликаты не вычислены из-за объема данных. '
          : '') +
      (c
        ? 'BVH: ' +
          fmt(c.evaluated_pairs) +
          ' из ' +
          fmt(c.possible_pairs) +
          ' возможных пар; ' +
          fmt(c.node_visits) +
          ' посещений узлов. ' +
          (surface
            ? 'Показатели только по явно заданной выборке.'
            : 'Без скрытой выборки или частичного результата.')
        : '')
  );
  const provenance = {
    schema: r.schema,
    source: r.source,
    units: r.units,
    comparison: r.comparison
      ? {
          method: c.method,
          threshold_mm: c.threshold_mm,
          evaluated_pairs: c.evaluated_pairs,
          possible_pairs: c.possible_pairs,
          numerical_certification: c.numerical_certification,
        }
      : null,
    registration: r.registration ?? null,
    mesh_topology: r.mesh_topology ?? null,
    source_topology: r.source_topology ?? null,
    surface_comparison: surfaceMetadata(r.surface_comparison),
    physical_accuracy: r.physical_accuracy,
    competence: r.competence,
  };
  text('provenance', JSON.stringify(provenance, null, 2));
  renderCoverage(r.site_coverage);
  renderCriteriaOutcome();
  if (desk && r.source?.geometry_comparison_blocked)
    state(
      'Сравнение остановлено. Совмещение не подтверждено. Показана диагностика исходной геометрии.',
      'warn'
    );
  else state('Анализ завершён.', r.source?.geometry_comparison_blocked ? 'warn' : 'done');
  currentStep('results');
  desk?.summary();
  if (!surface && r.comparison && r.point_count <= 100000 && lastInput) runExpert();
}
function renderCAD(r, name) {
  report = r;
  document.querySelector('.main').classList.add('has-result');
  text('name', name);
  el('results').hidden = false;
  desk?.displayResult();
  el('scanPlotCard').hidden = true;
  text('orbitTitle', '3D · Подготовка эталона');
  text('resultHeading', 'Подготовка задания');
  text('resultEyebrow', 'ЭТАЛОН · БЕЗ СКАНА');
  renderRegistration(null);
  renderTopology(r);
  renderSourceSurface(r);
  renderCoverage(null);
  el('insight').hidden = true;
  el('criteriaOutcome').hidden = true;
  metrics('metrics', [
    ['Треугольников', fmt(r.mesh_triangles)],
    ['Габарит X', fmt(r.span[0]) + ' мм'],
    ['Габарит Y / Z', fmt(r.span[1]) + ' / ' + fmt(r.span[2]) + ' мм'],
    ['Измерения', 'Не выполнены'],
  ]);
  arrangeResult(r);
  resetExpert(r);
  orbitYaw = 0.62;
  orbitPitch = -0.38;
  orbitLayer = 'cad';
  drawOrbit();
  text(
    'interpret',
    'Эталон CAD открыт без анализа скана участника. Назначьте контрольные точки и зафиксируйте критерии до проверки. Баллы и наблюдаемость не рассчитываются.'
  );
  text(
    'detail',
    'Диапазон CAD: ' +
      r.minimum.map(fmt).join(' / ') +
      ' … ' +
      r.maximum.map(fmt).join(' / ') +
      ' мм. SHA-256 CAD: ' +
      r.source.mesh_sha256
  );
  text(
    'provenance',
    JSON.stringify(
      {
        schema: r.schema,
        source: r.source,
        mesh_topology: r.mesh_topology,
        physical_accuracy: r.physical_accuracy,
        competence: r.competence,
      },
      null,
      2
    )
  );
  state(
    r.mesh_invalid_for_distance
      ? 'Эталон открыт: требуется исправить дефекты сетки.'
      : 'Эталон открыт. Назначьте точки.',
    r.mesh_invalid_for_distance ? 'warn' : 'done'
  );
  currentStep('results');
  desk?.summary();
  runExpert();
}
function stop() {
  generation++;
  if (worker) worker.terminate();
  worker = null;
  el('run').disabled = false;
  el('cadOnly').disabled = false;
  el('cancel').disabled = true;
}
function busy(msg) {
  state(msg, 'busy');
  el('run').disabled = true;
  el('cadOnly').disabled = true;
  el('cancel').disabled = false;
}
function clearReport() {
  desk?.beforeReset();
  el('fixtureInfo').hidden = true;
  el('returnBatch').hidden = true;
  el('quickJury').hidden = true;
  el('judgeJump').hidden = true;

  if (typeof renderInspection === 'function') renderInspection(null);
  if (typeof renderDistribution === 'function') renderDistribution(null);
  if (typeof renderFeatureCheck === 'function') renderFeatureCheck(null);
  resetReview();
  el('controlSummary').hidden = true;
  el('geometryDetails').open = false;
  el('criteriaOutcome').hidden = true;
  cancelExpert();
  lastInput = null;
  expertPicks = [];
  expertLabels = [];
  expertReport = null;
  report = null;
  document.querySelector('.main').classList.remove('has-result');
  el('results').hidden = true;
  el('coveragePanel').hidden = true;
  el('registrationPanel').hidden = true;
  el('topologyPanel').hidden = true;
  el('sourceSurfacePanel').hidden = true;
  desk?.sync();
}
function createAnalysisWorker() {
  // Start from the exact code shipped in this build. If the browser disallows
  // blob workers, try the same-origin script before using local fallbacks.
  const path = './worker.js?v=220';
  if (typeof workerSource === 'undefined') return new Worker(path);
  const external = typeof embeddedFiles === 'undefined' && location.protocol !== 'file:';
  let active,
    timer,
    objectURL,
    ready = false,
    closed = false,
    remote = false;
  const waiting = [];
  function release() {
    clearTimeout(timer);
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = null;
  }
  function stopCurrent() {
    release();
    active?.terminate();
    active = null;
  }
  const proxy = {
    terminate() {
      closed = true;
      waiting.length = 0;
      stopCurrent();
    },
    postMessage(data) {
      if (closed) return;
      if (!ready) waiting.push(data);
      else active.postMessage(data);
    },
  };
  function fail() {
    if (closed) return;
    stopCurrent();
    if (!remote && external && !ready) {
      try {
        start(true);
        return;
      } catch {
        stopCurrent();
      }
    }
    proxy.terminate();
    proxy.onerror?.(new Event('error', { cancelable: true }));
  }
  function start(useScript) {
    remote = useScript;
    if (!remote) objectURL = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    const current = (active = new Worker(remote ? path : objectURL));
    current.onerror = current.onmessageerror = (event) => {
      event.preventDefault();
      if (current === active) fail();
    };
    current.onmessage = (event) => {
      if (current !== active || closed) return;
      if (!ready) {
        if (!event.data?.ready) return fail();
        release();
        ready = true;
        try {
          while (waiting.length) current.postMessage(waiting.shift());
        } catch {
          fail();
        }
      } else proxy.onmessage?.(event);
    };
    // Only the handshake times out. Large models may legitimately take longer.
    timer = setTimeout(fail, 8000);
    current.postMessage({ boot: true });
  }
  try {
    start(false);
  } catch (error) {
    stopCurrent();
    if (!external) throw error;
    try {
      start(true);
    } catch (err) {
      stopCurrent();
      throw err;
    }
  }
  return proxy;
}
function exampleAsset(path) {
  return typeof embeddedFiles === 'undefined'
    ? path
    : 'data:application/octet-stream;base64,' + embeddedFiles[path];
}
async function exampleFile(path) {
  const name = path.split('/').pop();
  const local = typeof embeddedFiles !== 'undefined' ? embeddedFiles :
    typeof trainingFiles !== 'undefined' ? trainingFiles : null;
  if (local?.[path])
    return new File([Uint8Array.from(atob(local[path]), (c) => c.charCodeAt(0))], name);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(path, { credentials: 'same-origin', signal: controller.signal });
    if (!res.ok) throw Error();
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength) throw Error();
    return new File([bytes], name);
  } catch {
    throw Error(
      'Не удалось загрузить пример. Проверьте соединение или откройте «Карту отклонений» без загрузки файлов.'
    );
  } finally {
    clearTimeout(timer);
  }
}
function begin(data, name) {
  stop();
  clearReport();
  if (!data.cadOnly) data.includeMap = true;
  lastInput = data;
  if (!data.cadOnly) criteriaRunSeq = ++criteriaSeq;
  busy(
    batchReviewFile
      ? 'Проверяем работу ' + batchReviewFile.name.split('.')[0] + '…'
      : 'Идёт расчёт на устройстве…'
  );
  let w;
  try {
    w = createAnalysisWorker();
  } catch (e) {
    fallback(data, name, generation);
    return;
  }
  worker = w;
  w.onmessage = (e) => {
    if (worker !== w) return;
    stop();
    if (e.data.error) {
      state(e.data.error, 'warn');
    } else {
      try {
        render(e.data.report, name);
      } catch (error) {
        clearReport();
        state('Не удалось отобразить результат. ' + error.message, 'warn');
      }
    }
  };
  w.onerror = (e) => {
    e.preventDefault();
    if (worker !== w) return;
    w.terminate();
    worker = null;
    fallback(data, name, generation);
  };
  try {
    w.postMessage(data);
  } catch {
    w.terminate();
    worker = null;
    fallback(data, name, generation);
  }
}
let batchMesh, batchUnits, batchReviewFile;
function detachJury() {
  batchReviewFile = null;
  el('returnBatch').hidden = true;
  el('quickJury').hidden = true;
  el('judgeJump').hidden = true;
  desk?.sync();
}
function syncFiles() {
  for (const [id, unit] of [
    ['mesh', 'meshScale'],
    ['scan', 'scale'],
  ]) {
    const auto = /\.(step|stp)$/i.test(selected(id)?.name ?? '');
    el(unit).disabled = auto;
    if (auto) el(unit).value = '1';
    el(unit).title = auto ? 'Единицы прочитаны из STEP. Пересчёт в мм.' : '';
  }
  if (batchMesh !== selected('mesh') || batchUnits !== el('meshScale').value) {
    el('batchAligned').checked = el('batchICP').checked = false;
    batchMesh = selected('mesh');
    batchUnits = el('meshScale').value;
  }
  el('criteriaRerun').hidden = !criteriaFrozen || !selected('scan');
  el('controlSummary').hidden = true;

  let n = 0;
  for (const id of fileIds) {
    const f = selected(id),
      card = document.querySelector('[data-file="' + id + '"]'),
      nm = document.querySelector('[data-name="' + id + '"]'),
      btn = document.querySelector('[data-clear="' + id + '"]'),
      upload = document.querySelector('[data-upload-text="' + id + '"]');
    if (f) n++;
    card.classList.toggle('selected', !!f);
    nm.textContent = f ? f.name + ' · ' + bytes(f.size) : 'Файл не выбран';
    nm.classList.toggle('loaded', !!f);
    btn.hidden = !f;
    upload.textContent = f ? 'Заменить файл' : initialText[id];
  }
  document.querySelector('.main').classList.toggle('has-input', !!(selected('scan') || selected('mesh')));
  const reg = el('regFile').files?.[0];
  text('regFilename', reg ? reg.name + ' · ' + bytes(reg.size) : 'Файл не выбран');
  text('regUploadText', reg ? 'Заменить реперы' : 'Выбрать реперы');
  el('regClear').hidden = !reg;
  const box = el('runCaption');
  box.replaceChildren();
  let strong = document.createElement('b'),
    sub = document.createElement('span');
  const scan = selected('scan'),
    mesh = selected('mesh'),
    ref = selected('ref');
  strong.textContent =
    !scan && mesh
      ? 'Готов эталон CAD'
      : !scan
        ? 'Добавьте работу участника'
        : n === 1
          ? 'Готов к диагностике скана'
          : 'Выбрано файлов: ' + n;
  sub.textContent =
    !scan && mesh
      ? 'Подготовьте задание без скана участника.'
      : !scan
        ? 'Выберите собственные файлы или готовый пример.'
        : mesh || ref
          ? 'Проверьте единицы, пороги и совмещение.'
          : 'Без эталона будет выполнена проверка структуры облака.';
  box.append(strong, sub);
  desk?.preflight();
}
// The user has reviewed both names and units in the pair dialog. Apply them
// together so no data or registration from the previous report survives.
const pickedWithoutTransfer = new WeakSet();
function assignFiles(input, files) {
  try {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
    return input.files?.length === files.length;
  } catch {
    return false;
  }
}
function applyPair(pair, units, tolerance, icp) {
  stop();
  clearReport();
  clearExample();
  for (const id of [...fileIds, 'regFile']) el(id).value = '';
  for (const [i, id] of ['scan', 'mesh'].entries()) {
    if (!assignFiles(el(id), [pair[i]])) {
      builtIn[id] = pair[i];
      pickedWithoutTransfer.add(pair[i]);
    }
  }
  el('refScale').value = '';
  el('scale').value = units[0];
  el('meshScale').value = units[1];
  el('regOptions').open = false;
  el('aligned').checked = !icp;
  el('icp').checked = icp;
  el('tol').value = tolerance;
  el('radius').value = '0.15';
  el('regTol').value = '0.1';
  syncFiles();
  state();
  desk.show('files');
  el('run').onclick();
}
function changeInput(step = 'files') {
  batchReviewFile = null;
  stop();
  clearReport();
  syncFiles();
  state();
  currentStep(step);
}
for (const id of fileIds)
  el(id).addEventListener('change', () => {
    if (id === 'ref') {
      el('refScale').value = '';
      el('aligned').checked = false;
    }
    if (exampleReady) {
      exampleReady = false;
      el('exampleBanner').hidden = true;
      document.querySelector('.main').classList.remove('example-ready');
      markExample(null);
    }
    delete builtIn[id];
    if (id === 'scan' || id === 'mesh') {
      exampleReady = false;
      document.querySelector('.main').classList.remove('example-ready');
      el('exampleBanner').hidden = true;
      el('aligned').checked = false;
      el(id === 'scan' ? 'scale' : 'meshScale').value = '';
    }
    changeInput();
  });
for (const id of selectIds) el(id).addEventListener('change', () => changeInput('settings'));
el('icp').addEventListener('change', () => {
  if (el('icp').checked) {
    el('aligned').checked = false;
    el('regOptions').open = !!el('regFile').files?.length;
  }
  changeInput('settings');
});
el('aligned').addEventListener('input', () => {
  if (el('aligned').checked) el('icp').checked = false;
});
el('regTol').addEventListener('change', () => changeInput('settings'));
el('regFile').addEventListener('change', () => {
  if (el('regFile').files?.[0]) el('aligned').checked = el('icp').checked = false;
  changeInput('settings');
});
el('regClear').onclick = () => {
  el('regFile').value = '';
  changeInput('settings');
};
for (const b of document.querySelectorAll('[data-clear]'))
  b.addEventListener('click', () => {
    el(b.dataset.clear).value = '';
    delete builtIn[b.dataset.clear];
    markExample(null);
    el('exampleBanner').hidden = true;
    if (b.dataset.clear === 'scan' || b.dataset.clear === 'mesh') {
      exampleReady = false;
      document.querySelector('.main').classList.remove('example-ready');
      el('exampleBanner').hidden = true;
      el('aligned').checked = false;
    }
    changeInput();
  });
for (const a of document.querySelectorAll('[data-step]'))
  a.addEventListener('click', (e) => {
    if (a.getAttribute('aria-disabled') === 'true') {
      e.preventDefault();
      return;
    }
    currentStep(a.dataset.step);
  });
for (const b of document.querySelectorAll('[data-plane]'))
  b.addEventListener('click', () => {
    scanPlane = b.dataset.plane;
    drawScan();
  });
for (const b of document.querySelectorAll('[data-cov-plane]'))
  b.addEventListener('click', () => {
    covPlane = b.dataset.covPlane;
    drawCoverage();
  });
el('newCheck').onclick = () => {
  clearExample();
  stop();
  clearReport();
  for (const id of fileIds) el(id).value = '';
  for (const id of ['scale', 'meshScale', 'refScale']) el(id).value = '';
  el('tol').value = '0.15';
  el('radius').value = '0.15';
  el('icp').checked = false;
  el('aligned').checked = false;
  el('regFile').value = '';
  el('regTol').value = '0.1';
  el('regOptions').open = false;
  syncFiles();
  state();
  currentStep('files');
  desk?.show('files');
};
el('run').onclick = async (fromQueue) => {
  if (fromQueue !== true) batchReviewFile = null;
  stop();
  const gen = generation;
  clearReport();
  let scan = selected('scan'),
    mesh = selected('mesh'),
    ref = selected('ref'),
    reg = el('regFile').files[0],
    regTol = decimalValue(el('regTol')),
    scale = el('scale').value ? Number(el('scale').value) : null,
    meshScale = Number(el('meshScale').value),
    refScale = Number(el('refScale').value),
    tol = decimalValue(el('tol')),
    radius = decimalValue(el('radius')),
    aligned = el('aligned').checked,
    icp = el('icp').checked;
  try {
    if (!scan) throw Error('Выберите работу в формате STL, STEP, PLY или CSV.');
    if (icp && !mesh) throw Error('Для ICP загрузите эталон CAD.');
    if ([scan, mesh].some((f) => f && /\.(step|stp)$/i.test(f.name) && f.size > 16 * 1048576))
      throw Error('Размер STEP не должен превышать 16 МБ.');
    if (icp && reg) throw Error('Для ICP удалите файл реперов или снимите флажок ICP.');
    if (/\.(stl|step|stp)$/i.test(scan.name) && ref && !mesh)
      throw Error('Для проверки точек на модели добавьте эталон CAD.');
    if (/\.(stl|step|stp)$/i.test(scan.name) && !scale) throw Error('Укажите единицы исходной STL.');
    if ([scan, mesh, ref].some((f) => f && f.size > 67108864)) throw Error('Ограничение 64 МБ на файл.');
    if ((mesh || ref) && ((!aligned && !reg && !icp) || !scale))
      throw Error('Подтвердите совмещение и единицы скана.');
    if (reg && aligned) throw Error('Выберите один способ совмещения: реперы или готовое совмещение.');
    if (reg && (!scale || reg.size > 262144 || !(regTol >= 1e-6 && regTol <= 1e6)))
      throw Error('Реперы: укажите единицы скана, порог от 0,000001 до 1 000 000 мм и файл до 256 КБ.');
    if (mesh && (!meshScale || !Number.isFinite(tol) || tol <= 0))
      throw Error('Укажите единицы CAD и порог.');
    if (ref && (!refScale || !Number.isFinite(radius) || radius <= 0))
      throw Error('Укажите единицы эталонных точек и радиус.');
    busy(batchReviewFile ? 'Открываем работу ' + batchReviewFile.name.split('.')[0] + '…' : 'Читаю файлы…');
    let s = await scan.arrayBuffer(),
      m = mesh ? await mesh.arrayBuffer() : null,
      f = ref ? await ref.arrayBuffer() : null,
      g = reg ? await reg.arrayBuffer() : null;
    if (gen !== generation) return;
    begin(
      {
        scan: s,
        scanName: scan.name,
        mesh: m,
        scale,
        meshScale,
        tol,
        ref: f,
        refName: ref?.name,
        refScale,
        radius,
        registration: g,
        icp,
        regTol,
        aligned,
      },
      scan.name +
        (mesh ? ' + ' + mesh.name : '') +
        (ref ? ' + ' + ref.name : '') +
        (reg ? ' + ' + reg.name : '')
    );
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message, 'warn');
  }
};
el('cadOnly').onclick = async () => {
  batchReviewFile = null;
  stop();
  clearReport();
  const gen = generation,
    mesh = selected('mesh'),
    meshScale = Number(el('meshScale').value);
  try {
    if (!mesh || ![1, 10, 1000].includes(meshScale)) throw Error('Выберите эталон CAD и его единицы.');
    if (mesh.size > 67108864) throw Error('Ограничение 64 МБ на файл.');
    busy('Читаю эталон CAD…');
    const m = await mesh.arrayBuffer();
    if (gen !== generation) return;
    begin({ cadOnly: true, mesh: m, meshScale }, 'Эталон · ' + mesh.name + ' (без анализа скана)');
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message, 'warn');
  }
};
el('cadStart').onclick = () => {
  desk?.show('files');
  if (!selected('mesh') || !Number(el('meshScale').value)) {
    if (desk && !selected('mesh')) {
      el('mesh').click();
      return;
    }
    el('inputCard').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    if (desk) el('meshScale').focus();
    state('Укажите единицы эталона и нажмите «Подготовить задание».');
    return;
  }
  el('cadOnly').onclick();
};
el('demo').onclick = () => {
  clearExample();
  syncFiles();
  begin({ demo: true, masked: false }, 'Синтетический пример · плоскость 40 × 20 мм · смещение 0,1 мм');
};
el('masked').onclick = () => {
  clearExample();
  syncFiles();
  begin({ demo: true, masked: true }, 'Синтетический пример · отсутствует часть плоскости');
};
el('large').onclick = () => {
  clearExample();
  syncFiles();
  begin(
    { demo: true, large: true },
    'Синтетический пример · 20 000 точек · 5 000 треугольников · порог 0,1 мм'
  );
};
el('regDemo').onclick = () => {
  clearExample();
  syncFiles();
  begin(
    { demo: true, registered: true },
    'Синтетический пример · 90° поворот и перенос · 4 расчётных и 2 проверочных репера'
  );
};
el('surfaceDemo').onclick = () => {
  clearExample();
  for (const id of fileIds) el(id).value = '';
  el('regFile').value = '';
  syncFiles();
  begin({ surfaceDemo: true }, 'Синтетический пример STL · половина плоскости · порог 1 мм');
};
el('cancel').onclick = () => {
  stop();
  state('Расчёт отменён.');
};
el('download').onclick = () => {
  if (!report) return;
  desk?.saved();
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })),
    a = document.createElement('a');
  a.href = url;
  a.download = 'reverse-lab-report.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
el('print').onclick = () => window.print();
async function fallback(data, name, gen) {
  if (gen !== generation) return;
  busy('Расчёт в основном потоке…');
  await new Promise((r) => setTimeout(r, 30));
  if (gen !== generation) return;
  try {
    if (
      !data.demo &&
      ((data.scan?.byteLength ?? 0) > 16 * 1024 * 1024 ||
        (data.mesh && data.mesh.byteLength > 8 * 1024 * 1024) ||
        (data.ref && data.ref.byteLength > 8 * 1024 * 1024))
    )
      throw Error('Фоновый вычислитель недоступен. Для крупных файлов откройте сайт в обычном браузере.');
    const r = await analyzeSubmission(data);
    if (gen !== generation) return;
    stop();
    render(r, name);
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message, 'warn');
  }
}
syncFiles();
currentStep('files');
const examplesData = {
  icp: {
    title: 'Кронштейн · автосовмещение ICP',
    paths: ['./example/icp-work.stl', './example/icp-cad.stl'],
    description:
      'Работа повёрнута и смещена. Проверьте отверстие Ø8,7 вместо Ø8 мм и высоту 20,4 вместо 20 мм.',
    source: './about.html',
    credit: 'Учебный пример Reverse Lab',
    meta: './example/icp-source.json',
    tol: 0.15,
    radius: 0.15,
  },
  step: {
    title: 'Пластина с отверстиями · STEP',
    paths: ['./example/plate-work.step', './example/plate.step'],
    description:
      'В работе пропущено отверстие Ø8 мм, центральное увеличено с Ø24 до Ø25 мм. Сравните оба направления и проверьте размеры.',
    source: './about.html',
    credit: 'Учебный пример Reverse Lab',
    meta: './example/plate-source.json',
    tol: 0.15,
    radius: 0.15,
  },
  giga: {
    paths: ['./example/gigabot-scan.ply', './example/gigabot-cad.stl', './example/gigabot-sites.ply'],
    title: 'Тестовая деталь · GigaBot N46',
    description:
      'Реальная пластмассовая деталь высотой 100 мм. Ensenso N46 · 1 829 точек после пространственной обрезки, CAD STL · 512 треугольников. Совмещение по оценке авторов; центры граней CAD не являются независимыми измерениями.',
    source: 'https://researchdata.tuwien.ac.at/records/7qe6e-wmw04',
    credit: 'Источник · Bodur et al., TU Wien',
    meta: './example/gigabot-source.json',
    tol: '1',
    radius: '3',
  },
  tlessSurface: {
    paths: ['./example/tless19-reconstructed.stl', './example/tless19-cad.stl'],
    title: 'T-LESS №19 · реконструкция и CAD',
    description:
      'Исходная реконструированная сетка 23 304 граней и CAD 4 692 грани. Оригинальные координаты и грани набора; 4 096 выборочных точек в каждом направлении. Это STL-поверхности, не исходное измеренное облако.',
    source: 'https://cmp.felk.cvut.cz/t-less/',
    credit: 'Источник · Hodaň et al., WACV 2017',
    meta: './example/tless19-surface-source.json',
    tol: '1',
    radius: '3',
  },
  tless: {
    paths: ['./example/tless19-scan.ply', './example/tless19-cad.stl'],
    title: 'Промышленная деталь · T-LESS №19',
    description:
      '11 654 вершины реконструкции по реальным RGB-D измерениям Primesense; CAD из того же набора, 4 692 треугольника. Сопоставление в опубликованных системах координат, без подгонки. Не исходный сырой скан и не метрологический эталон.',
    source: 'https://cmp.felk.cvut.cz/t-less/',
    credit: 'Источник · Hodaň et al., WACV 2017',
    meta: './example/source.json',
    tol: '1',
    radius: '3',
  },
};
async function loadRealExample(key = 'tlessSurface') {
  stop();
  clearReport();
  clearExample();
  for (const id of fileIds) el(id).value = '';
  el('regFile').value = '';
  el('regOptions').open = false;
  syncFiles();
  const gen = generation;
  busy('Загружаю тестовую деталь…');
  try {
    const info = examplesData[key],
      paths = info.paths;
    const files = await Promise.all(paths.map(exampleFile));
    if (gen !== generation) return;
    desk?.markSamples(files);
    builtIn = { scan: files[0], mesh: files[1], ref: files[2] };
    el('exampleLicense').hidden = ['icp', 'step'].includes(key);
    markExample(
      {
        icp: 'icpDemo',
        step: 'stepDemo',
        giga: 'realDemo',
        tlessSurface: 'tlessSurfaceDemo',
        tless: 'tlessDemo',
      }[key]
    );
    text('exampleCADLink', key === 'step' ? 'Эталон STEP ↓' : 'Эталон STL ↓');
    text(
      'exampleScanLink',
      key === 'step'
        ? 'Работа STEP ↓'
        : ['tlessSurface', 'icp'].includes(key)
          ? 'Работа STL ↓'
          : 'Облако PLY ↓'
    );
    el('exampleScanLink').download = files[0].name;
    el('exampleCADLink').download = files[1].name;
    text('exampleTitle', info.title);
    text('exampleDescription', info.description);
    text('exampleSource', info.credit);
    el('exampleSource').href = info.source;
    el('exampleScanLink').href = exampleAsset(paths[0]);
    el('exampleCADLink').href = exampleAsset(paths[1]);
    el('exampleMetaLink').href = exampleAsset(info.meta);
    if (typeof embeddedFiles !== 'undefined') el('exampleMetaLink').download = info.meta.split('/').pop();
    exampleReady = true;
    el('exampleBanner').hidden = false;
    document.querySelector('.main').classList.add('example-ready');
    el('scale').value = '1';
    el('meshScale').value = '1';
    el('tol').value = info.tol;
    el('radius').value = info.radius;
    el('refScale').value = files[2] ? '1' : '';
    el('icp').checked = key === 'icp';
    el('aligned').checked = key !== 'icp';
    syncFiles();
    el('run').onclick();
  } catch (e) {
    if (gen !== generation) return;
    stop();
    state(e.message + ' Можно выбрать свои файлы.', 'warn');
  }
}
el('examplesToggle').onclick = () => {
  const shell = document.querySelector('.shell'),
    open = el('examplesToggle').getAttribute('aria-expanded') !== 'true';
  shell.classList.toggle('show-examples', open);
  el('examplesToggle').setAttribute('aria-expanded', String(open));
};
el('icpDemo').onclick = () => loadRealExample('icp');
el('stepDemo').onclick = () => loadRealExample('step');
el('realDemo').onclick = () => loadRealExample('giga');
el('tlessDemo').onclick = () => loadRealExample('tless');
el('tlessSurfaceDemo').onclick = () => loadRealExample('tlessSurface');
el('cancelBusy').onclick = () => el('cancel').onclick();
el('criteriaRerun').onclick = () => el('run').onclick();
for (const b of document.querySelectorAll('[data-layer]'))
  b.onclick = () => {
    orbitLayer = b.dataset.layer;
    drawOrbit();
  };
el('orbitLeft').onclick = () => orbitMove(-0.25, 0);
el('orbitRight').onclick = () => orbitMove(0.25, 0);
el('orbitUp').onclick = () => orbitMove(0, -0.2);
el('orbitDown').onclick = () => orbitMove(0, 0.2);
el('orbitReset').onclick = () => {
  orbitYaw = 0.62;
  orbitPitch = -0.38;
  drawOrbit();
};
const orbitCanvas = el('orbitPlot');
orbitCanvas.addEventListener('pointerdown', (e) => {
  orbitDrag = [e.clientX, e.clientY, e.clientX, e.clientY];
  orbitCanvas.setPointerCapture?.(e.pointerId);
});
orbitCanvas.addEventListener('pointermove', (e) => {
  if (orbitDrag) {
    orbitMove((e.clientX - orbitDrag[0]) * 0.009, (e.clientY - orbitDrag[1]) * 0.009);
    orbitDrag = [e.clientX, e.clientY, orbitDrag[2], orbitDrag[3]];
  }
});
orbitCanvas.addEventListener('pointerup', (e) => {
  if (
    orbitDrag &&
    Math.hypot(e.clientX - orbitDrag[2], e.clientY - orbitDrag[3]) < 5 &&
    expertMode === 'manual'
  )
    pickPoint(e);
  orbitDrag = null;
});
for (const event of ['pointercancel', 'lostpointercapture'])
  orbitCanvas.addEventListener(event, () => (orbitDrag = null));
orbitCanvas.addEventListener('keydown', (e) => {
  const d = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[e.key];
  if (d) {
    e.preventDefault();
    orbitMove(...d);
  }
});

function cancelExpert() {
  expertSerial++;
  if (expertWorker) expertWorker.terminate();
  expertWorker = null;
  if (el('expertRun')) el('expertRun').disabled = false;
}
function resetExpert(r) {
  resetExpertTable();
  cancelExpert();
  expertMode = 'auto';
  expertPicks = [];
  expertLabels = [];
  expertReport = null;
  el('showExpertMarkers').checked = true;
  const surface = r.scan_representation === 'stl_sampled_surface';
  el('expertTools').hidden = surface || !!r.mesh_invalid_for_distance || (!r.comparison && !r.cad_only);
  el('expertMarkerLabel').hidden = surface;
  text('expertRun', r.cad_only ? 'Назначить точки' : 'Рассчитать точки');
  text('expertResultTitle', r.cad_only ? 'Назначенные точки эталона' : 'Результаты по назначенным точкам');
  text(
    'expertDistanceNote',
    r.cad_only
      ? 'Точки назначены на CAD до анализа скана. Наблюдаемость и отклонения ещё не проверены.'
      : 'Расстояние до ближайшей измеренной точки внутри радиуса, а не нормальное отклонение поверхности. Отсутствие точки в радиусе может означать пропуск скана, не ошибку CAD. Не является метрологической аттестацией.'
  );
  el('expertApply').hidden = !r.cad_only;
  el('expertResults').hidden = true;
  el('expertCount').value = '250';
  el('expertRadius').value = String(
    r.cad_only
      ? decimalValue(el('radius')) || 0.15
      : (r.site_coverage?.threshold_mm ?? Math.max(r.comparison?.threshold_mm ?? 0.15, 0.15))
  );
  refreshExpert();
}
function refreshExpert() {
  const manual = expertMode === 'manual';
  el('expertAuto').setAttribute('aria-pressed', String(!manual));
  el('expertManual').setAttribute('aria-pressed', String(manual));
  el('expertCountWrap').hidden = manual;
  el('expertUndo').hidden = !manual;
  el('expertClear').hidden = !manual;
  el('expertUndo').disabled = !expertPicks.length;
  el('expertClear').disabled = !expertPicks.length;
  el('expertRun').disabled = manual && !expertPicks.length;
  el('orbitPlot').classList.toggle('picking', manual);
  text(
    'expertHint',
    manual
      ? 'Щёлкните по грани CAD, чтобы поставить точку. Перетаскивание и стрелки вращают модель. ' +
          expertPicks.length +
          '/100 точек. ' +
          ((report?.mesh_triangles ?? report?.comparison?.triangles ?? 0) >
          (report?.mesh_preview?.length ?? 0)
            ? 'Доступны только отображаемые грани; автоматический режим использует всю сетку.'
            : '')
      : 'Точки автоматически распределяются по площади всей сетки, независимо от ошибок. Можно изменить количество и радиус.'
  );
}
function resetExpertTable() {
  expertPage = 1;
  expertFilter = 'all';
  expertPointUid = 0;
  el('expertFilter').value = 'all';
  el('expertTableDetails').open = false;
}
function invalidateExpert() {
  cancelExpert();
  expertFilter = 'all';
  el('expertFilter').value = 'all';
  expertReport = null;
  if (report) delete report.expert_study;
  text('expertStatus', '');
  refreshExpert();
  showExpertRows();
  drawOrbit();
}
function changeExpertMode(mode) {
  if (report?.scan_representation === 'stl_sampled_surface' || (!report?.comparison && !report?.cad_only))
    return;
  expertMode = mode;
  expertPicks = [];
  expertLabels = [];
  resetExpertTable();
  invalidateExpert();
  if (mode === 'manual') {
    orbitLayer = 'cad';
    text('expertStatus', 'Выберите точки на CAD.');
    drawOrbit();
  } else runExpert();
}
function selectedXYZ(t, w) {
  return [0, 1, 2].map((j) => w[0] * t[j] + w[1] * t[j + 3] + w[2] * t[j + 6]);
}
function pickPoint(e) {
  if (
    !orbitProjection ||
    (!report?.comparison && !report?.cad_only) ||
    report?.scan_representation === 'stl_sampled_surface' ||
    report?.mesh_invalid_for_distance ||
    orbitLayer === 'scan'
  )
    return;
  if (expertPicks.length >= 100) {
    text('expertStatus', 'Не более 100 ручных точек.');
    return;
  }
  const canvas = el('orbitPlot'),
    rect = canvas.getBoundingClientRect(),
    x = ((e.clientX - rect.left) * canvas.width) / rect.width,
    y = ((e.clientY - rect.top) * canvas.height) / rect.height;
  const hit = pickProjectedTriangle(orbitProjection.projected, x, y);
  if (!hit) {
    text('expertStatus', 'Выберите область поверхности CAD.');
    return;
  }
  const xyz = selectedXYZ(orbitProjection.mesh[hit.index], hit.weights);
  if (expertPicks.some((p) => Math.hypot(...p.xyz.map((q, i) => q - xyz[i])) < 1e-6)) {
    text('expertStatus', 'Точка уже назначена.');
    return;
  }
  expertPicks.push({
    facet: report.mesh_preview_indices[hit.index],
    weights: hit.weights,
    xyz,
    uid: ++expertPointUid,
  });
  expertLabels.push('Точка ' + expertPointUid);
  expertPage = Math.ceil(expertPicks.length / 20);
  el('expertTableDetails').open = true;
  invalidateExpert();
  text(
    'expertStatus',
    'Добавлена точка ' +
      expertPicks.length +
      (report.cad_only ? '. Нажмите «Назначить точки».' : '. Нажмите «Рассчитать точки».')
  );
}
function removePoint(index) {
  expertPicks.splice(index, 1);
  expertLabels.splice(index, 1);
  invalidateExpert();
}
function showExpertRows() {
  const r = expertReport,
    manual = expertMode === 'manual',
    root = el('expertRows');
  root.replaceChildren();
  el('expertStats').replaceChildren();
  el('expertResults').hidden = !((manual && expertPicks.length) || r);
  el('expertExport').disabled = !r?.rows?.length || !!report?.cad_only;
  el('expertApply').hidden = !report?.cad_only;
  el('expertApply').disabled = !r?.rows?.length || !!criteriaFrozen;
  el('expertSitesExport').disabled = report?.cad_only
    ? !r?.rows?.length
    : !((manual && expertPicks.length) || r?.rows?.length);
  if ((r && r.unique_sites != null) || (manual && expertPicks.length)) {
    const chips =
      r?.unique_sites != null
        ? r.cad_only
          ? [
              [fmt(r.unique_sites) + ' назначено', ''],
              ['Не проверены', ''],
            ]
          : [
              [fmt(r.unique_sites) + ' точек', ''],
              [fmt(r.detected) + ' найдены', 'good'],
              [fmt(r.missing) + ' не найдены', 'bad'],
              [fmt(r.borderline) + ' на границе', ''],
            ]
        : [
            [fmt(expertPicks.length) + ' назначено', ''],
            ['Ожидают расчета', ''],
          ];
    for (const [v, cls] of chips) {
      let e = document.createElement('span');
      e.className = 'expert-chip ' + cls;
      e.textContent = v;
      el('expertStats').append(e);
    }
  }
  let rows = manual
    ? expertPicks.map((p, i) => ({ xyz: p.xyz, ...r?.rows?.[i], id: i + 1 }))
    : (r?.rows ?? []);
  const view = expertPageView(rows, expertFilter, expertPage, 20);
  expertPage = view.page;
  el('expertFilter').value = view.filter;
  el('expertPrevPage').disabled = view.page <= 1;
  el('expertNextPage').disabled = view.page >= view.pages;
  text(
    'expertPageLabel',
    view.matched
      ? fmt(view.first) +
          '–' +
          fmt(view.last) +
          ' из ' +
          fmt(view.matched) +
          ' · стр. ' +
          view.page +
          ' / ' +
          view.pages
      : view.total
        ? 'Нет точек для этого фильтра'
        : 'Точки еще не назначены'
  );
  text('expertTableSummary', 'Список точек · ' + fmt(view.total));
  if (!view.rows.length) {
    let tr = document.createElement('tr'),
      td = document.createElement('td');
    td.colSpan = 5;
    td.textContent = view.total ? 'Нет точек для выбранного фильтра.' : 'Точки еще не назначены.';
    tr.append(td);
    root.append(tr);
  }
  for (const { row: p, index: i } of view.rows) {
    let tr = document.createElement('tr');
    let name = document.createElement('td');
    if (manual) {
      let input = document.createElement('input');
      input.value = expertLabels[i] ?? 'Точка ' + (i + 1);
      input.maxLength = 80;
      input.setAttribute('aria-label', 'Название точки ' + (expertPicks[i]?.uid ?? i + 1));
      const uid = expertPicks[i]?.uid;
      input.addEventListener('input', () => {
        const j = expertPicks.findIndex((q) => q.uid === uid);
        if (j < 0) return;
        expertLabels[j] = input.value;
        if (report?.expert_study) report.expert_study.labels = expertLabels.slice();
      });
      name.append(input);
    } else name.textContent = 'A' + (i + 1);
    tr.append(name);
    const td = (value, cls) => {
      let c = document.createElement('td');
      c.textContent = value;
      if (cls) c.className = cls;
      tr.append(c);
      return c;
    };
    td(p.xyz.map(fmt).join(' / '));
    td(
      p.distance_mm == null
        ? p.status === 'missing'
          ? '> ' + fmt(r.threshold_mm) + ' мм'
          : '—'
        : fmt(p.distance_mm) + ' мм'
    );
    td(
      p.status === 'observed'
        ? 'Найдена'
        : p.status === 'missing'
          ? 'Не найдена'
          : p.status === 'boundary'
            ? 'На границе'
            : 'Не проверена',
      p.status
    );
    const a = td('');
    if (manual) {
      let b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Удалить';
      b.setAttribute('aria-label', 'Удалить точку ' + (expertPicks[i]?.uid ?? i + 1));
      const uid = expertPicks[i]?.uid;
      b.addEventListener('click', () => {
        const j = expertPicks.findIndex((q) => q.uid === uid);
        if (j >= 0) {
          removePoint(j);
          el('expertTableSummary').focus?.();
        }
      });
      a.append(b);
    }
    root.append(tr);
  }
}
el('expertFilter').addEventListener('change', () => {
  expertFilter = el('expertFilter').value;
  expertPage = 1;
  showExpertRows();
});
el('expertPrevPage').onclick = () => {
  expertPage--;
  showExpertRows();
};
el('expertNextPage').onclick = () => {
  expertPage++;
  showExpertRows();
};
function expertDone(r, serial) {
  if (serial !== expertSerial || !report) return;
  expertWorker = null;
  expertReport = r;
  report.expert_study = { ...r, labels: expertMode === 'manual' ? expertLabels.slice() : null };
  text(
    'expertStatus',
    r.unique_sites == null
      ? 'Расчёт недоступен: ' + r.reason
      : r.cad_only
        ? 'Назначено ' +
          fmt(r.unique_sites) +
          ' контрольных точек. Привяжите их к заданию для проверки работы.'
        : 'Проверено ' + fmt(r.unique_sites) + ' контрольных точек.'
  );
  refreshExpert();
  showExpertRows();
  drawOrbit();
}
async function runExpert() {
  if (
    (!report?.comparison && !report?.cad_only) ||
    !lastInput ||
    report?.scan_representation === 'stl_sampled_surface' ||
    report?.mesh_invalid_for_distance
  )
    return;
  cancelExpert();
  expertReport = null;
  expertPage = 1;
  expertFilter = 'all';
  delete report.expert_study;
  showExpertRows();
  drawOrbit();
  const serial = expertSerial,
    radius = decimalValue(el('expertRadius')),
    count = Number(el('expertCount').value);
  if (!(radius >= 1e-9 && radius <= 1e9) || (expertMode === 'manual' && !expertPicks.length)) {
    text('expertStatus', 'Укажите радиус и контрольные точки.');
    refreshExpert();
    return;
  }
  const data = {
    ...lastInput,
    expert: {
      mode: expertMode,
      count,
      radius,
      picks: expertPicks.map((p) => ({ facet: p.facet, weights: p.weights })),
    },
  };
  text('expertStatus', report.cad_only ? 'Назначение контрольных точек…' : 'Расчёт контрольных точек…');
  el('expertRun').disabled = true;
  try {
    const w = createAnalysisWorker();
    expertWorker = w;
    w.onmessage = (e) => {
      if (serial !== expertSerial) return;
      w.terminate();
      if (e.data.error) {
        expertWorker = null;
        text('expertStatus', e.data.error);
        refreshExpert();
      } else expertDone(e.data.report, serial);
    };
    w.onerror = (e) => {
      e.preventDefault();
      if (serial !== expertSerial) return;
      w.terminate();
      expertWorker = null;
      expertFallback(data, serial);
    };
    w.postMessage(data);
  } catch (e) {
    expertFallback(data, serial);
  }
}
async function expertFallback(data, serial) {
  await new Promise((r) => setTimeout(r, 25));
  if (serial !== expertSerial) return;
  try {
    if (
      !data.demo &&
      ((data.scan?.byteLength ?? 0) > 16 * 1024 * 1024 || (data.mesh?.byteLength ?? 0) > 8 * 1024 * 1024)
    )
      throw Error('Для большого скана нужен фоновый вычислитель.');
    expertDone(await analyzeSubmission(data), serial);
  } catch (e) {
    if (serial === expertSerial) {
      text('expertStatus', e.message);
      refreshExpert();
    }
  }
}
el('expertAuto').onclick = () => changeExpertMode('auto');
el('expertManual').onclick = () => changeExpertMode('manual');
el('expertRun').onclick = runExpert;
el('expertUndo').onclick = () => {
  if (expertPicks.length) removePoint(expertPicks.length - 1);
};
el('expertClear').onclick = () => {
  expertPicks = [];
  expertLabels = [];
  invalidateExpert();
};
el('expertCount').addEventListener('change', () => {
  invalidateExpert();
  if (expertMode === 'auto') runExpert();
});
el('expertRadius').addEventListener('change', invalidateExpert);
el('expertExport').onclick = () => {
  if (!expertReport?.rows?.length || report?.cad_only) return;
  const csv = [
    'id,label,x_mm,y_mm,z_mm,nearest_within_radius_mm,status,radius_mm,facet',
    ...expertReport.rows.map((r, i) =>
      [
        i + 1,
        '"' +
          String(expertMode === 'manual' ? expertLabels[i] : 'A' + (i + 1))
            .replace(/^[=+@\-\t\r]/, (m) => "'" + m)
            .replace(/"/g, '""') +
          '"',
        ...r.xyz,
        r.distance_mm ?? '',
        r.status,
        expertReport.threshold_mm,
        r.facet,
      ].join(',')
    ),
  ].join('\n');
  const u = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })),
    a = document.createElement('a');
  a.href = u;
  a.download = 'reverse-lab-control-points.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
};

const metricSpecs = getCriteriaMetrics();
function draftID() {
  let id;
  do {
    id = 'C' + ++criteriaId;
  } while (criteriaDraft.some((rule) => rule.id === id));
  return id;
}
function blankRule(metric = 'rms') {
  return {
    id: draftID(),
    label: metricSpecs[metric].label,
    metric,
    limit: metric === 'point_count' ? 1000 : metricSpecs[metric].unit === '%' ? 80 : 1,
    weight: 25,
    critical: false,
    distance_threshold_mm: 1,
    radius_mm: decimalValue(el('radius')) || 3,
    ...(metricSpecs[metric].surface
      ? { surface_method: 'bidirectional-surface-sampling-v1', surface_samples: 4096 }
      : {}),
  };
}
function isRubricBusy() {
  return !!criteriaFrozen || criteriaPending > 0;
}
function criteriaMsg(m) {
  text('criteriaStatus', m);
}
function syncCriteriaSum() {
  let sum = criteriaDraft.reduce((n, r) => n + (Number(r.weight) || 0), 0);
  text('criteriaSum', 'Вес: ' + sum + ' / 100');
  el('criteriaSum').className = sum === 100 ? '' : 'invalid';
}
function renderCriteriaDraft() {
  const locked = !!criteriaFrozen,
    root = el('criteriaRows');
  root.replaceChildren();
  el('criteriaName').disabled = locked;
  el('includeSites').disabled = locked;
  el('sitesRadius').disabled = locked;
  el('criteriaMeshScale').disabled = locked;
  el('criteriaRefScale').disabled = locked;
  for (const id of [
    'criteriaBind',
    'criteriaExample',
    'criteriaSurfaceExample',
    'criteriaImport',
    'packageImport',
    'criteriaAdd',
    'criteriaFreeze',
  ])
    el(id).disabled = locked;
  el('criteriaUnlock').hidden = !locked;
  el('criteriaFreeze').hidden = locked;
  el('criteriaRerun').hidden = !locked || !selected('scan');
  el('packageExport').disabled = !locked;
  if (report?.cad_only) el('expertApply').disabled = locked || !expertReport?.rows?.length;
  el('criteriaLockState').className = 'criteria-state' + (locked ? ' locked' : '');
  text('criteriaLockState', locked ? 'Зафиксировано' : 'Черновик');
  const make = (cap, child) => {
    let l = document.createElement('label'),
      t = document.createElement('span');
    t.textContent = cap;
    l.append(t, child);
    return l;
  };
  for (let i = 0; i < criteriaDraft.length; i++) {
    const r = criteriaDraft[i],
      spec = metricSpecs[r.metric],
      row = document.createElement('div');
    row.className = 'criteria-rule';
    function input(key, type = 'text') {
      let x = document.createElement('input');
      x.type = 'text';
      x.value = r[key] ?? '';
      x.disabled = locked;
      if (type === 'number') {
        x.inputMode = key === 'weight' ? 'numeric' : 'decimal';
        x.autocomplete = 'off';
        x.dataset.ruleNumber = key;
      } else x.maxLength = 120;
      x.setAttribute('aria-label', key + ' ' + (i + 1));
      x.addEventListener('input', () => {
        r[key] = type === 'number' ? (x.value.trim() === '' ? null : decimalValue(x)) : x.value;
        syncCriteriaSum();
      });
      return x;
    }
    let label = input('label'),
      sel = document.createElement('select');
    sel.disabled = locked;
    sel.setAttribute('aria-label', 'Метрика критерия ' + (i + 1));
    for (const [label, match] of [
      ['Облако и контрольные точки', (s) => !s.surface],
      ['STL · работа → эталон', (s) => s.path === 'source_to_reference'],
      ['STL · эталон → работа', (s) => s.path === 'reference_to_source'],
    ]) {
      let group = document.createElement('optgroup');
      group.label = label;
      for (const [v, spec] of Object.entries(metricSpecs).filter(([, s]) => match(s))) {
        let opt = document.createElement('option');
        opt.value = v;
        opt.textContent = spec.surface
          ? (spec.path === 'source_to_reference' ? 'Работа → CAD' : 'CAD → работа') +
            ' · ' +
            { rms: 'RMS', p95: 'P95', max: 'Макс.', within: 'В допуске' }[spec.field]
          : spec.label;
        opt.title = spec.label;
        group.append(opt);
      }
      sel.append(group);
    }
    sel.value = r.metric;
    sel.addEventListener('change', () => {
      r.metric = sel.value;
      r.label = metricSpecs[r.metric].label;
      r.limit = blankRule(r.metric).limit;
      if (metricSpecs[r.metric].surface) {
        r.surface_method = 'bidirectional-surface-sampling-v1';
        r.surface_samples = 4096;
      } else {
        delete r.surface_method;
        delete r.surface_samples;
      }
      if (metricSpecs[r.metric].reference) r.radius_mm = decimalValue(el('radius')) || 3;
      renderCriteriaDraft();
    });
    const lim = input('limit', 'number'),
      w = input('weight', 'number');
    row.append(
      make('Название', label),
      make('Метрика', sel),
      make((spec.op === 'max' ? '≤ ' : '≥ ') + spec.unit, lim),
      make('Вес', w)
    );
    if (spec.setting)
      row.append(
        make(spec.setting === 'radius_mm' ? 'Радиус, мм' : 'Порог, мм', input(spec.setting, 'number'))
      );
    else {
      let empty = document.createElement('span');
      row.append(empty);
    }
    let ck = document.createElement('input');
    ck.type = 'checkbox';
    ck.checked = r.critical;
    ck.disabled = locked;
    ck.addEventListener('change', () => (r.critical = ck.checked));
    let cl = document.createElement('label');
    cl.className = 'critical';
    cl.append(ck, document.createTextNode('Критический'));
    row.append(cl);
    if (!locked) {
      let b = document.createElement('button');
      b.type = 'button';
      b.className = 'remove';
      b.textContent = 'Удалить';
      b.addEventListener('click', () => {
        criteriaDraft.splice(i, 1);
        renderCriteriaDraft();
      });
      row.append(b);
    }
    root.append(row);
  }
  syncCriteriaSum();
}
function rubricDraft() {
  const linked = el('includeSites').checked
    ? {
        surface_sites: {
          reference_sha256: el('criteriaRef').value,
          reference_mm_per_unit: Number(el('criteriaRefScale').value),
          radius_mm: decimalValue(el('sitesRadius')),
        },
      }
    : {};
  return {
    ...linked,
    schema: 'reverse-lab-rubric-1',
    name: el('criteriaName').value,
    mesh_sha256: el('criteriaMesh').value || null,
    mesh_mm_per_unit: el('criteriaMeshScale').value ? Number(el('criteriaMeshScale').value) : null,
    rules: criteriaDraft.map((r) => ({
      ...r,
      ...(metricSpecs[r.metric].reference
        ? {
            reference_sha256: el('criteriaRef').value,
            reference_mm_per_unit: el('criteriaRefScale').value ? Number(el('criteriaRefScale').value) : null,
          }
        : {}),
    })),
  };
}
async function bindCriteria() {
  if (isRubricBusy()) return;
  const mesh = selected('mesh'),
    ref = selected('ref');
  if (!mesh && !ref) {
    el('criteriaMesh').value = '';
    el('criteriaRef').value = '';
    criteriaMsg('Выберите эталон CAD или контрольные точки.');
    return;
  }
  try {
    criteriaPending++;
    if ([mesh, ref].some((f) => f?.size > 67108864)) throw Error('Размер файла превышает 64 МБ.');
    const refScale = el('refScale').value,
      meshScale = el('meshScale').value;
    const hash = async (f) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())), (v) =>
        v.toString(16).padStart(2, '0')
      ).join('');
    const [meshHash, refHash] = await Promise.all([mesh ? hash(mesh) : '', ref ? hash(ref) : '']);
    if (
      selected('mesh') !== mesh ||
      selected('ref') !== ref ||
      el('meshScale').value !== meshScale ||
      el('refScale').value !== refScale
    )
      throw Error('Данные изменились во время привязки. Привяжите их заново.');
    el('criteriaMesh').value = meshHash;
    el('criteriaRef').value = refHash;
    el('criteriaMeshScale').value = mesh ? meshScale : '';
    el('criteriaRefScale').value = ref ? refScale : '';
    if (ref) el('sitesRadius').value = el('radius').value;
    criteriaMsg('Эталонные файлы привязаны к заданию по SHA-256.');
    return true;
  } catch (e) {
    criteriaMsg(e.message);
    return false;
  } finally {
    criteriaPending--;
  }
}
function setExampleRubric() {
  if (isRubricBusy()) return;
  el('includeSites').checked = false;
  el('criteriaName').value = 'Демонстрационное задание: скан и CAD';
  criteriaDraft = [
    { ...blankRule('rms'), limit: 1.5, weight: 30 },
    { ...blankRule('p95'), limit: 2, weight: 20 },
    {
      ...blankRule('within'),
      limit: 80,
      weight: 30,
      distance_threshold_mm: report?.comparison?.threshold_mm ?? 1,
    },
    { ...blankRule('max'), limit: 3, weight: 20, critical: true },
  ];
  renderCriteriaDraft();
  bindCriteria();
}
function setSurfaceRubric() {
  if (isRubricBusy()) return;
  el('includeSites').checked = !!selected('ref');
  el('criteriaName').value = 'Демонстрационное задание · две модели';
  const t = decimalValue(el('tol')) || 1;
  criteriaDraft = [
    { ...blankRule('surface_forward_rms'), limit: 1.5, weight: 25 },
    { ...blankRule('surface_forward_within'), limit: 80, weight: 25, distance_threshold_mm: t },
    { ...blankRule('surface_reverse_rms'), limit: 1.5, weight: 25 },
    {
      ...blankRule('surface_reverse_within'),
      limit: 80,
      weight: 25,
      distance_threshold_mm: t,
      critical: true,
    },
  ];
  renderCriteriaDraft();
  bindCriteria();
}
async function freezeCriteria() {
  if (isRubricBusy()) return;
  try {
    const config = normalizeCriteria(rubricDraft());
    criteriaPending++;
    const sha = await criteriaFingerprint(config);
    if (JSON.stringify(config) !== JSON.stringify(normalizeCriteria(rubricDraft())))
      throw Error('Критерии изменились. Повторите фиксацию.');
    el('batchAligned').checked = el('batchICP').checked = false;
    criteriaFrozen = { config, sha, freezeSeq: criteriaSeq };
    el('criteriaName').value = config.name;
    criteriaDraft = config.rules.map((r) => ({ ...r }));
    renderCriteriaDraft();
    criteriaMsg(
      'Зафиксировано. SHA-256: ' +
        sha +
        '. ' +
        (report && !report.cad_only
          ? 'Текущая проверка выполнена до фиксации; протокол носит демонстрационный характер. Перезапустите проверку.'
          : 'Готово к проверке новой работы.')
    );
    renderCriteriaOutcome();
  } catch (e) {
    criteriaMsg(e.message);
  } finally {
    criteriaPending = Math.max(0, criteriaPending - 1);
  }
}
function newRubric() {
  detachJury();
  el('batchAligned').checked = el('batchICP').checked = false;
  criteriaFrozen = null;
  criteriaMsg('Создан изменяемый черновик. Старый протокол не является новым заданием.');
  if (report) delete report.criteria_report;
  el('criteriaOutcome').hidden = true;
  desk?.summary();
  renderCriteriaDraft();
}
function renderCriteriaOutcome() {
  if (desk) queueMicrotask(() => desk.summary());
  el('criteriaOutcome').hidden = !criteriaFrozen || !report || report.cad_only;
  if (!criteriaFrozen || !report || report.cad_only) return;
  const result = evaluateCriteria(criteriaFrozen.config, report);
  result.rubric_sha256 = criteriaFrozen.sha;
  result.fixed_before_analysis = criteriaRunSeq > criteriaFrozen.freezeSeq;
  report.criteria_report = result;
  text('criteriaOutcomeName', result.rubric.name);
  text(
    'criteriaScore',
    (result.score === null ? result.score_interval.join('–') : result.score) +
      ' / 100' +
      (result.critical_region_evidence ? ' · выборка' : '')
  );
  let state = result.critical_fail
    ? 'Критический критерий не выполнен.'
    : result.unknown
      ? 'Есть критерии без достаточных данных. Требуется экспертная проверка.'
      : result.critical_region_evidence
        ? 'Баллы рассчитаны по выбранным метрикам поверхностей.'
        : 'Все критерии диагностически определены.';
  if (!result.fixed_before_analysis)
    state = 'Демонстрационный протокол: критерии зафиксированы после текущей проверки. ' + state;
  const sites = result.surface_sites_reason ? ' ' + result.surface_sites_reason : '';
  text(
    'criteriaDisposition',
    state +
      (result.registration_review ? ' Проверьте совмещение ICP по базам.' : '') +
      sites +
      (result.critical_region_evidence
        ? ' Оценка выборки не подтверждает соответствие всей поверхности.'
        : '') +
      ' Итог утверждает эксперт.'
  );
  const root = el('criteriaOutcomeRows');
  root.replaceChildren();
  for (const r of result.rows) {
    let row = document.createElement('tr');
    let td = (v, cls) => {
      let cell = document.createElement('td');
      cell.textContent = v;
      if (cls) cell.className = cls;
      row.append(cell);
    };
    td(r.label + (r.critical ? ' ⚑' : ''));
    td((r.op === 'max' ? '≤ ' : '≥ ') + fmt(r.limit) + ' ' + r.unit);
    td(
      r.interval
        ? (r.interval[0] === r.interval[1] ? fmt(r.interval[0]) : r.interval.map(fmt).join('–')) +
            ' ' +
            r.unit
        : '—'
    );
    td(
      r.status === 'PASS' ? 'Выполнен' : r.status === 'FAIL' ? 'Не выполнен' : 'Не определён · ' + r.reason,
      r.status
    );
    td(
      r.points[0] === r.points[1]
        ? fmt(r.points[0]) + ' / ' + r.weight
        : r.points.join('–') + ' / ' + r.weight
    );
    root.append(row);
  }
  text(
    'criteriaHash',
    'SHA-256 задания: ' +
      criteriaFrozen.sha +
      '. ' +
      (result.fixed_before_analysis ? 'Зафиксировано до этого запуска.' : 'Фиксация после запуска.')
  );
}
function rubricDownload(obj, name) {
  const u = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })),
    a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
el('criteriaOpen').onclick = () => {
  desk?.show('criteria');
  el('criteriaCard').open = true;
  el('criteriaCard').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
};
el('criteriaBind').onclick = bindCriteria;
el('criteriaExample').onclick = setExampleRubric;
el('criteriaSurfaceExample').onclick = setSurfaceRubric;
el('criteriaAdd').onclick = () => {
  if (!isRubricBusy() && criteriaDraft.length < 20) {
    criteriaDraft.push(blankRule());
    renderCriteriaDraft();
  }
};
el('criteriaFreeze').onclick = freezeCriteria;
el('criteriaUnlock').onclick = newRubric;
el('criteriaExport').onclick = () => {
  try {
    rubricDownload(
      criteriaFrozen ? criteriaFrozen.config : normalizeCriteria(rubricDraft()),
      'reverse-lab-assignment.json'
    );
  } catch (e) {
    criteriaMsg(e.message);
  }
};
el('criteriaReportExport').onclick = () => {
  if (report?.criteria_report) rubricDownload(report.criteria_report, 'reverse-lab-assessment.json');
};
el('criteriaImport').addEventListener('change', async () => {
  if (isRubricBusy()) return;
  const f = el('criteriaImport').files?.[0];
  if (!f) return;
  try {
    criteriaPending++;
    if (f.size > 131072) throw Error('Файл задания больше 128 КБ');
    const c = normalizeCriteria(JSON.parse(await f.text()));
    criteriaDraft = c.rules.map((r) => ({ ...r }));
    el('criteriaName').value = c.name;
    el('criteriaMesh').value = c.mesh_sha256 ?? '';
    el('criteriaRef').value =
      c.surface_sites?.reference_sha256 ?? c.rules.find((r) => r.reference_sha256)?.reference_sha256 ?? '';
    el('includeSites').checked = !!c.surface_sites;
    el('sitesRadius').value = String(c.surface_sites?.radius_mm ?? 0.15);
    el('criteriaMeshScale').value = c.mesh_mm_per_unit == null ? '' : String(c.mesh_mm_per_unit);
    el('criteriaRefScale').value =
      c.surface_sites?.reference_mm_per_unit?.toString() ??
      c.rules.find((r) => r.reference_mm_per_unit)?.reference_mm_per_unit?.toString() ??
      '';
    criteriaId = Math.max(
      criteriaId,
      ...criteriaDraft.map((r) => (/^C\d{1,8}$/.test(r.id) ? Number(r.id.slice(1)) : 0))
    );
    renderCriteriaDraft();
    criteriaMsg('Задание импортировано как черновик. Проверьте критерии и зафиксируйте.');
  } catch (e) {
    criteriaMsg(e.message);
  } finally {
    criteriaPending--;
    el('criteriaImport').value = '';
  }
});
async function exportPackage() {
  if (!criteriaFrozen || criteriaPending) return;
  const frozen = criteriaFrozen,
    mesh = selected('mesh'),
    ref = selected('ref');
  try {
    criteriaPending++;
    const files = {};
    for (const [kind, f, needed, limit] of [
      ['mesh', mesh, !!frozen.config.mesh_sha256, 8 * 1048576],
      [
        'ref',
        ref,
        !!frozen.config.surface_sites || frozen.config.rules.some((r) => r.metric === 'coverage'),
        2 * 1048576,
      ],
    ]) {
      if (!needed) continue;
      if (!f || f.size > limit)
        throw Error(
          'Нужен связанный эталон в допустимом размере. Можно экспортировать только критерии JSON.'
        );
      files[kind] = { name: f.name, buffer: await f.arrayBuffer() };
    }
    const bundle = await makeAssignmentPackage(frozen.config, frozen.sha, files);
    if (criteriaFrozen !== frozen) throw Error('Задание изменено во время экспорта');
    rubricDownload(bundle, 'reverse-lab-package.json');
    criteriaMsg('Пакет задания сохранён. Только критерии и связанные эталоны; без скана участника.');
  } catch (e) {
    criteriaMsg(e.message);
  } finally {
    criteriaPending--;
  }
}
async function importPackage(f) {
  if (isRubricBusy() || !f) return false;
  const gen = generation;
  try {
    criteriaPending++;
    if (f.size > 16 * 1048576) throw Error('Пакет больше 16 МБ');
    const p = await readAssignmentPackage(await f.text());
    if (gen !== generation) throw Error('Файлы изменились во время импорта; повторите импорт');
    const next = {};
    for (const [kind, entry] of Object.entries(p.files)) next[kind] = new File([entry.buffer], entry.name);
    // Commit only after every hash, file and criterion was verified.
    stop();
    clearReport();
    clearExample();
    for (const id of fileIds) el(id).value = '';
    builtIn = next;
    el('regFile').value = '';
    el('regTol').value = '0.1';
    el('regOptions').open = false;
    el('scale').value = '';
    el('aligned').checked = false;
    const c = p.config;
    criteriaDraft = c.rules.map((r) => ({ ...r }));
    el('criteriaName').value = c.name;
    el('criteriaMesh').value = c.mesh_sha256 ?? '';
    el('criteriaRef').value =
      c.surface_sites?.reference_sha256 ?? c.rules.find((r) => r.reference_sha256)?.reference_sha256 ?? '';
    el('includeSites').checked = !!c.surface_sites;
    el('sitesRadius').value = String(c.surface_sites?.radius_mm ?? 0.15);
    el('criteriaMeshScale').value = c.mesh_mm_per_unit == null ? '' : String(c.mesh_mm_per_unit);
    el('criteriaRefScale').value =
      c.surface_sites?.reference_mm_per_unit?.toString() ??
      c.rules.find((r) => r.reference_mm_per_unit)?.reference_mm_per_unit?.toString() ??
      '';
    el('meshScale').value = next.mesh ? String(p.files.mesh.scale) : '';
    el('refScale').value = next.ref ? String(p.files.ref.scale) : '';
    const thresholds = [
        ...new Set(
          c.rules
            .filter((r) => metricSpecs[r.metric].setting === 'distance_threshold_mm')
            .map((r) => r.distance_threshold_mm)
        ),
      ],
      radii = [...new Set(c.rules.filter((r) => r.metric === 'coverage').map((r) => r.radius_mm))];
    el('tol').value = String(thresholds[0] ?? 0.15);
    el('radius').value = String(c.surface_sites?.radius_mm ?? radii[0] ?? 0.15);
    criteriaId = Math.max(
      criteriaId,
      ...criteriaDraft.map((r) => (/^C\d{1,8}$/.test(r.id) ? Number(r.id.slice(1)) : 0))
    );
    renderCriteriaDraft();
    syncFiles();
    state();
    currentStep('files');
    criteriaMsg(
      'Пакет проверен по SHA-256. Эталоны и черновик восстановлены; скан участника очищен. Проверьте критерии и зафиксируйте задание снова.' +
        (thresholds.length > 1 || radii.length > 1
          ? ' В задании несколько порогов или радиусов: текущая проверка учитывает только выбранные значения; несовпадающие критерии остаются неопределёнными.'
          : '')
    );
    return true;
  } catch (e) {
    criteriaMsg(e.message);
    return false;
  } finally {
    criteriaPending--;
    el('packageImport').value = '';
  }
}
el('packageExport').onclick = exportPackage;
el('packageImport').addEventListener('change', () => importPackage(el('packageImport').files?.[0]));
renderCriteriaDraft();

el('expertSitesExport').onclick = () => {
  const points = report?.cad_only
    ? expertReport?.rows?.map((p) => p.xyz)
    : expertMode === 'manual'
      ? expertPicks.map((p) => p.xyz)
      : expertReport?.rows?.map((p) => p.xyz);
  if (!points?.length) return;
  const csv = 'x,y,z\n' + points.map((p) => p.join(',')).join('\n') + '\n',
    u = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })),
    a = document.createElement('a');
  a.href = u;
  a.download = 'reverse-lab-reference-sites-mm.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
};

el('showExpertMarkers').addEventListener('change', drawOrbit);

el('expertApply').onclick = async () => {
  batchReviewFile = null;
  if (!report?.cad_only || !expertReport?.cad_only || !expertReport.rows?.length || isRubricBusy()) {
    text(
      'expertStatus',
      criteriaFrozen ? 'Задание уже зафиксировано. Создайте новый черновик.' : 'Сначала рассчитайте точки.'
    );
    return;
  }
  const current = report,
    points = expertReport.rows.map((p) => p.xyz),
    radius = expertReport.threshold_mm;
  try {
    const csv = 'x,y,z\n' + points.map((p) => p.join(',')).join('\n') + '\n';
    const f = new File([csv], 'reverse-lab-reference-sites-mm.csv', { type: 'text/csv' });
    if (report !== current) return;
    el('ref').value = '';
    builtIn.ref = f;
    el('refScale').value = '1';
    el('radius').value = String(radius);
    syncFiles();
    const bound = await bindCriteria();
    if (report !== current) return;
    if (!bound) {
      text('expertStatus', 'Контрольный CSV подготовлен, но привязка к заданию не выполнена.');
      return;
    }
    text(
      'expertStatus',
      'CSV привязан. Для облака добавьте критерий наблюдаемости, для двух STL включите контрольные точки.'
    );
    desk?.show('criteria');
    el('criteriaCard').open = true;
    el('criteriaCard').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  } catch (e) {
    text('expertStatus', e.message);
  }
};

// Presentation never changes a measurement. Large arrays stay in the downloaded JSON only.
function surfaceMetadata(data) {
  if (!data) return null;
  const { source_samples, reference_samples, control_sites, ...meta } = data;
  if (control_sites) {
    const { rows, ...summary } = control_sites;
    meta.control_sites = summary;
  }
  return meta;
}

function arrangeResult(r) {
  const paired = !!r.surface_comparison?.reference_to_source;
  const sc = r.surface_comparison;
  el('geometryDetails').open = !!r.mesh_invalid_for_distance || !!(sc && !paired);
  el('scanPlotCard').hidden = paired || !!r.cad_only;
  if (typeof window !== 'undefined') {
    el(paired ? 'secondaryOrbit' : 'primaryOrbit').append(el('orbitCard'));
    if (paired) el('geometryMetrics').append(el('metrics'));
    else el('insight').after(el('metrics'));
  }
  const geometry = r.map_geometry;
  delete r.map_geometry;
  if (typeof renderInspection === 'function') renderInspection(r, geometry, createAnalysisWorker);
  if (typeof renderDistribution === 'function') renderDistribution(r);
  if (typeof renderFeatureCheck === 'function') renderFeatureCheck(r, geometry, createAnalysisWorker);
  if (typeof renderMeasurements === 'function') renderMeasurements(r.measurements);
  el('toMap').hidden = !paired;
  el('toDims').hidden = !r.measurements?.rows?.length;
  el('inspectionNav').hidden = !paired && el('toDims').hidden;
  el('toReview').onclick = () => (el('reviewPanel').open = true);
  const cadInfo = el('cadInfo');
  cadInfo.replaceChildren();
  cadInfo.hidden = !(r.work_cad || r.cad);
  for (const [label, cad] of [
    ['Работа', r.work_cad],
    ['Эталон', r.cad],
  ]) {
    if (!cad) continue;
    const line = document.createElement('p');
    line.textContent =
      label +
      ' · STEP' +
      ' · ' +
      cad.size_mm.map(fmt).join(' × ') +
      ' мм · граней ' +
      fmt(cad.faces) +
      ' · плоских ' +
      fmt(cad.planes) +
      ' · цилиндрических ' +
      fmt(cad.cylinders) +
      ' · радиусы, мм ' +
      (cad.radii_mm?.slice(0, 12).map(fmt).join(' / ') || '—');
    cadInfo.append(line);
  }
  if (r.work_cad || r.cad) {
    const note = document.createElement('small');
    const chord = Math.max(r.work_cad?.chord_mm ?? 0, r.cad?.chord_mm ?? 0);
    note.textContent =
      'Расстояния по триангуляции. Заданный допуск хорды ' +
      fmt(chord) +
      ' мм. Единицы STEP приведены к мм.' +
      (r.comparison?.threshold_mm <= 2 * chord
        ? ' Порог близок к погрешности триангуляции. Проверьте в САПР.'
        : '');
    cadInfo.append(note);
  }
  renderControls(sc?.control_sites);
  if (paired) {
    const count = fmt(sc.sample_count_per_direction);
    const title = exampleReady || r.source?.type?.startsWith('synthetic_') ? '' : r.input_label + ' · ';
    text(
      'name',
      title + 'Порог ' + fmt(r.comparison.threshold_mm) + ' мм · по ' + count + ' точек на каждой сетке'
    );
  }
  text('sourceName', r.source?.dataset ?? (r.cad_only ? 'Подготовка эталона' : ''));
  text('sourceFiles', r.input_label ?? '');
  const src = r.source ?? {};
  text(
    'printData',
    [
      new Date(r.generated_at).toLocaleString('ru-RU'),
      r.input_label,
      src.scan_sha256 ? 'SHA-256 работы ' + src.scan_sha256 : '',
      src.mesh_sha256 ? 'SHA-256 эталона ' + src.mesh_sha256 : '',
      src.reference_sha256 ? 'SHA-256 точек ' + src.reference_sha256 : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
  el('reviewPanel').hidden = !!r.cad_only;
  if (batchReviewFile && selected('scan') === batchReviewFile && !r.cad_only) {
    const id = batchReviewFile.name.split('.')[0];
    el('reviewCode').value = id;
    updateReview();
    el('returnBatch').hidden = false;
    el('returnBatch').textContent = 'К ведомости · ' + id;
    if (desk) el('quickJury').dispatchEvent(new CustomEvent('reverse-lab-open-judge', { detail: { id } }));
    el('returnBatch').onclick = () => {
      desk?.show('batch');
      if (desk)
        el('quickJury').dispatchEvent(new CustomEvent('reverse-lab-return-judge', { detail: { id } }));
      el('criteriaCard').open = el('batchPanel').open = true;
      (el('jury-' + id) || el('contest')).scrollIntoView({ block: 'center' });
      el('jury-' + id)
        ?.querySelector('select')
        ?.focus({ preventScroll: true });
    };
  }
}
function renderControls(sites) {
  const box = el('controlSummary');
  box.hidden = !sites;
  if (!sites) return;
  const flagged = sites.outside + sites.off_reference;
  box.classList.toggle('attention', flagged > 0);
  const worst = sites.rows
    .filter((row) => row.status === 'outside')
    .sort((a, b) => b.source_mm - a.source_mm)[0];
  let message = 'В допуске ' + fmt(sites.within) + ' из ' + fmt(sites.count) + '.';
  if (worst)
    message +=
      ' Точка №' +
      worst.id +
      ' находится в ' +
      preciseDistance(worst.source_mm) +
      ' мм от работы при пороге ' +
      fmt(sites.threshold_mm) +
      ' мм.';
  if (sites.off_reference)
    message += ' Вне радиуса CAD — ' + fmt(sites.off_reference) + '. Проверьте координаты и единицы.';
  text('controlMessage', message + ' Баллы выборки считаются отдельно.');
  text(
    'controlNote',
    'Если точка дальше ' +
      fmt(sites.reference_radius_mm) +
      ' мм от CAD, вывод по работе не делается. Сравнение точек не подтверждает качество всей прилегающей поверхности.'
  );
  el('controlDetails').open = flagged > 0 && sites.count <= 5;
  const labels = { outside: 'Вне допуска', within: 'В допуске', off_reference: 'Вне радиуса CAD' };
  const order = { outside: 0, off_reference: 1, within: 2 };
  const rows = sites.rows
    .slice()
    .sort((a, b) => order[a.status] - order[b.status] || b.source_mm - a.source_mm);
  el('controlRows').replaceChildren(
    ...rows.map((p) => {
      const tr = document.createElement('tr');
      const ref = document.createElement('td'),
        jump = document.createElement('button');
      jump.type = 'button';
      jump.dataset.site = String(p.id);
      jump.textContent = '№' + p.id;
      jump.setAttribute('aria-label', 'Показать на карте точку ' + p.id);
      ref.append(jump);
      tr.append(ref);
      for (const v of [
        p.xyz.map(fmt).join(' / '),
        preciseDistance(p.reference_mm),
        preciseDistance(p.source_mm),
        labels[p.status],
      ]) {
        const td = document.createElement('td');
        td.textContent = v;
        tr.append(td);
      }
      tr.className = p.status;
      return tr;
    })
  );
}
el('controlCsv').onclick = () => {
  const sites = report?.surface_comparison?.control_sites;
  if (!sites) return;
  const csv =
    [
      'id,x_mm,y_mm,z_mm,reference_mm,source_mm,threshold_mm,reference_radius_mm,status',
      ...sites.rows.map((p) =>
        [
          p.id,
          ...p.xyz,
          p.reference_mm,
          p.source_mm,
          sites.threshold_mm,
          sites.reference_radius_mm,
          p.status,
        ].join(',')
      ),
    ].join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'reverse-lab-stl-sites.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// Human notes are local to the individual analysis and never modify the rubric.
function resetReview() {
  for (const id of ['reviewCode', 'reviewDecision', 'reviewNote']) el(id).value = '';
  el('reviewPanel').open = false;
  text('printReview', '');
}
function updateReview() {
  if (!report || report.cad_only) return;
  const decision = el('reviewDecision');
  const review = {
    work_code: el('reviewCode').value.trim(),
    decision: decision.value || null,
    comment: el('reviewNote').value.trim(),
  };
  if (!review.work_code && !review.decision && !review.comment) {
    delete report.expert_review;
    text('printReview', '');
    return;
  }
  report.expert_review = review;
  text(
    'printReview',
    ['Заключение эксперта', review.work_code, decision.selectedOptions[0].textContent, review.comment]
      .filter(Boolean)
      .join('\n')
  );
}
for (const id of ['reviewCode', 'reviewDecision', 'reviewNote'])
  el(id).addEventListener('input', updateReview);

// Reproduce an unsampled 0.5 mm² tab with real STL and CSV inputs.
function tabDemo() {
  clearExample();
  stop();
  clearReport();
  for (const id of [...fileIds, 'regFile']) el(id).value = '';
  function toSTL(name, triangles) {
    const buf = new ArrayBuffer(84 + 50 * triangles.length),
      view = new DataView(buf);
    view.setUint32(80, triangles.length, true);
    triangles.forEach((face, i) => face.forEach((x, k) => view.setFloat32(96 + 50 * i + 4 * k, x, true)));
    return new File([buf], name);
  }
  const panel = [
    [0, 0, 0, 1, 0, 0, 0, 100, 0],
    [1, 0, 0, 100, 0, 0, 100, 100, 0],
    [1, 0, 0, 100, 100, 0, 0, 100, 0],
  ];
  const tab = [1, 0, 0, 0, 0, 0, 0.5, -1, 0];
  builtIn = {
    scan: toSTL('tab-panel.stl', panel),
    mesh: toSTL('tab-reference.stl', [...panel, tab]),
    ref: new File(['x,y,z\n0.5,-1,0\n10,20,0\n40,30,0\n'], 'tab-sites.csv'),
  };
  el('scale').value = el('meshScale').value = el('refScale').value = '1';
  el('tol').value = '0.15';
  el('radius').value = '0.05';
  el('aligned').checked = true;
  syncFiles();
  desk?.markSamples(Object.values(builtIn));
  markExample('tinyDemo');
  el('run').onclick();
}
function markExample(id) {
  for (const b of document.querySelectorAll('button.example')) b.setAttribute('aria-pressed', String(b.id === id));
}
function closeNavigation() {
  document.querySelector('.shell').classList.remove('show-examples');
  el('examplesToggle').setAttribute('aria-expanded', 'false');
}
el('tinyDemo').onclick = tabDemo;
el('batchOpen').onclick = () => {
  desk?.show('batch');
  el('criteriaCard').open = true;
  el('batchPanel').open = true;
  if (desk) el('batchPanel').dispatchEvent(new Event('reverse-lab-batch-open'));
  el('batchPanel').scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
};
// Standalone training URL. A fresh tab uses only the public fixture,
// freezes the example rubric and runs the same queue as uploaded entries.
let useTrainingFiles;
async function contestDemo() {
  const gen = generation;
  try {
    busy('Готовлю учебную серию…');
    const mesh = await exampleFile('./example/icp-cad.stl');
    const reference = await mesh.arrayBuffer();
    if (gen !== generation) return;
    const queue = [];
    for (const [i, factor] of [1.01, 1.002, 1.025, 0.999].entries()) {
      const buf = reference.slice(0),
        d = new DataView(buf);
      for (let f = 0; f < d.getUint32(80, true); f++)
        for (let v = 0; v < 3; v++) {
          const index = 84 + 50 * f + 12 + 12 * v + 8;
          d.setFloat32(index, d.getFloat32(index, true) * factor, true);
        }
      queue.push(new File([buf], 'training-' + (i + 1) + '.stl'));
    }
    builtIn = { mesh };
    el('meshScale').value = '1';
    el('tol').value = '0.15';
    syncFiles();
    el('criteriaName').value = 'Учебная серия · кронштейн';
    criteriaDraft = [
      'surface_forward_rms',
      'surface_forward_within',
      'surface_reverse_rms',
      'surface_reverse_within',
    ].map((metric) => ({
      ...blankRule(metric),
      limit: metric.endsWith('_rms') ? 0.12 : 96,
      distance_threshold_mm: 0.15,
    }));
    renderCriteriaDraft();
    if (!(await bindCriteria()) || gen !== generation) throw Error('Не удалось привязать учебную модель.');
    await freezeCriteria();
    if (gen !== generation) return;
    if (!criteriaFrozen) throw Error('Проверьте критерии.');
    stop();
    state();
    if (assignFiles(el('batchFiles'), queue)) el('batchFiles').dispatchEvent(new Event('change'));
    else useTrainingFiles(queue);
    el('batchScale').value = '1';
    el('batchAligned').checked = true;
    el('trainingSeries').hidden = false;
    el('batchOpen').onclick();
    await el('batchStart').onclick();
  } catch (e) {
    if (gen === generation) {
      stop();
      state(e.message, 'warn');
    }
  }
}
if (typeof window !== 'undefined') {
  let restore = [];
  window.addEventListener('beforeprint', () => {
    if (el('start').dataset.view === 'batch' && !document.body.classList.contains('printing-contest')) {
      el('juryPrint')?.dispatchEvent(new Event('reverse-lab-print'));
    }
    restore = Array.from(
      document.querySelectorAll('#geometryDetails:not([open]),#criteriaOutcome details:not([open])')
    );
    for (const node of restore) node.open = true;
  });
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-contest');
    for (const node of restore) node.open = false;
    restore = [];
  });
  document.addEventListener('click', (event) => {
    if (event.target.closest('#navigation a,#navigation button,.menu-shade')) closeNavigation();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && el('examplesToggle').getAttribute('aria-expanded') === 'true') {
      closeNavigation();
      el('examplesToggle').focus();
    }
  });
  document.querySelector('a[href="#methods"]').addEventListener('click', () => (el('methods').open = true));
  for (const card of document.querySelectorAll('.file-card')) {
    const input = el(card.dataset.file);
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      card.classList.add('drag');
    });
    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget)) card.classList.remove('drag');
    });
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag');
      const files = e.dataTransfer.files;
      if (
        files.length !== 1 ||
        !input.accept.split(',').some((ext) => files[0].name.toLowerCase().endsWith(ext))
      ) {
        state('Перетащите один файл подходящего формата (' + input.accept + ').', 'warn');
        return;
      }
      input.files = files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  for (const id of ['demo', 'masked', 'regDemo', 'surfaceDemo', 'large']) {
    const runExample = el(id).onclick;
    el(id).onclick = () => {
      for (const field of [...fileIds, 'regFile']) el(field).value = '';
      runExample();
      markExample(id);
    };
  }
  useTrainingFiles = mountBatch({
    getContext: () => ({
      frozen: criteriaFrozen,
      mesh: selected('mesh'),
      ref: selected('ref'),
      meshScale: Number(el('meshScale').value),
      refScale: Number(el('refScale').value),
      tol: decimalValue(el('tol')),
      radius: decimalValue(el('radius')),
    }),
    onReset() {
      detachJury();
    },
    inspect(file, ctx, series, id) {
      if (desk?.guardInspection(id, () => this.inspect(file, ctx, series, id))) return;
      clearExample();
      stop();
      clearReport();
      for (const field of fileIds) el(field).value = '';
      const format = file.name.split('.').at(-1).toLowerCase();
      builtIn = {
        scan: new File([file], id + '.' + format),
        mesh: ctx.mesh,
        ref: series.reference_sha256 ? ctx.ref : null,
      };
      el('scale').value = String(series.scan_mm_per_unit);
      el('meshScale').value = String(series.mesh_mm_per_unit);
      el('refScale').value = String(series.reference_mm_per_unit ?? '');
      el('tol').value = String(series.distance_threshold_mm);
      el('radius').value = String(series.radius_mm ?? 0.15);
      el('regFile').value = '';
      el('icp').checked = series.alignment === 'icp_requires_review';
      el('aligned').checked = !el('icp').checked;
      syncFiles();
      batchReviewFile = builtIn.scan;
      desk?.opening();
      el('run').onclick(true);
      if (!desk) el('status').scrollIntoView({ block: 'center' });
    },
    createWorker: createAnalysisWorker,
    evaluateCriteria,
    analyzeSubmission,
    criteriaFingerprint,
  });
  desk = mountDesk({
    selected,
    pickedWithoutTransfer,
    getReport: () => report,
    changeInput,
    closeNavigation,
    decimalValue,
  });
  mountJurySheet({getReport:()=>report,closeNavigation});
  mountPrintUX({ getReport: () => report });
  mountVerdictTools({ getReport: () => report });
  mountWorkbench({ desk, selected, getReport: () => report, applyPair, decimalValue });
  mountRubricUX({ draft: rubricDraft, validate: normalizeCriteria, selected, decimalValue });
  const demoLink = new URL(location.href);
  demoLink.search = '?start=contest';
  demoLink.hash = '';
  el('contestLink').href = demoLink.href;
  demoLink.search = '?start=empty';
  el('cleanContest').href = demoLink.href;
  const initial = new URLSearchParams(location.search).get('start');
  if (initial === 'contest') contestDemo();
  else if (initial === 'tab') tabDemo();
  else if (Object.hasOwn(examplesData, initial)) loadRealExample(initial);
}

  window.dispatchEvent(new Event('reverse-lab-ready'));
}
