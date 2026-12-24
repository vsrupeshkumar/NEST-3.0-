"""Splits the public census of instruction files into two halves by repository, for study.ts.

    pip install pyarrow
    python -I benchmarks/rulefiles/extract.py <folder holding files.parquet>

The halves are cut by a hash of the repository's name, so nobody chose which is which. Links to another
file and repeated texts within a repository are left out. Writes tune.ndjson and held.ndjson beside the input.
"""

import hashlib
import json
import sys

import pyarrow.parquet as pq

folder = sys.argv[1]
half = lambda name: "held" if int(hashlib.sha256(name.lower().encode()).hexdigest(), 16) % 2 else "tune"
seen = set()
out = {k: open(f"{folder}/{k}.ndjson", "w", encoding="utf-8") for k in ("tune", "held")}
for r in pq.read_table(f"{folder}/files.parquet").to_pylist():
    if r["text_status"] != "included" or r["is_symlink"] or not r["text"]:
        continue
    key = (r["full_name"], hashlib.sha256(r["text"].encode()).hexdigest())
    if key in seen:
        continue
    seen.add(key)
    row = {"repo": r["full_name"], "path": r["path"], "text": r["text"]}
    out[half(r["full_name"])].write(json.dumps(row) + "\n")
