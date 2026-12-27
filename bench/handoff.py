"""Paired comparison of two installed clients using the default local slots."""

import argparse
import hashlib
import json
import math
import os
import platform
import random
import select
import subprocess
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path
from statistics import median

from report import quantile

# A test waits on stdin after announcing entry. A check exercises a real Git
# workload. The marker must reach every recipe, or this is not a routed trial.
MAKEFILE = """test:
	@test "$$AK_AUTO_ACTIVE" = 1 && echo ready && read -r release

check:
	@test "$$AK_AUTO_ACTIVE" = 1 && git diff --cached --check && echo "$$JOB"
"""
BATCH = 12
ARMS = ("base", "candidate")


def tool_path():
    if platform.system() == "Darwin":
        # Resolve Apple's launcher once, outside timing, for both arms.
        make = subprocess.check_output(["xcrun", "--find", "make"], text=True).strip()
        return str(Path(make).parent) + os.pathsep + os.defpath
    return os.defpath


def install(ak, home, path, slots):
    home.mkdir(mode=0o700)
    env = {"HOME": str(home), "PATH": path, "SHELL": "/bin/sh",
           "GIT_CONFIG_NOSYSTEM": "1", "LC_ALL": "C"}
    for cmd in ([ak, "auto", "install", "--shell", "zsh", "--slots", str(slots)],
                ["git", "init", "-q"]):
        subprocess.run(cmd, cwd=home, env=env, check=True, stdout=subprocess.DEVNULL, timeout=10)
    (home / "Makefile").write_text(MAKEFILE, encoding="utf-8")
    (home / "patch").write_text("a staged source line\n" * 4096, encoding="utf-8")
    subprocess.run(["git", "add", "patch"], cwd=home, env=env, check=True, timeout=10)
    shims = home / ".local/share/agentkernel/auto/shims"
    if not (shims / "make").is_file():
        raise RuntimeError("make shim not installed")
    env["PATH"] = str(shims) + os.pathsep + path
    return env


def launch(stack, env, target, number):
    session = "CODEX_THREAD_ID" if number % 2 == 0 else "CLAUDE_CODE_SESSION_ID"
    proc = stack.enter_context(subprocess.Popen(
        ["make", target], cwd=env["HOME"], env={**env, session: "trial", "JOB": str(number)},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0))
    stack.callback(stop, proc)
    return proc


def stop(proc):
    if proc.poll() is None:
        proc.stdin.close()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def ready(*procs):
    streams = [p.stdout for p in procs]
    seen = select.select(streams, [], [], 8)[0]
    if len(seen) != 1 or seen[0].readline() != b"ready\n":
        raise RuntimeError("missing or concurrent entry")
    return streams.index(seen[0])


def release(proc):
    proc.stdin.write(b"go\n")


def done(proc, expected=b""):
    output, _ = proc.communicate(timeout=8)
    if proc.returncode != 0 or output != expected:
        raise RuntimeError(f"unexpected result for PID {proc.pid}: {proc.returncode} {output!r}")


def elapsed(start):
    return round((time.monotonic_ns() - start) / 1e6, 3)


def trial(env, slots, index, delays):
    with ExitStack() as stack:
        # Start in sequence so the released slot is unambiguous. Other
        # holders never exit early to rescue a waiter on the wrong slot.
        holders = []
        for i in range(slots):
            holders.append(launch(stack, env, "test", i))
            ready(holders[-1])
        released = holders.pop(index)
        waiting = launch(stack, env, "test", slots)
        time.sleep(delays[0])
        if select.select([waiting.stdout], [], [], 0)[0]:
            raise RuntimeError("waiter entered before a slot was released")
        start = time.monotonic_ns()
        release(released)
        ready(waiting)
        handoff = elapsed(start)
        done(released)

        # A separate contest keeps newcomer creation out of handoff timing.
        early = launch(stack, env, "test", 1)
        time.sleep(delays[1])
        if select.select([early.stdout], [], [], 0)[0]:
            raise RuntimeError("early contender exceeded slot capacity")
        release(waiting)
        late = launch(stack, env, "test", 2)
        bypass = ready(early, late)
        first, second = (late, early) if bypass else (early, late)
        release(first)
        ready(second)
        for proc in [*holders, second]:
            release(proc)
        for proc in [waiting, early, late, *holders]:
            done(proc)

        start = time.monotonic_ns()
        done(launch(stack, env, "check", 0), b"0\n")
        solo = elapsed(start)
        start = time.monotonic_ns()
        jobs = [launch(stack, env, "check", i) for i in range(BATCH)]
        for i, proc in enumerate(jobs):
            done(proc, f"{i}\n".encode())
        return {"handoff_ms": handoff, "bypass": bypass, "solo_ms": solo, "batch_ms": elapsed(start)}


