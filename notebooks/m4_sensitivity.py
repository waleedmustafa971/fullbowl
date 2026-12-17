"""M4 sensitivity (SYNTHETIC donors, like m4_bandit_sim.py): does the ask policy's result depend on its one tuning
constant, the gift-size prior weight (pseudo-gifts at the arm's middle amount; deployed value 3)?
Runs the same Thompson rule and the same 20 donor scenarios with weights 0, 1, 3, 10, 30 and reports revenue as a
share of the oracle's (mean and worst scenario) at 1,000 and 3,000 impressions. Writes artifacts/m4_sensitivity.json.
"""
import json
import numpy as np
import m4_bandit_sim as sim

WEIGHTS = [0, 1, 3, 10, 30]
sim.REPS = 300
rows = []
for w in WEIGHTS:
    sim.GIFT_PRIOR_WEIGHT = w
    rng = np.random.default_rng(sim.SEED)
    for T in (1000, 3000):
        shares = []
        for prof, pk in sim.PICKS.items():
            pick = np.array(pk)
            for p0 in sim.BASE_P:
                for r in sim.RATIOS:
                    p = np.array([p0, p0 * r])
                    ev = p * (pick * sim.AMT).sum(axis=1)
                    tot, _ = sim.run("thompson", p, pick, T, rng)
                    shares.append(tot.mean() / (ev.max() * T))
        rows.append({"prior_weight": w, "impressions": T, "mean_share_of_oracle": round(float(np.mean(shares)), 4),
                     "worst_share_of_oracle": round(float(np.min(shares)), 4)})
        print(rows[-1], flush=True)
out = {"synthetic": True, "deployed_prior_weight": 3, "runs_per_scenario": sim.REPS, "scenarios": 20, "rows": rows,
       "note": "Same simulated donors as m4_bandit_sim.py; robustness of the policy to its tuning constant, not real lift."}
(sim.ROOT / "artifacts" / "m4_sensitivity.json").write_text(json.dumps(out, indent=1))
