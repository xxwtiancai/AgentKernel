"""Verify the inventory, original traces and deterministic analysis of each campaign."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path

import compare
from tools import checks, pair

ROOT = Path(__file__).resolve().with_name("results")
INDEX = ROOT / "index.json"
READERS = {1: compare.summarize, "compare-v1": compare.summarize,
           "tools-pair-v1": pair.summarize, "tools-pair-v2": pair.summarize,
           "checks-v1": checks.summarize}


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def inspect(path):
    info = {"sha256": digest(path.read_bytes())}
    if path.suffix == ".json":
        json.loads(path.read_text(encoding="utf-8"))
        return info
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        def records():
            for line in stream:
                if any(token in line for token in ('"/Users/', '"/home/', '"argv"', '"env"')):
                    raise ValueError("a raw trace may contain private input")
                yield json.loads(line)

        rows = records()
        meta = next(rows)
        summary = READERS[meta["schema"]](meta, rows)
    # Compare the whole report, including disqualified arms and confidence
    # bounds. Re-encoding with sorted keys makes whitespace immaterial.
    canonical = json.dumps(summary, allow_nan=False, sort_keys=True, separators=(",", ":"))
    info.update(schema=meta["schema"], blocks=summary["blocks"],
                report_sha256=digest(canonical.encode()))
    return info


def inventory(root):
    return sorted(p for p in root.rglob("*") if p.is_file() and p != INDEX and
                  (p.name.endswith(".jsonl.gz") or p.suffix == ".json"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="replace the index after reviewing fresh evidence")
    args = parser.parse_args()
    expected = {} if args.write else json.loads(INDEX.read_text(encoding="utf-8"))
    actual = {}
    for path in inventory(ROOT):
        key = path.relative_to(ROOT).as_posix()
        print("Checking", key, flush=True)
        actual[key] = inspect(path)
        if not args.write and actual[key] != expected.get(key):
            raise SystemExit(f"unindexed, changed or non-reproducible evidence: {key}")
    if not actual or (not args.write and actual.keys() != expected.keys()):
        raise SystemExit("missing original evidence")
    if args.write:
        INDEX.write_text(json.dumps(actual, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"Verified {len(actual)} recorded artifacts.")


if __name__ == "__main__":
    main()
