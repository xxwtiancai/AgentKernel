"""Run fixed, paired synthetic arrivals against independent local processes."""

import argparse
import hashlib
import json
import os
import platform
import random
import select
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path

from report import summarize


@dataclass(frozen=True)
class Job:
    root: str
    offset_ms: int = 0
    lanes: int = 1
    units: int = 0
    wait_ms: int = 0
    lock: str = ""


# Probe period in milliseconds, then foreground-independent job arrivals.
TRACES = {
    "mixed": (2, [Job("a", lanes=3, units=120), Job("b", lanes=2, units=60, wait_ms=70)]),
    "fanout": (2, [Job("a", units=60)] * 10 + [Job("b", offset_ms=40, units=1)]),
    "wait": (10, [Job("a", wait_ms=1100)]),
    "locks": (1, [Job(root, wait_ms=100, lock=key)
                  for root in ("a", "b") for key in ("red", "blue")]),
}
# An additional fanout experiment runs prebuilt Go tests from independent
# repositories. Only these names and counts are selected by the driver.
SUITES = {
    "agentkernel": ("TestFiniteQueuesDrain", 3, "TestWindowAccounting"),
    "ripsaw": ("TestMemorySimultaneousSubmissions", 500, "TestMemoryNeedOptional"),
    "sync": ("TestDoDupSuppress", 5, "TestDo"),
}
POOLED = ("stock", "session", "ak", "ak_session")
ARMS = ("direct", "fixed1", "fixed2", "fixed4") + POOLED
SERVE = ["--cpus=2", "--max=2", "--sample=50ms", "--disk=observe", "--host-idle=true",
         "--cgroup=off", "--idle=30s", "--trace"]
WORK = [sys.executable, "-I", "-S", str(Path(__file__).resolve().with_name("work.py"))]


def deadline(tools):
    return 30 if "binary" in tools else 12


def now():
    return time.clock_gettime_ns(time.CLOCK_MONOTONIC)


def ms(ns):
    return round(ns / 1e6, 3)


def command(arm, job, tools, *, ak_options=()):
    if "binary" in tools:
        args = WORK + ["go-test", tools["binary"], tools["tests"][job.root], str(job.units)]
    else:
        args = WORK + [str(job.lanes), str(job.units), str(job.wait_ms), job.lock]
    if arm in ("ak", "ak_session"):
        prefix = [tools["ak"], "run", "--trust-pool", "--project", "suite", "--session", job.root,
                  *ak_options]
        if job.lock:
            prefix += ["--lock", job.lock]
        elif arm == "ak_session":
            prefix += ["--group-by=session"]
    elif arm in ("stock", "session"):
        project = job.root if arm == "session" else "suite"
        prefix = [tools["ripsaw"], "run", "-j"]
        prefix += ["locks:" + job.lock, "--max-job", "1"] if job.lock else [project + ":python"]
    else:
        return args
    return prefix + ["--"] + args


def execute(arm, job, tools, start, env, *, ak_options=()):
    dispatched = now()
    row = {"dispatched_ms": ms(dispatched - start), "exit": None, "error": None}
    remaining = deadline(tools) - (dispatched - start) / 1e9
    if remaining <= 0:
        return dict(row, error="not_started", exited_ms=ms(now() - start))
    try:
        result = subprocess.run(command(arm, job, tools, ak_options=ak_options),
                                check=False, env=env, cwd=env["HOME"],
                                stdin=subprocess.DEVNULL, capture_output=True, timeout=remaining)
    except subprocess.TimeoutExpired:
        if "binary" in tools:
            # A test process may outlive the timed-out measurement wrapper.
            # Preserve a tombstone and never start another arm in that case.
            raise RuntimeError("native trial timed out, campaign stopped") from None
        return dict(row, error="timeout", exited_ms=ms(now() - start))
    except OSError:
        return dict(row, error="spawn", exited_ms=ms(now() - start))
    row.update(exit=result.returncode, exited_ms=ms(now() - start))
    if result.returncode != 0:
        row["error"] = "exit"
    try:
        reply = json.loads(result.stdout)
        entered = reply["entered"]
        finished = reply["finished"]
        if not dispatched <= entered <= finished <= now():
            raise ValueError("inconsistent clocks")
        row.update(entered_ms=ms(entered - start), finished_ms=ms(finished - start),
                   wait_ms=ms(entered - start - job.offset_ms * 1_000_000),
                   run=int(reply["run"]), cpu_ms=float(reply["cpu_ms"]),
                   rss_bytes=int(reply["rss_bytes"]))
        if "binary" in tools:
            row["tests_passed"] = int(reply["done"])
        if reply["done"] == "busy" and result.returncode == 75:
            row["error"] = "conflict"
        elif (row["run"] > 0) != (arm in POOLED):
            row["error"] = "pool_mismatch"
        elif (reply["done"] != job.units * job.lanes
              or finished - entered < job.wait_ms * 1_000_000):
            row["error"] = "wrong_work"
    except (ValueError, KeyError, TypeError):
        row["error"] = row["error"] or "invalid_result"
    return row


