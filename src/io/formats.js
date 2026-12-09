// File formats: choose the volume-view loader from the file extension and name.
//
//   kindOf("brain.nii.gz")          -> "image"
//   kindOf("brain_mask.nii.gz")     -> "mask"   (NIfTI with "mask" as a word in the name)
//   await loadFile(view, file)      -> layer id (file: URL string or File)
//   await loadFile(view, file, { kind: "mask" })   -> force the kind (e.g. ?mask=...)
//
// Created: 2026.12.09
// Updated: 2026.12.09

export const IMAGE_EXTENSIONS = [".nii", ".nii.gz"];
export const MODEL_EXTENSIONS = [".vtp", ".stl", ".vtk"];  // .vtk: legacy PolyData

// Default model colours and mask colour maps, used in turn when no colour is given.
const MODEL_COLORS = [[255, 200, 60], [80, 200, 255], [230, 80, 80], [120, 220, 120], [200, 130, 255]];
const MASK_COLORMAPS = ["red", "green", "blue"];
let nextColor = 0;
let nextMaskColor = 0;

// "mask" as a separate word: brain_mask.nii.gz, mask-vessels.nii, bg01.mask.nii.gz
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

export async function loadFile(view, src, { kind, ...opts } = {}) {
  const name = fileName(src);
  const ext = extension(name);
  kind ??= kindOf(src);
  if (kind === "image" || kind === "mask") {
    if (!IMAGE_EXTENSIONS.includes(ext)) throw new Error(`${name}: ${kind === "image" ? "an image" : "a mask"} must be ${IMAGE_EXTENSIONS.join(" or ")}`);
    if (kind === "image") return view.loadImage(src, opts);
    const color = opts.color ?? MASK_COLORMAPS[nextMaskColor++ % MASK_COLORMAPS.length];
    return view.loadMask(src, { ...opts, color });
  }
  if (kind === "model") {
    if (!MODEL_EXTENSIONS.includes(ext)) throw new Error(`${name}: a model must be ${MODEL_EXTENSIONS.join(", ")}`);
    const color = opts.color ?? MODEL_COLORS[nextColor++ % MODEL_COLORS.length];
    return view.loadModel(src, { ...opts, color });
  }
  const all = [...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS].join(", ");
  throw new Error(`${name}: unsupported format (supported: ${all})`);
}
