#!/usr/bin/env bash
# Rebuild every model, number and demo artifact from raw data, in dependency order.
# Usage: bash tools/run_pipeline.sh   (logs in data/logs/pipeline_*.log; stops on the first failure)
set -euo pipefail
cd "$(dirname "$0")/.."
export M2_BACKBONE="${M2_BACKBONE:-dinov2s_w8}" PYTHONIOENCODING=utf-8 HF_HUB_DISABLE_SYMLINKS_WARNING=1
PY=.venv/Scripts/python.exe; [ -x "$PY" ] || PY=.venv/bin/python
# FROM=4 bash tools/run_pipeline.sh resumes at step 4 (earlier steps' outputs must already exist)
FROM="${FROM:-1}"
# A lettered step (1b_x) belongs to its number (1) for FROM.
step() { local n="${STEP%%_*}"; n="${n%%[a-z]*}"; [ "$n" -ge "$FROM" ] || return 0; echo "[$(date +%H:%M:%S)] $1"; shift; "$@" > "data/logs/pipeline_$STEP.log" 2>&1; }
STEP=1_m2_bakeoff;   step "M2 bake-off (embeds Pawpularity photos)" $PY -u notebooks/m2_appeal.py "clip_b32_q8,dinov2s_q8,$M2_BACKBONE"
STEP=1b_m2_dedup;     step "M2 near-duplicates + error analysis" $PY -u notebooks/m2_dedup_errors.py
STEP=2_m2b;          step "M2b cross-dataset validity (embeds adoption photos)" $PY -u notebooks/m2b_external_validity.py
STEP=3_m2c;          step "M2c confound checks" $PY -u notebooks/m2c_confound_check.py
STEP=3b_m2d;         step "M2d photos shared by both datasets" $PY -u notebooks/m2d_overlap_check.py
STEP=4_m1_ladder;    step "M1 ablation ladder" $PY -u notebooks/m1_need_engine.py
STEP=5_m1_variants;  step "M1 variants x 3 seeds" env M1_VARIANTS=1 $PY -u notebooks/m1_need_engine.py
STEP=5a_m1_sig;      step "M1 corrected significance tests" $PY -u notebooks/m1_significance.py
STEP=5b_m1_calib;     step "M1 calibration, ranking, error analysis" $PY -u notebooks/m1_calibration_errors.py
STEP=6_m1_final;     step "M1 final fit + export" $PY -u notebooks/m1_final.py
STEP=7_appeal_head;  step "Appeal head + ONNX export" $PY -u tools/export_appeal_head.py
STEP=8_demo;         step "Demo catalogue" bash -c "{ [ -f web/.env.local ] && (cd web && node --env-file=.env.local db/export_protected.mjs) || echo 'no DB: no protected pets'; } && $PY -u tools/build_demo_pets.py"
echo "[$(date +%H:%M:%S)] pipeline done"
