"""Pair fixed arrivals through direct, stock, tuned and candidate clients."""

import argparse
import gzip
import hashlib
import json
import math
import os
import platform
import random
import re
import select
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import asdict, replace
from pathlib import Path
from statistics import median

import benchmark as b
import report

CASES = dict(b.TRACES,
             stream=(2, [replace(job, offset_ms=i * 200) for i in range(4)
                         for job in b.TRACES["mixed"][1]]),
             interact=(2, [b.Job(root, lanes=2, units=90) for root in ("a", "b", "a", "b")]
                       + [b.Job("b", offset_ms=100, units=1)]))
DEFAULT = ("direct", "stock", "tuned", "candidate")
TUNING = {f"tune{ms}": ms for ms in (50, 100, 200, 500)}
ARMS = DEFAULT + ("previous", "alternate", "fixed1", "fixed2", "fixed4", "tuned_fg", *TUNING)
MAX_BLOCKS = 600
PROBE = Path(__file__).resolve().with_name("probe.py")
PIN = {"v0.5.7", "c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6"}


def sample_count(jobs, period):
    return math.ceil(max(j["exited_ms"] for j in jobs) / period)


def case_spec(case):
    period, jobs = CASES[case]
    return {"probe_ms": period, "jobs": list(map(asdict, jobs))}


def probe_stats(jobs, samples, period):
    count = sample_count(jobs, period)
    if count <= 0 or len(samples) != max(100, count) or not all(
            math.isfinite(value) and value >= 0 for value in samples):
        raise ValueError("incomplete or invalid probe stream")
    intervals = [(j["entered_ms"], j["finished_ms"]) for j in jobs if "entered_ms" in j]
    if any(not 0 <= start <= end <= count * period for start, end in intervals):
        raise ValueError("payload outside the probe window")
    busy = {i for start, end in intervals for i in range(math.ceil(start / period),
                                                         math.ceil(end / period))}
    # Time when at least two payloads were simultaneously inside their work.
    active, last, overlap = 0, 0, 0
    for t, delta in sorted((t, d) for a, z in intervals for t, d in ((a, 1), (z, -1))):
        if active >= 2:
            overlap += t - last
        active += delta
        last = t
    return {"opening_p95_ms": report.quantile(samples[:100], .95),
            "full_p95_ms": report.quantile(samples[:count], .95), "full_n": count,
            "late_p95_ms": report.quantile(samples[100:count], .95) if count > 100 else None,
            "late_n": max(0, count - 100),
            "busy_p95_ms": report.quantile([samples[i] for i in busy], .95) if busy else None,
            "busy_n": len(busy), "opening_busy_n": sum(i < 100 for i in busy),
            "overlap_ms": round(overlap, 3)}


def scheduled_job(case, profile, job, last):
    # A stronger native control can put explicitly interactive work in a
    # dedicated project account without changing the command or arrival.
    if profile.get("foreground_account") and case == "interact" and last:
        return replace(job, root="foreground")
    return job


