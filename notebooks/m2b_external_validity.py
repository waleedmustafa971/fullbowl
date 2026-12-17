# %% [markdown]
# # M2b External validity: does predicted photo appeal relate to real adoption outcomes?
# The appeal head is trained ONLY on Pawpularity (page-view based). We apply it, unchanged, to the
# first photo of every pet in the separate Adoption dataset and test against AdoptionSpeed.
# The cross-dataset test is the strongest evidence that the score means something for fundraising.

# %%
import json, os, sys
import numpy as np, pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import RidgeCV
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
sys.path.insert(0, f"{ROOT}/src")
from fullbowl.embed import BACKBONES, embed_paths, SIZE

BACKBONE = os.environ.get("M2_BACKBONE", "dinov2s_w8")
DATA = f"{ROOT}/data"; FEAT = f"{DATA}/features"
PAW, ADO = f"{DATA}/comp/petfinder-pawpularity-score", f"{DATA}/comp/petfinder-adoption-prediction"

# %% Final appeal head: fit on ALL Pawpularity embeddings
paw = pd.read_csv(f"{PAW}/train.csv")
Ep = np.load(f"{FEAT}/paw_{BACKBONE}.npy")
head = make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(0, 5, 11))).fit(Ep, paw.Pawpularity.values)
print("chosen alpha", head[-1].alpha_)

# %% Embed first photo of each adoption pet (train + test), zeros when no photo
for split in ("train", "test"):
    fp = f"{FEAT}/ado_{split}_{BACKBONE}.npy"
    d = pd.read_csv(f"{ADO}/{split}/{split}.csv")
    paths = [f"{ADO}/{split}_images/{pid}-1.jpg" for pid in d.PetID]
    exists = np.array([os.path.exists(p) for p in paths])
    if not os.path.exists(fp):
        E = np.zeros((len(d), Ep.shape[1]), np.float32)
        E[exists] = embed_paths([p for p, e in zip(paths, exists) if e], BACKBONES[BACKBONE], f"{DATA}/hf_cache")
        np.save(fp, E)
    E = np.load(fp)
    appeal = np.where(exists, head.predict(E), np.nan)
    np.save(f"{FEAT}/ado_{split}_appeal_{BACKBONE}.npy", appeal)
    print(split, "pets", len(d), "with photo", exists.sum())

# %% External validity on labelled adoption train
d = pd.read_csv(f"{ADO}/train/train.csv")
a = np.load(f"{FEAT}/ado_train_appeal_{BACKBONE}.npy")
ok = ~np.isnan(a)
res = {"n_with_photo": int(ok.sum()),
       "spearman_appeal_vs_speed": round(float(spearmanr(a[ok], d.AdoptionSpeed[ok])[0]), 4)}
for t, name in [(1, "dogs"), (2, "cats")]:
    m = ok & (d.Type == t).values
    res[f"spearman_{name}"] = round(float(spearmanr(a[m], d.AdoptionSpeed[m])[0]), 4)
# quintile table: share never adopted (>100 days) by appeal quintile
q = pd.qcut(a[ok], 5, labels=["Q1 low", "Q2", "Q3", "Q4", "Q5 high"])
tab = pd.DataFrame({"q": q, "long": (d.AdoptionSpeed[ok] == 4).values, "speed": d.AdoptionSpeed[ok].values}) \
        .groupby("q", observed=True).agg(n=("long", "size"), share_not_adopted_100d=("long", "mean"), mean_speed=("speed", "mean"))
print(json.dumps(res, indent=2)); print(tab.round(3).to_string())
res["quintiles"] = tab.round(4).reset_index().to_dict(orient="records")
json.dump(res, open(f"{ROOT}/artifacts/m2b_external_validity.json", "w"), indent=2, default=str)
