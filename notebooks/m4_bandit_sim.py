"""M4 ask policy: offline policy simulation (SYNTHETIC: no real donor data exists for these asks).

The live donate box (web/api/ask.ts + web/api/_lib/askBandit.ts) picks which suggested-amount set to show by
Thompson sampling on revenue per impression. This script runs the SAME rule against simulated donors and
compares it with the alternatives a shelter would otherwise use:
  fixed-low  always RM 10/20/50          fixed-high  always RM 20/50/100
  uniform    50/50 A/B split (what FullBowl shipped first)
  oracle     always the arm that is truly better in that scenario (unknowable in practice; regret baseline)

Donor model (per impression): converts with probability p_arm; a donor who converts picks the low, middle
(pre-selected) or high button with probabilities `pick`. Higher asks are known to raise gift size and can lower
response; how much is uncertain, so we sweep it: the high arm's conversion is a ratio r of the low arm's, from
0.3 (high asks scare most donors away: low arm wins) to 1.0 (no deterrence: high arm wins). Two pick profiles:
'same' (donors pick buttons the same way under both arms) and 'shy' (under high asks more donors retreat to the
lowest button; a misspecification of the bandit's prior, which assumes the middle amount).

Reported per scenario: revenue as a share of the oracle's, and the probability (over runs) that Thompson
sampling earns more than the uniform A/B split. Writes artifacts/m4_bandit_sim.json and a fixture that checks
the TypeScript policy chooses arms with the same probabilities as this one (web/tests/ask_bandit.test.ts).
"""
import json
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
ARMS = {"a10-20-50": (10, 20, 50), "a20-50-100": (20, 50, 100)}  # same as askBandit.ts
NAMES = list(ARMS)
AMT = np.array([ARMS[a] for a in NAMES], float)  # (2, 3)
GIFT_PRIOR_WEIGHT = 3  # same as askBandit.ts
PRIOR_GIFT = AMT[:, 1]

PICKS = {"same": [(0.30, 0.55, 0.15), (0.30, 0.55, 0.15)],
         "shy":  [(0.30, 0.55, 0.15), (0.55, 0.40, 0.05)]}
BASE_P = [0.02, 0.05]
RATIOS = [0.3, 0.45, 0.6, 0.8, 1.0]
HORIZONS = [300, 1000, 3000]  # impressions: a month of one shelter's traffic .. a busy platform's week
REPS = 400
SEED = 20261216
HOLDOUT_SHARE = 0.1  # same as askBandit.ts: share of new visitors shown a uniformly random arm


def choose(imp, conv, rev, rng):
    """Thompson step, vectorised over runs. imp/conv/rev: (runs, 2). Mirrors chooseArm() in askBandit.ts."""
    theta = rng.beta(1 + conv, 1 + np.maximum(0, imp - conv))
    n = conv + GIFT_PRIOR_WEIGHT  # prior weight 0 and no gifts yet: no estimate, so use the prior amount
    gift = np.where(n > 0, (rev + GIFT_PRIOR_WEIGHT * PRIOR_GIFT) / np.where(n > 0, n, 1), PRIOR_GIFT)
    return np.argmax(theta * gift, axis=1)  # ties: first arm, like the TS loop with a strict '>'


def run(policy, p, pick, T, rng):
    imp = np.zeros((REPS, 2)); conv = np.zeros((REPS, 2)); rev = np.zeros((REPS, 2))
    rows = np.arange(REPS)
    for t in range(T):
        if policy == "thompson":
            a = choose(imp, conv, rev, rng)
        elif policy == "thompson_holdout":  # the live policy: 10% uniform holdout, Thompson otherwise
            a = np.where(rng.random(REPS) < HOLDOUT_SHARE, rng.integers(0, 2, REPS), choose(imp, conv, rev, rng))
        elif policy == "uniform":
            a = rng.integers(0, 2, REPS)
        else:
            a = np.full(REPS, policy)
        did = rng.random(REPS) < p[a]
        u = rng.random(REPS)
        cum = np.cumsum(pick[a], axis=1)
        btn = (u[:, None] > cum).sum(axis=1)
        g = np.where(did, AMT[a, np.minimum(btn, 2)], 0.0)
        imp[rows, a] += 1; conv[rows, a] += did; rev[rows, a] += g
    return rev.sum(axis=1), imp[:, 1] / T


