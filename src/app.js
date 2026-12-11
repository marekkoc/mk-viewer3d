// Page glue for index.html: one volume view, files from ?file=... and drag-and-drop,
// ready-made scenes from data/scenes.json (scripts/make_scenes.py).
// Data folder: data/ if it has samples.json (local test data, not in git), else demo/data/
// (scripts/make_demo_data.py, in git: the GitHub Pages demo). Samples, Scenes and the example
// link (option exampleLink, an <a> element) use it.
//
//   index.html?file=data/image.nii.gz&mask=data/image_mask.nii.gz&file=data/model.vtp
//   index.html?scene=03     (id from data/scenes.json)
//
// ?mask= forces a NIfTI file to be a mask; dropped files are masks when "mask" is a word in the name.
// Images are loaded first, then masks, then models, so the scene does not depend on the file order.
// DICOM: dropped files or folders (and + DICOM, and a series in Samples) - all DICOM files go to
// dcm2niix together, one image per series.
// Keys: m - MIP on all slice planes, Shift+M - MinIP on all planes (again: off);
// 1 / 2 / 3 - 3D view facing the axial / coronal / sagittal plane (Shift: other side), 0 - default view.
//
// Created: 2026.12.09
// Updated: 2026.12.11

import { createVolumeView } from "./views/volume-view.js";
import { kindOf, loadFile, loadDicom, splitDicom, fileName,
         IMAGE_EXTENSIONS, MODEL_EXTENSIONS, MAT_EXTENSION, DICOM_EXTENSION } from "./io/formats.js";
import { droppedFiles } from "./io/dicom-loader.js";
import { createLayersPanel } from "./ui/layers-panel.js";
import { askRawParams } from "./ui/raw-dialog.js";
import { askMatVariable } from "./ui/mat-dialog.js";

const DATA_DIRS = ["data/", "demo/data/"];

// The first data folder that has samples.json; "data/" if none.
async function findDataDir() {
  for (const dir of DATA_DIRS) {
    try {
      if ((await fetch(`${dir}samples.json`, { method: "HEAD" })).ok) return dir;
    } catch {
      // try the next one
    }
  }
  return DATA_DIRS[0];
}

// List of scenes ([{ id, title, source, layers: [{ file, kind, ...options }] }]), file relative
// to the list; [] if there is none (data/ not filled).
async function fetchScenes(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const base = new URL(url, location.href);
    return (await res.json()).map(s => ({
      ...s, layers: s.layers.map(l => ({ ...l, file: new URL(l.file, base).href })),
    }));
  } catch {
    return [];
  }
}

const HINT = "drop files or a folder here, or use the + buttons";
const FORMATS = `formats: ${[...IMAGE_EXTENSIONS, ...MODEL_EXTENSIONS, MAT_EXTENSION, DICOM_EXTENSION].join(" ")}, DICOM folders`;

