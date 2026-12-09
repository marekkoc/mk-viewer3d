// File formats: choose the volume-view loader from the file extension.
//
//   kindOf("brain.nii.gz")          -> "image"
//   await loadFile(view, file)      -> layer id (file: URL string or File)
//
// Created: 2026.12.09
// Updated: 2026.12.09

export const IMAGE_EXTENSIONS = [".nii", ".nii.gz"];
export const MODEL_EXTENSIONS = [".vtp", ".stl", ".vtk"];  // .vtk: legacy PolyData

// Default model colours, used in turn for models loaded without a colour.
const MODEL_COLORS = [[255, 200, 60], [80, 200, 255], [230, 80, 80], [120, 220, 120], [200, 130, 255]];
let nextColor = 0;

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
  const ext = extension(fileName(src));
  if (IMAGE_EXTENSIONS.includes(ext)) return "image";
  if (MODEL_EXTENSIONS.includes(ext)) return "model";
  return null;
}

export async function loadFile(view, src, opts = {}) {
  const kind = kindOf(src);
  if (kind === "image") return view.loadImage(src, opts);
  if (kind === "model") {
    const color = opts.color ?? MODEL_COLORS[nextColor++ % MODEL_COLORS.length];
    return view.loadModel(src, { ...opts, color });
  }
  const all = [...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS].join(", ");
  throw new Error(`${fileName(src)}: unsupported format (supported: ${all})`);
}
