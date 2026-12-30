"""Measure installed auto mode and direct execution on pinned Go projects."""

import argparse
import ctypes
import hashlib
import itertools
import json
import math
import os
import platform
import random
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import median

from compare import with_probe, probe_stats
from report import quantile

ARMS = ("direct", "current", "adaptive")
CASES = ("build", "fanout", "mixed")
PROJECTS = {
    "kernel": "bf8920464e9c8c59e456f054c3cd262ec996d3aa",
    "ripsaw": "c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6",
    "sync": "1f920df1e8fcf601d1aaf0f2ea500e1d2ccce105",
}
PERIOD = 2
METRICS = ("wall_ms", "foreground_p95_ms", "cpu_peak_pct", "rss_peak_mib", "small_ms")


def clock():
    return time.clock_gettime_ns(time.CLOCK_MONOTONIC)


def host_ticks():
    if platform.system() == "Linux":
        def read():
            with open("/proc/stat", encoding="ascii") as stream:
                ticks = list(map(int, stream.readline().split()[1:9]))
            return sum(ticks), ticks[3] + ticks[4]
    else:
        lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
        host = lib.mach_host_self()

        def read():
            ticks = (ctypes.c_uint32 * 4)()
            count = ctypes.c_uint32(4)
            if lib.host_statistics(host, 3, ticks, ctypes.byref(count)) or count.value != 4:
                raise RuntimeError("host CPU ticks unavailable")
            return sum(ticks), ticks[2]
    return read


def tree_rss(listing, roots):
    """Include server-owned processes even after they start new sessions."""
    children = {}
    rss = {}
    for line in listing.splitlines():
        pid, parent, size = map(int, line.split())
        children.setdefault(parent, []).append(pid)
        rss[pid] = size
    pending = list(roots)
    seen = set()
    while pending:
        pid = pending.pop()
        if pid not in seen:
            seen.add(pid)
            pending.extend(children.get(pid, ()))
    return sum(rss.get(pid, 0) for pid in seen)


def monitor(groups, stop, start, ticks, servers=None):
    samples = []
    stop.wait(max(0, (start - clock()) / 1e9))
    while not stop.is_set():
        before = clock()
        total, idle = ticks()
        if servers is not None:
            listing = subprocess.check_output(["ps", "-axo", "pid=,ppid=,rss="], timeout=4)
            rss = tree_rss(listing, groups.copy().union(servers))
        else:
            listing = subprocess.check_output(["ps", "-axo", "pgid=,rss="], timeout=4)
            live = groups.copy()
            rss = sum(int(v) for line in listing.splitlines() if len(line.split()) == 2
                      for pid, v in [line.split()] if int(pid) in live)
        samples.append((round((before - start) / 1e6, 3), total, idle, rss))
        stop.wait(max(0, .05 - (clock() - before) / 1e9))
    return samples


def validate_samples(samples, wall):
    if len(samples) < 3 or samples[-1][0] < wall:
        raise ValueError("incomplete host sampling")
    previous = (0, 0, 0)
    for ms, total, idle, rss in samples:
        if not all(math.isfinite(v) and v >= 0 for v in (ms, total, idle, rss)):
            raise ValueError("invalid host sample")
        t, ticks, waiting = previous
        if ms < t or not 0 <= idle - waiting <= total - ticks:
            raise ValueError("non-monotone host samples")
        previous = ms, total, idle


def peaks(samples):
    # Cumulative machine ticks, with each window spanning at least 200 ms.
    windows = []
    left = 0
    for i, (ms, total, idle, _) in enumerate(samples):
        while left + 1 < i and ms - samples[left + 1][0] >= 200:
            left += 1
        t, previous, previous_idle, _ = samples[left]
        if ms - t >= 200 and total > previous:
            windows.append(100 * (1 - (idle - previous_idle) / (total - previous)))
    if not windows or not max(s[3] for s in samples):
        raise RuntimeError("insufficient resource samples")
    return round(max(windows), 3), round(max(s[3] for s in samples) / 1024, 3)


def is_build(case, i):
    return i < 8 and (case == "build" or case == "mixed" and i % 4 < 2)


def task(case, i, out):
    if i == 8:
        return "sync", ["test", "-json", "-count=1", "-run", "^TestDo$", "./singleflight"]
    if is_build(case, i):
        project = "kernel" if i % 2 == 0 else "ripsaw"
        package = "./cmd/ak" if project == "kernel" else "./cmd/ripsaw"
        edit = ["-overlay", f"{out}.json"] if case == "mixed" else []
        return project, ["build", "-buildvcs=false", *edit, "-o", str(out), package]
    return "kernel", ["test", "-json", "-count=5", "-run", "^TestFiniteQueuesDrain$", "./internal/replay"]


