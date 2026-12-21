# Experiment log
Every number that reaches the writeup must appear here first, with its script and date.

## 2026-12-16: M3 Abuse Shield v1 (SUPERSEDED by v2 below; notebooks/m3_abuse_shield_v1.py)
Superseded because its 27 features are the dataset's own, whose definitions are unpublished: we could not compute
them on our server, so the numbers below do not describe anything we can deploy.
Data: Zenodo 3477932 simple_features.csv, 67,352 sessions, 20.0% robots. 5-fold stratified CV, LightGBM.

| Variant | Subset | PR-AUC | ROC-AUC | Recall @1% FPR |
|---|---|---|---|---|
| Prior (random) | all | 0.200 | – | – |
| Rule baseline (burst/no-assets/HEAD/4xx/speed) | all | 0.324 | – | 0.014 |
| GBM, 27 features | all | 0.958 | 0.988 | 0.761 |
| GBM robust (no SF_REFERRER) | all | **0.951** | 0.986 | 0.734 |
| Rule baseline | ≥5 requests (5.5% robots) | 0.054 | – | 0.002 |
| GBM, 27 features | ≥5 requests | 0.988 | 0.997 | 0.983 |
| GBM robust (no SF_REFERRER) | ≥5 requests | **0.984** | 0.996 | 0.973 |

**Leakage audit (labeling method undocumented, paper paywalled):**
- Best single feature: SF_REFERRER, AUC 0.89.
- Depth-1/2/3 trees reach PR-AUC 0.56 / 0.68 / 0.78, against GBM 0.958, so the labels are not simple threshold rules on these features.
- SF_REFERRER carries 63% of the gain. It is forgeable, so the deployed model drops it, which costs −0.007 PR-AUC.

**Open:**
- Map each feature to what our serverless log can compute; drop any we can't reproduce.
- Run a live red team against the deployed demo.

## 2026-12-16: Preprocessing parity (src/fullbowl/embed.py)
Exact area-average resize: mean preserved exactly. Against PIL antialiased bilinear on a smooth image: mean absolute difference 0.27 grey levels, max < 1. This algorithm gets ported verbatim to JS.

## 2026-12-16: Adoption data EDA (train.csv, 14,993 pets, 5,595 rescuers)
- AdoptionSpeed shares: 0: 2.7%, 1: 20.6%, 2: 26.9%, 3: 21.7%, 4 (not adopted after 100 days): 28.0%.
- The test set shares **0%** of its rescuers with train. The original competition split by rescuer, so we use StratifiedGroupKFold by RescuerID.
- Long-stay rate: dogs 29.7%, cats 26.0%. Black (Color1=1) 28.1%, the same as the average, so there is no black-coat penalty in this data.
- Long-stay rate by age: ≤3 mo 18.5%, 4–12 mo 38.1%, 13–36 mo 42.8%, >36 mo 34.0%.
- **Confounding trap:** sterilised pets have a 41.6% long-stay rate vs 21.4% unsterilised, almost certainly because sterilised pets are older.
  - Decision: no medical "what-if" tips in the product. Sterilisation and vaccines are framed as *costs to fund*, never as adoption levers.
- Missing photos: 2.3%. Fee > 0: 15.5%.

## 2026-12-16: Embedding throughput (CPU, 12 threads, batch 32)
DINOv2-s q4 5.2 img/s · DINOv2-s int8 7.5 · CLIP B/32 q4 9.5 · CLIP B/32 int8 13.8. The int8 models are faster than q4 on CPU.

## 2026-12-16: M2 appeal bake-off (notebooks/m2_appeal.py), 9,912 Pawpularity photos, 5-fold CV (stratified by decile)
Browser-parity preprocessing (src/fullbowl/embed.py), same ONNX files the browser runs.

