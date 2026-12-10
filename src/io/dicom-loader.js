// DICOM series -> volumes, converted in the browser by dcm2niix (WebAssembly, in a Web Worker).
//
//   if (await isDicom(file)) ...                    // .dcm, or "DICM" at byte 128 (files without extension)
//   const vols = await dicomToVolumes(files);       // files: File[] (one or more series, any order)
//   // -> [{ name, file }]: name - series description, file - NIfTI File for view.loadImage(file, { name })
//   const files = await droppedFiles(e.dataTransfer);  // drop handler: files, dropped folders walked
//
// Files from a dropped or chosen folder keep their relative paths (webkitRelativePath), as dcm2niix
// expects. The dcm2niix worker is loaded from lib/dcm2niix/ (import map "@niivue/dcm2niix"),
// from the same server as the page.
//
// Created: 2026.12.10
// Updated: 2026.12.10

import { convert, exitCodes, filesFromDataTransfer } from "@niivue/dcm2niix";

// Files of a drop, folders walked recursively (relative paths kept). Call it in the drop handler,
// before any await: the browser empties dataTransfer when the event ends.
//   const files = await droppedFiles(e.dataTransfer);
export function droppedFiles(dataTransfer) {
  const plain = [...dataTransfer.files];
  return filesFromDataTransfer(dataTransfer.items).then(files => (files.length ? files : plain));
}

// DICOM Part 10 file: 128-byte preamble, then "DICM"
export async function isDicom(file) {
  if (typeof file === "string") return /\.dcm$/i.test(file.split(/[?#]/)[0]);
  if (/\.dcm$/i.test(file.name)) return true;
  if (file.size < 132) return false;
  const magic = new Uint8Array(await file.slice(128, 132).arrayBuffer());
  return String.fromCharCode(...magic) === "DICM";
}

// Layer name of a series: "<number> <description>" from the dcm2niix sidecar, else the output name.
function seriesName(s) {
  const j = s.json ?? {};
  const text = [j.SeriesNumber, j.SeriesDescription ?? j.ProtocolName].filter(v => v !== undefined && v !== "").join(" ");
  return text || s.stem;
}

export async function dicomToVolumes(files) {
  if (!files.length) return [];
  // -b y: JSON sidecar (series description); -z n: no gzip (faster, the file stays in memory)
  const { series, exitCode, log } = await convert(files, { args: ["-b", "y", "-z", "n"] });
  const ok = [exitCodes.ok, exitCodes.version, exitCodes.someOkSomeBad, exitCodes.incompleteVolumes];
  if (!ok.includes(exitCode) || !series.length) {
    const why = exitCode === exitCodes.noValidFiles ? "no DICOM images found" : `dcm2niix exit code ${exitCode}`;
    throw new Error(`DICOM (${files.length} files): ${why}${log?.length ? ` - ${log.slice(-3).join(" | ")}` : ""}`);
  }
  if (exitCode !== exitCodes.ok) console.warn(`dcm2niix exit code ${exitCode}`, log);
  const number = s => Number(s.json?.SeriesNumber ?? Infinity);
  return [...series].sort((a, b) => number(a) - number(b)).map(s => ({ name: seriesName(s), file: s.image }));
}
