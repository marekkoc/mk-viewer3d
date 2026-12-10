#!/usr/bin/env bash
# Download pinned third-party libraries into lib/ (no npm install, no build step).
#
# Sources:
#   - npm registry tarballs (npm pack): @niivue/niivue, @niivue/dicom-loader, @niivue/dcm2niix,
#     dcmjs (UMD build, DICOM tags)
#   - esm.sh single-file bundle: vtk.js XMLPolyDataReader (.vtp reader only)
#
# Usage: scripts/vendor.sh        (run from any directory; overwrites lib/<package>/)
# Versions and licenses: lib/VERSIONS.md (update it when you change a version here).
#
# Created: 2026.12.09
# Updated: 2026.12.10

set -euo pipefail

NIIVUE_VERSION="0.69.0"
DICOM_LOADER_VERSION="1.0.0"
DCM2NIIX_VERSION="1.4.20261029"
VTKJS_VERSION="38.2.14"
DCMJS_VERSION="1.1.1"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIB="$ROOT/lib"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# npm pack <spec> and unpack into $TMP/<name>/package
fetch_npm() {
  local spec="$1" name="$2"
  mkdir -p "$TMP/$name"
  (cd "$TMP/$name" && npm pack "$spec" --silent >/dev/null && tar xzf ./*.tgz)
}

echo "NiiVue $NIIVUE_VERSION"
fetch_npm "@niivue/niivue@$NIIVUE_VERSION" niivue
rm -rf "$LIB/niivue" && mkdir -p "$LIB/niivue"
cp "$TMP/niivue/package/dist/index.js" "$LIB/niivue/"

echo "dicom-loader $DICOM_LOADER_VERSION"
fetch_npm "@niivue/dicom-loader@$DICOM_LOADER_VERSION" dicom-loader
rm -rf "$LIB/dicom-loader" && mkdir -p "$LIB/dicom-loader"
cp "$TMP/dicom-loader/package/dist/index.mjs" "$LIB/dicom-loader/"

echo "dcm2niix $DCM2NIIX_VERSION"
fetch_npm "@niivue/dcm2niix@$DCM2NIIX_VERSION" dcm2niix
rm -rf "$LIB/dcm2niix" && mkdir -p "$LIB/dcm2niix"
cp "$TMP/dcm2niix/package/dist/"{index.jpeg.js,worker.jpeg.js,dcm2niix.jpeg.js,dcm2niix.jpeg.wasm} "$LIB/dcm2niix/"
cp "$TMP/dcm2niix/package/"{LICENSE,NOTICES} "$LIB/dcm2niix/"

echo "dcmjs $DCMJS_VERSION"
fetch_npm "dcmjs@$DCMJS_VERSION" dcmjs
rm -rf "$LIB/dcmjs" && mkdir -p "$LIB/dcmjs"
cp "$TMP/dcmjs/package/dist/dcmjs.js" "$TMP/dcmjs/package/License.txt" "$LIB/dcmjs/"

echo "vtk.js $VTKJS_VERSION (XMLPolyDataReader bundle)"
rm -rf "$LIB/vtk.js" && mkdir -p "$LIB/vtk.js"
curl -sSfL "https://esm.sh/@kitware/vtk.js@$VTKJS_VERSION/es2022/IO/XML/XMLPolyDataReader.bundle.mjs" \
  -o "$LIB/vtk.js/vtk-xml-polydata-reader.mjs"
if grep -qE '(from|import)[[:space:]]*"' "$LIB/vtk.js/vtk-xml-polydata-reader.mjs"; then
  echo "ERROR: vtk.js bundle has external imports" >&2
  exit 1
fi

echo
(cd "$LIB" && find . -type f ! -name VERSIONS.md | sort | xargs sha256sum)
du -sh "$LIB"
