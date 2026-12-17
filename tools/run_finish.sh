#!/usr/bin/env bash
# Steps after tools/run_pipeline.sh: bot model, ask-policy simulation, parity fixtures + tests, evidence page data,
# server catalogue, ledger + missions tests. Needs data/external/zenodo_bots/{public_v2.json,simple_features.csv}.
set -euo pipefail
cd "$(dirname "$0")/.."
export M2_BACKBONE="${M2_BACKBONE:-dinov2s_w8}" PYTHONIOENCODING=utf-8
PY=.venv/Scripts/python.exe; [ -x "$PY" ] || PY=.venv/bin/python
step() { echo "[$(date +%H:%M:%S)] $1"; shift; "$@" > "data/logs/pipeline_$STEP.log" 2>&1; }
Z=data/external/zenodo_bots
[ -f $Z/requests.parquet ] || { STEP=09_zenodo; step "Parse Zenodo raw bot logs" $PY -I -u tools/zenodo_parse.py; }
[ -f web/api/_lib/abuse_shield.json ] || { STEP=10_m3; step "M3 Abuse Shield (sessions, labels, CV, export)" $PY -u notebooks/m3_abuse_shield.py; }
[ -f artifacts/m4_bandit_sim.json ] || { STEP=10_m4; step "M4 ask-policy simulation" $PY -u notebooks/m4_bandit_sim.py; }
[ -f artifacts/m4_sensitivity.json ] || { STEP=10_m4s; step "M4 prior sensitivity" bash -c "cd notebooks && ../$PY -u m4_sensitivity.py"; }
STEP=11_fixtures;  step "Parity fixtures" $PY -u tools/dump_parity_fixtures.py
STEP=12_tests_py;  step "TS == Python tests" bash -c "cd web && npx tsx tests/parity.test.ts && npx tsx tests/onnx_parity.test.ts && npx tsx tests/session_parity.test.ts && npx tsx tests/ask_bandit.test.ts && npx tsx tests/shield_redteam.test.ts"
STEP=12b_cost;     step "Cost model: page bytes, function costs, prices" bash -c "cd web && npx vite build --manifest && node scripts/measure_bytes.mjs && npx tsx --env-file=.env.test.local scripts/measure_functions.ts && cd .. && $PY -u tools/cost_model.py"
STEP=12c_speed;    step "Latency on emulated phones (production build)" bash -c "cd web && (npx vite preview --port 4173 --strictPort > /dev/null 2>&1 & echo \$! > ../data/logs/preview.pid) && sleep 5 && node scripts/measure_mobile.mjs; rc=\$?; kill \$(cat ../data/logs/preview.pid) 2>/dev/null; exit \$rc"
STEP=13_evidence;  step "Evidence for the models page" $PY -u tools/build_evidence.py
STEP=13b_writeup;   step "Writeup numbers vs artifacts" $PY -u tools/check_writeup.py
STEP=14_seed;      step "Seed server pet catalogue" bash -c "cd web && node --env-file=.env.local db/seed_pets.mjs"
# Ledger tests run on the separate *_test database (web/.env.test.local; tests/_testdb.ts refuses anything else)
STEP=15_tests_db;  step "Ledger tests" bash -c "cd web && for t in settle lifecycle missions abuse_v2 maintenance resilience rescuers edge_server; do npx tsx --env-file=.env.test.local tests/\$t.test.ts || exit 1; done"
echo "[$(date +%H:%M:%S)] finish done"; grep -h PASS data/logs/pipeline_1[25]_*.log
