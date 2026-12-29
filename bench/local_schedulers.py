"""Compare explicit invocation of four schedulers on the same mixed projects."""

import argparse
import json
import os
import platform
import random
import shutil
import subprocess
import tempfile
import time
from collections import Counter
from contextlib import contextmanager
from pathlib import Path

import auto_projects as project
import compare

ARMS = ("direct", "hostslot", "ripsaw", "ak")
HOSTSLOT = "91c979692809865b356482dd8b160a56bb85ae55"
REVISIONS = dict(project.PROJECTS, hostslot=HOSTSLOT)
POOL = dict(server="ripsaw", cpus=2, max_live=2, sample_ms=200, host_idle=False,
            serve_flags=["--cpus=2", "--max=2", "--sample=200ms", "--disk=observe",
                         "--host-idle=false", "--cgroup=off", "--idle=30s", "--trace"])


def schedule(blocks, seed):
    # Balanced four-treatment crossover. Every arm occupies each position
    # once and immediately follows each other arm once per four blocks.
    rng = random.Random(seed)
    for start in range(0, blocks, 4):
        order = list(ARMS)
        rng.shuffle(order)
        for row in range(4):
            for i in (0, 1, 3, 2):
                yield start + row, order[(row + i) % 4]


def command(tools, arm, i, args):
    source = "claude" if i == 8 else "codex"
    cmd = ["go", *args]
    if arm == "direct":
        return cmd
    if arm == "ak":
        return [tools[arm], "exec", "--", *cmd]
    if arm == "ripsaw":
        return [tools[arm], "run", "-j", source + ":go", "--name", f"task-{i}", "--", *cmd]
    if arm == "hostslot":
        return [tools[arm], "run", "--priority", "background", "--source", source,
                "--as", f"go {args[0]} {args[-1]}", "--", *cmd]
    raise ValueError("unknown client")


def daemon_status(binary, env):
    return json.loads(subprocess.check_output([binary, "status", "--json"], timeout=4, env=env,
                                              cwd=env["HOME"]))


@contextmanager
def hostslot(binary, env):
    with subprocess.Popen([binary, "daemon", "--idle=0"], cwd=env["HOME"], env=env,
                          stdout=subprocess.DEVNULL, stdin=subprocess.DEVNULL) as proc:
        try:
            deadline = time.monotonic() + 8
            while proc.poll() is None and time.monotonic() < deadline:
                state = daemon_status(binary, env)
                if state["mode"] == "daemon" and state.get("pid") == proc.pid:
                    if state.get("recent"):
                        raise RuntimeError("Hostslot history not empty")
                    break
                time.sleep(.05)
            else:
                raise RuntimeError("private Hostslot daemon did not start")
            yield proc.pid
            final = daemon_status(binary, env)
            recent = final.get("recent", [])
            if (proc.poll() is not None or final.get("pid") != proc.pid or final["mode"] != "daemon"
                    or Counter(r["source"] for r in recent) != {"codex": 8, "claude": 1}
                    or any(r["outcome"] != "ok" or r["exitCode"] for r in recent)):
                raise RuntimeError(f"missing Hostslot completion receipts ({len(recent)}/9)")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()


@contextmanager
def scheduler(arm, tools, env):
    if arm == "hostslot":
        with hostslot(tools[arm], env) as pid:
            yield [pid]
    elif arm == "ripsaw":
        with compare.server(POOL, tools, env) as (_, initial):
            yield [initial["pid"]]
            final = compare.snapshot(env["HOME"])
            if (final["starts"] != 9 or any(final[k] != initial[k]
                                            for k in ("pid", "pool_started_ms", "pool_version"))):
                raise RuntimeError("Ripsaw identity or admission count changed")
            history = Path(env["HOME"]) / "jobs.jsonl"
            rows = [json.loads(line) for line in history.read_text().splitlines()]
            if (len(rows) != 9 or {r["name"] for r in rows} != {f"task-{i}" for i in range(9)}
                    or any(r["done"] != 1 or r["failed"] or r["count"] != 1 or r["exit_code"]
                           or r["outcome"] != "succeeded" for r in rows)):
                raise RuntimeError("invalid Ripsaw completion history")
    else:
        if arm == "ak":
            subprocess.run([tools[arm], "auto", "install", "--no-hooks"], cwd=env["HOME"],
                           env=env, stdout=subprocess.DEVNULL, check=True, timeout=10)
        yield []


