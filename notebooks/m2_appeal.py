# %% [markdown]
# # M2 Appeal model: photo → predicted Pawpularity (real labels)
# Frozen browser-sized encoder + linear/kernel head. Backbone chosen by accuracy vs download size.

# %%
import json, os, sys, time
import numpy as np, pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import Ridge, RidgeCV
from sklearn.model_selection import StratifiedKFold
from sklearn.svm import SVR
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
sys.path.insert(0, f"{ROOT}/src")
from fullbowl.embed import BACKBONES, embed_paths

DATA = f"{ROOT}/data"
PAW = f"{DATA}/comp/petfinder-pawpularity-score"
FEAT = f"{DATA}/features"; os.makedirs(FEAT, exist_ok=True)
HF_CACHE = f"{DATA}/hf_cache"
CANDIDATES = sys.argv[1].split(",") if len(sys.argv) > 1 else ["dinov2s_q4", "dinov2s_q8", "clip_b32_q4", "clip_b32_q8"]

df = pd.read_csv(f"{PAW}/train.csv")
paths = [f"{PAW}/train/{i}.jpg" for i in df.Id]
y = df.Pawpularity.values.astype(float)
FLAGS = [c for c in df.columns if c not in ("Id", "Pawpularity")]
print(df.shape, "mean", y.mean().round(2), "std", y.std().round(2))

# %% Metrics
rng = np.random.default_rng(0)
def pairwise_acc(t, p, n=200_000):
    """P(model orders a random pair correctly | true scores differ by >= 10 points)."""
    i, j = rng.integers(0, len(t), n), rng.integers(0, len(t), n)
    keep = np.abs(t[i] - t[j]) >= 10
    i, j = i[keep], j[keep]
    dp, dt = np.sign(p[i] - p[j]), np.sign(t[i] - t[j])
    return float(np.mean(np.where(dp == 0, 0.5, dp == dt)))  # tie = coin flip, so a constant scores 0.5

def report(name, oof):
    rmse = float(np.sqrt(np.mean((oof - y) ** 2)))
    return {"model": name, "rmse": round(rmse, 3), "spearman": round(float(spearmanr(oof, y)[0]), 4),
            "pairwise_acc": round(pairwise_acc(y, oof), 4)}

bins = pd.qcut(y, 10, labels=False, duplicates="drop")
folds = list(StratifiedKFold(5, shuffle=True, random_state=42).split(df, bins))

def cv_predict(X, make_model):
    oof = np.zeros(len(y))
    for tr, va in folds:
        m = make_model().fit(X[tr], y[tr]); oof[va] = m.predict(X[va])
    return oof

# %% Baselines
mean_oof = np.zeros(len(y))
for tr, va in folds:
    mean_oof[va] = y[tr].mean()
results = [report("mean baseline", mean_oof)]  # spearman/pairwise are undefined-ish for a constant; RMSE is the point
results.append(report("12 metadata flags (ridge)", cv_predict(df[FLAGS].values.astype(float), lambda: Ridge(1.0))))

# %% Backbone bake-off
sizes_mb = {"clip_b32_fp32": 335.4, "clip_b32_q8": 85.0, "clip_b32_q4": 60.7, "dinov2s_q8": 23.3, "dinov2s_w8": 23.8, "dinov2s_q4": 14.3, "siglip_b16_q8": 94.9}
for key in CANDIDATES:
    fp = f"{FEAT}/paw_{key}.npy"
    if not os.path.exists(fp):
        t = time.time(); E = embed_paths(paths, BACKBONES[key], HF_CACHE)
        np.save(fp, E); print(f"{key}: embedded in {time.time() - t:.0f}s, dim {E.shape[1]}")
    E = np.load(fp)
    r = report(f"{key} + ridge", cv_predict(E, lambda: make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(0, 5, 11)))))
    r["download_mb"] = sizes_mb.get(key); results.append(r)
    r = report(f"{key} + SVR", cv_predict(E, lambda: make_pipeline(StandardScaler(), SVR(C=4.0, epsilon=1.0))))
    r["download_mb"] = sizes_mb.get(key); results.append(r)
    print(pd.DataFrame(results).to_string(index=False), flush=True)

os.makedirs(f"{ROOT}/artifacts", exist_ok=True)
json.dump(results, open(f"{ROOT}/artifacts/m2_bakeoff.json", "w"), indent=2)