def expected(case, i):
    if i == 8:
        return "TestDo", 1
    if not is_build(case, i):
        return "TestFiniteQueuesDrain", 5
    return ("agentkernel/cmd/ak" if i % 2 == 0 else "github.com/shreeve/ripsaw/cmd/ripsaw"), 1


def verify(case, i, output, data, env):
    name, count = expected(case, i)
    if is_build(case, i):
        if not output.is_file() or not os.access(output, os.X_OK):
            raise RuntimeError("missing fresh executable")
        subprocess.run([output, "version"], env=env, cwd=output.parent, stdout=subprocess.DEVNULL,
                       check=True, timeout=10)
        info = subprocess.check_output(["go", "version", "-m", output], env=env, cwd=output.parent,
                                       text=True, timeout=10)
        if ["path", name] not in [line.split() for line in info.splitlines()]:
            raise RuntimeError(f"wrong executable for {name}")
        return [name, 1]
    events = [json.loads(line) for line in data.splitlines()]
    passed = sum(e.get("Test") == name and e["Action"] == "pass" for e in events)
    if passed != count or not events or events[-1]["Action"] != "pass":
        raise RuntimeError(f"wrong result for {name}: {passed}/{count}")
    return [name, passed]


def execute(case, i, root, env, directory, start, groups, started, route):
    offset = 80 if i == 8 else 0
    user = "CLAUDE_CODE_SESSION_ID" if i == 8 else "CODEX_THREAD_ID"
    output = directory / f"output-{i}"
    project, args = task(case, i, output)
    command = route(i, args) if route else ["go", *args]
    if i == 8 and not started.wait(timeout=15):
        raise RuntimeError("initial burst did not launch")
    time.sleep(max(0, (start - clock()) / 1e9 + offset / 1000))
    launched = clock()
    with subprocess.Popen(command, cwd=root / project, env={**env, user: "session"},
                          start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE) as proc:
        groups.add(proc.pid)
        try:
            if len(groups) == 8:
                started.set()
            data, errors = proc.communicate(timeout=90)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            raise
        exited = clock()
        if proc.returncode:
            raise RuntimeError(f"{project} job {i} exit {proc.returncode}: {errors[-400:]!r}")
    if route and b"lock fallback" in errors.lower():
        raise RuntimeError("unexpected scheduler fallback")
    messages = [l for l in errors.decode().splitlines() if l.startswith("ak auto: ")]
    row = {"task": i, "project": project, "dispatched_ms": round((launched - start) / 1e6, 3), "offset_ms": offset,
           "exited_ms": round((exited - start) / 1e6, 3), "trace": messages}
    if route:
        row["background"] = b"ak priority: background=true" in errors.splitlines()
    return row, data, output


def prepare_edits(root, directory):
    # Invalidate only the command package in each worktree. The unique
    # source comment changes its input hash without changing its behavior.
    for i in range(8):
        if not is_build("mixed", i):
            continue
        output = directory / f"output-{i}"
        project, args = task("mixed", i, output)
        source = root / project / args[-1] / "main.go"
        edited = directory / f"edit-{i}.go"
        edited.write_bytes(source.read_bytes() + f"\n// {directory.name}-{i}\n".encode())
        Path(f"{output}.json").write_text(json.dumps({"Replace": {str(source): str(edited)}}))


def trial(root, env, case, arm, ticks, *, route=None, servers=None):
    groups = set()
    stop = threading.Event()
    results = []
    with tempfile.TemporaryDirectory(dir=env["HOME"]) as folder, ThreadPoolExecutor(10) as pool:
        if case == "mixed":
            prepare_edits(root, Path(folder))

        def launch(start):
            nonlocal samples
            # The last request is due at +80 ms, but must really be
            # submitted last even on a heavily loaded runner. Its latency
            # includes dispatch delay against the original deadline.
            started = threading.Event()
            observing = pool.submit(monitor, groups, stop, start, ticks, servers)
            try:
                futures = [pool.submit(execute, case, i, root, env, Path(folder), start, groups, started, route)
                           for i in range(9)]
                results.extend(f.result() for f in futures)
            finally:
                stop.set()
                end = (round((clock() - start) / 1e6, 3), *ticks(), 0)
                samples = [s for s in observing.result() if s[0] < end[0]]
                samples.append(end)
            return [r[0] for r in results]

        samples = []
        data = with_probe(PERIOD, env, launch, lead_ms=120, timeout=15)
        for i, (row, stdout, output) in enumerate(results):
            row["verified"] = verify(case, i, output, stdout, env)
            validate_job(case, arm, i, row)
    data["resources"] = samples
    return data


