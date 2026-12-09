// Volume view: a thin wrapper around one NiiVue canvas (2D slices + 3D render).
//
//   const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });
//   const img = await view.loadImage("data/bg01cm_x1.nii.gz", { colormap: "gray" });
//   const m = await view.loadModel("data/vessels_bg01.vtp", { color: [255, 200, 60] });
//   view.setLayer(m, { opacity: 0.5 });
//   view.niivue;  // raw NiiVue instance (escape hatch)
//
// Sources are a URL string or a File. Layers are addressed by id ("image-1", "model-2", ...).
//
// Created: 2026.12.09
// Updated: 2026.12.09

import { Niivue, NVImage, NVMesh, NVMeshLayerDefaults, SLICE_TYPE, SHOW_RENDER } from "@niivue/niivue";
import { readVtp } from "../io/vtk-reader.js";

const LAYOUTS = ["hero", "grid", "3d", "2d"];
const HERO_FRACTION = 0.6;

function sourceName(src) {
  if (typeof src === "string") return decodeURIComponent(src.split(/[?#]/)[0].split("/").pop());
  return src.name;
}

function extension(name) {
  const n = name.toLowerCase();
  if (n.endsWith(".nii.gz")) return ".nii.gz";
  const i = n.lastIndexOf(".");
  return i < 0 ? "" : n.slice(i);
}

async function readBuffer(src) {
  if (typeof src !== "string") return src.arrayBuffer();
  const res = await fetch(src);
  if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

function minMax(values) {
  let mn = Infinity, mx = -Infinity;
  for (const v of values) { if (v < mn) mn = v; if (v > mx) mx = v; }
  return [mn, mx];
}

export async function createVolumeView(canvas, { layout = "hero", render3d = "planes",
                                                 backColor = [0.07, 0.07, 0.07, 1] } = {}) {
  const nv = new Niivue({
    backColor,
    show3Dcrosshair: true,
    isOrientCube: true,
    multiplanarShowRender: SHOW_RENDER.ALWAYS,
    meshThicknessOn2D: 1,  // in 2D, draw meshes only within 1 mm of the slice
  });
  await nv.attachToCanvas(canvas);

  const layers = new Map();  // id -> { id, name, type, obj, opacity, visible }
  let counter = 0;

  function addLayer(type, name, obj, opacity) {
    const id = `${type}-${++counter}`;
    layers.set(id, { id, name, type, obj, opacity, visible: true });
    return id;
  }

  function getLayer(id) {
    const layer = layers.get(id);
    if (!layer) throw new Error(`unknown layer: ${id}`);
    return layer;
  }

  async function loadImage(src, { colormap = "gray", opacity = 1, cal_min, cal_max, name } = {}) {
    name ??= sourceName(src);
    const opts = { name, colormap, opacity, cal_min, cal_max };
    const vol = typeof src === "string"
      ? await NVImage.loadFromUrl({ url: src, ...opts })
      : await NVImage.loadFromFile({ file: src, ...opts });
    nv.addVolume(vol);
    return addLayer("image", name, vol, opacity);
  }

  async function loadModel(src, { color = [255, 255, 255], opacity = 1, scalar = null,
                                  colormap = "warm", name } = {}) {
    name ??= sourceName(src);
    const rgba255 = new Uint8Array([...color.slice(0, 3), 255]);
    let mesh;
    if (extension(name) === ".vtp") {
      const { points, triangles, scalars } = readVtp(await readBuffer(src));
      mesh = new NVMesh(points, triangles, name, rgba255, opacity, true, nv.gl);
      if (scalar) {
        const values = scalars[scalar];
        if (!values) throw new Error(`${name}: no point scalar "${scalar}" (have: ${Object.keys(scalars).join(", ")})`);
        const [mn, mx] = minMax(values);
        mesh.layers.push({
          ...NVMeshLayerDefaults, name: scalar, values, colormap, opacity: 1,
          cal_min: mn, cal_max: mx, global_min: mn, global_max: mx, nFrame4D: 1, frame4D: 0,
          colormapType: 0, isTransparentBelowCalMin: false, isAdditiveBlend: false,
          colorbarVisible: true, colormapInvert: false, colormapLabel: null, outlineBorder: 0,
        });
        nv.opts.isColorbar = true;
      }
      mesh.updateMesh(nv.gl);
    } else {
      if (scalar) throw new Error(`${name}: scalar colouring is supported for .vtp only`);
      const opts = { gl: nv.gl, name, rgba255, opacity };
      mesh = typeof src === "string"
        ? await NVMesh.loadFromUrl({ url: src, ...opts })
        : await NVMesh.loadFromFile({ file: src, ...opts });
    }
    nv.addMesh(mesh);
    return addLayer("model", name, mesh, opacity);
  }

  function setLayer(id, { visible, opacity, color, colormap } = {}) {
    const layer = getLayer(id);
    if (opacity !== undefined) layer.opacity = opacity;
    if (visible !== undefined) layer.visible = visible;
    const shown = layer.visible ? layer.opacity : 0;
    if (layer.type === "image") {
      // NVImage has no visibility flag: hide by opacity 0, keep the stored opacity
      if (opacity !== undefined || visible !== undefined) nv.setOpacity(nv.volumes.indexOf(layer.obj), shown);
      if (colormap !== undefined) nv.setColormap(layer.obj.id, colormap);
    } else {
      const meshId = layer.obj.id;
      if (opacity !== undefined) nv.setMeshProperty(meshId, "opacity", layer.opacity);
      if (visible !== undefined) nv.setMeshProperty(meshId, "visible", layer.visible);
      if (color !== undefined) nv.setMeshProperty(meshId, "rgba255", [...color.slice(0, 3), 255]);
      if (colormap !== undefined && layer.obj.layers.length > 0) nv.setMeshLayerProperty(meshId, 0, "colormap", colormap);
    }
    nv.drawScene();
  }

  function setLayout(name) {
    if (!LAYOUTS.includes(name)) throw new Error(`unknown layout: ${name} (use ${LAYOUTS.join(", ")})`);
    if (name === "3d") {
      nv.setSliceType(SLICE_TYPE.RENDER);
      return;
    }
    nv.opts.multiplanarShowRender = name === "2d" ? SHOW_RENDER.NEVER : SHOW_RENDER.ALWAYS;
    nv.opts.heroImageFraction = name === "hero" ? HERO_FRACTION : 0;
    nv.setSliceType(SLICE_TYPE.MULTIPLANAR);
  }

  async function setRender3d(mode) {
    if (mode !== "planes" && mode !== "volume") throw new Error(`unknown render3d: ${mode} (use planes, volume)`);
    // -1: render shader draws the three orthogonal slices in 3D; 0: plain volume ray casting
    await nv.setVolumeRenderIllumination(mode === "planes" ? -1 : 0);
  }

  setLayout(layout);
  await setRender3d(render3d);

  return {
    loadImage,
    loadModel,
    setLayer,
    setLayout,
    setRender3d,
    layers: () => [...layers.values()].map(({ id, name, type }) => ({ id, name, type })),
    niivue: nv,
  };
}