| Model | Download | RMSE | Spearman | Pairwise acc (Δtrue ≥ 10) |
|---|---|---|---|---|
| Mean baseline | – | 20.59 | – | 0.50 by definition |
| 12 metadata flags + ridge | – | 20.59 | 0.019 | 0.49 |
| CLIP B/32 int8 + ridge | 85 MB | 18.06 | 0.435 | 0.704 |
| CLIP B/32 int8 + SVR | 85 MB | 18.24 | 0.453 | 0.711 |
| DINOv2-s dynamic int8 + ridge (superseded) | 23 MB | 17.81 | 0.471 | 0.719 |
| DINOv2-s dynamic int8 + SVR | 23 MB | 17.93 | 0.486 | 0.725 |
| **DINOv2-s weight-only int8 + ridge (deployed)** | **24 MB** | **17.79** | **0.472** | **0.719** |
| DINOv2-s weight-only int8 + SVR | 24 MB | 17.92 | 0.486 | 0.728 |

- Pairwise accuracy recomputed with the tie fix (tie = 0.5): the 12-flag baseline is 0.508 (chance); the embedding rows are unchanged (no ties).
- Decision: DINOv2-small + ridge. It is best or tied on every metric, 3.6× smaller than CLIP, and a ridge head is a single dot product.
- Deployed backbone is the weight-only int8 model (tools/make_weight_only_int8.py): MatMul weights stored int8 per column, dequantized in-graph, all arithmetic float32. Same accuracy as dynamic int8, closer to fp32 (embedding cosine 0.9991 vs 0.9865), and it gives browser = Python parity (see the browser-parity entry). Rebuilt end to end by tools/run_pipeline.sh.
- Context: the 2021 Kaggle winners reached RMSE ≈ 16.8 with GPU ensembles; we reach 17.8 with a 23 MB on-device model.

## 2026-12-16: M1 Need Engine ladder (notebooks/m1_need_engine.py), StratifiedGroupKFold(5) by RescuerID, one split (seed 42)
Early stopping uses a 15% grouped holdout of TRAINING rescuers (an earlier run stopped on the validation fold; fixed).
The ladder follows the deployed path; optional inputs are added ON TOP of the deployed model. Single-split QWK moves
by about ±0.01, so decisions use the 3-seed comparison below.

| Model | QWK | Long-stay AUC | Long-stay Brier |
|---|---|---|---|
| Majority class | 0.000 | – | – |
| Linear (multinomial logistic, listing fields) | 0.265 | 0.667 | – |
| LGBM, listing fields (19 raw + 3 derived) | 0.347 | 0.745 | 0.170 |
| + photo embedding | 0.410 | 0.763 | 0.165 |
| **+ M2 appeal score (deployed)** | **0.409** | **0.770** | **0.163** |
| ablation: deployed + description text | 0.418 | 0.770 | 0.163 |
| ablation: deployed + paid Google NLP sentiment | 0.419 | 0.770 | 0.164 |

## 2026-12-16: M2b cross-dataset validity (notebooks/m2b_external_validity.py, m2c_confound_check.py)
The appeal head (DINOv2-s weight-only int8 + ridge) was fit ONLY on Pawpularity, then applied to the first photo of 14,652 adoption-dataset pets (a different dataset; the model never saw adoption outcomes).

| Appeal quintile | n | Not adopted after 100 days | Mean AdoptionSpeed |
|---|---|---|---|
| Q1 (low) | 2,931 | **42.0%** | 2.90 |
| Q2 | 2,930 | 33.0% | 2.66 |
| Q3 | 2,930 | 27.8% | 2.54 |
| Q4 | 2,930 | 20.0% | 2.32 |
| Q5 (high) | 2,931 | **13.2%** | 2.09 |

Spearman of appeal vs speed: −0.246 overall (dogs −0.334, cats −0.266).

**Confound checks:**
- **Age:** ρ(appeal, age) = −0.09. The effect holds within every type × age stratum (ρ −0.21 to −0.47). Long-stay rate Q1 vs Q5 within strata:
  - cats ≤3 months: 22% vs 10%
  - dogs 13–36 months: 68% vs 13%
  - dogs >36 months: 62% vs 12%
