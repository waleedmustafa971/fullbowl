"""Build the demo catalogue (web/public/demo/pets.json + resized photos) from held-out TEST pets.

Test pets' rescuers never appear in training, so their scores are honest out-of-sample predictions.
Competition data is non-commercial: photos are only served by the demo and are git-ignored.
Run after notebooks/m1_final.py.
"""
import json, os, re, sys
import numpy as np, pandas as pd
from PIL import Image, ImageOps

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
sys.path.insert(0, f"{ROOT}/src")
from fullbowl.care_cost import care_goal, load_costs  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from add_rescuers import rescuer_key, roster  # noqa: E402

ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
OUT = f"{ROOT}/web/public/demo"
BB = os.environ.get("M2_BACKBONE", "dinov2s_w8")
N = int(os.environ.get("DEMO_N", "96"))

te = pd.read_csv(f"{ADO}/test/test.csv")
P = np.load(f"{ROOT}/data/features/m1_test_proba.npy")
appeal = np.load(f"{ROOT}/data/features/ado_test_appeal_{BB}.npy")
breeds = pd.read_csv(f"{ADO}/breed_labels.csv").set_index("BreedID").BreedName.to_dict()
states = pd.read_csv(f"{ADO}/state_labels.csv").set_index("StateID").StateName.to_dict()
C = load_costs()

te["p_long"] = P[:, 4]
te["appeal"] = appeal
te["row"] = np.arange(len(te))
BAD_NAME = re.compile(r"^(no ?name|unknown|none|nameless|not named)$|[\d:/\-()\[\]]|\b(adopt\w*|foster\w*|looking|urgent\w*|tag|puppy|puppies|kitten|kittens|female|male|cute|mix)\b", re.I)
ok = (te.PhotoAmt > 0) & te.Name.notna() & ~te.Name.fillna("").str.strip().str.contains(BAD_NAME) \
     & (te.Name.fillna("").str.split().str.len() <= 3) \
     & (te.Quantity <= 2) & te.Description.fillna("").str.len().between(80, 1500) \
     & te.Description.fillna("").map(lambda s: s.isascii())  # keep demo copy readable for judges
pool = te[ok]

# "Overlooked" feed: mostly high-risk pets, plus some lower-risk ones so the ranking is visible.
rng = np.random.default_rng(7)
hi = pool[pool.p_long >= 0.45]; mid = pool[(pool.p_long >= 0.25) & (pool.p_long < 0.45)]; lo = pool[pool.p_long < 0.25]
# Stable catalogue: pets already live stay listed (links, donations and sponsorships keep working) as long as
# they still pass the filters; only new slots are sampled. Quotas count kept pets in their current band.
prev = set()
if os.path.exists(f"{OUT}/pets.json"):
    prev = {p["id"] for p in json.load(open(f"{OUT}/pets.json", encoding="utf8"))} & set(pool.PetID)
# Pets with donations or sponsorships are always kept (db/export_protected.mjs; db/seed_pets.mjs refuses to drop
# them). Other listed pets are kept while their band is under quota; bands are then filled with new samples.
# The catalogue therefore stays at N pets in a 60/30/10 mix even when a model update moves pets between bands.
PROT_F = f"{ROOT}/data/demo_protected.json"
protected = set(json.load(open(PROT_F))) if os.path.exists(PROT_F) else set()
missing = protected - set(pool.PetID)
assert not missing, f"protected pets no longer eligible: {missing}"
def fill(band, quota, seed):
    must = band[band.PetID.isin(protected)]
    keep = band[band.PetID.isin(prev - protected)].sort_values("PetID")
    keep = keep.head(max(0, quota - len(must)))
    new = band[~band.PetID.isin(prev | protected)]
    n_new = max(0, min(len(new), quota - len(must) - len(keep)))
    return pd.concat([must, keep, new.sample(n_new, random_state=seed)])
pick = pd.concat([fill(hi, N * 6 // 10, 1), fill(mid, N * 3 // 10, 2), fill(lo, N - N * 6 // 10 - N * 3 // 10, 3)])
print(f"protected {len(protected)}; kept {pick.PetID.isin(prev - protected).sum()} of {len(prev)} previously listed")
print(f"eligible {len(pool)} (hi {len(hi)}, mid {len(mid)}, lo {len(lo)}) -> picked {len(pick)}")

os.makedirs(f"{OUT}/pets", exist_ok=True)
rank = pick.appeal.rank(pct=True)
pets = []
# Privacy: never serve contact details from listings (phones, emails, URLs, social handles).
CONTACT = re.compile(r"(\+?6?0[\d\s().-]{7,}\d|\b\d[\d\s-]{8,}\d\b|[\w.+-]+@[\w-]+\.[\w.]+|https?://\S+|www\.\S+|\b(?:wa|whatsapp|wechat|line|fb|ig|instagram|facebook)\b\s*[:@]\s*\S+)", re.I)
def scrub(t: str) -> str:
    t = re.sub(r"(\[contact removed\]\s*)+", "[contact removed] ", CONTACT.sub("[contact removed]", t))
    return re.sub(r"\s+([.,!?;])", r"\1", t).strip()
for _, r in pick.iterrows():
    src = f"{ADO}/test_images/{r.PetID}-1.jpg"
    if not os.path.exists(src): continue
    im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    s = min(im.size); l, t = (im.width - s) // 2, (im.height - s) // 2
    im.crop((l, t, l + s, t + s)).resize((480, 480), Image.LANCZOS).save(f"{OUT}/pets/{r.PetID}.jpg", quality=82)

    proba = [round(float(v), 4) for v in P[r.row]]
    g = care_goal(r.to_dict(), proba, C)
    b1, b2 = breeds.get(r.Breed1, "Mixed breed"), breeds.get(r.Breed2)
    pets.append({
        "id": r.PetID, "rescuer": rescuer_key(r.RescuerID), "name": re.sub(r"\s*[(\[].*?[)\]]", "", r.Name).strip().title()[:30] or r.Name.strip()[:30], "type": "dog" if r.Type == 1 else "cat",
        "ageMonths": int(r.Age), "gender": {1: "male", 2: "female"}.get(r.Gender, "group"),
        "quantity": int(r.Quantity),
        "breed": b1 if not b2 or b2 == b1 else f"{b1} × {b2}",
        "state": states.get(r.State, "Malaysia"), "photo": f"/demo/pets/{r.PetID}.jpg",
        "description": scrub(r.Description)[:900],
        "proba": proba, "longStay": proba[4], "appealPct": int(round(rank[_] * 100)),
        "expectedDays": round(g["expected_days"], 1), "goalRm": g["goal"], "extendRm": g["extension"],
        "goalItems": [[f"Food for ~{round(g['expected_days'])} days", g["food"]]] + [list(i) for i in g["items"]],
    })

json.dump(pets, open(f"{OUT}/pets.json", "w", encoding="utf8"), ensure_ascii=False, indent=0)
json.dump(roster(pets, te[["PetID", "RescuerID"]]), open(f"{OUT}/rescuers.json", "w", encoding="utf8"), indent=0)
goals = [p["goalRm"] for p in pets]
print(f"wrote {len(pets)} pets; goal RM median {int(np.median(goals))}, range {min(goals)}–{max(goals)}")
# Photos of pets that left the catalogue are deleted so they are not deployed.
listed = {f"{p['id']}.jpg" for p in pets}
stale = [f for f in os.listdir(f"{OUT}/pets") if f not in listed]
for f in stale:
    os.remove(f"{OUT}/pets/{f}")
print(f"removed {len(stale)} stale photos")
