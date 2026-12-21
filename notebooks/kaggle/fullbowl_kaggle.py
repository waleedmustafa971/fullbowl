# %% [markdown]
# # FullBowl: reproduce every model and number end to end
#
# FullBowl ([live demo](https://fullbowl-xi.vercel.app), [code](https://github.com/waleedmustafa971/fullbowl)) is an
# add-on for PetFinder.my. It predicts which rescue pets will wait longest, turns the wait into a care goal, scores
# photos on the device, and keeps bots away from sponsor money. This notebook rebuilds the models from the raw data,
# with the same scripts the repository uses. At the end it checks every headline number against the published
# results.
#
# **Inputs (attach in the sidebar):** the competitions *PetFinder.my Adoption Prediction* and *PetFinder.my -
# Pawpularity Contest*. The bot-detection logs (Zenodo record 3477932, CC BY 4.0, 3.2 GB) are downloaded here and
# checked against their published MD5. **Accelerator:** GPU T4 makes the photo embedding about 10× faster; CPU also works
# (about 3 hours).
#
# | Step | What it reproduces |
# |---|---|
# | M2 | Photo appeal model (DINOv2-small, int8 weights) trained on Pawpularity; duplicate and error analysis |
# | M2b/c/d | The appeal score applied to the adoption data, with confound checks and photos shared by both datasets |
# | M1 | Need Engine: adoption-speed model, ablation ladder, 3 seeds × 5 rescuer-grouped folds, corrected significance tests, calibration |
# | M3 | Abuse Shield: bot model from raw server logs |
# | M4 | Suggested-amount bandit, simulated donors (synthetic and labelled so) |

# %%
import hashlib, json, os, shutil, subprocess, sys, time, urllib.request
from pathlib import Path

REPO = os.environ.get("FB_REPO", "https://github.com/waleedmustafa971/fullbowl.git")
INPUT = Path(os.environ.get("FB_INPUT", "/kaggle/input"))
WORK = Path(os.environ.get("FB_WORK", "/kaggle/working/fullbowl"))
PY = os.environ.get("FB_PYTHON", sys.executable)
ZENODO_DIR = os.environ.get("FB_ZENODO_DIR")  # optional: an existing folder with the Zenodo files (skips the download)
FULL_BAKEOFF = os.environ.get("FB_FULL_BAKEOFF") == "1"  # also re-embed with the two backbones that were not deployed

if not WORK.exists():
    subprocess.run(["git", "clone", "--depth", "1", REPO, str(WORK)], check=True)
os.chdir(WORK)
published = {p.name: json.loads(p.read_text(encoding="utf8")) for p in Path("artifacts").glob("*.json")}
print("published results loaded:", len(published), "files")

# %%
# The exact versions the published numbers were made with (requirements.txt). The Kaggle image ships other versions,
# and they change the results: a first run with them moved the long-stay calibration error from 0.010 to 0.019.
# On GPU, onnxruntime-gpu of the same version replaces onnxruntime for the photo embedding.
if not os.environ.get("FB_SKIP_INSTALL"):
    gpu = shutil.which("nvidia-smi") is not None
    pins = [l.split("#")[0].strip() for l in Path("requirements.txt").read_text(encoding="utf8").splitlines()]
    pins = [p for p in pins if p and not p.startswith("kaggle==")]
    if gpu:
        pins = [p.replace("onnxruntime==", "onnxruntime-gpu==") for p in pins]
    # pip's warnings about Kaggle's own preinstalled tools (which this pipeline does not use) print only on failure
    def pip(args):
        r = subprocess.run([PY, "-m", "pip", "install", "-q", *args], capture_output=True, text=True)
        if r.returncode:
            print(r.stdout[-3000:], r.stderr[-3000:])
        return r.returncode
    if pip(pins):  # no GPU build at that version: the newest onnxruntime-gpu (only the photo embedding uses it)
        pins = [p.split("==")[0] if p.startswith("onnxruntime-gpu==") else p for p in pins]
        assert pip(pins) == 0, "package install failed"
    if gpu:
        os.environ["FULLBOWL_EMBED_GPU"] = "1"
print("GPU embedding:", os.environ.get("FULLBOWL_EMBED_GPU") == "1")
print(subprocess.run([PY, "-c", "import sys, lightgbm, numpy, pandas, scipy, sklearn, matplotlib, pyarrow; "
                      "print('python', sys.version.split()[0], *(f'{m.__name__} {m.__version__}' for m in "
                      "(lightgbm, numpy, pandas, scipy, sklearn, matplotlib, pyarrow)), sep=' | ')"],
                     capture_output=True, text=True).stdout.strip())

