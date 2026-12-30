"""A single-writer, SQLite-backed team sharing the native async Scheduler."""

from __future__ import annotations

import asyncio
import inspect
import json
import sqlite3
from collections.abc import Callable, Mapping, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from dataclasses import asdict, dataclass
from graphlib import TopologicalSorter
from os import PathLike
from typing import Any
from uuid import uuid4

from . import Scheduler
from .coordination_wire import canonical, identifier

__all__ = ["Ask", "Done", "Handle", "Inspection", "Job", "Join", "Question", "TaskError", "Team", "Turn", "step"]

_TERMINAL = {"succeeded", "failed", "cancelled"}
_WORKER: ContextVar[Team | None] = ContextVar("agentkernel_worker", default=None)


class TaskError(RuntimeError):
    """A stable failure code and the affected task ID, safe to inspect after restart."""

    def __init__(self, code: str, task_id: str):
        super().__init__(code, task_id)
        self.code = code
        self.task_id = task_id


@dataclass(frozen=True)
class Job:
    to: str
    input: str
    after: tuple[str, ...] = ()


@dataclass(frozen=True)
class Ask:
    name: str
    text: str


@dataclass(frozen=True)
class Join:
    children: Mapping[str, Job]


@dataclass(frozen=True)
class Done:
    text: str


@dataclass(frozen=True)
class Turn:
    task_id: str
    root_task_id: str
    scope: str
    attempt_id: str
    grant: str
    input: str
    answers: dict[str, str]


@dataclass(frozen=True)
class Question:
    id: str
    scope: str
    task_id: str
    attempt_id: str
    grant: str
    name: str
    text: str


@dataclass(frozen=True)
class Inspection:
    id: str
    target: str
    status: str
    attempt_id: str | None
    grant: str | None


@dataclass(frozen=True)
class _Step:
    worker: Callable[[Turn], Any]


def step(worker: Callable[[Turn], Any]) -> _Step:
    """Mark a resumable turn handler. An ordinary function always returns data."""
    if not callable(worker):
        raise TypeError("Expected a turn handler")
    return _Step(worker)


@dataclass(frozen=True)
class Handle:
    id: str
    _team: Team

    async def result(self) -> Any:
        return await self._team._result(self.id)

    async def cancel(self) -> str:
        return await self._team._cancel(self.id)


def _text(value: str) -> str:
    if type(value) is not str:
        raise TypeError("Expected text")
    canonical(value)
    return value


def _links(values: Sequence[str]) -> list[str]:
    if type(values) not in (list, tuple):
        raise TypeError("Expected a list or tuple of dependencies")
    names = [identifier(value) for value in values]
    if len(names) != len(set(names)):
        raise ValueError("Duplicate dependency")
    return names


def _job(target, data, after, root, depth):
    return {
        "target": target, "input": data, "after": after, "root": root, "depth": depth,
        "status": "blocked", "attempt": None, "grant": None, "children": {}, "answers": {},
    }


def _refresh(state):
    jobs = state["jobs"]
    changed = True
    while changed:
        changed = False
        for job in jobs.values():
            if job["status"] not in ("blocked", "waiting") or "question" in job:
                continue
            if job.get("error") == "dependency_failed":
                continue
            required = [jobs[key] for key in job["after"] + list(job["children"].values())]
            if any(dep["status"] in ("failed", "cancelled") or dep.get("error") == "dependency_failed"
                   for dep in required):
                job.update(status="blocked", error="dependency_failed")
            elif all(dep["status"] == "succeeded" for dep in required):
                for name, key in job["children"].items():
                    value = jobs[key]["value"]
                    job["answers"][name] = value if type(value) is str else canonical(value)
                job["status"] = "ready"
            else:
                continue
            changed = True


