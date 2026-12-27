"""Common trial recording and whole-block analysis for real command suites."""

import gzip
import json
import subprocess
from statistics import median

import benchmark
import compare


def summarize(meta, rows, measure):
    n, arms = meta["blocks"], meta["profiles"]
    matrix = {}
    for row in rows:
        key = row["arm"], row["block"]
        if key in matrix or row.get("error") not in (None, "receipt"):
            raise ValueError("duplicate or incomplete trial")
        matrix[key] = None if row.get("error") else measure(row)
    if set(matrix) != {(a, i) for a in arms for i in range(n)}:
        raise ValueError("incomplete paired blocks")
    stats, complete = {}, {}
    for arm in arms:
        data = [matrix[arm, i] for i in range(n)]
        failed = data.count(None)
        stats[arm] = {"complete_blocks": n - failed, "failed_blocks": failed}
        if failed:
            continue
        complete[arm] = data
        stats[arm].update({"median_" + k: round(median(t[k] for t in data), 3) for k in data[0]})
        if "overlap_ms" in data[0]:
            stats[arm]["overlapping_blocks"] = sum(t["overlap_ms"] > 0 for t in data)
    out = {"blocks": n, "by_arm": stats}
    for target in ("candidate", "alternate", "ak_default"):
        if target in complete:
            out[target + "_minus_baseline"] = {
                arm: compare.paired(complete[target], d, meta["seed"])
                for arm, d in complete.items() if arm != target}
    return out


def report(path, summarize):
    reader = gzip.open if path.suffix == ".gz" else open
    with reader(path, "rt", encoding="utf-8") as f:
        print(json.dumps(summarize(json.loads(next(f)), map(json.loads, f)), indent=2))


def run(path, meta, trial, summarize):
    rows = []
    with path.open("x", encoding="utf-8") as out:
        print(json.dumps(meta), file=out, flush=True)
        for block, _, arm in benchmark.schedule(["tools"], list(meta["profiles"]), meta["blocks"], meta["seed"]):
            try:
                row = trial(arm, meta["profiles"][arm])
            except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as exc:
                print(json.dumps({"arm": arm, "block": block, "error": type(exc).__name__}), file=out)
                raise SystemExit(f"trial {block} {arm}: {type(exc).__name__}") from None
            row.update(block=block, arm=arm)
            print(json.dumps(row), file=out, flush=True)
            rows.append(row)
    result = summarize(meta, rows)
    print(json.dumps(result, indent=2))
    if any(v["failed_blocks"] for v in result["by_arm"].values()):
        raise SystemExit("tool validation failed, timings withheld for incomplete arms")
