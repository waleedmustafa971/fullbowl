# %% [markdown]
# # M1 calibration, ranking quality and error analysis (out-of-fold, rescuer-grouped)
# The product shows "X% chance of still waiting after 100 days" and ranks the feed by it, so the probability itself
# must be honest, not only its ranking. This notebook measures, on the deployed model's out-of-fold predictions
# (m1_need_engine.py, 5 folds grouped by rescuer, seed 42):
#   1. Calibration of P(long stay): reliability table, ECE / MCE, Brier decomposition, calibration slope/intercept,
#      with 95% confidence intervals from a rescuer-level bootstrap; then how much of the ECE is sampling noise
#      (ECE under a perfectly calibrated simulation, debiased ECE, ECE-sweep).
#   2. Cross-fitted recalibration (isotonic and Platt; each fold calibrated only on the OTHER folds' predictions):
#      does it help enough to ship?
#   3. Ranking as the product uses it: precision / lift of the top 10% and 20% ("most overlooked" feed).
#   4. Error analysis by species, age, state, photos, breed, fee, group listings, health and description length:
#      AUC, Brier, calibration-in-the-large and QWK per slice, worst slices first.

# %%
import json, os, warnings
warnings.filterwarnings("ignore", category=FutureWarning)
import numpy as np, pandas as pd
from scipy.optimize import minimize
from sklearn.calibration import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, cohen_kappa_score, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
FEAT = f"{ROOT}/data/features"
OUT = f"{ROOT}/artifacts"
FIG = f"{ROOT}/docs/figures"
os.makedirs(FIG, exist_ok=True)
RNG = np.random.default_rng(20261217)
B = int(os.environ.get("BOOT", "300"))  # bootstrap replicates (rescuer clusters)

df = pd.read_csv(f"{ADO}/train/train.csv")
y = df.AdoptionSpeed.values
long = (y == 4).astype(int)
groups = df.RescuerID.values
P = np.load(f"{FEAT}/m1_oof_proba.npy")          # deployed variant, out of fold
p = P[:, 4]
assert P.shape == (len(df), 5) and np.allclose(P.sum(1), 1, atol=1e-6)
folds = list(StratifiedGroupKFold(5, shuffle=True, random_state=42).split(df, y, groups))  # same folds as the OOF run
fold_of = np.empty(len(df), int)
for k, (_, va) in enumerate(folds): fold_of[va] = k
print(f"{len(df)} pets, {len(set(groups))} rescuers, long-stay base rate {long.mean():.3f}")

# %% 1. Calibration metrics
def ece(yt, pr, bins=10, strategy="quantile"):
    """Expected / maximum calibration error over equal-count (default) or equal-width bins."""
    edges = np.quantile(pr, np.linspace(0, 1, bins + 1)) if strategy == "quantile" else np.linspace(0, 1, bins + 1)
    edges[0], edges[-1] = -np.inf, np.inf
    idx = np.clip(np.digitize(pr, edges[1:-1]), 0, bins - 1)
    e = m = 0.0
    rows = []
    for b in range(bins):
        s = idx == b
        if not s.any(): continue
        gap = abs(yt[s].mean() - pr[s].mean())
        e += s.mean() * gap; m = max(m, gap)
        rows.append({"bin": b, "n": int(s.sum()), "mean_pred": round(float(pr[s].mean()), 4),
                     "observed": round(float(yt[s].mean()), 4), "gap": round(float(yt[s].mean() - pr[s].mean()), 4)})
    return e, m, rows

def brier_decomp(yt, pr, bins=10):
    """Murphy decomposition: Brier = reliability - resolution + uncertainty (binned)."""
    edges = np.quantile(pr, np.linspace(0, 1, bins + 1)); edges[0], edges[-1] = -np.inf, np.inf
    idx = np.clip(np.digitize(pr, edges[1:-1]), 0, bins - 1)
    base = yt.mean(); rel = res = 0.0
    for b in range(bins):
        s = idx == b
        if s.any():
            rel += s.mean() * (pr[s].mean() - yt[s].mean()) ** 2
            res += s.mean() * (yt[s].mean() - base) ** 2
    return rel, res, base * (1 - base)

