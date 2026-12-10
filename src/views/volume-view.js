// Volume view: a thin wrapper around one NiiVue canvas (2D slices + 3D render).
//
//   const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });
//   const img = await view.loadImage("data/image.nii.gz", { colormap: "gray" });
//   const mask = await view.loadMask("data/image_mask.nii.gz", { color: "red" });
//   const m = await view.loadModel("data/model.vtp", { color: [255, 200, 60] });
//   view.setLayer(m, { opacity: 0.5 });
//   view.setLayer(img, { cal_min: 0, cal_max: 50 });  // brightness window of an image
//   view.onContrastChange(cb);  // after the window was changed with the right mouse button
//   view.setProjection({ mode: "MIP", axis: "axial", slabMM: 20 });  // slab MIP on one 2D view
//   view.setProjection({ mode: "off" });                                // back to the data and layout
//
// Mouse: left - crosshair (2D), rotate (3D); right drag - brightness / contrast of the background
// image (window / level: down brighter, up darker; left more contrast, right less); middle drag - pan.
//   view.niivue;  // raw NiiVue instance (escape hatch)
//
// Sources are a URL string or a File. Layers are addressed by id ("image-1", "model-2", ...).
//
// Created: 2026.12.09
// Updated: 2026.12.10

import { Niivue, NVImage, NVMesh, NVMeshLayerDefaults, SLICE_TYPE, SHOW_RENDER, DRAG_MODE } from "@niivue/niivue";
import { readVtp } from "../io/vtk-reader.js";
import { readVes } from "../io/ves-reader.js";
import { fileName, extension } from "../io/formats.js";

const LAYOUTS = ["hero", "grid", "3d", "2d"];
const HERO_FRACTION = 0.6;

