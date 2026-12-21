# %% [markdown]
# # M2d: do photos shared by the two PetFinder datasets inflate the appeal → adoption result?
# The appeal head is trained on Pawpularity photos; M2b then scores the separate adoption dataset with it. Both
# datasets come from PetFinder.my, so some photos may appear in both. A pet whose photo the head was trained on is
# not an independent test. Here: (1) find adoption pets whose first photo is a near-copy of a Pawpularity training
# photo (cosine similarity of DINOv2 embeddings ≥ 0.95); (2) retrain the head without those Pawpularity photos (the
# "clean" head); (3) repeat M2b on the adoption pets that match nothing. Writes artifacts/m2d_overlap_check.json.

# %%
import json, os
import numpy as np, pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import LogisticRegression, RidgeCV
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
F = f"{ROOT}/data/features"
BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
SIM = 0.95
paw = pd.read_csv(f"{ROOT}/data/comp/petfinder-pawpularity-score/train.csv")
df = pd.read_csv(f"{ROOT}/data/comp/petfinder-adoption-prediction/train/train.csv")
Ep = np.load(f"{F}/paw_{BB}.npy").astype(np.float64)
Ea = np.load(f"{F}/ado_train_{BB}.npy").astype(np.float64)
y = df.AdoptionSpeed.values; has = (df.PhotoAmt > 0).values

# %% 1. Near-copies across the two datasets
def unit(X):
    n = np.linalg.norm(X, axis=1, keepdims=True); return (X / np.where(n == 0, 1, n)).astype(np.float32)
Pu, Au = unit(Ep), unit(Ea)
a_best = np.zeros(len(Au), np.float32); p_best = np.zeros(len(Pu), np.float32)
for s in range(0, len(Au), 2048):
    S = Au[s:s + 2048] @ Pu.T
    a_best[s:s + 2048] = S.max(1); p_best = np.maximum(p_best, S.max(0))
a_match = (a_best >= SIM) & has; p_match = p_best >= SIM
print(f"{p_match.sum()} Pawpularity photos match {a_match.sum()} adoption pets")

# %% 2. Full head (as shipped) and clean head (trained without the matched Pawpularity photos)
mk = lambda: make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(0, 5, 11)))
full = mk().fit(Ep, paw.Pawpularity.values)
clean = mk().fit(Ep[~p_match], paw.Pawpularity.values[~p_match])
af = np.where(has, full.predict(Ea), np.nan); ac = np.where(has, clean.predict(Ea), np.nan)
stored = np.load(f"{F}/ado_train_appeal_{BB}.npy")
diff = float(np.nanmax(np.abs(af - np.where(has, stored, np.nan))))
assert diff < 1e-3, f"full head does not reproduce the stored appeal scores ({diff})"

# %% 3. M2b again, on adoption pets that match no Pawpularity photo
un = has & ~a_match
rho = lambda a, m: round(float(spearmanr(a[m], y[m])[0]), 4)
q = pd.qcut(ac[un], 5, labels=False)
d = df[un].reset_index(drop=True); yl = (d.AdoptionSpeed.values == 4).astype(int); g = d.RescuerID.values
def auc(extra=None):
    """M2c protocol: logistic regression on species, age and photo count (+ appeal), rescuer-grouped 5-fold."""
    X = d[["Type", "Age", "PhotoAmt"]].values.astype(float)
    if extra is not None: X = np.column_stack([X, extra])
    o = np.zeros(len(d))
    for tr, va in StratifiedGroupKFold(5, shuffle=True, random_state=42).split(X, yl, g):
        o[va] = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000)).fit(X[tr], yl[tr]).predict_proba(X[va])[:, 1]
    return round(float(roc_auc_score(yl, o)), 4)
out = {"similarity_threshold": SIM, "pawpularity_photos_matched": int(p_match.sum()),
       "adoption_pets_matched": int(a_match.sum()), "adoption_pets_with_photo": int(has.sum()),
       "full_head_reproduces_stored_max_abs_diff": diff,
       "long_stay_share": {"matched": round(float((y[a_match] == 4).mean()), 4), "unmatched": round(float((y[un] == 4).mean()), 4)},
       "spearman_full_head": {"all": rho(af, has), "unmatched": rho(af, un)},
       "spearman_clean_head": {"all": rho(ac, has), "unmatched": rho(ac, un)},
       "clean_head_unmatched_long_stay_by_quintile": [round(float((y[un][q == k] == 4).mean()), 4) for k in range(5)],
       "unmatched_auc_type_age_photos": {"base": auc(), "plus_full_head": auc(af[un]), "plus_clean_head": auc(ac[un])}}
print(json.dumps(out, indent=1))
json.dump(out, open(f"{ROOT}/artifacts/m2d_overlap_check.json", "w"), indent=1)
print("saved artifacts/m2d_overlap_check.json")
