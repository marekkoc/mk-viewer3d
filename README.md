# mk-viewer3d

A lightweight 3D viewer that runs in the web browser: 3D images (NIfTI, `.npy`, `.raw`, `.mat`) and
3D surface models (`.vtp`, `.stl`, legacy `.vtk`, `.ves` vessel trees, centrelines from `.mat`)
in one view, with 2D slices and a 3D render.

- No build step: static HTML and ES modules, libraries served from `lib/` (works offline).
- A thin layer on [NiiVue](https://github.com/niivue/niivue); `.vtp` files are read with the
  [vtk.js](https://github.com/Kitware/vtk-js) XML reader.
- Visualisation only; image processing stays in Python
  (e.g. [mk_vtk](https://github.com/marekkoc/mk_vtk), which writes the `.vtp` / NIfTI files).

**Status:** prototype. Planned next: `.vti`, DICOM series.

## Quick start

Requirements: Python 3 (local web server), a browser with WebGL 2.

```bash
scripts/serve.sh            # http://127.0.0.1:7600/
```

Test data lives in `data/` (not in git). To make it from the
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

## Using the page

- **Open files:** the "+ Image", "+ Mask" and "+ Model" buttons, or drag and drop files onto the page.
  A dropped NIfTI file with "mask" as a word in its name (`brain_mask.nii.gz`) is loaded as a mask.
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
- In the 3D view the three slice planes are drawn with the image and its masks on them.

## File formats

| Format | Loaded as | Notes |
|---|---|---|
| `.nii`, `.nii.gz` | image, mask | NIfTI-1 / NIfTI-2 |
| `.npy` | image, mask | NumPy array of shape `(x, y, z)` or `(x, y)`, as in nibabel; C and Fortran order; voxel size 1 mm |
| `.raw` | image, mask | headerless; a dialog asks for size X Y Z, data type, byte order, voxel size and header bytes; x changes fastest |
| `.vtp` | model | VTK XML PolyData; point scalars can colour the model |
| `.stl`, `.vtk` | model | `.vtk`: legacy PolyData (from VTK 9 write it with `WriteArrayMetaDataOff()`) |
| `.ves` | model | vessel tree as text: optional first line `R G B` (0-1 or 0-255), then one segment per line `xp yp zp xk yk zk r` in metres; drawn as cylinders in mm with point scalar `radius_mm` |
| `.mat` | image, mask or model | MATLAB 5 (not 7.3 / HDF5); one variable, chosen in a dialog if there are several; a 3D array is an image, an N x 3..32 array is a centreline (columns 4-6, or 1-3 if fewer than 6 columns) drawn as a thin tube with balls; the buttons force the kind |

`.npy`, `.raw` and `.mat` images are converted to NIfTI in memory before NiiVue reads them.

## API

```js
import { createVolumeView } from "./src/views/volume-view.js";

const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes", crosshair3d: false });

const img = await view.loadImage("data/image.nii.gz", { colormap: "gray" });   // URL or File
const mask = await view.loadMask("data/image_mask.nii.gz", { color: "red", opacity: 0.5 });
const tree = await view.loadModel("data/model.vtp",
                                  { scalar: "radius_mm", colormap: "warm" });      // .vtp, .stl, .vtk, .ves

view.setLayer(tree, { opacity: 0.5 });          // visible, opacity, color, colormap, scalar
view.setLayer(img, { cal_min: 0, cal_max: 50 }); // brightness window of an image
view.onContrastChange(id => ...);               // the window was changed with the mouse
view.removeLayer(mask);
view.layers();                                  // [{ id, name, type, visible, opacity, color, colormap, scalar, scalars,
                                                //    cal_min, cal_max, global_min, global_max }]
view.setLayout("grid");                         // "hero" | "grid" | "3d" | "2d"
await view.setRender3d("volume");               // "planes" | "volume"
view.setCrosshair3d(true);  view.crosshair3d(); // 3D crosshair on / off
view.niivue;                                    // the NiiVue instance, for everything else
```

All formats, with the kind chosen from the file name: `loadFile(view, src)` in `src/io/formats.js`.
The page needs an import map for NiiVue (see `index.html`).

## Layout

```
index.html                  viewer page
src/app.js                  page glue: open buttons, drag-and-drop, ?file= / ?mask= / ?scene=
src/views/volume-view.js    NiiVue wrapper: slices + 3D, images, masks, models, layers
src/io/formats.js           file name -> loader; .npy / .raw / .mat conversion
src/io/vtk-reader.js        .vtp reader (vtk.js) -> points, triangles, point scalars
src/io/raw-reader.js        .npy and .raw -> NIfTI in memory
src/io/ves-reader.js        .ves vessel tree -> cylinders
src/io/mat-reader.js        MATLAB 5 .mat reader
src/io/tube-mesh.js         cylinder and sphere meshes
src/ui/layers-panel.js      open buttons, Scenes, Samples, layers, 3D crosshair button
src/ui/raw-dialog.js        .raw parameters dialog
src/ui/mat-dialog.js        .mat variable dialog
lib/                        third-party libraries, pinned (see lib/VERSIONS.md)
scripts/vendor.sh           downloads the libraries into lib/
scripts/make_sample_data.py makes local test data in data/ and data/samples.json
scripts/make_scenes.py      makes scenes from the mk_vtk examples in data/scenes/ and data/scenes.json
scripts/serve.sh            local web server on port 7600
```

## Third-party libraries

NiiVue, @niivue/dicom-loader, @niivue/dcm2niix (BSD-2-Clause) and the vtk.js XML PolyData reader
(BSD-3-Clause). Versions, sources and checksums: [`lib/VERSIONS.md`](lib/VERSIONS.md).

## License

BSD 3-Clause, see [`LICENSE`](LICENSE). Copyright (c) 2026, Marek Kociński.