- **Incremental value:** long-stay AUC with logistic regression on type + age + photo count, rescuer-grouped 5-fold: 0.666 → **0.725 with appeal (+0.059)**.
- **Rescuer:** within the same rescuer, type and age band (5,078 pets, 190 rescuers with ≥10 listings, cells ≥5): ρ = **−0.223**, rescuer-bootstrap 95% CI [−0.260, −0.185]. It is not a "good rescuers take good photos" artifact.
- **Limit (state in writeup):** this is observational. The score rates the pet and the photo together. It supports "low-appeal listings are at risk, so prioritise them" (Need Engine, Overlooked feed). It does NOT prove a better photo of the same pet causes faster adoption. Pawtrait Studio is framed as a hypothesis with a measurement plan.

## 2026-12-16: M1 deployed feature set (3 fold seeds × rescuer-grouped 5-fold)
| Variant | QWK mean ± std | Long-stay AUC | Brier |
|---|---|---|---|
| Listing fields only | 0.361 ± 0.015 | 0.746 ± 0.002 | 0.170 |
| **+ photo + appeal (deployed)** | **0.417 ± 0.007** | **0.771 ± 0.002** | **0.163** |
| deployed + description text | 0.422 ± 0.003 | 0.772 ± 0.002 | 0.163 |
| deployed + paid Google sentiment | 0.422 ± 0.004 | 0.772 ± 0.002 | 0.163 |
| deployed + rescuer listing count (REJECTED) | 0.434 ± 0.002 | 0.792 ± 0.002 | 0.157 |

- Photos and appeal add +0.055 QWK and +0.025 AUC.
- Text and paid sentiment each add +0.005 QWK, under twice the fold-split spread: noise. No text model ships, and no paid API is needed.
- **Rescuer listing count rejected (leakage).** It counts the rescuer's listings over the whole dataset period, including listings made AFTER the pet being scored. It is worth +0.017 QWK / +0.021 AUC, which inflates validation, and it would skew live predictions: a new rescuer enters 1 while training saw each rescuer's eventual total. Removed from the model and the List-a-pet form. Earlier entries in this log that included it (QWK 0.432–0.434) are superseded.
- Final model (notebooks/m1_final.py): 120 trees fit on all 14,993 training pets. The photo head is folded into one 768-d dot product with weights rounded to 7 decimals, and the saved test predictions use exactly those shipped weights.
- Exported JSON reproduces LightGBM exactly on all 3,972 test pets (max abs diff 0.0). need_engine.json is 1.2 MB raw. Reruns are deterministic (byte-identical export).
- Demo catalogue (tools/build_demo_pets.py): 96 held-out test pets, 57/28/11 by risk band (≥0.45 / 0.25–0.45 / <0.25). Pets with paid donations or sponsorships are always kept; db/seed_pets.mjs unlists pets that leave the catalogue (checkout and rollovers skip them) and refuses to drop a pet with ledger activity. Contact details are scrubbed. Goals round UP to RM10.

## 2026-12-16: Browser parity, weight-only int8 (web/tests/onnx_parity.test.ts, in npm test)
onnxruntime-web 1.31.1 WASM (the kernels the browser runs, executed in Node) vs Python onnxruntime CPU, same ONNX file, same
preprocessed tensors of the 96 demo photos, end to end through the appeal head, photo head and Need Engine:

| Stage | Max abs difference |
|---|---|
| Embedding (values up to ~8.5) | 3.4e-5 |
| Appeal score | 5.4e-5 |
| **Long-stay probability** | **1.1e-14 pp** |
| Risk labels changed | **0 / 96** |

- Preprocessing parity (EXIF, crop, area resize, normalize) was checked in Chrome: identical tensors.
- The test fails if any label changes or long-stay differs by ≥0.1 pp. Results are written to artifacts/browser_parity.json and shown on /models.

### Superseded: browser parity with dynamic int8 (kept for the record)
Python onnxruntime CPU vs onnxruntime-web WASM (Chrome), same files, same ONNX:

