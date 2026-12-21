"""Compile every number shown on the "How the models work" page from the pipeline's own artifacts into
web/public/models/evidence.json. Nothing on that page is typed by hand, so it cannot drift from the results."""
import json, os

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
A = f"{ROOT}/artifacts"
BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
load = lambda n: json.load(open(f"{A}/{n}.json", encoding="utf8"))

bake = load("m2_bakeoff")
m2b, m2c = load("m2b_external_validity"), load("m2c_confound_check")
ladder, variants = load("m1_ladder"), load("m1_variants")
m3 = load("m3_abuse_shield")
assert m3.get("version") == 2, "artifacts/m3_abuse_shield.json is not the v2 (session-feature) model"
m4 = load("m4_bandit_sim")
redteam = load("shield_redteam")
parity = load("browser_parity") if os.path.exists(f"{A}/browser_parity.json") else None
cal = load("m1_calibration_errors")
sig = load("m1_significance")      # corrected paired tests between M1 variants
overlap = load("m2d_overlap_check")  # photos shared by the two PetFinder datasets
dedup = load("m2_dedup_errors")
m4s = load("m4_sensitivity")
cost = load("cost_model")
bytes_ = load("page_bytes")
mobile = load("mobile_latency")
prices = json.load(open(f"{ROOT}/tools/prices.json", encoding="utf8"))
costs = json.load(open(f"{ROOT}/web/public/models/care_costs.json", encoding="utf8"))

def mean_std(variant, key):
    v = [r[key] for r in variants if r["variant"] == variant]
    m = sum(v) / len(v)
    return {"mean": round(m, 4), "std": round((sum((x - m) ** 2 for x in v) / (len(v) - 1)) ** 0.5, 4), "n_seeds": len(v)}

deployed = "tab + photo + appeal (no text)"
# Readable names for the page; superseded quantizations stay in docs/EXPERIMENT_LOG.md only.
NAMES = {"mean baseline": "Predict the average", "12 metadata flags (ridge)": "12 hand-labelled photo flags",
         "clip_b32": "CLIP ViT-B/32", "dinov2s_w8": "DINOv2-small"}
def keep(m):
    return not m.startswith(("clip_b32_q4", "dinov2s_q4", "dinov2s_q8")) or m.startswith(BB)
def label(m):
    if m in NAMES: return NAMES[m]
    bb, head = m.split(" + ")
    name = NAMES.get(bb.rsplit("_", 1)[0] if bb.startswith("clip") else bb, bb)
    return f"{name} + {'linear head' if head == 'ridge' else 'SVR head'}" + (" (deployed)" if bb == BB and head == "ridge" else "")
evidence = {
    "backbone": BB,
    "appeal": {
        "bakeoff": [dict(r, model=label(r["model"])) for r in bake if keep(r["model"])],
        "chosen": f"{BB} + ridge",
        "dedup": {k: dedup[k] for k in ("n_photos", "dup_threshold_cos", "dup_pairs", "photos_in_dup_clusters", "cv")},
        "error_by_true_band": dedup["error_by_true_band"], "pairwise_by_gap": dedup["pairwise_by_gap"],
        "weakest_flags": dedup["error_by_flag"][:3], "limits": dedup["limits"],
    },
    "transfer": {"spearman": m2b["spearman_appeal_vs_speed"], "spearman_dogs": m2b["spearman_dogs"],
                 "spearman_cats": m2b["spearman_cats"], "n": m2b["n_with_photo"], "quintiles": m2b["quintiles"],
                 "within_rescuer": m2c["within_rescuer"], "spearman_appeal_age": m2c["spearman_appeal_age"],
                 "auc_type_age_photos": m2c["auc_type_age_photos"], "auc_plus_appeal": m2c["auc_plus_appeal"],
                 "within_stratum": m2c["within_stratum"], "overlap": overlap},
    "need": {
        "ladder": ladder,
        "variants": {v: {k: mean_std(v, k) for k in ("qwk", "longstay_auc", "longstay_brier")}
                     for v in sorted({r["variant"] for r in variants})},
        "deployed": deployed,
        "significance": {k: sig[k] for k in ("method", "deployed", "rps_class_prior", "summary", "tests_vs_deployed", "rps_skill")},
        # m1_calibration_errors.py: out-of-fold, rescuer-grouped; CIs from a rescuer bootstrap
        "calibration": {"long_stay": cal["long_stay"], "ci": cal["long_stay_ci"], "bootstrap": cal["bootstrap"], "noise": cal["ece_noise"],
                        "reliability": cal["reliability_equal_count"], "classwise": cal["classwise_calibration"],
                        "recalibration": {k: v["metrics"]["ece"] for k, v in cal["recalibration"].items()},
                        "recalibration_ci": {k: v["ece_reduction_ci"] for k, v in cal["recalibration"].items()},
                        "recalibration_shipped": cal["recalibration_shipped"],
                        "expected_days": cal["expected_days_summary"]},
        "ranking": cal["ranking"],
        "slices": [{k: r[k] for k in ("dimension", "slice", "n", "long_stay_rate", "mean_pred", "calib_gap", "auc", "auc_ci")}
                   for r in cal["slices"]],
        "worst_auc_slices": cal["worst_auc_slices"], "worst_calibration_slices": cal["worst_calibration_slices"],
    },
    "abuse": m3,
    "redteam": redteam,
    "ask": {"synthetic": m4["synthetic"], "note": m4["note"], "policy": m4["policy"], "arms": m4["arms"],
            "runs_per_scenario": m4["runs_per_scenario"], "ratios": m4["high_arm_conversion_ratio"],
            "base_conversion": m4["base_conversion"], "summary": m4["summary_share_of_oracle_revenue"],
            "prior_sensitivity": m4s["rows"], "deployed_prior_weight": m4s["deployed_prior_weight"], "holdout": m4["holdout"]},
    "browser_parity": parity,
    "speed": mobile,
    "care_costs": {k: v for k, v in costs.items() if k not in ("note",)},
    "cost": {**{k: cost[k] for k in ("computed", "usd_myr", "usage", "giving", "per_mau", "fixed_rm_month", "marginal_rm_per_1000",
                                     "stripe_fee_examples_rm", "stripe_fee_monthly_10_rm", "breakeven_donor_rate", "scenarios")},
             "page_bytes": bytes_,
             "sources": {"vercel": prices["vercel"]["pro_seat_usd_month"]["url"], "vercel_functions": prices["vercel"]["active_cpu_usd_per_hour"]["url"],
                         "neon": prices["neon"]["launch_cu_hour_usd"]["url"], "stripe": prices["stripe_my"]["card_pct"]["url"],
                         "benchmark": prices["benchmarks"]["site_visitor_donor_rate"]["url"], "fx": prices["usd_myr"]["url"]}},
}
json.dump(evidence, open(f"{ROOT}/web/public/models/evidence.json", "w", encoding="utf8"), indent=1)
print("evidence.json:", {k: ("ok" if v is not None else "MISSING") for k, v in evidence.items()})
