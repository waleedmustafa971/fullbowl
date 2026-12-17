"""Export a LightGBM booster to a compact JSON the browser evaluates (web/src/lib/gbm.ts).

Each tree is flattened into parallel arrays. Node i (internal) has: feature f[i], threshold t[i],
kind k[i] (0 numeric '<=', 1 categorical set), default-left d[i] (missing goes left), and children
l[i], r[i] (non-negative = internal node index, negative = ~leaf index). Leaves: v[leaf].
Categorical sets are stored as lists of category values in c[i].
"""
from __future__ import annotations

import json
import math

import numpy as np


def _flatten(root: dict) -> dict:
    f, t, k, d, l, r, c, v = [], [], [], [], [], [], [], []
    missing_types = []

    def visit(node) -> int:
        if "leaf_value" in node:
            v.append(node["leaf_value"])
            return ~(len(v) - 1)
        i = len(f)
        f.append(node["split_feature"]); l.append(0); r.append(0)
        if node["decision_type"] == "==":
            k.append(1); t.append(0.0)
            c.append([int(x) for x in str(node["threshold"]).split("||")])
        else:
            k.append(0); t.append(float(node["threshold"])); c.append(None)
        d.append(1 if node.get("default_left", True) else 0)
        missing_types.append(node.get("missing_type", "None"))
        l[i] = visit(node["left_child"])
        r[i] = visit(node["right_child"])
        return i

    visit(root)
    return {"f": f, "t": t, "k": k, "d": d, "l": l, "r": r, "c": c, "v": v, "m": missing_types}


def export(booster, feature_names: list[str], path: str, meta: dict | None = None) -> dict:
    dump = booster.dump_model()
    trees = [_flatten(ti["tree_structure"]) for ti in dump["tree_info"]]
    out = {
        "format": "fullbowl-gbm-v1",
        "objective": dump.get("objective", ""),
        "num_class": dump.get("num_class", 1),
        "num_tree_per_iteration": dump.get("num_tree_per_iteration", 1),
        "features": feature_names,
        "trees": trees,
        "meta": meta or {},
    }
    with open(path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    return out


def predict_raw(model: dict, X: np.ndarray) -> np.ndarray:
    """Pure-Python reference evaluator, mirrors gbm.ts exactly (used by the parity test)."""
    K = model["num_tree_per_iteration"]
    out = np.zeros((X.shape[0], K))
    for ti, tr in enumerate(model["trees"]):
        cls = ti % K
        for n in range(X.shape[0]):
            node = 0
            if not tr["f"]:  # single-leaf tree
                out[n, cls] += tr["v"][0]; continue
            while node >= 0:
                x = X[n, tr["f"][node]]
                miss = x is None or (isinstance(x, float) and math.isnan(x))
                if tr["k"][node] == 1:  # categorical: NaN/negative/unseen -> right (LightGBM semantics)
                    go_left = (not miss) and x >= 0 and int(x) in tr["c"][node]
                    node = tr["l"][node] if go_left else tr["r"][node]
                    continue
                if tr["m"][node] == "Zero" and not miss and x == 0:
                    miss = True
                if miss and tr["m"][node] != "None":
                    go_left = tr["d"][node] == 1
                else:
                    go_left = (0.0 if miss else x) <= tr["t"][node]
                node = tr["l"][node] if go_left else tr["r"][node]
            out[n, cls] += tr["v"][~node]
    return out


def softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(axis=1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(axis=1, keepdims=True)
