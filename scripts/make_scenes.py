"""Fill data/scenes/ with ready-made scenes (sets of layers) based on the mk_vtk examples.

Every scene is the 3D content of one mk_vtk example (examples/NN_*.py), saved as files the
viewer reads: images as NIfTI, everything else (voxel cubes, spheres, arrows, tubes) as
triangle meshes in .vtp (lines become thin tubes: the viewer draws triangles only).

Scenes: 03 voxel skeleton, 05 vessel model normal01, 09 tangent vectors, 10 skeleton branches,
11 vessel centrelines, 12 .ves vessel tree, 13 vessel path.

With --tof (a folder of public TOF-MRA cases, see TOF_CASES; local only, not for the demo):
tof-lausanne, tof-ixi - TOF image, circle of Willis mask and a model of the mask (one surface
per label, point array "label"); tof-unc - TOF image (.mha) and the whole vessel tree (.tre).

Outputs (data/ is not in git):
- scenes/<id>_<name>/*.vtp, *.nii.gz: files of one scene
- scenes/shared/: files used by more than one scene
- scenes.json: [{"id", "title", "source", "layers": [{"file", "kind", ...}]}]; file is
  relative to scenes.json; kind: image | mask | model; optional: color (RGB 0-255),
  opacity, colormap, scalar (point array of a model to colour by)

Coordinates: bg01 scenes (10, 11) in world mm of the NIfTI affine, so that models lie on
the image; normal01 scenes (05, 12, 13) in voxels of the 256^3 image (1 voxel = 1 mm);
synthetic scenes (03, 09) as in mk_vtk.

Scenes 10 and 11 reuse data/bg01cm_x1.nii.gz: run scripts/make_sample_data.py first.

Run in the mk_vtk Python environment (mk_vtk, nibabel, numpy, vtk):
    /path/to/mk_vtk/.venv/bin/python scripts/make_scenes.py \
        [--src /path/to/mk_vtk-sample-data] [--tof /path/to/dane-tof] [--out data]
The source folders can also be given as MK_VTK_DATA and MK_TOF_DATA.

Created: 2026.12.10
Updated: 2026.12.11
"""
import argparse
import json
import os
import shutil
from pathlib import Path

import nibabel as nib
import numpy as np
import vtk
from vtk.util import numpy_support as ns

from mk_vtk import curves, image, io_numpy, skeleton, sources, synthetic

from make_sample_data import write_vtp  # binary, zlib-compressed, read by vtk.js

ROOT = Path(__file__).resolve().parent.parent
IMAGE_SIZE = 256  # normal01: the .ves tree was simulated into a 256^3 image


def rgb(color):
    """mk_vtk colour (0-1 floats) -> viewer colour (0-255 ints)."""
    return [round(255 * c) for c in color]


def keep_arrays(poly, names=()):
    """Drop point and cell arrays not in names (glyph normals etc.), so 'colour by' lists only real data."""
    for data in (poly.GetPointData(), poly.GetCellData()):
        for i in reversed(range(data.GetNumberOfArrays())):
            name = data.GetArrayName(i)
            if name not in names:
                data.RemoveArray(name)
    return poly


def add_array(poly, name, values):
    """Add a one-component point array."""
    a = ns.numpy_to_vtk(np.ascontiguousarray(values, dtype=np.float32), deep=True)
    a.SetName(name)
    poly.GetPointData().AddArray(a)


def glyphs(points, source, vectors=None, scale=1.0):
    """Copy of source at every point; with vectors (N, 3): oriented and scaled by them (arrows)."""
    centres = sources.points(np.asarray(points, dtype=float))
    g = vtk.vtkGlyph3D()
    g.SetInputData(centres)
    g.SetSourceConnection(source.GetOutputPort())
    if vectors is None:
        g.ScalingOff()
    else:
        v = ns.numpy_to_vtk(np.ascontiguousarray(vectors, dtype=float), deep=True)
        v.SetName("vectors")
        centres.GetPointData().SetVectors(v)
        g.SetVectorModeToUseVector()
        g.SetScaleModeToScaleByVector()
        g.SetScaleFactor(scale)
    g.Update()
    return keep_arrays(g.GetOutput())


