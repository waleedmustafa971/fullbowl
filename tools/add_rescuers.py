"""Attach each demo pet's rescuer to web/public/demo/pets.json, without re-picking the catalogue.
FullBowl is an add-on to PetFinder.my, where rescuer accounts and listings already exist; the dataset's RescuerID
(an anonymised id) is the real grouping of pets by rescuer. We publish only a pseudonym of it: "r" + the first 10
hex digits of its SHA-256. build_demo_pets.py uses rescuer_key() too, so a rebuilt catalogue keeps the same ids.
"""
import hashlib, json, os
import pandas as pd

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
ADO = f"{ROOT}/data/comp/petfinder-adoption-prediction"
OUT = f"{ROOT}/web/public/demo/pets.json"

def rescuer_key(rescuer_id: str) -> str:
    return "r" + hashlib.sha256(rescuer_id.encode()).hexdigest()[:10]

def roster(pets: list, te: pd.DataFrame) -> list:
    """One row per rescuer of the demo pets: pseudonymous name, kind and state. Kind follows listing volume in the
    whole test set (10 or more listings: an organisation), as PetFinder.my distinguishes shelters from individuals."""
    listings = te.groupby("RescuerID").PetID.count()
    by_key = {rescuer_key(r): r for r in te.RescuerID.unique()}
    out = []
    for key in sorted({p["rescuer"] for p in pets}):
        rid = by_key[key]
        n = int(listings[rid])
        state = next(p["state"] for p in pets if p["rescuer"] == key)
        out.append({"id": key, "name": f"{'Shelter' if n >= 10 else 'Rescuer'} {key[1:5].upper()}",
                    "kind": "shelter" if n >= 10 else "individual", "state": state, "listings": n})
    return out

if __name__ == "__main__":
    te = pd.read_csv(f"{ADO}/test/test.csv", usecols=["PetID", "RescuerID"])
    by_pet = te.set_index("PetID").RescuerID
    pets = json.load(open(OUT, encoding="utf8"))
    for p in pets:
        p["rescuer"] = rescuer_key(by_pet[p["id"]])
    json.dump(pets, open(OUT, "w", encoding="utf8"), ensure_ascii=False, indent=0)
    json.dump(roster(pets, te), open(OUT.replace("pets.json", "rescuers.json"), "w", encoding="utf8"), indent=0)
    n = pd.Series([p["rescuer"] for p in pets]).value_counts()
    print(f"{len(pets)} pets, {len(n)} rescuers; pets per rescuer: max {n.max()}, median {int(n.median())}")
