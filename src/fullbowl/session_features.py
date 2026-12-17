"""FullBowl session features (spec v2). ONE definition, implemented twice and checked for equality:
this module (training, on the Zenodo 3477932 raw logs) and web/api/_lib/sessionFeatures.ts (serving, on our own
request_log). web/tests/session_parity.test.ts compares the two on real sessions.

A session = all requests from one visitor (IP + user agent; our server uses a salted hash of IP/24 + user agent)
with no gap longer than 30 minutes. Timestamps are truncated to whole seconds, because the training logs have
1-second resolution. Only site-independent behaviour is used: no byte counts, URL structure, time of day, or the
Referer header (trivially forged).

v2: only page and asset requests are described; API calls are left out. On the training site its API calls are
the catalogue's own AJAX, made by JavaScript in human browsers, so "calls the API" meant "human". On FullBowl the
only API call is the visit beacon, which any script can send. v1 learned that non-transferable signal and passed
scripted visits on our landing page (docs/EXPERIMENT_LOG.md). Serving refuses a beacon with no page request.

Each request: ts (seconds, float), method, path, status (int), kind in {html, image, css, js, api, other}.
"""
import math
import re

FEATURES = [
    "n_requests", "duration_s", "gap_mean_s", "gap_std_s", "max_in_10s", "html_per_min",
    "share_html", "share_image", "share_css", "share_js", "share_other",
    "assets_per_html", "share_2xx", "share_3xx", "share_4xx", "share_5xx",
    "share_get", "share_post", "share_head", "share_other_method", "share_repeated",
]
KINDS = ("html", "image", "css", "js", "other")  # request kinds described; "api" requests are dropped
SESSION_GAP_S = 30 * 60

_EXT = re.compile(r"\.([A-Za-z0-9]{2,5})(?:$|[?#])")
_IMG = {"jpg", "jpeg", "png", "gif", "ico", "svg", "webp", "bmp"}


def kind_of(path: str) -> str:
    """Request kind for the Zenodo library logs (our own server records the kind when it logs a request)."""
    if path.startswith("/AJAX/") or path.startswith("/api/"):
        return "api"
    m = _EXT.search(path)
    ext = m.group(1).lower() if m else ""
    if ext in _IMG:
        return "image"
    if ext == "css":
        return "css"
    if ext == "js":
        return "js"
    if ext in ("", "html", "htm", "php", "asp", "aspx", "jsp"):
        return "html"
    return "other"  # robots.txt, xml, pdf, fonts, ...


def session_features(reqs: list[dict]) -> list[float]:
    """reqs: one session's requests (any order). Returns values in FEATURES order; NaN where undefined.
    Raises ValueError when the session has no page or asset request."""
    rs = sorted((r for r in reqs if r["kind"] != "api"), key=lambda r: r["ts"])
    n = len(rs)
    if n == 0:
        raise ValueError("no page or asset requests")
    ts = [math.floor(r["ts"]) for r in rs]
    dur = float(ts[-1] - ts[0])
    gaps = [float(b - a) for a, b in zip(ts, ts[1:])]
    if gaps:
        gm = sum(gaps) / len(gaps)
        gs = math.sqrt(sum((g - gm) ** 2 for g in gaps) / len(gaps))
    else:
        gm = gs = float("nan")
    # most requests inside any window [t, t + 10 s)
    burst, j = 0, 0
    for i in range(n):
        while ts[i] - ts[j] >= 10:
            j += 1
        burst = max(burst, i - j + 1)
    kinds = {k: 0 for k in KINDS}
    for r in rs:
        kinds[r["kind"]] += 1
    st = [r["status"] // 100 for r in rs]
    meth = [r["method"].upper() for r in rs]
    seen, rep = set(), 0
    for r, m in zip(rs, meth):
        key = (m, r["path"])
        rep += key in seen
        seen.add(key)
    html = kinds["html"]
    return [
        float(n), dur, gm, gs, float(burst), html / (dur / 60.0 + 1.0),
        *(kinds[k] / n for k in KINDS),
        (kinds["image"] + kinds["css"] + kinds["js"]) / html if html else float("nan"),
        *(sum(s == c for s in st) / n for c in (2, 3, 4, 5)),
        meth.count("GET") / n, meth.count("POST") / n, meth.count("HEAD") / n,
        sum(m not in ("GET", "POST", "HEAD") for m in meth) / n,
        rep / n,
    ]