def spheres(points, radius, resolution=12):
    s = vtk.vtkSphereSource()
    s.SetRadius(radius)
    s.SetThetaResolution(resolution)
    s.SetPhiResolution(resolution)
    return glyphs(points, s)


def arrows(points, vectors, scale, resolution=12):
    """Arrow from every point along its vector, length scale * |vector| (as mk_vtk render.arrows)."""
    a = vtk.vtkArrowSource()
    a.SetTipResolution(resolution)
    a.SetShaftResolution(resolution)
    return glyphs(points, a, vectors, scale)


def line_tube(coords, radius, vectors=None, vectors_name=None, sides=8):
    """Thin tube along the polyline through coords (N, 3); optional point vectors kept in the file."""
    line = sources.polyline(np.asarray(coords, dtype=float))
    if vectors is not None:
        v = ns.numpy_to_vtk(np.ascontiguousarray(vectors, dtype=float), deep=True)
        v.SetName(vectors_name)
        line.GetPointData().AddArray(v)
    t = vtk.vtkTubeFilter()
    t.SetInputData(line)
    t.SetRadius(radius)
    t.SetNumberOfSides(sides)
    t.CappingOn()
    t.Update()
    return keep_arrays(t.GetOutput(), [vectors_name] if vectors_name else [])


def save_nifti(array, path, affine=None):
    """NIfTI with affine (default: identity)."""
    nib.save(nib.Nifti1Image(array, np.eye(4) if affine is None else affine), path)


class Scenes:
    """Collects scene files (written under out/) and their entries for scenes.json."""

    def __init__(self, out):
        self.out = out
        self.entries = []

    def scene(self, sid, name, title, source=None):
        folder = self.out / "scenes" / f"{sid}_{name}"
        folder.mkdir(parents=True, exist_ok=True)
        self.entries.append({"id": sid, "title": title,
                             "source": source or f"mk_vtk examples/{sid}_{name}.py", "layers": []})
        return folder

    def layer(self, path, kind, **opts):
        """Add a layer to the current scene; path: a file under out/."""
        file = Path(path).relative_to(self.out).as_posix()
        self.entries[-1]["layers"].append({"file": file, "kind": kind, **opts})

    def vtp(self, poly, path, **opts):
        write_vtp(poly, path)
        self.layer(path, "model", **opts)
        print(f"  {path.relative_to(self.out)}: {poly.GetNumberOfPoints()} points, {poly.GetNumberOfCells()} cells")


# --- scenes ---------------------------------------------------------------------------------

def scene_03(sc):
    """03: synthetic one-voxel skeleton; voxels, end points, bifurcations."""
    d = sc.scene("03", "voxel_skeleton", "03 voxel skeleton (synthetic)")
    tree = synthetic.tree_skeleton()
    sa = skeleton.SkeletonAnalyzer(tree)
    sc.vtp(keep_arrays(sources.voxel_surface(tree)), d / "tree_voxels.vtp", color=rgb((0.8, 0.8, 0.8)), opacity=0.5)
    sc.vtp(spheres(sa.end_points, 1.2), d / "end_points.vtp", color=rgb((0.1, 0.8, 0.1)))
    sc.vtp(spheres(sa.bifurcations, 1.2), d / "bifurcations.vtp", color=rgb((0.9, 0.1, 0.1)))


