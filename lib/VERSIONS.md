# Third-party libraries

Created: 2026-12-09 · Updated: 2026-12-10

Pinned copies, downloaded by `scripts/vendor.sh` (no npm install, no build step).
Served from the same origin as the viewer, so the dcm2niix Web Worker loads and the viewer works offline.

| Path | Package | Version | Source | License |
|---|---|---|---|---|
| `niivue/index.js` | `@niivue/niivue` | 0.69.0 | npm, `dist/index.js` (bundled, no external imports) | BSD-2-Clause |
| `dicom-loader/index.mjs` | `@niivue/dicom-loader` | 1.0.0 | npm, `dist/index.mjs` (imports `@niivue/dcm2niix` via import map) | BSD-2-Clause |
| `dcm2niix/` | `@niivue/dcm2niix` | 1.4.20261029 | npm, `dist/*.jpeg.*` (JS + WASM + worker), `LICENSE`, `NOTICES` | BSD-2-Clause |
| `dcmjs/dcmjs.js` | `dcmjs` | 1.1.1 | npm, `dist/dcmjs.js` (UMD build of `@dcmjs-org/dcmjs`, sets `globalThis.dcmjs`), `License.txt` | MIT |
| `vtk.js/vtk-xml-polydata-reader.mjs` | `@kitware/vtk.js` | 38.2.14 | esm.sh, `es2022/IO/XML/XMLPolyDataReader.bundle.mjs` (single file) | BSD-3-Clause |

Total size: about 6.0 MB.

## SHA-256 (2026-12-09, dcmjs 2026-12-10)

```
d34bf44535100724c8dfb88e8ce1718ff8b55ea725089cead567d6f23f5f3497  dcm2niix/dcm2niix.jpeg.js
782c20d8e213c0ae14e0de9ae7164ac1e23a13bb8450528d36d8f832201ce178  dcm2niix/dcm2niix.jpeg.wasm
8fb28c80dcaaa5f6a7b5a4c6fde3b0d646e621ce80874763c428676fc76a3a75  dcm2niix/index.jpeg.js
47047c9c803c138045cc6870991f5d7011597267bdb15fd90f54536cf0a782a2  dcm2niix/LICENSE
1c66bb3430429e52425b6ddbc117ecbc97d74873a411d8ef954c54d91fd43d61  dcm2niix/NOTICES
8da09b8437b19e769c61ea3fa03a27c5b3916db8e263515e34631a21214eebd1  dcm2niix/worker.jpeg.js
fbc7465d2dd1e1af3105f7a56c9d8b74402d60607b06c4b1ca038528db95e39c  dcmjs/dcmjs.js
6c94ad6dc5d0a69f1a81f7f3a3d3217a4fc1b723333aad27725e3b6ceaba1cb8  dcmjs/License.txt
10691863f57d5c4625bd7226d97cade6bae325ed71d8e0a106c454f52fea37c8  dicom-loader/index.mjs
d6c2be4feb1ad53b2ac76b4196da8d8fd2263b662b511c55ca0fd127eb6a6532  niivue/index.js
d8100b8b3a4fc37d705cbad065b1dbde9f82ec2761369d9476dceb1866f451b9  vtk.js/vtk-xml-polydata-reader.mjs
```

## Import map

```json
{ "imports": {
  "@niivue/niivue": "./lib/niivue/index.js",
  "@niivue/dicom-loader": "./lib/dicom-loader/index.mjs",
  "@niivue/dcm2niix": "./lib/dcm2niix/index.jpeg.js"
} }
```

The `.vtp` reader is imported by relative path: `import vtkXMLPolyDataReader from "../../lib/vtk.js/vtk-xml-polydata-reader.mjs"`.
dcmjs is a UMD file: `import "../../lib/dcmjs/dcmjs.js"` runs it, then `const { dcmjs } = globalThis`.
