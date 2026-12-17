# %% M2c: is "appeal" just a proxy for age/type? Partial and within-stratum checks.
import json, numpy as np, pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.metrics import roc_auc_score

import os
BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
df = pd.read_csv("data/comp/petfinder-adoption-prediction/train/train.csv")
df["appeal"] = np.load(f"data/features/ado_train_appeal_{BB}.npy")
df = df[df.PhotoAmt > 0].copy()
df["long"] = (df.AdoptionSpeed == 4).astype(int)
df["ageband"] = pd.cut(df.Age, [-1, 3, 12, 36, 1000], labels=["<=3mo", "4-12mo", "13-36mo", ">36mo"])

out = {"spearman_appeal_age": round(spearmanr(df.appeal, df.Age)[0], 4), "within_stratum": []}
for (t, a), g in df.groupby([df.Type.map({1: "dog", 2: "cat"}), "ageband"], observed=True):
    if len(g) < 300: continue
    q = pd.qcut(g.appeal, 5, labels=False)
    out["within_stratum"].append({"type": t, "age": str(a), "n": len(g),
        "rho_speed": round(spearmanr(g.appeal, g.AdoptionSpeed)[0], 3),
        "longstay_Q1": round(g.long[q == 0].mean(), 3), "longstay_Q5": round(g.long[q == 4].mean(), 3)})

# incremental AUC: long-stay ~ type+age(+bands)+photo count, with vs without appeal; rescuer-grouped CV
X0 = pd.get_dummies(df[["Type", "ageband"]].astype(str)).assign(logage=np.log1p(df.Age), photos=np.log1p(df.PhotoAmt))
cv = StratifiedGroupKFold(5, shuffle=True, random_state=0)
def oof_auc(X):
    p = np.zeros(len(df))
    for tr, va in cv.split(X, df.long, df.RescuerID):
        p[va] = LogisticRegression(max_iter=2000).fit(X.iloc[tr], df.long.iloc[tr]).predict_proba(X.iloc[va])[:, 1]
    return round(roc_auc_score(df.long, p), 4)
out["auc_type_age_photos"] = oof_auc(X0)
out["auc_plus_appeal"] = oof_auc(X0.assign(appeal=df.appeal.values))
json.dump(out, open("artifacts/m2c_confound_check.json", "w"), indent=1)
print(json.dumps({k: v for k, v in out.items() if k != "within_stratum"}))
print(pd.DataFrame(out["within_stratum"]).to_string(index=False))

# %% Within-rescuer: same rescuer, same type and age band; does the more appealing photo still go faster?
big = df.groupby("RescuerID").filter(lambda g: len(g) >= 10).copy()
key = [big.RescuerID, big.Type, big.ageband]
grp = big.groupby(key, observed=True)
big = big[grp.appeal.transform("size") >= 5]
grp = big.groupby([big.RescuerID, big.Type, big.ageband], observed=True)
r_app = big.appeal - grp.appeal.transform("mean")
r_spd = big.AdoptionSpeed - grp.AdoptionSpeed.transform("mean")
rho = spearmanr(r_app, r_spd)[0]
# rescuer-level bootstrap CI
rng = np.random.default_rng(0); rs = big.RescuerID.unique(); boots = []
idx = {r: np.where(big.RescuerID.values == r)[0] for r in rs}
for _ in range(500):
    s = np.concatenate([idx[r] for r in rng.choice(rs, len(rs))])
    boots.append(spearmanr(r_app.values[s], r_spd.values[s])[0])
out["within_rescuer"] = {"n_pets": len(big), "n_rescuers": int(big.RescuerID.nunique()), "rho": round(rho, 4),
                         "ci95": [round(float(np.percentile(boots, 2.5)), 4), round(float(np.percentile(boots, 97.5)), 4)]}
json.dump(out, open("artifacts/m2c_confound_check.json", "w"), indent=1)
print("within-rescuer:", out["within_rescuer"])
