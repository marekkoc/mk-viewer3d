"""Copy a small fixed set of the local test data (data/) to demo/data/ for the GitHub Pages demo.

demo/data/ is in git (about 15 MB); data/ is not (made by make_sample_data.py and make_scenes.py).
The viewer uses data/ if it has samples.json, else demo/data/ (src/app.js), so the demo works on
GitHub Pages and the local data stays in use locally.

Copied: the samples and scenes listed below with every file they use, and filtered samples.json /
scenes.json. Left out (size): the phantom T2 NIfTI (the DICOM series shows the same phantom),
the normal01 tube tree and scene 12.

No packages needed:
    python3 scripts/make_demo_data.py [--src data] [--out demo/data]

Created: 2026.12.10
Updated: 2026.12.10
"""
import argparse
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# samples (by "file", or by the folder of "files" for a DICOM series) and scenes (by "id")
DEMO_SAMPLES = [
    "bg01cm_x1.nii.gz",
    "bg01cm_x1_vessels_mask.nii.gz",
    "vessels_bg01.vtp",
    "voxels3.vtk",
    "dicom/phantom_t1_tse_tra_2mm",
]
DEMO_SCENES = ["03", "05", "09", "10", "11", "13"]


def sample_key(sample):
    if "files" in sample:
        return sample["files"][0].rsplit("/", 1)[0]
    return sample["file"]


def main():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--src", type=Path, default=ROOT / "data", help="local data folder (default: data/)")
    p.add_argument("--out", type=Path, default=ROOT / "demo" / "data", help="output folder (default: demo/data/)")
    args = p.parse_args()
    src, out = args.src, args.out

    samples = json.loads((src / "samples.json").read_text())
    scenes = json.loads((src / "scenes.json").read_text())
    by_key = {sample_key(s): s for s in samples}
    by_id = {s["id"]: s for s in scenes}
    missing = [k for k in DEMO_SAMPLES if k not in by_key] + [i for i in DEMO_SCENES if i not in by_id]
    if missing:
        raise SystemExit(f"not in {src}/samples.json or scenes.json: {missing} (run make_sample_data.py and make_scenes.py)")

    demo_samples = [by_key[k] for k in DEMO_SAMPLES]
    demo_scenes = [by_id[i] for i in DEMO_SCENES]
    files = set()
    for s in demo_samples:
        files.update(s.get("files", [s.get("file")]))
    for s in demo_scenes:
        files.update(layer["file"] for layer in s["layers"])

    if out.exists():
        shutil.rmtree(out)
    total = 0
    for f in sorted(files):
        (out / f).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src / f, out / f)
        total += (out / f).stat().st_size
    (out / "samples.json").write_text(json.dumps(demo_samples, indent=2) + "\n")
    (out / "scenes.json").write_text(json.dumps(demo_scenes, indent=2) + "\n")
    print(f"{out}: {len(files)} files, {total / 1e6:.1f} MB; {len(demo_samples)} samples, {len(demo_scenes)} scenes")


if __name__ == "__main__":
    main()
