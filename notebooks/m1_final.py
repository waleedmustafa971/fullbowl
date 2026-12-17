# %% [markdown]
# # M1 final fit: train the deployed Need Engine on all 14,993 training pets, export it for the browser,
# and score the held-out test pets (whose rescuers never appear in training) for the demo catalogue.
# Feature set chosen by the 3-seed comparison in m1_need_engine.py (M1_VARIANTS=1).

# %%
import json, os, sys
import numpy as np, pandas as pd
import lightgbm as lgb
from sklearn.linear_model import Ridge
from sklearn.model_selection import GroupKFold
from sklearn.preprocessing import StandardScaler

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
sys.path.insert(0, f"{ROOT}/src")
from fullbowl.export_lgbm import export, predict_raw, softmax  # noqa: E402

ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
FEAT = f"{ROOT}/data/features"
WEB = f"{ROOT}/web/public/models"
BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
# tree count = 1.1 x the mean early-stopping iteration of the deployed variant across the 3 CV seeds
_v = json.load(open(f"{ROOT}/artifacts/m1_variants.json"))
N_TREES = int(os.environ.get("M1_TREES") or round(1.1 * np.mean(
    [r["mean_best_iter"] for r in _v if r["variant"] == "tab + photo + appeal (no text)"])))
print("trees:", N_TREES)

TAB = ["Type", "Age", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "MaturitySize",
       "FurLength", "Vaccinated", "Dewormed", "Sterilized", "Health", "Quantity", "Fee", "State",
       "VideoAmt", "PhotoAmt"]
DERIVED = ["is_mixed", "has_name", "desc_words"]  # rescuer_listings rejected: uses future listings (see m1_variants)
CAT = ["Type", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "State"]
FEATURES = TAB + DERIVED + ["appeal", "photo_score"]

def prep(split):
    d = pd.read_csv(f"{ADO}/{split}/{split}.csv")
    d["Description"] = d.Description.fillna("")
    d["is_mixed"] = ((d.Breed1 == 307) | ((d.Breed2 != 0) & (d.Breed2 != d.Breed1))).astype(int)
    d["has_name"] = d.Name.notna().astype(int)
    d["desc_words"] = d.Description.str.split().str.len()
    has = (d.PhotoAmt > 0).values
    d["appeal"] = np.load(f"{FEAT}/ado_{split}_appeal_{BB}.npy")
    d.loc[~has, "appeal"] = np.nan
    return d, np.load(f"{FEAT}/ado_{split}_{BB}.npy"), has

tr, Etr, has_tr = prep("train")
te, Ete, has_te = prep("test")
y = tr.AdoptionSpeed.values

# %% Photo head: ridge on the embedding -> expected AdoptionSpeed. OOF for training rows, full fit for test.
def photo_head():
    from sklearn.pipeline import make_pipeline
    return make_pipeline(StandardScaler(), Ridge(300.0))
oof = np.zeros(len(tr))
for a, b in GroupKFold(5).split(Etr, groups=tr.RescuerID):
    oof[b] = photo_head().fit(Etr[a], y[a]).predict(Etr[b])
head = photo_head().fit(Etr, y)
tr["photo_score"] = np.where(has_tr, oof, np.nan)

# fold scaler + ridge into one dot product for the browser: score = x·w + b, with the rounded weights that ship
sc, rg = head[0], head[1]
w = np.round(rg.coef_ / sc.scale_, 7)
b = round(float(rg.intercept_ - (sc.mean_ * (rg.coef_ / sc.scale_)).sum()), 7)
assert np.allclose(Ete[:50] @ w + b, head.predict(Ete[:50]), atol=1e-4)
json.dump({"format": "fullbowl-linear-v1", "backbone": BB, "target": "expected AdoptionSpeed",
           "w": [float(v) for v in w], "b": b},
          open(f"{WEB}/need_photo_head.json", "w"), separators=(",", ":"))
# test-time photo score uses exactly the shipped formula, so saved predictions == what the browser computes
te["photo_score"] = np.where(has_te, Ete @ w + b, np.nan)

# %% Final LightGBM (fixed tree count from CV; no early stopping on test data)
params = dict(objective="multiclass", num_class=5, learning_rate=0.03, num_leaves=31, min_child_samples=40,
              subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0, verbose=-1,
              n_estimators=N_TREES, random_state=0)
m = lgb.LGBMClassifier(**params).fit(tr[FEATURES], y, categorical_feature=CAT)

model = export(m.booster_, FEATURES, f"{WEB}/need_engine.json",
               meta={"target": "AdoptionSpeed 0..4", "trees": N_TREES, "backbone": BB,
                     "trained_on": "PetFinder.my adoption train.csv (14,993 pets)"})
P = m.predict_proba(te[FEATURES])

# parity: exported JSON evaluated by the reference evaluator (mirrors gbm.ts) == LightGBM
raw = predict_raw(model, te[FEATURES].to_numpy(dtype=float))
P_json = softmax(raw)
gap = float(np.abs(P_json - P).max())
print(f"export parity on {len(te)} test pets: max abs diff = {gap:.2e}")
assert gap < 1e-6

np.save(f"{FEAT}/m1_test_proba.npy", P)
print("size need_engine.json:", round(os.path.getsize(f"{WEB}/need_engine.json") / 1024), "KB;",
      "need_photo_head.json:", round(os.path.getsize(f"{WEB}/need_photo_head.json") / 1024), "KB")
print("test long-stay prob: mean %.3f, p10 %.3f, p90 %.3f" % (P[:, 4].mean(), *np.percentile(P[:, 4], [10, 90])))