def cal_slope(yt, pr):
    """Logistic recalibration slope and intercept (ideal: 1 and 0)."""
    z = np.log(np.clip(pr, 1e-6, 1 - 1e-6) / np.clip(1 - pr, 1e-6, 1))
    lr = LogisticRegression(C=1e6).fit(z[:, None], yt)
    return float(lr.coef_[0, 0]), float(lr.intercept_[0])

def metrics(yt, pr):
    e, mce, _ = ece(yt, pr)
    s, i = cal_slope(yt, pr)
    return {"auc": roc_auc_score(yt, pr), "brier": brier_score_loss(yt, pr), "ece": e, "mce": mce,
            "slope": s, "intercept": i, "mean_pred": pr.mean(), "observed": yt.mean()}

uniq = np.unique(groups)
def boot_ci(fn, *arrs, reps=B, g=None):
    """95% CI by resampling RESCUERS (rows of one rescuer are not independent). `g`: rescuer of each row of arrs."""
    g = groups if g is None else g
    u = np.unique(g)
    rows = pd.Series(np.arange(len(g))).groupby(g).apply(np.array).to_dict()
    vals = []
    for _ in range(reps):
        ix = np.concatenate([rows[x] for x in RNG.choice(u, len(u))])
        v = fn(*[a[ix] for a in arrs])
        if np.isfinite(v): vals.append(v)
    return [round(float(np.percentile(vals, 2.5)), 4), round(float(np.percentile(vals, 97.5)), 4)]

raw = metrics(long, p)
_, _, rel_rows = ece(long, p)
_, _, rel_rows_w = ece(long, p, strategy="uniform")
rel, res, unc = brier_decomp(long, p)
raw_ci = {k: boot_ci(lambda a, b, k=k: metrics(a, b)[k], long, p) for k in ("auc", "brier", "ece")}
print("raw:", {k: round(v, 4) for k, v in raw.items()}, raw_ci)
print("reliability (equal-count bins):"); print(pd.DataFrame(rel_rows).to_string(index=False))

# %% 1b. How much of that ECE is sampling noise?
# Binned ECE is biased upward: even a perfectly calibrated model shows a positive ECE on a finite sample
# (Bröcker 2012; Ferro & Fricker 2012; Roelofs et al. 2022). Three checks:
#   (a) a perfectly calibrated world: draw outcomes from the model's own probabilities (same pets, same p) and
#       compute ECE each time. Its distribution is what pure noise looks like; p = share of draws at least as large.
#   (b) debiased ECE: subtract each bin's binomial variance from the squared gap, then take the square root.
#   (c) ECE-sweep (Roelofs 2022): the largest equal-count bin count whose observed rates still rise monotonically.
def ece_debiased(yt, pr, bins=10):
    edges = np.quantile(pr, np.linspace(0, 1, bins + 1)); idx = np.clip(np.digitize(pr, edges[1:-1]), 0, bins - 1)
    s = 0.0
    for b in range(bins):
        m = idx == b; n = m.sum(); ob = yt[m].mean()
        s += m.mean() * ((ob - pr[m].mean()) ** 2 - ob * (1 - ob) / (n - 1))
    return float(np.sign(s) * np.sqrt(abs(s)))
def ece_sweep(yt, pr):
    best = 1
    for b in range(2, 200):
        edges = np.quantile(pr, np.linspace(0, 1, b + 1)); idx = np.clip(np.digitize(pr, edges[1:-1]), 0, b - 1)
        if np.all(np.diff([yt[idx == k].mean() for k in range(b)]) >= 0): best = b
        else: break
    return ece(yt, pr, best)[0], best
