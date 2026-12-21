# %% [markdown]
# # M3 Abuse Shield v2: bot model trained on real labelled traffic, with features WE define
# Data: Zenodo 3477932 (Lagopoulos & Tsoumakas, CC BY 4.0): one month of raw server logs (4.09M requests) and
# human/robot labels per session. The labelled file's feature definitions are not published, so serving them
# faithfully would be guesswork. Instead we rebuild the sessions from the raw log, recover each session's label by
# an exact fingerprint (request count, duration, total bytes), and compute our own features with
# src/fullbowl/session_features.py, whose TypeScript twin scores live visits (web/api/_lib/sessionFeatures.ts).
# Validation is grouped by IP, so the same machine is never in both training and validation.

# %%
import json, os, sys, time
import numpy as np, pandas as pd
import lightgbm as lgb
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.metrics import average_precision_score, roc_auc_score, roc_curve
from sklearn.tree import DecisionTreeClassifier

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
sys.path.insert(0, f"{ROOT}/src")
from fullbowl.session_features import FEATURES, SESSION_GAP_S, kind_of, session_features  # noqa: E402
from fullbowl.export_lgbm import export, predict_raw  # noqa: E402

D = f"{ROOT}/data/external/zenodo_bots"
SAMPLE = bool(os.environ.get("M3_SAMPLE"))  # develop on the partial parse
import pyarrow.parquet as pq  # noqa: E402
# Strings stay categorical (codes + one copy of each distinct value): 4M requests fit in well under 1 GB.
r = pq.read_table(f"{D}/requests{'_sample' if SAMPLE else ''}.parquet",
                  columns=["ts", "ip", "ua", "method", "resource", "status", "bytes"]).to_pandas(strings_to_categorical=True)


def fill_cat(s):  # a few log lines have no method or path: treat them as empty strings
    if "" not in s.cat.categories:
        s = s.cat.add_categories([""])
    return s.fillna("")


for c in ("ip", "ua", "method", "resource"):
    r[c] = fill_cat(r[c])
print(f"{len(r):,} requests, {r.ts.min()} .. {r.ts.max()}")

# %% Sessions: same visitor (IP + user agent), no gap longer than 30 minutes
r = r.sort_values(["ip", "ua", "ts"], kind="stable").reset_index(drop=True)
visitor = r.ip.cat.codes.astype(np.int64) * (len(r.ua.cat.categories) + 1) + r.ua.cat.codes.astype(np.int64)
gap = r.ts.diff().dt.total_seconds()
r["sid"] = ((visitor != visitor.shift()) | (gap > SESSION_GAP_S)).cumsum()
S = r.groupby("sid").agg(n=("ts", "size"), t0=("ts", "min"), t1=("ts", "max"), data=("bytes", "sum"), ip=("ip", "first"))
S["dur"] = (S.t1 - S.t0).dt.total_seconds().astype(int)
print(f"{len(S):,} sessions")

# %% Labels: exact fingerprint match against the labelled sessions; ambiguous fingerprints are dropped
L = pd.read_csv(f"{D}/simple_features.csv", usecols=["NUMBER_OF_REQUESTS", "TOTAL_DURATION", "DATA", "ROBOT"])
L["DATA"] = L.DATA.astype(np.int64)
lab = L.groupby(["NUMBER_OF_REQUESTS", "TOTAL_DURATION", "DATA"]).ROBOT.agg(["mean", "size"]).reset_index()
# A fingerprint is usable when every labelled session that has it carries the same label (bots often produce
# identical sessions, so requiring uniqueness would drop mostly robots and bias the sample). Mixed ones are dropped.
lab = lab[lab["mean"].isin([0.0, 1.0])]
key = S.reset_index().merge(lab, left_on=["n", "dur", "data"], right_on=["NUMBER_OF_REQUESTS", "TOTAL_DURATION", "DATA"])
S = S.loc[key.sid.values].copy()
S["robot"] = key["mean"].astype(int).values
match = {"labelled_sessions": int(len(L)), "rebuilt_sessions": int(r.sid.nunique()), "matched": int(len(S)),
         "match_rate_of_labelled": round(len(S) / len(L), 4),
         "robot_share_labelled": round(float(L.ROBOT.mean()), 4), "robot_share_matched": round(float(S.robot.mean()), 4)}
print(match)

# %% Features (the deployed definition)
t0 = time.time()
r = r[r.sid.isin(S.index)].copy()
r["resource"] = r.resource.cat.remove_unused_categories()
r["kind"] = r.resource.map(kind_of)  # on a categorical: classifies each distinct path once
r["is_robots"] = r.resource.map(lambda s: "robots.txt" in str(s).lower()).astype(bool)
r["tsec"] = r.ts.astype("int64") / 1e9
feats = {}
for sid, g in r.groupby("sid", sort=False, observed=True):
    if (g.kind != "api").any():  # spec v2 describes page and asset requests; API-only sessions cannot be scored
        feats[sid] = session_features([{"ts": t, "method": m, "path": p, "status": int(s), "kind": k}
                                       for t, m, p, s, k in zip(g.tsec, g.method, g.resource, g.status, g.kind)])
