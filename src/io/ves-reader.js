// .ves vessel tree (text) -> triangle mesh of capped cylinders, one per segment.
//
//   const { points, triangles, scalars, color } = readVes(text);   // scale: 1000 (metres -> mm)
//
// File format:
//   line 1: colour R G B (0-1, or 0-255 if any value > 1), e.g. "1 0 0"
//   then one segment per line: xp yp zp xk yk zk r  (start, end, radius; metres)
// Numbers are separated by spaces or commas. Without a colour line, color is null.
// Output: points Float32Array (x, y, z), triangles Uint32Array, scalars { radius_mm: Float32Array }
// (radius per point; named "radius" if scale is not 1000), color [r, g, b] 0-255 or null.
//
// Created: 2026.12.09
// Updated: 2026.12.09

const SIDES = 12;

export function readVes(text, { scale = 1000 } = {}) {
  const rows = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    .map(l => l.split(/[\s,]+/).map(Number));
  let color = null;
  if (rows.length && rows[0].length === 3) {
    const rgb = rows.shift();
    const max = Math.max(...rgb) > 1 ? 1 : 255;
    color = rgb.map(c => Math.round(Math.min(255, Math.max(0, c * max))));
  }
  const segs = rows.filter(r => r.length >= 7 && r.slice(0, 7).every(Number.isFinite));
  if (!segs.length) throw new Error("ves: no segments (expected lines: xp yp zp xk yk zk r)");

  // per segment: 2 side rings + 2 cap rings + 2 cap centres; 2 side + 2 cap triangles per side
  const nv = SIDES * 4 + 2;
  const points = new Float32Array(segs.length * nv * 3);
  const radius = new Float32Array(segs.length * nv);
  const triangles = new Uint32Array(segs.length * SIDES * 4 * 3);
  const cos = Array.from({ length: SIDES }, (_, i) => Math.cos((2 * Math.PI * i) / SIDES));
  const sin = Array.from({ length: SIDES }, (_, i) => Math.sin((2 * Math.PI * i) / SIDES));
  let p = 0, t = 0, base = 0;
  const put = (x, y, z, r) => { points[3 * p] = x; points[3 * p + 1] = y; points[3 * p + 2] = z; radius[p++] = r; };

  for (const s of segs) {
    const [ax, ay, az, bx, by, bz, r] = s.slice(0, 7).map(v => v * scale);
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
      for (let i = 0; i < SIDES; i++) {
        const ox = r * (cos[i] * ux + sin[i] * vx), oy = r * (cos[i] * uy + sin[i] * vy), oz = r * (cos[i] * uz + sin[i] * vz);
        put(cx + ox, cy + oy, cz + oz, r);
      }
    };
    ring(ax, ay, az); ring(bx, by, bz);   // side: base, base + SIDES
    ring(ax, ay, az); ring(bx, by, bz);   // caps (own vertices: sharp edge)
    put(ax, ay, az, r); put(bx, by, bz, r);
    const A = base, B = base + SIDES, CA = base + 2 * SIDES, CB = base + 3 * SIDES, MA = base + 4 * SIDES, MB = MA + 1;
    for (let i = 0; i < SIDES; i++) {
      const j = (i + 1) % SIDES;
      triangles.set([A + i, A + j, B + i, A + j, B + j, B + i, MA, CA + j, CA + i, MB, CB + i, CB + j], t);
      t += 12;
    }
    base += nv;
  }
  return {
    points: points.subarray(0, 3 * p),
    triangles: triangles.subarray(0, t),
    scalars: { [scale === 1000 ? "radius_mm" : "radius"]: radius.subarray(0, p) },
    color,
  };
}
