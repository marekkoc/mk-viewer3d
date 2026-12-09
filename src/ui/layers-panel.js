// Layers panel: one row per view layer - visibility, opacity, colour map (images), and for models
// "colour by" (solid / a point scalar) with a colour palette or a colour map.
// Model colours are a swatch palette inside the panel: the native <input type="color"> opens
// a system dialog that can fall off screen when the panel sits at the window edge.
//
//   const panel = createLayersPanel(document.getElementById("layers"), view,
//                                   { onOpen: (kind, files) => ... });  // + Image / + Mask / + Model
//   panel.refresh();   // after layers were added or removed
//
// Created: 2026.12.09
// Updated: 2026.12.09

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
const OPEN_BUTTONS = [
  ["+ Image", "image", ".nii,.gz"],
  ["+ Mask", "mask", ".nii,.gz"],
  ["+ Model", "model", ".vtp,.stl,.vtk"],
];

function openButtons(onOpen) {
  const box = el("div", { className: "open-buttons" });
  for (const [label, kind, accept] of OPEN_BUTTONS) {
    const input = el("input", { type: "file", multiple: true, accept, hidden: true });
    input.onchange = () => {
      const files = [...input.files];
      input.value = "";  // choosing the same file again fires change again
      if (files.length) onOpen(kind, files);
    };
    const button = el("button", { type: "button", textContent: label, title: `open ${kind} file(s)` });
    button.onclick = () => input.click();
    box.append(button, input);
  }
  return box;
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

export function createLayersPanel(container, view, { onOpen = null } = {}) {
  function refresh() {
    const layers = view.layers();
    container.replaceChildren(
      onOpen ? openButtons(onOpen) : "",
      el("h2", { textContent: "Layers" }),
      ...(layers.length ? layers.map(l => layerRow(view, l, refresh)) : [el("p", { className: "empty", textContent: "no layers" })]));
  }
  refresh();
  return { refresh };
}
