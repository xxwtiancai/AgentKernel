"""Two warm development sessions running actual Git searches and gofmt checks."""

import argparse
import hashlib
import json
import math
import os
import platform
import subprocess
import sys
import tempfile
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import benchmark as b
import compare

from tools import campaign, verify

ROOT = Path(__file__).resolve().parents[2] / "packages/cli/internal"
FILES = ("adapter/adapter.go", "adapter/environment.go", "backend/backend.go",
         "backend/status.go", "backend/submit.go", "cli/cli.go", "cli/run.go",
         "identity/identity.go", "replay/replay.go", "replay/scheduler.go")
QUERIES = ("pool", "command", "Status", "worker", "session", "project", "argv", "lock",
           "memory", "func")
PERIOD = 1
TOOLS = ("git", "gofmt")
COUNT = len(FILES) + len(QUERIES)
ARMS = (*compare.DEFAULT, *compare.TUNING)


def operations(sources):
    # Compute the exact expected bytes independently of the programs being timed.
    work = {"git": [], "gofmt": []}
    for term in QUERIES:
        matches = [name for name in sorted(sources) if term.encode() in sources[name]]
        if not matches:
            raise ValueError("empty search fixture")
        args = ["grep", "--no-index", "--no-color", "--threads=1", "-l", "-F", "-e", term, "--", "src"]
        work["git"].append((args, "".join(f"src/{name}\n" for name in matches).encode()))
    for name in FILES:
        work["gofmt"].append((["src/" + name], sources[name]))
    return work


def commands(arm, tools, name):
    if arm == "direct":
        return [tools[name]]
    if arm == "candidate":
        return [tools["ak"], "run", "--trust-pool", "--project", "checks", "--session", name,
                "--group-by=session", "--transport=attached", "--", tools[name]]
    return [tools["ripsaw"], "run", "-j", name + ":check", "--", tools[name]]


def sequence(arm, name, tools, work, env, start):
    prefix = commands(arm, tools, name)
    delay = (start - b.now()) / 1e9
    if delay > 0:
        time.sleep(delay)
    jobs = []
    for index, (args, expected) in enumerate(work[name]):
        dispatched = b.now()
        result = subprocess.run(prefix + args, cwd=env["HOME"], env=env, check=False,
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=15)
        exited = b.now()
        jobs.append({"root": name, "index": index, "dispatch_ms": b.ms(dispatched - start),
                     "exited_ms": b.ms(exited - start), "exit": result.returncode,
                     "output_bytes": len(result.stdout), "verified": result.stdout == expected})
    return jobs


def validate_receipts(records, candidate):
    if (sorted(r["id"] for r in records) != list(range(1, COUNT + 1))
            or sorted(Counter(r["label"] for r in records).values()) != [len(FILES), len(QUERIES)]
            or any(r["outcome"] != "succeeded" or r["exit_code"] for r in records)
            or candidate and (any(r["argv"] != ["ak", "_exec"] for r in records)
                              or len({r["name"] for r in records}) != COUNT)):
        raise ValueError("incomplete or invalid command receipts")


def trial(arm, tools, profile, sources, work):
    with tempfile.TemporaryDirectory(prefix="ak-checks-", dir="/tmp") as home:
        for name, data in sources.items():
            path = Path(home) / "src" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        env = {"HOME": home, "TMPDIR": home, "PATH": os.defpath, "LC_ALL": "C", "GOMAXPROCS": "2",
               "GIT_CONFIG_NOSYSTEM": "1", "GIT_CEILING_DIRECTORIES": "/tmp", "RIPSAW_HOME": home,
               "AK_RIPSAW": tools["ripsaw"]}

        def launch(start):
            with ThreadPoolExecutor(2) as workers:
                streams = [workers.submit(sequence, arm, root, tools, work, env, start) for root in TOOLS]
                return [job for stream in streams for job in stream.result()]

        managed = arm != "direct"
        with compare.server(profile, tools, env) if managed else nullcontext() as session:
            row = compare.with_probe(PERIOD, env, launch, lead_ms=20)
            if managed:
                _, initial = session
                final = compare.snapshot(home)
                if any(initial[k] != final[k] for k in ("pid", "pool_started_ms", "pool_version")):
                    raise RuntimeError("pool changed")
                row["pool"] = {"version": final["pool_version"], "starts": final["starts"],
                               "inline": final.get("ak_inline_starts"), "nice": final.get("ak_nice"),
                               "nice_starts": final.get("ak_nice_starts"), "policy": final.get("ak_profile")}
        if managed:
            try:
                records = (Path(home) / "jobs.jsonl").read_text().splitlines()
                validate_receipts(list(map(json.loads, records)), arm == "candidate")
                row["pool"]["receipts"] = len(records)
            except (OSError, KeyError, ValueError):
                row["pool"]["receipts"] = None
        return row


