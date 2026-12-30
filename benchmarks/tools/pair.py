"""Pair independent Cargo checks and headless Playwright tests in fresh local workspaces."""

import argparse
import hashlib
import json
import math
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import benchmark as b
import compare

from tools import campaign, verify

AK_ARMS = {"candidate", "alternate", "ak_default"}
ARM_NAMES = (*compare.DEFAULT, *compare.TUNING, "alternate", "ak_default")
PERIOD = 5
CRATES, TYPES, TESTS = 8, 96, 6
FIXTURE = Path(__file__).with_name("table.spec.cjs")
MODEL = """
#[derive(Debug, PartialEq, Eq, Clone, Default)]
pub struct ItemN { pub id: u64, pub label: String, pub done: bool }
impl std::str::FromStr for ItemN {
    type Err = &'static str;
    fn from_str(row: &str) -> Result<Self, Self::Err> {
        let (key, value) = row.split_once(':').ok_or("missing key")?;
        let (label, done) = value.rsplit_once(':').ok_or("missing status")?;
        Ok(Self { id: key.parse().map_err(|_| "id")?, label: label.into(),
                  done: done.parse().map_err(|_| "status")? })
    }
}
"""


def prepare(home):
    # Playwright recursively enumerates the test directory. Put Cargo's
    # transient directories and the live pool outside its discovery root.
    for folder in ("samples", "cargo", "playwright"):
        (home / folder).mkdir()
    shutil.copyfile(FIXTURE, home / "playwright" / FIXTURE.name)
    rust = home / "cargo"
    (rust / "Cargo.toml").write_text('[workspace]\nmembers=["batch*"]\nresolver="2"\n')
    for i in range(CRATES):
        crate = rust / f"batch{i}"
        (crate / "src").mkdir(parents=True)
        (crate / "Cargo.toml").write_text(
            f'[package]\nname="batch{i}"\nversion="0.1.0"\nedition="2021"\n')
        source = 'pub const RUN: Option<&str> = option_env!("RIPSAW_RUN");\n'
        source += "".join(MODEL.replace("ItemN", f"Item{i}_{j}") for j in range(TYPES))
        (crate / "src/lib.rs").write_text(source)


def command(arm, tool, tools):
    args = ([tools["cargo"], "check", "--workspace", "--offline", "-j2", "--message-format=json"]
            if tool == "cargo" else
            [tools["playwright"], "test", "--workers=2", "--reporter=json"])
    if arm == "direct":
        return args
    if arm in AK_ARMS:
        return [tools["ak"], "run", "--trust-pool", "--project", "suite", "--session", tool,
                "--group-by=session", "--", *args]
    return [tools["ripsaw"], "run", "-j", tool + ":test", "--", *args]


def profile_for(arm, args):
    if arm != "ak_default":
        return compare.profile_for(arm, args)
    # Keep the same CPU and live limits. Only the sampling interval and
    # extension options take their normal ak serve defaults.
    defaults = argparse.Namespace(**vars(args))
    defaults.candidate_sample_ms = 100
    defaults.candidate_serve_flag = []
    return compare.profile_for("candidate", defaults)


def cargo_run(home, body):
    rows = [json.loads(line) for line in body.splitlines()]
    names = [r["target"]["name"] for r in rows if r["reason"] == "compiler-artifact"
             and not r["fresh"] and any(f.endswith(".rmeta") and Path(f).stat().st_size > 0
                                        for f in r["filenames"])]
    # Cargo metadata filenames differ by release. The compiler records
    # option_env! inputs in the corresponding textual dependency files.
    ids = [int(s.split("=")[1]) if "=" in s else 0
           for f in (home / "cargo" / "target").rglob("*.d") for s in f.read_text().splitlines()
           if s.startswith("# env-dep:RIPSAW_RUN")]
    if (not rows[-1].get("success") or len(names) != CRATES or len(ids) != CRATES
            or set(names) != {f"batch{i}" for i in range(CRATES)} or len(set(ids)) != 1):
        raise ValueError("incomplete Cargo check")
    return ids[0]


