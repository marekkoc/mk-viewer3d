# mk-viewer3d

A lightweight 3D viewer that runs in the web browser: 3D images (NIfTI) and 3D surface models
(`.vtp`, `.stl`) in one view, with 2D slices and a 3D render.

- No build step: static HTML and ES modules, libraries served from `lib/` (works offline).
- A thin layer on [NiiVue](https://github.com/niivue/niivue); `.vtp` files are read with the
  [vtk.js](https://github.com/Kitware/vtk-js) XML reader.
- Visualisation only; image processing stays in Python
  (e.g. [mk_vtk](https://github.com/marekkoc/mk_vtk), which writes the `.vtp` / NIfTI files).

**Status:** prototype. Planned next: `.vti`, DICOM series, masks, drag-and-drop and `?file=` loading.

## Quick start

Requirements: Python 3 (local web server), a browser with WebGL 2.

```bash
scripts/serve.sh            # http://127.0.0.1:7600/
```

The prototype page (`index.html`) loads test data from `data/` (not in git). To make it from the
[mk_vtk](https://github.com/marekkoc/mk_vtk) sample data, in the mk_vtk Python environment
(nibabel, numpy, vtk):

```bash
python scripts/make_sample_data.py --src /path/to/mk_vtk-sample-data
```

## API

```js
import { createVolumeView } from "./src/views/volume-view.js";

const view = await createVolumeView(canvas, { layout: "hero", render3d: "planes" });

const img = await view.loadImage("data/bg01cm_x1.nii.gz", { colormap: "gray" });   // URL or File
const tree = await view.loadModel("data/tree_normal01.vtp",
                                  { scalar: "radius_mm", colormap: "warm" });      // .vtp, .stl, ...

view.setLayer(tree, { opacity: 0.5 });          // visible, opacity, color, colormap
view.layers();                                  // [{ id, name, type }]
view.setLayout("grid");                         // "hero" | "grid" | "3d" | "2d"
await view.setRender3d("volume");               // "planes" | "volume"
view.niivue;                                    // the NiiVue instance, for everything else
```

The page needs an import map for NiiVue (see `index.html`).

## Layout

```
index.html                 prototype page
src/views/volume-view.js   NiiVue wrapper: slices + 3D, images, models, layers
src/io/vtk-reader.js       .vtp reader (vtk.js) -> points, triangles, point scalars
lib/                       third-party libraries, pinned (see lib/VERSIONS.md)
scripts/vendor.sh          downloads the libraries into lib/
scripts/make_sample_data.py  makes local test data in data/
scripts/serve.sh           local web server on port 7600
```

## Third-party libraries

NiiVue, @niivue/dicom-loader, @niivue/dcm2niix (BSD-2-Clause) and the vtk.js XML PolyData reader
(BSD-3-Clause). Versions, sources and checksums: [`lib/VERSIONS.md`](lib/VERSIONS.md).

## License

BSD 3-Clause, see [`LICENSE`](LICENSE). Copyright (c) 2026, Marek Kociński.