class Team:
    """Bind trusted local callables to one event loop and an optional private file."""

    def __init__(
        self, agents: Mapping[str, Callable[[Any], Any] | _Step], *,
        path: str | PathLike[str] = ":memory:", scope: str = "local",
        concurrency: int = 1, max_depth: int = 16,
    ):
        self.scope = identifier(scope)
        self._members = dict(agents)
        if not self._members or type(max_depth) is not int or not 0 <= max_depth <= 2**53 - 1:
            raise ValueError("Invalid team configuration")
        roles = {}
        for name, member in self._members.items():
            if identifier(name) in ("@caller", "@host") or not (isinstance(member, _Step) or callable(member)):
                raise ValueError("Invalid agent")
            roles[name] = "step" if isinstance(member, _Step) else "function"
        self._loop = asyncio.get_running_loop()
        self._limit = concurrency
        self._max_depth = max_depth
        self.scheduler = Scheduler(concurrency)
        self._running: dict[str, asyncio.Task[None]] = {}
        self._errors: dict[str, Exception] = {}
        self._changed = asyncio.Event()
        self._closed = False
        self._fault: Exception | None = None
        self._db = sqlite3.connect(path, timeout=0, isolation_level="IMMEDIATE")
        try:
            self._db.executescript("""
                PRAGMA locking_mode=EXCLUSIVE;
                PRAGMA journal_mode=DELETE;
                PRAGMA synchronous=FULL;
                BEGIN EXCLUSIVE;
                CREATE TABLE IF NOT EXISTS agentkernel_python_teams (
                    scope TEXT PRIMARY KEY, data TEXT NOT NULL
                );
                COMMIT;
            """)
            row = self._db.execute("SELECT data FROM agentkernel_python_teams WHERE scope=?", (scope,)).fetchone()
            identity = canonical([roles, max_depth])
            self._state = json.loads(row[0]) if row else {
                "format": 1, "identity": identity, "jobs": {}, "keys": {}, "questions": {},
            }
            if self._state.get("format") != 1 or self._state.get("identity") != identity:
                raise TaskError("incompatible", scope)
            with self._edit() as state:
                for task_id, job in state["jobs"].items():
                    if job["status"] == "failed" and job.get("error") == "dependency_failed":
                        job["status"] = "blocked"
                    if job["status"] in ("active", "stopping"):
                        job["cancel_requested"] = job["status"] == "stopping"
                        job["status"] = "uncertain"
                    if job["status"] not in _TERMINAL | {"ready", "blocked", "waiting", "uncertain"}:
                        raise TaskError("incompatible", task_id)
            self._drive()
        except BaseException:
            self._db.close()
            raise

    async def __aenter__(self) -> Team:
        return self

    async def __aexit__(self, kind, error, traceback) -> None:
        if error is not None:
            await asyncio.gather(*(self._cancel(key) for key in tuple(self._running)), return_exceptions=True)
        try:
            await self.drain()
        finally:
            self.close()

    def _check(self) -> None:
        if self._closed:
            raise RuntimeError("Team closed")
        if asyncio.get_running_loop() is not self._loop:
            raise RuntimeError("Use the owning event loop")
        if self._fault is not None:
            raise self._fault

    def _external(self) -> None:
        self._check()
        if _WORKER.get() is self:
            raise RuntimeError("Return a Join or Ask to release the current slot")

    @contextmanager
    def _edit(self):
        self._check()
        state = deepcopy(self._state)
        yield state
        _refresh(state)
        try:
            with self._db:
                self._db.execute(
                    "INSERT INTO agentkernel_python_teams VALUES (?,?) "
                    "ON CONFLICT(scope) DO UPDATE SET data=excluded.data",
                    (self.scope, json.dumps(state, ensure_ascii=False, allow_nan=False, separators=(",", ":"))),
                )
        except sqlite3.Error as error:
            self._fault = error
            self._changed.set()
            raise
        self._state = state
        self._changed.set()
        self._changed = asyncio.Event()

    def _drive(self):
        if self._fault or self._closed:
            return
        jobs = self._state["jobs"]
        available = self._limit - sum(job["status"] == "uncertain" for job in jobs.values())
        if available <= 0:
            return
        if self.scheduler.status()["limit"] != available:
            self.scheduler.resize(available)
        for key, job in jobs.items():
            if job["status"] == "ready" and key not in self._running:
                self._running[key] = self._loop.create_task(self._run(key, job["root"]))

    async def delegate(self, to: str, input: Any, *, key: str | None = None, after: Sequence[str] = ()) -> Handle:
        self._external()
        member = self._members[identifier(to)]
        data = _text(input) if isinstance(member, _Step) else json.loads(canonical(input))
        dependencies = _links(after)
        for task_id in dependencies:
            self._state["jobs"][task_id]
        if key is not None:
            payload = canonical([to, data, dependencies])
            prior = self._state["keys"].get(identifier(key))
            if prior:
                if prior["payload"] != payload:
                    raise TaskError("conflict", prior["task"])
                return self.handle(prior["task"])
        task_id = uuid4().hex
        with self._edit() as state:
            state["jobs"][task_id] = _job(to, data, dependencies, task_id, 0)
            if key is not None:
                state["keys"][key] = {"task": task_id, "payload": payload}
        self._drive()
        return self.handle(task_id)

    def inspect(self, task_id: str) -> Inspection:
        self._check()
        job = self._state["jobs"][identifier(task_id)]
        return Inspection(task_id, job["target"], job["status"], job["attempt"], job["grant"])

    def list(self) -> tuple[Inspection, ...]:
        self._check()
        return tuple(self.inspect(key) for key in self._state["jobs"])

    def handle(self, task_id: str) -> Handle:
        self.inspect(task_id)
        return Handle(task_id, self)

    def inbox(self) -> tuple[Question, ...]:
        self._check()
        return tuple(Question(**entry["question"]) for entry in self._state["questions"].values()
                     if "answer" not in entry and not entry.get("cancelled"))

    async def reply(self, question: Question, text: str) -> None:
        self._external()
        _text(text)
        entry = self._state["questions"].get(question.id)
        if not entry or entry["question"] != asdict(question) or entry.get("cancelled"):
            raise TaskError("stale", question.task_id)
        if "answer" in entry:
            if entry["answer"] != text:
                raise TaskError("conflict", question.task_id)
            return
        with self._edit() as state:
            job = state["jobs"][question.task_id]
            if job.get("question") != question.id or job["attempt"] != question.attempt_id:
                raise TaskError("stale", question.task_id)
            del job["question"]
            job["answers"][question.name] = text
            state["questions"][question.id]["answer"] = text
        self._drive()


    def _settle(self, task_id, result, is_step):
        with self._edit() as state:
            job = state["jobs"][task_id]
            if job["status"] == "stopping":
                job.update(status="cancelled", grant=None)
                return
            if not is_step or isinstance(result, Done):
                value = _text(result.text) if is_step else json.loads(canonical(result))
                job.update(status="succeeded", value=value, grant=None)
                return
            if isinstance(result, Ask):
                name = identifier(result.name)
                if name in job["answers"]:
                    raise ValueError("Repeated answer name")
                question = Question(uuid4().hex, self.scope, task_id, job["attempt"],
                                    job["grant"], name, _text(result.text))
                job["question"] = question.id
                state["questions"][question.id] = {"question": asdict(question)}
            elif isinstance(result, Join):
                if job["depth"] >= self._max_depth or not result.children:
                    raise ValueError("Invalid child delegation")
                children = dict(result.children)
                names = {identifier(name): uuid4().hex for name in children}
                if names.keys() & job["answers"].keys():
                    raise ValueError("Repeated answer name")
                graph = {name: _links(child.after) for name, child in children.items()}
                tuple(TopologicalSorter(graph).static_order())
                for name, child in children.items():
                    if identifier(child.to) not in self._members:
                        raise ValueError("Unknown child worker")
                    after = [names[dependency] for dependency in graph[name]]
                    state["jobs"][names[name]] = _job(
                        child.to, _text(child.input), after, job["root"], job["depth"] + 1,
                    )
                job["children"].update(names)
            else:
                raise TypeError("A step must return Done, Ask or Join")
            job.update(status="waiting", grant=None)

    async def _run(self, task_id: str, lane: str) -> None:
        try:
            async with self.scheduler.slot(lane):
                if self._state["jobs"][task_id]["status"] != "ready":
                    return
                with self._edit() as state:
                    job = state["jobs"][task_id]
                    job.update(status="active", attempt=job["attempt"] or uuid4().hex, grant=uuid4().hex)
                member = self._members[job["target"]]
                token = _WORKER.set(self)
                try:
                    if isinstance(member, _Step):
                        value = member.worker(Turn(
                            task_id, lane, self.scope, job["attempt"], job["grant"],
                            job["input"], job["answers"].copy(),
                        ))
                    else:
                        value = member(deepcopy(job["input"]))
                    if inspect.isawaitable(value):
                        value = await value
                    self._settle(task_id, value, isinstance(member, _Step))
                except asyncio.CancelledError:
                    with self._edit() as state:
                        state["jobs"][task_id].update(status="cancelled", grant=None)
                except Exception as error:
                    if self._fault is not None:
                        return
                    self._errors[task_id] = error
                    with self._edit() as state:
                        job = state["jobs"][task_id]
                        status = "cancelled" if job["status"] == "stopping" else "failed"
                        job.update(status=status, error=status, grant=None)
                finally:
                    _WORKER.reset(token)
        except Exception as error:
            self._fault = error
            self._changed.set()
        finally:
            self._running.pop(task_id, None)
            self._drive()

    async def _result(self, task_id: str) -> Any:
        self._external()
        while True:
            self._check()
            job = self._state["jobs"][task_id]
            status = job["status"]
            if status == "succeeded":
                return deepcopy(job["value"])
            if status in ("cancelled", "failed", "uncertain") or job.get("error") == "dependency_failed":
                raise TaskError(job.get("error", status), task_id) from self._errors.get(task_id)
            pending = list(job["after"]) + list(job["children"].values())
            visited = set()
            while pending:
                key = pending.pop()
                if key in visited:
                    continue
                visited.add(key)
                required = self._state["jobs"][key]
                if required["status"] == "uncertain":
                    raise TaskError("uncertain", key)
                if required["status"] not in _TERMINAL:
                    pending.extend(required["children"].values())
                    pending.extend(required["after"])
            await self._changed.wait()

    async def _cancel(self, task_id: str) -> str:
        self._external()
        if self.inspect(task_id).status in _TERMINAL:
            return self.inspect(task_id).status
        waiting = []
        with self._edit() as state:
            to_stop = [task_id]
            while to_stop:
                key = to_stop.pop()
                job = state["jobs"][key]
                to_stop.extend(job["children"].values())
                status = job["status"]
                if status in _TERMINAL:
                    continue
                if status == "uncertain":
                    job["cancel_requested"] = True
                elif status in ("active", "stopping"):
                    job["status"] = "stopping"
                    waiting.append((self._running[key], status == "active"))
                else:
                    if "question" in job:
                        state["questions"][job["question"]]["cancelled"] = True
                    job.pop("error", None)
                    job["status"] = "cancelled"
        for worker, interrupt in waiting:
            if interrupt:
                worker.cancel()
        self._drive()
        if waiting:
            await asyncio.gather(*(asyncio.shield(worker) for worker, _ in waiting))
        return self.inspect(task_id).status

    def reconcile(self, task_id: str, attempt_id: str, grant: str, outcome: str, value: Any = None) -> None:
        """Record independently verified evidence for one interrupted callback."""
        self._external()
        if outcome not in ("succeeded", "failed", "stopped"):
            raise ValueError("An explicit terminal observation is required")
        observation = canonical([attempt_id, grant, outcome, value])
        job = self._state["jobs"][task_id]
        if "reconciled" in job:
            if job["reconciled"] != observation:
                raise TaskError("conflict", task_id)
            return
        if job["status"] != "uncertain" or job["grant"] != grant or job["attempt"] != attempt_id:
            raise TaskError("stale", task_id)
        if outcome == "succeeded" and isinstance(self._members[job["target"]], _Step):
            _text(value)
        with self._edit() as state:
            job = state["jobs"][task_id]
            status = "cancelled" if job["cancel_requested"] or outcome == "stopped" else outcome
            job.update(status=status, grant=None, reconciled=observation)
            if status == "succeeded":
                job["value"] = json.loads(canonical(value))
        self._drive()

    async def drain(self) -> None:
        """Wait until no local worker can advance without another command."""
        self._external()
        while self._running:
            await asyncio.gather(*(asyncio.shield(worker) for worker in tuple(self._running.values())))
            self._check()

    def close(self) -> None:
        if self._closed:
            return
        if self._running:
            raise RuntimeError("Finish active callbacks before closing")
        self._db.close()
        self._closed = True
        self._changed.set()
