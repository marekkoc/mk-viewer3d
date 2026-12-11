// Triangle meshes of capped cylinders and spheres (vessel segments, centrelines, points).
//
//   const { points, triangles, radius } = tubeMesh({
//     cylinders: [[ax, ay, az, bx, by, bz, r], ...],   // axis start, end, radius
//     spheres: [[x, y, z, r], ...],                      // centre, radius
//   });
//   const { points, triangles, radius } = polylineTubeMesh([[[x, y, z, r], ...], ...]);
//
// points Float32Array (x, y, z), triangles Uint32Array (outward-facing), radius Float32Array:
// the radius of the cylinder / sphere each point belongs to (a point scalar for "colour by").
// Cylinders of zero length or radius are skipped.
// polylineTubeMesh: one smooth tube along each polyline (a ring at every point, the radius of
// that point; flat caps at both ends); rings follow the line without twisting (parallel transport).
//
// Created: 2026.12.09
// Updated: 2026.12.11

export function tubeMesh({ cylinders = [], spheres = [], sides = 12, rings = 6 } = {}) {
  // cylinder: 2 side rings + 2 cap rings + 2 cap centres; 4 triangles per side
  const cylVerts = sides * 4 + 2, cylTris = sides * 4;
  // sphere: 2 poles + (rings - 1) rings; 2 cap triangles + 2 per quad
  const sphVerts = 2 + (rings - 1) * sides, sphTris = 2 * sides * (rings - 1);
  const nVerts = cylinders.length * cylVerts + spheres.length * sphVerts;
  const points = new Float32Array(nVerts * 3);
  const radius = new Float32Array(nVerts);
  const triangles = new Uint32Array((cylinders.length * cylTris + spheres.length * sphTris) * 3);
  const cos = Array.from({ length: sides }, (_, i) => Math.cos((2 * Math.PI * i) / sides));
  const sin = Array.from({ length: sides }, (_, i) => Math.sin((2 * Math.PI * i) / sides));
  let p = 0, t = 0;
  const put = (x, y, z, r) => { points[3 * p] = x; points[3 * p + 1] = y; points[3 * p + 2] = z; radius[p++] = r; };
  const tri = (a, b, c) => { triangles[t++] = a; triangles[t++] = b; triangles[t++] = c; };

  for (const [ax, ay, az, bx, by, bz, r] of cylinders) {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len === 0 || !(r > 0)) continue;
    dx /= len; dy /= len; dz /= len;
    // u, v: unit vectors perpendicular to d, u x v = d
    const [hx, hy, hz] = Math.abs(dx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ux = dy * hz - dz * hy, uy = dz * hx - dx * hz, uz = dx * hy - dy * hx;
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul; uy /= ul; uz /= ul;
    const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    const ring = (cx, cy, cz) => {
      for (let i = 0; i < sides; i++) {
        put(cx + r * (cos[i] * ux + sin[i] * vx), cy + r * (cos[i] * uy + sin[i] * vy), cz + r * (cos[i] * uz + sin[i] * vz), r);
      }
    };
    const base = p;
    ring(ax, ay, az); ring(bx, by, bz);   // side
    ring(ax, ay, az); ring(bx, by, bz);   // caps (own vertices: sharp edge)
    put(ax, ay, az, r); put(bx, by, bz, r);
    const A = base, B = base + sides, CA = base + 2 * sides, CB = base + 3 * sides, MA = base + 4 * sides, MB = MA + 1;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      tri(A + i, A + j, B + i); tri(A + j, B + j, B + i); tri(MA, CA + j, CA + i); tri(MB, CB + i, CB + j);
    }
  }

  for (const [cx, cy, cz, r] of spheres) {
    if (!(r > 0)) continue;
    const north = p;
    put(cx, cy, cz + r, r);
    for (let k = 1; k < rings; k++) {
      const phi = (Math.PI * k) / rings, s = Math.sin(phi), c = Math.cos(phi);
      for (let i = 0; i < sides; i++) put(cx + r * s * cos[i], cy + r * s * sin[i], cz + r * c, r);
    }
    const south = p;
    put(cx, cy, cz - r, r);
    const at = (k, i) => north + 1 + (k - 1) * sides + (i % sides);   // ring k = 1 .. rings - 1
    for (let i = 0; i < sides; i++) {
      tri(north, at(1, i), at(1, i + 1));
      for (let k = 1; k < rings - 1; k++) { tri(at(k, i), at(k + 1, i), at(k + 1, i + 1)); tri(at(k, i), at(k + 1, i + 1), at(k, i + 1)); }
      tri(at(rings - 1, i), south, at(rings - 1, i + 1));
    }
  }
  return { points: points.subarray(0, 3 * p), triangles: triangles.subarray(0, t), radius: radius.subarray(0, p) };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const l = Math.hypot(...a); return l > 0 ? a.map(x => x / l) : null; };

