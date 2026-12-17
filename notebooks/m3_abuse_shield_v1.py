# %% [markdown]
# # M3 Abuse Shield v1 (SUPERSEDED by m3_abuse_shield.py v2: its features could not be reproduced on our own traffic)
# # M3 Abuse Shield: bot-vs-human session classifier (real labels)
# Data: "Web robot detection - Server logs", Lagopoulos & Tsoumakas, Zenodo 3477932, CC BY 4.0.
# Only features our own serverless API can recompute from its request log are used, so the
# deployed model scores exactly what it was validated on.

# %%
import json, os, numpy as np, pandas as pd
from sklearn.model_selection import StratifiedKFold
from sklearn.metrics import average_precision_score, roc_auc_score, roc_curve
import lightgbm as lgb

DATA = os.environ.get("FULLBOWL_DATA", "D:/PetFinder/data")
df = pd.read_csv(f"{DATA}/external/zenodo_bots/simple_features.csv")

# Features we can compute server-side from our own access log (no page-topic semantics,
# no ambiguous PPI/PENALTY/UNASSIGNED definitions).
FEATS = ["NUMBER_OF_REQUESTS", "TOTAL_DURATION", "AVERAGE_TIME", "STANDARD_DEVIATION",
         "REPEATED_REQUESTS", "HTTP_RESPONSE_2XX", "HTTP_RESPONSE_3XX", "HTTP_RESPONSE_4XX",
         "HTTP_RESPONSE_5XX", "GET_METHOD", "POST_METHOD", "HEAD_METHOD", "OTHER_METHOD",
         "NIGHT", "IMAGES", "TOTAL_HTML", "HTML_TO_IMAGE", "HTML_TO_CSS", "HTML_TO_JS",
         "WIDTH", "DEPTH", "STD_DEPTH", "CONSECUTIVE", "DATA", "MAX_BARRAGE",
         "SF_REFERRER", "SF_FILETYPE"]
X, y = df[FEATS].astype(float), df["ROBOT"].values
print(df.shape, "robot share", y.mean().round(3))

# %% Rule baseline: what a typical hand-written filter does (burst + no assets + error/HEAD use)
def rule_score(d):
    return ((d.MAX_BARRAGE > 30).astype(int) + (d.IMAGES == 0).astype(int)
            + (d.HEAD_METHOD > 0).astype(int) + (d.HTTP_RESPONSE_4XX > 0.2).astype(int)
            + (d.AVERAGE_TIME < 0.5).astype(int)).values

def recall_at_fpr(y_true, s, fpr_max=0.01):
    fpr, tpr, _ = roc_curve(y_true, s)
    return tpr[fpr <= fpr_max].max()

# %% 5-fold CV, evaluated on all sessions AND on the hard subset (>=5 requests), which is
# the realistic threat for payouts: our verified-visit credit needs a multi-request session.
skf = StratifiedKFold(5, shuffle=True, random_state=42)
oof = np.zeros(len(y))
for tr, va in skf.split(X, y):
    m = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, num_leaves=31,
                           min_child_samples=50, subsample=0.8, subsample_freq=1,
                           colsample_bytree=0.8, verbose=-1)
    m.fit(X.iloc[tr], y[tr])
    oof[va] = m.predict_proba(X.iloc[va])[:, 1]

rules = rule_score(df)
hard = (df.NUMBER_OF_REQUESTS >= 5).values
res = {}
for name, mask in [("all", np.ones(len(y), bool)), ("hard_ge5_requests", hard)]:
    yt = y[mask]
    res[name] = {
        "n": int(mask.sum()), "robot_share": round(float(yt.mean()), 3),
        "gbm_pr_auc": round(average_precision_score(yt, oof[mask]), 4),
        "gbm_roc_auc": round(roc_auc_score(yt, oof[mask]), 4),
        "gbm_recall_at_1pct_fpr": round(recall_at_fpr(yt, oof[mask]), 4),
        "rule_pr_auc": round(average_precision_score(yt, rules[mask]), 4),
        "rule_recall_at_1pct_fpr": round(recall_at_fpr(yt, rules[mask]), 4),
        "prior_pr_auc": round(float(yt.mean()), 4),
    }