| Stage | Result |
|---|---|
| Preprocessing (EXIF, crop, area resize, normalize) | identical tensors (sum −27555.94 on both) |
| LightGBM Need Engine via TS evaluator, same inputs | exact on 94/94 |
| Appeal score (0–100 scale) | r = 0.994; mean abs diff 0.94, max 2.85 |
| Need photo head | mean abs diff 0.069, max 0.26 |
| **Long-stay probability, end to end** | **mean 1.4 pp; p95 5.8 pp; max 7.9 pp** |
| Risk label changed | 4/94 (3 of them within 3 pp of a label threshold) |

- Cause: the int8 DINOv2 kernels differ between x86 CPU (MLAS) and WASM. Disabling ORT graph optimizations does not remove it.
- Resolved by the weight-only int8 model above (all arithmetic float32, so both runtimes compute the same thing).
- On-device latency: ~1.0–1.8 s per photo in Chrome on this laptop (WASM, single thread), after a 23 MB one-time model download.

## 2026-12-16: M4 ask policy, offline policy simulation (notebooks/m4_bandit_sim.py), SYNTHETIC donors
Policy (live in web/api/_lib/askBandit.ts, run unchanged in the simulation): Thompson sampling on revenue per
impression. Conversion ~ Beta(1+conv, 1+imp−conv) × mean gift shrunk toward the arm's middle amount (3 pseudo-gifts).
Arms: RM 10/20/50 vs RM 20/50/100. Impressions are counted once per (visitor, pet) by api/ask.ts; the arm a gift is
credited to is read server-side, never from the browser.

Grid: base conversion 2% / 5% × high-arm conversion ratio 0.3 / 0.45 / 0.6 / 0.8 / 1.0 × button-choice profile
("same", or "shy" = donors retreat to the lowest button under high asks, a misspecification of the prior) = 20
scenarios; 400 runs each; seed 20261216. The low arm is truly better in 6 of 20.

Revenue as a share of the oracle (always the truly better arm), mean (worst) over the 20 scenarios:

| Impressions | Thompson (deployed) | Uniform 50/50 | Always low | Always high | Thompson > uniform |
|---|---|---|---|---|---|
| 300 | 0.875 (0.746) | 0.852 (0.729) | 0.809 (0.440) | 0.895 (0.522) | 11/20 |
| 1,000 | 0.906 (0.761) | 0.850 (0.720) | 0.806 (0.439) | 0.895 (0.499) | 15/20 |
| 3,000 | **0.934 (0.847)** | 0.850 (0.717) | 0.806 (0.442) | 0.892 (0.497) | 18/20 |

Reading: the bandit's value is robustness. A fixed high ask wins on average in this grid but loses half the revenue
when high asks deter donors. At 300 impressions (≈6–15 gifts) there is too little data to learn: barely better than
A/B. Not evidence of real-world lift, which needs a live test.

TS twin check (web/tests/ask_bandit.test.ts, in npm test): Beta sampler moments; arm-choice probabilities match the
Python policy in 5 statistic states within Monte Carlo error.

## 2026-12-16: M3 Abuse Shield v2 (notebooks/m3_abuse_shield.py), raw logs, our own features
Data: Zenodo 3477932 public_v2.json (4,091,155 requests, 2018-02-28..03-31; MD5 matches the record) and the
labelled sessions (simple_features.csv). Sessions rebuilt as IP + user agent with a 30-minute gap: 75,050.
Labels recovered by an exact (requests, duration, bytes) fingerprint; fingerprints whose labelled sessions
disagree are dropped. Matched 60,862 = 90.4% of the 67,352 labelled sessions (robots 16.2% vs 20.0% among all
labelled: the unmatched remainder is robot-heavy, so the matched set under-represents robots somewhat).
Features: src/fullbowl/session_features.py, a twin of web/api/_lib/sessionFeatures.ts. Parity on 400 real sessions
(24,246 requests): features max rel diff 6.7e-15, score max diff 1.4e-17 (web/tests/session_parity.test.ts).
Validation: StratifiedGroupKFold(5) by IP (25,812 IPs), LightGBM 300 trees.