match["api_only_sessions_dropped"] = int(len(S) - len(feats))
match["api_only_robot_share"] = round(float(S.robot[~S.index.isin(list(feats))].mean()), 4) if len(S) > len(feats) else None
S = S.loc[S.index.isin(list(feats))]
X = pd.DataFrame.from_dict(feats, orient="index", columns=FEATURES).loc[S.index]
y = S.robot.values
groups = S.ip.astype(str).values
print(f"features for {len(X):,} sessions in {time.time() - t0:.0f}s; robot share {y.mean():.3f}; "
      f"{len(np.unique(groups)):,} IPs")

# %% Baseline: what a typical hand-written filter does (bursts, no images, HEAD, errors, very fast requests)
def rule_score(d):
    return ((d.max_in_10s > 10).astype(int) + (d.share_image == 0).astype(int) + (d.share_head > 0).astype(int)
            + (d.share_4xx > 0.2).astype(int) + (d.gap_mean_s.fillna(0) < 0.5).astype(int)).values

def recall_at_fpr(y_true, s, fpr_max=0.01):
    fpr, tpr, _ = roc_curve(y_true, s)
    return float(tpr[fpr <= fpr_max].max())

PARAMS = dict(n_estimators=300, learning_rate=0.05, num_leaves=31, min_child_samples=50, subsample=0.8,
              subsample_freq=1, colsample_bytree=0.8, verbose=-1)
cv = StratifiedGroupKFold(5, shuffle=True, random_state=42)
folds = list(cv.split(X, y, groups))
oof = np.zeros(len(y))
for tr, va in folds:
    oof[va] = lgb.LGBMClassifier(**PARAMS).fit(X.iloc[tr], y[tr]).predict_proba(X.iloc[va])[:, 1]
rules = rule_score(X)

# subsets: a mission landing visit is a short session (a page, its assets, one beacon)
subsets = {"all": np.ones(len(y), bool), "ge5_requests": X.n_requests.values >= 5,
           "landing_like_3_to_30": (X.n_requests.values >= 3) & (X.n_requests.values <= 30)}
cvres = {}
for name, m in subsets.items():
    yt = y[m]
    cvres[name] = {"n": int(m.sum()), "robot_share": round(float(yt.mean()), 4),
                   "gbm_pr_auc": round(average_precision_score(yt, oof[m]), 4),
                   "gbm_roc_auc": round(roc_auc_score(yt, oof[m]), 4),
                   "gbm_recall_at_1pct_fpr": round(recall_at_fpr(yt, oof[m]), 4),
                   "rule_pr_auc": round(average_precision_score(yt, rules[m]), 4),
                   "rule_recall_at_1pct_fpr": round(recall_at_fpr(yt, rules[m]), 4)}
print(json.dumps(cvres, indent=1))

# Deployed threshold: 1% of human sessions (out of fold) score above it
thr = float(np.quantile(oof[y == 0], 0.99))
at_thr = {"threshold": round(thr, 6), "human_fpr": round(float((oof[y == 0] >= thr).mean()), 4),
          "robot_recall": round(float((oof[y == 1] >= thr).mean()), 4)}
print("threshold:", at_thr)

# %% Robustness 1: sessions that requested robots.txt
# The dataset's labelling marks any session that requests /robots.txt as a robot (Lagopoulos & Tsoumakas 2020,
# the paper behind Zenodo 3477932), and our share_other feature counts that request. Those sessions are easy by
# construction, so the scores are also reported without them: bots that do not announce themselves.
rh = r.groupby("sid", observed=True).is_robots.any().reindex(S.index).fillna(False).values.astype(bool)
def summary(yt, s):
    return {"n": int(len(yt)), "robot_share": round(float(yt.mean()), 4), "gbm_pr_auc": round(average_precision_score(yt, s), 4),
            "gbm_roc_auc": round(roc_auc_score(yt, s), 4), "gbm_recall_at_1pct_fpr": round(recall_at_fpr(yt, s), 4)}
robots_txt = {"sessions": int(rh.sum()), "share_of_sessions": round(float(rh.mean()), 4),
              "robot_share_among_them": round(float(y[rh].mean()), 4), "humans_among_them": int((rh & (y == 0)).sum()),
              "share_of_robots": round(float(rh[y == 1].mean()), 4),
              "without_them": summary(y[~rh], oof[~rh])}
print("robots.txt:", json.dumps(robots_txt, indent=1))

