"""Validate and summarize benchmark JSONL, keeping blocks as sampling units."""

import argparse
import gzip
import json
import math
import random
from pathlib import Path
from statistics import median


def quantile(values, fraction):
    return sorted(values)[math.ceil(fraction * len(values)) - 1]


def measurements(case, trial):
    jobs = trial["jobs"]
    elapsed = max(job["exited_ms"] for job in jobs)
    done = sum(not job["error"] for job in jobs)
    stats = {
        "elapsed_ms": elapsed,
        "units_min": 60000 * done / elapsed,
        "probe_p95_ms": quantile(trial["probe_ms"], 0.95),
        "max_wait_ms": max(job["wait_ms"] for job in jobs),
    }
    if case == "fanout":
        stats.update(small_wait_ms=jobs[-1]["wait_ms"],
                     large_elapsed_ms=max(job["exited_ms"] for job in jobs[:-1]))
        if "tests_passed" in jobs[-1]:
            small = jobs[-1]
            stats["small_response_ms"] = small["wait_ms"] + small["exited_ms"] - small["entered_ms"]
    return stats


def paired_metric(metric, a, b, rng, *, rounded=True):
    n = len(a)
    if not n or len(b) != n:
        raise ValueError("paired estimates require two equal nonempty samples")
    absolute = metric == "probe_p95_ms" or (metric.endswith("_ms") and min(b) < 1)
    unit = "_delta_ms" if absolute else "_delta_pct"

    def change(x, y):
        return x - y if absolute else 100 * (x / y - 1)

    if metric in ("small_wait_ms", "small_response_ms"):
        # Both percentiles need the same sampled block indices.
        population = range(n)

        def estimate(indices):
            return change(quantile([a[i] for i in indices], 0.95),
                          quantile([b[i] for i in indices], 0.95))
    else:
        # The other estimators take a median of paired changes. Compute
        # each change once, before the 2,000 draws from this population.
        population = [change(x, y) for x, y in zip(a, b)]
        estimate = median

    key = metric.removesuffix("_ms")
    if key in ("small_wait", "small_response"):
        key += "_p95"
    record = {"estimate": estimate(population)}
    if n >= 2:
        values = [estimate(rng.choices(population, k=n)) for _ in range(2000)]
        record["ci95"] = [quantile(values, q) for q in (0.025, 0.975)]
    return key + unit, display(record) if rounded else record


def display(record):
    values = {"estimate": round(record["estimate"], 3)}
    if "ci95" in record:
        values["ci95"] = [round(v, 3) for v in record["ci95"]]
    return values


def compare(candidate, baseline, seed):
    # For fanout there is just one small session per block. Resample its P95
    # across whole blocks. Other metrics use medians of paired differences.
    rng = random.Random(seed)
    out = {}
    for metric in candidate[0]:
        a = [record[metric] for record in candidate]
        b = [record[metric] for record in baseline]
        key, record = paired_metric(metric, a, b, rng)
        out[key] = record
    # Point guardrails are vetoes only. A small constructed run is never
    # evidence for turning on a new production policy.
    out["guardrails"] = {
        "throughput_loss_le_5pct": out["units_min_delta_pct"]["estimate"] >= -5
    }
    if "large_elapsed_delta_pct" in out:
        out["guardrails"].update(
            large_slowdown_le_10pct=out["large_elapsed_delta_pct"]["estimate"] <= 10,
            batch_slowdown_le_5pct=out["elapsed_delta_pct"]["estimate"] <= 5,
        )
    return out


def summarize(manifest, trials):
    if manifest["schema"] != 1:
        raise ValueError("incompatible benchmark schema")
    blocks, cases, arms = manifest["blocks"], manifest["cases"], manifest["arms"]
    if blocks < 1 or not cases or not arms or len(set(arms)) != len(arms):
        raise ValueError("invalid benchmark manifest")
    expected = {(case, arm, i) for case in cases for arm in arms for i in range(blocks)}
    records = {}
    for trial in trials:
        key = trial["case"], trial["arm"], trial["block"]
        if key not in expected or key in records:
            raise ValueError("duplicate or unexpected trial")
        if "error" in trial:
            raise ValueError(f"{key} failed during setup or sampling")
        if (len(trial["jobs"]) != len(cases[trial["case"]]["jobs"])
                or len(trial["probe_ms"]) != 100):
            raise ValueError("truncated trial")
        if not all(math.isfinite(v) and v >= 0 for v in trial["probe_ms"]):
            raise ValueError("invalid probe latency")
        for i, job in enumerate(trial["jobs"]):
            if "suite" in manifest and job["error"] is None:
                expected_count = cases[trial["case"]]["jobs"][i]["units"]
                if job.get("tests_passed") != expected_count:
                    raise ValueError("incomplete native test count")
            if job["error"] is None and (
                    job["exit"] != 0 or not 0 <= job["wait_ms"] <= job["exited_ms"]
                    or not math.isfinite(job["exited_ms"]) or job["exited_ms"] <= 0):
                raise ValueError("inconsistent completion")
        records[key] = trial
    if set(records) != expected:
        raise ValueError("incomplete blocks; retain raw data and rerun the entire experiment")

    out = {"blocks": blocks, "cases": {}}
    for case in cases:
        stats, complete = {}, {}
        for arm in arms:
            rows = [records[case, arm, i] for i in range(blocks)]
            jobs = [job for row in rows for job in row["jobs"]]
            errors = [job["error"] for job in jobs if job["error"]]
            stats[arm] = {
                "jobs": len(jobs), "completed": len(jobs) - len(errors),
                "failures": {e: errors.count(e) for e in sorted(set(errors))},
                "complete_blocks": sum(all(not j["error"] for j in r["jobs"]) for r in rows),
            }
            if "suite" in manifest:
                stats[arm]["tests_passed"] = sum(job.get("tests_passed", 0) for job in jobs)
                if any(job.get("run", 0) for job in jobs):
                    stats[arm]["small_received_last"] = sum(
                        row["jobs"][-1].get("run") == len(row["jobs"]) for row in rows)
            if errors:  # Never reward incomplete work or select only successful pairs.
                continue
            if "suite" in manifest:
                stats[arm]["small_entered_before_last_background_exit"] = sum(
                    row["jobs"][-1]["entered_ms"] < max(j["exited_ms"] for j in row["jobs"][:-1])
                    for row in rows)
            measures = complete[arm] = [measurements(case, t) for t in rows]
            for metric in measures[0]:
                values = [m[metric] for m in measures]
                if metric in ("small_wait_ms", "small_response_ms"):
                    stats[arm][metric.removesuffix("_ms") + "_p95_ms"] = round(quantile(values, 0.95), 3)
                else:
                    stats[arm]["median_" + metric] = round(median(values), 3)
        result = out["cases"][case] = {"by_arm": stats}
        for candidate in ("ak", "ak_session"):
            if candidate in complete:
                result[candidate + "_minus_baseline"] = {
                    name: compare(complete[candidate], rows, manifest["seed"])
                    for name, rows in complete.items() if name != candidate
                }
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    path = parser.parse_args().data
    reader = gzip.open if path.suffix == ".gz" else open
    with reader(path, "rt", encoding="utf-8") as stream:
        print(json.dumps(summarize(json.loads(next(stream)), map(json.loads, stream)), indent=2))
