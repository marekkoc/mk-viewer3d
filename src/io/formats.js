// File formats: choose the volume-view loader from the file extension and name.
//
//   kindOf("brain.nii.gz")          -> "image"
//   kindOf("brain_mask.nii.gz")     -> "mask"   (NIfTI with "mask" as a word in the name)
//   await loadFile(view, file)      -> layer id (file: URL string or File)
//   await loadFile(view, file, { kind: "mask" })   -> force the kind (e.g. ?mask=...)
//   await loadFile(view, "a.raw", { askRaw })       -> askRaw(name, size) gives the .raw parameters
//                                                      (src/ui/raw-dialog.js); null = cancelled, no layer
//
// .npy and .raw images are converted to NIfTI in memory (src/io/raw-reader.js), .vti too
// (src/io/vti-reader.js). .mha (MetaImage, data in the file) is read by NiiVue itself.
// .tre (TubeTK vessel tree) -> tubes (src/io/tre-reader.js).
// .mat (MATLAB 5): one variable (askMat(name, vars) chooses if there are several, src/ui/mat-dialog.js);
// by shape: 3D array -> image; N x 3..32 array -> model, a centreline through columns 4-6
// (1-3 if fewer than 6 columns), drawn as a thin tube with balls; other 2D -> image (one slice).
// The + Image / + Mask / + Model buttons force the kind.
// DICOM: all files of one drop / choice go to dcm2niix together (src/io/dicom-loader.js),
//   await loadDicom(view, files)   -> [layer id] (one image per series)
// splitDicom(srcs) picks them out: .dcm, or files without a known extension that start like DICOM.
//
// Created: 2026.12.09
// Updated: 2026.12.11

import { npyToNifti, rawToNifti, arrayToNifti } from "./raw-reader.js";
import { vtiToNifti } from "./vti-reader.js";
import { isDicom, dicomToVolumes } from "./dicom-loader.js";
import { readMat } from "./mat-reader.js";
import { tubeMesh } from "./tube-mesh.js";

export const IMAGE_EXTENSIONS = [".nii", ".nii.gz", ".mha", ".npy", ".raw", ".vti"];  // .mha: read by NiiVue
const CONVERTED = [".npy", ".raw", ".vti"];  // converted to NIfTI in memory
export const MODEL_EXTENSIONS = [".vtp", ".stl", ".vtk", ".ves", ".tre"];  // .vtk: legacy PolyData; .ves, .tre: vessel trees
export const MAT_EXTENSION = ".mat";  // image or model, by the array shape
export const DICOM_EXTENSION = ".dcm";  // DICOM files without an extension are found by their content

// Default model colours and mask colour maps, used in turn when no colour is given.
const MODEL_COLORS = [[255, 200, 60], [80, 200, 255], [230, 80, 80], [120, 220, 120], [200, 130, 255]];
const MASK_COLORMAPS = ["red", "green", "blue"];
let nextColor = 0;
let nextMaskColor = 0;

// "mask" as a separate word: brain_mask.nii.gz, mask-liver.nii, scan.mask.nii.gz
const MASK_NAME = /(^|[_.-])mask([_.-]|$)/i;

