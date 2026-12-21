# FullBowl

Steady funding for overlooked rescue pets, built for the PetFinder.my **AI Fur Good** hackathon on Kaggle.
Every model is trained on real outcomes (adoption speed, photo engagement, labelled bot traffic), and the heavy
model runs in the visitor's browser, so the site costs close to nothing to keep online.

**Live demo:** https://fullbowl-xi.vercel.app (payments are Stripe **test mode**: no real money moves)
**Demo video (2:37):** https://www.youtube.com/watch?v=ORACaO9B_6g

## What is in it

| Part | What it does | Where |
|---|---|---|
| M1 Need Engine | Predicts how long a pet is likely to wait and turns it into a transparent care-cost goal | `notebooks/m1_*.py`, `src/fullbowl/care_cost.py`, `web/src/lib/gbm.ts` |
| M2 Photo appeal | DINOv2-small (int8 ONNX) + a small head; scores photos on the device, picks the cover and crop | `notebooks/m2*.py`, `tools/export_appeal_head.py`, `web/src/lib/models.ts` |
| Pawtrait Studio | Share card from your own photos (never uploaded); pay-what-you-want unlock split 50/50 between an overlooked pet and PetFinder.my | `web/src/pages/Studio.tsx`, `web/api/checkout.ts` |
| Missions | Personal share links and QR cards; verified human visits unlock sponsor bounties | `web/src/pages/Missions.tsx`, `web/api/share.ts`, `web/api/v.ts` |
| M3 Abuse Shield | Rules + a model trained on real labelled bot sessions decide which visits count | `notebooks/m3_abuse_shield.py`, `web/api/_lib/abuseShield.ts` |
| M4 Ask policy | Thompson sampling over suggested donation amounts (the simulation is synthetic and labelled so) | `notebooks/m4_bandit_sim.py`, `web/api/ask.ts` |
| Ledger | Stripe Checkout (test mode), signed idempotent webhook, Neon Postgres ledger | `web/api/stripe-webhook.ts`, `web/api/_lib/settle.ts`, `web/db/schema.sql` |
| Rescuers and payouts | Rescuers opt in; staff verify a 4-item checklist; a 7-day hold, then payout runs that pay each item once (simulated); public statement and CSV | `web/api/rescuers.ts`, `web/api/payouts.ts`, `web/api/_lib/payouts.ts`, `web/src/pages/Rescuers.tsx` |
| Sponsor revenue | Brand pools fund matches and bounties from separate budgets; a platform fee is invoiced on top, so pets keep the full match | `web/api/ledger.ts`, `web/src/pages/Dashboard.tsx` |

Every reported number, with its script and date, is in [`docs/EXPERIMENT_LOG.md`](docs/EXPERIMENT_LOG.md);
the machine-readable results are in `artifacts/`.

## Run the web app

```bash
cd web
npm install
npm run dev        # http://localhost:5173 (serves web/api/* too)
npm test           # 11 suites: parity, ONNX, bandit, red team, ledger, abuse v2, maintenance, resilience
```

`web/.env.local` needs `DATABASE_URL`, `STRIPE_SECRET_KEY` (a `sk_test_` key), `HASH_SALT` and `SHELTER_DEMO_KEY`.
Production also needs `STRIPE_WEBHOOK_SECRET` and `CRON_SECRET` (daily maintenance job, `api/cron.ts`).
Create the tables with `node --env-file=.env.local db/migrate.mjs`.

### Tests

The ledger tests write to Postgres, so they use a **separate database**. `web/.env.test.local` holds the same
variables as `.env.local`, with `DATABASE_URL` pointing at a database whose name ends in `_test`. `tests/_testdb.ts`
refuses to run against anything else. Set up that database once with
`node --env-file=.env.test.local db/migrate.mjs && node --env-file=.env.test.local db/seed_pets.mjs`.

CI (`.github/workflows/ci.yml`) runs lint, the typecheck, the build and the tests whose fixtures can be published.
The fixtures are in `web/tests/fixtures/`. The parity tests need fixtures derived from the competition data, which
may not be redistributed, so they run locally after the pipeline below.

The demo catalogue (`web/public/demo/`) and the ONNX model (`web/public/models/*.onnx`) are **not in git**:
they are derived from competition data, which may not be redistributed. Build them with the pipeline below.

## Rebuild the models and numbers

```bash
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt   # .venv/bin/pip on Linux/macOS
bash tools/download_data.sh    # needs a Kaggle API token and accepted competition rules
bash tools/run_pipeline.sh     # M2, M1, appeal head + ONNX, demo catalogue
bash tools/run_finish.sh       # M3, M4, parity fixtures and tests, evidence page, server catalogue
```

Or in one notebook: `notebooks/kaggle/fullbowl_kaggle.ipynb`, published as the
[public Kaggle notebook](https://www.kaggle.com/code/waleedalkhateeb/fullbowl-reproduce-every-model-and-number)
(source in the `.py` next to it, converted with `tools/py2ipynb.py`). It clones this repository, installs the pinned
versions from `requirements.txt`, links the attached competition data, downloads and checks the Zenodo logs, runs
every model step and compares each headline number with `artifacts/`; at the end it deletes everything derived from
the competition data from its output. On a fresh local clone it reproduced all of them exactly in about 2 hours on
CPU; on Kaggle (GPU T4) all 14 checks pass in about 1.5 hours.

## Data and third-party licenses

- **Competition data** (PetFinder.my adoption prediction and Pawpularity): used under the competition's rules,
  non-commercial, **not redistributed** here. Only code, model weights and aggregate results are in this repository.
- **Web robot detection server logs**, Lagopoulos & Tsoumakas, [Zenodo 3477932](https://zenodo.org/records/3477932), CC BY 4.0.
- **Kiva crowdfunding data**, CC0.
- **DINOv2-small** (Meta AI, Apache-2.0), ONNX export from [`Xenova/dinov2-small`](https://huggingface.co/Xenova/dinov2-small).
  CLIP ViT-B/32 (MIT) and SigLIP were compared in the M2 bake-off.

## License

Code: [MIT](LICENSE). Documentation (`docs/`, READMEs, `artifacts/`): [CC BY 4.0](LICENSE-docs).
