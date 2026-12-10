"""Fill data/ with local test data for mk-viewer3d, made from the mk_vtk sample data (group A).

Outputs (data/ is not in git):
- bg01cm_x1.nii.gz: bg01 brain vessel crop image (gzipped copy of bg01/bg01cm_x1.nii)
- bg01cm_x1_vessels_mask.nii.gz: bg01 vessel mask (copy of bg01/bg01cm_x1_vef_0o50_1o75q_tho14.nii.gz)
- vessels_bg01.vtp: smoothed surface of the bg01 vessel mask, world mm (NIfTI affine)
- tree_normal01.vtp: tubes of the normal01 vessel tree, point scalar radius_mm
- t2_tse_tra_2mm.nii.gz: MR (T2 TSE) of a 3D-printed phantom (copy of t2_tse/t2_tse_tra_2mm.nii.gz)
- voxels3.vtk: surface of three voxels, legacy VTK PolyData (copy of voxels3/voxels3-bin.vtk)
- dicom/phantom_t1_tse_tra_2mm/: DICOM series (T1 TSE) of the phantom, 51 files, de-identified
  (copy of dicom/phantom_t1_tse_tra_2mm/)
- samples.json: list of the files above for the "Samples" section of the viewer
  ([{"file", "kind", "title"}], kind: image | mask | model; a DICOM series:
  {"files": [...], "kind": "dicom", "title"}, all files of the series, as a web server lists no folders)

Run in the mk_vtk Python environment (nibabel, numpy, vtk):
    /path/to/mk_vtk/.venv/bin/python scripts/make_sample_data.py \
        [--src /path/to/mk_vtk-sample-data] [--out data]
The source folder can also be given as MK_VTK_DATA.

Created: 2026.12.09
Updated: 2026.12.10
"""
import argparse
import gzip
import json
import os
import shutil
from pathlib import Path

import nibabel as nib
import numpy as np
import vtk
from vtk.util import numpy_support as ns

ROOT = Path(__file__).resolve().parent.parent

# data/samples.json, in this order in the viewer: (file, kind, title)
SAMPLES = [
    ("bg01cm_x1.nii.gz", "image", "bg01 brain image crop with vessels"),
    ("bg01cm_x1_vessels_mask.nii.gz", "mask", "bg01 vessel mask"),
    ("vessels_bg01.vtp", "model", "bg01 vessel surface"),
    ("tree_normal01.vtp", "model", "normal01 vessel tree (radius_mm)"),
    ("t2_tse_tra_2mm.nii.gz", "image", "phantom MR, T2 TSE transversal"),
    ("voxels3.vtk", "model", "three voxels (legacy .vtk)"),
]

# DICOM series copied to data/dicom/<name>/ and listed in samples.json: (folder in --src, title)
DICOM_SAMPLES = [
    ("dicom/phantom_t1_tse_tra_2mm", "phantom MR, DICOM series T1 TSE"),
]


def write_vtp(poly, path):
    """Binary, zlib-compressed VTK XML PolyData."""
    w = vtk.vtkXMLPolyDataWriter()
    w.SetFileName(str(path))
    w.SetInputData(poly)
    w.SetDataModeToBinary()
    w.SetCompressorTypeToZLib()
    if not w.Write():
        raise RuntimeError(f"cannot write {path}")


def array_to_vtk_image(arr, origin=(0, 0, 0)):
    """numpy (i, j, k) array -> vtkImageData with unit spacing."""
    img = vtk.vtkImageData()
    img.SetDimensions(*arr.shape)
    img.SetOrigin(*origin)
    va = ns.numpy_to_vtk(np.ascontiguousarray(arr.ravel(order="F")), deep=True)
    va.SetName("scalars")
    img.GetPointData().SetScalars(va)
    return img


def mask_surface(mask_path):
    """Smoothed iso-surface of a binary NIfTI mask, in world mm."""
    nii = nib.load(mask_path)
    mask = (np.asarray(nii.dataobj) > 0).astype(np.float32)
    pad = np.pad(mask, 1)  # close the surface at the crop border
    fe = vtk.vtkFlyingEdges3D()
    fe.SetInputData(array_to_vtk_image(pad, origin=(-1, -1, -1)))  # voxel index space
    fe.SetValue(0, 0.5)
    sm = vtk.vtkWindowedSincPolyDataFilter()
    sm.SetInputConnection(fe.GetOutputPort())
    sm.SetNumberOfIterations(20)
    sm.SetPassBand(0.1)
    sm.NormalizeCoordinatesOn()
    m = vtk.vtkMatrix4x4()
    for i in range(4):
        for j in range(4):
            m.SetElement(i, j, nii.affine[i, j])
    tf = vtk.vtkTransform()
    tf.SetMatrix(m)
    tpf = vtk.vtkTransformFilter()
    tpf.SetInputConnection(sm.GetOutputPort())
    tpf.SetTransform(tf)
    nrm = vtk.vtkPolyDataNormals()
    nrm.SetInputConnection(tpf.GetOutputPort())
    nrm.ConsistencyOn()
    nrm.Update()
    surface = nrm.GetOutput()
    surface.GetPointData().RemoveArray("scalars")  # iso-value copied from the input image, meaningless
    return surface


