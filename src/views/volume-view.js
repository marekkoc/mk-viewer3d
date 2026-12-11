// Volume view: a thin wrapper around one NiiVue canvas (2D slices + 3D render).
//
//   const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });
//   const img = await view.loadImage("data/image.nii.gz", { colormap: "gray" });
//   const mask = await view.loadMask("data/image_mask.nii.gz", { color: "red" });
//   const m = await view.loadModel("data/model.vtp", { color: [255, 200, 60] });
//   view.setLayer(m, { opacity: 0.5 });
//   view.setLayer(img, { cal_min: 0, cal_max: 50 });  // brightness window of an image
//   view.onContrastChange(cb);  // after the window was changed with the right mouse button
//   view.setProjection({ axial: "MIP", coronal: "MinIP", slabMM: 20 });  // per slice plane, 2D and 3D
//   view.setProjection({ axial: "off", coronal: "off", sagittal: "off" });
//   view.resetCamera("axial");  view.resetCamera("sagittal", { opposite: true });  view.resetCamera();
//
// Mouse: left - crosshair (2D), rotate (3D); right drag - brightness / contrast of the background
// image (window / level: down brighter, up darker; left more contrast, right less); middle drag - pan.
//   view.niivue;  // raw NiiVue instance (escape hatch)
//
// Sources are a URL string or a File. Layers are addressed by id ("image-1", "model-2", ...).
//
// Created: 2026.12.09
// Updated: 2026.12.11

import { Niivue, NVImage, NVMesh, NVMeshLayerDefaults, SLICE_TYPE, SHOW_RENDER, DRAG_MODE } from "@niivue/niivue";
import { readVtp } from "../io/vtk-reader.js";
import { readVes } from "../io/ves-reader.js";
import { readTre } from "../io/tre-reader.js";
import { fileName, extension } from "../io/formats.js";

const LAYOUTS = ["hero", "grid", "3d", "2d"];
const HERO_FRACTION = 0.6;

