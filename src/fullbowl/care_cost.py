"""Care-cost goal from Need Engine class probabilities. Mirrors web/src/lib/careCost.ts.

Codes follow the PetFinder schema: Type 1 dog / 2 cat; Gender 1 male / 2 female / 3 mixed group;
Vaccinated/Dewormed/Sterilized 1 yes / 2 no / 3 not sure; Health 1 healthy / 2 minor / 3 serious.
"""
from __future__ import annotations

import json
import math
import os


def _r(x: float) -> int:
    """Round half up, identical to JS Math.round for the values we use."""
    return math.floor(x + 0.5)

_HERE = os.path.dirname(os.path.abspath(__file__))
COSTS_PATH = os.path.join(_HERE, "..", "..", "web", "public", "models", "care_costs.json")


def load_costs(path: str = COSTS_PATH) -> dict:
    with open(path, encoding="utf8") as fh:
        return json.load(fh)


def care_goal(pet: dict, proba: list[float], C: dict) -> dict:
    species = "dog" if pet["Type"] == 1 else "cat"
    qty = max(1, int(pet.get("Quantity", 1)))
    days = sum(p * d for p, d in zip(proba, C["stay_days_by_class"]["values"]))
    food = days * C["food_per_day"][species]["value"] * qty
    items = []
    if pet["Vaccinated"] == 2:
        items.append(("Vaccination course", C["vaccination_course"]["value"] * qty))
    elif pet["Vaccinated"] == 3:
        items.append(("Vaccine booster", C["vaccination_booster"]["value"] * qty))
    if pet["Dewormed"] != 1:
        items.append(("Deworming", C["deworming"]["value"] * qty))
    if pet["Sterilized"] != 1:
        s = C["sterilisation"]
        if pet["Gender"] == 1:
            unit = s[f"{species}_male"]["value"]
        elif pet["Gender"] == 2:
            unit = s[f"{species}_female"]["value"]
        else:
            unit = (s[f"{species}_male"]["value"] + s[f"{species}_female"]["value"]) / 2
        items.append(("Sterilisation", unit * qty))
    if pet["Health"] == 2:
        items.append(("Minor treatment", C["health_treatment"]["minor_injury"]["value"]))
    elif pet["Health"] == 3:
        items.append(("Serious treatment", C["health_treatment"]["serious_injury"]["value"]))
    medical = sum(v for _, v in items)
    total = food + medical
    return {
        "expected_days": _r(days * 10) / 10,
        "p_long_stay": _r(proba[4] * 10000) / 10000,
        "food": _r(food),
        "items": [(n, _r(v)) for n, v in items],
        # food for one goal extension (30 more days), added by api/cron.ts while the pet is still waiting after day 100
        "extension": _r(C["goal_extension"]["days"] * C["food_per_day"][species]["value"] * qty),
        # rounded UP to RM10 from the displayed (rounded) lines, so the goal always covers every line item
        "goal": math.ceil((_r(food) + sum(_r(v) for _, v in items)) / 10) * 10,
    }
