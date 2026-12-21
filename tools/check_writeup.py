"""Check docs/writeup/WRITEUP.md against the published artifacts: every headline number is recomputed from
artifacts/*.json and must appear in the text exactly as formatted, and the writeup must stay within 1,500 words.
Standard library only (runs in CI). Usage: python tools/check_writeup.py"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
A = {p.stem: json.loads(p.read_text(encoding="utf8")) for p in (ROOT / "artifacts").glob("*.json")}
TEXT = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "docs/writeup/WRITEUP.md").read_text(encoding="utf8")


def variant(name, key):
    rows = [r for r in A["m1_variants"] if r["variant"] == name]
    xs = [r[key] for r in rows]
    m = sum(xs) / len(xs)
    sd = (sum((x - m) ** 2 for x in xs) / (len(xs) - 1)) ** 0.5
    return m, sd


def ladder(model, key):
    return next(r[key] for r in A["m1_ladder"] if r["model"] == model)


def bake(model):
    return next(r for r in A["m2_bakeoff"] if r["model"] == model)


cal = A["m1_calibration_errors"]
rank10 = next(r for r in cal["ranking"] if r["top_share"] == 0.1)
dedup = A["m2_dedup_errors"]
gap40 = next(r for r in dedup["pairwise_by_gap"] if r["min_true_gap"] == 40)
tr = A["m2b_external_validity"]
q = tr["quintiles"]
par = A["browser_parity"]
m3 = A["m3_abuse_shield"]["cv"]
rt = A["shield_redteam"]
sim = A["m4_bandit_sim"]["summary_share_of_oracle_revenue"]["3000"]
sens = {}
for r in A["m4_sensitivity"]["rows"]:
    sens.setdefault(r["impressions"], []).append(r["mean_share_of_oracle"])
sens_spread = max(max(v) - min(v) for v in sens.values())
cost = A["cost_model"]
sc = {(r["mau"], r["scenario"]): r for r in cost["scenarios"]}
tab_m, tab_sd = variant("tabular", "qwk")
dep_m, dep_sd = variant("tab + photo + appeal (no text)", "qwk")
sig = {(t["variant"], t["metric"]): t for t in A["m1_significance"]["tests_vs_deployed"]}
photo, text = sig[("listing fields only", "qwk")], sig[("deployed + description text", "qwk")]
noise = cal["ece_noise"]
ov = A["m2d_overlap_check"]
m3full = A["m3_abuse_shield"]
hold = A["m4_bandit_sim"]["holdout"]
rps_skill = A["m1_significance"]["rps_skill"]
f2 = lambda x: f"{x:.2f}"
f3 = lambda x: f"{x:.3f}"
pct = lambda x: f"{round(x * 100)}%"
rm = lambda x: f"RM {round(x):,}"

CLAIMS = {
    "M1 logistic QWK": f3(ladder("linear (logistic, tabular)", "qwk")),
    "M1 logistic AUC": f3(ladder("linear (logistic, tabular)", "longstay_auc")),
    "M1 tabular QWK ± sd": f"{tab_m:.3f} ± {tab_sd:.3f}",
    "M1 tabular AUC": f3(variant("tabular", "longstay_auc")[0]),
    "M1 shipped QWK ± sd": f"{dep_m:.3f} ± {dep_sd:.3f}",
    "M1 shipped AUC": f3(variant("tab + photo + appeal (no text)", "longstay_auc")[0]),
    "M1 corrected test": f"(Nadeau–Bengio, {photo['paired_folds']} folds)",
    "M1 photo gain": f"photo features add +{-photo['mean_diff']:.3f} QWK (95% CI +{-photo['ci95'][1]:.3f} to +{-photo['ci95'][0]:.3f},\n  p = {photo['p_corrected']:.3f})",
    "M1 text gain": f"Text (+{text['mean_diff']:.3f} QWK, p = {text['p_corrected']:.2f})",
    "M1 ECE": f"ECE {cal['long_stay']['ece']:.3f}",
    "M1 ECE noise": f"averages {noise['null_ece_mean']:.3f} here; p = {noise['p_value_vs_perfect']:.2f})",
    "M1 slope": f"slope {cal['long_stay']['slope']:.2f}",
    "M1 top-10% precision": pct(rank10["precision"]),
    "M1 top-10% lift": f"{rank10['lift']:.1f} times",
    "M2 RMSE": f2(bake("dinov2s_w8 + ridge")["rmse"]),
    "M2 mean baseline": f2(bake("mean baseline")["rmse"]),
    "M2 pairwise": f"differ by 10+ points, it picks the higher-rated one {pct(bake('dinov2s_w8 + ridge')['pairwise_acc'])}",
    "M2 pairwise gap 40": f"({pct(gap40['pairwise_acc'])} at 40+)",
    "M2 dedup delta": f"{abs(dedup['cv'][0]['rmse'] - dedup['cv'][1]['rmse']):.3f}",
    "M2 DINOv2 size": f"int8 weights, {round(bake('dinov2s_w8 + ridge')['download_mb'])} MB",
    "M2 CLIP size": f"{bake('clip_b32_q8 + ridge')['download_mb']:.0f} MB",
    "M2b Spearman": f"−{abs(tr['spearman_appeal_vs_speed']):.2f}",
    "M2b within rescuer": f"−{abs(A['m2c_confound_check']['within_rescuer']['rho']):.2f}, CI −{abs(A['m2c_confound_check']['within_rescuer']['ci95'][0]):.2f} to −{abs(A['m2c_confound_check']['within_rescuer']['ci95'][1]):.2f}",
    "M2b quintiles": f"{pct(q[0]['share_not_adopted_100d'])} of pets in the lowest",
    "M2b top quintile": f"against {pct(q[-1]['share_not_adopted_100d'])} in the",
    "M2d overlap": f"{ov['pawpularity_photos_matched']:,} Pawpularity photos reappear",
    "M2d clean rho": f"Spearman is still −{abs(ov['spearman_clean_head']['unmatched']):.2f}",
    "M2 parity photos": f"On {par['photos']} photos",
    "M2 parity appeal": f"{par['appeal_max_abs_diff']:.1e}".replace("e-05", "×10⁻⁵"),
    "M3 sessions": f"{A['m3_abuse_shield']['n_sessions']:,} sessions",
    "M3 rule PR-AUC": f3(m3["all"]["rule_pr_auc"]),
    "M3 rule recall": f"| {pct(m3['all']['rule_recall_at_1pct_fpr'])} |",
    "M3 PR-AUC": f3(m3["all"]["gbm_pr_auc"]),
    "M3 recall": pct(m3["all"]["gbm_recall_at_1pct_fpr"]),
    "M3 landing PR-AUC": f3(m3["landing_like_3_to_30"]["gbm_pr_auc"]),
    "M3 landing recall": pct(m3["landing_like_3_to_30"]["gbm_recall_at_1pct_fpr"]),
    "M3 no robots.txt": f"| Model, sessions that never requested robots.txt | {f3(m3full['robots_txt']['without_them']['gbm_pr_auc'])} | {pct(m3full['robots_txt']['without_them']['gbm_recall_at_1pct_fpr'])} |",
    "M3 time order": f"PR-AUC is {f3(m3full['time_ordered']['pooled']['gbm_pr_auc'])}.",
    "red team people": f"all {rt['people']} human patterns passed",
    "red team scripts": f"{rt['scripts_stopped']} of {rt['scripts']} scripted bots",
    "red team model alone": f"model alone stopped {rt['scripts_stopped_by_model_alone']}",
    "M4 thompson": f"earned {pct(sim['thompson']['mean'])}",
    "M4 uniform": f"against {pct(sim['uniform']['mean'])} for random",
    "M4 wins": f"{sim['thompson_beats_uniform_in']} of {sim['scenarios']} curves",
    "M4 worst": f"worst case ({pct(sim['thompson']['worst'])})",
    "M4 fixed worst": f"({round(100 * min(sim['fixed_low']['worst'], sim['fixed_high']['worst']))}–{pct(max(sim['fixed_low']['worst'], sim['fixed_high']['worst']))})",
    "M4 sensitivity": "under 1 point" if sens_spread < 0.01 else f"FAIL: prior spread {sens_spread:.3f}",
    "M4 holdout": f"{round(hold['share'] * 100)}% random holdout ({hold['by_impressions']['3000']['revenue_cost_of_holdout'] * 100:.1f}% revenue cost",
    "M1 RPS skill": f"beats the class mix by {pct(rps_skill['skill'])}",
    "M1 RPS p": "(p < 0.001)" if rps_skill["p_corrected"] < 0.001 else f"(p = {rps_skill['p_corrected']:.3f})",
    "test suites": f"{len(list((ROOT / 'web/tests').glob('*.test.ts')))} test suites",
    "fixed cost": f"RM {round(cost['fixed_rm_month'])} a month",
    "marginal cost": f"RM {cost['marginal_rm_per_1000']:.2f} per 1,000",
    "donor rate base": f"{cost['giving']['donor_rate']['base'] * 100:.1f}% of users give RM {cost['giving']['gift_rm']}",
    "benchmark": f"({cost['giving']['donor_rate']['benchmark'] * 100:.1f}%)",
    "pessimistic": f"{cost['giving']['donor_rate']['pessimistic'] * 100:.2f}% give",
    "ratio 10k": f"moves {round(sc[(10000, 'base')]['funds_per_infra_rm'])} to pets",
    "ratio 10k range": f"({round(sc[(10000, 'pessimistic')]['funds_per_infra_rm'])} if only",
    "ratio 10k bench": f"{round(sc[(10000, 'benchmark')]['funds_per_infra_rm'])} at the benchmark",
    "pilot loss": f"loses about RM {round(-sc[(1000, 'base')]['platform_margin_rm'])} a month",
    "tip share": f"Tips are {cost['giving']['tip_share'] * 100:.2f}% of gifts",
    "stripe RM10": f"RM {cost['stripe_fee_examples_rm']['10']:.2f} of a RM 10 gift",
}
for mau in (1000, 10000, 100000):
    r = sc[(mau, "base")]
    margin = r["platform_margin_rm"]
    CLAIMS[f"row {mau}"] = (f"| {mau:,} | {rm(r['infra_rm'])} | RM {r['infra_rm_per_1000']:.2f} | {rm(r['to_pets_rm'])} | "
                            f"{'−' if margin < 0 else '+'}{rm(abs(margin))} |")
if cost["breakeven_donor_rate"]["10000"] != 0:
    CLAIMS["breakeven"] = "FAIL: the writeup says the platform covers servers at 10,000 users with no donations"

missing = {k: v for k, v in CLAIMS.items() if v not in TEXT}
COVER = (ROOT / "docs/writeup/cover.html").read_text(encoding="utf8")
COVER_CLAIMS = {
    "cover AUC": f"{variant('tab + photo + appeal (no text)', 'longstay_auc')[0]:.3f} AUC",
    "cover ECE": f"ECE {cal['long_stay']['ece']:.3f}",
    "cover photo": pct(bake("dinov2s_w8 + ridge")["pairwise_acc"]),
    "cover bots": f"{rt['scripts_stopped']} of {rt['scripts']}",
    "cover people": "every person passed" if rt["people_passed"] == rt["people"] else "FAIL",
    "cover cost": f"RM {cost['marginal_rm_per_1000']:.2f}",
    "cover fixed": f"RM {round(cost['fixed_rm_month'])} fixed",
}
missing.update({k: v for k, v in COVER_CLAIMS.items() if v not in COVER})
CLAIMS.update(COVER_CLAIMS)
words = len([w for w in TEXT.split() if re.search(r"[A-Za-z0-9]", w)])
tokens = len(TEXT.split())
placeholders = re.findall(r"\{\{(\w+)\}\}", TEXT)
for k, v in missing.items():
    print(f"MISSING  {k}: expected {v!r}")
print(f"{len(CLAIMS) - len(missing)}/{len(CLAIMS)} numbers match the artifacts; {words} words ({tokens} tokens incl. table rules)")
if placeholders:
    print("links still to fill before submission:", ", ".join(placeholders))
ok = not missing and tokens <= 1500
print("PASS writeup" if ok else "FAIL writeup")
sys.exit(0 if ok else 1)