async function readBuffer(src) {
  if (typeof src !== "string") return src.arrayBuffer();
  const res = await fetch(src);
  if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

// Projection: slice planes in the order of NiiVue's RAS texture axes (x, y, z) and the modes
const PLANES = ["sagittal", "coronal", "axial"];
const PROJECTION_MODES = ["off", "MIP", "MinIP"];

// 3D camera [azimuth, elevation] facing each slice plane: [front, opposite side]
// (NiiVue: 0, 0 looks from posterior, 90, 0 from the left, 0, 90 from above); null: NiiVue's default.
const CAMERA_VIEWS = {
  axial: [[0, 90], [0, -90]],      // from superior (S), inferior (I)
  coronal: [[180, 0], [0, 0]],     // from anterior (A), posterior (P)
  sagittal: [[90, 0], [270, 0]],   // from left (L), right (R)
  null: [[110, 10]],
};

function minMax(values) {
  let mn = Infinity, mx = -Infinity;
  for (const v of values) { if (v < mn) mn = v; if (v > mx) mx = v; }
  return [mn, mx];
}

// --- shader patches ------------------------------------------------------------------------
// If a shader text does not match (other NiiVue version), NiiVue's shader is kept with a warning.

// Projection on the slice planes, shared by the patched shaders. NiiVue samples one RGBA texture
// (the data after the colour map, in RAS order) for all planes, so the projection is done per
// fragment: samples along the plane normal within the slab, the brightest (MIP) or darkest
// (MinIP) one wins. Overlays (masks) compare alpha and are always MIP, so masks cover the
// structures in the slab.
//   mkProjMode: per texture axis x, y, z (sagittal, coronal, axial plane): 0 off, 1 MIP, 2 MinIP
//   mkProjHalf: half slab thickness per axis, as a fraction of the volume (1: the whole volume)
const PROJECT_GLSL = `
uniform ivec3 mkProjMode;
uniform vec3 mkProjHalf;
vec4 mkProject(highp sampler3D tex, vec3 p, int a, bool isOverlay) {
	vec4 best = texture(tex, p);
	vec3 axis = vec3(a == 0 ? 1.0 : 0.0, a == 1 ? 1.0 : 0.0, a == 2 ? 1.0 : 0.0);
	int mode = a == 0 ? mkProjMode.x : (a == 1 ? mkProjMode.y : mkProjMode.z);
	if (mode == 0) return best;
	float size = dot(vec3(textureSize(volume, 0)), axis);
	int n = min(int(floor(dot(mkProjHalf, axis) * size + 0.5)), 2048);
	vec3 dv = axis / size;
	float sgn = (mode == 2 && !isOverlay) ? -1.0 : 1.0;
	const vec3 lum = vec3(0.299, 0.587, 0.114);
	float bestV = sgn * (isOverlay ? best.a : dot(best.rgb, lum));
	for (int i = -n; i <= n; i++) {
		vec3 q = p + float(i) * dv;
		float t = dot(q, axis);
		if (i == 0 || t < 0.0 || t > 1.0) continue;
		vec4 c = texture(tex, q);
		float v = sgn * (isOverlay ? c.a : dot(c.rgb, lum));
		if (v > bestV) { best = c; bestV = v; }
	}
	return best;
}`;

// Copy the values of the scalar, vector, sampler and mat4 uniforms of one program to another
// (NiiVue sets some only once, e.g. the sampler units of the slice shader).
function copyUniforms(gl, from, to) {
  gl.useProgram(to);
  const n = gl.getProgramParameter(from, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const { name, type, size } = gl.getActiveUniform(from, i);
    const loc = gl.getUniformLocation(to, name);
    if (size !== 1 || loc === null) continue;
    const value = gl.getUniform(from, gl.getUniformLocation(from, name));
    if (type === gl.FLOAT) gl.uniform1f(loc, value);
    else if (type === gl.FLOAT_VEC2) gl.uniform2fv(loc, value);
    else if (type === gl.FLOAT_VEC3) gl.uniform3fv(loc, value);
    else if (type === gl.FLOAT_VEC4) gl.uniform4fv(loc, value);
    else if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(loc, false, value);
    else if ([gl.INT, gl.BOOL, gl.SAMPLER_2D, gl.SAMPLER_3D].includes(type)) gl.uniform1i(loc, Number(value));
  }
}

// Rebuild the program of a NiiVue Shader object with its fragment source changed by
// edit(frag); patterns: regexps that must all match the original fragment source.
// Returns true when the new program is in place.
function replaceFragment(gl, shader, label, patterns, edit) {
  const sources = {};
  for (const s of gl.getAttachedShaders(shader.program) ?? []) {
    sources[gl.getShaderParameter(s, gl.SHADER_TYPE)] = gl.getShaderSource(s);
  }
  const vert = sources[gl.VERTEX_SHADER];
  const orig = sources[gl.FRAGMENT_SHADER];
  if (!vert || !orig || !patterns.every(re => re.test(orig))) {
    console.warn(`mk-viewer3d: unknown NiiVue ${label} shader, not patched`);
    return false;
  }
  const frag = edit(orig);
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn(`mk-viewer3d: patched ${label} shader failed to link:`, gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return false;
  }
  copyUniforms(gl, shader.program, program);
  // same uniform lookup as NiiVue's Shader class
  const uniforms = {};
  for (const m of (vert + frag).matchAll(/uniform[^;]+[ ](\w+);/g)) {
    uniforms[m[1]] = gl.getUniformLocation(program, m[1]);
  }
  gl.deleteProgram(shader.program);
  shader.program = program;
  shader.uniforms = uniforms;
  return true;
}

// NiiVue's "slices in 3D" render shader draws only the background image on the three planes and
// ray-casts overlays (masks) through the whole volume, so a mask shows up as a solid object.
// Rewrite that shader so overlays are blended onto the planes only, as in the 2D slices.
// The overlay colour at the plane hit is kept in ovPlane and composited "over" the background
// after its opacity is applied, so masks stay visible when the background image is hidden.
// Both are sampled with mkProject along the normal of the plane hit (the nearest of the three).
const FRAG_OUT = /(\nout vec4 fColor;)/;
const PLANE_HIT = /\n(\s*)colAcc = texture\(volume, samplePos\.xyz\);/;
const OVERLAY_PASS = /\/\/overlay pass/;
const OVERLAY_ON_PLANE = `
	float oa = ovPlane.a;
	float outA = oa + (1.0 - oa) * fColor.a;
	if (outA > 0.0)
		fColor.rgb = (ovPlane.rgb * oa + fColor.rgb * fColor.a * (1.0 - oa)) / outA;
	fColor.a = outA;
	return; //overlay pass`;

function patchSliceRenderShader(nv) {
  return replaceFragment(nv.gl, nv.renderSliceShader, "slice render", [FRAG_OUT, PLANE_HIT, OVERLAY_PASS], frag => frag
    .replace(FRAG_OUT, `$1\nvec4 ovPlane = vec4(0.0);${PROJECT_GLSL}`)
    .replace(PLANE_HIT, "\n$1int mkAxis = dis == adis ? 2 : (dis == cdis ? 1 : 0);"
                      + "\n$1colAcc = mkProject(volume, samplePos.xyz, mkAxis, false);"
                      + "\n$1ovPlane = mkProject(overlay, samplePos.xyz, mkAxis, true);")
    .replace(OVERLAY_PASS, OVERLAY_ON_PLANE));
}

// NiiVue's 2D slice shader: background and overlays sampled with mkProject along the slice
// normal (axCorSag 0 axial, 1 coronal, 2 sagittal = texture axis z, y, x).
const SLICE_OUT = /(\nout vec4 color;)/;
const SLICE_BACKGROUND = /vec4 background = texture\(volume, texPos\);/;
const SLICE_OVERLAY = /ocolor = texture\(overlay, texPos\);/;

function patchSliceShader(nv) {
  return replaceFragment(nv.gl, nv.sliceMMShader, "2D slice", [SLICE_OUT, SLICE_BACKGROUND, SLICE_OVERLAY], frag => frag
    .replace(SLICE_OUT, `$1${PROJECT_GLSL}`)
    .replace(SLICE_BACKGROUND, "vec4 background = mkProject(volume, texPos, 2 - axCorSag, false);")
    .replace(SLICE_OVERLAY, "ocolor = mkProject(overlay, texPos, 2 - axCorSag, true);"));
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
  // shaders that do the projection (both patches also fail only together with other NiiVue versions)
  const projectionShaders = [
    patchSliceRenderShader(nv) && nv.renderSliceShader,
    patchSliceShader(nv) && nv.sliceMMShader,
  ].filter(Boolean);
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
    updateProjection();  // the slab depends on the background image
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
    if (cal_min !== undefined || cal_max !== undefined) setLayer(id, { cal_min, cal_max });
    return id;
  }

  // Mask / label image: every value > 0 in one colour (a NiiVue colour map: red, green, blue, ...),
  // background transparent. Load the image first: the first volume is the background.
  async function loadMask(src, { color = "red", opacity = 0.5, name } = {}) {
    name ??= fileName(src);
    const vol = await readVolume(src, { name, colormap: color, opacity, cal_min: 0.5, cal_max: 1, trustCalMinMax: true });
    const id = addLayer("mask", name, vol, { opacity, colormap: color });
    return id;
  }

  // color: [r, g, b] 0-255; default: the colour in a .ves / .tre file, else fallbackColor, else white
  // geometry: a ready mesh { points, triangles, scalars } (src is then ignored, give name)
  async function loadModel(src, { color = null, fallbackColor = null, opacity = 1, scalar = null,
                                  colormap = "warm", name, geometry = null } = {}) {
    name ??= fileName(src);
    const ext = extension(name);
    let mesh;
    let data = {};
    if (geometry || ext === ".vtp" || ext === ".ves" || ext === ".tre") {
      let geom = geometry;
      if (!geom) {
        const buffer = await readBuffer(src);
        const text = () => new TextDecoder().decode(buffer);
        geom = ext === ".vtp" ? readVtp(buffer) : ext === ".tre" ? readTre(text()) : readVes(text());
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
      if (scalar) throw new Error(`${name}: scalar colouring is supported for .vtp, .ves and .tre only`);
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
    updateColorbars();
    resetCrosshair3D();
    updateProjection();
  }

  // --- projection (MIP / MinIP) ----------------------------------------------------------
  // Each slice plane (in 2D and on the 3D planes) shows the projection of a slab centred on it,
  // along its normal: scrolling the slice moves the slab. Done in the patched shaders, so the
  // data, the layout and the models stay as they are. One slab thickness for all planes.
  let projection = { axial: "off", coronal: "off", sagittal: "off", slabMM: Infinity };

  // extent in mm of the background image along the normal of a plane; 0: no image
  function extentMM(plane) {
    const vol = nv.volumes[0];
    const a = PLANES.indexOf(plane) + 1;
    return vol ? vol.dimsRAS[a] * vol.pixDimsRAS[a] : 0;
  }

  function updateProjection() {
    const gl = nv.gl;
    const modes = PLANES.map(p => PROJECTION_MODES.indexOf(projection[p]));
    const half = PLANES.map(p => {
      const extent = extentMM(p);
      return Number.isFinite(projection.slabMM) && extent > 0 ? Math.min(1, projection.slabMM / 2 / extent) : 1;
    });
    for (const shader of projectionShaders) {
      gl.useProgram(shader.program);
      gl.uniform3i(shader.uniforms.mkProjMode, ...modes);
      gl.uniform3f(shader.uniforms.mkProjHalf, ...half);
    }
    nv.drawScene();
  }

  // axial, coronal, sagittal: "off" | "MIP" | "MinIP" - the projection on that plane;
  // slabMM: slab thickness in mm (Infinity: the whole volume). Omitted options keep their value.
  function setProjection(opts = {}) {
    const next = { ...projection };
    for (const p of PLANES) {
      if (opts[p] === undefined) continue;
      if (!PROJECTION_MODES.includes(opts[p])) throw new Error(`unknown projection: ${opts[p]} (use ${PROJECTION_MODES.join(", ")})`);
      next[p] = opts[p];
    }
    if (opts.slabMM !== undefined) next.slabMM = opts.slabMM > 0 ? opts.slabMM : Infinity;
    if (!projectionShaders.length && PLANES.some(p => next[p] !== "off")) {
      console.warn("mk-viewer3d: projection needs the patched NiiVue shaders (see the warnings above)");
    }
    projection = next;
    updateProjection();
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

  // 3D camera facing a slice plane ("axial" | "coronal" | "sagittal"; opposite: from the other side),
  // or NiiVue's default oblique view (no plane); the 3D zoom goes back to 1.
  function resetCamera(plane = null, { opposite = false } = {}) {
    if (!(String(plane) in CAMERA_VIEWS)) throw new Error(`unknown plane: ${plane} (use ${PLANES.join(", ")})`);
    const views = CAMERA_VIEWS[String(plane)];
    nv.scene.volScaleMultiplier = 1;
    nv.setRenderAzimuthElevation(...views[opposite ? views.length - 1 : 0]);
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
    resetCamera,
    crosshair3d: () => nv.opts.show3Dcrosshair,
    setProjection,
    projection: () => ({ ...projection }),
    // extent in mm of the background image along the normal of a plane (for a slab slider); 0: no image
    extentMM,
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
