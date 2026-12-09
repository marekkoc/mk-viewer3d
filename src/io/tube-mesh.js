// Triangle meshes of capped cylinders and spheres (vessel segments, centrelines, points).
//
//   const { points, triangles, radius } = tubeMesh({
//     cylinders: [[ax, ay, az, bx, by, bz, r], ...],   // axis start, end, radius
//     spheres: [[x, y, z, r], ...],                      // centre, radius
//   });
//
// points Float32Array (x, y, z), triangles Uint32Array (outward-facing), radius Float32Array:
// the radius of the cylinder / sphere each point belongs to (a point scalar for "colour by").
// Cylinders of zero length or radius are skipped.
//
// Created: 2026.12.09
// Updated: 2026.12.09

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
