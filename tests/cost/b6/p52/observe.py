"""Control processes from outside the graph and grade the artifacts they leave."""
import json
import os
import sqlite3
import socket
import subprocess
import sys
import time
import traceback
from contextlib import closing
from pathlib import Path

from judge import INPUT, check

assert os.environ["GITHUB_ACTIONS"] == "true" and os.getuid() != 0
assert {name for _, name in socket.if_nameindex()} == {"lo"}
libs, directory = map(Path, sys.argv[1:])
worker = Path(__file__).with_name("native.py")


def launch(path, phase):
    start = time.monotonic_ns()
    with (path / f"{phase}.jsonl").open("xb") as output, (path / f"{phase}.stderr").open("xb") as errors:
        with subprocess.Popen([sys.executable, "-I", "-B", worker, libs, path.name, phase], cwd=path,
                              stdin=subprocess.DEVNULL, stdout=output, stderr=errors) as child:
            try:
                code = child.wait(timeout=30)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise
    events = [json.loads(line) for line in (path / f"{phase}.jsonl").read_bytes().splitlines()]
    row = {"pid": child.pid, "exit": code, "ms": (time.monotonic_ns() - start) / 1e6, "events": events,
           "invoice": (path / "invoice.txt").read_bytes().decode() if (path / "invoice.txt").exists() else None}
    (path / f"{phase}.json").write_text(json.dumps(row) + "\n")
    return row


def observe(trial):
    path = directory / trial
    path.mkdir(mode=0o700)
    run = {"trial": trial, "steps": {}}
    phases = ["start", "final"] if trial == "normal" else ["start", "partial", "resume", "final"]
    for phase in phases:
        row = run["steps"][phase] = launch(path, phase)
        if row["exit"] != (-9 if phase == "start" and trial != "normal" else 0):
            raise RuntimeError(f"Unexpected exit for {trial} {phase}, inspect the corresponding stderr")
    with closing(sqlite3.connect(f"file:{path}/state.sqlite?mode=ro", uri=True)) as db:
        assert db.execute("PRAGMA quick_check").fetchall() == [("ok",)]
        db_info = {name: db.execute("PRAGMA " + name).fetchone()[0]
                   for name in ("journal_mode", "page_size")}
    (path / "trace.json").write_text(json.dumps(run) + "\n")
    return {**check(run), "database": db_info}


assert len(INPUT["trials"]) == 7 and len(set(INPUT["trials"])) == 7
verdict = {"project": "P52", "role": "A0", "scope": "SQLite sibling partial recovery with sync durability",
           "trials": [], "failures": [], "performanceClaim": None, "percentageReduction": None}
for name in INPUT["trials"]:
    try:
        verdict["trials"].append(observe(name))
    except Exception as problem:
        traceback.print_exc()
        verdict["failures"].append({"trial": name, "error": type(problem).__name__, "detail": str(problem)})
verdict["commonScope"] = "incomplete" if verdict["failures"] else "reuse A0 as A1"
(directory / "verdict.json").write_text(json.dumps(verdict) + "\n")
print(json.dumps(verdict))
if verdict["failures"]:
    sys.exit(1)