**Spec 1 (all requests) → transfer failure.** Out-of-fold on the training site: PR-AUC 0.901, landing-like
(3–30 requests) 0.949. On our landing page it passed every scripted pattern (HTML-only + beacon 0.000, 40-link
farm 0.116). Cause: the site's API calls (/AJAX/, /api/) are made by its own JavaScript, so "calls the API" meant
"human"; on FullBowl the only API call is the beacon, which any script can send. Log: data/logs/m3_spec1_with_api.log.

**Spec 2 (deployed): page and asset requests only**, 21 features; 132 API-only sessions dropped (68% robots).

| Model | Sessions | PR-AUC | ROC-AUC | Recall @1% FPR |
|---|---|---|---|---|
| Rule baseline (burst/no-images/HEAD/4xx/speed) | all (60,730; 16.1% robots) | 0.214 | – | 0.021 |
| GBM spec 2 | all | **0.878** | 0.974 | 0.572 |
| Rule baseline | 3–30 requests (22,465; 10.4%) | 0.098 | – | 0.004 |
| GBM spec 2 | 3–30 requests | **0.931** | 0.989 | 0.794 |
| GBM spec 2 | ≥5 requests (43,493; 5.6%) | 0.979 | 0.997 | 0.966 |

Spec 1 → 2 costs −0.023 PR-AUC overall, −0.017 on landing-like sessions. Deployed threshold 0.630: 1.1% of
human sessions flagged out of fold, 58.9% of robot sessions caught.
Leakage audit: best single feature assets_per_html AUC 0.895; depth-1/2/3 trees PR-AUC 0.46 / 0.61 / 0.66 vs 0.878.

