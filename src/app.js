// Page glue for index.html: one volume view, files from ?file=... and drag-and-drop.
//
//   index.html?file=data/bg01cm_x1.nii.gz&file=data/vessels_bg01.vtp
//
// Images are loaded before models, so a dropped set of files gives the same scene in any order.
//
// Created: 2026.12.09
// Updated: 2026.12.09

import { createVolumeView } from "./views/volume-view.js";
import { kindOf, loadFile, fileName, IMAGE_EXTENSIONS, MODEL_EXTENSIONS } from "./io/formats.js";
import { createLayersPanel } from "./ui/layers-panel.js";

const HINT = `drop files here (${[...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS].join(" ")}) or use ?file=...`;

export async function startApp({ canvas, statusEl, panelEl = null, dropTarget = document.body }) {
  const status = (text, ok = true) => {
    statusEl.textContent = text;
    statusEl.style.color = ok ? "" : "#f88";
  };

  const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });
  const panel = panelEl ? createLayersPanel(panelEl, view) : null;

  async function loadAll(sources) {
    const order = { image: 0, model: 1 };
    const sorted = [...sources].sort((a, b) => (order[kindOf(a)] ?? 2) - (order[kindOf(b)] ?? 2));
    const errors = [];
    const t0 = performance.now();
    for (const src of sorted) {
      status(`loading ${fileName(src)}...`);
      try {
        await loadFile(view, src);
      } catch (e) {
        console.error(e);
        errors.push(e.message);
      }
    }
    panel?.refresh();
    const names = view.layers().map(l => l.name).join(", ") || "nothing";
    const ms = Math.round(performance.now() - t0);
    if (errors.length) status(`ERROR: ${errors.join("; ")}`, false);
    else status(`${names} (${ms} ms)`);
  }

  // drag-and-drop (NiiVue's own handler is off, so every file goes through our layers)
  dropTarget.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  dropTarget.addEventListener("drop", e => {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    if (files.length) loadAll(files);
  });

  const urls = new URLSearchParams(location.search).getAll("file");
  if (urls.length) await loadAll(urls);
  else status(HINT);

  return view;
}
