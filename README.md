# mk-viewer3d

A lightweight 3D viewer that runs in the web browser: 3D images (NIfTI, DICOM series, `.mha`, `.vti`, `.npy`,
`.raw`, `.mat`) and 3D surface models (`.vtp`, `.stl`, legacy `.vtk`, `.ves` and `.tre` vessel trees, centrelines from `.mat`)
in one view, with 2D slices and a 3D render.

- No build step: static HTML and ES modules, libraries served from `lib/` (works offline).
- A thin layer on [NiiVue](https://github.com/niivue/niivue); `.vtp` files are read with the
  [vtk.js](https://github.com/Kitware/vtk-js) XML reader; DICOM series are converted in the browser by
  [dcm2niix](https://github.com/rordenlab/dcm2niix) (WebAssembly).
- A separate page, `tags.html`, shows DICOM tags (read only).
- Visualisation only; image processing stays in Python
  (e.g. [mk_vtk](https://github.com/marekkoc/mk_vtk), which writes the `.vtp` / NIfTI files).

**Status:** prototype; the planned first version (v1) is complete.

**Demo:** <https://marekkoc.github.io/mk-viewer3d/> (GitHub Pages, with the small data set in `demo/data/`;
the DICOM tags page: <https://marekkoc.github.io/mk-viewer3d/tags.html>).

## Screenshots

Brain image crop with a vessel mask (red, on the slices) and the vessel surface (`.vtp`, gold):

![Vessel image, mask and surface](docs/screenshots/viewer-vessels.png)

Vessel skeleton branches coloured by branch number (scene 10, from the mk_vtk examples):

![Skeleton branches](docs/screenshots/viewer-branches.png)

Numerical vessel tree model, iso-surface (scene 05):

![Vessel tree model](docs/screenshots/viewer-vessel-model.png)

DICOM series of an MR phantom, converted in the browser by dcm2niix:

![DICOM series](docs/screenshots/viewer-dicom.png)

DICOM tags page (`tags.html`):

![DICOM tags](docs/screenshots/tags.png)

## Quick start

Requirements: Python 3 (local web server), a browser with WebGL 2.

```bash
scripts/serve.sh            # http://127.0.0.1:7600/
```

The page takes its Samples, Scenes and the "example" link from `data/` if it has `samples.json`,
else from `demo/data/`. `demo/data/` is in git (about 15 MB: the bg01 vessel image, mask and surface,
the phantom DICOM series and six scenes), so a fresh clone works at once.

Full local test data lives in `data/` (not in git). To make it from the
[mk_vtk](https://github.com/marekkoc/mk_vtk) sample data, in the mk_vtk Python environment
(nibabel, numpy, vtk):

```bash
python scripts/make_sample_data.py --src /path/to/mk_vtk-sample-data
```

The script also writes `data/samples.json`, the list shown in the "Samples" section of the page.

Ready-made scenes (sets of layers) that show the 3D content of the mk_vtk examples 03, 05, 09, 10,
11, 12 and 13 are made by a second script, in the same environment (it also needs `mk_vtk`
itself), after `make_sample_data.py`:

```bash
python scripts/make_scenes.py --src /path/to/mk_vtk-sample-data
```

It writes the files to `data/scenes/` and the list to `data/scenes.json`
(`[{ id, title, source, layers: [{ file, kind, color, opacity, colormap, scalar, cal_min, cal_max }] }]`,
`file` relative to the list; options other than `file` and `kind` are optional).

With `--tof /path/to/tof-cases` (or `MK_TOF_DATA`) it also adds three TOF-MRA scenes from public
data, for local use only (not in the demo): `tof-lausanne` and `tof-ixi` - a TOF image, its circle
of Willis mask and a surface model of the mask coloured by label (one case each of the
[TopCoW release](https://zenodo.org/records/15692630): OpenNeuro Lausanne, CC0; IXI, CC BY-SA 3.0),
and `tof-unc` - a TOF image (`.mha`) with the whole vessel tree (`.tre`) of the
[UNC healthy MR database](https://data.kitware.com/#collection/591086ee8d777f16d01e0724)
(research use, no redistribution). The expected file names are in `TOF_CASES` in the script.

`demo/data/` is a fixed subset of `data/`, copied by a third script (no packages needed), after the two above:

```bash
python3 scripts/make_demo_data.py
```

## Using the page

- **Open files:** the "+ Image", "+ Mask" and "+ Model" buttons, or drag and drop files onto the page.
  A dropped NIfTI file with "mask" as a word in its name (`brain_mask.nii.gz`) is loaded as a mask.
- **DICOM:** the "+ DICOM" button (choose a folder), or drop DICOM files or a folder; all DICOM files
  of one drop are converted together, one image layer per series (named `<series number> <description>`).
- **URL:** `index.html?file=data/image.nii.gz&mask=data/image_mask.nii.gz&file=data/model.vtp`;
  `?file=` chooses the kind from the file name, `?mask=` loads a mask. Images are loaded first,
  then masks, then models.
- **Scenes:** one click replaces all layers with a scene from `data/scenes.json`;
  the URL becomes `index.html?scene=03`, which loads the scene directly.
- **Samples:** one click loads a test file listed in `data/samples.json`.
- **Layers:** visibility, opacity, colour map (images, masks), brightness window ("window":
  min and max sliders, images), colour or "colour by" a point scalar (models), and "×" to remove the layer.
- **Mouse:** left button - crosshair on the slices, rotate in 3D; right button drag on a slice -
  brightness and contrast of the background image (down brighter, up darker; left more contrast,
  right less); middle button drag - pan; wheel - zoom (3D) or change slice (2D).
- **3D crosshair:** the crosshair button (off by default) shows the cursor lines in the 3D view.
- **View:** the buttons "axial", "coronal", "sagittal" turn the 3D view to face that plane, from superior,
  anterior, left (Shift+click: from the other side); "reset" gives the default oblique view. The 3D zoom
  goes back to 1. Keys: **1**, **2**, **3** (Shift: the other side), **0** - reset.
- **Projection** (shown when an image or mask is loaded): a slice plane (axial, coronal, sagittal) and
  its mode: "off", "MIP" or "MinIP" (maximum / minimum intensity projection); the slab thickness in mm
  is one for all planes (right end: "full", the whole volume). The plane shows, in 2D and in the 3D view,
  the projection of a slab centred on it along its normal, so moving the slice moves the slab; the
  layout and the models stay. Masks are always projected with MIP. Keys: **m** - MIP on all three
  planes, **Shift+M** - MinIP on all three planes; the same key again turns it off. The projection is
  done on the GPU on the displayed colours (8 bits after the colour map): exact for gray, by brightness
  for other colour maps.
- In the 3D view the three slice planes are drawn with the image and its masks on them.

## DICOM tags page

`tags.html` (link "tags" in the viewer header): drop DICOM files or a folder, or use "Files" / "Folder".
Files are grouped by series (SeriesInstanceUID) and sorted by InstanceNumber; a click on a file shows
its tags (tag, name, VR, value; sequences indented). The filter box matches tag, name or value;
"differ in series" keeps only the tags whose value is not the same in every file of the series, with
the number of distinct values. Pixel data is not read. Nothing is sent anywhere: files are read in the browser.

## File formats

| Format | Loaded as | Notes |
|---|---|---|
| `.nii`, `.nii.gz` | image, mask | NIfTI-1 / NIfTI-2 |
| `.mha` | image, mask | MetaImage with the data in the same file (`ElementDataFile = LOCAL`), compressed or not; read by NiiVue (ITK LPS coordinates -> RAS) |
| `.npy` | image, mask | NumPy array of shape `(x, y, z)` or `(x, y)`, as in nibabel; C and Fortran order; voxel size 1 mm |
| `.raw` | image, mask | headerless; a dialog asks for size X Y Z, data type, byte order, voxel size and header bytes; x changes fastest |
| `.vti` | image, mask | VTK XML ImageData (e.g. `mk_vtk.image.write_vti`): ascii, base64 or raw appended data, no compression or zlib, header UInt32 / UInt64; the active point scalars (else the first point array), one component; position from `Origin`, `Spacing`, `Direction` and `Extent`; LZ4 / LZMA, big-endian and RGB / vector data are not supported |
| `.vtp` | model | VTK XML PolyData; point scalars can colour the model |
| `.stl`, `.vtk` | model | `.vtk`: legacy PolyData (from VTK 9 write it with `WriteArrayMetaDataOff()`) |
| `.ves` | model | vessel tree as text: optional first line `R G B` (0-1 or 0-255), then one segment per line `xp yp zp xk yk zk r` in metres; drawn as cylinders in mm with point scalar `radius_mm` |
| `.tre` | model | TubeTK / ITK SpatialObject vessel tree (e.g. `VascularNetwork.tre` of the UNC healthy MRA database): ASCII points with `x y z r` columns; each tube is drawn as one smooth tube with point scalar `radius_mm`; points in index units are scaled by `ElementSpacing`, then `Offset` and `TransformMatrix`, LPS -> RAS, so the tree lies on its `.mha` image; parent (group) transforms are not applied |
| DICOM | image, mask | files with `.dcm` or without an extension (recognised by `DICM` at byte 128); local files and folders only, not `?file=` URLs; converted to NIfTI by dcm2niix |
| `.mat` | image, mask or model | MATLAB 5 (not 7.3 / HDF5); one variable, chosen in a dialog if there are several; a 3D array is an image, an N x 3..32 array is a centreline (columns 4-6, or 1-3 if fewer than 6 columns) drawn as a thin tube with balls; the buttons force the kind |

`.npy`, `.raw`, `.vti`, `.mat` and DICOM images are converted to NIfTI in memory before NiiVue reads them.

## API

```js
import { createVolumeView } from "./src/views/volume-view.js";

const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes", crosshair3d: false });

const img = await view.loadImage("data/image.nii.gz", { colormap: "gray" });   // URL or File
const mask = await view.loadMask("data/image_mask.nii.gz", { color: "red", opacity: 0.5 });
const tree = await view.loadModel("data/model.vtp",
                                  { scalar: "radius_mm", colormap: "warm" });      // .vtp, .stl, .vtk, .ves, .tre

view.setLayer(tree, { opacity: 0.5 });          // visible, opacity, color, colormap, scalar
view.setLayer(img, { cal_min: 0, cal_max: 50 }); // brightness window of an image
view.onContrastChange(id => ...);               // the window was changed with the mouse
view.removeLayer(mask);
view.layers();                                  // [{ id, name, type, visible, opacity, color, colormap, scalar, scalars,
                                                //    cal_min, cal_max, global_min, global_max }]
view.setLayout("grid");                         // "hero" | "grid" | "3d" | "2d"
await view.setRender3d("volume");               // "planes" | "volume"
view.setCrosshair3d(true);  view.crosshair3d(); // 3D crosshair on / off
view.resetCamera("axial");                      // 3D view facing a plane: "axial" | "coronal" | "sagittal"
view.resetCamera("sagittal", { opposite: true }); // from the other side;  view.resetCamera(): default view
view.setProjection({ axial: "MIP", coronal: "MinIP", slabMM: 20 });  // per plane: "off" | "MIP" | "MinIP"; slabMM: Infinity = whole volume
view.projection();                              // { axial, coronal, sagittal, slabMM }
view.niivue;                                    // the NiiVue instance, for everything else
```

All formats, with the kind chosen from the file name: `loadFile(view, src)` in `src/io/formats.js`;
DICOM: `splitDicom(files)` picks the DICOM files, `loadDicom(view, files)` loads one image per series.
The page needs an import map for NiiVue and dcm2niix (see `index.html`).

```js
import { dicomToVolumes } from "./src/io/dicom-loader.js";
import { readTags, diffSeries } from "./src/io/dicom-tags.js";

const vols = await dicomToVolumes(files);   // [{ name, file }]: one NIfTI File per series
const rows = await readTags(file);          // [{ tag: "(0010,0010)", name, vr, value, depth }]
const diff = await diffSeries(files);       // [{ tag, name, vr, values }]: tags that differ
```

## Layout

```
index.html                  viewer page
tags.html                   DICOM tags page
src/app.js                  page glue: open buttons, drag-and-drop, ?file= / ?mask= / ?scene=
src/tags-app.js             page glue of tags.html: file list by series, tag table, filter
src/views/volume-view.js    NiiVue wrapper: slices + 3D, images, masks, models, layers
src/io/formats.js           file name -> loader; .npy / .raw / .mat conversion
src/io/vtk-reader.js        .vtp reader (vtk.js) -> points, triangles, point scalars
src/io/raw-reader.js        .npy and .raw -> NIfTI in memory
src/io/vti-reader.js        .vti (VTK XML ImageData) -> NIfTI in memory
src/io/ves-reader.js        .ves vessel tree -> cylinders
src/io/tre-reader.js        .tre (TubeTK) vessel tree -> tubes
src/io/mat-reader.js        MATLAB 5 .mat reader
src/io/tube-mesh.js         cylinder, sphere and polyline tube meshes
src/io/dicom-loader.js      DICOM series -> NIfTI (dcm2niix), DICOM file check, dropped folders
src/io/dicom-tags.js        DICOM tags (dcmjs), tags that differ in a series
src/ui/layers-panel.js      open buttons, view buttons, Scenes, Samples, layers, 3D crosshair button
src/ui/raw-dialog.js        .raw parameters dialog
src/ui/mat-dialog.js        .mat variable dialog
lib/                        third-party libraries, pinned (see lib/VERSIONS.md)
scripts/vendor.sh           downloads the libraries into lib/
scripts/make_sample_data.py makes local test data in data/ and data/samples.json
scripts/make_scenes.py      makes scenes from the mk_vtk examples (and TOF cases) in data/scenes/, data/scenes.json
scripts/make_demo_data.py   copies a small subset of data/ to demo/data/ (the GitHub Pages demo)
scripts/serve.sh            local web server on port 7600
demo/data/                  demo data in git: samples.json, scenes.json and their files
docs/screenshots/           screenshots used in this README
```

## Third-party libraries

NiiVue, @niivue/dicom-loader, @niivue/dcm2niix (BSD-2-Clause), the vtk.js XML PolyData reader
(BSD-3-Clause) and dcmjs (MIT). Versions, sources and checksums: [`lib/VERSIONS.md`](lib/VERSIONS.md).

## License

BSD 3-Clause, see [`LICENSE`](LICENSE). Copyright (c) 2026, Marek Kociński.