rng_null = np.random.default_rng(0)
null = np.array([ece(rng_null.binomial(1, p), p)[0] for _ in range(int(os.environ.get("NULL_DRAWS", "500")))])
sw, sw_bins = ece_sweep(long, p)
noise = {"null_ece_mean": round(float(null.mean()), 4), "null_ece_95pct": round(float(np.quantile(null, 0.95)), 4),
         "p_value_vs_perfect": round(float((null >= raw["ece"]).mean()), 3), "draws": int(len(null)),
         "ece_debiased": round(ece_debiased(long, p), 4), "ece_sweep": round(float(sw), 4), "sweep_bins": int(sw_bins)}
print("ECE vs noise:", noise)

# %% 2. Cross-fitted recalibration: fold k's calibrator is fitted on the other folds' OOF predictions only
def crossfit(make):
    out = np.zeros_like(p)
    for k in range(5):
        trn, tst = fold_of != k, fold_of == k
        out[tst] = make(p[trn], long[trn])(p[tst])
    return out
def iso(x, t):
    m = IsotonicRegression(out_of_bounds="clip", y_min=0.0, y_max=1.0).fit(x, t); return m.predict
def platt(x, t):
    z = lambda v: np.log(np.clip(v, 1e-6, 1 - 1e-6) / np.clip(1 - v, 1e-6, 1))[:, None]
    m = LogisticRegression(C=1e6).fit(z(x), t); return lambda v: m.predict_proba(z(v))[:, 1]
recal = {}
for name, make in [("isotonic", iso), ("platt", platt)]:
    pc = crossfit(make)
    r = metrics(long, pc)
    # paired bootstrap of the ECE improvement (same rescuers in both)
    d_ci = boot_ci(lambda a, b, c: ece(a, b)[0] - ece(a, c)[0], long, p, pc)
    recal[name] = {"metrics": {k: round(float(v), 4) for k, v in r.items()}, "ece_reduction_ci": d_ci}
    print(name, recal[name])

# Decision rule written BEFORE looking at the numbers: ship a recalibration only if the paired 95% CI of the ECE
# reduction excludes 0 AND it does not cost AUC (> 0.002) or Brier.
best = min(recal, key=lambda k: recal[k]["metrics"]["ece"])
ship = (recal[best]["ece_reduction_ci"][0] > 0 and raw["auc"] - recal[best]["metrics"]["auc"] <= 0.002
        and recal[best]["metrics"]["brier"] <= raw["brier"])
print("best recalibration:", best, "| ship:", ship)

# %% 3. Ranking as the product uses it ("most overlooked first")
def top_frac(frac):
    k = int(round(frac * len(p))); top = np.argsort(-p)[:k]
    prec = long[top].mean()
    return {"top_share": frac, "n": k, "precision": round(float(prec), 4), "lift": round(float(prec / long.mean()), 3),
            "recall": round(float(long[top].sum() / long.sum()), 4)}
ranking = [top_frac(f) for f in (0.05, 0.10, 0.20, 0.30)]
print(pd.DataFrame(ranking).to_string(index=False))

# %% 3b. All five classes (the care goal uses the whole distribution through the expected stay length)
classwise = []
for c in range(5):
    e, m, _ = ece((y == c).astype(int), P[:, c])
    classwise.append({"class": c, "share": round(float((y == c).mean()), 4), "mean_pred": round(float(P[:, c].mean()), 4),
                      "ece": round(float(e), 4), "mce": round(float(m), 4)})
print(pd.DataFrame(classwise).to_string(index=False))
# expected stay in days, as the care goal computes it (class midpoints of src/fullbowl/care_cost.py)
import sys; sys.path.insert(0, f"{ROOT}/src")
from fullbowl.care_cost import load_costs  # noqa: E402
CLASS_DAYS = load_costs()["stay_days_by_class"]["values"]  # the same assumed days per class the care goal uses
days_pred = P @ np.array(CLASS_DAYS, float)
days_true = np.array(CLASS_DAYS, float)[y]
edges = np.quantile(days_pred, np.linspace(0, 1, 11)); edges[0], edges[-1] = -np.inf, np.inf
db = np.clip(np.digitize(days_pred, edges[1:-1]), 0, 9)
days_cal = [{"bin": b, "n": int((db == b).sum()), "pred_days": round(float(days_pred[db == b].mean()), 1),
             "observed_days": round(float(days_true[db == b].mean()), 1)} for b in range(10)]
