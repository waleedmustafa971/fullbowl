# %% [markdown]
# # M2 robustness: near-duplicate photos and error analysis
# The Pawpularity training set contains near-duplicate photos (the same pet photographed twice, re-uploads).
# m2_appeal.py used stratified folds that ignore them, so a duplicate in the validation fold can be "remembered"
# from training. Here we:
#   1. find near-duplicates by cosine similarity of the deployed DINOv2 embeddings, group them (connected components),
#   2. re-run the deployed head (StandardScaler + RidgeCV) with folds GROUPED by duplicate cluster, and report how much
#      the headline metrics move,
#   3. analyse errors: by true-score band (regression to the mean), by the 12 metadata flags, and pairwise accuracy as
#      a function of how clearly two photos differ (the claim the Studio UI makes).

# %%
import json, os, warnings
import numpy as np, pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import RidgeCV
from sklearn.model_selection import StratifiedGroupKFold, StratifiedKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
warnings.filterwarnings("ignore", category=FutureWarning)

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
PAW = f"{ROOT}/data/comp/petfinder-pawpularity-score"
FEAT = f"{ROOT}/data/features"
BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
df = pd.read_csv(f"{PAW}/train.csv")
y = df.Pawpularity.values.astype(float)
E = np.load(f"{FEAT}/paw_{BB}.npy").astype(np.float32)
FLAGS = [c for c in df.columns if c not in ("Id", "Pawpularity")]

# %% 1. Near-duplicates: cosine similarity in blocks (9,912 x 9,912)
Z = E / np.linalg.norm(E, axis=1, keepdims=True)
THRESH = float(os.environ.get("DUP_COS", "0.95"))
pairs, top = [], np.zeros(len(Z), np.float32)
for s in range(0, len(Z), 1024):
    S = Z[s:s + 1024] @ Z.T
    for i in range(S.shape[0]): S[i, s + i] = -1  # not itself
    top[s:s + S.shape[0]] = S.max(1)
    ii, jj = np.nonzero(S >= THRESH)
    pairs += [(s + a, b) for a, b in zip(ii, jj) if s + a < b]
parent = list(range(len(Z)))
def find(a):
    while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
    return a
for a, b in pairs: parent[find(a)] = find(b)
cluster = np.array([find(i) for i in range(len(Z))])
sizes = pd.Series(cluster).value_counts()
in_dup = sizes[sizes > 1]
dup_label_gap = [abs(y[a] - y[b]) for a, b in pairs]
print(f"pairs with cosine >= {THRESH}: {len(pairs)}; photos in duplicate clusters: {int(in_dup.sum())} "
      f"({in_dup.sum() / len(Z):.1%}) in {len(in_dup)} clusters; median label gap within a pair {np.median(dup_label_gap) if pairs else 0:.1f}")
print("nearest-neighbour cosine percentiles (50/90/99/99.9):", np.percentile(top, [50, 90, 99, 99.9]).round(3))

# %% 2. Same head, ungrouped vs duplicate-grouped folds
rng = np.random.default_rng(0)
def pairwise_acc(t, p, min_gap=10, n=200_000):
    i, j = rng.integers(0, len(t), n), rng.integers(0, len(t), n)
    keep = np.abs(t[i] - t[j]) >= min_gap
    i, j = i[keep], j[keep]
    dp, dt = np.sign(p[i] - p[j]), np.sign(t[i] - t[j])
    return float(np.mean(np.where(dp == 0, 0.5, dp == dt)))
head = lambda: make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(0, 5, 11)))
bins = pd.qcut(y, 10, labels=False, duplicates="drop")
def cv(folds):
    oof = np.zeros(len(y))
    for tr, va in folds: oof[va] = head().fit(E[tr], y[tr]).predict(E[va])
    return oof
def report(name, oof):
    return {"folds": name, "rmse": round(float(np.sqrt(np.mean((oof - y) ** 2))), 3),
            "spearman": round(float(spearmanr(oof, y)[0]), 4), "pairwise_acc": round(pairwise_acc(y, oof), 4)}
oof_plain = cv(list(StratifiedKFold(5, shuffle=True, random_state=42).split(df, bins)))
oof_group = cv(list(StratifiedGroupKFold(5, shuffle=True, random_state=42).split(df, bins, cluster)))
cv_rows = [report("stratified (as published)", oof_plain), report(f"grouped by near-duplicate cluster (cos >= {THRESH})", oof_group)]
print(pd.DataFrame(cv_rows).to_string(index=False))

# %% 3. Error analysis on the grouped (stricter) out-of-fold predictions
oof = oof_group
res = oof - y
bands = pd.cut(y, [0, 20, 30, 40, 60, 100], labels=["1-20", "21-30", "31-40", "41-60", "61-100"])
by_band = (pd.DataFrame({"band": bands, "y": y, "pred": oof, "res": res}).groupby("band", observed=True)
           .agg(n=("y", "size"), mean_true=("y", "mean"), mean_pred=("pred", "mean"), bias=("res", "mean"),
                mae=("res", lambda r: np.abs(r).mean())).round(2).reset_index())
print(by_band.to_string(index=False))
by_flag = []
for f in FLAGS:
    for v in (0, 1):
        s = df[f].values == v
        if s.sum() < 200: continue
        by_flag.append({"flag": f, "value": v, "n": int(s.sum()), "mean_true": round(float(y[s].mean()), 2),
                        "rmse": round(float(np.sqrt(np.mean(res[s] ** 2))), 3),
                        "spearman": round(float(spearmanr(oof[s], y[s])[0]), 4),
                        "pairwise_acc": round(pairwise_acc(y[s], oof[s]), 4)})
F = pd.DataFrame(by_flag).sort_values("pairwise_acc")
print(F.to_string(index=False))
pairwise_by_gap = [{"min_true_gap": g, "pairwise_acc": round(pairwise_acc(y, oof, min_gap=g), 4)} for g in (1, 5, 10, 20, 30, 40)]
print(pd.DataFrame(pairwise_by_gap).to_string(index=False))

out = {"backbone": BB, "n_photos": int(len(Z)), "dup_threshold_cos": THRESH, "dup_pairs": len(pairs), "photos_in_dup_clusters": int(in_dup.sum()),
       "dup_clusters": int(len(in_dup)), "largest_cluster": int(sizes.max()),
       "median_label_gap_in_dup_pairs": float(np.median(dup_label_gap)) if pairs else None,
       "nn_cosine_percentiles": dict(zip(["p50", "p90", "p99", "p99.9"], np.percentile(top, [50, 90, 99, 99.9]).round(4).tolist())),
       "cv": cv_rows, "error_by_true_band": by_band.to_dict("records"), "error_by_flag": F.to_dict("records"),
       "pairwise_by_gap": pairwise_by_gap,
       "limits": "Pawpularity has one photo per pet, so this validates ranking photos of DIFFERENT pets; Studio ranks "
                 "photos of the SAME pet, which no public label set measures (stated in the writeup)."}
json.dump(out, open(f"{ROOT}/artifacts/m2_dedup_errors.json", "w"), indent=1, default=float)
print("saved artifacts/m2_dedup_errors.json")