# %% Robustness 2: time order (the paper's own protocol)
# Sessions sorted by start time into 6 equal blocks; train on blocks before k, test on block k. The threshold is set
# as deployed (99th percentile of out-of-fold human scores) but only inside the training blocks, so the human false
# positive rate on the later block shows whether the 1% target holds over time.
order = np.argsort(S.t0.values, kind="stable"); blocks = np.array_split(order, 6)
oof_t = np.full(len(y), np.nan); tblocks = []
for k in range(1, 6):
    tr, te = np.concatenate(blocks[:k]), blocks[k]
    s_te = lgb.LGBMClassifier(**PARAMS).fit(X.iloc[tr], y[tr]).predict_proba(X.iloc[te])[:, 1]; oof_t[te] = s_te
    inner = np.zeros(len(tr))
    for itr, iva in StratifiedGroupKFold(5, shuffle=True, random_state=42).split(X.iloc[tr], y[tr], groups[tr]):
        inner[iva] = lgb.LGBMClassifier(**PARAMS).fit(X.iloc[tr[itr]], y[tr[itr]]).predict_proba(X.iloc[tr[iva]])[:, 1]
    thr_k = float(np.quantile(inner[y[tr] == 0], 0.99))
    tblocks.append({"test_block": k, "train_sessions": int(len(tr)), "test_from": str(S.t0.values[te].min())[:10],
                    **summary(y[te], s_te), "human_fpr_at_train_threshold": round(float((s_te[y[te] == 0] >= thr_k).mean()), 4)})
mt = ~np.isnan(oof_t)
time_ordered = {"pooled": summary(y[mt], oof_t[mt]), "random_grouped_same_rows": summary(y[mt], oof[mt]), "blocks": tblocks}
print("time order:", json.dumps(time_ordered, indent=1))

# %% Leakage audit: if a single feature or a tiny tree reproduces the labels, they are rule-generated
single = {f: round(max(a, 1 - a), 4) for f in FEATURES for a in [roc_auc_score(y, X[f].fillna(-1).values)]}
shallow = {}
for depth in (1, 2, 3):
    p = np.zeros(len(y))
    for tr, va in folds:
        tree = DecisionTreeClassifier(max_depth=depth, random_state=0).fit(X.iloc[tr].fillna(-1), y[tr])
        p[va] = tree.predict_proba(X.iloc[va].fillna(-1))[:, 1]
    shallow[f"depth{depth}"] = {"pr_auc": round(average_precision_score(y, p), 4)}
final = lgb.LGBMClassifier(**PARAMS).fit(X, y)
gain = pd.Series(final.booster_.feature_importance("gain"), index=FEATURES)
audit = {"top_single_feature_auc": dict(sorted(single.items(), key=lambda kv: -kv[1])[:5]), "shallow_trees": shallow,
         "gain_share_top5": {k: round(float(v), 3) for k, v in (gain / gain.sum()).sort_values(ascending=False).head(5).items()}}
print(json.dumps(audit, indent=1))

if SAMPLE:
    raise SystemExit("sample run: nothing exported")

# %% Export the deployed model (server-side, web/api/_lib) and parity fixtures
WEB = f"{ROOT}/web/api/_lib/abuse_shield.json"
model = export(final.booster_, FEATURES, WEB, meta={
    "threshold": at_thr["threshold"], "spec": "fullbowl-session-v2", "trained_on": "Zenodo 3477932 (CC BY 4.0)",
    "human_fpr_at_threshold": at_thr["human_fpr"], "robot_recall_at_threshold": at_thr["robot_recall"]})
raw = predict_raw(model, X.to_numpy(dtype=float))[:, 0]
gap_ = np.abs(1 / (1 + np.exp(-raw)) - final.predict_proba(X)[:, 1]).max()
assert gap_ < 1e-9, gap_
print(f"exported {WEB}; parity vs LightGBM {gap_:.1e}")

rng = np.random.default_rng(0)
pick = rng.choice(S.index.values, size=400, replace=False)
fix = []
for sid in pick:
    g = r[r.sid == sid]
    fix.append({"reqs": [{"ts": float(t), "method": str(m), "path": p, "status": int(s), "kind": k}
                         for t, m, p, s, k in zip(g.tsec, g.method, g.resource, g.status, g.kind)],
                "features": [None if np.isnan(v) else float(v) for v in X.loc[sid].values],
                "score": float(final.predict_proba(X.loc[[sid]])[:, 1][0])})
os.makedirs(f"{ROOT}/data/fixtures", exist_ok=True)
# tracked fixture (Zenodo 3477932 sessions, CC BY 4.0; web/tests/fixtures/README.md), so CI can run the parity test
json.dump(fix, open(f"{ROOT}/web/tests/fixtures/session_parity.json", "w"))

json.dump({"version": 2, "match": match, "n_sessions": int(len(y)), "robot_share": round(float(y.mean()), 4),
           "n_ips": int(len(np.unique(groups))), "features": FEATURES, "cv": cvres, "deployed_threshold": at_thr,
           "audit": audit, "robots_txt": robots_txt, "time_ordered": time_ordered},
          open(f"{ROOT}/artifacts/m3_abuse_shield.json", "w"), indent=1)
print("saved artifacts/m3_abuse_shield.json and fixtures")