def with_probe(period, env, launch, *, lead_ms=10, timeout=5):
    """Keep independent foreground arrivals running through the very last exit."""
    with subprocess.Popen([sys.executable, "-I", "-S", str(PROBE), str(period)], env=env,
                          cwd=env["HOME"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as proc:
        try:
            if not select.select([proc.stdout], [], [], 5)[0] or proc.stdout.readline() != b"ready\n":
                raise RuntimeError("probe startup failed")
            start = b.now() + lead_ms * 1_000_000
            proc.stdin.write(f"{start}\n".encode())
            proc.stdin.flush()
            rows = launch(start)
            count = max(100, sample_count(rows, period))
            output, _ = proc.communicate(f"{count}\n".encode(), timeout=timeout)
            if proc.returncode:
                raise RuntimeError("foreground probe failed")
            samples = json.loads(output)
            probe_stats(rows, samples, period)
            return {"jobs": rows, "probe_ms": samples}
        finally:
            if proc.poll() is None:
                proc.kill()


def run_trace(case, profile, tools, env):
    period, jobs = CASES[case]
    client = profile["client"]
    width = int(client[-1]) if client.startswith("fixed") else len(jobs)

    def launch(start):
        with ThreadPoolExecutor(width) as pool:
            futures = []
            for i, job in enumerate(jobs):
                job = scheduled_job(case, profile, job, i == len(jobs) - 1)
                delay = (start - b.now()) / 1e9 + job.offset_ms / 1000
                if delay > 0:
                    time.sleep(delay)
                flags = profile.get("run_flags", [])
                if profile.get("interactive") and case == "interact" and i == len(jobs) - 1:
                    flags = flags + ["--interactive"]
                futures.append(pool.submit(b.execute, client, job, tools, start, env,
                                           ak_options=flags))
            return [future.result() for future in futures]

    return with_probe(period, env, launch)


def snapshot(home):
    # Stock status --json drops the extension's unknown fields. Read protocol
    # 1 only before and after timing. No observation can auto-start a pool.
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(3)
        conn.connect(os.path.join(home, "pool.sock"))
        conn.sendall(b'\x01{"Op":"status"}\n')
        with conn.makefile("rb") as stream:
            return json.loads(stream.readline(1 << 20))["status"]


def policy(profile):
    if not profile["host_idle"]:
        return "budget"
    return "strict" if "--ak-burst=false" in profile["serve_flags"] else "balanced"


@contextmanager
def server(profile, tools, env):
    """One fully identified, non-autostarted, disposable server per arm."""
    with tempfile.TemporaryFile() as trace:
        proc = subprocess.Popen([tools[profile["server"]], "serve", *profile["serve_flags"]],
                                cwd=env["HOME"], env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=trace)
        try:
            deadline = time.monotonic() + 6
            while proc.poll() is None and time.monotonic() < deadline:
                try:
                    status = snapshot(env["HOME"])
                except (FileNotFoundError, ConnectionRefusedError):
                    status = {}
                if status.get("running") and status.get("host") is not None:
                    break
                time.sleep(.02)
            else:
                raise RuntimeError("private server or host counters did not become ready")
            observed = (status["pid"], status["budget"], status["max_live"], status["sample_ms"],
                        status["disk"]["mode"], status["accounting"], "host_idle" in status)
            expected = (proc.pid, profile["cpus"], profile["max_live"], profile["sample_ms"],
                        "observe", "session", profile["host_idle"])
            versions = PIN if profile["server"] == "ripsaw" else {"akpool-v1"}
            if observed != expected or status["pool_version"] not in versions or status.get("starts") != 0:
                raise RuntimeError("unexpected pool identity, limits or counters")
            if profile["server"] == "pool" and status.get("ak_profile") != policy(profile):
                raise RuntimeError("unexpected candidate policy")
            yield trace, status
            if proc.poll() is not None:
                raise RuntimeError("pool exited during trial")
        finally:
            if proc.poll() is None:
                try:
                    subprocess.run([tools["ripsaw"], "stop"], cwd=env["HOME"], env=env,
                                   capture_output=True, timeout=3, check=True)
                    proc.wait(timeout=3)
                except (subprocess.SubprocessError, OSError):
                    # A timed-out client may still be draining. Request the
                    # server's ordinary group cleanup before a last-resort kill.
                    proc.terminate()
                    try:
                        proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()
                        raise RuntimeError("private pool failed to drain") from None


def trial(case, profile, tools):
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="ak-compare-") as home:
        env = {"HOME": home, "TMPDIR": home, "RIPSAW_HOME": home, "PATH": os.defpath}
        if "server" not in profile:
            return run_trace(case, profile, tools, env)
        env.update(AK_RIPSAW=tools["ripsaw"],
                   PATH=os.path.dirname(tools["ripsaw"]) + os.pathsep + os.defpath)
        active = dict(tools, ak=tools.get(profile.get("executable", "ak")))
        with server(profile, tools, env) as (trace, status):
            data = run_trace(case, profile, active, env)
            final = snapshot(home)
            if any(status[k] != final[k] for k in ("pid", "pool_started_ms", "pool_version")):
                raise RuntimeError("pool changed during timing")
            text = os.pread(trace.fileno(), (1 << 20) + 1, 0)
            if len(text) > (1 << 20):
                raise ValueError("truncated server trace")
            data["pool"] = b.annotate(text.decode(errors="replace").splitlines(), status, data["jobs"])
            data["pool"].update(host_busy=status["host"].get("busy"), starts=final["starts"],
                                cpus=status["budget"],
                                max_live=status["max_live"], sample_ms=status["sample_ms"],
                                disk=status["disk"]["mode"])
            if profile["server"] == "pool":
                data["pool"].update({k: final[k] for k in ("ak_profile", "ak_interactive",
                                     "ak_overlaps", "ak_inline_starts", "ak_protecting")})
                data["pool"]["initial_protecting"] = status["ak_protecting"]
                data["pool"].update({k: final[k] for k in (
                    "ak_nice", "ak_nice_starts", "ak_native", "ak_reserve") if k in final})
            return data


def profile_for(arm, args):
    if arm == "direct" or arm.startswith("fixed"):
        return {"client": arm}
    candidate = arm in ("candidate", "alternate")
    calibrated = arm in TUNING or arm in ("tuned", "tuned_fg")
    idle = not calibrated
    if candidate:
        idle = (bool(args.pool_binary) if args.candidate_host_idle is None
                else args.candidate_host_idle == "true")
    prefix = "candidate" if candidate else "tuned" if calibrated else "stock"
    ms = TUNING.get(arm) or getattr(args, prefix + "_sample_ms") or args.sample_ms
    if arm == "alternate" and args.alternate_sample_ms is not None:
        ms = args.alternate_sample_ms
    cli = "session" if arm == "stock" or calibrated else "ak_session"
    flags = [f"--cpus={args.cpus}", f"--max={args.max_live}", f"--sample={ms}ms",
             "--disk=observe", "--host-idle=" + str(idle).lower(),
             "--cgroup=off", "--idle=30s", "--trace"]
    if candidate:
        flags.extend(args.alternate_serve_flag if arm == "alternate" and args.alternate_serve_flag
                     else args.candidate_serve_flag)
    profile = {"client": cli, "server": "pool" if candidate and args.pool_binary else "ripsaw",
               "serve_flags": flags, "cpus": args.cpus, "max_live": args.max_live,
               "sample_ms": ms, "host_idle": idle}
    if candidate:
        profile.update(run_flags=getattr(args, arm + "_flag"),
                       interactive=arm == "candidate" and args.interactive,
                       executable="alternate" if arm == "alternate" and args.alternate_ak else "ak",
                       client="ak_session" if args.candidate_group_by == "session" else "ak")
    if arm == "tuned_fg":
        profile["foreground_account"] = True
    if arm == "previous":
        profile.update(executable="previous",
                       client="ak_session" if args.previous_group_by == "session" else "ak")
    return profile


def measurements(case, jobs, probe):
    elapsed = max(j["exited_ms"] for j in jobs)
    values = {"elapsed_ms": elapsed, "units_min": 60000 * len(jobs) / elapsed,
              "max_wait_ms": max(j["wait_ms"] for j in jobs), **probe}
    if "pool_queue_launch_ms" in jobs[0]:
        values["max_queue_ms"] = max(j["pool_queue_launch_ms"] for j in jobs)
    if case in ("fanout", "interact"):
        values.update(small_wait_ms=jobs[-1]["wait_ms"],
                      small_response_ms=jobs[-1]["exited_ms"] - CASES[case][1][-1].offset_ms,
                      large_elapsed_ms=max(j["exited_ms"] for j in jobs[:-1]))
    return values


def summary_key(metric):
    return (metric[:-3] + "_p95_ms" if metric in ("small_wait_ms", "small_response_ms")
            else "median_" + metric)


def paired(a, b_rows, seed):
    result = {}
    rng = random.Random(seed)
    guard = {"no_failures": True}
    confident = {"no_failures": True}
    for name in ("units_min", "elapsed_ms", "opening_p95_ms", "full_p95_ms", "busy_p95_ms",
                 "large_elapsed_ms", "small_wait_ms", "small_response_ms"):
        if name not in a[0]:
            continue
        values = [r[name] for r in a]
        control = [r[name] for r in b_rows]
        if None in values or None in control:
            guard[name] = False
            confident[name] = False
            continue
        # Use absolute units only when the comparison duration is near zero.
        probe = name in ("opening_p95_ms", "full_p95_ms", "busy_p95_ms")
        metric = "probe_p95_ms" if probe and median(control) < 1 else name
        if probe and metric == name and min(control) > 0:
            metric = name.removesuffix("_ms")
        key, delta = report.paired_metric(metric, values, control, rng, rounded=False)
        if metric == "probe_p95_ms":
            key = name[:-3] + "_delta_ms"
        result[key] = report.display(delta)
        if name != "opening_p95_ms":
            limit = 0.05 if key.endswith("_delta_ms") else 10 if name == "large_elapsed_ms" else 5
            # Decide from raw estimates. Allow only floating-point noise
            # at the threshold, before rounding values for publication.
            limit += 1e-12
            higher = name == "units_min"
            guard[name] = (-delta["estimate"] if higher else delta["estimate"]) <= limit
            confident[name] = ("ci95" in delta and
                               (-delta["ci95"][0] if higher else delta["ci95"][1]) <= limit)
    result["guardrails"] = guard
    result["guardrails_ci95"] = confident
    return result


def describe(case, rows):
    jobs = [j for t in rows for j in t["jobs"]]
    failures = [j["error"] for j in jobs if j["error"]]
    stats = {"jobs": len(jobs), "completed": len(jobs) - len(failures),
             "failures": {e: failures.count(e) for e in sorted(set(failures))},
             "eligible": not failures,
             "complete_blocks": sum(all(not j["error"] for j in row["jobs"]) for row in rows)}
    if failures:
        return stats, None
    data = [measurements(case, t["jobs"], probe_stats(t["jobs"], t["probe_ms"], CASES[case][0]))
            for t in rows]
    for name in data[0]:
        values = [d[name] for d in data]
        if None not in values:
            agg = report.quantile(values, .95) if name.startswith("small_") else median(values)
            stats[summary_key(name)] = round(agg, 3)
    stats["busy_blocks"] = sum(r["busy_n"] > 0 for r in data)
    stats["opening_busy_blocks"] = sum(r["opening_busy_n"] > 0 for r in data)
    stats["overlapping_blocks"] = sum(r["overlap_ms"] > 0 for r in data)
    if "pool" in rows[0]:
        stats["multiple_starts_before_sample"] = sum(
            row["pool"]["starts_before_sample"] > 1 for row in rows)
        if "ak_profile" in rows[0]["pool"]:
            for key in ("ak_overlaps", "ak_inline_starts", "ak_protecting"):
                stats[key] = sum(row["pool"][key] for row in rows)
            if "ak_nice_starts" in rows[0]["pool"]:
                stats["ak_nice_starts"] = sum(row["pool"]["ak_nice_starts"] for row in rows)
    if case in ("fanout", "interact"):
        if "pool" in rows[0]:
            stats["small_received_last"] = sum(
                t["jobs"][-1]["run"] == len(t["jobs"]) for t in rows)
        stats["small_entered_before_last_background_exit"] = sum(
            t["jobs"][-1]["entered_ms"] < max(j["exited_ms"] for j in t["jobs"][:-1]) for t in rows)
    return stats, data


def summarize(meta, trials):
    if meta["schema"] == 1:
        return report.summarize(meta, trials)
    if meta["schema"] != "compare-v1":
        raise ValueError("unsupported comparison schema")
    cases, profiles, blocks = meta["cases"], meta["profiles"], meta["blocks"]
    if (not cases or not profiles or not 1 <= blocks <= MAX_BLOCKS or not set(profiles) <= set(ARMS)
            or any(c not in CASES or cases[c] != case_spec(c) for c in cases)):
        raise ValueError("missing comparison manifest")
    expected = {(c, a, i) for c in cases for a in profiles for i in range(blocks)}
    index = {}
    for row in trials:
        key = case, arm, _ = row["case"], row["arm"], row["block"]
        if key not in expected or key in index or "error" in row:
            raise ValueError("unexpected, incomplete or duplicate trial")
        period, schedule = CASES[case]
        jobs = row["jobs"]
        if len(jobs) != len(schedule) or ("pool" in row) != ("server" in profiles[arm]):
            raise ValueError("truncated trial or missing pool evidence")
        if "pool" in row:
            pool, profile = row["pool"], profiles[arm]
            if (any(pool[k] != profile[k] for k in ("cpus", "max_live", "sample_ms"))
                    or pool["accounting"] != "session" or pool["disk"] != "observe"
                    or (not any(j["error"] for j in jobs) and pool["starts"] != len(jobs))
                    or (pool["initial_host_idle"] is not None) != profile["host_idle"]):
                raise ValueError("server parameters changed")
            if profile["server"] == "pool":
                enabled = "--ak-interactive=true" in profile["serve_flags"]
                nice = next((int(f.split("=")[1]) for f in profile["serve_flags"]
                             if f.startswith("--ak-nice=")), 0)
                if "ak_nice" in pool and pool["ak_nice"] != nice:
                    raise ValueError("candidate background priority differs")
                if (pool["version"] != "akpool-v1" or pool["ak_interactive"] != enabled
                        or pool["ak_profile"] != policy(profile)):
                    raise ValueError("candidate pool not configured as requested")
            elif pool["version"] not in PIN:
                raise ValueError("unexpected stock pool version")
        seen = set()
        for j, job in zip(jobs, schedule):
            if not math.isfinite(j["exited_ms"]) or j["exited_ms"] <= 0:
                raise ValueError("invalid exit time")
            if j["error"] is not None:
                if not isinstance(j["error"], str) or not j["error"]:
                    raise ValueError("invalid error record")
                continue
            if (j["exit"] != 0 or not math.isfinite(j["wait_ms"])
                    or not 0 <= j["dispatched_ms"] <= j["entered_ms"] <= j["finished_ms"] <= j["exited_ms"]
                    or abs(j["wait_ms"] - j["entered_ms"] + job.offset_ms) > .002
                    or j["finished_ms"] - j["entered_ms"] < job.wait_ms - .002
                    or ("pool" in row) != (j["run"] > 0)
                    or ("pool" in row and (j["run"] in seen or j.get("pool_queue_launch_ms", -1) < 0))):
                raise ValueError("invalid completion evidence")
            seen.add(j["run"])
        probe_stats(jobs, row["probe_ms"], period)
        index[key] = row
    if set(index) != expected:
        raise ValueError("incomplete paired blocks")
    out = {"blocks": blocks, "cases": {}}
    for case in cases:
        stats, complete = {}, {}
        for arm in profiles:
            rows = [index[case, arm, i] for i in range(blocks)]
            stats[arm], data = describe(case, rows)
            if data:
                complete[arm] = data
        result = out["cases"][case] = {"by_arm": stats}
        for target in ("candidate", "alternate"):
            if target in complete:
                result[target + "_minus_baseline"] = {
                    other: paired(complete[target], data, meta["seed"])
                    for other, data in complete.items() if other != target
                }
    return out


def flag(value):
    if not re.fullmatch(r"--[a-z][a-z0-9-]*(?:=[A-Za-z0-9.,_-]+)?", value):
        raise argparse.ArgumentTypeError("expected one long option without paths or spaces")
    if value.split("=")[0] in ("--trust-pool", "--direct", "--project", "--session", "--lock",
                              "--group-by", "--interactive", "--dry-run", "--id-file"):
        raise argparse.ArgumentTypeError("reserved test option")
    return value


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--report", type=Path, help="summarize existing JSONL or JSONL.gz")
    p.add_argument("--output", type=Path, help="new raw measurement file")
    p.add_argument("--blocks", type=int, default=1)
    p.add_argument("--seed", type=int, default=2702)
    p.add_argument("--cases", default=",".join(b.TRACES), help=", ".join(CASES))
    p.add_argument("--strategies", help=", ".join(ARMS))
    p.add_argument("--ak", default="ak")
    p.add_argument("--ripsaw", default="ripsaw")
    p.add_argument("--previous", help="separate prior ak client")
    p.add_argument("--pool-binary", help="candidate server executable with serve subcommand")
    p.add_argument("--alternate-ak")
    p.add_argument("--candidate-host-idle", choices=["true", "false"])
    p.add_argument("--candidate-group-by", choices=["project", "session"], default="session")
    p.add_argument("--previous-group-by", choices=["project", "session"], default="session")
    p.add_argument("--interactive", action="store_true",
                   help="request --interactive for the single candidate interact short job")
    for option in ("candidate-flag", "alternate-flag", "candidate-serve-flag", "alternate-serve-flag"):
        p.add_argument("--" + option, action="append", type=flag, default=[])
    p.add_argument("--cpus", type=int, default=2)
    p.add_argument("--max-live", type=int, default=2)
    for name in ("sample-ms", "stock-sample-ms", "tuned-sample-ms", "candidate-sample-ms"):
        p.add_argument("--" + name, type=int, default=50 if name == "sample-ms" else None)
    p.add_argument("--alternate-sample-ms", type=int, help="override only the alternate server's period")
    args = p.parse_args()
    if args.report:
        reader = gzip.open if args.report.suffix == ".gz" else open
        with reader(args.report, "rt", encoding="utf-8") as stream:
            print(json.dumps(summarize(json.loads(next(stream)), map(json.loads, stream)), indent=2))
        return
    cases = args.cases.split(",")
    arms = args.strategies.split(",") if args.strategies else list(DEFAULT)
    if not args.strategies and args.previous:
        arms.append("previous")
    if not args.strategies and (args.alternate_ak or args.alternate_flag or args.alternate_serve_flag
                                or args.alternate_sample_ms is not None):
        arms.append("alternate")
    for chosen, allowed in ((cases, set(CASES)), (arms, set(ARMS))):
        if len(set(chosen)) != len(chosen) or not set(chosen) <= allowed:
            p.error("expected distinct choices from " + ", ".join(sorted(allowed)))
    if not args.output or not 1 <= args.blocks <= MAX_BLOCKS or not 1 <= args.cpus <= 256 or not 1 <= args.max_live <= 256:
        p.error("require --output, 1..600 blocks and 1..256 CPUs and slots")
    if any(x is not None and not 10 <= x <= 1000 for x in
           (args.sample_ms, args.stock_sample_ms, args.tuned_sample_ms, args.candidate_sample_ms,
            args.alternate_sample_ms)):
        p.error("sample periods must be 10..1000 ms")
    if "previous" in arms and not args.previous:
        p.error("--previous is required for the previous arm")
    if any(not f.startswith("--ak-") for f in args.candidate_serve_flag + args.alternate_serve_flag):
        p.error("only --ak-* additional server flags are permitted")
    for flags in (args.candidate_flag, args.alternate_flag, args.candidate_serve_flag, args.alternate_serve_flag):
        if len({f.partition("=")[0] for f in flags}) != len(flags):
            p.error("do not specify a candidate option twice")
    if args.interactive and "--ak-interactive=true" not in args.candidate_serve_flag:
        p.error("--interactive requires --candidate-serve-flag=--ak-interactive=true")
    profiles = {a: profile_for(a, args) for a in arms}
    tools = {}
    for key, value in (("ak", args.ak), ("ripsaw", args.ripsaw), ("previous", args.previous),
                       ("pool", args.pool_binary), ("alternate", args.alternate_ak)):
        needed = key == "ripsaw" and any("server" in s for s in profiles.values())
        if needed or any(s.get("executable") == key or s.get("server") == key for s in profiles.values()):
            path = shutil.which(value)
            if not path:
                p.error(f"missing {key} executable")
            tools[key] = str(Path(path).absolute())
    sources = {**tools, "work": b.WORK[3], "probe": PROBE, "compare": __file__,
               "benchmark": b.__file__, "report": report.__file__}
    meta = {"schema": "compare-v1", "blocks": args.blocks, "seed": args.seed, "profiles": profiles,
            "deadline_s": b.deadline(tools),
            "host": {"os": platform.system(), "release": platform.release(), "arch": platform.machine(),
                     "cpus": os.cpu_count(), "python": platform.python_version(),
                     "memory_bytes": os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE"),
                     "nice": os.getpriority(os.PRIO_PROCESS, 0)},
            "sha256": {k: hashlib.sha256(Path(v).read_bytes()).hexdigest() for k, v in sources.items()},
            "cases": {c: case_spec(c) for c in cases}}
    trials = []
    with args.output.open("x", encoding="utf-8") as out:
        print(json.dumps(meta), file=out, flush=True)
        for block, case, arm in b.schedule(cases, arms, args.blocks, args.seed):
            try:
                row = trial(case, profiles[arm], tools)
            except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as exc:
                print(json.dumps({"case": case, "block": block, "arm": arm,
                                  "error": type(exc).__name__}), file=out)
                raise
            row.update(block=block, case=case, arm=arm)
            print(json.dumps(row), file=out, flush=True)
            trials.append(row)
    summary = summarize(meta, trials)
    print(json.dumps(summary, indent=2))
    if any(not value["eligible"] for case, result in summary["cases"].items()
           for arm, value in result["by_arm"].items()
           if not (case == "locks" and "server" not in profiles[arm]
                   and set(value["failures"]) == {"conflict"})):
        raise SystemExit("A required arm failed. Raw data and successful controls were retained.")


if __name__ == "__main__":
    main()