**Red team on our landing page (web/tests/shield_redteam.test.ts → artifacts/shield_redteam.json).** Two layers:
landing-page rules (the card's page, stylesheet, script and photo must be fetched; ≤3 share links per session),
then the model. 5/5 human patterns pass (slow network, 40-minute background tab, reload, 3 links). 6/7 scripted
patterns stopped, all by the rules; the model alone would stop 1/7. Residual: a real headless browser on ≤3 links
passes; it is limited by caps (5 credited visits per visitor and 50 per link per day), the 7-day hold, and the
fact that bounties go to the pet's rescuer, never to the sharer.
Conclusion: on a 4-request landing page, explicit rules carry the defence; the learned model is a generic second
layer. End-to-end through the real handlers and database: web/tests/missions.test.ts.

## 2026-12-17: M1 calibration, ranking and error analysis (notebooks/m1_calibration_errors.py → artifacts/m1_calibration_errors.json)
Out-of-fold long-stay probabilities of the deployed variant (seed-42 rescuer-grouped folds), 95% CIs from 300
rescuer-level bootstrap resamples.
- Calibration: ECE **0.0102** (CI 0.0091–0.024), MCE 0.027, slope 1.048, intercept −0.001; AUC 0.7695 (0.758–0.783);
  Brier 0.1632. Reliability by decile in the artifact; figure docs/figures/m1_reliability.png.
- Recalibration, cross-fitted (each fold calibrated on the other four): isotonic ECE 0.006, Platt 0.0095. The CI of
  the isotonic improvement is [−0.0059, 0.0073] and includes 0, so by the rule set before running it, **the model
  ships uncalibrated**.
- Per-class ECE (AdoptionSpeed 0–4): 0.0055 / 0.0123 / 0.0225 / 0.0234 / 0.0102. Expected stay (the care-goal input):
  predicted 61.7 vs observed 61.0 days on average, binned MAE 1.63 days, Spearman 0.438.
- Ranking as the Overlooked feed uses it: top 5/10/20/30% precision 0.735/0.678/0.604/0.535, lift 2.62/2.42/2.16/1.91.
- 28 slices. Weakest AUC: no photo 0.656 (n=341), Perak 0.696, 4–12 months 0.718, 0–3 months 0.731. Largest calibration
  gaps: other states +0.050, Johor −0.047, minor injury +0.036. Best: descriptions over 150 words, 0.815.

## 2026-12-17: M2 near-duplicates and error analysis (notebooks/m2_dedup_errors.py → artifacts/m2_dedup_errors.json)
- 37 near-duplicate pairs (embedding cosine ≥ 0.95): 74 photos, 0.7% of 9,912.
- Duplicate-grouped CV: RMSE 17.781 vs 17.788 published; Spearman 0.4729; pairwise 0.7177. Results do not rely on
  remembered photos.
- Strong regression to the mean: true 1–20 predicted +20.9 too high, true 61–100 predicted 30.5 too low. Studio shows
  ranks and percentiles, never the raw score.
- Pairwise accuracy by true-score gap: ≥1 0.669, ≥10 0.722, ≥20 0.766, ≥30 0.814, ≥40 0.852.
- Weakest metadata flags: Group 0.699, Human 0.700, Occlusion 0.707.
- Limit: no public data has several rated photos of the same pet, so ranking photos of one pet is untested.

## 2026-12-17: M4 prior-weight sensitivity (notebooks/m4_sensitivity.py → artifacts/m4_sensitivity.json), SYNTHETIC donors
Prior weight 0/1/3/10/30 (deployed 3): mean share of oracle revenue 0.906–0.912 at 1,000 impressions and 0.935–0.940
at 3,000; worst case 0.752–0.825 and 0.815–0.864. The result does not hinge on the prior.
Fix found by the Kaggle reproduction run: with weight 0, an arm with no gifts had a 0/0 gift estimate, and the NaN made
argmax always pick it. It now falls back to the prior amount; only the weight-0 rows changed (deployed weight 3 is
identical, checked).

## 2026-12-17: Rescuer payouts and edge cases (web/tests/rescuers.test.ts, edge_server.test.ts, client_edge.test.ts)
- Payout runs pay each released item once: three concurrent runs produce exactly one payout per rescuer; a re-run
  pays nothing; held items, unverified and suspended rescuers are excluded; late verification releases what waited.
- The adoption prediction works without the photo model; offline, server-error and no-WebAssembly cases are
  explained and retried; checkout, share and settlement refuse or handle missing, adopted and unlisted pets and
  empty or inactive sponsor pools.

## 2026-12-17: End-to-end reproduction (notebooks/kaggle/fullbowl_kaggle.py, the public Kaggle notebook)
Fresh clone of commit 455a591, competition data and verified Zenodo files only, CPU (12 threads). All 12 steps ran
in 2 h 2 min (photo embedding 1 h 30 min of it; the notebook uses the GPU when Kaggle provides one). Every checked
number matched the published artifact exactly (difference 0.0000): M2 RMSE 17.788 and Spearman 0.4715, duplicate-
grouped RMSE 17.781, M2b ρ −0.2458, M1 QWK 0.4168, long-stay AUC 0.7713 and ECE 0.0102, M3 PR-AUC 0.8783, M4 0.9344.

## 2026-12-17: Speed on emulated phones (web/scripts/measure_mobile.mjs → artifacts/mobile_latency.json)
Production build (vite preview), headless Chrome, cold cache, CPU slowed with Chrome's throttling. Network not
throttled; download times computed from the measured brotli sizes.

| Device | Feed shows pets | LCP | Adoption model ready | First photo (local, incl. compile) | Each further photo |
|---|---|---|---|---|---|
| Laptop (1×) | 0.6 s | 0.8 s | 0.7 s | 8.2 s | 1.7 s |
| Phone (4× CPU) | 3.8 s | 1.7 s | 2.0 s | 21.2 s | 6.8 s |
| Slow phone (6× CPU) | 6.0 s | 3.3 s | 2.7 s | 32.5 s | 9.2 s |

Photo model download: 21 s at 10 Mbit/s, 2.2 min at 1.6 Mbit/s. Consequences, shipped and tested
(tests/client_edge.test.ts): the notice before download states 26 MB and 2 s / 7 s per photo (tied to this artifact);
Studio's framing search now tries as many crops as fit in 20 s on the device (most promising first, minimum 4).
On the 4× phone it tried 4 crops in 22.4 s (was 12 crops, about 80 s); on the laptop 10 in 10.3 s.
Not done: multi-threaded WebAssembly needs full cross-origin isolation, which would break the Studio checkout
opened in a new tab, and CPU throttling may not slow worker threads, so a threaded speedup could not be measured
honestly here.

## 2026-12-21: Checks suggested by the statistics literature (gap analysis of the methods against 60+ papers)
Every result below is produced by the pipeline and lands in artifacts/; the writeup and models page read them.
- **M1, which differences are real** (notebooks/m1_significance.py → artifacts/m1_significance.json). 3 seeds × 5
  rescuer-grouped folds = 15 paired folds, Nadeau & Bengio corrected resampled t-test vs the deployed model
  (recommended for this data size by Schulz-Kümpel et al. 2024). Photo features: +0.055 QWK (95% CI +0.024 to
  +0.087, p = 0.002). Text +0.006 (p = 0.54); ordinal +0.004 (p = 0.77); regression +0.003 (p = 0.75, AUC −0.009,
  p = 0.007); breed by frequency +0.004 (p = 0.77). Nothing replaces the deployed model. A single-seed run had shown
  ordinal + breed frequency at +0.015 QWK; over 3 seeds +0.007 (p = 0.50): seed 42 is the deployed model's weakest
  split. The naive t-test would have called breed-by-frequency significant on AUC (p = 0.011; corrected 0.20).
  Ordinal models give worse log loss (1.381 vs 1.344). RPS 0.141 vs 0.164 for the class prior.
- **M1 calibration vs noise** (m1_calibration_errors.py, section 1b). Outcomes drawn from the model's own
  probabilities give ECE 0.0082 on average (95th percentile 0.0116); ours is 0.0102, p = 0.148. Debiased ECE 0.0063,
  ECE-sweep 0.0102 (15 bins).
- **Care goal tail.** With 150 days assumed for "not adopted by day 100", that class supplied 70% of expected days
  (87% for pets with P(long stay) ≥ 0.45), a value no data can check. Changed: class 4 counts as 100 days, and the
  daily job adds 30 days of food to a still-waiting pet's goal at day 100, 130, ... (api/cron.ts, tested in
  tests/maintenance.test.ts). Demo median goal RM 575 → RM 460; mean expected stay 85.9 → 62.6 days.