days_summary = {"mean_pred_days": round(float(days_pred.mean()), 1), "mean_observed_days": round(float(days_true.mean()), 1),
                "mae_binned_days": round(float(np.mean([abs(r["pred_days"] - r["observed_days"]) for r in days_cal])), 2),
                "spearman_pred_vs_true": round(float(pd.Series(days_pred).corr(pd.Series(days_true), method="spearman")), 4)}
# Why the last class counts as 100 days (care_costs.json): the earlier assumption of 150 days for "still waiting at
# day 100" supplied most of the expected stay, a share no data can check because outcomes stop at day 100.
OLD = np.array(CLASS_DAYS[:4] + [150.0])
days_summary["tail_share_if_150"] = round(float((P[:, 4] * 150).sum() / (P @ OLD).sum()), 4)
hi = P[:, 4] >= 0.45
days_summary["tail_share_if_150_high_risk"] = round(float((P[hi, 4] * 150).sum() / (P[hi] @ OLD).sum()), 4)
print("expected stay (days):", days_summary)

# %% 4. Error analysis by slice
def fit_thr(pr, yt):
    loss = lambda t: -cohen_kappa_score(yt, np.digitize(pr, np.sort(t)), weights="quadratic")
    return np.sort(minimize(loss, [0.5, 1.5, 2.5, 3.5], method="Nelder-Mead").x)
ev = P @ np.arange(5)
cls = np.zeros(len(y), int)
for tr, va in folds: cls[va] = np.digitize(ev[va], fit_thr(ev[tr], y[tr]))
overall_qwk = cohen_kappa_score(y, cls, weights="quadratic")

d = df.assign(p=p, long=long, cls=cls)
d["species"] = d.Type.map({1: "dog", 2: "cat"})
d["age_band"] = pd.cut(d.Age, [-1, 3, 12, 36, 1000], labels=["0-3 months", "4-12 months", "1-3 years", "over 3 years"])
d["photos"] = pd.cut(d.PhotoAmt, [-1, 0, 1, 4, 100], labels=["no photo", "1 photo", "2-4 photos", "5+ photos"])
d["breed"] = np.where((d.Breed1 == 307) | ((d.Breed2 != 0) & (d.Breed2 != d.Breed1)), "mixed / unknown", "pure breed")
d["fee"] = np.where(d.Fee > 0, "fee charged", "free")
d["listing"] = np.where(d.Quantity > 1, "group listing", "single pet")
d["health"] = d.Health.map({1: "healthy", 2: "minor injury", 3: "serious injury", 0: "not specified"})
d["desc"] = pd.cut(d.Description.fillna("").str.split().str.len(), [-1, 20, 60, 150, 10000],
                   labels=["<=20 words", "21-60 words", "61-150 words", ">150 words"])
states = {41326: "Selangor", 41401: "Kuala Lumpur", 41327: "Pulau Pinang", 41336: "Johor", 41330: "Perak",
          41332: "Negeri Sembilan", 41324: "Melaka", 41325: "Kedah", 41335: "Pahang", 41367: "Kelantan",
          41361: "Terengganu", 41345: "Sabah", 41342: "Sarawak", 41415: "Labuan"}
d["state"] = d.State.map(states).fillna("other")
top_states = d.state.value_counts().index[:5]
d["state5"] = np.where(d.state.isin(top_states), d.state, "other states")

