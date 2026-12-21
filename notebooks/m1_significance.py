# %% [markdown]
# # M1 significance: which differences between model variants are real?
# The variant table (m1_need_engine.py, M1_VARIANTS=1) reports mean ± sd over 3 fold seeds. That spread only covers
# the choice of folds and understates the real uncertainty (Bates, Hastie & Tibshirani 2023). Here every variant is
# scored per fold (3 seeds × 5 rescuer-grouped folds = 15 paired scores), and each is compared with the deployed
# model by the corrected resampled t-test of Nadeau & Bengio (2003). Its variance factor (1/J + n_test/n_train)
# allows for the overlap between training sets. Schulz-Kümpel et al. (2024) recommend it for data of this size.
#
# Variants: listing fields only; deployed (listing fields + photo + appeal); deployed + description text; and three
# alternatives to the deployed objective: ordinal (4 cumulative binary models), regression on the class index, and
# breed encoded by frequency instead of LightGBM's native categorical split (high-cardinality categoricals can
# overfit: Prokhorenkova et al. 2018). Same features, folds, early stopping, nested photo ridge and out-of-fold QWK
# thresholds as m1_need_engine.py. Writes artifacts/m1_significance.json.

# %%
import json, os, time
import numpy as np, pandas as pd
import lightgbm as lgb
from scipy import stats
from scipy.optimize import minimize
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge
from sklearn.metrics import brier_score_loss, cohen_kappa_score, log_loss, roc_auc_score
from sklearn.model_selection import GroupKFold, GroupShuffleSplit, StratifiedGroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
FEAT = f"{ROOT}/data/features"
BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
SEEDS = (42, 7, 2027)
df = pd.read_csv(f"{ADO}/train/train.csv")
y = df.AdoptionSpeed.values; groups = df.RescuerID.values; long = (y == 4).astype(int)

# %% Features: identical to m1_need_engine.py
df["Description"] = df.Description.fillna("")
TAB = ["Type", "Age", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "MaturitySize", "FurLength",
       "Vaccinated", "Dewormed", "Sterilized", "Health", "Quantity", "Fee", "State", "VideoAmt", "PhotoAmt"]
df["is_mixed"] = ((df.Breed1 == 307) | ((df.Breed2 != 0) & (df.Breed2 != df.Breed1))).astype(int)
df["has_name"] = df.Name.notna().astype(int)
df["desc_words"] = df.Description.str.split().str.len()
DERIVED = ["is_mixed", "has_name", "desc_words"]
CAT = ["Type", "Breed1", "Breed2", "Gender", "Color1", "Color2", "Color3", "State"]
E = np.load(f"{FEAT}/ado_train_{BB}.npy"); has_photo = (df.PhotoAmt > 0).values
df["appeal"] = np.load(f"{FEAT}/ado_train_appeal_{BB}.npy"); df.loc[~has_photo, "appeal"] = np.nan
Xtxt = TfidfVectorizer(max_features=5000, ngram_range=(1, 2), min_df=3, sublinear_tf=True).fit_transform(df.Description)
for c in ("Breed1", "Breed2"):  # unsupervised breed frequency (no labels used)
    df[c + "_freq"] = df[c].map(df[c].value_counts())

BASE = dict(learning_rate=0.03, num_leaves=31, min_child_samples=40, subsample=0.8, subsample_freq=1,
            colsample_bytree=0.7, reg_lambda=1.0, n_estimators=3000, verbose=-1,
            n_jobs=int(os.environ.get("N_JOBS", "-1")))
NO_BREED_CAT = [c for c in CAT if c not in ("Breed1", "Breed2")]
DEPLOYED = "deployed"
VARIANTS = {
    "listing fields only": dict(feats=TAB + DERIVED, img=False, text=False, kind="multiclass", cats=CAT),
    DEPLOYED: dict(feats=TAB + DERIVED + ["appeal"], img=True, text=False, kind="multiclass", cats=CAT),
    "deployed + description text": dict(feats=TAB + DERIVED + ["appeal"], img=True, text=True, kind="multiclass", cats=CAT),
    "ordinal (4 cumulative models)": dict(feats=TAB + DERIVED + ["appeal"], img=True, text=False, kind="ordinal", cats=CAT),
    "regression on the class index": dict(feats=TAB + DERIVED + ["appeal"], img=True, text=False, kind="regression", cats=CAT),
    "breed by frequency": dict(feats=TAB + DERIVED + ["appeal", "Breed1_freq", "Breed2_freq"], img=True, text=False,
                               kind="multiclass", cats=NO_BREED_CAT),
}


