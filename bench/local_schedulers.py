"""Compare explicit invocation of local schedulers on the same mixed projects."""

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

ARMS = ("direct", "hostslot", "ripsaw", "ak", "background")
HOSTSLOT = "91c979692809865b356482dd8b160a56bb85ae55"
REVISIONS = dict(project.PROJECTS, hostslot=HOSTSLOT)
POOL = dict(server="ripsaw", cpus=2, max_live=2, sample_ms=200, host_idle=False,
            serve_flags=["--cpus=2", "--max=2", "--sample=200ms", "--disk=observe",
                         "--host-idle=false", "--cgroup=off", "--idle=30s", "--trace"])


def schedule(blocks, seed):
    # Five treatments require the reversed rows as well. Each arm
    # occupies every position and follows every other arm twice.
    rng = random.Random(seed)
    for start in range(0, blocks, 10):
        order = list(ARMS)
        rng.shuffle(order)
        rows = [[order[(row + i) % 5] for i in (0, 1, 4, 2, 3)] for row in range(5)]
        rows += [r[::-1] for r in rows]
        rng.shuffle(rows)
        for row, arms in enumerate(rows):
            for arm in arms:
                yield start + row, arm


def command(tools, arm, i, args):
    source = "claude" if i == 8 else "codex"
    cmd = ["go", *args]
    if arm == "direct":
        return cmd
    if arm in ("ak", "background"):
        extra = ["--background"] if arm == "background" else []
        return [tools["ak"], "exec", *extra, "--", *cmd]
    if arm == "ripsaw":
        return [tools[arm], "run", "-j", source + ":go", "--name", f"task-{i}", "--", *cmd]
    if arm == "hostslot":
        return [tools[arm], "run", "--priority", "background", "--source", source,
                "--as", f"go {args[0]} {args[-1]}", "--", *cmd]
    raise ValueError("unknown client")


def daemon_status(binary, env):
    return json.loads(subprocess.check_output([binary, "status", "--json"], timeout=4, env=env,
                                              cwd=env["HOME"]))


def read_receipts(fetch):
    # Some servers flush asynchronously. Retry observations only, never work.
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        try:
            records = fetch()
            if len(records) >= 9:
                return records
        except (FileNotFoundError, json.JSONDecodeError):
            pass
        time.sleep(.04)
    raise RuntimeError("missing scheduler receipts")


def audit(arm, proof):
    if proof["client"] != arm:
        raise ValueError("client identity changed")
    if arm == "hostslot":
        receipts = proof["receipts"]
        if (proof["mode"] != "daemon" or not proof["same_server"]
                or Counter(r["source"] for r in receipts) != {"codex": 8, "claude": 1}
                or any(r["outcome"] != "ok" or r["exitCode"] for r in receipts)):
            raise ValueError("invalid Hostslot completion receipts")
    elif arm == "ripsaw":
        receipts = proof["receipts"]
        if (proof["starts"] != 9 or not proof["same_server"] or len(receipts) != 9
                or len({r["id"] for r in receipts}) != 9
                or {r["name"] for r in receipts} != {f"task-{i}" for i in range(9)}
                or any(r["done"] != 1 or r["failed"] or r["count"] != 1 or r["exit_code"]
                       or r["outcome"] != "succeeded" for r in receipts)):
            raise ValueError("invalid Ripsaw completion history")


@contextmanager
def hostslot(binary, env, proof):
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

            def recent():
                final = daemon_status(binary, env)
                proof.update(mode=final["mode"], same_server=proc.poll() is None and final.get("pid") == proc.pid)
                return [{k: row[k] for k in ("source", "outcome", "exitCode")}
                        for row in final.get("recent", [])]

            proof["receipts"] = read_receipts(recent)
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()


@contextmanager
def scheduler(arm, tools, env, proof):
    if arm == "hostslot":
        with hostslot(tools[arm], env, proof) as pid:
            yield [pid]
    elif arm == "ripsaw":
        with compare.server(POOL, tools, env) as (_, initial):
            yield [initial["pid"]]
            final = compare.snapshot(env["HOME"])
            same = all(final[k] == initial[k] for k in ("pid", "pool_started_ms", "pool_version"))
            history = Path(env["HOME"]) / "jobs.jsonl"
            fields = ("name", "id", "done", "failed", "count", "exit_code", "outcome")

            def recent():
                rows = [json.loads(line) for line in history.read_text().splitlines()]
                return [{k: r[k] for k in fields} for r in rows]

            proof.update(same_server=same, starts=final["starts"], receipts=read_receipts(recent))
    else:
        if arm in ("ak", "background"):
            subprocess.run([tools["ak"], "auto", "install", "--no-hooks"], cwd=env["HOME"],
                           env=env, stdout=subprocess.DEVNULL, check=True, timeout=10)
        yield []


def measure(root, output, blocks, seed):
    tools = {name: str(root / "bin" / name) for name in ("ak", "hostslot", "ripsaw")}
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
                    proof = {"client": arm}
                    with scheduler(arm, tools, trial_env, proof) as pids:
                        data = project.trial(root, trial_env, "mixed", route_kind(arm), ticks,
                                             route=lambda i, args: command(tools, arm, i, args),
                                             servers=pids)
                    audit(arm, proof)
                    print(json.dumps(dict(data, arm=arm, block=b, proof=proof)), file=stream, flush=True)
                    print("BLOCK", ",".join(map(str, [b, arm, *project.metrics(data).values()])), flush=True)


def route_kind(arm):
    # Only AK produces an AK trace. External arms have mandatory independent
    # daemon and completion checks before a row can be written.
    return "adaptive" if arm in ("ak", "background") else "direct"


def report(path):
    with path.open(encoding="utf-8") as stream:
        meta = json.loads(next(stream))
        n, seed = meta["blocks"], meta["seed"]
        if n not in range(10, 41, 10) or meta["projects"] != REVISIONS or meta["pool"] != POOL:
            raise ValueError("incompatible campaign")
        stats = {a: [] for a in ARMS}
        for expected in schedule(n, seed):
            row = json.loads(next(stream))
            arm = row["arm"]
            audit(arm, row["proof"])
            jobs = row["jobs"]
            if ((row["block"], arm) != expected or len(jobs) != 9
                    or jobs[8]["dispatched_ms"] < max(j["dispatched_ms"] for j in jobs[:8])):
                raise ValueError("incomplete or reordered campaign")
            for i, job in enumerate(jobs):
                project.validate_job("mixed", route_kind(arm), i, job)
                if job["background"] != (arm == "background"):
                    raise ValueError("background priority evidence mismatch")
            stats[arm].append(project.metrics(row))
        if next(stream, None) is not None:
            raise ValueError("extra observations")
    result = {}
    for name in project.METRICS:
        values = {arm: [s[name] for s in stats[arm]] for arm in ARMS}
        result[name] = project.paired_metric(values, seed, n, candidate="ak")
        bg = project.paired_metric(values, seed, n, candidate="background")
        result[name]["background_changes"] = {k: v for k, v in bg.items() if k.startswith("vs_")}
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--blocks", type=int, choices=range(10, 41, 10), default=10)
    parser.add_argument("--seed", type=int, default=184953)
    args = parser.parse_args()
    if not args.report:
        if not args.root or not args.output:
            parser.error("use --report FILE or --root DIR --output FILE")
        measure(args.root.resolve(), args.output, args.blocks, args.seed)
    print("SCHEDULERS", json.dumps(report(args.report or args.output)))


if __name__ == "__main__":
    main()
