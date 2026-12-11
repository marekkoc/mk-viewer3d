// TubeTK / ITK SpatialObject .tre vessel tree (text) -> triangle mesh: one smooth tube per vessel.
//
//   const { points, triangles, scalars, color, nTubes } = readTre(text);
//
// File: a scene of objects, each starting with "ObjectType = ..."; Tube objects have header lines
// (key = value), "PointDim = x y z r ..." (column names), "NPoints = N", "Points =" and then N
// lines of numbers (ASCII; binary points are not supported).
// Geometry (old TubeTK files, with ElementSpacing): a point is in index units of the image it was
// extracted from; physical = Offset + TransformMatrix * (ElementSpacing * point), radius in mm =
// r * ElementSpacing[0]. Files without ElementSpacing (ITK 5) have physical points (spacing 1).
// Parent (Group) transforms are not applied. ITK physical space is LPS: x and y are negated to get
// the RAS world of NiiVue, so a tree lies on its .mha / .nii image.
// Points closer than half the radius to the last kept point are dropped (TubeTK writes very dense
// centrelines). Output: points Float32Array, triangles Uint32Array, scalars { radius_mm },
// color [r, g, b] 0-255 if all tubes have the same colour (else null), nTubes.
//
// Created: 2026.12.11
// Updated: 2026.12.11

import { polylineTubeMesh } from "./tube-mesh.js";

const numbers = text => text.trim().split(/\s+/).filter(Boolean).map(Number);

// Tube objects: [{ header: { key: value }, rows: [[numbers], ...] }]
function parseTubes(text) {
  const lines = text.split(/\r?\n/);
  const tubes = [];
  let obj = null;
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(\w+)\s*=\s*(.*?)\s*$/.exec(lines[i]);
    if (!m) continue;
    const [, key, value] = m;
    if (key === "ObjectType") {
      obj = value === "Tube" ? { header: {}, rows: [] } : null;
      if (obj) tubes.push(obj);
      continue;
    }
    if (!obj) continue;
    obj.header[key] = value;
    if (key === "Points") {
      if (/^true$/i.test(obj.header.BinaryData ?? "")) throw new Error("tre: binary points are not supported");
      const n = Number(obj.header.NPoints);
      if (!(n >= 0)) throw new Error("tre: Points before NPoints");
      obj.rows = lines.slice(i + 1, i + 1 + n).map(numbers);
      i += n;
      obj = null;
    }
  }
  return tubes;
}

function tubeLine({ header, rows }) {
  const names = (header.PointDim ?? "x y z r").trim().split(/\s+/).map(s => s.toLowerCase());
  const col = ["x", "y", "z", "r"].map(c => names.indexOf(c));
  if (col.some(c => c < 0)) throw new Error(`tre: PointDim without x y z r (${header.PointDim})`);
  const spacing = header.ElementSpacing ? numbers(header.ElementSpacing) : [1, 1, 1];
  const offset = header.Offset ? numbers(header.Offset) : [0, 0, 0];
  const t = header.TransformMatrix ? numbers(header.TransformMatrix) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // axis a of the object points along t[3a .. 3a + 2] (ITK MetaIO); then LPS -> RAS
  const all = rows.map(row => {
    const v = [0, 1, 2].map(a => row[col[a]] * spacing[a]);
    const lps = [0, 1, 2].map(r => offset[r] + t[r] * v[0] + t[3 + r] * v[1] + t[6 + r] * v[2]);
    return [-lps[0], -lps[1], lps[2], row[col[3]] * spacing[0]];
  }).filter(q => q.every(Number.isFinite) && q[3] > 0);
  const near = (a, b, f) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= f * Math.min(a[3], b[3]);
  const line = [];
  all.forEach((q, i) => {
    const last = line[line.length - 1];
    if (!last || !near(q, last, i === all.length - 1 ? 0 : 0.5)) line.push(q);  // the end point is kept
  });
  return line;
}

export function readTre(text) {
  const tubes = parseTubes(text);
  if (!tubes.length) throw new Error("tre: no Tube objects");
  const lines = tubes.map(tubeLine).filter(l => l.length >= 2);
  if (!lines.length) throw new Error("tre: no tube has two or more points");
  const { points, triangles, radius } = polylineTubeMesh(lines);
  const colors = new Set(tubes.map(tb => tb.header.Color ?? ""));
  const one = colors.size === 1 ? numbers([...colors][0]) : [];
  const color = one.length >= 3 ? one.slice(0, 3).map(c => Math.round(Math.min(1, Math.max(0, c)) * 255)) : null;
  return { points, triangles, scalars: { radius_mm: radius }, color, nTubes: lines.length };
}
