import { triangle, buildTriangleBVH } from './core.mjs?v=210';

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
export function heatProbe(x, y, z, tree, work = { nodes: 0 }) {
  return Math.sqrt(heatQuery(x, y, z, tree, Infinity, work));
}
export function heatRaster(mesh, tree, view) {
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
export function heatPoint(view, depth, i) {
  const x = ((i % view.width) + 0.5 - view.cx) / view.k;
  const y = (view.cy - Math.floor(i / view.width) - 0.5) / view.k;
  const [u, v, w] = view.axes;
  return view.center.map((c, a) => c + x * u[a] + y * v[a] + depth * w[a]);
}
export function createHeatRenderer(meshes) {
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
