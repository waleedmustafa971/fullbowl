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
STEP=11_fixtures;  step "Parity fixtures" $PY -u tools/dump_parity_fixtures.py
STEP=12_tests_py;  step "TS == Python tests" bash -c "cd web && npx tsx tests/parity.test.ts && npx tsx tests/onnx_parity.test.ts && npx tsx tests/session_parity.test.ts && npx tsx tests/ask_bandit.test.ts && npx tsx tests/shield_redteam.test.ts"
STEP=13_evidence;  step "Evidence for the models page" $PY -u tools/build_evidence.py
STEP=14_seed;      step "Seed server pet catalogue" bash -c "cd web && node --env-file=.env.local db/seed_pets.mjs"
STEP=15_tests_db;  step "Ledger tests" bash -c "cd web && npx tsx --env-file=.env.local tests/settle.test.ts && npx tsx --env-file=.env.local tests/lifecycle.test.ts && npx tsx --env-file=.env.local tests/missions.test.ts"
echo "[$(date +%H:%M:%S)] finish done"; grep -h PASS data/logs/pipeline_1[25]_*.log
