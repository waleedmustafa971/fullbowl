#!/usr/bin/env bash
# Downloads all data FullBowl needs into $FULLBOWL_DATA (default D:/PetFinder/data).
# Competition data is NOT redistributable: it stays outside the git repo.
set -euo pipefail
DATA="${FULLBOWL_DATA:-/d/PetFinder/data}"
mkdir -p "$DATA/comp" "$DATA/external/zenodo_bots" "$DATA/external/kiva"

# 1) External: Web robot detection server logs (Lagopoulos & Tsoumakas, Zenodo 3477932, CC BY 4.0).
#    M3 v2 (notebooks/m3_abuse_shield.py) rebuilds sessions from the RAW log, public_v2.json (3.2 GB, resumable
#    download); the feature CSVs are used for label recovery and by the superseded v1. Every file is md5-checked.
Z="$DATA/external/zenodo_bots"
while read -r f md5; do
  if [ ! -s "$Z/$f" ] || [ "$(md5sum "$Z/$f" | cut -d' ' -f1)" != "$md5" ]; then
    curl -fL --retry 5 -C - -o "$Z/$f" "https://zenodo.org/records/3477932/files/$f?download=1"
    [ "$(md5sum "$Z/$f" | cut -d' ' -f1)" = "$md5" ] || { echo "checksum mismatch: $f" >&2; exit 1; }
  fi
done <<'LIST'
simple_features.csv 08c9b2efeddd5c15e1e4f66d127408f8
semantic_features.csv 8c2c2daef9aeb5c21f153b55caedc005
public_v2.json 2f126f1f33a8cb7851c2863094998788
LIST

# 2) Competition data (requires Kaggle API token + accepted rules)
if python -m kaggle competitions files petfinder-ai-fur-good >/dev/null 2>&1; then
  [ -f "$DATA/comp/.done" ] || {
    python -m kaggle competitions download -c petfinder-ai-fur-good -p "$DATA/comp"
    (cd "$DATA/comp" && unzip -q -o petfinder-ai-fur-good.zip && rm petfinder-ai-fur-good.zip && touch .done)
  }
  # 3) External: Kiva crowdfunding (CC0) for the stretch goal-splitting model
  [ -f "$DATA/external/kiva/.done" ] || {
    python -m kaggle datasets download -d kiva/data-science-for-good-kiva-crowdfunding -p "$DATA/external/kiva" --unzip
    touch "$DATA/external/kiva/.done"
  }
else
  echo "Kaggle auth missing: put your token in ~/.kaggle/kaggle.json, then re-run." >&2
fi
echo "Data root: $DATA"; du -sh "$DATA"/* 2>/dev/null || true
