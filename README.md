# FullBowl

Steady funding for overlooked rescue pets, built for the PetFinder.my **AI Fur Good** hackathon on Kaggle.
Every model is trained on real outcomes (adoption speed, photo engagement, labelled bot traffic), and the heavy
model runs in the visitor's browser, so the site costs close to nothing to keep online.

**Live demo:** https://fullbowl-xi.vercel.app (payments are Stripe **test mode**: no real money moves)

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

Every reported number, with its script and date, is in [`docs/EXPERIMENT_LOG.md`](docs/EXPERIMENT_LOG.md);
the machine-readable results are in `artifacts/`.

## Run the web app

```bash
cd web
npm install
npm run dev        # http://localhost:5173 (serves web/api/* too)
npm test           # parity, ONNX, bandit, red-team and ledger tests (ledger tests need web/.env.local)
```

`web/.env.local` needs `DATABASE_URL`, `STRIPE_SECRET_KEY` (a `sk_test_` key), `HASH_SALT` and `SHELTER_DEMO_KEY`;
production also needs `STRIPE_WEBHOOK_SECRET`. Create the tables with `node --env-file=.env.local db/migrate.mjs`.

The demo catalogue (`web/public/demo/`) and the ONNX model (`web/public/models/*.onnx`) are **not in git**:
they are derived from competition data, which may not be redistributed. Build them with the pipeline below.

## Rebuild the models and numbers

```bash
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt   # .venv/bin/pip on Linux/macOS
bash tools/download_data.sh    # needs a Kaggle API token and accepted competition rules
bash tools/run_pipeline.sh     # M2, M1, appeal head + ONNX, demo catalogue
bash tools/run_finish.sh       # M3, M4, parity fixtures and tests, evidence page, server catalogue
```

## Data and third-party licenses

- **Competition data** (PetFinder.my adoption prediction and Pawpularity): used under the competition's rules,
  non-commercial, **not redistributed** here. Only code, model weights and aggregate results are in this repository.
- **Web robot detection server logs**, Lagopoulos & Tsoumakas, [Zenodo 3477932](https://zenodo.org/records/3477932), CC BY 4.0.
- **Kiva crowdfunding data**, CC0.
- **DINOv2-small** (Meta AI, Apache-2.0), ONNX export from [`Xenova/dinov2-small`](https://huggingface.co/Xenova/dinov2-small).
  CLIP ViT-B/32 (MIT) and SigLIP were compared in the M2 bake-off.

## License

Code: [MIT](LICENSE). Documentation (`docs/`, READMEs, `artifacts/`): [CC BY 4.0](LICENSE-docs).