def playwright_run(home, body):
    stats = json.loads(body)["stats"]
    records = [json.loads((home / "samples" / f"{i}.json").read_text()) for i in range(TESTS)]
    if (stats["expected"] != TESTS or any(stats[k] for k in ("skipped", "flaky", "unexpected"))
            or {r["workers"] for r in records} != {2} or len({r["worker"] for r in records}) != 2
            or len({r["run"] for r in records}) != 1):
        raise ValueError("incomplete browser workload")
    return records[0]["run"]


def epoch(raw):
    raw = re.sub(r"\.(\d+)", lambda m: "." + m[1][:3].ljust(3, "0"), raw.replace("Z", "+00:00"))
    return round(datetime.fromisoformat(raw).timestamp() * 1000)


def receipts(jobs, records):
    if len(records) != 2 or {r["id"] for r in records} != {1, 2} or {j["run"] for j in jobs} != {1, 2}:
        raise ValueError("missing or duplicate receipt")
    origin = min(epoch(r["submitted"]) for r in records)
    for job in jobs:
        r = next(row for row in records if row["id"] == job["run"])
        if r["outcome"] != "succeeded" or r["exit_code"] != 0:
            raise ValueError("unsuccessful receipt")
        job.update(start_ms=epoch(r["started"]) - origin, end_ms=epoch(r["ended"]) - origin,
                   queue_ms=epoch(r["started"]) - epoch(r["submitted"]),
                   peak_bytes=r.get("memory_peak"))
        if job["end_ms"] < job["start_ms"] or job["queue_ms"] < 0:
            raise ValueError("non-monotone receipt")
    return max(0, min(j["end_ms"] for j in jobs) - max(j["start_ms"] for j in jobs))


def failure_kind(out, err):
    for text, category in ((b"ENOENT", "missing_file"), (b"ENOSPC", "no_space"),
                           (b"TimeoutError", "tool_timeout"), (b"No tests found", "discovery"),
                           (b"browserType.launch", "browser_launch")):
        if text in out or text in err:
            return category
    return "unclassified"


def run(arm, tools, env, home):
    def launch(tool, start):
        delay = (start - b.now()) / 1e9
        if delay > 0:
            time.sleep(delay)
        launched = b.ms(b.now() - start)
        proc = subprocess.run(command(arm, tool, tools), check=False, cwd=home / tool, env=env,
                              timeout=90, stdin=subprocess.DEVNULL, capture_output=True)
        job = {"tool": tool, "dispatch_ms": launched, "exited_ms": b.ms(b.now() - start),
               "exit": proc.returncode, "error": "exit" if proc.returncode else None}
        if proc.returncode:
            job["diagnostic"] = failure_kind(proc.stdout, proc.stderr)
        return job, proc.stdout

    outputs = []

    def both(start):
        with ThreadPoolExecutor(2) as workers:
            results = [workers.submit(launch, tool, start) for tool in ("cargo", "playwright")]
            jobs, bodies = zip(*(f.result() for f in results))
            outputs.extend(bodies)
            return jobs

    row = compare.with_probe(PERIOD, env, both, lead_ms=20, timeout=10)
    jobs = row["jobs"]
    for job, body, inspect, expected in zip(jobs, outputs, (cargo_run, playwright_run), (CRATES, TESTS)):
        if not job["error"]:
            try:
                job["run"] = inspect(home, body)
                job["completed"] = expected
                if (job["run"] > 0) != (arm != "direct"):
                    job["error"] = "pool_identity"
            except (OSError, KeyError, ValueError, IndexError):
                job["error"] = "work_check"
    return row


