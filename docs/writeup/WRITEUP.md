# FullBowl: steady funding for the rescue pets most likely to be overlooked

**Demo video (2:37):** https://www.youtube.com/watch?v=ORACaO9B_6g · **Live demo:** https://fullbowl-xi.vercel.app ·
**Code (MIT):** https://github.com/waleedmustafa971/fullbowl ·
**Notebook:** https://www.kaggle.com/code/waleedalkhateeb/fullbowl-reproduce-every-model-and-number

## The idea in one minute

Most PetFinder.my rescuers are ordinary people paying for pet care themselves. Every day a pet waits costs more, and
the pets that wait longest are the ones donors scroll past. A plain "Donate" button says neither which pet needs help
nor how much.

FullBowl is an add-on for PetFinder.my that:

1. **predicts** which pets will wait longest, from the listing and the photo;
2. **prices** that wait: food for the expected stay plus missing vaccines and sterilisation, at Malaysian prices;
3. **funds** it: donors give, sponsors match gifts and pay for real (not bot) visits, and pet owners pay for a photo tool.

The models run in the browser, keeping costs low.

## How FullBowl covers each judging category

| Category | Where FullBowl shows it |
|---|---|
| Data Science & Modeling (30) | 4 models on real outcomes, each beating a baseline; rescuer-grouped validation, calibration, significance tests, published weak spots |
| Impact & Viability (30) | 3 kinds of payer, 1:1 matching, verified rescuers paid after a 7-day hold, a bot filter tested by scripted attacks |
| Functionality & UX (20) | Works on new pets and your own photos, using the notebook's model files; 16 test suites |
| Operating Cost & Margin (10) | RM 164/month plus RM 3.79 per 1,000 users; self-funding from 10,000 users |
| Writeup & Video (10) | Plain writeup, short video, public notebook re-checking every number |

## 1. Data Science & Modeling: the models are the product

**Data.** The public notebook rebuilds every number (14 checks, all passing on Kaggle). PetFinder.my Adoption
Prediction (14,993 pets, 5,595 rescuers), Pawpularity (9,912 rated photos) and 4.09 million web-server requests
labelled human or robot (Zenodo 3477932, CC BY 4.0). The live PetFinder.my site was never queried. The demo shows 96
held-out test pets.

**M1 Need Engine: how long will this pet wait?** LightGBM predicts adoption speed and the chance of waiting over 100
days. Folds are grouped by rescuer, so no rescuer is in both training and testing (3 seeds × 5 folds).

| Model | QWK | Long-stay AUC |
|---|---|---|
| Logistic regression, listing fields | 0.265 | 0.667 |
| LightGBM, listing fields | 0.361 ± 0.015 | 0.746 |
| **+ photo embedding + appeal score (shipped)** | **0.417 ± 0.007** | **0.771** |

- **Is "76% chance" honest?** Yes: ECE 0.010, within sampling noise (a perfectly calibrated model
  averages 0.008 here; p = 0.15), slope 1.05.
- RPS over all five classes beats the class mix by 14% (p < 0.001).
- Of the 10% of pets ranked riskiest, 68% are long stays: 2.4 times the base rate.
- **What helps?** Corrected paired tests (Nadeau–Bengio, 15 folds): photo features add +0.055 QWK (95% CI +0.024 to +0.087,
  p = 0.002). Text (+0.006 QWK, p = 0.54) does not: no text model or paid API. A rescuer-listing-count feature
  scored higher but leaks the future, so it was rejected.
- **Weak spots:** pets with no photo (AUC 0.66) and young pets (0.72–0.73).

**M2 Appeal model: how good is this photo?** DINOv2-small (int8 weights, 24 MB) plus a ridge head; it beat CLIP (85 MB).

- 5-fold RMSE is 17.79, against 20.59 for predicting the average.
- When two photos' scores differ by 10+ points, it picks the higher-rated one 72% of the time (85% at 40+).
- Keeping near-duplicates in one fold changes RMSE by 0.007: no memorising.
- **Do better photos get adopted faster?** Yes, on the *separate* adoption dataset (Spearman −0.25 with the speed
  class), even within the same rescuer (−0.22, CI −0.26 to −0.18). 42% of pets in the lowest appeal fifth wait over
  100 days, against 13% in the highest. 1,646 Pawpularity photos reappear in the adoption data; retrained without
  them, Spearman is still −0.23.
- **The browser matches Python:** On 96 photos, scores agree within 5.4×10⁻⁵ and no risk label changes.