def scene_05(sc, src):
    """05: normal01 RAW, volume of interest and its iso-surface at 30."""
    d = sc.scene("05", "vessel_model_normal01", "05 vessel model normal01 (VOI, iso-surface)")
    vol = io_numpy.load(src / "normal01/normal01_4000_036_5_256_N00.raw", dtype=np.uint8, shape=(IMAGE_SIZE,) * 3)
    x0, x1, y0, y1, z0, z1 = 100, 150, 100, 160, 100, 180  # VOI as in mk_vtk, voxel indices (inclusive)
    voi = vol[x0:x1 + 1, y0:y1 + 1, z0:z1 + 1]
    affine = np.eye(4)
    affine[:3, 3] = (x0, y0, z0)
    save_nifti(voi, d / "normal01_voi.nii.gz", affine)
    sc.layer(d / "normal01_voi.nii.gz", "image", colormap="gray")
    surface = image.iso_surface(image.from_numpy(voi, origin=(x0, y0, z0)), 30)
    sc.vtp(keep_arrays(surface), d / "normal01_voi_iso30.vtp", color=rgb((0.9, 0.2, 0.2)))
    return vol


def scene_09(sc):
    """09: helix with unit tangents, their x/y/z components and a ribbon."""
    d = sc.scene("09", "tangent_vectors", "09 tangent vectors (synthetic helix)")
    arrow_length, ribbon_width = 4.0, 4.0
    pts = synthetic.helix(n=20, radius=10.0, pitch=12.0, turns=1.5)
    t = curves.tangents(pts)
    n = np.gradient(t, axis=0)
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    ribbon = np.empty((2 * len(pts), 3))
    ribbon[0::2] = pts - ribbon_width / 2 * n
    ribbon[1::2] = pts + ribbon_width / 2 * n
    sc.vtp(line_tube(pts, 0.15, t, "tangents"), d / "helix.vtp", color=[255, 255, 255])
    sc.vtp(keep_arrays(sources.triangle_strip(ribbon)), d / "ribbon.vtp", color=rgb((0.6, 0.8, 1.0)), opacity=0.5)
    sc.vtp(spheres(pts, 0.4), d / "points.vtp", color=rgb((1.0, 1.0, 0.1)))
    sc.vtp(arrows(pts, t, arrow_length), d / "tangents.vtp", color=rgb((1.0, 1.0, 0.1)))
    zero = np.zeros(len(t))
    for name, vec, color in (("tx", np.column_stack((t[:, 0], zero, zero)), (1.0, 0.0, 0.0)),
                             ("ty", np.column_stack((zero, t[:, 1], zero)), (0.0, 1.0, 0.0)),
                             ("tz", np.column_stack((zero, zero, t[:, 2])), (0.0, 0.0, 1.0))):
        sc.vtp(arrows(pts, vec, arrow_length), d / f"{name}.vtp", color=rgb(color))


def bg01(src):
    """bg01 skeleton and vessel mask, voxel size and origin (mm); the affine has no rotation."""
    skel, affine = io_numpy.load(src / "bg01/bg01cm_x1_vef_0o50_1o75q_tho06-sk-lin.nii", with_affine=True)
    if not np.allclose(affine[:3, :3], np.diag(np.diag(affine[:3, :3])), atol=1e-6) or np.any(np.diag(affine)[:3] <= 0):
        raise RuntimeError("bg01: expected an affine without rotation or flips")
    vessels = io_numpy.load(src / "bg01/bg01cm_x1_vef_0o50_1o75q_tho14.nii.gz") > 0
    return skel, vessels, np.diag(affine)[:3].copy(), affine[:3, 3].copy()


