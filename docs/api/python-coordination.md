# Coordinate local Python agents

Import `Team` from `agentkernel_scheduler.coordination` in a Python 3.10 or newer environment with the private wheel installed. The team uses the existing [async Scheduler](README.md) and the standard library. Python consumers do not need Node, a broker or a running service.

## Register ordinary functions

Each ordinary callable accepts one JSON value. A synchronous function runs on the event loop. Use an async callable for work that waits on I/O.

```python
import asyncio
from agentkernel_scheduler.coordination import Team

async def main():
    async with Team({"edit": str.strip, "check": bool}, concurrency=1) as team:
        change = await team.delegate("edit", " patch ", key="revision-1")
        review = await team.delegate("check", await change.result())
        print(await review.result())

asyncio.run(main())
```

The example prints `True`. A dictionary containing `kind` remains ordinary data. An equal submission with the same key returns the same handle. A changed target, input or dependency list raises `TaskError` with code `conflict`. Leave out the key to start separate requests.

Use `after=[other.id]` to require another job's success. If a prerequisite fails or stops, `team.inspect(task.id).status` stays `blocked`. Calling `await task.result()` raises `TaskError` with code `dependency_failed`. You can still cancel a blocked parent to stop its other children and withdraw their questions. Cancellation leaves shared prerequisites alone.

## Release a slot during a question

Mark a resumable function with `@step`. It accepts a text input through `Turn`. Return `Ask` for a question to the caller, `Join` for named child jobs or `Done` for a text result. Each return releases the turn's slot. A resume keeps the attempt ID and obtains a fresh grant.

```python
import asyncio
from agentkernel_scheduler.coordination import Ask, Done, Job, Join, Team, step

@step
def draft(turn):
    if "format" not in turn.answers:
        return Ask("format", "Choose a format")
    if "title" not in turn.answers:
        return Join({"title": Job("format", turn.answers["format"])})
    return Done(turn.input + " as " + turn.answers["title"])

async def main():
    members = {"draft": draft, "format": str.upper}
    async with Team(members, scope="report", path="report.sqlite") as team:
        task = await team.delegate("draft", "Orders", key="export")
        await team.drain()
        for question in team.inbox():
            if question.task_id == task.id:
                await team.reply(question, "csv")
        print(await task.result())

asyncio.run(main())
```

The example prints `Orders as CSV`. The parent can wait for a child even with the default single slot. A child's `after` tuple refers to sibling names. Cycles reject the entire join. A step runs again after its answers arrive, so check `turn.answers` before producing any effect. Use a fresh answer name for each question or child.

Pass the original `Question` to `reply`. The team checks the scope, task, attempt, grant and question identity. Equal question text never identifies a recipient. An identical repeat answer has no effect. A conflicting answer raises `conflict`. The application must authenticate the caller and control access to each question before forwarding an answer.

## Cancel or recover

Cancelling an observer awaiting `handle.result()` leaves other observers and the callback running. Use `await handle.cancel()` to request a stop. A running callback keeps its slot until it exits. Callbacks own the cleanup of any external resources. A late value after cancellation cannot release dependent work.

Use one private, local SQLite file per active team. The writer holds an exclusive lock. Reopen on the same event loop per team, with the same role names, step kinds and maximum depth. The application must keep compatible callable implementations. The database stores inputs, answers, results and submission keys in clear text. An in-memory team lasts only until close.

A callback that raises `sqlite3.Error` fails its task. Independent work can continue. If the team cannot commit its own checkpoint, it stops admitting work and raises the storage error. Reopen the database and check for uncertain attempts before you submit more work.

After a caller crash, an active turn becomes `uncertain` and continues to count against capacity. Use `team.list()`, including child entries, to find its original IDs. Check the external executor independently. Only the trusted application can call `team.reconcile(task_id, attempt_id, grant, outcome, value)` after confirming success, failure or stop. The allowed outcomes are `succeeded`, `failed` and `stopped`. A process exit alone does not prove nonexecution. When proof is missing leave the attempt unresolved. No old claim is automatically retried.

## Check interoperability

The [paired workload](../../tests/python-coordination/trace.json) gives independent Python and Node consumers the same question order, dependencies, expected callbacks and wire events. The Python entry `agentkernel_scheduler.coordination_wire` exposes `canonical`, `decode_event` and `read_event` for the [schema 2 format](wire.md). These helpers validate data only. Host authorization remains separate. The Python team stores its own checkpoint format and cannot directly open a JavaScript team database.

Use `read_event` on the original JSON text or UTF-8 bytes. It rejects duplicate keys and checks numeric tokens before rounding can hide a fraction. For example, `2.0` is a valid version and `2.0000000000000001` is invalid.

This preview covers local callbacks, caller questions, joins and single-writer recovery. Shared cross-process capacity, live handoff, remote sessions and complete v2 event execution require separate verification.
