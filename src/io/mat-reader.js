// MATLAB 5 .mat files (Level 5, also compressed): numeric and logical arrays.
//
//   const vars = await readMat(buffer);
//   // -> [{ name: "xList", dims: [48, 20], className: "double", data: Float64Array }, ...]
//   //    unsupported variables (struct, cell, char, sparse) as { name, dims, className, data: null }
//
// data is in MATLAB order: the first index changes fastest (column-major), like NIfTI x.
// int64 / uint64 become Float64Array; logical becomes Uint8Array; of complex arrays the real part.
// MATLAB 7.3 files (HDF5) and big-endian files are not supported.
//
// Created: 2026.12.09
// Updated: 2026.12.09

// data element types (miINT8 ...): typed array of the stored values
const MI = { 1: Int8Array, 2: Uint8Array, 3: Int16Array, 4: Uint16Array, 5: Int32Array, 6: Uint32Array,
             7: Float32Array, 9: Float64Array, 12: BigInt64Array, 13: BigUint64Array };
const MI_MATRIX = 14, MI_COMPRESSED = 15;
// array classes (mxDOUBLE_CLASS ...): name, typed array of the result
const MX = { 6: ["double", Float64Array], 7: ["single", Float32Array], 8: ["int8", Int8Array], 9: ["uint8", Uint8Array],
             10: ["int16", Int16Array], 11: ["uint16", Uint16Array], 12: ["int32", Int32Array], 13: ["uint32", Uint32Array],
             14: ["int64", Float64Array], 15: ["uint64", Float64Array] };
const MX_OTHER = { 1: "cell", 2: "struct", 3: "object", 4: "char", 5: "sparse" };

const pad8 = n => (n + 7) & ~7;

// one data element at offset o: { type, start, size, next }
function element(view, o) {
  const first = view.getUint32(o, true);
  if (first >>> 16) return { type: first & 0xffff, start: o + 4, size: first >>> 16, next: o + 8 };  // small element
  const size = view.getUint32(o + 4, true);
  return { type: first, start: o + 8, size, next: o + 8 + (first === MI_COMPRESSED ? size : pad8(size)) };
}

function values(buffer, e) {
  const Arr = MI[e.type];
  if (!Arr) throw new Error(`mat: unsupported data type ${e.type}`);
  return new Arr(buffer.slice(e.start, e.start + e.size));  // copy: aligned
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Response(stream).arrayBuffer();
}

function readMatrix(buffer, e) {
  const view = new DataView(buffer);
  const flagsEl = element(view, e.start);
  const flags = view.getUint32(flagsEl.start, true);
  const cls = flags & 0xff, logical = (flags & 0x200) !== 0;
  const dimsEl = element(view, flagsEl.next);
  const dims = [...values(buffer, dimsEl)];
  const nameEl = element(view, dimsEl.next);
  const name = new TextDecoder().decode(new Uint8Array(buffer, nameEl.start, nameEl.size));
  if (!MX[cls]) return { name, dims, className: MX_OTHER[cls] ?? `class ${cls}`, data: null };
  const [className, Out] = logical ? ["logical", Uint8Array] : MX[cls];
  const stored = values(buffer, element(view, nameEl.next));
  const data = new Out(stored.length);
  if (stored instanceof BigInt64Array || stored instanceof BigUint64Array) stored.forEach((v, i) => { data[i] = Number(v); });
  else data.set(stored);
  return { name, dims, className, data };
}

export async function readMat(buffer) {
  const head = new TextDecoder("latin1").decode(new Uint8Array(buffer, 0, Math.min(128, buffer.byteLength)));
  if (!head.startsWith("MATLAB 5.0 MAT-file")) {
    if (head.startsWith("MATLAB 7.3 MAT-file")) throw new Error("mat: MATLAB 7.3 (HDF5) files are not supported; save with -v7");
    throw new Error("mat: not a MATLAB 5 .mat file");
  }
  if (head.slice(126, 128) !== "IM") throw new Error("mat: big-endian .mat files are not supported");
  const vars = [];
  const view = new DataView(buffer);
  for (let o = 128; o + 8 <= buffer.byteLength;) {
    const e = element(view, o);
    if (e.type === MI_MATRIX) {
      vars.push(readMatrix(buffer, e));
    } else if (e.type === MI_COMPRESSED) {
      const inner = await inflate(new Uint8Array(buffer, e.start, e.size));
      const ie = element(new DataView(inner), 0);
      if (ie.type === MI_MATRIX) vars.push(readMatrix(inner, ie));
    }
    o = e.next;
  }
  return vars;
}