- **M2d photos in both datasets** (notebooks/m2d_overlap_check.py). 1,646 Pawpularity photos match 1,661 adoption
  pets (cosine ≥ 0.95); 43% of those pets are long stays vs 25%. Head retrained without them, unmatched pets:
  ρ −0.233 (shipped head −0.246 on all); long-stay share by appeal quintile 39 / 30 / 25 / 19 / 12%.
- **M3 robots.txt and time order** (m3_abuse_shield.py). 2,113 sessions requested robots.txt, all labelled robot
  (the dataset's labelling rule), 22% of robots. Without them: PR-AUC 0.808, recall 46% at 1% FPR. Trained on
  earlier weeks, tested on later: PR-AUC 0.860 (random folds on the same sessions 0.871). Threshold from the training
  weeks flags 0.8–0.9% of later humans after 2.5+ weeks of training data, 1.9–2.3% after 1–1.5 weeks. Deployed model
  file unchanged (byte-identical re-export).
- **Tip share** (tools/cost_model.py): 5% assumed → 3.88%, the average add-on at a 10% default in Altmann et al.
  (IZA DP 8680).

## 2026-12-21: The last five gaps from the literature review (live checks, RPS, giving-design evidence, listing tips)
- **M4 holdout and propensity logging** (web/api/_lib/askBandit.ts, api/ask.ts). 10% of new (visitor, pet) pairs
  get a uniformly random arm; each impression stores its policy and the mixed policy's probability of the arm shown
  (Thompson probability from 400 posterior draws), so real lift is a plain holdout comparison and later policies
  can be scored offline by inverse propensity weighting (Li et al. 2011). Checkout carries the policy into the
  ledger row and the Stripe metadata; the webhook rebuild keeps it and drops forged values. Simulated price
  (notebooks/m4_bandit_sim.py, own random stream so earlier numbers are unchanged): 0.5% / 0.4% / 0.8% of revenue at
  300 / 1,000 / 3,000 impressions. Tests: ask_bandit (holdout share; mean IPS weight per arm within 0.02 of 1) and
  live_checks (database, end to end).
- **M1 ranked probability score with the corrected test** (m1_significance.py, now per fold). Deployed RPS 0.1412 vs
  0.1643 for the training folds' class mix: 14.1% skill (lowest fold 12.5%), gain 0.0231 (95% CI 0.0211 to 0.0251),
  p < 0.001 over 15 paired folds. Without photo features RPS is worse by 0.0047 (p < 0.001); text, ordinal and
  breed-by-frequency do not change it (p 0.23 to 0.73). All earlier QWK/AUC numbers and tests are byte-identical.
- **Calibration on real outcomes** (schema: pets.listed_long_stay, frozen at first listing). /api/ledger reports
  predicted vs observed long-stay share for pets listed 100+ days ago (unlisted, never-adopted pets excluded as
  unknown); the dashboard shows it and the date of the first check. Action rule on /models ("Monitoring after
  launch"): act once 200 waited and 200 did not (Van Calster et al. 2019) and the gap's 95% CI excludes zero; update
  the intercept first.
- **Evidence behind the giving design** on /models: one identified pet (Kogut & Ritov 2005), 1:1 match (Karlan &
  List 2007: +22% response, +19% revenue per letter, 2:1 and 3:1 no better), 10% default tip (Altmann et al. 2014:
  higher add-on defaults raise platform income; gift defaults leave totals unchanged).
- **Listing tips** (src/lib/listingTips.ts, List a pet and Studio): third-person descriptions (Rix et al. 2021),
  kennel photos are fine (Nakamura et al. 2020), plain temperament words (Nakamura et al. 2019), photos (our data).
  The voice tip flags a first-person description as it is typed. Test: listing_tips.


## 2026-12-21: Kaggle rerun with the newest packages missed one number; the notebook now installs the pinned ones
- The Kaggle notebook installed the newest packages, not requirements.txt. 12 of 13 checks matched, but the long-stay
  ECE came out 0.0194 against the published 0.0102 (tolerance 0.003). On Kaggle it was a real shift, not noise:
  calibration slope 1.13, and the test against perfect calibration had p < 0.002 (published: p = 0.148). Even the
  tabular logistic baseline moved (QWK 0.2649 published, 0.2559 there), and it uses neither LightGBM nor photos, so
  the cause is the data and fitting libraries, not the GPU embedding (the M2 numbers matched to 4 decimals).
- A local rerun of m1_need_engine.py with the pinned versions gave the published ladder exactly, and an out-of-fold
  probability file byte-identical to the one behind the published calibration. The published numbers stand.
- Fixes: requirements.txt now also pins pandas 3.1.2 and matplotlib 3.11.2 (both were used, neither was pinned); the
  notebook installs requirements.txt (onnxruntime-gpu of the same version on GPU) and prints the versions it ran with.
  Tolerances are unchanged.
- Result: with the pinned versions the Kaggle run (GPU T4, Python 3.13) passes all 14 checks: ECE 0.0101 (published
  0.0102), QWK 0.4194 (0.4168), RPS skill 0.1407 (0.1406); M2, M3 and M4 identical to 4 decimals. A last cell deletes
  every git-ignored file (embeddings, per-pet predictions, downloaded logs and weights) from the notebook's output,
  so the public notebook redistributes no competition data.