def scene_10(sc, b, image_path, vessels_path):
    """10: skeleton branches (>= 6 voxels) as cubes coloured by a shuffled branch number, bifurcations."""
    skel, _, spacing, origin = b
    d = sc.scene("10", "skeleton_branches", "10 skeleton branches (bg01)")
    sc.layer(image_path, "image", colormap="gray")
    kept = [br for br in skeleton.split_branches(skel) if len(br) >= 6]
    ids = np.random.default_rng(0).permutation(len(kept)) + 1  # neighbours get different colours
    vox = np.concatenate(kept)
    values = np.concatenate([np.full(len(br), k) for k, br in zip(ids, kept)])
    cubes = sources.cubes_at_points(origin + vox * spacing, size=spacing, values=values)
    keep_arrays(cubes, ["values"]).GetPointData().GetArray("values").SetName("branch")
    sc.vtp(cubes, d / "branches.vtp", scalar="branch", colormap="hsv")
    bif = skeleton.SkeletonAnalyzer(skel).bifurcations
    sc.vtp(keep_arrays(sources.cubes_at_points(origin + bif * spacing, size=spacing)),
           d / "bifurcations.vtp", color=[255, 0, 0])
    sc.layer(vessels_path, "model", color=rgb((0.9, 0.9, 0.9)), opacity=0.25)
    print(f"  branches: {len(kept)} with >= 6 voxels")


def scene_11(sc, b, image_path, vessels_path):
    """11: the 2 longest branches: voxels, smoothed centrelines and their tangents."""
    skel, _, spacing, origin = b
    d = sc.scene("11", "vessel_centerlines", "11 vessel centrelines (bg01)")
    sc.layer(image_path, "image", colormap="gray")
    colors = [(0.1, 0.9, 0.1), (0.2, 0.4, 1.0)]
    branches = [br for br in skeleton.split_branches(skel) if len(br) >= 2][:2]
    starts, vecs = [], []
    for k, (vox, color) in enumerate(zip(branches, colors), start=1):
        points = origin + vox * spacing
        sc.vtp(keep_arrays(sources.cubes_at_points(points, size=spacing)), d / f"branch_{k}_voxels.vtp",
               color=rgb(color), opacity=0.3)
        centres = curves.smooth(points, window=5)
        tangents = curves.tangents(centres)
        sc.vtp(line_tube(centres, 0.1, tangents, "tangent"), d / f"branch_{k}_centreline.vtp", color=[255, 255, 255])
        starts.append(centres[::3])
        vecs.append(tangents[::3])
    sc.vtp(arrows(np.concatenate(starts), np.concatenate(vecs), 3.0), d / "tangents.vtp", color=rgb((1.0, 1.0, 0.1)))
    sc.layer(vessels_path, "model", color=rgb((0.9, 0.9, 0.9)), opacity=0.15)


def normal01_voxels(src):
    """(shift, voxel size) mapping .ves coordinates (m) to voxels of the 256^3 image, as in mk_vtk 12 / 13."""
    full = io_numpy.load(src / "normal01/normal01_4000_036.ves")
    scene = 2 * (np.abs(full[:, :6]).max() + 2 * full[:, 6].max())
    return full, scene / 2, scene / IMAGE_SIZE


def scene_12(sc, src, image_path):
    """12: full normal01 tree as tubes, coloured by radius (or a random value per segment)."""
    d = sc.scene("12", "ves_vessel_tree", "12 .ves vessel tree normal01 (tubes)")
    full, shift, voxel = normal01_voxels(src)
    sc.layer(image_path, "image", colormap="gray")
    values = np.random.default_rng(0).permutation(len(full))
    tree = sources.tubes((full[:, 0:3] + shift) / voxel, (full[:, 3:6] + shift) / voxel, full[:, 6] / voxel,
                         sides=8, values=values)
    sc.vtp(keep_arrays(tree, ["radius", "values"]), d / "normal01_tubes.vtp", scalar="radius", colormap="jet")