// a unit vector perpendicular to unit vector d
const perpendicular = d => unit(cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));

export function polylineTubeMesh(lines, { sides = 12 } = {}) {
  // drop repeated points; lines with < 2 points are skipped
  lines = lines.map(l => l.filter((q, i) => i === 0 || Math.hypot(...sub(q, l[i - 1])) > 0)).filter(l => l.length >= 2);
  const nVerts = lines.reduce((s, l) => s + l.length * sides + 2 * (sides + 1), 0);
  const nTris = lines.reduce((s, l) => s + (l.length - 1) * 2 * sides + 2 * sides, 0);
  const points = new Float32Array(nVerts * 3);
  const radius = new Float32Array(nVerts);
  const triangles = new Uint32Array(nTris * 3);
  const cos = Array.from({ length: sides }, (_, i) => Math.cos((2 * Math.PI * i) / sides));
  const sin = Array.from({ length: sides }, (_, i) => Math.sin((2 * Math.PI * i) / sides));
  let p = 0, t = 0;
  const put = (x, y, z, r) => { points[3 * p] = x; points[3 * p + 1] = y; points[3 * p + 2] = z; radius[p++] = r; };
  const tri = (a, b, c) => { triangles[t++] = a; triangles[t++] = b; triangles[t++] = c; };

  for (const line of lines) {
    const n = line.length;
    // tangent at each point: towards the next point (ends) or from the previous to the next
    const dirs = line.map((q, i) => unit(sub(line[Math.min(i + 1, n - 1)], line[Math.max(i - 1, 0)])));
    const frames = [];
    let u = perpendicular(dirs[0]);
    for (let i = 0; i < n; i++) {
      const d = dirs[i] ?? dirs[i - 1];
      // parallel transport: the previous u without its component along d
      u = unit(sub(u, d.map(x => x * dot(u, d)))) ?? perpendicular(d);
      frames.push([u, cross(d, u)]);
    }
    const ring = (q, [u, v]) => {
      for (let k = 0; k < sides; k++) {
        put(q[0] + q[3] * (cos[k] * u[0] + sin[k] * v[0]), q[1] + q[3] * (cos[k] * u[1] + sin[k] * v[1]),
            q[2] + q[3] * (cos[k] * u[2] + sin[k] * v[2]), q[3]);
      }
    };
    const base = p;
    line.forEach((q, i) => ring(q, frames[i]));
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * sides, b = a + sides;
      for (let k = 0; k < sides; k++) {
        const j = (k + 1) % sides;
        tri(a + k, a + j, b + k); tri(a + j, b + j, b + k);
      }
    }
    // caps: own ring (sharp edge) and a centre point
    for (const [i, flip] of [[0, true], [n - 1, false]]) {
      const capRing = p;
      ring(line[i], frames[i]);
      const c = p;
      put(line[i][0], line[i][1], line[i][2], line[i][3]);
      for (let k = 0; k < sides; k++) {
        const j = (k + 1) % sides;
        if (flip) tri(c, capRing + j, capRing + k); else tri(c, capRing + k, capRing + j);
      }
    }
  }
  return { points: points.subarray(0, 3 * p), triangles: triangles.subarray(0, t), radius: radius.subarray(0, p) };
}