def run_trace(case, arm, tools, env):
    period, jobs = TRACES[case]
    width = int(arm[-1]) if arm.startswith("fixed") else len(jobs)
    with subprocess.Popen(WORK + ["probe", str(period)], cwd=env["HOME"], env=env,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as probe:
        try:
            if not select.select([probe.stdout], [], [], 5)[0] or probe.stdout.readline() != b"ready\n":
                raise RuntimeError("probe startup failed")
            with ThreadPoolExecutor(width) as pool:
                start = now() + 10_000_000
                probe.stdin.write(f"{start}\n".encode())
                probe.stdin.flush()
                results = []
                for job in jobs:
                    delay = (start - now()) / 1e9 + job.offset_ms / 1000
                    if delay > 0:
                        time.sleep(delay)
                    results.append(pool.submit(execute, arm, job, tools, start, env))
                rows = [future.result() for future in results]
            probe.wait(timeout=3)
            samples = json.loads(probe.stdout.read())
            if probe.returncode != 0 or len(samples) != 100:
                raise RuntimeError("incomplete probe stream")
        finally:
            if probe.poll() is None:
                probe.kill()
    return {"jobs": rows, "probe_ms": samples,
            "entered_1s": sum(j.get("entered_ms", 1e9) <= 1000 for j in rows),
            "entered_5s": sum(j.get("entered_ms", 1e9) <= 5000 for j in rows)}


@contextmanager
def server(tools, env):
    binary = tools["ripsaw"]

    def control(*args):
        return subprocess.run([binary, *args], cwd=env["HOME"], env=env,
                              capture_output=True, timeout=3, check=True).stdout

    with tempfile.TemporaryFile() as trace:
        proc = subprocess.Popen([binary, "serve", *SERVE], cwd=env["HOME"], env=env,
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=trace)
        try:
            until = now() + 5_000_000_000
            while proc.poll() is None and now() < until:
                status = json.loads(control("status", "--json"))
                if status.get("running"):
                    break
                time.sleep(0.02)
            else:
                raise RuntimeError("private pool did not start")
            observed = (status["pid"], status["budget"], status["max_live"],
                        status["sample_ms"], status["disk"]["mode"])
            if observed != (proc.pid, 2, 2, 50, "observe"):
                raise RuntimeError("wrong pool or limits")
            yield trace, status
            if proc.poll() is not None:
                raise RuntimeError("private pool exited during trial")
        finally:
            if proc.poll() is None:
                try:
                    control("stop")
                    proc.wait(timeout=3)
                except (subprocess.SubprocessError, OSError):
                    proc.kill()
                    proc.wait()


def annotate(trace, status, rows):
    # Backend timestamps are wall-clock milliseconds. Only compare events in
    # that clock; never subtract them from the driver's monotonic timestamps.
    starts, arrivals, balances, memory = {}, {}, [], []
    wave, sampling, misses = 0, False, 0
    arrival_windows, window = set(), 0
    for line in trace:
        fields = line.split()
        if len(fields) < 3 or not fields[0].isdigit():
            continue
        stamp, kind = int(fields[0]), fields[1]
        tags = dict(pair.split("=", 1) for pair in fields[2:] if "=" in pair)
        run = int(tags.get("job", "0"))
        if kind == "recv":
            arrivals[run] = stamp
            arrival_windows.add(window)
        elif kind == "start":
            starts[run] = stamp
            wave += int(not sampling)
        elif kind == "sample":
            window += 1
            if starts:
                sampling = True
                balances.append(float(tags["balance"]))
        elif kind == "memory":
            memory.append(tags["state"])
        elif kind == "miss":
            misses += 1
    runs = set()
    for row in rows:
        run = row.get("run")
        if run in runs and run:
            row["error"] = "duplicate_run"
        elif run in starts and run in arrivals:
            row["pool_queue_launch_ms"] = starts[run] - arrivals[run]
        elif not row["error"]:
            row["error"] = "missing_admission"
        runs.add(run)
    return {"version": status["pool_version"], "accounting": status["accounting"],
            "initial_host_idle": status.get("host_idle"),
            "initial_memory": status.get("memory", {}).get("state"),
            "arrival_windows": len(arrival_windows),
            "starts_before_sample": wave, "samples": len(balances), "misses": misses,
            "min_sample_balance": min(balances, default=None), "memory_events": memory}


def trial(case, arm, tools):
    with tempfile.TemporaryDirectory(prefix="akb-", dir="/tmp") as home:
        env = {"HOME": home, "TMPDIR": home, "RIPSAW_HOME": home, "PATH": os.defpath}
        if arm not in POOLED:
            return run_trace(case, arm, tools, env)
        env["AK_RIPSAW"] = tools["ripsaw"]
        env["PATH"] = os.path.dirname(tools["ripsaw"]) + os.pathsep + os.defpath
        with server(tools, env) as (trace, status):
            data = run_trace(case, arm, tools, env)
            # Read via pread so the live server's file offset is unchanged.
            text = os.pread(trace.fileno(), 1 << 20, 0).decode(errors="replace")
            data["pool"] = annotate(text.splitlines(), status, data["jobs"])
            return data


def schedule(cases, arms, blocks, seed):
    rng = random.Random(seed)
    progress = os.environ.get("AK_BENCH_PROGRESS") == "1" or sys.stderr.isatty()
    start = last = time.monotonic()
    for block in range(blocks):
        for case in rng.sample(cases, len(cases)):
            for arm in rng.sample(arms, len(arms)):
                yield block, case, arm
        # The driver has flushed an entire paired block. Avoid logging in
        # a timed window or revealing paths, request IDs or command details.
        done = block + 1
        current = time.monotonic()
        if progress and (done in (1, blocks) or current - last >= 60):
            count = done * len(cases) * len(arms)
            print(f"{done}/{blocks} blocks recorded, {count} trials, {current - start:.1f}s elapsed",
                  file=sys.stderr, flush=True)
            last = current


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="new JSONL file")
    parser.add_argument("--cases", default=",".join(TRACES))
    parser.add_argument("--strategies", default=",".join(ARMS))
    parser.add_argument("--blocks", type=int, default=1)
    parser.add_argument("--seed", type=int, default=421)
    parser.add_argument("--ripsaw", default="ripsaw")
    parser.add_argument("--ak", default="ak")
    parser.add_argument("--suite", choices=SUITES, help="prebuilt test workload for --cases fanout")
    parser.add_argument("--binary", help="trusted Go test executable matching --suite")
    args = parser.parse_args()
    cases, arms = args.cases.split(","), args.strategies.split(",")
    for configured, allowed in ((cases, TRACES), (arms, ARMS)):
        if len(set(configured)) != len(configured) or not set(configured) <= set(allowed):
            parser.error("select distinct values from " + ", ".join(allowed))
    if not 1 <= args.blocks <= 100:
        parser.error("--blocks must be between 1 and 100")

    tools = {}
    if args.suite or args.binary:
        if not args.suite or not args.binary or cases != ["fanout"]:
            parser.error("--suite and --binary require each other and --cases fanout")
        heavy, count, small = SUITES[args.suite]
        binary = shutil.which(args.binary)
        if not binary:
            parser.error("prebuilt test executable unavailable")
        tools.update(binary=str(Path(binary).resolve()), tests={"a": heavy, "b": small})
        TRACES["fanout"] = (2, [Job("a", units=count)] * 10 + [Job("b", offset_ms=40, units=1)])
    for name, needed in (("ak", set(arms).intersection(("ak", "ak_session"))), ("ripsaw", set(POOLED).intersection(arms))):
        if needed:
            binary = shutil.which(getattr(args, name))
            if not binary:
                parser.error(f"{name} unavailable; set --{name}")
            tools[name] = str(Path(binary).resolve())

    manifest = {
        "schema": 1, "seed": args.seed, "blocks": args.blocks, "arms": arms,
        "host": {"os": platform.system(), "release": platform.release(), "arch": platform.machine(),
                 "cpus": os.cpu_count(), "python": platform.python_version(),
                 "memory_bytes": os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")},
        "binaries_sha256": {n: hashlib.sha256(Path(p).read_bytes()).hexdigest()
                            for n, p in tools.items() if n != "tests"},
        "serve": SERVE, "deadline_s": deadline(tools),
        "cases": {c: {"probe_ms": TRACES[c][0], "jobs": list(map(asdict, TRACES[c][1]))}
                  for c in cases},
    }
    if args.suite:
        manifest.update(suite=args.suite, tests=tools["tests"])
    trials = []
    with args.output.open("x", encoding="utf-8") as out:
        print(json.dumps(manifest), file=out, flush=True)
        for block, case, arm in schedule(cases, arms, args.blocks, args.seed):
            try:
                data = trial(case, arm, tools)
            except (OSError, subprocess.SubprocessError, RuntimeError, ValueError) as exc:
                # An infrastructure failure invalidates this block. Keep an
                # explicit tombstone; never silently rerun a partial arm.
                print(json.dumps({"block": block, "case": case, "arm": arm,
                                  "error": type(exc).__name__}), file=out)
                raise
            data.update(block=block, case=case, arm=arm)
            trials.append(data)
            print(json.dumps(data), file=out, flush=True)
    print(json.dumps(summarize(manifest, trials), indent=2))


if __name__ == "__main__":
    main()
