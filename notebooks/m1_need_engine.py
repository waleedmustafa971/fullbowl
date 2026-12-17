# %% [markdown]
# # M1 Need Engine: adoption speed → long-stay risk → care-cost goal (real labels)
# Target: AdoptionSpeed (0 same day, 1: 1-7 d, 2: 8-30 d, 3: 31-90 d, 4: not adopted after 100 d).
# Deployed features are only those available for free at listing time (no paid Google NLP/Vision);
# the paid-API features appear only in an ablation that measures what they would add.

# %%
import json, os, sys, glob
import numpy as np, pandas as pd
import lightgbm as lgb
from scipy.optimize import minimize
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge, LogisticRegression
from sklearn.metrics import cohen_kappa_score, roc_auc_score, brier_score_loss, accuracy_score
from sklearn.model_selection import StratifiedGroupKFold, GroupKFold, GroupShuffleSplit
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from sklearn.pipeline import make_pipeline

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
FEAT = f"{ROOT}/data/features"
BACKBONE = os.environ.get("M2_BACKBONE", "dinov2s_w8")
df = pd.read_csv(f"{ADO}/train/train.csv")
y = df.AdoptionSpeed.values
groups = df.RescuerID.values
print(df.shape, "class shares", np.bincount(y) / len(y))

# %% Features available at listing time
df["Description"] = df.Description.fillna("")
TAB = ["Type", "Age", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "MaturitySize",
       "FurLength", "Vaccinated", "Dewormed", "Sterilized", "Health", "Quantity", "Fee", "State",
       "VideoAmt", "PhotoAmt"]
df["is_mixed"] = ((df.Breed1 == 307) | ((df.Breed2 != 0) & (df.Breed2 != df.Breed1))).astype(int)
df["has_name"] = df.Name.notna().astype(int)
df["desc_words"] = df.Description.str.split().str.len()
# Rescuer listing count is NOT a listing-time feature: it counts the rescuer's listings over the whole dataset period,
# including ones made after this listing. Kept only for the rejected-variant measurement below.
df["rescuer_listings"] = df.groupby("RescuerID").PetID.transform("count")
DERIVED = ["is_mixed", "has_name", "desc_words"]
CAT = ["Type", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "State"]

# Optional paid-API features (ablation only): Google NLP sentiment + Google Vision label score
def sentiment(pid):
    fp = f"{ADO}/train_sentiment/{pid}.json"
    if not os.path.exists(fp): return (np.nan, np.nan)
    d = json.load(open(fp, encoding="utf8"))["documentSentiment"]; return (d["score"], d["magnitude"])
df[["g_sent_score", "g_sent_mag"]] = pd.DataFrame([sentiment(p) for p in df.PetID], index=df.index)
GOOGLE = ["g_sent_score", "g_sent_mag"]

# Photo embedding of each pet's first photo (same browser ONNX backbone as M2)
emb_fp = f"{FEAT}/ado_train_{BACKBONE}.npy"
E = np.load(emb_fp) if os.path.exists(emb_fp) else None
has_photo = (df.PhotoAmt > 0).values
appeal_fp = f"{FEAT}/ado_train_appeal_{BACKBONE}.npy"   # M2 head applied to adoption photos
df["appeal"] = np.load(appeal_fp) if os.path.exists(appeal_fp) else np.nan
df.loc[~has_photo, "appeal"] = np.nan   # no photo -> missing, not the score of a blank image

# %% Folds: grouped by rescuer (no rescuer appears in both train and validation)
folds = list(StratifiedGroupKFold(5, shuffle=True, random_state=42).split(df, y, groups))

def nested_score(make, X, target, tr, va):
    """Out-of-fold score for train rows (inner grouped CV) + fitted score for val rows."""
    s_tr = np.zeros(len(tr))
    for itr, iva in GroupKFold(4).split(tr, groups=groups[tr]):
        s_tr[iva] = make().fit(X[tr[itr]], target[tr[itr]]).predict(X[tr[iva]])
    return s_tr, make().fit(X[tr], target[tr]).predict(X[va])

tfidf = TfidfVectorizer(max_features=5000, ngram_range=(1, 2), min_df=3, sublinear_tf=True)
Xtxt = tfidf.fit_transform(df.Description)  # unsupervised fit over all text: no label leakage

# %% QWK with thresholds learned out-of-fold
def apply_thr(p, t): return np.digitize(p, np.sort(t))
def fit_thr(p, yt):
    loss = lambda t: -cohen_kappa_score(yt, apply_thr(p, t), weights="quadratic")
    return np.sort(minimize(loss, [0.5, 1.5, 2.5, 3.5], method="Nelder-Mead").x)
def cv_qwk(pred):
    out = np.zeros(len(y), int)
    for k, (tr, va) in enumerate(folds):
        t = fit_thr(pred[tr], y[tr]); out[va] = apply_thr(pred[va], t)
    return cohen_kappa_score(y, out, weights="quadratic"), out

LGB_PARAMS = dict(objective="multiclass", num_class=5, learning_rate=0.03, num_leaves=31,
                  min_child_samples=40, subsample=0.8, subsample_freq=1, colsample_bytree=0.7,
                  reg_lambda=1.0, n_estimators=3000, verbose=-1,
                  n_jobs=int(os.environ.get("N_JOBS", "-1")))