def trial(arm, tools, profile, base):
    with tempfile.TemporaryDirectory(prefix="ak-tools-", dir="/tmp") as tmp:
        home = Path(tmp)
        prepare(home)
        env = dict(base, HOME=tmp, TMPDIR=tmp, CARGO_HOME=str(home / "cargo-cache"),
                   AK_SAMPLES=str(home / "samples"), RIPSAW_HOME=tmp)
        managed = arm != "direct"
        with compare.server(profile, tools, env) if managed else nullcontext() as session:
            row = run(arm, tools, env, home)
            if managed:
                _, initial = session
                status = compare.snapshot(tmp)
                if initial["pid"] != status["pid"] or initial["pool_started_ms"] != status["pool_started_ms"]:
                    raise RuntimeError("pool changed")
                row["pool"] = {"version": status["pool_version"], "starts": status["starts"],
                               "initial_idle": initial.get("host_idle"),
                               "initial_pressure": initial["memory"]["state"],
                               "inline": status.get("ak_inline_starts"), "overlaps": status.get("ak_overlaps"),
                               "nice": status.get("ak_nice"), "nice_starts": status.get("ak_nice_starts"),
                               "policy": status.get("ak_profile")}
        if managed and not any(j["error"] for j in row["jobs"]):
            try:
                records = [json.loads(line) for line in (home / "jobs.jsonl").read_text().splitlines()]
                row["overlap_ms"] = receipts(row["jobs"], records)
                if status["starts"] != 2 or (arm in AK_ARMS and
                        (status["ak_inline_starts"] != 2 or
                         any(r["argv"] != ["ak", "_exec"] for r in records))):
                    raise ValueError("unexpected history")
            except (ValueError, OSError, KeyError):
                row["error"] = "receipt"
        return row


def summarize(meta, rows):
    n, arms = meta["blocks"], meta["profiles"]
    if (meta["schema"] not in ("tools-pair-v1", "tools-pair-v2") or not 1 <= n <= 100
            or not arms or not set(arms) <= set(ARM_NAMES) or meta["work"] != workload()):
        raise ValueError("invalid manifest")
    return campaign.summarize(meta, rows, measure)


def measure(row):
    arm = row["arm"]
    jobs = row["jobs"]
    if [j["tool"] for j in jobs] != ["cargo", "playwright"]:
        raise ValueError("invalid job list")
    probe = compare.probe_stats(jobs, row["probe_ms"], PERIOD)
    if any(j["error"] for j in jobs):
        return None
    if ([j["completed"] for j in jobs] != [CRATES, TESTS] or any(j["exit"] for j in jobs)
            or any(not 0 <= j["dispatch_ms"] <= j["exited_ms"]
                   or not math.isfinite(j["exited_ms"]) for j in jobs)
            or {j["run"] for j in jobs} != ({0} if arm == "direct" else {1, 2})):
        raise ValueError("incomplete work")
    elapsed = max(j["exited_ms"] for j in jobs)
    values = {"elapsed_ms": elapsed, "units_min": 120000 / elapsed,
              "full_p95_ms": probe["full_p95_ms"], "full_n": probe["full_n"],
              "cargo_ms": jobs[0]["exited_ms"], "playwright_ms": jobs[1]["exited_ms"]}
    if arm != "direct":
        overlap = max(0, min(j["end_ms"] for j in jobs) - max(j["start_ms"] for j in jobs))
        servers = {"akpool-v1"} if arm in AK_ARMS else compare.PIN
        if (overlap != row["overlap_ms"] or row["pool"]["starts"] != 2
                or row["pool"]["version"] not in servers
                or (arm in AK_ARMS and row["pool"]["inline"] != 2)
                or any(not 0 <= j["queue_ms"] <= j["start_ms"] <= j["end_ms"] for j in jobs)):
            raise ValueError("invalid receipt evidence")
        values.update(overlap_ms=overlap, max_queue_ms=max(j["queue_ms"] for j in jobs))
    return values


