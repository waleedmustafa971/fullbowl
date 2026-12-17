#!/usr/bin/env bash
# Downloads all data FullBowl needs into $FULLBOWL_DATA (default D:/PetFinder/data).
# Competition data is NOT redistributable: it stays outside the git repo.
set -euo pipefail
DATA="${FULLBOWL_DATA:-/d/PetFinder/data}"
mkdir -p "$DATA/comp" "$DATA/external/zenodo_bots" "$DATA/external/kiva"

# 1) External: Web robot detection server logs (Lagopoulos & Tsoumakas, Zenodo 3477932, CC BY 4.0)
#    Only the two feature CSVs (~20 MB); the 3.2 GB raw JSON is not needed.
for f in simple_features.csv semantic_features.csv; do
  [ -s "$DATA/external/zenodo_bots/$f" ] || \
    curl -fL --retry 3 -o "$DATA/external/zenodo_bots/$f" "https://zenodo.org/records/3477932/files/$f?download=1"
done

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