def nested(make, X, target, tr, va):
    s_tr = np.zeros(len(tr))
    for itr, iva in GroupKFold(4).split(tr, groups=groups[tr]):
        s_tr[iva] = make().fit(X[tr[itr]], target[tr[itr]]).predict(X[tr[iva]])
    return s_tr, make().fit(X[tr], target[tr]).predict(X[va])


def fit_thr(p, yt):
    loss = lambda t: -cohen_kappa_score(yt, np.digitize(p, np.sort(t)), weights="quadratic")
    return np.sort(minimize(loss, [0.5, 1.5, 2.5, 3.5], method="Nelder-Mead").x)


def rps(P, yy):
    """Ranked probability score over the 5 ordered classes (Gneiting & Raftery 2007): lower is better."""
    F = np.cumsum(P, 1)[:, :4]; O = (np.arange(4)[None, :] >= yy[:, None]).astype(float)
    return float(np.mean(np.sum((F - O) ** 2, 1) / 4))


def fit_lgb(kind, Xtr, ytr, es, cats):
    fi, ei = es
    m = (lgb.LGBMClassifier(objective="multiclass", num_class=5, **BASE) if kind == "multiclass" else
         lgb.LGBMClassifier(objective="binary", **BASE) if kind == "binary" else
         lgb.LGBMRegressor(objective="regression", **BASE))
    m.fit(Xtr.iloc[fi], ytr[fi], eval_set=[(Xtr.iloc[ei], ytr[ei])], categorical_feature=cats,
          callbacks=[lgb.early_stopping(200, verbose=False)])
    return m


# %% Per-fold scores
rows, pooled = [], []
for seed in SEEDS:
    folds = list(StratifiedGroupKFold(5, shuffle=True, random_state=seed).split(df, y, groups))
    photo = {k: nested(lambda: make_pipeline(StandardScaler(), Ridge(300.0)), E, y.astype(float), tr, va)
             for k, (tr, va) in enumerate(folds)}
    text = {k: nested(lambda: Ridge(3.0), Xtxt, y.astype(float), tr, va) for k, (tr, va) in enumerate(folds)}
    for name, V in VARIANTS.items():
        t0 = time.time()
        score = np.zeros(len(y)); P = np.full((len(y), 5), np.nan); plong = np.zeros(len(y))
        for k, (tr, va) in enumerate(folds):
            Xtr = df.iloc[tr][V["feats"]].copy(); Xva = df.iloc[va][V["feats"]].copy()
            if V["img"]:
                Xtr["photo_score"], Xva["photo_score"] = photo[k]
                Xtr.loc[~has_photo[tr], "photo_score"] = np.nan; Xva.loc[~has_photo[va], "photo_score"] = np.nan
            if V["text"]:
                Xtr["text_score"], Xva["text_score"] = text[k]
            es = next(GroupShuffleSplit(1, test_size=0.15, random_state=0).split(Xtr, groups=groups[tr]))
            cats = [c for c in V["cats"] if c in V["feats"]]
            if V["kind"] == "multiclass":
                P[va] = fit_lgb("multiclass", Xtr, y[tr], es, cats).predict_proba(Xva)
                score[va] = P[va] @ np.arange(5); plong[va] = P[va][:, 4]
            elif V["kind"] == "ordinal":
                G = np.column_stack([fit_lgb("binary", Xtr, (y[tr] > j).astype(int), es, cats).predict_proba(Xva)[:, 1]
                                     for j in range(4)])
                G = np.minimum.accumulate(G, axis=1)  # P(y>0) >= P(y>1) >= ...
                P[va] = np.column_stack([1 - G[:, 0], G[:, 0] - G[:, 1], G[:, 1] - G[:, 2], G[:, 2] - G[:, 3], G[:, 3]])
                score[va] = G.sum(1); plong[va] = G[:, 3]
            else:
                score[va] = fit_lgb("regression", Xtr, y[tr].astype(float), es, cats).predict(Xva); plong[va] = score[va]
        cls = np.zeros(len(y), int)
        for tr, va in folds:  # QWK thresholds learned on the other folds' out-of-fold scores
            cls[va] = np.digitize(score[va], fit_thr(score[tr], y[tr]))
        for k, (tr, va) in enumerate(folds):
            row = {"variant": name, "seed": seed, "fold": k, "n_train": int(len(tr)), "n_test": int(len(va)),
                   "qwk": float(cohen_kappa_score(y[va], cls[va], weights="quadratic")),
                   "auc": float(roc_auc_score(long[va], plong[va]))}
            if not np.isnan(P[va]).any():  # whole 5-class forecast: RPS, and the same for the training folds' class mix
                row["rps"] = float(rps(P[va], y[va]))
                row["rps_prior"] = float(rps(np.tile(np.bincount(y[tr], minlength=5) / len(tr), (len(va), 1)), y[va]))
            rows.append(row)
        rec = {"variant": name, "seed": seed, "qwk": round(float(cohen_kappa_score(y, cls, weights="quadratic")), 4),
               "longstay_auc": round(float(roc_auc_score(long, plong)), 4)}
        if not np.isnan(P).any():
            rec.update(longstay_brier=round(float(brier_score_loss(long, P[:, 4])), 4), rps=round(rps(P, y), 4),
                       logloss=round(float(log_loss(y, np.clip(P, 1e-9, 1))), 4))
        pooled.append(rec); print(rec, f"{time.time() - t0:.0f}s", flush=True)