**M4 Suggested amounts.** A Thompson-sampling bandit picks the gift amounts shown. On simulated donors across 20
response curves it earned 93% of the best possible revenue at 3,000 impressions, against 85% for random asks. It beat
random in 18 of 20 curves; its worst case (85%) is far above fixed asks (44–50%). Prior weights move it under 1 point.
A live 10% random holdout (0.8% revenue cost in simulation) measures real lift; none is claimed.

## 2. Impact & Viability: who pays, and how money reaches rescuers

- **Donors** give once or sponsor a bowl at RM 10/month for one named pet (Kogut & Ritov 2005) with a costed goal. A
  sponsor pool matches gifts 1:1 up to RM 50 (larger ratios raise no more: Karlan & List 2007). After adoption, a
  sponsorship moves to the next overlooked pet.
- **Sponsors** (pet-food brands, vet clinics) fund matches and **mission bounties**: anyone shares a pet
  card, and the sponsor pays the pet's rescuer RM 0.20 per verified human visit, never the sharer. A 10% platform fee
  is invoiced on top, so pets receive the full amount.
- **Pet owners** rank photos in **Pawtrait Studio** and unlock a watermark-free share card, pay what you want
  (suggested RM 5): half to the most overlooked pet, half to PetFinder.my.
- **PetFinder.my** earns an optional checkout tip, half of Studio and the sponsor fee.

**Reaching rescuers.** Rescuers pass a 4-item check (good standing, identity, same-name payout account, spending
reports). Money is held 7 days against fraud, then paid; a public statement shows every ringgit as held, releasable
or paid. Three simultaneous payout runs paid each rescuer exactly once.

**Simulated:** Stripe test-mode payments, ledger-only payouts and rescuer checks. Everything else is real.

**Bot safeguards (M3 Abuse Shield).** Gradient boosting on 60,730 sessions, with features our server can log:

| | PR-AUC | Recall at 1% false positives |
|---|---|---|
| User-agent and rate rules | 0.214 | 2% |
| **Model** | **0.878** | **57%** |
| Model, landing-page-sized sessions | 0.931 | 79% |
| Model, sessions that never requested robots.txt | 0.808 | 46% |

The dataset calls every robots.txt request a robot, so the last row drops those easy cases. Trained on earlier
weeks and tested on later ones, PR-AUC is 0.860.

Red team on our landing page: all 5 human patterns passed and 6 of 7 scripted bots were stopped, mostly by
page-fetch rules (the model alone stopped 1). A headless browser on up to 3 links can pass; caps, the hold and
rescuer-only bounties limit it. Vercel BotID guards checkout, sharing and sign-up.

## 3. Functionality & User Experience

All live, on fresh inputs:

1. **Overlooked feed:** pets ranked by long-stay risk, not popularity, each with a care goal (food to day 100, then
   30 days at a time).
2. **Preview a listing:** type a new pet and add any photo; the wait, goal and study-backed tips update as you type.
3. **Pawtrait Studio:** your photos are scored on your device and never uploaded.
4. **Give, Missions, Rescuers:** the whole money loop.

Handled: no photo, slow phones (about 7 s per photo), stale cached files, repeated payment webhooks. **16 test suites
on a separate test database** cover parity, payments, payouts, missions and the red team; CI runs lint, typecheck and build.

## 4. Operating Cost & Margin

Costs are measured on the production build; prices are cited in `tools/prices.json`.

- RM 164 a month fixed, plus RM 3.79 per 1,000 active users.
- Base case: 0.4% of users give RM 20 a month, a quarter of the nonprofit benchmark (1.6%). Tips are 3.88% of gifts,
  measured under a 10% default (Altmann et al.).

| Active users / month | Infrastructure | Per 1,000 users | To pets | PetFinder.my margin |
|---|---|---|---|---|
| 1,000 | RM 165 | RM 164.64 | RM 255 | −RM 122 |
| 10,000 | RM 166 | RM 16.62 | RM 2,550 | +RM 265 |
| 100,000 | RM 1,188 | RM 11.88 | RM 25,500 | +RM 3,123 |

- At 10,000 users each ringgit of infrastructure moves 15 to pets (10 if only 0.16% give, 44 at the benchmark).
- From 10,000 users, PetFinder.my's share covers the servers even with no donations.
- A 1,000-user pilot loses about RM 122 a month.
- Card fees grow fastest: Stripe keeps RM 1.30 of a RM 10 gift, so RM 10 is the smallest suggestion.

## Limits

- The models find patterns, not causes. The risk score orders the feed; it must never decide which pets get care.
- No public data rates several photos of one pet, so ranking one pet's photos is untested.
- The bot logs date from 2018, so the model is one layer, never the only gate.
- Giving rates come from public benchmarks; calibration and bandit lift are re-checked live.

Code: MIT. Documentation: CC BY 4.0.
