"""Print stable observations for comparison with the installed JavaScript entry."""

import asyncio
import json
import tempfile
from pathlib import Path

from agentkernel_scheduler.coordination import Ask, Done, Job, Join, Team, TaskError, step
from agentkernel_scheduler.coordination_wire import canonical, decode_event

trace = json.loads(Path(__file__).with_name("trace.json").read_text(encoding="utf-8"))


async def replay(path):
    observed = {"callbacks": [], "replyOrder": []}
    identities = {}

    @step
    def ask(turn):
        first = identities.setdefault(turn.task_id, (turn.attempt_id, turn.grant))
        if "q" not in turn.answers:
            observed["callbacks"].append(turn.input)
            return Ask("q", trace["question"])
        assert first[0] == turn.attempt_id and first[1] != turn.grant
        answer = turn.input + "/" + turn.answers["q"]
        observed["callbacks"].append(answer)
        return Done(answer)

    @step
    def join(turn):
        if "a" in turn.answers:
            return Done(turn.answers["a"] + "/" + turn.answers["b"])
        return Join({"b": Job("work", "test", ("a",)), "a": Job("work", "compile")})

    def work(text):
        observed["callbacks"].append(text)
        return text.upper()

    def fail(_):
        raise ValueError("broken")

    @step
    def split(_):
        return Join({key: Job(**job) for key, job in trace["failingJoin"].items()})

    agents = {"ask": ask, "lead": join, "work": work, "park": step(lambda _: Ask("q", "Cancel?")),
              "split": split, "fail": fail}
    async with Team(agents, scope=trace["scope"], path=path) as team:
        ids = [(await team.delegate("ask", **job)).id for job in trace["jobs"]]
        await team.drain()
        observed["pending"] = [team.inspect(key).status for key in ids]
        inbox = team.inbox()
        assert [q.task_id for q in inbox] == ids and inbox[0].id != inbox[1].id

    async with Team(agents, scope=trace["scope"], path=path) as team:
        assert inbox == team.inbox()
        for i in (1, 0):
            await team.reply(inbox[i], trace["answers"][i])
            await team.reply(inbox[i], trace["answers"][i])
            observed["replyOrder"].append(await team.handle(ids[i]).result())
        try:
            await team.reply(inbox[1], "changed")
        except TaskError as error:
            observed["changed"] = error.code
        observed["finished"] = [team.inspect(key).status for key in ids]
        observed["replayed"] = (await team.delegate("ask", **trace["jobs"][0])).id == ids[0]
        lead = await team.delegate("lead", "turn")
        observed["joined"] = await lead.result()
        stop = await team.delegate("park", "halt")
        await team.drain()
        assert team.inbox()[0].task_id == stop.id
        await stop.cancel()
        assert not team.inbox()
        observed["cancelled"] = team.inspect(stop.id).status
        failed = await team.delegate("fail", "first")
        dependent = await team.delegate("work", "blocked", after=[failed.id])
        group = await team.delegate("split", "change")
        await team.drain()
        sibling, = team.inbox()
        failure = {"root": team.inspect(failed.id).status, "dependent": team.inspect(dependent.id).status,
                   "join": team.inspect(group.id).status}
        try:
            await group.result()
        except TaskError as error:
            failure["result"] = error.code
        failure["stopped"] = await group.cancel()
        failure["sibling"] = team.inspect(sibling.task_id).status
        failure["questions"] = len(team.inbox())
        observed["failure"] = failure

    assert observed == trace["expected"], observed
    for event in trace["invalid"]:
        try:
            decode_event(event)
        except TypeError:
            continue
        raise AssertionError(event)
    print(canonical({"observed": observed, "events": [decode_event(e) for e in trace["events"]]}))


with tempfile.TemporaryDirectory() as root:
    asyncio.run(asyncio.wait_for(replay(Path(root) / "steps.db"), 10))
