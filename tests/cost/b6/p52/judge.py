"""External observations for the two-branch checkpoint case."""
import json
import signal
from pathlib import Path

INPUT = json.loads(Path(__file__).with_name("workload.json").read_text())


def check(run):
    trial = run["trial"]
    mode = trial.split("-")[0]
    assert trial in INPUT["trials"]
    resumed = mode != "normal"
    expected = ["start", "partial", "resume", "final"] if resumed else ["start", "final"]
    assert list(run["steps"]) == expected
    steps = run["steps"]
    pids = [row["pid"] for row in steps.values()]
    assert all(pid > 0 for pid in pids) and len(set(pids)) == len(pids)
    for phase, row in steps.items():
        assert row["exit"] == (-signal.SIGKILL if resumed and phase == "start" else 0)
        assert 0 < row["ms"] <= 30000
        assert all(e["trial"] == trial and e["pid"] == row["pid"] for e in row["events"])
        waiting = phase in ("start", "partial") and resumed
        assert row["invoice"] == (None if waiting else "575 cents\n")

    def events(phase):
        return [(row["event"], row["value"]) for row in steps[phase]["events"]]

    first = events("start")
    assert len(first) == 5
    assert sorted(first[:2]) == [("enter-left", 100), ("enter-right", 100)]
    assert first[2] == ("line-left", 250)
    completed = [("line-right", 225), ("publish", 575)]
    if resumed:
        assert first[3:] == [("fault", mode), ("checkpoint", mode)]
        partial = events("partial")
        assert len(partial) == 1 and partial[0][0] == "snapshot"
        state = partial[0][1]
        assert state["total"] == 350 and state["next"] == ["right"]
        assert state["committed"] == 100 and state["invoice"] is None
        assert sorted(state["historyNext"]) == ["left", "right"]
        assert state["questions"] == (["unit"] if mode == "interrupt" else [])
        answer = [("answer", "cents")] if mode == "interrupt" else []
        assert events("resume") == [("enter-right", 100)] + answer + completed
    else:
        assert first[3:] == completed
    assert events("final") == [("snapshot", {
        "total": 575, "committed": 575, "next": [], "historyNext": [],
        "questions": [], "invoice": "575 cents",
    })]
    kinds = [e["event"] for row in steps.values() for e in row["events"]]
    return {"trial": trial, "interruptions": sum(row["exit"] == -signal.SIGKILL for row in steps.values()),
            "leftStarts": kinds.count("enter-left"), "rightStarts": kinds.count("enter-right"),
            "invoices": kinds.count("publish"),
            "ms": sum(row["ms"] for row in steps.values())}