async function readBuffer(src) {
  if (typeof src !== "string") return src.arrayBuffer();
  const res = await fetch(src);
  if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

// Projection: RAS axis of the view normal and the NiiVue 2D view of each axis name
const PROJECTION_MODES = ["off", "MIP", "MinIP"];
const PROJECTION_AXES = { sagittal: 0, coronal: 1, axial: 2 };
const PROJECTION_VIEWS = { sagittal: SLICE_TYPE.SAGITTAL, coronal: SLICE_TYPE.CORONAL, axial: SLICE_TYPE.AXIAL };

// Slab projection along native voxel axis a: every voxel gets the max (or min) of the voxels
// within half voxels before and after it on its line, so each slice of the result is the
// projection of a slab centred on it (scrolling moves the slab). half >= n - 1: whole line.
// src, out: typed arrays of one 3D frame (x fastest); out may not be src.
function projectVolume(src, out, dims, a, half, useMax) {
  const strides = [1, dims[0], dims[0] * dims[1]];
  const [o1, o2] = [0, 1, 2].filter(x => x !== a);
  const n = dims[a], step = strides[a];
  const line = new Float64Array(n);
  const dq = new Int32Array(n);  // indices of a monotonic deque (sliding window max / min)
  const keep = useMax ? (x, y) => x > y : (x, y) => x < y;
  for (let q = 0; q < dims[o2]; q++) {
    for (let p = 0; p < dims[o1]; p++) {
      const base = p * strides[o1] + q * strides[o2];
      for (let i = 0; i < n; i++) line[i] = src[base + i * step];
      if (half >= n - 1) {
        let m = line[0];
        for (let i = 1; i < n; i++) if (keep(line[i], m)) m = line[i];
        for (let i = 0; i < n; i++) out[base + i * step] = m;
        continue;
      }
      let head = 0, tail = 0, next = 0;
      for (let i = 0; i < n; i++) {
        const hi = Math.min(n - 1, i + half);
        for (; next <= hi; next++) {
          while (tail > head && !keep(line[dq[tail - 1]], line[next])) tail--;
          dq[tail++] = next;
        }
        while (dq[head] < i - half) head++;
        out[base + i * step] = line[dq[head]];
      }
    }
  }
}

function minMax(values) {
  let mn = Infinity, mx = -Infinity;
  for (const v of values) { if (v < mn) mn = v; if (v > mx) mx = v; }
  return [mn, mx];
}

// NiiVue's "slices in 3D" render shader draws only the background image on the three planes and
// ray-casts overlays (masks) through the whole volume, so a mask shows up as a solid object.
// Rewrite that shader so overlays are blended onto the planes only, as in the 2D slices.
// The overlay colour at the plane hit is kept in ovPlane and composited "over" the background
// after its opacity is applied, so masks stay visible when the background image is hidden.
// If the shader text does not match (other NiiVue version), keep NiiVue's shader and warn.
const FRAG_OUT = /(\nout vec4 fColor;)/;
const PLANE_HIT = /(\n\s*colAcc = texture\(volume, samplePos\.xyz\);)/;
const OVERLAY_PASS = /\/\/overlay pass/;
const OVERLAY_ON_PLANE = `
	float oa = ovPlane.a;
	float outA = oa + (1.0 - oa) * fColor.a;
	if (outA > 0.0)
		fColor.rgb = (ovPlane.rgb * oa + fColor.rgb * fColor.a * (1.0 - oa)) / outA;
	fColor.a = outA;
	return; //overlay pass`;

function patchSliceRenderShader(nv) {
  const gl = nv.gl;
  const shader = nv.renderSliceShader;
  const sources = {};
  for (const s of gl.getAttachedShaders(shader.program) ?? []) {
    sources[gl.getShaderParameter(s, gl.SHADER_TYPE)] = gl.getShaderSource(s);
  }
  const vert = sources[gl.VERTEX_SHADER];
  let frag = sources[gl.FRAGMENT_SHADER];
  if (!vert || !frag || ![FRAG_OUT, PLANE_HIT, OVERLAY_PASS].every(re => re.test(frag))) {
    console.warn("mk-viewer3d: unknown NiiVue slice render shader; masks are drawn as solids in 3D");
    return;
  }
  frag = frag
    .replace(FRAG_OUT, "$1\nvec4 ovPlane = vec4(0.0);")
    .replace(PLANE_HIT, "$1\n\t\tovPlane = texture(overlay, samplePos.xyz);")
    .replace(OVERLAY_PASS, OVERLAY_ON_PLANE);

  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("mk-viewer3d: patched slice render shader failed to link:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return;
  }
  // same uniform lookup as NiiVue's Shader class; samplers are set later by nv.initRenderShader()
  const uniforms = {};
  for (const m of (vert + frag).matchAll(/uniform[^;]+[ ](\w+);/g)) {
    uniforms[m[1]] = gl.getUniformLocation(program, m[1]);
  }
  gl.deleteProgram(shader.program);
  shader.program = program;
  shader.uniforms = uniforms;
}

export async function createVolumeView(canvas, { layout = "hero", render3d = "planes", crosshair3d = false,
                                                 backColor = [0.85, 0.85, 0.85, 1] } = {}) {
  const nv = new Niivue({
    backColor,
    show3Dcrosshair: crosshair3d,  // 3D crosshair: off by default, see setCrosshair3d()
    // 3D crosshair radius: 0.5% of the scene size (default "voxels": half a voxel with an image,
    // but 1 mm or 2% of the scene with models only - thicker than thin structures)
    crosshairWidthUnit: "percent",
    isOrientCube: true,
    multiplanarShowRender: SHOW_RENDER.ALWAYS,
    meshThicknessOn2D: 1,  // in 2D, draw meshes only within 1 mm of the slice
    dragAndDropEnabled: false,  // files are loaded through this module (see src/app.js)
  });
  await nv.attachToCanvas(canvas);
  patchSliceRenderShader(nv);
  nv.setMouseEventConfig({
    leftButton: { primary: DRAG_MODE.crosshair, withCtrl: DRAG_MODE.crosshair },
    rightButton: DRAG_MODE.windowing,
    centerButton: DRAG_MODE.pan,
  });
  // NiiVue's windowing moves the window by gain intensity units per pixel: scale it to the data
  // range of the background image, so that ~400 px of drag cover the whole range
  canvas.addEventListener("mousedown", () => {
    const v = nv.volumes[0];
    if (v) nv.opts.windowingGainFactor = Math.max((v.global_max - v.global_min) / 400, 1e-6);
  }, { capture: true });

  // id -> { id, name, type, obj, data, visible, opacity, color, colormap, scalar }
  //   obj: NVImage / NVMesh; data: { name: Float32Array } point scalars of a model (.vtp, .ves)
  const layers = new Map();
  let counter = 0;

  // NiiVue rebuilds its 3D crosshair only when the crosshair moves; after layers change the
  // scene size (and so the crosshair radius and length) may differ: drop it to rebuild it.
  function resetCrosshair3D() {
    const c = nv.crosshairs3D;
    if (!c) return;
    nv.gl.deleteBuffer(c.indexBuffer);
    nv.gl.deleteBuffer(c.vertexBuffer);
    nv.crosshairs3D = null;
  }

  function addLayer(type, name, obj, props) {
    const id = `${type}-${++counter}`;
    layers.set(id, { id, name, type, obj, data: {}, visible: true, color: null, colormap: null,
                     scalar: null, ...props });
    updateColorbars();
    resetCrosshair3D();
    nv.drawScene();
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

  // cal_min, cal_max: brightness window (default: NiiVue's robust range of the data)
  async function loadImage(src, { colormap = "gray", opacity = 1, cal_min, cal_max, name } = {}) {
    name ??= fileName(src);
    const vol = await readVolume(src, { name, colormap, opacity });
    const id = addLayer("image", name, vol, { opacity, colormap });
    if (projection.mode !== "off") applyProjection(getLayer(id));
    if (cal_min !== undefined || cal_max !== undefined) setLayer(id, { cal_min, cal_max });
    return id;
  }

  // Mask / label image: every value > 0 in one colour (a NiiVue colour map: red, green, blue, ...),
  // background transparent. Load the image first: the first volume is the background.
  async function loadMask(src, { color = "red", opacity = 0.5, name } = {}) {
    name ??= fileName(src);
    const vol = await readVolume(src, { name, colormap: color, opacity, cal_min: 0.5, cal_max: 1, trustCalMinMax: true });
    const id = addLayer("mask", name, vol, { opacity, colormap: color });
    if (projection.mode !== "off") applyProjection(getLayer(id));
    return id;
  }

  // color: [r, g, b] 0-255; default: the colour in a .ves file, else fallbackColor, else white
  // geometry: a ready mesh { points, triangles, scalars } (src is then ignored, give name)
  async function loadModel(src, { color = null, fallbackColor = null, opacity = 1, scalar = null,
                                  colormap = "warm", name, geometry = null } = {}) {
    name ??= fileName(src);
    const ext = extension(name);
    let mesh;
    let data = {};
    if (geometry || ext === ".vtp" || ext === ".ves") {
      let geom = geometry;
      if (!geom) {
        const buffer = await readBuffer(src);
        geom = ext === ".vtp" ? readVtp(buffer) : readVes(new TextDecoder().decode(buffer));
      }
      data = geom.scalars ?? {};
      if (scalar && !data[scalar]) {
        throw new Error(`${name}: no point scalar "${scalar}" (have: ${Object.keys(data).join(", ") || "none"})`);
      }
      color ??= geom.color ?? fallbackColor ?? [255, 255, 255];
      const rgba255 = new Uint8Array([...color.slice(0, 3), 255]);
      mesh = new NVMesh(geom.points, geom.triangles, name, rgba255, opacity, true, nv.gl);
      mesh.updateMesh(nv.gl);
    } else {
      if (scalar) throw new Error(`${name}: scalar colouring is supported for .vtp and .ves only`);
      color ??= fallbackColor ?? [255, 255, 255];
      const opts = { gl: nv.gl, name, rgba255: new Uint8Array([...color.slice(0, 3), 255]), opacity };
      mesh = typeof src === "string"
        ? await NVMesh.loadFromUrl({ url: src, ...opts })
        : await NVMesh.loadFromFile({ file: src, ...opts });
    }
    nv.addMesh(mesh);
    const id = addLayer("model", name, mesh, { data, opacity, color: color.slice(0, 3), colormap });
    if (scalar) applyScalar(getLayer(id), scalar);
    return id;
  }

  function setLayer(id, { visible, opacity, color, colormap, scalar, cal_min, cal_max } = {}) {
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
      if (cal_min !== undefined || cal_max !== undefined) {
        if (cal_min !== undefined) layer.obj.cal_min = cal_min;
        if (cal_max !== undefined) layer.obj.cal_max = cal_max;
        nv.updateGLVolume();
      }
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

  // Remove a layer from the scene. Removing the background image makes the next volume
  // (e.g. a mask) the background: that is NiiVue's rule (volumes[0] is the background).
  function removeLayer(id) {
    const layer = getLayer(id);
    if (layer.type === "model") nv.removeMesh(layer.obj);
    else nv.removeVolume(layer.obj);
    layers.delete(id);
    originals.delete(layer.obj);
    updateColorbars();
    resetCrosshair3D();
    nv.drawScene();
  }

  // --- projection (MIP / MinIP) ----------------------------------------------------------
  // Images and masks get the projected data (masks always MIP, so they cover the image's
  // structures); the original data is kept and put back with mode "off". While a projection is
  // on, the view shows one 2D slice of the projection axis; "off" restores the layout.
  let projection = { mode: "off", axis: "axial", slabMM: Infinity };
  const originals = new Map();  // NVImage -> copy of its original first frame

  function applyProjection(layer) {
    const vol = layer.obj;
    const dims = vol.hdr.dims.slice(1, 4);
    const nVox = dims[0] * dims[1] * dims[2];
    if (!originals.has(vol)) originals.set(vol, vol.img.slice(0, nVox));
    const src = originals.get(vol);
    if (projection.mode === "off") {
      vol.img.set(src);
      originals.delete(vol);
      return;
    }
    const a = Math.abs(vol.permRAS[PROJECTION_AXES[projection.axis]]) - 1;  // native voxel axis
    const half = Number.isFinite(projection.slabMM)
      ? Math.max(0, Math.round(projection.slabMM / vol.hdr.pixDims[a + 1] / 2))
      : dims[a];
    projectVolume(src, vol.img, dims, a, half, layer.type === "mask" || projection.mode === "MIP");
  }

  // mode: "off" | "MIP" | "MinIP"; axis: "axial" | "coronal" | "sagittal";
  // slabMM: slab thickness in mm (Infinity: the whole volume). Omitted options keep their value.
  function setProjection({ mode = projection.mode, axis = projection.axis, slabMM = projection.slabMM } = {}) {
    if (!PROJECTION_MODES.includes(mode)) throw new Error(`unknown projection: ${mode} (use ${PROJECTION_MODES.join(", ")})`);
    if (!(axis in PROJECTION_AXES)) throw new Error(`unknown axis: ${axis} (use ${Object.keys(PROJECTION_AXES).join(", ")})`);
    const wasOn = projection.mode !== "off";
    projection = { mode, axis, slabMM: slabMM > 0 ? slabMM : Infinity };
    for (const layer of layers.values()) if (layer.type !== "model") applyProjection(layer);
    nv.updateGLVolume();
    if (mode !== "off") nv.setSliceType(PROJECTION_VIEWS[axis]);
    else if (wasOn) setLayout(currentLayout);
    nv.drawScene();
  }

  let currentLayout = layout;
  function setLayout(name) {
    if (!LAYOUTS.includes(name)) throw new Error(`unknown layout: ${name} (use ${LAYOUTS.join(", ")})`);
    currentLayout = name;
    if (name === "3d") {
      nv.setSliceType(SLICE_TYPE.RENDER);
      return;
    }
    nv.opts.multiplanarShowRender = name === "2d" ? SHOW_RENDER.NEVER : SHOW_RENDER.ALWAYS;
    nv.opts.heroImageFraction = name === "hero" ? HERO_FRACTION : 0;
    nv.setSliceType(SLICE_TYPE.MULTIPLANAR);
  }

  function setCrosshair3d(on) {
    nv.opts.show3Dcrosshair = Boolean(on);
    nv.drawScene();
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
    removeLayer,
    setLayout,
    setRender3d,
    setCrosshair3d,
    crosshair3d: () => nv.opts.show3Dcrosshair,
    setProjection,
    projection: () => ({ ...projection }),
    // extent in mm of the background image along an axis name (for a slab thickness slider); 0: no image
    extentMM: axis => {
      const vol = nv.volumes[0];
      if (!vol) return 0;
      const a = Math.abs(vol.permRAS[PROJECTION_AXES[axis]]) - 1;
      return vol.hdr.dims[a + 1] * vol.hdr.pixDims[a + 1];
    },
    // [{ id, name, type, visible, opacity, color, colormap, scalar, scalars, cal_min, cal_max, global_min, global_max }]
    //   color, scalar, scalars (point scalar names): models; a model with scalar = null has a solid colour
    //   cal_min, cal_max (brightness window), global_min, global_max (data range): images and masks
    layers: () => [...layers.values()].map(({ obj, data, ...info }) => ({
      ...info, scalars: Object.keys(data),
      ...(info.type !== "model" && { cal_min: obj.cal_min, cal_max: obj.cal_max,
                                     global_min: obj.global_min, global_max: obj.global_max }),
    })),
    // cb(id): an image's brightness window was changed in the view (right mouse button drag;
    // NiiVue's windowing mode sends no event: compare the windows when a mouse button is released)
    onContrastChange: cb => {
      const images = () => [...layers.values()].filter(l => l.type !== "model");
      let seen = new Map();
      const remember = () => { seen = new Map(images().map(l => [l.id, `${l.obj.cal_min} ${l.obj.cal_max}`])); };
      canvas.addEventListener("mousedown", remember);
      canvas.addEventListener("mouseup", () => {
        for (const l of images()) if (seen.has(l.id) && seen.get(l.id) !== `${l.obj.cal_min} ${l.obj.cal_max}`) cb(l.id);
      });
      nv.onIntensityChange = vol => {
        const layer = [...layers.values()].find(l => l.obj === vol);
        if (layer) cb(layer.id);
      };
    },
    colormaps: () => nv.colormaps(),
    niivue: nv,
  };
}
