// VTK XML file readers (IO only, no rendering), built on the vtk.js XMLPolyDataReader bundle.
//
// readVtp(buffer) -> { points, triangles, scalars }
//   points:    Float32Array, xyz per point (world units of the file, usually mm)
//   triangles: Uint32Array, 3 point indices per triangle (polygons fanned, strips unrolled)
//   scalars:   { name: Float32Array } - point data arrays with one component
//
// Lines and vertices are ignored (NiiVue draws triangles); write tubes for vessel centrelines.
//
// Created: 2026.12.09
// Updated: 2026.12.09

import vtkXMLPolyDataReader from "../../lib/vtk.js/vtk-xml-polydata-reader.mjs";

// vtk.js cell array layout: [n, i0, ..., i(n-1), n, ...]
function cellsToTriangles(cells, out, isStrip) {
  for (let k = 0; k < cells.length; ) {
    const n = cells[k];
    const ids = cells.subarray(k + 1, k + 1 + n);
    if (isStrip) {
      for (let i = 0; i + 2 < n; i++) {
        // keep a consistent winding order along the strip
        if (i % 2 === 0) out.push(ids[i], ids[i + 1], ids[i + 2]);
        else out.push(ids[i + 1], ids[i], ids[i + 2]);
      }
    } else {
      for (let i = 1; i + 1 < n; i++) out.push(ids[0], ids[i], ids[i + 1]);
    }
    k += n + 1;
  }
}

export function readVtp(buffer) {
  const reader = vtkXMLPolyDataReader.newInstance();
  reader.parseAsArrayBuffer(buffer);
  const poly = reader.getOutputData(0);
  if (!poly || !poly.getPoints()) throw new Error("readVtp: no points in file");

  const points = new Float32Array(poly.getPoints().getData());
  const tris = [];
  cellsToTriangles(poly.getPolys().getData(), tris, false);
  cellsToTriangles(poly.getStrips().getData(), tris, true);
  if (tris.length === 0) throw new Error("readVtp: no polygons or strips (lines only?)");

  const scalars = {};
  const pd = poly.getPointData();
  for (let i = 0; i < pd.getNumberOfArrays(); i++) {
    const arr = pd.getArrayByIndex(i);
    if (arr.getNumberOfComponents() === 1) scalars[arr.getName()] = new Float32Array(arr.getData());
  }
  return { points, triangles: new Uint32Array(tris), scalars };
}
