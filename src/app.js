// Page glue for index.html: one volume view, files from ?file=... and drag-and-drop.
//
//   index.html?file=data/image.nii.gz&mask=data/image_mask.nii.gz&file=data/model.vtp
//
// ?mask= forces a NIfTI file to be a mask; dropped files are masks when "mask" is a word in the name.
// Images are loaded first, then masks, then models, so the scene does not depend on the file order.
//
// Created: 2026.12.09
// Updated: 2026.12.09

import { createVolumeView } from "./views/volume-view.js";
import { kindOf, loadFile, fileName, IMAGE_EXTENSIONS, MODEL_EXTENSIONS, MAT_EXTENSION } from "./io/formats.js";
import { createLayersPanel } from "./ui/layers-panel.js";
import { askRawParams } from "./ui/raw-dialog.js";
import { askMatVariable } from "./ui/mat-dialog.js";

const HINT = `use + Image / + Mask / + Model, or drop files here (${[...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS, MAT_EXTENSION].join(" ")})`;

export async function startApp({ canvas, statusEl, panelEl = null, dropTarget = document.body }) {
  const status = (text, ok = true) => {
    statusEl.textContent = text;
    statusEl.style.color = ok ? "" : "#f88";
  };

  const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });
  const panel = panelEl
    ? createLayersPanel(panelEl, view, { onOpen: (kind, files) => loadAll(files.map(src => ({ src, kind }))) })
    : null;

  // items: [{ src, kind }] - src: URL or File; kind: "image" | "mask" | "model" | null (unsupported)
  async function loadAll(items) {
    const order = { image: 0, mask: 1, model: 2 };
    const sorted = [...items].sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3));
    const errors = [];
    const t0 = performance.now();
    for (const { src, kind } of sorted) {
      status(`loading ${fileName(src)}...`);
      try {
        await loadFile(view, src, { ...(kind && { kind }), askRaw: askRawParams, askMat: askMatVariable });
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
    if (files.length) loadAll(files.map(src => ({ src, kind: kindOf(src) })));
  });

  const params = new URLSearchParams(location.search);
  const items = [
    ...params.getAll("file").map(src => ({ src, kind: kindOf(src) })),
    ...params.getAll("mask").map(src => ({ src, kind: "mask" })),
  ];
  if (items.length) await loadAll(items);
  else status(HINT);

  return view;
}