def workload():
    return {"crates": CRATES, "types_each": TYPES, "tests": TESTS,
            "jobs": 2, "workers": 2, "probe_ms": PERIOD}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output", type=Path)
    p.add_argument("--report", type=Path)
    for name in ("ak", "ripsaw", "cargo", "playwright", "browser"):
        p.add_argument("--" + name, default=name)
    p.add_argument("--pool-binary", default="bin/ak-pool")
    p.add_argument("--blocks", type=int, default=1)
    p.add_argument("--seed", type=int, default=777)
    p.add_argument("--strategies", default=",".join(compare.DEFAULT))
    p.add_argument("--cpus", type=int, default=2)
    p.add_argument("--max-live", type=int, default=2)
    p.add_argument("--sample-ms", type=int, default=100)
    p.add_argument("--stock-sample-ms", type=int, default=50)
    p.add_argument("--tuned-sample-ms", type=int)
    p.add_argument("--candidate-sample-ms", type=int)
    p.add_argument("--alternate-sample-ms", type=int)
    p.add_argument("--candidate-serve-flag", type=compare.flag, action="append", default=[])
    p.add_argument("--alternate-serve-flag", type=compare.flag, action="append", default=[])
    p.set_defaults(candidate_flag=[], alternate_flag=[], alternate_ak=None,
                   interactive=False, candidate_group_by="session", candidate_host_idle="true")
    args = p.parse_args()
    if args.report:
        campaign.report(args.report, summarize)
        return
    arms = args.strategies.split(",")
    if not args.output or not 1 <= args.blocks <= 100 or len(set(arms)) != len(arms) or not set(arms) <= set(ARM_NAMES):
        p.error("use --output, 1..100 blocks and distinct supported strategies")
    periods = (args.sample_ms, args.stock_sample_ms, args.tuned_sample_ms,
               args.candidate_sample_ms, args.alternate_sample_ms)
    server_flags = (args.candidate_serve_flag, args.alternate_serve_flag)
    if (not 1 <= args.cpus <= 256 or not 1 <= args.max_live <= 256
            or any(n is not None and not 10 <= n <= 1000 for n in periods)
            or any(not f.startswith("--ak-") for flags in server_flags for f in flags)
            or any(len({f.partition("=")[0] for f in flags}) != len(flags) for flags in server_flags)):
        p.error("expected bounded pool settings and --ak-* candidate flags")
    tools = {k: verify.resolve(getattr(args, k)) for k in ("ak", "ripsaw", "cargo", "playwright", "browser")}
    tools["pool"] = verify.resolve(args.pool_binary)
    module = Path(tools["playwright"]).resolve().parent
    if json.loads((module / "package.json").read_text())["name"] != "@playwright/test":
        p.error("--playwright must resolve to @playwright/test/cli.js")
    env = {"PATH": os.path.dirname(tools["cargo"]) + os.pathsep + os.environ["PATH"],
           "RUSTUP_HOME": os.environ.get("RUSTUP_HOME", str(Path.home() / ".rustup")),
           "AK_BROWSER": tools["browser"], "AK_PW_MODULE": str(module), "AK_RIPSAW": tools["ripsaw"]}
    with tempfile.TemporaryDirectory(dir="/tmp") as d:
        version_env = dict(env, HOME=d, TMPDIR=d, CARGO_HOME=d)
        versions = {k: verify.output([exe, "--version"], version_env, d)
                    for k, exe in {**tools, "node": "node"}.items() if k in ("cargo", "playwright", "browser", "node")}
    sources = {**tools, "driver": __file__, "fixture": FIXTURE, "probe": compare.PROBE,
               "compare": compare.__file__, "campaign": campaign.__file__, "benchmark": b.__file__, "report": compare.report.__file__}
    meta = {"schema": "tools-pair-v2", "blocks": args.blocks, "seed": args.seed, "versions": versions,
            "profiles": {arm: profile_for(arm, args) for arm in arms},
            "host": {"os": platform.system(), "release": platform.release(), "arch": platform.machine(),
                     "cpus": os.cpu_count(), "nice": os.getpriority(os.PRIO_PROCESS, 0)},
            "work": workload(),
            "sha256": {k: hashlib.sha256(Path(path).read_bytes()).hexdigest() for k, path in sources.items()}}
    campaign.run(args.output, meta, lambda arm, profile: trial(arm, tools, profile, env), summarize)


if __name__ == "__main__":
    main()