export function fileName(src) {
  if (typeof src === "string") return decodeURIComponent(src.split(/[?#]/)[0].split("/").pop());
  return src.name;
}

export function extension(name) {
  const n = name.toLowerCase();
  if (n.endsWith(".nii.gz")) return ".nii.gz";
  const i = n.lastIndexOf(".");
  return i < 0 ? "" : n.slice(i);
}

export function kindOf(src) {
  const name = fileName(src);
  const ext = extension(name);
  if (IMAGE_EXTENSIONS.includes(ext)) return MASK_NAME.test(name.slice(0, -ext.length)) ? "mask" : "image";
  if (MODEL_EXTENSIONS.includes(ext)) return "model";
  if (ext === DICOM_EXTENSION) return "dicom";
  return null;
}

// srcs (URL strings or Files) -> { dicom: File[], other: srcs }; only Files are checked
// (a DICOM series is loaded from local files, not from URLs)
export async function splitDicom(srcs) {
  const known = [...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS, MAT_EXTENSION];
  const flags = await Promise.all(srcs.map(src =>
    typeof src !== "string" && !known.includes(extension(src.name)) ? isDicom(src) : false));
  return { dicom: srcs.filter((_, i) => flags[i]), other: srcs.filter((_, i) => !flags[i]) };
}

// DICOM files (one or more series) -> one image layer per series; kind "mask" loads them as masks
export async function loadDicom(view, files, { kind = "image", ...opts } = {}) {
  const ids = [];
  for (const { name, file } of await dicomToVolumes(files)) ids.push(await loadFile(view, file, { ...opts, kind, name }));
  return ids;
}

async function readBuffer(src) {
  if (typeof src !== "string") return src.arrayBuffer();
  const res = await fetch(src);
  if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

// .npy / .raw / .vti -> File "<name>.nii"; .raw needs parameters from askRaw (null: cancelled)
async function toNiftiFile(src, name, ext, askRaw) {
  const buffer = await readBuffer(src);
  let nii;
  if (ext === ".npy") {
    nii = npyToNifti(buffer);
  } else if (ext === ".vti") {
    nii = (await vtiToNifti(buffer, name)).nii;
  } else {
    if (!askRaw) throw new Error(`${name}: .raw needs its size and data type (no dialog given)`);
    const params = await askRaw(name, buffer.byteLength);
    if (!params) return null;
    nii = rawToNifti(buffer, params);
  }
  return new File([nii], `${name}.nii`);
}

// Centreline: points (rows) of an n x cols column-major array -> tube through them + balls at them.
function centrelineMesh(data, n, cols) {
  const c0 = cols >= 6 ? 3 : 0;
  const pts = Array.from({ length: n }, (_, i) => [0, 1, 2].map(k => data[i + n * (c0 + k)]));
  const lo = [0, 1, 2].map(k => Math.min(...pts.map(p => p[k])));
  const hi = [0, 1, 2].map(k => Math.max(...pts.map(p => p[k])));
  const r = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.005 || 0.5;
  const cylinders = pts.slice(1).map((b, i) => [...pts[i], ...b, r]);
  const { points, triangles } = tubeMesh({ cylinders, spheres: pts.map(p => [...p, 2 * r]) });
  return { points, triangles, scalars: {} };
}

async function loadMat(view, src, name, kind, opts, askMat) {
  const all = await readMat(await readBuffer(src));
  const vars = all.filter(v => v.data && v.data.length);
  if (!vars.length) {
    const skipped = all.map(v => `${v.name} (${v.className})`).join(", ") || "none";
    throw new Error(`${name}: no numeric arrays (variables: ${skipped})`);
  }
  let v = vars[0];
  if (vars.length > 1) {
    if (!askMat) throw new Error(`${name}: several variables (${vars.map(x => x.name).join(", ")}), no dialog given`);
    v = await askMat(name, vars);
    if (!v) return null;
  }
  const [n0, n1, n2 = 1, ...rest] = v.dims;
  if (rest.some(d => d > 1)) throw new Error(`${name}: ${v.name} is ${v.dims.join(" x ")}, only 2D and 3D arrays`);
  const label = `${name}: ${v.name}`;
  const isPoints = n2 === 1 && n0 >= 2 && n1 >= 3;
  kind ??= isPoints && n1 <= 32 ? "model" : "image";
  if (kind === "model") {
    if (!isPoints) throw new Error(`${name}: ${v.name} (${v.dims.join(" x ")}) is not a list of points (N x 3 or more columns)`);
    const color = opts.color ?? MODEL_COLORS[nextColor++ % MODEL_COLORS.length];
    return view.loadModel(null, { ...opts, name: label, color, geometry: centrelineMesh(v.data, n0, n1) });
  }
  const file = new File([arrayToNifti(v.data, [n0, n1, n2])], `${label}.nii`);
  return loadFile(view, file, { ...opts, kind, name: label });
}

export async function loadFile(view, src, { kind, askRaw, askMat, ...opts } = {}) {
  const name = fileName(src);
  const ext = extension(name);
  if (ext === MAT_EXTENSION) return loadMat(view, src, name, kind, opts, askMat);
  kind ??= kindOf(src);
  if (kind === "image" || kind === "mask") {
    if (!IMAGE_EXTENSIONS.includes(ext)) throw new Error(`${name}: ${kind === "image" ? "an image" : "a mask"} must be ${IMAGE_EXTENSIONS.join(", ")}`);
    if (CONVERTED.includes(ext)) {
      src = await toNiftiFile(src, name, ext, askRaw);
      if (!src) return null;
      opts = { name, ...opts };
    }
    if (kind === "image") return view.loadImage(src, opts);
    const color = opts.color ?? MASK_COLORMAPS[nextMaskColor++ % MASK_COLORMAPS.length];
    return view.loadMask(src, { ...opts, color });
  }
  if (kind === "model") {
    if (!MODEL_EXTENSIONS.includes(ext)) throw new Error(`${name}: a model must be ${MODEL_EXTENSIONS.join(", ")}`);
    // .ves, .tre: the colour written in the file wins; the palette colour is used if the file has none
    const palette = opts.color ? null : MODEL_COLORS[nextColor++ % MODEL_COLORS.length];
    if (ext === ".ves" || ext === ".tre") return view.loadModel(src, { ...opts, fallbackColor: palette });
    return view.loadModel(src, { ...opts, color: opts.color ?? palette });
  }
  if (ext === DICOM_EXTENSION) throw new Error(`${name}: DICOM files are loaded with loadDicom (all files of a series together)`);
  const all = [...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS, MAT_EXTENSION, DICOM_EXTENSION].join(", ");
  throw new Error(`${name}: unsupported format (supported: ${all})`);
}