# %%
# Put the Kaggle inputs where the scripts expect them (data/comp/<competition>), wherever Kaggle mounted them.
def find(marker: str, must: str) -> Path:
    for p in INPUT.rglob(marker):
        if must in p.read_text(encoding="utf8", errors="ignore")[:2000]:
            return p.parent if marker == "train.csv" and p.parent.name != "train" else p.parent.parent
    raise FileNotFoundError(f"attach the dataset whose {marker} contains {must!r}")

def link(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists():
        return
    try:
        os.symlink(src, dst, target_is_directory=True)
    except OSError:  # Windows without symlink rights: a directory junction
        subprocess.run(["cmd", "/c", "mklink", "/J", str(dst), str(src)], check=True, capture_output=True)

ado = find("train.csv", "AdoptionSpeed")
paw = find("train.csv", "Pawpularity")
link(ado, Path("data/comp/petfinder-adoption-prediction"))
link(paw, Path("data/comp/petfinder-pawpularity-score"))
for d in ("data/features", "data/logs", "data/fixtures", "data/hf_cache"):
    Path(d).mkdir(parents=True, exist_ok=True)
print("adoption data:", ado, "| pawpularity data:", paw)

# %%
# Zenodo 3477932 (Lagopoulos & Tsoumakas, CC BY 4.0): resumable download, MD5-checked against the record.
Z = Path("data/external/zenodo_bots")
FILES = {"simple_features.csv": "08c9b2efeddd5c15e1e4f66d127408f8", "semantic_features.csv": "8c2c2daef9aeb5c21f153b55caedc005",
         "public_v2.json": "2f126f1f33a8cb7851c2863094998788"}
if ZENODO_DIR:
    link(Path(ZENODO_DIR), Z)
Z.mkdir(parents=True, exist_ok=True)

def md5(p: Path) -> str:
    h = hashlib.md5()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 24), b""):
            h.update(b)
    return h.hexdigest()

for name, want in FILES.items():
    p = Z / name
    if p.exists() and md5(p) == want:
        continue
    t0 = time.time()
    req = urllib.request.Request(f"https://zenodo.org/records/3477932/files/{name}?download=1")
    with urllib.request.urlopen(req) as r, open(p, "wb") as f:
        shutil.copyfileobj(r, f, 1 << 24)
    assert md5(p) == want, f"checksum mismatch: {name}"
    print(f"{name}: {p.stat().st_size / 1e9:.2f} GB in {time.time() - t0:.0f} s")
print("Zenodo files verified")

# %%
# The pipeline: the same scripts and order as tools/run_pipeline.sh and tools/run_finish.sh.
ENV = {**os.environ, "FULLBOWL_ROOT": str(WORK), "M2_BACKBONE": "dinov2s_w8", "PYTHONIOENCODING": "utf-8",
       "HF_HUB_DISABLE_SYMLINKS_WARNING": "1"}
backbones = "clip_b32_q8,dinov2s_q8,dinov2s_w8" if FULL_BAKEOFF else "dinov2s_w8"
STEPS = [
    ("M2 appeal model (embeds 9,912 Pawpularity photos)", [PY, "-u", "notebooks/m2_appeal.py", backbones], "."),
    ("M2 near-duplicates and errors", [PY, "-u", "notebooks/m2_dedup_errors.py"], "."),
    ("M2b appeal on the adoption data (embeds its photos)", [PY, "-u", "notebooks/m2b_external_validity.py"], "."),
    ("M2c confound checks", [PY, "-u", "notebooks/m2c_confound_check.py"], "."),
    ("M2d photos shared by both datasets", [PY, "-u", "notebooks/m2d_overlap_check.py"], "."),
    ("M1 ablation ladder", [PY, "-u", "notebooks/m1_need_engine.py"], "."),
    ("M1 variants × 3 seeds", [PY, "-u", "notebooks/m1_need_engine.py"], ".", {"M1_VARIANTS": "1"}),
    ("M1 corrected significance tests (Nadeau-Bengio)", [PY, "-u", "notebooks/m1_significance.py"], "."),
    ("M1 calibration, ranking, error slices", [PY, "-u", "notebooks/m1_calibration_errors.py"], "."),
    ("M1 final fit and export", [PY, "-u", "notebooks/m1_final.py"], "."),
    ("M3 parse the raw server log", [PY, "-I", "-u", "tools/zenodo_parse.py"], "."),
    ("M3 Abuse Shield", [PY, "-u", "notebooks/m3_abuse_shield.py"], "."),
    ("M4 ask-policy simulation (synthetic donors)", [PY, "-u", "notebooks/m4_bandit_sim.py"], "."),
    ("M4 prior sensitivity", [PY, "-u", "m4_sensitivity.py"], "notebooks"),
]
for step in STEPS:
    title, cmd, cwd = step[:3]
    extra = step[3] if len(step) > 3 else {}
    t0 = time.time()
    r = subprocess.run(cmd, cwd=cwd, env={**ENV, **extra}, capture_output=True, text=True, encoding="utf-8", errors="replace")
    tail = "\n".join((r.stdout + r.stderr).strip().splitlines()[-6:])
    print(f"=== {title}  ({time.time() - t0:.0f} s)\n{tail}\n")
    if r.returncode:
        raise RuntimeError(f"step failed: {title}")

