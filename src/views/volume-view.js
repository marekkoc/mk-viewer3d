// Volume view: a thin wrapper around one NiiVue canvas (2D slices + 3D render).
//
//   const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });
//   const img = await view.loadImage("data/bg01cm_x1.nii.gz", { colormap: "gray" });
//   const mask = await view.loadMask("data/bg01cm_x1_vessels_mask.nii.gz", { color: "red" });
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
import { fileName, extension } from "../io/formats.js";

const LAYOUTS = ["hero", "grid", "3d", "2d"];
const HERO_FRACTION = 0.6;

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
    dragAndDropEnabled: false,  // files are loaded through this module (see src/app.js)
  });
  await nv.attachToCanvas(canvas);

  // id -> { id, name, type, obj, data, visible, opacity, color, colormap, scalar }
  //   obj: NVImage / NVMesh; data: { name: Float32Array } point scalars of a model (.vtp)
  const layers = new Map();
  let counter = 0;

  function addLayer(type, name, obj, props) {
    const id = `${type}-${++counter}`;
    layers.set(id, { id, name, type, obj, data: {}, visible: true, color: null, colormap: null,
                     scalar: null, ...props });
    updateColorbars();
    return id;
  }

  // Colour a model by one of its point scalars (name), or by its solid colour (null).
  function applyScalar(layer, name) {
    const mesh = layer.obj;
    mesh.layers.length = 0;
    if (name) {
      const values = layer.data[name];
      if (!values) {
        const have = Object.keys(layer.data).join(", ") || "none";
        throw new Error(`${layer.name}: no point scalar "${name}" (have: ${have})`);
      }
      const [mn, mx] = minMax(values);
      mesh.layers.push({
        ...NVMeshLayerDefaults, name, values, colormap: layer.colormap, opacity: 1,
        cal_min: mn, cal_max: mx, global_min: mn, global_max: mx, nFrame4D: 1, frame4D: 0,
        colormapType: 0, isTransparentBelowCalMin: false, isAdditiveBlend: false,
        colorbarVisible: true, colormapInvert: false, colormapLabel: null, outlineBorder: 0,
      });
    }
    layer.scalar = name;
    mesh.updateMesh(nv.gl);
    updateColorbars();
    nv.updateGLVolume();
  }

  // Colour bars: one per visible image / scalar-coloured model; the bar panel is shown
  // only while a visible model is coloured by a scalar.
  function updateColorbars() {
    let anyScalar = false;
    for (const l of layers.values()) {
      if (l.type === "image") l.obj.colorbarVisible = l.visible;
      else if (l.type === "mask") l.obj.colorbarVisible = false;
      else if (l.scalar) { l.obj.layers[0].colorbarVisible = l.visible; anyScalar ||= l.visible; }
    }
    nv.opts.isColorbar = anyScalar;
  }

  function getLayer(id) {
    const layer = layers.get(id);
    if (!layer) throw new Error(`unknown layer: ${id}`);
    return layer;
  }

  async function readVolume(src, opts) {
    const vol = typeof src === "string"
      ? await NVImage.loadFromUrl({ url: src, ...opts })
      : await NVImage.loadFromFile({ file: src, ...opts });
    nv.addVolume(vol);
    return vol;
  }

  async function loadImage(src, { colormap = "gray", opacity = 1, cal_min, cal_max, name } = {}) {
    name ??= fileName(src);
    const vol = await readVolume(src, { name, colormap, opacity, cal_min, cal_max });
    return addLayer("image", name, vol, { opacity, colormap });
  }

  // Mask / label image: every value > 0 in one colour (a NiiVue colour map: red, green, blue, ...),
  // background transparent. Load the image first: the first volume is the background.
  async function loadMask(src, { color = "red", opacity = 0.5, name } = {}) {
    name ??= fileName(src);
    const vol = await readVolume(src, { name, colormap: color, opacity, cal_min: 0.5, cal_max: 1, trustCalMinMax: true });
    return addLayer("mask", name, vol, { opacity, colormap: color });
  }

  async function loadModel(src, { color = [255, 255, 255], opacity = 1, scalar = null,
                                  colormap = "warm", name } = {}) {
    name ??= fileName(src);
    const rgba255 = new Uint8Array([...color.slice(0, 3), 255]);
    let mesh;
    let data = {};
    if (extension(name) === ".vtp") {
      const vtp = readVtp(await readBuffer(src));
      data = vtp.scalars;
      if (scalar && !data[scalar]) {
        throw new Error(`${name}: no point scalar "${scalar}" (have: ${Object.keys(data).join(", ") || "none"})`);
      }
      mesh = new NVMesh(vtp.points, vtp.triangles, name, rgba255, opacity, true, nv.gl);
      mesh.updateMesh(nv.gl);
    } else {
      if (scalar) throw new Error(`${name}: scalar colouring is supported for .vtp only`);
      const opts = { gl: nv.gl, name, rgba255, opacity };
      mesh = typeof src === "string"
        ? await NVMesh.loadFromUrl({ url: src, ...opts })
        : await NVMesh.loadFromFile({ file: src, ...opts });
    }
    nv.addMesh(mesh);
    const id = addLayer("model", name, mesh, { data, opacity, color: color.slice(0, 3), colormap });
    if (scalar) applyScalar(getLayer(id), scalar);
    return id;
  }

  function setLayer(id, { visible, opacity, color, colormap, scalar } = {}) {
    const layer = getLayer(id);
    if (scalar !== undefined && layer.type === "model") applyScalar(layer, scalar);
    if (opacity !== undefined) layer.opacity = opacity;
    if (visible !== undefined) layer.visible = visible;
    if (color !== undefined) layer.color = color.slice(0, 3);
    if (colormap !== undefined) layer.colormap = colormap;
    const shown = layer.visible ? layer.opacity : 0;
    if (layer.type !== "model") {
      // NVImage has no visibility flag: hide by opacity 0, keep the stored opacity
      if (opacity !== undefined || visible !== undefined) nv.setOpacity(nv.volumes.indexOf(layer.obj), shown);
      if (colormap !== undefined) nv.setColormap(layer.obj.id, colormap);
    } else {
      const meshId = layer.obj.id;
      if (opacity !== undefined) nv.setMeshProperty(meshId, "opacity", layer.opacity);
      if (visible !== undefined) nv.setMeshProperty(meshId, "visible", layer.visible);
      if (color !== undefined) nv.setMeshProperty(meshId, "rgba255", [...color.slice(0, 3), 255]);
      if (colormap !== undefined && layer.scalar) nv.setMeshLayerProperty(meshId, 0, "colormap", colormap);
    }
    if (visible !== undefined) updateColorbars();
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
    loadMask,
    loadModel,
    setLayer,
    setLayout,
    setRender3d,
    // [{ id, name, type, visible, opacity, color, colormap, scalar, scalars }]
    //   color, scalar, scalars (point scalar names): models; a model with scalar = null has a solid colour
    layers: () => [...layers.values()].map(({ obj, data, ...info }) => ({ ...info, scalars: Object.keys(data) })),
    colormaps: () => nv.colormaps(),
    niivue: nv,
  };
}
