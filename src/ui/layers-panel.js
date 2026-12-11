// Layers panel: one row per view layer - visibility, opacity, colour map and brightness window
// (min / max, images), and for models "colour by" (solid / a point scalar) with a colour palette
// or a colour map.
// Model colours are a swatch palette inside the panel: the native <input type="color"> opens
// a system dialog that can fall off screen when the panel sits at the window edge.
//
//   const panel = createLayersPanel(document.getElementById("layers"), view,
//                                   { onOpen: (kind, files) => ... });  // + Image / + Mask / + Model / + DICOM
//   panel.refresh();   // after layers were added or removed
//
// With onOpen, a "Samples" list from data/samples.json (option samplesUrl; written by
// scripts/make_sample_data.py) loads test files with one click.
// With onScene and scenes (a promise of the data/scenes.json list, written by
// scripts/make_scenes.py), a "Scenes" list: one click calls onScene(scene).
// A "view" row: 3D camera facing a slice plane or the default view (see cameraControls).
// With images or masks loaded: projection controls (a slice plane and its off / MIP / MinIP,
// slab thickness).
//
// Created: 2026.12.09
// Updated: 2026.12.11

// Colour maps offered first (if NiiVue has them); the full NiiVue list follows.
const PREFERRED_COLORMAPS = ["gray", "red", "green", "blue", "hot", "warm", "cool", "plasma", "viridis", "inferno", "winter"];

// Model colour palette; the first five are the default model colours in src/io/formats.js.
const PALETTE = [
  [255, 200, 60], [80, 200, 255], [230, 80, 80], [120, 220, 120], [200, 130, 255],
  [255, 140, 40], [255, 120, 200], [60, 200, 180], [255, 255, 255], [160, 160, 160],
];

const sameColor = (a, b) => a && b && a.every((v, i) => v === b[i]);

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

// "+ Image", "+ Mask", "+ Model": open a file dialog, the chosen files are loaded as that kind.
// "+ DICOM": choose a folder; all its files (subfolders too) go to onOpen("dicom", files).
const OPEN_BUTTONS = [
  ["+ Image", "image", ".nii,.gz,.mha,.npy,.raw,.vti,.mat"],
  ["+ Mask", "mask", ".nii,.gz,.mha,.npy,.raw,.vti,.mat"],
  ["+ Model", "model", ".vtp,.stl,.vtk,.ves,.tre,.mat"],
  ["+ DICOM", "dicom", null],
];

function openButtons(onOpen) {
  const box = el("div", { className: "open-buttons" });
  for (const [label, kind, accept] of OPEN_BUTTONS) {
    const input = accept
      ? el("input", { type: "file", multiple: true, accept, hidden: true })
      : el("input", { type: "file", webkitdirectory: true, hidden: true });  // a folder
    input.onchange = () => {
      const files = [...input.files];
      input.value = "";  // choosing the same file again fires change again
      if (files.length) onOpen(kind, files);
    };
    const title = accept ? `open ${kind} file(s)` : "open a DICOM folder (one or more series)";
    const button = el("button", { type: "button", textContent: label, title });
    button.onclick = () => input.click();
    box.append(button, input);
  }
  return box;
}

// "Samples": test files listed in samplesUrl ([{ file, kind, title }], file relative to that URL;
// a DICOM series: { files: [...], kind: "dicom", title }); a click loads the file(s) as their kind. No list (e.g. data/ not filled) -> no section.
async function samplesSection(samplesUrl, onOpen) {
  let samples;
  try {
    const res = await fetch(samplesUrl);
    if (!res.ok) return null;
    samples = await res.json();
  } catch {
    return null;
  }
  const base = new URL(samplesUrl, location.href);
  const box = el("details", { className: "samples" }, el("summary", { textContent: `Samples (${samples.length})` }));
  for (const { file, files, kind, title } of samples) {
    // files: several files loaded together (a DICOM series); file: one file
    const list = files ?? [file];
    const urls = list.map(f => new URL(f, base).href);
    const where = files ? `${files.length} files in ${files[0].split("/").slice(0, -1).join("/")}/` : file;
    const b = el("button", { type: "button", className: "sample", title: `${kind}: ${where}` },
      el("span", { textContent: title ?? where }), el("span", { className: "sample-kind", textContent: kind }));
    b.onclick = () => onOpen(kind, urls);
    box.append(b);
  }
  return box;
}

// "Scenes": ready-made sets of layers ([{ id, title, layers }]); a click calls onScene(scene).
// No list (e.g. data/ not filled) -> no section. Closed by default, like Samples.
async function scenesSection(scenes, onScene) {
  const list = await scenes;
  if (!list?.length) return null;
  const box = el("details", { className: "samples" }, el("summary", { textContent: `Scenes (${list.length})` }));
  for (const scene of list) {
    const b = el("button", { type: "button", className: "sample", title: scene.source ?? scene.title },
      el("span", { textContent: scene.title ?? scene.id }),
      el("span", { className: "sample-kind", textContent: `${scene.layers.length} layers` }));
    b.onclick = () => onScene(scene);
    box.append(b);
  }
  return box;
}