def tree_tubes(ves_path):
    """Tubes along the segments of a .ves vessel tree (x1 y1 z1 x2 y2 z2 r, metres)."""
    seg = np.loadtxt(ves_path, skiprows=1) * 1000.0  # m -> mm
    pts = vtk.vtkPoints()
    lines = vtk.vtkCellArray()
    rad = vtk.vtkFloatArray()
    rad.SetName("radius_mm")
    for x1, y1, z1, x2, y2, z2, r in seg:
        a = pts.InsertNextPoint(x1, y1, z1)
        b = pts.InsertNextPoint(x2, y2, z2)
        rad.InsertNextValue(r)
        rad.InsertNextValue(r)
        lines.InsertNextCell(2)
        lines.InsertCellPoint(a)
        lines.InsertCellPoint(b)
    lp = vtk.vtkPolyData()
    lp.SetPoints(pts)
    lp.SetLines(lines)
    lp.GetPointData().SetScalars(rad)
    tube = vtk.vtkTubeFilter()
    tube.SetInputData(lp)
    tube.SetVaryRadiusToVaryRadiusByAbsoluteScalar()
    tube.SetNumberOfSides(10)
    tube.CappingOn()
    tube.Update()
    return tube.GetOutput()


def main():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--src", type=Path, default=os.environ.get("MK_VTK_DATA"),
                   help="mk_vtk sample data folder (default: $MK_VTK_DATA)")
    p.add_argument("--out", type=Path, default=ROOT / "data", help="output folder (default: data/)")
    args = p.parse_args()
    if args.src is None:
        p.error("give --src or set MK_VTK_DATA")
    src, out = args.src, args.out
    out.mkdir(parents=True, exist_ok=True)

    with open(src / "bg01/bg01cm_x1.nii", "rb") as fi, gzip.open(out / "bg01cm_x1.nii.gz", "wb") as fo:
        shutil.copyfileobj(fi, fo)
    print("bg01cm_x1.nii.gz")

    shutil.copy2(src / "bg01/bg01cm_x1_vef_0o50_1o75q_tho14.nii.gz", out / "bg01cm_x1_vessels_mask.nii.gz")
    print("bg01cm_x1_vessels_mask.nii.gz")

    vessels = mask_surface(src / "bg01/bg01cm_x1_vef_0o50_1o75q_tho14.nii.gz")
    write_vtp(vessels, out / "vessels_bg01.vtp")
    print(f"vessels_bg01.vtp: {vessels.GetNumberOfPoints()} points, {vessels.GetNumberOfCells()} cells")

    tree = tree_tubes(src / "normal01/normal01_4000_036.ves")
    write_vtp(tree, out / "tree_normal01.vtp")
    r = tree.GetPointData().GetArray("radius_mm").GetRange()
    print(f"tree_normal01.vtp: {tree.GetNumberOfPoints()} points, radius_mm {r[0]:.3f}-{r[1]:.3f}")

    for name, copy in [("t2_tse/t2_tse_tra_2mm.nii.gz", "t2_tse_tra_2mm.nii.gz"),
                       ("voxels3/voxels3-bin.vtk", "voxels3.vtk")]:
        shutil.copy2(src / name, out / copy)
        print(copy)

    samples = [{"file": f, "kind": k, "title": t} for f, k, t in SAMPLES]
    missing = [s["file"] for s in samples if not (out / s["file"]).exists()]
    if missing:
        raise RuntimeError(f"samples.json lists missing files: {missing}")

    for folder, title in DICOM_SAMPLES:
        dest = out / "dicom" / Path(folder).name
        if dest.exists():
            shutil.rmtree(dest)
        shutil.copytree(src / folder, dest)
        files = sorted(f.relative_to(out).as_posix() for f in dest.rglob("*") if f.is_file())
        samples.append({"files": files, "kind": "dicom", "title": f"{title} ({len(files)} files)"})
        print(f"{dest.relative_to(out)}/: {len(files)} files")

    (out / "samples.json").write_text(json.dumps(samples, indent=2) + "\n")
    print(f"samples.json: {len(samples)} samples")


if __name__ == "__main__":
    main()