prior = np.bincount(y) / len(y)
rps_prior = round(rps(np.tile(prior, (len(y), 1)), y), 4)

# %% Nadeau-Bengio corrected resampled t-test on paired per-fold differences (each variant vs the deployed model)
R = pd.DataFrame(rows)


def nb_test(a, metric):
    da = R[R.variant == a].sort_values(["seed", "fold"]); db = R[R.variant == DEPLOYED].sort_values(["seed", "fold"])
    d = da[metric].values - db[metric].values
    J = len(d); ratio = float((da.n_test / da.n_train).mean())
    var = np.var(d, ddof=1) * (1 / J + ratio)
    t = d.mean() / np.sqrt(var); half = stats.t.ppf(0.975, J - 1) * np.sqrt(var)
    naive_p = 2 * stats.t.sf(abs(d.mean() / np.sqrt(np.var(d, ddof=1) / J)), J - 1)
    return {"variant": a, "metric": metric, "mean_diff": round(float(d.mean()), 4),
            "ci95": [round(float(d.mean() - half), 4), round(float(d.mean() + half), 4)],
            "p_corrected": round(float(2 * stats.t.sf(abs(t), J - 1)), 4), "p_naive": round(float(naive_p), 6),
            "paired_folds": J}


tests = [nb_test(v, m) for v in VARIANTS if v != DEPLOYED for m in ("qwk", "auc")]
tests += [nb_test(v, "rps") for v in VARIANTS if v != DEPLOYED and R[R.variant == v]["rps"].notna().all()]
for t in tests: print(t)

# Ranked probability score skill of the deployed model over the class prior (the training folds' class mix), with
# the same corrected test: does the whole 5-class forecast beat simply knowing how often each class occurs?
D = R[R.variant == DEPLOYED].sort_values(["seed", "fold"])
dd = (D.rps_prior - D.rps).values; J = len(dd); var = np.var(dd, ddof=1) * (1 / J + float((D.n_test / D.n_train).mean()))
half = stats.t.ppf(0.975, J - 1) * np.sqrt(var)
skill = 1 - D.rps.values / D.rps_prior.values
rps_skill = {"deployed_rps": round(float(D.rps.mean()), 4), "class_prior_rps": round(float(D.rps_prior.mean()), 4),
             "skill": round(float(skill.mean()), 4), "skill_min_fold": round(float(skill.min()), 4),
             "rps_gain": round(float(dd.mean()), 4), "ci95": [round(float(dd.mean() - half), 4), round(float(dd.mean() + half), 4)],
             "p_corrected": round(float(2 * stats.t.sf(abs(dd.mean() / np.sqrt(var)), J - 1)), 6), "paired_folds": J,
             "note": "RPS (Epstein 1969; Gneiting & Raftery 2007) scores all five wait classes in order; skill = 1 - RPS / RPS of the class prior"}
print("RPS skill", rps_skill)
Q = pd.DataFrame(pooled)
summary = {v: {k: {"mean": round(float(g[k].mean()), 4), "sd": round(float(g[k].std(ddof=1)), 4)}
               for k in ("qwk", "longstay_auc", "longstay_brier", "rps", "logloss") if k in g and g[k].notna().all()}
           for v, g in Q.groupby("variant", sort=False)}
os.makedirs(f"{ROOT}/artifacts", exist_ok=True)
json.dump({"method": "3 fold seeds x StratifiedGroupKFold(5) by RescuerID; Nadeau & Bengio (2003) corrected resampled t-test "
                     "on paired per-fold differences vs the deployed model",
           "seeds": list(SEEDS), "deployed": DEPLOYED, "rps_class_prior": rps_prior, "summary": summary,
           "tests_vs_deployed": tests, "rps_skill": rps_skill, "pooled": pooled, "per_fold": rows},
          open(f"{ROOT}/artifacts/m1_significance.json", "w"), indent=1)
print("saved artifacts/m1_significance.json; RPS of the class prior", rps_prior)