def run(feature_sets, use_text=False, use_img=False, label=""):
    P = np.zeros((len(y), 5)); iters = []
    for tr, va in folds:
        Xtr = df.iloc[tr][feature_sets].copy(); Xva = df.iloc[va][feature_sets].copy()
        if use_text:
            a, b = nested_score(lambda: Ridge(3.0), Xtxt, y.astype(float), tr, va)
            Xtr["text_score"], Xva["text_score"] = a, b
        if use_img and E is not None:
            a, b = nested_score(lambda: make_pipeline(StandardScaler(), Ridge(300.0)), E, y.astype(float), tr, va)
            Xtr["photo_score"], Xva["photo_score"] = a, b
            Xtr.loc[~has_photo[tr], "photo_score"] = np.nan; Xva.loc[~has_photo[va], "photo_score"] = np.nan
        # early stopping on a held-out 15% of the TRAINING rescuers (never on the validation fold)
        fit_i, es_i = next(GroupShuffleSplit(1, test_size=0.15, random_state=0).split(Xtr, groups=groups[tr]))
        cats = [c for c in CAT if c in feature_sets]
        m = lgb.LGBMClassifier(**LGB_PARAMS)
        m.fit(Xtr.iloc[fit_i], y[tr][fit_i], eval_set=[(Xtr.iloc[es_i], y[tr][es_i])],
              categorical_feature=cats, callbacks=[lgb.early_stopping(200, verbose=False)])
        P[va] = m.predict_proba(Xva); iters.append(m.best_iteration_)
    ev = P @ np.arange(5)
    q, cls = cv_qwk(ev)
    long = (y == 4).astype(int)
    res = {"model": label, "qwk": round(q, 4), "acc": round(accuracy_score(y, cls), 4),
           "longstay_auc": round(roc_auc_score(long, P[:, 4]), 4),
           "longstay_brier": round(brier_score_loss(long, P[:, 4]), 4),
           "mean_best_iter": int(np.mean(iters))}
    print(res, flush=True)
    return res, P

# %% Variant comparison over 3 fold seeds (env M1_VARIANTS=1): decides the deployed feature set
if os.environ.get("M1_VARIANTS"):
    rows = []
    for seed in (42, 7, 2027):
        folds = list(StratifiedGroupKFold(5, shuffle=True, random_state=seed).split(df, y, groups))
        for lab, kw in [("tabular", dict(feature_sets=TAB + DERIVED)),
                        ("tab + photo + appeal (no text)", dict(feature_sets=TAB + DERIVED + ["appeal"], use_img=True)),
                        ("tab + text + photo + appeal", dict(feature_sets=TAB + DERIVED + ["appeal"], use_text=True, use_img=True)),
                        # rejected: counts the rescuer's listings made AFTER this one (future information)
                        ("+ rescuer listing count (rejected)", dict(feature_sets=TAB + DERIVED + ["rescuer_listings", "appeal"], use_img=True)),
                        ("+ paid Google sentiment (ablation)", dict(feature_sets=TAB + DERIVED + GOOGLE + ["appeal"], use_img=True))]:
            r, _ = run(label=f"{lab} | seed {seed}", **kw); r["variant"], r["seed"] = lab, seed; rows.append(r)
    R = pd.DataFrame(rows)
    summ = R.groupby("variant")[["qwk", "longstay_auc", "longstay_brier"]].agg(["mean", "std"]).round(4)
    print(summ.to_string())
    os.makedirs(f"{ROOT}/artifacts", exist_ok=True)
    R.to_json(f"{ROOT}/artifacts/m1_variants.json", orient="records", indent=1)
    raise SystemExit

# %% Baselines and ablation ladder
results = []
results.append({"model": "majority class", "qwk": 0.0, "acc": round(np.mean(y == np.bincount(y).argmax()), 4)})
# linear baseline: multinomial logistic on one-hot categoricals + scaled numerics
P_lin = np.zeros((len(y), 5))
for tr, va in folds:
    enc = OneHotEncoder(handle_unknown="ignore", min_frequency=20)
    num = [c for c in TAB + DERIVED if c not in CAT]
    sc = StandardScaler()
    Xtr = np.hstack([enc.fit_transform(df.iloc[tr][CAT]).toarray(), sc.fit_transform(df.iloc[tr][num])])
    Xva = np.hstack([enc.transform(df.iloc[va][CAT]).toarray(), sc.transform(df.iloc[va][num])])
    P_lin[va] = LogisticRegression(max_iter=2000, C=0.5).fit(Xtr, y[tr]).predict_proba(Xva)
q, _ = cv_qwk(P_lin @ np.arange(5))
results.append({"model": "linear (logistic, tabular)", "qwk": round(q, 4),
                "longstay_auc": round(roc_auc_score(y == 4, P_lin[:, 4]), 4)})
print(results[-1])

# Ladder along the deployed path, then each optional input added ON TOP of the deployed model.
r, _ = run(TAB + DERIVED, label="LGBM tabular"); results.append(r)
r, _ = run(TAB + DERIVED, use_img=True, label="+ photo embedding"); results.append(r)
r, P_full = run(TAB + DERIVED + ["appeal"], use_img=True, label="+ M2 appeal score (deployed)"); results.append(r)
r, _ = run(TAB + DERIVED + ["appeal"], use_text=True, use_img=True, label="ablation: + description text"); results.append(r)
r, _ = run(TAB + DERIVED + GOOGLE + ["appeal"], use_img=True, label="ablation: + paid Google NLP sentiment"); results.append(r)

os.makedirs(f"{ROOT}/artifacts", exist_ok=True)
json.dump(results, open(f"{ROOT}/artifacts/m1_ladder.json", "w"), indent=2)
print(pd.DataFrame(results).to_string(index=False))
np.save(f"{FEAT}/m1_oof_proba.npy", P_full)