print(json.dumps(res, indent=2))

# %% [markdown]
# ## Leakage audit
# The dataset paper is paywalled, so we cannot read how ROBOT labels were made. If labels were
# produced by threshold rules on these same features, a single feature or a depth-2 tree would
# reproduce them almost perfectly. We test that directly.

# %%
from sklearn.tree import DecisionTreeClassifier, export_text
from sklearn.model_selection import cross_val_predict
single = {}
for f in FEATS:
    v = X[f].fillna(-1).values
    a = roc_auc_score(y, v); single[f] = round(max(a, 1 - a), 4)
print("top single-feature AUCs:", sorted(single.items(), key=lambda kv: -kv[1])[:8])
audit = {"top_single_feature_auc": dict(sorted(single.items(), key=lambda kv: -kv[1])[:5]), "shallow_trees": {}}
for depth in (1, 2, 3):
    tree = DecisionTreeClassifier(max_depth=depth, random_state=0)
    p = cross_val_predict(tree, X.fillna(-1), y, cv=5, method="predict_proba")[:, 1]
    audit["shallow_trees"][f"depth{depth}"] = {"pr_auc": round(average_precision_score(y, p), 4),
                                              "pr_auc_hard": round(average_precision_score(y[hard], p[hard]), 4)}
    print(f"depth-{depth} tree: ROC-AUC {roc_auc_score(y, p):.4f}  PR-AUC {average_precision_score(y, p):.4f}"
          f" | hard subset PR-AUC {average_precision_score(y[hard], p[hard]):.4f}")
print(export_text(DecisionTreeClassifier(max_depth=2, random_state=0).fit(X.fillna(-1), y), feature_names=FEATS))
m_full = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, verbose=-1).fit(X, y)
imp = pd.Series(m_full.booster_.feature_importance("gain"), index=FEATS).sort_values(ascending=False)
print("gain importance share:\n", (imp / imp.sum()).round(3).head(10).to_string())
audit["gain_share_top5"] = {k: round(float(v), 3) for k, v in (imp / imp.sum()).head(5).items()}

# %% [markdown]
# ## Adversarial ablation: drop features an attacker controls cheaply
# SF_REFERRER (share of requests carrying a Referer header) carries ~63% of the gain, and any
# script can forge headers. We retrain without header-forgeable features to estimate performance
# against a bot that spoofs them; this "robust" model is the one we deploy for payouts.

# %%
FORGEABLE = ["SF_REFERRER"]
ROBUST = [f for f in FEATS if f not in FORGEABLE]
oof_r = np.zeros(len(y))
for tr, va in skf.split(X, y):
    m = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=50,
                           subsample=0.8, subsample_freq=1, colsample_bytree=0.8, verbose=-1)
    m.fit(X.iloc[tr][ROBUST], y[tr]); oof_r[va] = m.predict_proba(X.iloc[va][ROBUST])[:, 1]
robust = {}
for name, mask in [("all", np.ones(len(y), bool)), ("hard_ge5_requests", hard)]:
    robust[name] = {"pr_auc": round(average_precision_score(y[mask], oof_r[mask]), 4),
                    "roc_auc": round(roc_auc_score(y[mask], oof_r[mask]), 4),
                    "recall_at_1pct_fpr": round(recall_at_fpr(y[mask], oof_r[mask]), 4)}
    print(f"robust/{name}: PR-AUC {average_precision_score(y[mask], oof_r[mask]):.4f}  "
          f"ROC-AUC {roc_auc_score(y[mask], oof_r[mask]):.4f}  "
          f"recall@1%FPR {recall_at_fpr(y[mask], oof_r[mask]):.4f}")

# %% Save every reported number (read by tools/build_evidence.py)
ART = os.path.join(os.path.dirname(DATA), "artifacts"); os.makedirs(ART, exist_ok=True)
json.dump({"n_sessions": int(len(y)), "robot_share": round(float(y.mean()), 4), "n_features": len(FEATS),
           "n_features_robust": len(ROBUST), "forgeable_dropped": FORGEABLE,
           "cv": res, "audit": audit, "robust_deployed": robust},
          open(f"{ART}/m3_abuse_shield_v1.json", "w"), indent=1)