def validate_job(case, arm, i, row):
    project, _ = task(case, i, "")
    due = 80 if i == 8 else 0
    if (row["task"] != i or row["project"] != project or row["offset_ms"] != due
            or row["verified"] != list(expected(case, i))
            or not due <= row["dispatched_ms"] < row["exited_ms"] < math.inf):
        raise ValueError("wrong workload, outcome or timing")
    if arm == "direct":
        if row["trace"]:
            raise ValueError("unexpected wrapper")
        return {}
    who = "claude" if i == 8 else "codex"
    if len(row["trace"]) != 1:
        raise ValueError("missing or duplicate wrapper trace")
    route = dict(field.split("=", 1) for field in row["trace"][0].split() if "=" in field)
    if (route.get("tool") != "go" or route.get("mode") != "local" or route.get("agent") != who
            or not 0 <= int(route["waited_ms"]) <= row["exited_ms"] - row["dispatched_ms"]):
        raise ValueError("unexpected client route")
    if arm == "adaptive" and (route.get("policy") not in {"cpu", "balanced", "memory", "warning"}
                              or int(route["limit"]) < 1 or int(route["GOMAXPROCS"]) < 1):
        raise ValueError("missing adaptive decision")
    if arm == "current" and "policy" in route:
        raise ValueError("unexpected reference policy")
    return route


def metrics(data):
    rows = data["jobs"]
    probe = probe_stats(rows, data["probe_ms"], PERIOD)
    validate_samples(data["resources"], max(j["exited_ms"] for j in rows))
    cpu, rss = peaks(data["resources"])
    return dict(wall_ms=max(j["exited_ms"] for j in rows), foreground_p95_ms=probe["full_p95_ms"],
                cpu_peak_pct=cpu, rss_peak_mib=rss, small_ms=round(rows[8]["exited_ms"] - 80, 3))


def schedule(n, seed):
    rng = random.Random(seed)
    for block in range(n):
        if block % 6 == 0:
            orders = list(itertools.permutations(ARMS))
            rng.shuffle(orders)
        cases = list(CASES)
        rng.shuffle(cases)
        for case in cases:
            for arm in orders[block % 6]:
                yield block, case, arm


def paired_metric(values, seed, per_runner, candidate="adaptive"):
    n = len(values[candidate])
    result = {a: round(median(v), 3) for a, v in values.items()}
    for arm in values:
        if arm == candidate:
            continue
        diffs = [(new / old - 1) * 100 for new, old in zip(values[candidate], values[arm])]
        rng = random.Random(seed)
        groups = [diffs[i:i + per_runner] for i in range(0, n, per_runner)]
        resamples = [median(x for group in groups for x in rng.choices(group, k=per_runner))
                     for _ in range(2000)]
        result["vs_" + arm] = [round(x, 2) for x in
                               (median(diffs), quantile(resamples, .025), quantile(resamples, .975))]
    return result


def compare(rows, n, seed, per_runner):
    report = {}
    for case in CASES:
        stats = {arm: [metrics(rows[b, case, arm]) for b in range(n)] for arm in ARMS}
        decisions = Counter()
        checks = {}
        for arm in ARMS:
            waits = []
            last = early = 0
            gaps = []
            for b in range(n):
                run = rows[b, case, arm]
                jobs = run["jobs"]
                samples = run["resources"]
                gaps.extend(v[0] - u[0] for u, v in zip(samples, samples[1:]))
                last += jobs[8]["dispatched_ms"] >= max(j["dispatched_ms"] for j in jobs[:8])
                early += jobs[8]["exited_ms"] < max(j["exited_ms"] for j in jobs[:8])
                for i, job in enumerate(jobs):
                    route = validate_job(case, arm, i, job)
                    if route and i == 8:
                        waits.append(int(route["waited_ms"]))
                    if arm == "adaptive":
                        decisions["/".join(route[k] for k in ("policy", "limit", "GOMAXPROCS"))] += 1
            if last != n:
                raise ValueError("short session was not dispatched last")
            checks[arm] = dict(submitted_last=last, finished_before_batch=early,
                               short_queue_ms=median(waits) if waits else None,
                               max_sample_gap_ms=round(max(gaps), 3))
        report[case] = {"admissions": dict(decisions), "checks": checks}
        for metric in METRICS:
            values = {a: [s[metric] for s in stats[a]] for a in ARMS}
            report[case][metric] = paired_metric(values, seed, per_runner)
    return report