def scene_13(sc, src, image_path):
    """13: path of 12 connected branches (37 -> 48) on the thick part of the tree."""
    d = sc.scene("13", "vessel_path", "13 vessel path 37 -> 48 (normal01)")
    _, shift, voxel = normal01_voxels(src)
    sc.layer(image_path, "image", colormap="gray")
    thick = io_numpy.load(src / "normal01/vtree_tra.ves")
    path = io_numpy.load(src / "normal01/vtree_tra_con-br37-48.npy")
    branch, starts, ends, radii = path[:, 0], path[:, 10:13], path[:, 13:16], path[:, -1]
    colour_ids = np.random.default_rng(1).permutation(len(path))
    tubes = keep_arrays(sources.tubes(starts, ends, radii * 1.05, sides=24, values=colour_ids), ["values"])
    # same geometry with the branch numbers: copy its "values" array as "branch"
    numbered = sources.tubes(starts, ends, radii * 1.05, sides=24, values=branch)
    add_array(tubes, "branch", ns.vtk_to_numpy(numbered.GetPointData().GetArray("values")))
    sc.vtp(tubes, d / "path_br37-48.vtp", scalar="values", colormap="jet")
    tree = sources.tubes((thick[:, 0:3] + shift) / voxel, (thick[:, 3:6] + shift) / voxel, thick[:, 6] / voxel,
                         sides=16, joints=False)
    sc.vtp(keep_arrays(tree), d / "thick_tree.vtp", color=rgb((0.8, 0.8, 0.8)), opacity=0.25)


# --- TOF-MRA scenes (--tof) ---------------------------------------------------------------------
# One case of each public source, as downloaded to the --tof folder (its README.md: sources,
# licenses, citations). Files are copied unchanged; the CoW masks also get a surface model.
TOF_CASES = [
    {"id": "tof-lausanne", "name": "sub-000", "title": "TOF Lausanne sub-000 (circle of Willis)",
     "source": "TopCoW (Zenodo 15692630), OpenNeuro Lausanne TOF-MRA cohort; CC0",
     "image": "lausanne/sub-000_ses-20110101_angio_LPS.nii.gz",
     "mask": "lausanne/sub-000_ses-20110101_angio_LPS_full_LPS_Mask.nii.gz"},
    {"id": "tof-ixi", "name": "IXI012", "title": "TOF IXI012 (circle of Willis)",
     "source": "TopCoW (Zenodo 15692630), IXI dataset (brain-development.org); CC BY-SA 3.0",
     "image": "ixi/IXI012-HH-1211-MRA_LPS_DFmasked_ROI-braincase.nii.gz",
     "mask": "ixi/IXI012-HH-1211-MRA_LPS_DFmasked_ROI-braincase_full_LPS_Mask.nii.gz"},
    {"id": "tof-unc", "name": "Normal-002", "title": "TOF UNC Normal-002 (whole vessel tree)",
     "source": "UNC CASILab healthy MR database (data.kitware.com); research use, no redistribution",
     "image": "unc/Normal002-MRA.mha", "tree": "unc/VascularNetwork.tre"},
]


def label_surface(labels, affine, iterations=20):
    """Surface of every label > 0 of a label image (discrete flying edges, windowed sinc smoothing),
    points in mm (world coordinates of the NIfTI affine), point array "label"."""
    data = vtk.vtkImageData()
    data.SetDimensions(*labels.shape)
    scalars = ns.numpy_to_vtk(np.ascontiguousarray(labels.ravel(order="F"), dtype=np.int16), deep=True)  # x fastest
    scalars.SetName("label")
    data.GetPointData().SetScalars(scalars)
    values = [int(v) for v in np.unique(labels) if v > 0]
    fe = vtk.vtkDiscreteFlyingEdges3D()
    fe.SetInputData(data)
    fe.SetNumberOfContours(len(values))
    for i, v in enumerate(values):
        fe.SetValue(i, v)
    fe.ComputeScalarsOn()
    smooth = vtk.vtkWindowedSincPolyDataFilter()
    smooth.SetInputConnection(fe.GetOutputPort())
    smooth.SetNumberOfIterations(iterations)
    smooth.SetPassBand(0.05)
    smooth.NonManifoldSmoothingOn()
    smooth.NormalizeCoordinatesOn()
    smooth.Update()
    poly = smooth.GetOutput()
    pts = ns.vtk_to_numpy(poly.GetPoints().GetData()).astype(float)
    poly.GetPoints().SetData(ns.numpy_to_vtk(pts @ affine[:3, :3].T + affine[:3, 3], deep=True))
    if np.linalg.det(affine[:3, :3]) < 0:  # a mirroring affine turns the triangles inside out
        rev = vtk.vtkReverseSense()
        rev.SetInputData(poly)
        rev.Update()
        poly = rev.GetOutput()
    label = poly.GetPointData().GetScalars()
    label.SetName("label")
    return keep_arrays(poly, ["label"]), values


