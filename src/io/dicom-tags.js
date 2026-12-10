// DICOM tags of a file (read only), read by dcmjs (lib/dcmjs/dcmjs.js); pixel data is not read.
//
//   const rows = await readTags(file);   // [{ tag: "(0010,0010)", name: "PatientName", vr: "PN", value: "...", depth }]
//   const diff = diffTags(rowsList);     // tags whose values differ between files of a series:
//                                        // [{ tag, name, vr, values: [value or undefined per file] }]
//   const diff = await diffSeries(files);   // the same, from File objects
//
// Rows are in file order: the file meta group (0002) first, then the data set. Sequence items
// follow their sequence (SQ) row with depth + 1; an item row has tag "Item", name "#1", ...
//
// Created: 2026.12.10
// Updated: 2026.12.10

import "../../lib/dcmjs/dcmjs.js";  // UMD: sets globalThis.dcmjs

const { DicomMessage, DicomMetaDictionary } = globalThis.dcmjs.data;

const BINARY_VRS = new Set(["OB", "OW", "OF", "OD", "OL", "OV", "UN"]);
const MAX_LENGTH = 1000;  // longer values are cut (a full overlay or a private blob is not useful text)

// "00100010" -> "(0010,0010)"
const punctuate = key => `(${key.slice(0, 4)},${key.slice(4)})`.toUpperCase();

function tagName(tag) {
  const entry = DicomMetaDictionary.dictionary[tag];
  if (entry) return entry.name;
  const group = parseInt(tag.slice(1, 5), 16);
  if (group % 2 === 1) return tag.slice(6, 8) === "00" ? "PrivateCreator" : "(private)";
  return "(unknown)";
}

function formatValue(vr, values) {
  if (values === undefined || values === null) return "";
  if (BINARY_VRS.has(vr)) {
    const bytes = values.reduce((n, v) => n + (v?.byteLength ?? 0), 0);
    return `<${bytes} bytes>`;
  }
  const text = values.map(v => {
    if (v === null || v === undefined) return "";
    if (vr === "PN" && typeof v === "object") return v.Alphabetic ?? Object.values(v).join("=");
    return String(v);
  }).join("\\");
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}... (${text.length} characters)` : text;
}

function datasetRows(dict, depth, rows) {
  for (const [key, element] of Object.entries(dict)) {
    const tag = punctuate(key);
    const vr = element.vr;
    if (vr === "SQ") {
      const items = element.Value ?? [];
      rows.push({ tag, name: tagName(tag), vr, value: `${items.length} item(s)`, depth });
      items.forEach((item, i) => {
        rows.push({ tag: "Item", name: `#${i + 1}`, vr: "", value: "", depth: depth + 1 });
        datasetRows(item, depth + 2, rows);
      });
    } else if (key.toUpperCase() === "7FE00010") {  // reading stops here: an empty stub, no VR
      rows.push({ tag, name: tagName(tag), vr: vr ?? "", value: "(pixel data, not read)", depth });
    } else {
      const values = element.Value;
      rows.push({ tag, name: tagName(tag), vr, value: formatValue(vr, values === undefined || Array.isArray(values) ? values : [values]), depth });
    }
  }
  return rows;
}

export async function readTags(file) {
  const buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  let message;
  try {
    message = DicomMessage.readFile(buffer, { untilTag: "7FE00010", includeUntilTagValue: false });
  } catch (e) {
    throw new Error(`${file.name ?? "file"}: not a DICOM file (${e.message})`);
  }
  const rows = datasetRows(message.meta, 0, []);
  return datasetRows(message.dict, 0, rows);
}

// Top-level tags (depth 0) whose value is not the same in every file, in tag order.
export function diffTags(rowsList) {
  const byTag = new Map();
  rowsList.forEach((rows, i) => {
    for (const r of rows) {
      if (r.depth !== 0) continue;
      if (!byTag.has(r.tag)) byTag.set(r.tag, { tag: r.tag, name: r.name, vr: r.vr, values: Array(rowsList.length).fill(undefined) });
      byTag.get(r.tag).values[i] = r.value;
    }
  });
  return [...byTag.values()]
    .filter(d => d.values.some(v => v !== d.values[0]))  // a tag missing in some files differs too
    .sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
}

export async function diffSeries(files) {
  const rowsList = [];
  for (const f of files) rowsList.push(await readTags(f));
  return diffTags(rowsList);
}
