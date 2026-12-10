// NumPy .npy and headerless .raw images -> NIfTI-1 (.nii) in memory, for NiiVue.
//
//   const nii = npyToNifti(buffer);                     // ArrayBuffer of a .nii file
//   const nii = rawToNifti(buffer, { dims: [256, 256, 256], dtype: "uint8",
//                                    littleEndian: true, spacing: [1, 1, 1], offset: 0 });
//   const nii = arrayToNifti(float32Array, [nx, ny, nz]);   // e.g. a .mat variable
//   const nii = arrayToNifti(data, dims, spacing, affine);  // affine: 3 rows [a, b, c, t] (sform), e.g. .vti
//
// Axis order as in nibabel and mk_vtk (mk_vtk.io_numpy.load):
// - .npy: array shape (x, y, z) or (x, y); fortran_order is respected, C-order arrays are reordered;
// - .raw: x changes fastest, then y, then z (order="F"); "offset" bytes of a header are skipped.
// Voxel size of .npy is 1 mm; the NIfTI output is little-endian with an sform of the voxel size.
//
// Created: 2026.12.09
// Updated: 2026.12.10

// name -> [NIfTI datatype code, typed array]
export const DTYPES = {
  uint8: [2, Uint8Array], int8: [256, Int8Array],
  uint16: [512, Uint16Array], int16: [4, Int16Array],
  uint32: [768, Uint32Array], int32: [8, Int32Array],
  float32: [16, Float32Array], float64: [64, Float64Array],
};

// .npy descr kind + size -> DTYPES name ("b1": bool, read as uint8)
const NPY_TYPES = { b1: "uint8", u1: "uint8", i1: "int8", u2: "uint16", i2: "int16",
                    u4: "uint32", i4: "int32", f4: "float32", f8: "float64" };

const HOST_LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export function bytesPerVoxel(dtype) {
  const t = DTYPES[dtype];
  if (!t) throw new Error(`unknown data type: ${dtype} (use ${Object.keys(DTYPES).join(", ")})`);
  return t[1].BYTES_PER_ELEMENT;
}

// bytes [start, start + n * size) -> typed array in host byte order
function typedArray(buffer, start, n, dtype, littleEndian) {
  const Arr = DTYPES[dtype][1];
  const size = Arr.BYTES_PER_ELEMENT;
  const bytes = new Uint8Array(buffer.slice(start, start + n * size));  // copy: aligned, swappable
  if (size > 1 && littleEndian !== HOST_LITTLE) {
    for (let i = 0; i < bytes.length; i += size) {
      for (let a = i, b = i + size - 1; a < b; a++, b--) [bytes[a], bytes[b]] = [bytes[b], bytes[a]];
    }
  }
  return new Arr(bytes.buffer);
}

// NIfTI-1 single file: 348-byte header + 4 bytes (no extensions) + data.
// affine (optional): sform rows [[a, b, c, tx], [d, e, f, ty], [g, h, i, tz]] voxel (i, j, k) -> mm;
// default: the voxel size on the diagonal, origin 0.
function makeNifti(data, dtype, [nx, ny, nz], [sx, sy, sz], affine = null) {
  if (!HOST_LITTLE) throw new Error("big-endian hosts are not supported");
  const out = new ArrayBuffer(352 + data.byteLength);
  const v = new DataView(out);
  v.setInt32(0, 348, true);                                   // sizeof_hdr
  [3, nx, ny, nz, 1, 1, 1, 1].forEach((d, i) => v.setInt16(40 + 2 * i, d, true));   // dim
  v.setInt16(70, DTYPES[dtype][0], true);                     // datatype
  v.setInt16(72, 8 * data.BYTES_PER_ELEMENT, true);           // bitpix
  [1, sx, sy, sz, 1, 1, 1, 1].forEach((p, i) => v.setFloat32(76 + 4 * i, p, true));  // pixdim
  v.setFloat32(108, 352, true);                               // vox_offset
  v.setFloat32(112, 1, true);                                 // scl_slope
  v.setUint8(123, 2);                                         // xyzt_units: mm
  v.setInt16(254, 1, true);                                   // sform_code: scanner
  (affine ?? [[sx, 0, 0, 0], [0, sy, 0, 0], [0, 0, sz, 0]]).forEach((row, r) =>
    row.forEach((x, i) => v.setFloat32(280 + 16 * r + 4 * i, x, true)));          // srow_x, y, z
  [0x6e, 0x2b, 0x31, 0].forEach((c, i) => v.setUint8(344 + i, c));                 // magic "n+1"
  new Uint8Array(out, 352).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return out;
}