# %% [markdown]
# ## Reproduced vs published
# Each headline number is recomputed above and compared with the repository's `artifacts/`. Tolerances allow for
# float rounding in the GPU photo embedding and different CPU math libraries. The M4 simulation is seeded and
# must match exactly.

# %%
new = {p.name: json.loads(p.read_text(encoding="utf8")) for p in Path("artifacts").glob("*.json")}

def m2(a): return next(r for r in a["m2_bakeoff.json"] if r["model"] == "dinov2s_w8 + ridge")
def m1(a, k):
    rows = [r for r in a["m1_variants.json"] if r["variant"] == "tab + photo + appeal (no text)"]
    return sum(r[k] for r in rows) / len(rows)
def m4(a):
    s = a["m4_bandit_sim.json"]["summary_share_of_oracle_revenue"]
    return s[max(s, key=int)]["thompson"]["mean"]

CHECKS = [  # name, getter, tolerance
    ("M2 appeal RMSE (DINOv2-s int8 + ridge)", lambda a: m2(a)["rmse"], 0.05),
    ("M2 appeal Spearman", lambda a: m2(a)["spearman"], 0.005),
    ("M2 duplicate-grouped RMSE", lambda a: a["m2_dedup_errors.json"]["cv"][1]["rmse"], 0.05),
    ("M2b appeal vs adoption speed, Spearman", lambda a: a["m2b_external_validity.json"]["spearman_appeal_vs_speed"], 0.005),
    ("M1 QWK, deployed variant (mean of 3 seeds)", lambda a: m1(a, "qwk"), 0.01),
    ("M1 long-stay AUC, deployed variant", lambda a: m1(a, "longstay_auc"), 0.005),
    ("M1 long-stay ECE", lambda a: a["m1_calibration_errors.json"]["long_stay"]["ece"], 0.003),
    ("M1 photo gain vs listing fields, p (corrected)", lambda a: next(t["p_corrected"] for t in a["m1_significance.json"]["tests_vs_deployed"]
                                                               if t["variant"] == "listing fields only" and t["metric"] == "qwk"), 0.01),
    ("M2d appeal Spearman, clean head, unseen pets", lambda a: a["m2d_overlap_check.json"]["spearman_clean_head"]["unmatched"], 0.005),
    ("M3 bot model PR-AUC, all sessions", lambda a: a["m3_abuse_shield.json"]["cv"]["all"]["gbm_pr_auc"], 0.005),
    ("M3 PR-AUC, sessions without robots.txt", lambda a: a["m3_abuse_shield.json"]["robots_txt"]["without_them"]["gbm_pr_auc"], 0.005),
    ("M1 RPS skill over the class prior", lambda a: a["m1_significance.json"]["rps_skill"]["skill"], 0.005),
    ("M4 bandit share of oracle revenue", m4, 1e-9),
    ("M4 revenue cost of the 10% holdout", lambda a: a["m4_bandit_sim.json"]["holdout"]["by_impressions"]["3000"]["revenue_cost_of_holdout"], 1e-9),
]
ok = True
print(f"{'result':<46}{'published':>12}{'reproduced':>12}{'diff':>10}")
for name, get, tol in CHECKS:
    p, r = get(published), get(new)
    good = abs(p - r) <= tol
    ok &= good
    print(f"{name:<46}{p:>12.4f}{r:>12.4f}{r - p:>+10.4f}  {'ok' if good else 'OUTSIDE TOLERANCE ' + str(tol)}")
assert ok, "a reproduced number is outside its tolerance"
print("\nREPRODUCED: every headline number matches the published results within tolerance.")

# %% [markdown]
# ## Clean up the output
# The competition rules do not allow redistributing the data, so everything derived from it is deleted from this
# notebook's output: the git-ignored files (photo embeddings, per-pet predictions, the links to the inputs, the
# downloaded logs and model weights). What stays is the repository with its regenerated `artifacts/` and figures.

# %%
r = subprocess.run(["git", "clean", "-fdX"], cwd=WORK, capture_output=True, text=True, check=True)
print(f"removed {len(r.stdout.splitlines())} git-ignored files and folders, e.g.:", *r.stdout.splitlines()[:8], sep="\n  ")
print(subprocess.run(["git", "status", "--short"], cwd=WORK, capture_output=True, text=True).stdout or "artifacts unchanged")
