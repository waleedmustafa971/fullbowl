"""Operating cost and funds per 1,000 monthly active users (MAU), from measured inputs and cited prices.

Inputs
  artifacts/page_bytes.json       bytes per page, measured from the production build (web/scripts/measure_bytes.mjs)
  artifacts/function_costs.json   CPU, wall time and bytes per serverless call, measured by running the real handlers
                                  (web/scripts/measure_functions.ts)
  tools/prices.json               every price with its source URL, a quote and the date checked
  USAGE and GIVING below          usage and giving assumptions, all stated here and all deliberately high on cost
                                  and low on giving

Output: artifacts/cost_model.json (read by tools/build_evidence.py for the "How the models work" page).
Run: .venv/Scripts/python.exe tools/cost_model.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
P = json.loads((ROOT / "tools/prices.json").read_text(encoding="utf8"))
B = json.loads((ROOT / "artifacts/page_bytes.json").read_text(encoding="utf8"))
F = json.loads((ROOT / "artifacts/function_costs.json").read_text(encoding="utf8"))["calls"]
FX = P["usd_myr"]["value"]
v = lambda *k: (lambda d: d["value"])(__import__("functools").reduce(lambda a, b: a[b], k, P))

# --- Usage per MAU per month (assumptions; high on purpose) ----------------------------------------------------------
USAGE = {
    "sessions": 3,                 # visits per active user per month
    "pet_pages_per_session": 2,
    "dashboard_or_models_views": 0.5,
    "photo_model_users": 0.05,     # share of MAU who add a photo (Studio or listing preview): one 26 MB download
    "listing_preview_users": 0.05,
    "sharers": 0.05,               # share of MAU who create a mission link
    "visits_per_link": 10,         # landing-page visits each link brings (visitors are not counted as MAU)
    "credited_share": 0.7,         # share of landing visits that earn the sponsor bounty
    "verify_polls": 2,             # thank-you page polls per gift
    "db_bytes_per_row": 400,
}
# --- Giving per MAU per month (assumptions; low on purpose) ----------------------------------------------------------
M_R = v("benchmarks", "site_visitor_donor_rate")  # 1.6% of website visitors donate (M+R Benchmarks 2026)
GIVING = {
    "donor_rate": {"pessimistic": M_R / 10, "base": M_R / 4, "benchmark": M_R},
    "gift_rm": 20,                 # the middle suggested amount of the lower ask set (RM 10/20/50); M+R's US mobile average is US$88
    # Tip on top of a gift: in a field experiment on a German online donation platform (Altmann, Falk, Heidhues &
    # Jayaraman, "Defaults and Donations", IZA DP 8680, 2014; Review of Economics and Statistics 2019), the average
    # add-on to the platform was 3.88% of the gift when it defaulted to 10%, as FullBowl's tip does.
    "tip_share": 0.0388,
    "studio_unlock_rate": 0.01,    # share of MAU who unlock a Studio card
    "studio_rm": 5,                # suggested pay-what-you-want amount, split 50/50 pet / platform
    "match_ratio": 1.0, "match_cap_rm": 50,  # when a sponsor pool is active (sponsor money, not donor money)
    "bounty_rm": 0.20,
    "sponsor_fee": 0.10,           # platform_fee_bp = 1000, invoiced to the sponsor on top
}

CPU_H, MEM_GBH, INV = v("vercel", "active_cpu_usd_per_hour"), v("vercel", "memory_usd_per_gb_hour"), v("vercel", "invocations_usd_per_million") / 1e6
MEM_GB, XFER = v("vercel", "function_memory_gb"), v("vercel", "data_transfer_usd_per_gb")


def call_usd(name: str, n: float) -> float:
    """Vercel cost of n calls: Active CPU + provisioned memory for the whole wall time + invocation fee."""
    c = F[name]
    return n * (c["cpu_ms"] / 3.6e6 * CPU_H + c["wall_ms"] / 3.6e6 * MEM_GB * MEM_GBH + INV)


def per_mau(donor_rate: float) -> dict:
    u = USAGE
    s = u["sessions"]
    beacon = {"cpu_ms": max(0.0, F["visit_beacon"]["cpu_ms"] - F["landing_html"]["cpu_ms"]),
              "wall_ms": max(0.0, F["visit_beacon"]["wall_ms"] - F["landing_html"]["wall_ms"]), "bytes": F["visit_beacon"]["bytes"]}
    F["_beacon"] = beacon
    visits = u["sharers"] * u["visits_per_link"]
    calls = {  # serverless calls per MAU per month
        "ledger": s + u["dashboard_or_models_views"] + donor_rate,
        "ledger_pet": s * u["pet_pages_per_session"],
        "ask": s * u["pet_pages_per_session"],
        "checkout": donor_rate + GIVING["studio_unlock_rate"],
        "verify": (donor_rate + GIVING["studio_unlock_rate"]) * u["verify_polls"],
        # the webhook settles each payment: one Stripe call (priced like checkout) plus the settlement
        "settle": donor_rate + GIVING["studio_unlock_rate"],
        "checkout_webhook": donor_rate + GIVING["studio_unlock_rate"],
        "share": u["sharers"],
        "landing_html": visits, "landing_asset": visits * 2, "landing_photo": visits, "_beacon": visits,
    }
    usd_fn = sum(call_usd("checkout" if k == "checkout_webhook" else k, n) for k, n in calls.items())
    api_bytes = sum(n * F["checkout" if k == "checkout_webhook" else k]["bytes"] for k, n in calls.items())
    page_bytes = (s * B["feed_bytes"] + s * u["pet_pages_per_session"] * B["pet_page_bytes"]
                  + u["dashboard_or_models_views"] * B["models_page_bytes"]
                  + u["photo_model_users"] * (B["photo_model_bytes"] + B["studio_page_bytes"])
                  + u["listing_preview_users"] * B["listing_preview_bytes"] + u["sharers"] * B["missions_page_bytes"])
    gb = (page_bytes + api_bytes) / 1e9
    rows = calls["ask"] + calls["checkout"] + visits * 2 + sum(calls.values())  # impressions, gifts, visits + logs, request log
    return {"calls": sum(calls.values()), "functions_usd": usd_fn, "transfer_gb": gb, "transfer_usd": gb * XFER,
            "db_rows": rows, "calls_by_kind": calls}


def db_usd(mau: int, rows_per_mau: float) -> dict:
    # Compute: 0.25 CU always on (the smallest Neon size, never suspended: an upper bound at low traffic), plus
    # 0.25 CU for every further 10,000 MAU (assumption). Storage: rows kept a year (request logs are kept 14 days).
    cu = 0.25 * max(1, -(-mau // 10000))
    cu_h = cu * 730
    gb = mau * rows_per_mau * 12 * USAGE["db_bytes_per_row"] / 1e9
    return {"cu": cu, "cu_hours": cu_h, "compute_usd": cu_h * v("neon", "launch_cu_hour_usd"),
            "storage_gb": gb, "storage_usd": gb * v("neon", "launch_storage_gb_month_usd")}


def stripe_fee_rm(amount_rm: float, monthly: bool = False) -> float:
    return amount_rm * (v("stripe_my", "card_pct") + (v("stripe_my", "billing_pct") if monthly else 0)) / 100 + v("stripe_my", "card_fixed_myr")


def scenario(mau: int, name: str, rate: float) -> dict:
    m = per_mau(rate)
    d = db_usd(mau, m["db_rows"])
    vercel_usage = mau * (m["functions_usd"] + m["transfer_usd"])
    vercel = v("vercel", "pro_seat_usd_month") + max(0.0, vercel_usage - v("vercel", "pro_usage_credit_usd"))
    infra_usd = vercel + d["compute_usd"] + d["storage_usd"]
    g = GIVING
    donors = mau * rate
    gifts = donors * g["gift_rm"]
    tips = gifts * g["tip_share"]
    studio = mau * g["studio_unlock_rate"] * g["studio_rm"]
    fees = donors * stripe_fee_rm(g["gift_rm"] * (1 + g["tip_share"])) + mau * g["studio_unlock_rate"] * stripe_fee_rm(g["studio_rm"])
    match = donors * min(g["gift_rm"] * g["match_ratio"], g["match_cap_rm"])
    bounties = mau * USAGE["sharers"] * USAGE["visits_per_link"] * USAGE["credited_share"] * g["bounty_rm"]
    to_pets = gifts + studio / 2 + match + bounties
    platform = tips + studio / 2 + g["sponsor_fee"] * (match + bounties)
    infra_rm = infra_usd * FX
    return {
        "mau": mau, "scenario": name, "donor_rate": rate,
        "infra_usd": round(infra_usd, 2), "infra_rm": round(infra_rm, 2), "infra_rm_per_1000": round(infra_rm / mau * 1000, 2),
        "vercel_usd": round(vercel, 2), "vercel_usage_usd": round(vercel_usage, 2), "neon_usd": round(d["compute_usd"] + d["storage_usd"], 2),
        "transfer_gb": round(mau * m["transfer_gb"], 1), "calls": round(mau * m["calls"]),
        "gifts_rm": round(gifts, 2), "match_rm": round(match, 2), "bounties_rm": round(bounties, 2), "studio_rm": round(studio, 2),
        "to_pets_rm": round(to_pets, 2), "payment_fees_rm": round(fees, 2),
        "platform_revenue_rm": round(platform, 2), "platform_margin_rm": round(platform - infra_rm, 2),
        "funds_per_infra_rm": round(to_pets / infra_rm, 1),
    }


def main() -> None:
    rows = [scenario(mau, name, rate) for mau in (1000, 10000, 100000) for name, rate in GIVING["donor_rate"].items()]
    # Break-even: the donor rate at which tips, Studio shares and sponsor fees pay for the infrastructure (base usage).
    def margin(rate: float, mau: int) -> float:
        return scenario(mau, "x", rate)["platform_margin_rm"]
    breakeven = {}
    for mau in (1000, 10000, 100000):
        if margin(0.0, mau) >= 0:  # Studio shares and sponsor fees alone pay for the infrastructure
            breakeven[mau] = 0.0
            continue
        lo, hi = 0.0, 0.5
        for _ in range(60):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if margin(mid, mau) < 0 else (lo, mid)
        breakeven[mau] = round(hi, 5)
    m1 = per_mau(GIVING["donor_rate"]["base"])
    d1 = db_usd(1000, m1["db_rows"])
    fixed_usd = v("vercel", "pro_seat_usd_month") + d1["compute_usd"]  # seat + smallest always-on database
    marginal_usd = 1000 * (m1["functions_usd"] + m1["transfer_usd"]) + d1["storage_usd"]  # per 1,000 MAU, before the credit
    out = {
        "computed": P["checked"], "usd_myr": FX,
        "inputs": {"page_bytes": "artifacts/page_bytes.json", "function_costs": "artifacts/function_costs.json", "prices": "tools/prices.json"},
        "usage": USAGE, "giving": GIVING,
        "per_mau": {"calls": round(m1["calls"], 2), "transfer_mb": round(m1["transfer_gb"] * 1000, 2),
                    "functions_usd": m1["functions_usd"], "transfer_usd": m1["transfer_usd"]},
        "fixed_rm_month": round(fixed_usd * FX, 2),
        "marginal_rm_per_1000": round(marginal_usd * FX, 2),
        "stripe_fee_examples_rm": {f"{a}": round(stripe_fee_rm(a), 2) for a in (5, 10, 20, 50, 100)},
        "stripe_fee_monthly_10_rm": round(stripe_fee_rm(10, True), 2),
        "breakeven_donor_rate": breakeven,
        "scenarios": rows,
    }
    (ROOT / "artifacts/cost_model.json").write_text(json.dumps(out, indent=1), encoding="utf8")
    print(f"per MAU: {m1['calls']:.1f} calls, {m1['transfer_gb'] * 1000:.1f} MB, functions ${m1['functions_usd']:.5f}, transfer ${m1['transfer_usd']:.5f}")
    for r in rows:
        print(f"{r['mau']:>7} {r['scenario']:<11} infra RM {r['infra_rm']:>8.2f} (RM {r['infra_rm_per_1000']:>6.2f}/1k)  to pets RM {r['to_pets_rm']:>10.2f}"
              f"  platform RM {r['platform_revenue_rm']:>8.2f}  margin RM {r['platform_margin_rm']:>9.2f}  funds/infra {r['funds_per_infra_rm']}x")
    print(f"fixed RM {out['fixed_rm_month']}/month; marginal RM {out['marginal_rm_per_1000']} per 1,000 MAU")
    print("break-even donor rate:", breakeven, " stripe fees:", out["stripe_fee_examples_rm"], "monthly RM10:", out["stripe_fee_monthly_10_rm"])


if __name__ == "__main__":
    main()
