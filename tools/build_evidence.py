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
    },
    "transfer": {"spearman": m2b["spearman_appeal_vs_speed"], "spearman_dogs": m2b["spearman_dogs"],
                 "spearman_cats": m2b["spearman_cats"], "n": m2b["n_with_photo"], "quintiles": m2b["quintiles"],
                 "within_rescuer": m2c["within_rescuer"], "spearman_appeal_age": m2c["spearman_appeal_age"],
                 "auc_type_age_photos": m2c["auc_type_age_photos"], "auc_plus_appeal": m2c["auc_plus_appeal"],
                 "within_stratum": m2c["within_stratum"]},
    "need": {
        "ladder": ladder,
        "variants": {v: {k: mean_std(v, k) for k in ("qwk", "longstay_auc", "longstay_brier")}
                     for v in sorted({r["variant"] for r in variants})},
        "deployed": deployed,
    },
    "abuse": m3,
    "redteam": redteam,
    "ask": {"synthetic": m4["synthetic"], "note": m4["note"], "policy": m4["policy"], "arms": m4["arms"],
            "runs_per_scenario": m4["runs_per_scenario"], "ratios": m4["high_arm_conversion_ratio"],
            "base_conversion": m4["base_conversion"], "summary": m4["summary_share_of_oracle_revenue"]},
    "browser_parity": parity,
    "care_costs": {k: v for k, v in costs.items() if k not in ("note",)},
}
json.dump(evidence, open(f"{ROOT}/web/public/models/evidence.json", "w", encoding="utf8"), indent=1)
print("evidence.json:", {k: ("ok" if v is not None else "MISSING") for k, v in evidence.items()})