// typed array (x changes fastest) -> .nii; Float64Array is stored as float32
export function arrayToNifti(data, dims, spacing = [1, 1, 1], affine = null) {
  if (data instanceof Float64Array) data = Float32Array.from(data);
  const dtype = Object.keys(DTYPES).find(k => data instanceof DTYPES[k][1]);
  if (!dtype) throw new Error(`unsupported array type: ${data.constructor.name}`);
  return makeNifti(data, dtype, dims, spacing, affine);
}

export function rawToNifti(buffer, { dims, dtype, littleEndian = true, spacing = [1, 1, 1], offset = 0 }) {
  const n = dims[0] * dims[1] * dims[2];
  const need = offset + n * bytesPerVoxel(dtype);
  if (need !== buffer.byteLength) {
    throw new Error(`raw: ${dims.join(" x ")} ${dtype} + ${offset} header bytes = ${need} bytes, file has ${buffer.byteLength}`);
  }
  return makeNifti(typedArray(buffer, offset, n, dtype, littleEndian), dtype, dims, spacing);
}

export function npyToNifti(buffer) {
  const u8 = new Uint8Array(buffer);
  const magic = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59];  // \x93NUMPY
  if (!magic.every((b, i) => u8[i] === b)) throw new Error("npy: not a NumPy .npy file");
  const v = new DataView(buffer);
  const major = u8[6];
  const [headerLen, headerStart] = major === 1 ? [v.getUint16(8, true), 10] : [v.getUint32(8, true), 12];
  const header = new TextDecoder("latin1").decode(u8.subarray(headerStart, headerStart + headerLen));

  const descr = header.match(/'descr':\s*'([<>|=])(\w\d+)'/);
  const fortran = header.match(/'fortran_order':\s*(True|False)/);
  const shapeText = header.match(/'shape':\s*\(([^)]*)\)/);
  if (!descr || !fortran || !shapeText) throw new Error(`npy: cannot read header: ${header.trim()}`);
  const dtype = NPY_TYPES[descr[2]];
  if (!dtype) throw new Error(`npy: unsupported data type ${descr[1]}${descr[2]} (use ${Object.keys(NPY_TYPES).join(", ")})`);
  const shape = shapeText[1].split(",").map(s => s.trim()).filter(Boolean).map(Number);
  if (shape.length < 2 || shape.length > 3) throw new Error(`npy: need a 2D or 3D array, got shape (${shape.join(", ")})`);
  const dims = [shape[0], shape[1], shape[2] ?? 1];
  const littleEndian = descr[1] === "<" || descr[1] === "|" || (descr[1] === "=" && HOST_LITTLE);

  const n = dims[0] * dims[1] * dims[2];
  const start = headerStart + headerLen;
  if (start + n * bytesPerVoxel(dtype) > buffer.byteLength) throw new Error("npy: file shorter than its shape");
  let data = typedArray(buffer, start, n, dtype, littleEndian);
  if (fortran[1] === "False" && dims[1] * dims[2] > 1) {
    // C order: z changes fastest -> reorder so that x changes fastest (NIfTI)
    const [nx, ny, nz] = dims;
    const out = new data.constructor(n);
    for (let x = 0; x < nx; x++) {
      for (let y = 0; y < ny; y++) {
        const src = (x * ny + y) * nz;
        for (let z = 0; z < nz; z++) out[x + nx * (y + ny * z)] = data[src + z];
      }
    }
    data = out;
  }
  return makeNifti(data, dtype, dims, [1, 1, 1]);
}
