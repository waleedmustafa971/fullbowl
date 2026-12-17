"""Fixtures for web/tests/parity.test.ts: the deployed Need Engine's inputs and Python outputs for every
held-out test pet, plus Python care goals. The TS evaluator (gbm.ts) and careCost.ts must reproduce them."""
import json, os, sys
import numpy as np, pandas as pd
ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
sys.path.insert(0, f"{ROOT}/src")
from fullbowl.care_cost import care_goal, load_costs  # noqa: E402

BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
model = json.load(open(f"{ROOT}/web/public/models/need_engine.json"))
ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
te = pd.read_csv(f"{ADO}/test/test.csv")
te["Description"] = te.Description.fillna("")
te["is_mixed"] = ((te.Breed1 == 307) | ((te.Breed2 != 0) & (te.Breed2 != te.Breed1))).astype(int)
te["has_name"] = te.Name.notna().astype(int)
te["desc_words"] = te.Description.str.split().str.len()
has = (te.PhotoAmt > 0).values
te["appeal"] = np.where(has, np.load(f"{ROOT}/data/features/ado_test_appeal_{BB}.npy"), np.nan)
E = np.load(f"{ROOT}/data/features/ado_test_{BB}.npy")
ph = json.load(open(f"{ROOT}/web/public/models/need_photo_head.json"))
te["photo_score"] = np.where(has, E @ np.array(ph["w"]) + ph["b"], np.nan)
P = np.load(f"{ROOT}/data/features/m1_test_proba.npy")
X = te[model["features"]].to_numpy(dtype=float)
C = load_costs()
care_cols = ["Type", "Gender", "Quantity", "Vaccinated", "Dewormed", "Sterilized", "Health"]
goals = [care_goal({k: int(r[k]) for k in care_cols}, [float(v) for v in P[i]], C) for i, r in te.iterrows()]
json.dump({"features": model["features"],
           "X": [[None if np.isnan(v) else float(v) for v in row] for row in X],
           "proba": P.tolist(),
           "care_inputs": te[care_cols].astype(int).values.tolist(),
           "care_goals": goals},
          open(f"{ROOT}/data/fixtures/parity.json", "w"))
print("fixtures:", len(X), "pets")

# %% ONNX runtime parity fixtures: preprocessed tensors of the demo photos (preprocessing parity with the
# browser is checked separately in Chrome) + Python onnxruntime embeddings, appeal, photo score, long-stay.
from fullbowl.embed import BACKBONES, load_square, to_tensor, embed_paths  # noqa: E402
from fullbowl.export_lgbm import predict_raw, softmax  # noqa: E402
bb = BACKBONES[BB]
pets = json.load(open(f"{ROOT}/web/public/demo/pets.json", encoding="utf8"))
paths = [f"{ROOT}/web/public/demo/pets/{p['id']}.jpg" for p in pets]
T = np.stack([to_tensor(load_square(p), bb) for p in paths]).astype(np.float32)
T.tofile(f"{ROOT}/data/fixtures/demo_tensors.f32")
Ed = embed_paths(paths, bb, f"{ROOT}/data/hf_cache")
ha = json.load(open(f"{ROOT}/web/public/models/appeal_head.json"))
row_of = {pid: i for i, pid in enumerate(te.PetID)}
Xd = X[[row_of[p["id"]] for p in pets]].copy()
fa, fp = model["features"].index("appeal"), model["features"].index("photo_score")
Xd[:, fa] = Ed @ np.array(ha["w"]) + ha["b"]
Xd[:, fp] = Ed @ np.array(ph["w"]) + ph["b"]
json.dump({"ids": [p["id"] for p in pets], "shape": list(T.shape), "emb": Ed.tolist(),
           "x": [[None if np.isnan(v) else float(v) for v in r] for r in Xd],
           "long": softmax(predict_raw(model, Xd))[:, 4].tolist()},
          open(f"{ROOT}/data/fixtures/onnx_parity.json", "w"))
print("onnx fixtures:", T.shape)
