"""Puts coded cases and their published texts together, one case a line, and freezes the held-out sets by hash.

    python3 scripts/safety/seal.py KITS POOL.json NAME=OUT ...     OUT starting with heldout- is frozen
"""
import hashlib, json, sys

kits, pool, *sets = sys.argv[1:]
BASE = "benchmarks/safety/"
reports = {r["pmcid"]: r for r in json.load(open(pool))}
frozen = json.load(open(BASE + "frozen.json"))
for pair in sets:
    kit, out = pair.split("=")
    rows = json.load(open(f"{kits}/kit-{kit}/cases.json"))
    for row in rows:
        if "pmcid" in row:
            r = reports[row["pmcid"]]
            row["case"]["narrative"] = r["text"]
            row["source"] = {k: r[k] for k in ("pmcid", "doi", "title", "authors", "journal", "published")} | {"license": "CC BY"}
            del row["pmcid"]
    path = f"blind/{out}.json"
    assert not (out.startswith("heldout-") and path in frozen), f"{path} is frozen already"
    text = "[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n"
    open(BASE + path, "w").write(text)
    if out.startswith("heldout-"):
        frozen[path] = hashlib.sha256(text.encode()).hexdigest()
    print(out, len(rows), "frozen" if path in frozen else "")
json.dump(frozen, open(BASE + "frozen.json", "w"), indent=2)
open(BASE + "frozen.json", "a").write("\n")
