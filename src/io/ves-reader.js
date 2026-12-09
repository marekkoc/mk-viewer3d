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

import { tubeMesh } from "./tube-mesh.js";

export function readVes(text, { scale = 1000 } = {}) {
  const rows = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    .map(l => l.split(/[\s,]+/).map(Number));
  let color = null;
  if (rows.length && rows[0].length === 3) {
    const rgb = rows.shift();
    const max = Math.max(...rgb) > 1 ? 1 : 255;
    color = rgb.map(c => Math.round(Math.min(255, Math.max(0, c * max))));
  }
  const cylinders = rows.filter(r => r.length >= 7 && r.slice(0, 7).every(Number.isFinite))
    .map(r => r.slice(0, 7).map(v => v * scale));
  if (!cylinders.length) throw new Error("ves: no segments (expected lines: xp yp zp xk yk zk r)");
  const { points, triangles, radius } = tubeMesh({ cylinders });
  return { points, triangles, scalars: { [scale === 1000 ? "radius_mm" : "radius"]: radius }, color };
}