def measure(row, lengths):
    jobs = row["jobs"]
    order = [(name, i) for name in TOOLS for i in range(len(lengths[name]))]
    if ([(j["root"], j["index"]) for j in jobs] != order or len(jobs) != COUNT
            or ("pool" in row) != (row["arm"] != "direct")):
        raise ValueError("missing commands or wrong control")
    probe = compare.probe_stats(jobs, row["probe_ms"], PERIOD)
    if "pool" in row:
        pool = row["pool"]
        candidate = row["arm"] == "candidate"
        if (pool["version"] not in ({"akpool-v1"} if candidate else compare.PIN)
                or pool["starts"] != COUNT or pool["receipts"] != COUNT
                or candidate and (pool["inline"] != COUNT or pool["policy"] != "balanced")):
            return None
    last = dict.fromkeys(TOOLS, 0)
    for job in jobs:
        key, end = job["root"], job["exited_ms"]
        if not math.isfinite(end) or not last[key] <= job["dispatch_ms"] < end:
            raise ValueError("invalid or overlapping session times")
        if (job["exit"] != 0 or job["verified"] is not True
                or job["output_bytes"] != lengths[key][job["index"]]):
            return None
        last[key] = end
    elapsed = max(last.values())
    return {"elapsed_ms": elapsed, "units_min": 60000 * COUNT / elapsed,
            "full_p95_ms": probe["full_p95_ms"], "full_n": probe["full_n"],
            "git_ms": last["git"], "gofmt_ms": last["gofmt"]}


def summarize(meta, rows):
    n, arms = meta["blocks"], meta["profiles"]
    if (meta["schema"] != "checks-v1" or not 1 <= n <= 600 or not arms
            or not set(arms) <= set(ARMS) or meta["period"] != PERIOD
            or any(len(meta["output_bytes"][root]) != COUNT // 2 for root in TOOLS)):
        raise ValueError("invalid comparison manifest")
    return campaign.summarize(meta, rows, lambda row: measure(row, meta["output_bytes"]))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output", type=Path)
    p.add_argument("--report", type=Path)
    p.add_argument("--ak", default="bin/ak")
    p.add_argument("--pool-binary", default="bin/ak-pool")
    p.add_argument("--ripsaw", default="bin/ripsaw")
    p.add_argument("--blocks", type=int, default=1)
    p.add_argument("--seed", type=int, default=43071)
    p.add_argument("--strategies", default=",".join(compare.DEFAULT))
    p.add_argument("--tuned-sample-ms", type=int, default=200)
    p.set_defaults(cpus=2, max_live=2, sample_ms=100, stock_sample_ms=50, candidate_sample_ms=100,
                   candidate_host_idle="true", candidate_group_by="session", candidate_flag=[],
                   interactive=False, candidate_serve_flag=["--ak-nice=8", "--ak-interactive=true"])
    args = p.parse_args()
    if args.report:
        campaign.report(args.report, summarize)
        return
    arms = args.strategies.split(",")
    if (not args.output or not 1 <= args.blocks <= 600 or not 10 <= args.tuned_sample_ms <= 1000
            or len(set(arms)) != len(arms) or not set(arms) <= set(ARMS)):
        p.error("supply a new output, 1..600 blocks and distinct supported profiles")
    tools = {k: verify.resolve(name) for k, name in (("ak", args.ak), ("pool", args.pool_binary),
             ("ripsaw", args.ripsaw), ("git", "git"), ("gofmt", "gofmt"))}
    sources = {name: (ROOT / name).read_bytes() for name in FILES}
    work = operations(sources)
    files = {**tools, "checks": __file__, "compare": compare.__file__, "campaign": campaign.__file__, "probe": compare.PROBE,
             "benchmark": b.__file__, "report": compare.report.__file__}
    meta = {"schema": "checks-v1", "blocks": args.blocks, "seed": args.seed, "period": PERIOD,
            "profiles": {arm: compare.profile_for(arm, args) for arm in arms},
            "host": {"os": platform.system(), "release": platform.release(), "arch": platform.machine(),
                     "cpus": os.cpu_count(), "nice": os.getpriority(os.PRIO_PROCESS, 0)},
            "source_sha256": {k: hashlib.sha256(v).hexdigest() for k, v in sources.items()},
            "sha256": {k: hashlib.sha256(Path(v).read_bytes()).hexdigest() for k, v in files.items()},
            "output_bytes": {k: [len(expected) for _, expected in cmds] for k, cmds in work.items()}}
    campaign.run(args.output, meta, lambda arm, profile: trial(arm, tools, profile, sources, work), summarize)


if __name__ == "__main__":
    main()
