"""Convert a percent-format script ('# %%' code cells, '# %% [markdown]' cells) into a Jupyter notebook.
Usage: python tools/py2ipynb.py notebooks/kaggle/fullbowl_kaggle.py  -> notebooks/kaggle/fullbowl_kaggle.ipynb"""
import json, re, sys
from pathlib import Path

src = Path(sys.argv[1])
cells, kind, buf = [], None, []

def flush():
    if kind is None:
        return
    lines = buf[:]
    while lines and not lines[-1].strip():
        lines.pop()
    if kind == "markdown":
        lines = [re.sub(r"^# ?", "", l) for l in lines]
    text = [l + "\n" for l in lines]
    if text:
        text[-1] = text[-1].rstrip("\n")
    cell = {"cell_type": kind, "metadata": {}, "source": text}
    if kind == "code":
        cell.update(execution_count=None, outputs=[])
    cells.append(cell)

for line in src.read_text(encoding="utf8").splitlines():
    m = re.match(r"^# %%( \[markdown\])?\s*$", line)
    if m:
        flush()
        kind, buf = ("markdown" if m.group(1) else "code"), []
    else:
        buf.append(line)
flush()
nb = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
      "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
out = src.with_suffix(".ipynb")
out.write_text(json.dumps(nb, indent=1, ensure_ascii=False) + "\n", encoding="utf8")
print(f"{out}: {len(cells)} cells")
