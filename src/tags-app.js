// Page glue for tags.html: DICOM tag viewer (read only). Files or folders come from drag-and-drop
// or the "Files" / "Folder" buttons; they are grouped by series (SeriesInstanceUID) and sorted by
// InstanceNumber. A click on a file shows its tags; "differ in series" shows only the tags whose
// value is not the same in every file of the series. Pixel data is not read.
//
// Created: 2026.12.10
// Updated: 2026.12.10

import { readTags, diffTags } from "./io/dicom-tags.js";
import { isDicom, droppedFiles } from "./io/dicom-loader.js";

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

const topValue = (rows, tag) => rows.find(r => r.depth === 0 && r.tag === tag)?.value ?? "";
const pathOf = file => file.webkitRelativePath || file._webkitRelativePath || file.name;

export function startTagsApp({ filesEl, tagsEl, statusEl }) {
  const status = (text, ok = true) => {
    statusEl.textContent = text;
    statusEl.style.color = ok ? "" : "#f88";
  };

  let series = [];        // [{ uid, title, entries: [{ file, rows }] }]
  let selected = null;    // { s, entry }
  let filter = "";
  let diffOnly = false;

  // left panel: open buttons and the file list
  const fileInput = el("input", { type: "file", multiple: true, hidden: true });
  const folderInput = el("input", { type: "file", webkitdirectory: true, hidden: true });
  for (const input of [fileInput, folderInput]) {
    input.onchange = () => {
      const files = [...input.files];
      input.value = "";
      if (files.length) open(files);
    };
  }
  const buttons = el("div", { className: "open-buttons" },
    el("button", { type: "button", textContent: "Files", title: "open DICOM file(s)", onclick: () => fileInput.click() }),
    el("button", { type: "button", textContent: "Folder", title: "open a DICOM folder", onclick: () => folderInput.click() }),
    fileInput, folderInput);
  const list = el("div");
  filesEl.append(buttons, el("h2", { textContent: "Files" }), list);

  // right: toolbar and the tag table
  const search = el("input", { type: "search", placeholder: "filter: tag, name or value" });
  search.oninput = () => { filter = search.value.trim().toLowerCase(); showTags(); };
  const diffBox = el("input", { type: "checkbox" });
  diffBox.onchange = () => { diffOnly = diffBox.checked; showTags(); };
  const count = el("span", { className: "count" });
  const tableBox = el("div", { className: "table-box" });
  tagsEl.append(el("div", { className: "toolbar" }, search,
    el("label", {}, diffBox, " differ in series"), count), tableBox);

  async function open(files) {
    const t0 = performance.now();
    const flags = await Promise.all(files.map(f => isDicom(f)));
    const dicom = files.filter((_, i) => flags[i]);
    const bySeries = new Map();
    const errors = [];
    for (const [i, file] of dicom.entries()) {
      if (i % 20 === 0) status(`reading ${i + 1}/${dicom.length}...`);
      try {
        const rows = await readTags(file);
        const uid = topValue(rows, "(0020,000E)");
        if (!bySeries.has(uid)) {
          const title = [topValue(rows, "(0020,0011)"), topValue(rows, "(0008,103E)")].filter(Boolean).join(" ");
          bySeries.set(uid, { uid, title: title || uid || "(no series)", entries: [] });
        }
        bySeries.get(uid).entries.push({ file, rows });
      } catch (e) {
        console.error(e);
        errors.push(file.name);
      }
    }
    const number = (rows, tag) => Number(topValue(rows, tag)) || 0;
    series = [...bySeries.values()].sort((a, b) =>
      number(a.entries[0].rows, "(0020,0011)") - number(b.entries[0].rows, "(0020,0011)"));
    for (const s of series) s.entries.sort((a, b) => number(a.rows, "(0020,0013)") - number(b.rows, "(0020,0013)"));
    selected = series.length ? { s: series[0], entry: series[0].entries[0] } : null;
    showFiles();
    showTags();
    const ms = Math.round(performance.now() - t0);
    const skipped = files.length - dicom.length;
    let text = `${dicom.length - errors.length} DICOM file(s), ${series.length} series (${ms} ms)`;
    if (skipped) text += `, ${skipped} not DICOM skipped`;
    if (errors.length) status(`${text}; ERROR reading: ${errors.slice(0, 3).join(", ")}${errors.length > 3 ? "..." : ""}`, false);
    else status(text);
  }

  function showFiles() {
    list.replaceChildren();
    if (!series.length) list.append(el("div", { className: "empty", textContent: "no DICOM files" }));
    for (const s of series) {
      const box = el("div", { className: "series" },
        el("div", { className: "series-title", textContent: `${s.title} (${s.entries.length})`, title: s.uid }));
      for (const entry of s.entries) {
        const b = el("button", { type: "button", className: "file", textContent: entry.file.name, title: pathOf(entry.file) });
        b.classList.toggle("selected", entry === selected?.entry);
        b.onclick = () => { selected = { s, entry }; showFiles(); showTags(); };
        box.append(b);
      }
      list.append(box);
    }
  }

  function showTags() {
    if (!selected) {
      tableBox.replaceChildren(el("div", { className: "empty", textContent: "drop DICOM files or a folder here, or use Files / Folder" }));
      count.textContent = "";
      return;
    }
    const { s, entry } = selected;
    let rows = entry.rows;
    let distinct = null;  // tag -> number of distinct values in the series (diff mode)
    if (diffOnly) {
      const diff = diffTags(s.entries.map(e => e.rows));
      distinct = new Map(diff.map(d => [d.tag, new Set(d.values).size]));
      rows = rows.filter(r => r.depth === 0 && distinct.has(r.tag));
    }
    const shown = filter
      ? rows.filter(r => `${r.tag} ${r.name} ${r.value}`.toLowerCase().includes(filter))
      : rows;
    const head = el("tr", {}, ...["Tag", "Name", "VR", "Value", ...(distinct ? ["Values in series"] : [])]
      .map(h => el("th", { textContent: h })));
    const body = shown.map(r => {
      const tr = el("tr", { className: r.tag === "Item" ? "item" : "" },
        el("td", { textContent: r.tag }),
        el("td", { textContent: r.name, style: `padding-left: ${8 + 16 * r.depth}px` }),
        el("td", { textContent: r.vr }),
        el("td", { className: "value", textContent: r.value }));
      if (distinct) tr.append(el("td", { textContent: distinct.get(r.tag) }));
      return tr;
    });
    tableBox.replaceChildren(el("table", {}, el("thead", {}, head), el("tbody", {}, ...body)));
    count.textContent = `${pathOf(entry.file)}: ${shown.length} of ${rows.length} rows`;
  }

  // drag-and-drop anywhere on the page (folders are walked)
  document.body.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  document.body.addEventListener("drop", async e => {
    e.preventDefault();
    const files = await droppedFiles(e.dataTransfer);
    if (files.length) open(files);
  });

  showFiles();
  showTags();
  status("drop DICOM files or a folder, or use Files / Folder");
}