def load(path):
    with path.open(encoding="utf-8") as stream:
        meta = json.loads(next(stream))
        if (meta["projects"] != PROJECTS or meta["blocks"] not in range(6, 61, 6)
                or meta["clients"]["adaptive"] == meta["clients"]["current"]):
            raise ValueError("unexpected projects, clients or block count")
        rows = {}
        for line in stream:
            record = json.loads(line)
            key = record["block"], record["case"], record["arm"]
            if key in rows or len(record["jobs"]) != 9:
                raise ValueError("incomplete or duplicate work")
            rows[key] = record
        if list(rows) != list(schedule(meta["blocks"], meta["seed"])):
            raise ValueError("incomplete campaign")
        return meta, rows


def summarize(paths):
    """Pair within a runner, preserving its block count on every bootstrap draw."""
    rows = {}
    seeds = set()
    baseline = None
    for path in paths:
        meta, block = load(path)
        if baseline is None:
            baseline = meta
        fields = ("blocks", "host", "clients", "candidate", "go", "projects")
        if meta["seed"] in seeds or any(meta[k] != baseline[k] for k in fields):
            raise ValueError("duplicate seed or incompatible campaign")
        offset = len(seeds) * meta["blocks"]
        seeds.add(meta["seed"])
        rows.update({(b + offset, c, a): record for (b, c, a), record in block.items()})
    return compare(rows, len(paths) * baseline["blocks"], baseline["seed"], baseline["blocks"])


def measure(args):
    root = args.root.resolve()
    tools = {a: (root / a / "bin/ak").resolve() for a in ("current", "adaptive")}
    path = str(Path(shutil.which("go")).parent) + os.pathsep + os.defpath
    ticks = host_ticks()
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="ak-compare-") as tmp:
        shared = {"PATH": path, "GOCACHE": str(Path(tmp) / "go-cache"), "SHELL": "/bin/zsh",
                  "GOWORK": "off", "GOTOOLCHAIN": "local", "GOPATH": str(Path(tmp) / "go"),
                  "GOFLAGS": "", "GOPROXY": "off", "AK_AUTO_TRACE": "1", "LC_ALL": "C"}
        envs = {}
        for arm in ARMS:
            home = Path(tmp) / arm
            home.mkdir(mode=0o700)
            env = dict(shared, HOME=str(home), RIPSAW_HOME=str(home))
            if arm != "direct":
                subprocess.run([tools[arm], "auto", "install", "--shell", "zsh"], cwd=home, env=env,
                               timeout=10, check=True, stdout=subprocess.DEVNULL)
                env["PATH"] = str(home / ".local/share/agentkernel/auto/shims") + os.pathsep + path
            envs[arm] = env
        meta = {"blocks": args.blocks, "seed": args.seed, "projects": PROJECTS,
                "candidate": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root / "adaptive",
                                                     text=True).strip(),
                "go": subprocess.check_output(["go", "version"], text=True).strip(),
                "host": [platform.system(), platform.machine(), os.cpu_count()],
                "clients": {k: hashlib.sha256(v.read_bytes()).hexdigest() for k, v in tools.items()}}
        for name, ref in PROJECTS.items():
            if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root / name, text=True).strip() != ref:
                raise ValueError("unexpected workload revision")
        print("campaign", json.dumps(meta), flush=True)
        # Prime the shared build cache for every target. The timed builds
        # still have to link and produce a unique runnable executable.
        for case, i in (("build", 0), ("build", 1), ("fanout", 0), ("fanout", 8)):
            output = Path(tmp) / f"warm-{i}"
            project, cmd = task(case, i, output)
            stdout = subprocess.check_output(["go", *cmd], env=envs["direct"], cwd=root / project)
            verify(case, i, output, stdout, envs["direct"])
        with args.output.open("x", encoding="utf-8") as stream:
            print(json.dumps(meta), file=stream, flush=True)
            for b, case, arm in schedule(args.blocks, args.seed):
                row = trial(root, envs[arm], case, arm, ticks)
                print(json.dumps(dict(row, block=b, case=case, arm=arm)), file=stream, flush=True)
                stats = metrics(row)
                wait = validate_job(case, arm, 8, row["jobs"][8]).get("waited_ms", "")
                print("BLOCK", ",".join(map(str, [b, case, arm, *stats.values(), wait])), flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root", type=Path)
    p.add_argument("--output", type=Path)
    p.add_argument("--blocks", type=int, default=6)
    p.add_argument("--seed", type=int, default=3117)
    p.add_argument("--report", type=Path, nargs="+")
    args = p.parse_args()
    if not args.report:
        if not args.root or not args.output or args.blocks not in range(6, 61, 6):
            p.error("specify --root and --output with 6 to 60 blocks in multiples of six")
        measure(args)
    result = summarize(args.report or [args.output])
    for case in CASES:
        print("RESULT", case, json.dumps(result[case]))


if __name__ == "__main__":
    main()
