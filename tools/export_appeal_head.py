"""Export the M2 appeal head (scaler + ridge on Pawpularity) as one dot product for the browser,
and copy the DINOv2-small int8 ONNX backbone (Apache-2.0) next to it so the demo self-hosts the model."""
import json, os, shutil, sys
import numpy as np, pandas as pd
from sklearn.linear_model import RidgeCV
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
sys.path.insert(0, f"{ROOT}/src")
from fullbowl.embed import BACKBONES, model_path  # noqa: E402

BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
WEB = f"{ROOT}/web/public/models"
paw = pd.read_csv(f"{ROOT}/data/comp/petfinder-pawpularity-score/train.csv")
Ep = np.load(f"{ROOT}/data/features/paw_{BB}.npy")
head = make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(0, 5, 11))).fit(Ep, paw.Pawpularity.values)
sc, rg = head[0], head[1]
w = rg.coef_ / sc.scale_
b = float(rg.intercept_ - (sc.mean_ * w).sum())

# must reproduce the appeal scores used by the Need Engine
Ete = np.load(f"{ROOT}/data/features/ado_test_{BB}.npy")
ref = np.load(f"{ROOT}/data/features/ado_test_appeal_{BB}.npy")
ok = ~np.isnan(ref); gap = float(np.abs((Ete @ w + b)[ok] - ref[ok]).max())
print(f"alpha {rg.alpha_:.0f}; max abs diff vs stored appeal scores: {gap:.2e}")
assert gap < 1e-3  # float32 embeddings; scores are on a 0-100 scale

bb = BACKBONES[BB]
json.dump({"format": "fullbowl-linear-v1", "backbone": BB, "target": "Pawpularity (0-100)",
           "onnx": f"/models/{BB}.onnx", "pooling": bb.pooling, "mean": list(bb.mean), "std": list(bb.std), "size": 224,
           "w": [round(float(v), 7) for v in w], "b": round(b, 7)},
          open(f"{WEB}/appeal_head.json", "w"), separators=(",", ":"))
src = model_path(bb, f"{ROOT}/data/hf_cache")
shutil.copyfile(src, f"{WEB}/{BB}.onnx")
print("onnx", round(os.path.getsize(f"{WEB}/{BB}.onnx") / 2**20, 1), "MB from", src)

# appeal percentiles among adoption-train listings with a photo (UI shows "better than X% of listings")
h = json.load(open(f"{WEB}/appeal_head.json"))
a = np.load(f"{ROOT}/data/features/ado_train_appeal_{BB}.npy"); a = a[~np.isnan(a)]
h["percentiles"] = [round(float(v), 3) for v in np.percentile(a, np.arange(101))]
json.dump(h, open(f"{WEB}/appeal_head.json", "w"), separators=(",", ":"))

# form labels (breed / colour / state names) for the List-a-pet page
ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
br, co, st = (pd.read_csv(f"{ADO}/{n}_labels.csv") for n in ("breed", "color", "state"))
json.dump({"breeds": {"dog": [[int(i), n] for i, t, n in br.itertuples(index=False) if t == 1],
                      "cat": [[int(i), n] for i, t, n in br.itertuples(index=False) if t == 2]},
           "colors": [[int(i), n] for i, n in co.itertuples(index=False)],
           "states": [[int(i), n] for i, n in st.itertuples(index=False)]},
          open(f"{WEB}/labels.json", "w"), separators=(",", ":"))