// Toggle of the 3D crosshair: an icon button, pressed while the crosshair is shown.
const CROSSHAIR_ICON = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5">
  <circle cx="8" cy="8" r="4.5"/><path d="M8 1v4M8 11v4M1 8h4M11 8h4"/></svg>`;

function crosshairButton(view) {
  const b = el("button", { type: "button", className: "icon-toggle", title: "3D crosshair" });
  b.innerHTML = CROSSHAIR_ICON;
  const show = () => { b.classList.toggle("on", view.crosshair3d()); b.setAttribute("aria-pressed", view.crosshair3d()); };
  b.onclick = () => { view.setCrosshair3d(!view.crosshair3d()); show(); };
  show();
  return b;
}

function colormapSelect(view, current, onChange) {
  const all = view.colormaps();
  const first = PREFERRED_COLORMAPS.filter(c => all.includes(c));
  const rest = all.filter(c => !first.includes(c)).sort();
  const select = el("select", { title: "colour map" });
  for (const c of [...first, ...rest]) select.append(el("option", { value: c, textContent: c, selected: c === current }));
  select.onchange = () => onChange(select.value);
  return select;
}

// Projection on the slice planes: a plane (axial / coronal / sagittal) and its mode (off / MIP /
// MinIP); the slab thickness in mm is one for all planes (the slider's right end: the whole volume).
// state.plane: the chosen plane, kept across refresh(). Keys m / Shift+M: see src/app.js.
const PROJECTION_PLANES = ["axial", "coronal", "sagittal"];

function projectionControls(view, state) {
  const select = (values, current, title) => {
    const sel = el("select", { title });
    for (const v of values) sel.append(el("option", { value: v, textContent: v, selected: v === current }));
    return sel;
  };
  const plane = select(PROJECTION_PLANES, state.plane, "slice plane");
  const mode = select(["off", "MIP", "MinIP"], view.projection()[state.plane],
                      "projection on this plane: maximum / minimum intensity in the slab");
  const full = Math.max(2, ...PROJECTION_PLANES.map(p => Math.ceil(view.extentMM(p))));
  const slabNow = view.projection().slabMM;
  const slab = el("input", { type: "range", min: 1, max: full, step: 1, value: Number.isFinite(slabNow) ? Math.min(slabNow, full) : full,
                             title: "slab thickness (mm), all planes; right end: the whole volume" });
  const value = el("span", { className: "window-value" });
  const slabMM = () => (Number(slab.value) >= full ? Infinity : Number(slab.value));
  const show = () => { value.textContent = Number.isFinite(slabMM()) ? `${slab.value} mm` : "full"; };
  const enable = () => { slab.disabled = PROJECTION_PLANES.every(p => view.projection()[p] === "off"); };
  plane.onchange = () => { state.plane = plane.value; mode.value = view.projection()[plane.value]; };
  mode.onchange = () => { view.setProjection({ [plane.value]: mode.value }); enable(); };
  slab.oninput = () => { show(); view.setProjection({ slabMM: slabMM() }); };
  show();
  enable();
  return el("div", { className: "projection", title: "keys: m - MIP on all planes, Shift+M - MinIP on all planes (again: off)" },
    el("div", { className: "layer-controls" }, el("span", { textContent: "projection" }), plane, mode),
    el("div", { className: "layer-controls" }, el("span", { textContent: "slab" }), slab, value));
}

// 3D camera facing a slice plane (keys 1 / 2 / 3, Shift: from the other side) or the default view (0).
const CAMERA_BUTTONS = [["axial", "1", "superior (S)"], ["coronal", "2", "anterior (A)"], ["sagittal", "3", "left (L)"]];

function cameraControls(view) {
  const buttons = CAMERA_BUTTONS.map(([plane, key, side]) => {
    const b = el("button", { type: "button", textContent: plane,
                             title: `3D view facing the ${plane} plane, from ${side} (key ${key}; Shift+${key}: the other side)` });
    b.onclick = e => view.resetCamera(plane, { opposite: e.shiftKey });
    return b;
  });
  const reset = el("button", { type: "button", textContent: "reset", title: "default 3D view (key 0)" });
  reset.onclick = () => view.resetCamera();
  return el("div", { className: "layer-controls camera" }, el("span", { textContent: "view" }), ...buttons, reset);
}

// Brightness window of an image: "min" and "max" sliders over the data range, with their values.
function windowControls(view, layer) {
  const lo = layer.global_min, hi = layer.global_max;
  const step = Number.isInteger(lo) && Number.isInteger(hi) && hi - lo >= 50 ? 1 : (hi - lo) / 200 || 1;
  const fmt = v => (Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v) : Number(v.toPrecision(3))).toString();
  const value = el("span", { className: "window-value" });
  const min = el("input", { type: "range", min: lo, max: hi, step, value: layer.cal_min, title: "window min" });
  const max = el("input", { type: "range", min: lo, max: hi, step, value: layer.cal_max, title: "window max" });
  const show = () => { value.textContent = `${fmt(Number(min.value))}–${fmt(Number(max.value))}`; };
  min.oninput = () => {
    if (Number(min.value) > Number(max.value)) max.value = min.value;
    view.setLayer(layer.id, { cal_min: Number(min.value), cal_max: Number(max.value) });
    show();
  };
  max.oninput = () => {
    if (Number(max.value) < Number(min.value)) min.value = max.value;
    view.setLayer(layer.id, { cal_min: Number(min.value), cal_max: Number(max.value) });
    show();
  };
  show();
  return el("div", { className: "layer-controls", title: "brightness window (or right mouse button drag on a slice)" },
    el("span", { textContent: "window" }), min, max, value);
}

function layerRow(view, layer, refresh) {
  const set = props => view.setLayer(layer.id, props);

  const visible = el("input", { type: "checkbox", checked: layer.visible, title: "visible" });
  visible.onchange = () => set({ visible: visible.checked });

  const opacity = el("input", { type: "range", min: 0, max: 1, step: 0.05, value: layer.opacity, title: "opacity" });
  opacity.oninput = () => set({ opacity: Number(opacity.value) });

  const controls = el("div", { className: "layer-controls" }, opacity);
  let colourBy = "";
  let swatches = "";
  if (layer.type !== "model") {
    controls.append(colormapSelect(view, layer.colormap, colormap => set({ colormap })));
    if (layer.type === "image") colourBy = windowControls(view, layer);
  } else {
    if (layer.scalars.length) {
      const select = el("select", { title: "colour by" });
      select.append(el("option", { value: "", textContent: "solid", selected: !layer.scalar }));
      for (const n of layer.scalars) select.append(el("option", { value: n, textContent: n, selected: n === layer.scalar }));
      select.onchange = () => { set({ scalar: select.value || null }); refresh(); };
      colourBy = el("div", { className: "layer-controls" }, el("span", { textContent: "colour by" }), select);
      if (layer.scalar) colourBy.append(colormapSelect(view, layer.colormap, colormap => set({ colormap })));
    }
  }
  if (layer.type === "model" && !layer.scalar) {
    swatches = el("div", { className: "swatches" });
    for (const rgb of PALETTE) {
      const b = el("button", { type: "button", className: "swatch", title: `rgb(${rgb})` });
      b.style.background = `rgb(${rgb})`;
      b.classList.toggle("selected", sameColor(rgb, layer.color));
      b.onclick = () => {
        set({ color: rgb });
        swatches.querySelectorAll(".swatch").forEach(x => x.classList.toggle("selected", x === b));
      };
      swatches.append(b);
    }
  }

  const label = layer.scalar ? `${layer.name} (${layer.scalar})`
              : layer.type === "mask" ? `${layer.name} (mask)` : layer.name;
  const remove = el("button", { type: "button", className: "layer-remove", textContent: "×", title: "remove layer" });
  remove.onclick = () => { view.removeLayer(layer.id); refresh(); };

  return el("div", { className: "layer" },
    el("div", { className: "layer-head" },
      el("label", { className: "layer-name", title: `${layer.id}: ${label}` }, visible, " ", label), remove),
    controls, colourBy, swatches);
}

export function createLayersPanel(container, view,
                                  { onOpen = null, samplesUrl = "data/samples.json", onScene = null, scenes = null } = {}) {
  let samples = null;  // built once, so its open / closed state survives refresh()
  if (onOpen && samplesUrl) samplesSection(samplesUrl, onOpen).then(box => { samples = box; refresh(); });
  let sceneList = null;
  const projectionState = { plane: "axial" };
  if (onScene && scenes) scenesSection(scenes, onScene).then(box => { sceneList = box; refresh(); });

  function refresh() {
    const layers = view.layers();
    container.replaceChildren(
      el("div", { className: "open-buttons" }, ...(onOpen ? openButtons(onOpen).childNodes : []), crosshairButton(view)),
      cameraControls(view),
      sceneList ?? "",
      samples ?? "",
      layers.some(l => l.type !== "model") ? projectionControls(view, projectionState) : "",
      el("h2", { textContent: "Layers" }),
      ...(layers.length ? layers.map(l => layerRow(view, l, refresh)) : [el("p", { className: "empty", textContent: "no layers" })]));
  }
  refresh();
  return { refresh };
}