def tof_scenes(sc, tof):
    for case in TOF_CASES:
        print(case["id"])
        d = sc.scene(case["id"], case["name"], case["title"], case["source"])
        image_path = d / Path(case["image"]).name
        shutil.copy2(tof / case["image"], image_path)
        sc.layer(image_path, "image", colormap="gray")
        if "mask" in case:
            mask_path = d / Path(case["mask"]).name
            shutil.copy2(tof / case["mask"], mask_path)
            sc.layer(mask_path, "mask", color="red", opacity=0.3)
            m = nib.load(mask_path)
            surface, values = label_surface(np.asarray(m.dataobj), m.affine)
            sc.vtp(surface, d / "cow_labels.vtp", scalar="label", colormap="hsv")
            print(f"  labels: {values}")
        if "tree" in case:
            tree_path = d / Path(case["tree"]).name
            shutil.copy2(tof / case["tree"], tree_path)
            sc.layer(tree_path, "model", scalar="radius_mm", colormap="warm")


def main():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--src", type=Path, default=os.environ.get("MK_VTK_DATA"),
                   help="mk_vtk sample data folder (default: $MK_VTK_DATA)")
    p.add_argument("--tof", type=Path, default=os.environ.get("MK_TOF_DATA"),
                   help="TOF-MRA cases folder (default: $MK_TOF_DATA; none: no TOF scenes)")
    p.add_argument("--out", type=Path, default=ROOT / "data", help="output folder (default: data/)")
    args = p.parse_args()
    if args.src is None:
        p.error("give --src or set MK_VTK_DATA")
    src, out = Path(args.src), args.out.resolve()
    bg01_image = out / "bg01cm_x1.nii.gz"
    if not bg01_image.exists():
        raise SystemExit(f"{bg01_image} not found: run scripts/make_sample_data.py first")
    shared = out / "scenes" / "shared"
    shared.mkdir(parents=True, exist_ok=True)
    sc = Scenes(out)

    print("03"); scene_03(sc)
    print("05"); vol = scene_05(sc, src)

    normal01_image = shared / "normal01.nii.gz"
    save_nifti(vol, normal01_image)
    print(f"  {normal01_image.relative_to(out)}: {vol.shape}")

    print("09"); scene_09(sc)

    b = bg01(src)
    _, vessels, spacing, origin = b
    vessels_path = shared / "vessels_voxels_bg01.vtp"
    surface = keep_arrays(sources.voxel_surface(vessels, spacing=spacing, origin=origin))
    write_vtp(surface, vessels_path)
    print(f"  {vessels_path.relative_to(out)}: {surface.GetNumberOfPoints()} points")

    print("10"); scene_10(sc, b, bg01_image, vessels_path)
    print("11"); scene_11(sc, b, bg01_image, vessels_path)
    print("12"); scene_12(sc, src, normal01_image)
    print("13"); scene_13(sc, src, normal01_image)
    if args.tof:
        tof_scenes(sc, Path(args.tof))

    missing = [l["file"] for s in sc.entries for l in s["layers"] if not (out / l["file"]).exists()]
    if missing:
        raise RuntimeError(f"scenes.json lists missing files: {missing}")
    (out / "scenes.json").write_text(json.dumps(sc.entries, indent=2) + "\n")
    print(f"scenes.json: {len(sc.entries)} scenes")


if __name__ == "__main__":
    main()
