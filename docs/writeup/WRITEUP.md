# FullBowl: steady funding for the rescue pets most likely to be overlooked

**Live demo:** https://fullbowl-xi.vercel.app · **Code (MIT):** https://github.com/waleedmustafa971/fullbowl ·
**Notebook:** https://www.kaggle.com/code/waleedalkhateeb/fullbowl-reproduce-every-model-and-number · **Video (3 min):** {{VIDEO_URL}}

## 1. The problem

Most PetFinder.my rescuers are individuals paying for food and vet care themselves, and the cost grows every day a
pet waits. The pets that wait longest are the ones donors scroll past. A general "Donate" button says neither which
pet needs help now nor how much.

FullBowl, an add-on for PetFinder.my, predicts which pets will wait longest, turns the wait into a costed care goal,
helps rescuers pick better photos, and lets donors, sponsors and sharers fund those pets, with a bot filter guarding
sponsor money. The image model runs in the visitor's browser, keeping costs low.

## 2. One pet, end to end (all live in the demo)

1. **Overlooked feed.** Pets are ranked by predicted long-stay risk, not popularity. Each pet page shows the
   prediction and a care goal: food for the expected stay up to day 100 (where the data ends), 30 more days at a
   time after that, plus missing vaccines and sterilisation, priced from Malaysian NGO and vet fees.
2. **Preview a listing.** A rescuer sees the predicted wait and study-backed listing tips before posting.
3. **Pawtrait Studio** ranks photos with the appeal model, suggests a crop and draws a share card, on the device.
4. **Give** once, or sponsor a bowl at RM 10/month; it moves to the next overlooked pet after adoption. A sponsor
   pool matches gifts 1:1 (up to RM 50). An optional tip funds PetFinder.my.
5. **Missions.** Anyone shares a pet card; the sponsor pays the pet's rescuer RM 0.20 per *verified human* visit,
   never the sharer.
6. **Rescuers** pass a 4-item verification checklist and are paid after a 7-day hold. A public statement shows
   every ringgit as held, releasable or paid.

Payments run in Stripe test mode; payouts are simulated ledger entries. Everything else is the real system.

## 3. Data

- **PetFinder.my Adoption Prediction** (14,993 pets from 5,595 rescuers): listing fields, photos, adoption speed.
- **PetFinder.my Pawpularity** (9,912 photos with appeal scores).
- **Web robot detection server logs** (Zenodo 3477932, CC BY 4.0): 4.09 million requests, sessions labelled
  human or robot.
- The live PetFinder.my site was never queried. The demo shows 96 held-out test pets, contact details removed.

## 4. Models, each trained on real outcomes

The public notebook rebuilds every model from raw data and re-checks each headline number.

**M1 Need Engine** (LightGBM: adoption speed, plus a long-stay head for "not adopted within 100 days").
Folds are grouped by rescuer, so no rescuer is on both sides (3 seeds × 5 folds).

| Model | QWK | Long-stay AUC |
|---|---|---|
| Logistic regression, listing fields | 0.265 | 0.667 |
| LightGBM, listing fields | 0.361 ± 0.015 | 0.746 |
| **+ photo embedding + appeal score (shipped)** | **0.417 ± 0.007** | **0.771** |

- The long-stay probability is well calibrated: ECE 0.010, within sampling noise (a perfectly calibrated model
  averages 0.008 here; p = 0.15), slope 1.05.
- RPS over all five classes beats the class mix by 14% (p < 0.001).
- Of the 10% of pets ranked riskiest, 68% are long stays: 2.4 times the base rate.
- Corrected paired tests (Nadeau–Bengio, 15 folds): photo features add +0.055 QWK (95% CI +0.024 to +0.087,
  p = 0.002). Text (+0.006 QWK, p = 0.54) and ordinal or regression set-ups do not: no text model or paid
  API. A rescuer-listing-count feature scored higher but leaks the future.
- Weakest slices are published: pets with no photo (AUC 0.66) and young pets (0.72–0.73).

**M2 Appeal model** (DINOv2-small with int8 weights, 24 MB, plus a ridge head). It beat CLIP (85 MB).

- 5-fold RMSE is 17.79, against 20.59 for predicting the average.
- Of two photos whose scores differ by 10+ points, it picks the higher-rated one 72% of the time (85% at 40+).
- Keeping near-duplicate photos in one fold changes RMSE by 0.007: no memorisation.
- **It transfers to adoption outcomes.** Scored on the *separate* adoption dataset, higher appeal goes with faster
  adoption (Spearman −0.25 with the speed class; lower is faster). It holds within the same rescuer (−0.22, CI −0.26 to −0.18), so it is not just better
  rescuers taking better photos. 42% of pets in the lowest appeal quintile wait over 100 days, against 13% in the
  highest. 1,646 Pawpularity photos reappear in the adoption data; retrained without them and tested on other pets,
  Spearman is still −0.23.
