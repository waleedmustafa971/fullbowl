"""Parse the raw Zenodo 3477932 server log (public_v2.json, 3.2 GB, one request per line) into a compact parquet
file: data/external/zenodo_bots/requests.parquet. Streams line by line; never loads the whole file.

Usage: python tools/zenodo_parse.py [--limit N]
"""
import json, os, sys, time
import numpy as np, pandas as pd

ROOT = os.environ.get("FULLBOWL_ROOT", "D:/PetFinder")
D = f"{ROOT}/data/external/zenodo_bots"
limit = int(sys.argv[sys.argv.index("--limit") + 1]) if "--limit" in sys.argv else None

import pyarrow as pa, pyarrow.parquet as pq

KEYS = ("rid", "ts", "ip", "ua", "method", "resource", "status", "bytes", "referrer")
SCHEMA = pa.schema([("rid", pa.string()), ("ts", pa.timestamp("ns", tz="UTC")), ("ip", pa.string()), ("ua", pa.string()),
                    ("method", pa.string()), ("resource", pa.string()), ("status", pa.int16()), ("bytes", pa.int64()),
                    ("has_referer", pa.bool_())])
CHUNK = 250_000  # rows held in memory at a time: the machine this runs on has little RAM to spare
out = f"{D}/requests{'_sample' if limit else ''}.parquet"
writer = pq.ParquetWriter(out + ".part", SCHEMA, compression="zstd")
cols = {k: [] for k in KEYS}
bad = n = 0
tmin = tmax = None
t0 = time.time()


def flush():
    global cols, tmin, tmax
    if not cols["rid"]:
        return
    df = pd.DataFrame(cols)
    df["ts"] = pd.to_datetime(df.ts, utc=True, errors="coerce").astype("datetime64[ns, UTC]")
    df["status"] = pd.to_numeric(df.status, errors="coerce").fillna(0).astype(np.int16)
    df["bytes"] = pd.to_numeric(df.bytes, errors="coerce").fillna(0).astype(np.int64)
    df["has_referer"] = ~df.referrer.isin(["-", "", None])
    df = df.drop(columns="referrer")
    for c in ("rid", "ip", "ua", "method", "resource"):
        df[c] = df[c].astype("object").where(df[c].notna(), None)
    tmin = df.ts.min() if tmin is None else min(tmin, df.ts.min())
    tmax = df.ts.max() if tmax is None else max(tmax, df.ts.max())
    writer.write_table(pa.Table.from_pandas(df, schema=SCHEMA, preserve_index=False))
    cols = {k: [] for k in KEYS}


with open(f"{D}/public_v2.json", encoding="utf8") as f:
    for i, line in enumerate(f):
        line = line.strip().rstrip(",")
        if not line.startswith('"'):
            continue  # the opening "{" and closing "}" of the file
        try:
            rid, rec = next(iter(json.loads("{" + line + "}").items()))
        except (json.JSONDecodeError, StopIteration):
            bad += 1  # e.g. a truncated last line while the file is still downloading
            continue
        cols["rid"].append(rid)
        cols["ts"].append(rec.get("timestamp"))
        cols["ip"].append(rec.get("ip"))
        cols["ua"].append(rec.get("useragent"))
        cols["method"].append(rec.get("method"))
        cols["resource"].append(rec.get("resource"))
        cols["status"].append(rec.get("response"))
        cols["bytes"].append(rec.get("bytes"))
        cols["referrer"].append(rec.get("referrer"))
        n += 1
        if len(cols["rid"]) >= CHUNK:
            flush()
        if limit and n >= limit:
            break
        if i % 500_000 == 0 and i:
            print(f"{i:,} lines, {time.time() - t0:.0f}s", flush=True)
flush()
writer.close()
os.replace(out + ".part", out)
print(f"wrote {n:,} requests ({bad} unparseable lines) to {out}; {tmin} .. {tmax}; {time.time() - t0:.0f}s")
