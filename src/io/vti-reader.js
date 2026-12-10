// VTK XML ImageData (.vti) -> NIfTI-1 (.nii) in memory, for NiiVue. No library: the XML is parsed
// with DOMParser, zlib blocks are inflated with the browser's DecompressionStream.
//
//   const { nii, name, dims, spacing } = await vtiToNifti(buffer);   // nii: ArrayBuffer of a .nii file
//
// Supported (vtkXMLImageDataWriter, e.g. mk_vtk.image.write_vti): DataArray format ascii, binary
// (base64) and appended (base64 or raw); no compression or vtkZLibDataCompressor; header_type
// UInt32 or UInt64; little-endian data. Read: the active point scalars (PointData Scalars="..."),
// else the first point data array; one component per voxel.
// Not supported (clear error): LZ4 / LZMA compression, big-endian data, cell data only,
// several components (e.g. RGB, vectors).
// Geometry: voxel (i, j, k) -> Origin + Direction * Spacing * (Extent start + (i, j, k)), in mm,
// written as the NIfTI sform (same world coordinates as the .vtp models from mk_vtk).
//
// Created: 2026.12.10
// Updated: 2026.12.10

import { arrayToNifti } from "./raw-reader.js";

const TYPES = {
  Int8: Int8Array, UInt8: Uint8Array, Int16: Int16Array, UInt16: Uint16Array,
  Int32: Int32Array, UInt32: Uint32Array, Int64: BigInt64Array, UInt64: BigUint64Array,
  Float32: Float32Array, Float64: Float64Array,
};

const numbers = text => (text ?? "").trim().split(/\s+/).filter(Boolean).map(Number);

