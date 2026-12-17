"""MANUAL ONLY (not in run_pipeline.sh; runtime parity is covered by web/tests/onnx_parity.test.ts; delete the output after use).
Python side of the browser parity test: scores the 480-px demo photos with onnxruntime (CPU) and
writes per-pet reference values + Need Engine feature vectors to web/public/demo/parity_ref.json.
The browser side (run on /list in dev) re-scores the same files with onnxruntime-web and compares."""
import json, os, sys, numpy as np, pandas as pd
sys.path.insert(0, "src")
from fullbowl.embed import BACKBONES, embed_paths
from fullbowl.export_lgbm import predict_raw, softmax

pets = json.load(open("web/public/demo/pets.json", encoding="utf8"))
ha, hp = (json.load(open(f"web/public/models/{n}.json")) for n in ("appeal_head", "need_photo_head"))
need = json.load(open("web/public/models/need_engine.json"))
E = embed_paths([f"web/public/demo/pets/{p['id']}.jpg" for p in pets], BACKBONES[os.environ.get("M2_BACKBONE", "dinov2s_w8")], "data/hf_cache")
te = pd.read_csv("data/comp/petfinder-adoption-prediction/test/test.csv").set_index("PetID")
te["is_mixed"] = ((te.Breed1 == 307) | ((te.Breed2 != 0) & (te.Breed2 != te.Breed1))).astype(int)
te["has_name"] = te.Name.notna().astype(int)
te["desc_words"] = te.Description.fillna("").str.split().str.len()
out = []
for i, p in enumerate(pets):
    a, s = float(E[i] @ np.array(ha["w"]) + ha["b"]), float(E[i] @ np.array(hp["w"]) + hp["b"])
    row = te.loc[p["id"]]
    x = [a if f == "appeal" else s if f == "photo_score" else float(row[f]) for f in need["features"]]
    out.append({"id": p["id"], "appeal": a, "photo": s, "x": x, "long": float(softmax(predict_raw(need, np.array([x])))[0, 4])})
json.dump(out, open("web/public/demo/parity_ref.json", "w"))
print("wrote", len(out))