slices = []
for dim in ["species", "age_band", "photos", "breed", "fee", "listing", "health", "desc", "state5"]:
    for val, s in d.groupby(dim, observed=True):
        if len(s) < 100 or s.long.nunique() < 2: continue
        ix = s.index.values
        slices.append({
            "dimension": dim, "slice": str(val), "n": len(s), "rescuers": int(s.RescuerID.nunique()),
            "long_stay_rate": round(float(s.long.mean()), 3), "mean_pred": round(float(s.p.mean()), 3),
            "calib_gap": round(float(s.long.mean() - s.p.mean()), 3),
            "auc": round(float(roc_auc_score(s.long, s.p)), 3),
            "auc_ci": boot_ci(lambda a, b: roc_auc_score(a, b) if a.min() != a.max() else np.nan, s.long.values, s.p.values, reps=150, g=s.RescuerID.values)
                      if s.RescuerID.nunique() >= 30 else None,
            "brier": round(float(brier_score_loss(s.long, s.p)), 4),
            "ece": round(float(ece(s.long.values, s.p.values, bins=5)[0]), 4),
            "qwk": round(float(cohen_kappa_score(s.AdoptionSpeed, s.cls, weights="quadratic")), 3)})
S = pd.DataFrame(slices)
S["auc_vs_overall"] = (S.auc - raw["auc"]).round(3)
print(S.sort_values("auc").to_string(index=False))
worst_auc = S.sort_values("auc").head(4)[["dimension", "slice", "n", "auc", "auc_ci"]].to_dict("records")
worst_cal = S.reindex(S.calib_gap.abs().sort_values(ascending=False).index).head(4)[
    ["dimension", "slice", "n", "long_stay_rate", "mean_pred", "calib_gap"]].to_dict("records")

# %% Figure: reliability diagram (raw and the best recalibration) for the writeup
try:
    import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(4.2, 4.2), dpi=150)
    ax.plot([0, 1], [0, 1], color="#bbb", lw=1, label="perfect")
    r = pd.DataFrame(rel_rows)
    ax.plot(r.mean_pred, r.observed, "o-", color="#d46d10", label=f"deployed (ECE {raw['ece']:.3f})")
    pc_best = crossfit(iso if best == "isotonic" else platt)
    rb = pd.DataFrame(ece(long, pc_best)[2])
    ax.plot(rb.mean_pred, rb.observed, "s--", color="#2a2118", ms=4, label=f"{best}, cross-fitted (ECE {recal[best]['metrics']['ece']:.3f})")
    ax.set_xlabel("predicted P(not adopted within 100 days)"); ax.set_ylabel("observed share")
    ax.set_title("M1 long-stay calibration (out of fold)", fontsize=10); ax.legend(fontsize=7, frameon=False)
    ax.set_xlim(0, 1); ax.set_ylim(0, 1); fig.tight_layout(); fig.savefig(f"{FIG}/m1_reliability.png"); plt.close(fig)
    print("figure:", f"{FIG}/m1_reliability.png")
except ImportError:
    print("matplotlib not installed: figure skipped")

# %% Save
out = {
    "source": "m1_oof_proba.npy (deployed variant, StratifiedGroupKFold(5) by RescuerID, seed 42)",
    "n": len(df), "rescuers": int(len(uniq)), "bootstrap": {"unit": "rescuer", "replicates": B},
    "long_stay": {k: round(float(v), 4) for k, v in raw.items()}, "long_stay_ci": raw_ci, "ece_noise": noise,
    "brier_decomposition": {"reliability": round(rel, 5), "resolution": round(res, 5), "uncertainty": round(unc, 5)},
    "reliability_equal_count": rel_rows, "reliability_equal_width": rel_rows_w,
    "recalibration": recal, "recalibration_best": best, "recalibration_shipped": bool(ship),
    "ranking": ranking, "qwk_overall": round(float(overall_qwk), 4),
    "classwise_calibration": classwise, "expected_days_calibration": days_cal, "expected_days_summary": days_summary,
    "slices": S.to_dict("records"), "worst_auc_slices": worst_auc, "worst_calibration_slices": worst_cal,
}
json.dump(out, open(f"{OUT}/m1_calibration_errors.json", "w"), indent=1, default=float)
print("saved", f"{OUT}/m1_calibration_errors.json")