def describe(rows, metric, stat, rng):
    """Estimate the ratio of arm summaries, resampling whole matched blocks."""
    values = [(row["base"][metric], row["candidate"][metric]) for row in rows]

    def ratio(blocks):
        base, new = zip(*blocks)
        return (stat(new) / stat(base) - 1) * 100

    old, new = (stat(v) for v in zip(*values))
    change = f"{ratio(values):+.2f}%"
    if len(rows) > 1:
        draws = [ratio(rng.choices(values, k=len(values))) for _ in range(2000)]
        change += f" [{quantile(draws, .025):+.2f}%, {quantile(draws, .975):+.2f}%]"
    return f"{old:.3f} | {new:.3f} | {change}"


def summary(meta, pairs):
    n, slots = meta["blocks"], meta["slots"]
    if not 1 <= n <= 600 or len(pairs) != n or slots not in (1, 2) or meta["batch"] != BATCH:
        raise ValueError("incomplete or unsupported handoff run")
    for i, row in enumerate(pairs):
        if (row["block"] != i or row["index"] != i % slots
                or tuple(row["order"]) not in (ARMS, ARMS[::-1])):
            raise ValueError("invalid paired block")
        for arm in ARMS:
            trial_row = row[arm]
            if trial_row["bypass"] not in (0, 1) or not all(
                    math.isfinite(trial_row[k]) and trial_row[k] > 0
                    for k in ("handoff_ms", "solo_ms", "batch_ms")):
                raise ValueError("invalid handoff observation")

    rng = random.Random(meta["seed"])
    lines = [f"### Local admission · {slots} slot(s) · {n} paired blocks", "",
             "| Metric | Base | Candidate | Change [95% paired interval] |",
             "| --- | ---: | ---: | ---: |"]
    for label, key, stat in (("Handoff P95 (ms)", "handoff_ms", lambda x: quantile(x, .95)),
                             (f"{BATCH} checks, median (ms)", "batch_ms", median),
                             ("One check, median (ms)", "solo_ms", median)):
        lines.append(f"| {label} | {describe(pairs, key, stat, rng)} |")
    old, new = (sum(row[arm]["bypass"] for row in pairs) for arm in ARMS)
    lines.append(f"| Newcomer started first | {old}/{n} | {new}/{n} | — |")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, help="summarize one completed JSONL file offline")
    parser.add_argument("--base", type=Path)
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--slots", type=int, choices=(1, 2), default=2)
    parser.add_argument("--blocks", type=int, default=60)
    parser.add_argument("--seed", type=int, default=27316)
    args = parser.parse_args()
    if args.report:
        with args.report.open(encoding="utf-8") as stream:
            print(summary(json.loads(next(stream)), [json.loads(line) for line in stream]))
        return
    if not (args.base and args.candidate and args.output):
        parser.error("specify --base, --candidate and --output, or --report")
    if not 1 <= args.blocks <= 600:
        parser.error("expected 1 to 600 paired blocks")
    paths = {arm: getattr(args, arm).resolve(strict=True) for arm in ARMS}
    meta = {"blocks": args.blocks, "seed": args.seed, "slots": args.slots, "batch": BATCH,
            "host": [platform.system(), platform.machine()],
            "sha256": {arm: hashlib.sha256(p.read_bytes()).hexdigest() for arm, p in paths.items()}}
    rng = random.Random(args.seed)
    pairs = []
    with tempfile.TemporaryDirectory(prefix="ak-handoff-") as tmp, args.output.open("x") as out:
        print(json.dumps(meta), file=out, flush=True)
        path = tool_path()
        clients = {arm: install(p, Path(tmp) / arm, path, args.slots) for arm, p in paths.items()}
        orders = [i % 2 for i in range(args.blocks)]
        rng.shuffle(orders)
        for block, reverse in enumerate(orders):
            delays = [rng.uniform(.060, .110) for _ in range(2)]
            index = block % args.slots
            order = ARMS[::-1] if reverse else ARMS
            pair = {"block": block, "order": order, "index": index, "delays_s": delays}
            for arm in order:
                pair[arm] = trial(clients[arm], args.slots, index, delays)
            pairs.append(pair)
            print(json.dumps(pair), file=out, flush=True)
            print("handoff-block", json.dumps(pair, separators=(",", ":")), flush=True)
    print("handoff-summary", json.dumps(meta))
    print(summary(meta, pairs))


if __name__ == "__main__":
    main()