def main():
    t0 = time.time()
    rng = np.random.default_rng(SEED)
    scenarios = []
    for prof, pk in PICKS.items():
        pick = np.array(pk)
        for p0 in BASE_P:
            for r in RATIOS:
                p = np.array([p0, p0 * r])
                ev = p * (pick * AMT).sum(axis=1)  # true expected revenue per impression per arm
                best = int(np.argmax(ev))
                for T in HORIZONS:
                    res = {}
                    for pol in ["thompson", "uniform", 0, 1]:
                        tot, share_high = run(pol, p, pick, T, rng)
                        res[pol] = (tot, share_high)
                    oracle = ev[best] * T
                    th, un = res["thompson"][0], res["uniform"][0]
                    scenarios.append({
                        "picks": prof, "base_conversion": p0, "high_arm_conversion_ratio": r, "impressions": T,
                        "true_rm_per_impression": {NAMES[i]: round(float(ev[i]), 4) for i in range(2)},
                        "better_arm": NAMES[best],
                        "share_of_oracle": {
                            "thompson": round(float(th.mean() / oracle), 4),
                            "uniform": round(float(un.mean() / oracle), 4),
                            "fixed_low": round(float(res[0][0].mean() / oracle), 4),
                            "fixed_high": round(float(res[1][0].mean() / oracle), 4),
                        },
                        "p_thompson_beats_uniform": round(float((th > un).mean() + 0.5 * (th == un).mean()), 4),
                        "thompson_share_on_better_arm": round(float(
                            res["thompson"][1].mean() if best == 1 else 1 - res["thompson"][1].mean()), 4),
                    })
                    s = scenarios[-1]
                    print(f"{prof:4s} p0={p0:.2f} r={r:.2f} T={T:5d} better={NAMES[best]:10s} "
                          f"TS={s['share_of_oracle']['thompson']:.3f} uni={s['share_of_oracle']['uniform']:.3f} "
                          f"low={s['share_of_oracle']['fixed_low']:.3f} high={s['share_of_oracle']['fixed_high']:.3f} "
                          f"P(TS>uni)={s['p_thompson_beats_uniform']:.2f}", flush=True)

    def agg(T):
        ss = [s for s in scenarios if s["impressions"] == T]
        out = {k: {"mean": round(float(np.mean([s["share_of_oracle"][k] for s in ss])), 4),
                   "worst": round(float(np.min([s["share_of_oracle"][k] for s in ss])), 4)}
               for k in ["thompson", "uniform", "fixed_low", "fixed_high"]}
        out["scenarios"] = len(ss)
        out["thompson_beats_uniform_in"] = sum(s["share_of_oracle"]["thompson"] > s["share_of_oracle"]["uniform"] for s in ss)
        out["low_arm_better_in"] = sum(s["better_arm"] == NAMES[0] for s in ss)
        return out

    summary = {str(T): agg(T) for T in HORIZONS}
    print(json.dumps(summary, indent=1))

    # The deployed policy keeps a 10% uniform holdout so real lift can be measured once donors arrive. Its price:
    # revenue of Thompson-with-holdout vs pure Thompson over the same scenarios (own random stream, so the
    # numbers above are unchanged).
    hrng = np.random.default_rng(SEED + 1)
    hold = {}
    for T in HORIZONS:
        th_share, ho_share = [], []
        for prof, pk in PICKS.items():
            pick = np.array(pk)
            for p0 in BASE_P:
                for r in RATIOS:
                    p = np.array([p0, p0 * r]); ev = p * (pick * AMT).sum(axis=1); oracle = ev.max() * T
                    th_share.append(run("thompson", p, pick, T, hrng)[0].mean() / oracle)
                    ho_share.append(run("thompson_holdout", p, pick, T, hrng)[0].mean() / oracle)
        hold[str(T)] = {"thompson": round(float(np.mean(th_share)), 4), "thompson_with_holdout": round(float(np.mean(ho_share)), 4),
                        "revenue_cost_of_holdout": round(float(1 - np.mean(ho_share) / np.mean(th_share)), 4),
                        "holdout_impressions": int(round(HOLDOUT_SHARE * T))}
        print("holdout", T, hold[str(T)], flush=True)

    # Fixture for the TS twin: for a few states of the arm statistics, how often each arm is chosen.
    states = [
        {"a10-20-50": (0, 0, 0), "a20-50-100": (0, 0, 0)},
        {"a10-20-50": (40, 3, 60), "a20-50-100": (40, 1, 50)},
        {"a10-20-50": (200, 10, 230), "a20-50-100": (200, 6, 330)},
        {"a10-20-50": (500, 30, 640), "a20-50-100": (20, 0, 0)},
        {"a10-20-50": (1, 1, 20), "a20-50-100": (0, 0, 0)},
    ]
    fx = []
    frng = np.random.default_rng(7)
    for st in states:
        imp = np.array([[st[a][0] for a in NAMES]] * 200_000, float)
        conv = np.array([[st[a][1] for a in NAMES]] * 200_000, float)
        rev = np.array([[st[a][2] for a in NAMES]] * 200_000, float)
        fx.append({"stats": [{"arm": a, "impressions": st[a][0], "conversions": st[a][1], "revenueRm": st[a][2]} for a in NAMES],
                   "p_high": float((choose(imp, conv, rev, frng) == 1).mean())})
    (ROOT / "web" / "tests" / "fixtures" / "bandit_choice.json").write_text(json.dumps(fx, indent=1))

    out = {
        "synthetic": True,
        "note": "Offline policy simulation with simulated donors. Shows the policy's behaviour across plausible "
                "response curves; it is not evidence of real-world lift, which needs a live A/B test.",
        "policy": "Thompson sampling: Beta(1+conversions, 1+impressions-conversions) x mean gift shrunk toward the "
                  f"arm's middle amount with {GIFT_PRIOR_WEIGHT} pseudo-gifts",
        "arms": ARMS, "pick_profiles": PICKS, "base_conversion": BASE_P, "high_arm_conversion_ratio": RATIOS,
        "horizons": HORIZONS, "runs_per_scenario": REPS, "seed": SEED,
        "summary_share_of_oracle_revenue": summary, "scenarios": scenarios,
        "holdout": {"share": HOLDOUT_SHARE, "by_impressions": hold,
                    "note": "Deployed policy: a uniform random 10% holdout measures real lift (Thompson vs random) "
                            "without simulation assumptions; each impression logs its propensity for inverse-"
                            "propensity offline evaluation (Li et al. 2011)."},
    }
    (ROOT / "artifacts" / "m4_bandit_sim.json").write_text(json.dumps(out, indent=1))
    print(f"done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    sys.exit(main())