function base64Bytes(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readUint(bytes, offset, size) {
  const v = new DataView(bytes.buffer, bytes.byteOffset + offset, size);
  return size === 8 ? Number(v.getBigUint64(0, true)) : v.getUint32(0, true);
}

// Compressed data: header [nBlocks, blockSize, lastBlockSize, compressed size of each block],
// then the zlib blocks one after another. Returns the uncompressed bytes.
async function inflateBlocks(header, data, hs) {
  const n = readUint(header, 0, hs);
  const sizes = Array.from({ length: n }, (_, b) => readUint(header, (3 + b) * hs, hs));
  const parts = [];
  let at = 0;
  for (const size of sizes) {
    parts.push(await inflate(data.subarray(at, at + size)));
    at += size;
  }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Base64 text of one array (inline "binary" or appended "base64").
// Uncompressed: header and data are one base64 stream. Compressed: the header is encoded on its own
// (ends with its own padding), the blocks follow as a second stream.
async function decodeBase64(text, hs, compressed) {
  text = text.replace(/\s+/g, "");
  // the first number of the header: byte count (uncompressed) or number of blocks (compressed);
  // the text may go on with the next appended arrays, so only this array's characters are decoded
  const first = readUint(base64Bytes(text.slice(0, 4 * Math.ceil(hs / 3) + 4)), 0, hs);
  if (!compressed) {
    const bytes = base64Bytes(text.slice(0, 4 * Math.ceil((hs + first) / 3)));
    return bytes.subarray(hs, hs + first);
  }
  const n = first;
  const headerChars = 4 * Math.ceil(((3 + n) * hs) / 3);
  const header = base64Bytes(text.slice(0, headerChars));
  const total = Array.from({ length: n }, (_, b) => readUint(header, (3 + b) * hs, hs)).reduce((s, x) => s + x, 0);
  const data = base64Bytes(text.slice(headerChars, headerChars + 4 * Math.ceil(total / 3)));
  return inflateBlocks(header, data, hs);
}

// Raw appended bytes starting at the array's offset.
async function decodeRaw(bytes, hs, compressed) {
  if (!compressed) return bytes.subarray(hs, hs + readUint(bytes, 0, hs));
  const n = readUint(bytes, 0, hs);
  const headerSize = (3 + n) * hs;
  return inflateBlocks(bytes.subarray(0, headerSize), bytes.subarray(headerSize), hs);
}

export async function vtiToNifti(buffer, name = "image.vti") {
  const all = new Uint8Array(buffer);
  // windows-1252 / latin1: one character per byte, so text indices are byte offsets
  const text = new TextDecoder("latin1").decode(all);
  const appendedAt = text.indexOf("<AppendedData");
  const xml = appendedAt < 0 ? text : `${text.slice(0, appendedAt)}</VTKFile>`;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error(`${name}: not a valid VTK XML file`);
  const root = doc.documentElement;
  if (root.nodeName !== "VTKFile" || root.getAttribute("type") !== "ImageData") {
    throw new Error(`${name}: not VTK ImageData (type="${root.getAttribute("type")}")`);
  }
  if ((root.getAttribute("byte_order") ?? "LittleEndian") !== "LittleEndian") {
    throw new Error(`${name}: big-endian .vti files are not supported`);
  }
  const compressor = root.getAttribute("compressor") ?? "";
  if (compressor && compressor !== "vtkZLibDataCompressor") {
    throw new Error(`${name}: compressor ${compressor} is not supported (use zlib or none)`);
  }
  const hs = root.getAttribute("header_type") === "UInt64" ? 8 : 4;

  const image = root.querySelector("ImageData");
  const pieces = image.querySelectorAll("Piece");
  if (pieces.length !== 1) throw new Error(`${name}: ${pieces.length} pieces, only one is supported`);
  const extent = numbers(pieces[0].getAttribute("Extent") ?? image.getAttribute("WholeExtent"));
  const dims = [0, 1, 2].map(a => extent[2 * a + 1] - extent[2 * a] + 1);
  const origin = numbers(image.getAttribute("Origin") || "0 0 0");
  const spacing = numbers(image.getAttribute("Spacing") || "1 1 1");
  const dir = numbers(image.getAttribute("Direction") || "1 0 0 0 1 0 0 0 1");

  const pointData = pieces[0].querySelector("PointData");
  const arrays = [...(pointData?.querySelectorAll(":scope > DataArray") ?? [])];
  if (!arrays.length) throw new Error(`${name}: no point data (cell data images are not supported)`);
  const active = pointData.getAttribute("Scalars");
  const array = arrays.find(a => a.getAttribute("Name") === active) ?? arrays[0];
  const arrayName = array.getAttribute("Name") ?? "";
  const type = array.getAttribute("type");
  const Arr = TYPES[type];
  if (!Arr) throw new Error(`${name}: data type ${type} is not supported`);
  const components = Number(array.getAttribute("NumberOfComponents") ?? 1);
  if (components !== 1) throw new Error(`${name}: ${arrayName} has ${components} components, only 1 is supported`);
  const count = dims[0] * dims[1] * dims[2];

  const format = array.getAttribute("format");
  let values;
  if (format === "ascii") {
    const n = numbers(array.textContent);
    values = Arr === BigInt64Array || Arr === BigUint64Array ? Float64Array.from(n) : Arr.from(n);
  } else {
    let bytes;
    const compressed = compressor !== "";
    if (format === "binary") {
      bytes = await decodeBase64(array.textContent, hs, compressed);
    } else if (format === "appended") {
      if (appendedAt < 0) throw new Error(`${name}: appended array but no AppendedData`);
      const tagEnd = text.indexOf(">", appendedAt);
      const encoding = /encoding="(\w+)"/.exec(text.slice(appendedAt, tagEnd))?.[1] ?? "raw";
      const start = text.indexOf("_", tagEnd) + 1 + Number(array.getAttribute("offset") ?? 0);
      if (encoding === "base64") {
        const end = text.indexOf("<", start);
        bytes = await decodeBase64(text.slice(start, end < 0 ? undefined : end), hs, compressed);
      } else {
        bytes = await decodeRaw(all.subarray(start), hs, compressed);
      }
    } else {
      throw new Error(`${name}: DataArray format "${format}" is not supported`);
    }
    if (bytes.length < count * Arr.BYTES_PER_ELEMENT) {
      throw new Error(`${name}: ${arrayName} has ${bytes.length} bytes, ${dims.join(" x ")} ${type} needs ${count * Arr.BYTES_PER_ELEMENT}`);
    }
    values = new Arr(bytes.slice(0, count * Arr.BYTES_PER_ELEMENT).buffer);  // copy: aligned
    if (values instanceof BigInt64Array || values instanceof BigUint64Array) values = Float64Array.from(values, Number);
  }
  if (values.length !== count) throw new Error(`${name}: ${values.length} values, ${dims.join(" x ")} needs ${count}`);

  // sform: columns = Direction columns * spacing; translation = origin + that * extent start
  const m = [0, 1, 2].map(r => [0, 1, 2].map(c => dir[3 * r + c] * spacing[c]));
  const start0 = [extent[0], extent[2], extent[4]];
  const affine = m.map((row, r) => [...row, origin[r] + row.reduce((s, x, c) => s + x * start0[c], 0)]);
  return { nii: arrayToNifti(values, dims, spacing, affine), name: arrayName, dims, spacing };
}
