// File formats: choose the volume-view loader from the file extension and name.
//
//   kindOf("brain.nii.gz")          -> "image"
//   kindOf("brain_mask.nii.gz")     -> "mask"   (NIfTI with "mask" as a word in the name)
//   await loadFile(view, file)      -> layer id (file: URL string or File)
//   await loadFile(view, file, { kind: "mask" })   -> force the kind (e.g. ?mask=...)
//   await loadFile(view, "a.raw", { askRaw })       -> askRaw(name, size) gives the .raw parameters
//                                                      (src/ui/raw-dialog.js); null = cancelled, no layer
//
// .npy and .raw images are converted to NIfTI in memory (src/io/raw-reader.js).
//
// Created: 2026.12.09
// Updated: 2026.12.09

import { npyToNifti, rawToNifti } from "./raw-reader.js";

export const IMAGE_EXTENSIONS = [".nii", ".nii.gz", ".npy", ".raw"];
export const MODEL_EXTENSIONS = [".vtp", ".stl", ".vtk", ".ves"];  // .vtk: legacy PolyData; .ves: vessel tree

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
  return null;
}

async function readBuffer(src) {
  if (typeof src !== "string") return src.arrayBuffer();
  const res = await fetch(src);
  if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

// .npy / .raw -> File "<name>.nii"; .raw needs parameters from askRaw (null: cancelled)
async function toNiftiFile(src, name, ext, askRaw) {
  const buffer = await readBuffer(src);
  let nii;
  if (ext === ".npy") {
    nii = npyToNifti(buffer);
  } else {
    if (!askRaw) throw new Error(`${name}: .raw needs its size and data type (no dialog given)`);
    const params = await askRaw(name, buffer.byteLength);
    if (!params) return null;
    nii = rawToNifti(buffer, params);
  }
  return new File([nii], `${name}.nii`);
}

export async function loadFile(view, src, { kind, askRaw, ...opts } = {}) {
  const name = fileName(src);
  const ext = extension(name);
  kind ??= kindOf(src);
  if (kind === "image" || kind === "mask") {
    if (!IMAGE_EXTENSIONS.includes(ext)) throw new Error(`${name}: ${kind === "image" ? "an image" : "a mask"} must be ${IMAGE_EXTENSIONS.join(", ")}`);
    if (ext === ".npy" || ext === ".raw") {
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
    // .ves: the colour written in the file wins; the palette colour is used if the file has none
    const palette = opts.color ? null : MODEL_COLORS[nextColor++ % MODEL_COLORS.length];
    if (ext === ".ves") return view.loadModel(src, { ...opts, fallbackColor: palette });
    return view.loadModel(src, { ...opts, color: opts.color ?? palette });
  }
  const all = [...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS].join(", ");
  throw new Error(`${name}: unsupported format (supported: ${all})`);
}