- **Browser parity.** On 96 photos, the browser's appeal score matches Python within 5.4×10⁻⁵, and no risk label
  changes.

**M3 Abuse Shield** (gradient boosting on 60,730 sessions). It uses only features our own server can log.

| | PR-AUC | Recall at 1% false positives |
|---|---|---|
| User-agent and rate rules | 0.214 | 2% |
| **Model** | **0.878** | **57%** |
| Model, landing-page-sized sessions | 0.931 | 79% |
| Model, sessions that never requested robots.txt | 0.808 | 46% |

The dataset labels every session requesting robots.txt a robot, and our features see it, so the last row drops
those easy cases. Trained on earlier weeks and tested on later ones, PR-AUC is 0.860.

Red team on our landing page: all 5 human patterns passed and 6 of 7 scripted bots were stopped, mostly by
page-fetch rules (the model alone stopped 1). A headless browser on up to 3 links can pass; caps, the 7-day hold
and rescuer-only bounties bound it.

**M4 Suggested amounts** (Thompson-sampling bandit). Simulated donors, labelled as such. Across 20
response curves it earned 93% of the best possible revenue at 3,000 impressions, against 85% for random asks. It
beat random in 18 of 20 curves, and its worst case (85%) is far above fixed asks (44–50%). Prior weights 0–30
move it under 1 point. A live 10% random holdout (0.8% revenue cost in simulation) measures real lift; none is claimed.

## 5. Who pays, and how the money reaches rescuers

- **Donors** get one named pet (Kogut & Ritov 2005), a costed goal, a 1:1 match (larger ratios raise no more: Karlan
  & List 2007) and rollover after adoption.
- **Sponsors** (brands, CSR) fund matches and bounties for bot-filtered visits, with a public ledger. A 10% platform
  fee is invoiced on top, so pets receive the full amount.
- **Pet owners** unlock a watermark-free Studio card, pay what you want (suggested RM 5): half to the most overlooked pet,
  half to PetFinder.my.

Settlement is atomic and idempotent: three simultaneous payout runs paid each rescuer exactly once.

## 6. Cost against funds, per 1,000 active users

Costs are measured; every price is cited with source and date in `tools/prices.json`. Tips are 3.88% of gifts, as
measured under a 10% default (Altmann et al.).

- RM 164 a month fixed, plus RM 3.79 per 1,000 active users.
- Base case: 0.4% of users give RM 20 a month, a quarter of the nonprofit benchmark (1.6%).

| Active users / month | Infrastructure | Per 1,000 users | To pets | PetFinder.my margin |
|---|---|---|---|---|
| 1,000 | RM 165 | RM 164.64 | RM 255 | −RM 122 |
| 10,000 | RM 166 | RM 16.62 | RM 2,550 | +RM 265 |
| 100,000 | RM 1,188 | RM 11.88 | RM 25,500 | +RM 3,123 |

- At 10,000 users each ringgit of infrastructure moves 15 to pets (10 if only 0.16% give, 44 at the benchmark).
- From 10,000 users, PetFinder.my's share (tips, half of Studio, sponsor fees) covers the servers even with no
  donations. A 1,000-user pilot loses about RM 122 a month.
- Card fees are the largest variable cost: Stripe keeps RM 1.30 of a RM 10 gift, so RM 10 is the smallest suggestion.

## 7. Integrity and privacy

- Money moves only on Stripe's signed webhook. Visits count only after the Abuse Shield, the page-fetch rules and
  caps. Vercel BotID guards checkout, sharing and rescuer applications.
- Photos stay on the device, card data never touches our servers, and visitor identifiers are hashed.

## 8. Testing and reproducibility

- **16 test suites on a separate test database:** browser-versus-Python parity, payments, concurrent
  payouts, missions, the red team, goal extensions, live checks and edge cases. CI runs lint,
  typecheck, build and publishable tests.
- `tools/download_data.sh` fetches all data with checksums; two pipeline scripts rebuild every model and number.

## 9. Limits

- The models are associational: pets like this tend to wait longer, not why. The risk score orders the feed and must
  never decide which animals get care.
- No public data rates several photos of one pet, so ranking one pet's photos is untested.
- The bot logs date from 2018, so the model is one layer, never the only gate.
- Giving rates come from public benchmarks. Calibration and bandit lift are re-checked live by preset rules.

Code: MIT. Documentation: CC BY 4.0.