export async function startApp({ canvas, statusEl, panelEl = null, dropTarget = document.body, exampleLink = null }) {
  // one line in the header (cut with "..." in CSS); the full text is the tooltip
  const status = (text, ok = true, title = text) => {
    statusEl.textContent = text;
    statusEl.title = text === HINT ? FORMATS : title;
    statusEl.style.color = ok ? "" : "#f88";
  };

  const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });
  const dataDir = await findDataDir();
  const scenesUrl = `${dataDir}scenes.json`;
  const scenes = fetchScenes(scenesUrl);
  if (exampleLink) {
    exampleLink.href = `?file=${dataDir}bg01cm_x1.nii.gz&mask=${dataDir}bg01cm_x1_vessels_mask.nii.gz`
      + `&file=${dataDir}vessels_bg01.vtp`;
  }
  const panel = panelEl
    ? createLayersPanel(panelEl, view, {
        onOpen: (kind, files) => loadAll(files.map(src => ({ src, kind }))),
        onScene: scene => loadScene(scene),
        scenes,
        samplesUrl: `${dataDir}samples.json`,
      })
    : null;
  view.onContrastChange(() => panel?.refresh());  // keep the window sliders in step

  // Keys: m - MIP on all slice planes, Shift+M - MinIP on all planes; the same key again: off.
  // Capture phase on window: NiiVue's canvas uses M to cycle its mouse drag mode, stop that.
  // Not while typing in a field or choosing in a list.
  const onProjectionKey = e => {
    if (e.code !== "KeyM" || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest?.("select, textarea, input:not([type=range]):not([type=checkbox])")) return;
    e.stopPropagation();
    if (e.type !== "keydown" || e.repeat) return;
    const mode = e.shiftKey ? "MinIP" : "MIP";
    const p = view.projection();
    const next = ["axial", "coronal", "sagittal"].every(x => p[x] === mode) ? "off" : mode;
    view.setProjection({ axial: next, coronal: next, sagittal: next });
    panel?.refresh();
  };
  window.addEventListener("keydown", onProjectionKey, { capture: true });
  window.addEventListener("keyup", onProjectionKey, { capture: true });

  // Keys: 1 / 2 / 3 - 3D view facing the axial / coronal / sagittal plane (Shift: from the other
  // side), 0 - the default 3D view. e.code: Shift+1 gives the key "!".
  const CAMERA_KEYS = { Digit1: "axial", Digit2: "coronal", Digit3: "sagittal", Digit0: null };
  window.addEventListener("keydown", e => {
    if (!(e.code in CAMERA_KEYS) || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest?.("select, textarea, input:not([type=range]):not([type=checkbox])")) return;
    view.resetCamera(CAMERA_KEYS[e.code], { opposite: e.shiftKey });
  });

  // items: [{ src, kind, opts }] - src: URL or File; kind: "image" | "mask" | "model" | "dicom" |
  // null (unsupported); opts (optional): layer options, e.g. { color, opacity, colormap, scalar }.
  // DICOM Files are found by splitDicom and converted together (a mask if the first one is forced "mask").
  // Local files that are neither a supported format nor DICOM (e.g. README.md in a dropped folder)
  // are skipped without an error; a URL in an unsupported format stays an error.
  async function loadAll(items) {
    // DICOM URLs (a series from Samples) are fetched first: dcm2niix reads local Files
    const dicomUrls = items.filter(it => it.kind === "dicom" && typeof it.src === "string");
    if (dicomUrls.length) {
      status(`fetching DICOM (${dicomUrls.length} files)...`);
      try {
        const files = await Promise.all(dicomUrls.map(it => fetchFile(it.src)));
        items = items.map(it => (dicomUrls.includes(it) ? { ...it, src: files[dicomUrls.indexOf(it)] } : it));
      } catch (e) {
        console.error(e);
        status(`ERROR: ${e.message}`, false);
        return;
      }
    }
    const { dicom } = await splitDicom(items.map(it => it.src));
    const inDicom = new Set(dicom);
    const isSkipped = it => !inDicom.has(it.src) && typeof it.src !== "string" && (!it.kind || it.kind === "dicom");
    const skipped = items.filter(isSkipped);
    const notDicom = skipped.filter(it => it.kind === "dicom").map(it => fileName(it.src));
    const unsupported = skipped.filter(it => it.kind !== "dicom").map(it => fileName(it.src));
    const rest = items.filter(it => !inDicom.has(it.src) && !isSkipped(it));
    if (dicom.length) {
      const first = items.find(it => inDicom.has(it.src));
      rest.push({ dicom, kind: first.kind === "mask" ? "mask" : "image", opts: first.opts });
    }
    const order = { image: 0, mask: 1, model: 2 };
    const sorted = rest.sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3));
    const errors = [];
    const t0 = performance.now();
    for (const { src, dicom, kind, opts } of sorted) {
      status(dicom ? `converting DICOM (${dicom.length} files)...` : `loading ${fileName(src)}...`);
      try {
        if (dicom) await loadDicom(view, dicom, { ...opts, kind });
        else await loadFile(view, src, { ...opts, ...(kind && { kind }), askRaw: askRawParams, askMat: askMatVariable });
      } catch (e) {
        console.error(e);
        errors.push(e.message);
      }
    }
    panel?.refresh();
    const names = view.layers().map(l => l.name).join(", ") || "nothing";
    const ms = Math.round(performance.now() - t0);
    const skippedText = skipped.length ? `, ${skipped.length} skipped` : "";
    const skippedTitle = (notDicom.length ? `\nskipped, not DICOM: ${notDicom.join(", ")}` : "")
      + (unsupported.length ? `\nskipped, unsupported format: ${unsupported.join(", ")}` : "");
    if (errors.length) status(`ERROR: ${errors.join("; ")}${skippedText}`, false, `ERROR: ${errors.join("\n")}${skippedTitle}`);
    else status(`${names} (${ms} ms)${skippedText}`, true, `${names} (${ms} ms)${skippedTitle}`);
  }

  async function fetchFile(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return new File([await res.blob()], fileName(url));
  }

  // A scene replaces all layers; the URL becomes ?scene=<id>, so it can be reloaded or shared.
  async function loadScene(scene) {
    for (const { id } of view.layers()) view.removeLayer(id);
    panel?.refresh();
    history.replaceState(null, "", `?scene=${encodeURIComponent(scene.id)}`);
    await loadAll(scene.layers.map(({ file, kind, ...opts }) => ({ src: file, kind, opts })));
  }

  // drag-and-drop (NiiVue's own handler is off, so every file goes through our layers).
  // Capture phase: NiiVue's canvas drop listener calls stopPropagation() even when its
  // drag-and-drop is off, so a bubbling listener never sees a drop on the 3D view.
  // Dropped folders are walked: a DICOM series is usually a folder.
  dropTarget.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }, { capture: true });
  dropTarget.addEventListener("drop", async e => {
    e.preventDefault();
    const files = await droppedFiles(e.dataTransfer);
    if (files.length) loadAll(files.map(src => ({ src, kind: kindOf(src) })));
  }, { capture: true });

  const params = new URLSearchParams(location.search);
  const sceneId = params.get("scene");
  if (sceneId) {
    const scene = (await scenes).find(s => s.id === sceneId);
    if (scene) await loadScene(scene);
    else status(`ERROR: no scene "${sceneId}" in ${scenesUrl}`, false);
    return view;
  }
  const items = [
    ...params.getAll("file").map(src => ({ src, kind: kindOf(src) })),
    ...params.getAll("mask").map(src => ({ src, kind: "mask" })),
  ];
  if (items.length) await loadAll(items);
  else status(HINT);

  return view;
}