def measure(root, output, blocks, seed):
    tools = {name: str(root / "bin" / name) for name in ARMS if name != "direct"}
    for name, revision in REVISIONS.items():
        if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root / name,
                                   text=True).strip() != revision:
            raise ValueError(f"unexpected checkout for {name}")
    meta = dict(blocks=blocks, seed=seed, projects=REVISIONS, pool=POOL,
                candidate=subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root / "adaptive",
                                                  text=True).strip(),
                go=subprocess.check_output(["go", "version"], text=True).strip(),
                host=[platform.system(), platform.machine(), os.cpu_count()])
    ticks = project.host_ticks()
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="aks-") as folder:
        env = dict(HOME=folder, SHELL="/bin/sh", GOCACHE=folder + "/cache", GOPATH=folder + "/gopath",
                   GOPROXY="off", GOWORK="off", GOTOOLCHAIN="local", AK_AUTO_TRACE="1", LC_ALL="C",
                   PATH=str(Path(shutil.which("go")).parent) + os.pathsep + os.defpath)
        for case, i in (("build", 0), ("build", 1), ("fanout", 0), ("fanout", 8)):
            path = Path(folder) / f"warm-{i}"
            name, args = project.task(case, i, path)
            data = subprocess.check_output(["go", *args], cwd=root / name, env=env)
            project.verify(case, i, path, data, env)
        with output.open("x", encoding="utf-8") as stream:
            print(json.dumps(meta), file=stream, flush=True)
            print("CAMPAIGN", json.dumps(meta), flush=True)
            for b, arm in schedule(blocks, seed):
                print("START", b, arm, flush=True)
                with tempfile.TemporaryDirectory(dir=folder) as home:
                    trial_env = dict(env, HOME=home, HOSTSLOT_HOME=home, RIPSAW_HOME=home)
                    with scheduler(arm, tools, trial_env) as pids:
                        data = project.trial(root, trial_env, "mixed", route_kind(arm), ticks,
                                             route=lambda i, args: command(tools, arm, i, args),
                                             servers=pids)
                    print(json.dumps(dict(data, arm=arm, block=b)), file=stream, flush=True)
                    print("BLOCK", ",".join(map(str, [b, arm, *project.metrics(data).values()])), flush=True)


def route_kind(arm):
    # Only AK produces an AK trace. External arms have mandatory independent
    # daemon and completion checks before a row can be written.
    return "adaptive" if arm == "ak" else "direct"


def report(path):
    with path.open(encoding="utf-8") as stream:
        meta = json.loads(next(stream))
        n, seed = meta["blocks"], meta["seed"]
        if n not in range(4, 49, 4) or meta["projects"] != REVISIONS or meta["pool"] != POOL:
            raise ValueError("incompatible campaign")
        stats = {a: [] for a in ARMS}
        for expected, row in zip(schedule(n, seed), map(json.loads, stream), strict=True):
            arm = row["arm"]
            jobs = row["jobs"]
            if ((row["block"], arm) != expected or len(jobs) != 9
                    or jobs[8]["dispatched_ms"] < max(j["dispatched_ms"] for j in jobs[:8])):
                raise ValueError("incomplete or reordered campaign")
            for i, job in enumerate(jobs):
                project.validate_job("mixed", route_kind(arm), i, job)
            stats[arm].append(project.metrics(row))
    result = {}
    for name in project.METRICS:
        values = {arm: [s[name] for s in stats[arm]] for arm in ARMS}
        result[name] = project.paired_metric(values, seed, n, candidate="ak")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--blocks", type=int, choices=range(4, 49, 4), default=12)
    parser.add_argument("--seed", type=int, default=184953)
    args = parser.parse_args()
    if not args.report:
        if not args.root or not args.output:
            parser.error("use --report FILE or --root DIR --output FILE")
        measure(args.root.resolve(), args.output, args.blocks, args.seed)
    print("SCHEDULERS", json.dumps(report(args.report or args.output)))


if __name__ == "__main__":
    main()
