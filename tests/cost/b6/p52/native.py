"""Use the pinned upstream graph and its own SQLite checkpointer."""
import json
import os
import signal
import sys
from operator import add
from pathlib import Path
from threading import Barrier, Event
from typing import Annotated, TypedDict

libs = Path(sys.argv[1]).resolve()
trial, phase = sys.argv[2:]
mode = trial.split("-")[0]
for name in ("langgraph", "checkpoint", "checkpoint-sqlite", "prebuilt", "sdk-py"):
    sys.path.insert(0, str(libs / name))

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

for cls, location in [(StateGraph, "langgraph"), (SqliteSaver, "checkpoint-sqlite")]:
    assert Path(sys.modules[cls.__module__].__file__).resolve().is_relative_to(libs / location)

spec = json.loads(Path(__file__).with_name("workload.json").read_text())
config = {"configurable": {"thread_id": trial}, "max_concurrency": 2}
started = Barrier(2, timeout=5)
written = Event()


class Invoice(TypedDict, total=False):
    total: Annotated[int, add]
    invoice: str


def emit(event, value):
    record = {"pid": os.getpid(), "trial": trial, "event": event, "value": value}
    data = (json.dumps(record) + "\n").encode()
    if os.write(1, data) != len(data):
        raise OSError("Short observation")


class RejectedLine(Exception):
    pass


def left(state: Invoice):
    emit("enter-left", state["total"])
    if phase == "start":
        started.wait()
    count, cents = spec["left"]
    emit("line-left", count * cents)
    written.set()
    return {"total": count * cents}


def right(state: Invoice):
    emit("enter-right", state["total"])
    if phase == "start":
        started.wait()
        if not written.wait(5):
            raise TimeoutError("Sibling did not produce its line")
        if mode != "normal":
            emit("fault", mode)
        if mode == "failure":
            raise RejectedLine(trial)
    if mode == "interrupt":
        answer = interrupt("unit")
        emit("answer", answer)
        if answer != spec["unit"]:
            raise ValueError("Unexpected unit")
    count, cents = spec["right"]
    emit("line-right", count * cents)
    return {"total": count * cents}


def publish(state: Invoice):
    emit("publish", state["total"])
    invoice = f"{state['total']} {spec['unit']}"
    with open("invoice.txt", "xb") as output:
        output.write((invoice + "\n").encode())
        output.flush()
        os.fsync(output.fileno())
    return {"invoice": invoice}


builder = StateGraph(Invoice)
builder.add_node("left", left)
builder.add_node("right", right)
builder.add_node("publish", publish)
builder.add_edge(START, "left")
builder.add_edge(START, "right")
builder.add_edge(["left", "right"], "publish")
builder.add_edge("publish", END)

with SqliteSaver.from_conn_string("state.sqlite") as saver:
    app = builder.compile(checkpointer=saver)
    if phase in ("partial", "final"):
        live = app.get_state(config)
        history = app.get_state(live.config)
        emit("snapshot", {"total": live.values["total"], "next": list(live.next),
                          "committed": history.values["total"], "historyNext": list(history.next),
                          "questions": [q.value for q in live.interrupts], "invoice": live.values.get("invoice")})
    elif phase == "start":
        try:
            result = app.invoke({"total": spec["seed"]}, config, durability="sync")
        except RejectedLine:
            if mode != "failure":
                raise
        else:
            if mode == "failure":
                raise RuntimeError("Expected the injected exception")
            if mode == "interrupt":
                assert [q.value for q in result["__interrupt__"]] == ["unit"]
        if mode != "normal":
            emit("checkpoint", mode)
            os.kill(os.getpid(), signal.SIGKILL)
    elif phase == "resume":
        action = None
        if mode == "interrupt":
            question, = app.get_state(config).interrupts
            action = Command(resume={question.id: spec["unit"]})
        app.invoke(action, config, durability="sync")
    else:
        raise ValueError("Unknown phase")
